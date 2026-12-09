#!/usr/bin/env node
/* ============================================================
 * ETH 大行情实时监控（Node 18+，零依赖 / 常驻进程）
 * ------------------------------------------------------------
 * 用途：VPS、树莓派、常开电脑上跑，5 分钟波动/量比/关键位触发时
 *       立即推送 Bark / ntfy / Telegram，并写 reports/alert-latest.json
 * 用法：
 *   node scripts/monitor.mjs
 *   node scripts/monitor.mjs --interval=10 --move5=0.6 --vol=2.5
 * 环境变量（同报告脚本）：
 *   NTFY_TOPIC / NTFY_URL / BARK_URL / TG_BOT_TOKEN + TG_CHAT_ID
 * 可选：MOVE5M_PCT、MOVE15M_PCT、VOL_RATIO、LEVELS、COOLDOWN_SEC
 * ============================================================ */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CFG = require(path.join(ROOT, 'config.js'));
const M = CFG.monitor || {};

const args = Object.fromEntries(process.argv.slice(2).map(a => {
  const [k, v] = a.replace(/^--/, '').split('=');
  return [k, v === undefined ? true : v];
}));
const INTERVAL = +(args.interval || process.env.MONITOR_INTERVAL || M.pollSec || 15);
const MOVE5 = +(args.move5 || process.env.MOVE5M_PCT || M.move5mPct || 0.8);
const MOVE15 = +(args.move15 || process.env.MOVE15M_PCT || M.move15mPct || 1.5);
const VOL = +(args.vol || process.env.VOL_RATIO || M.volRatio || 3);
const COOLDOWN = +(args.cooldown || process.env.COOLDOWN_SEC || M.cooldownSec || 300);
const LEVELS = String(args.levels || process.env.LEVELS || (M.levels || []).join(','))
  .split(',').map(x => parseFloat(x.trim())).filter(x => !isNaN(x));

const OUT = path.join(ROOT, 'reports');
const UA = 'Mozilla/5.0 (compatible; eth-monitor/0.2)';
let lastPrice = null, lastAlert = 0, busy = false;

const log = (...a) => console.log(new Date().toLocaleString('zh-CN'), ...a);

async function jget(url, ms = 8000) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), ms);
  try {
    const r = await fetch(url, { signal: ctrl.signal, headers: { 'User-Agent': UA } });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    return await r.json();
  } finally { clearTimeout(t); }
}

async function klines5m() {
  try {
    const j = await jget('https://api.binance.com/api/v3/klines?symbol=ETHUSDT&interval=5m&limit=12');
    return j.map(k => [+k[0], +k[1], +k[2], +k[3], +k[4], +k[5]]);
  } catch (e) { }
  try {
    const j = await jget('https://www.okx.com/api/v5/market/candles?instId=ETH-USDT&bar=5m&limit=12');
    return j.data.map(k => [+k[0], +k[1], +k[2], +k[3], +k[4], +k[5]]).reverse();
  } catch (e) { }
  return null;
}

async function push(text) {
  const prefix = (CFG.notify && CFG.notify.prefix) || '[ETH策略]';
  const tasks = [];
  if (process.env.NTFY_TOPIC) {
    const base = (process.env.NTFY_URL || 'https://ntfy.sh').replace(/\/$/, '');
    tasks.push(fetch(`${base}/${encodeURIComponent(process.env.NTFY_TOPIC)}`, {
      method: 'POST', body: text,
      headers: { 'Title': 'ETH-Alert', 'Priority': 'high', 'Tags': 'rotating_light' }
    }));
  }
  if (process.env.BARK_URL) {
    tasks.push(fetch(process.env.BARK_URL.replace(/\/$/, ''), {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: prefix + ' 大行情', body: text, group: 'eth-strategy', level: 'active' })
    }));
  }
  if (process.env.TG_BOT_TOKEN && process.env.TG_CHAT_ID) {
    tasks.push(fetch(`https://api.telegram.org/bot${process.env.TG_BOT_TOKEN}/sendMessage`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id: process.env.TG_CHAT_ID, text: prefix + ' ' + text, disable_web_page_preview: true })
    }));
  }
  if (!tasks.length) { log('未配置通知渠道，仅打印'); return; }
  const rs = await Promise.allSettled(tasks);
  log('推送结果:', rs.map(r => r.status === 'fulfilled' ? 'ok' : 'fail').join(','));
}

async function tick() {
  if (busy) return;
  busy = true;
  try {
    const k = await klines5m();
    if (!k || k.length < 6) { log('行情获取失败，等待下次'); return; }
    const done = k[k.length - 2];       // 最近一根已完成 5m
    const prev = k[k.length - 3];
    const base15 = k[k.length - 5];     // 约 15 分钟前
    const price = done[4];
    const chg5 = prev[4] ? (done[4] / prev[4] - 1) * 100 : 0;
    const chg15 = base15 ? (done[4] / base15[4] - 1) * 100 : 0;
    const vols = k.slice(-7, -2).map(x => x[5]);
    const avgVol = vols.reduce((a, b) => a + b, 0) / (vols.length || 1) || 1;
    const volRatio = done[5] / avgVol;

    const trig = [];
    if (Math.abs(chg5) >= MOVE5) trig.push((chg5 > 0 ? '急涨' : '急跌') + ' ' + chg5.toFixed(2) + '%（5m）');
    if (Math.abs(chg15) >= MOVE15) trig.push((chg15 > 0 ? '急涨' : '急跌') + ' ' + chg15.toFixed(2) + '%（15m）');
    if (volRatio >= VOL) trig.push('量比 ' + volRatio.toFixed(1) + 'x');
    if (lastPrice !== null) {
      LEVELS.forEach(lv => {
        if ((lastPrice < lv && price >= lv) || (lastPrice > lv && price <= lv)) trig.push('关键位 ' + lv + ' 突破');
      });
    }
    lastPrice = price;

    if (trig.length && Date.now() - lastAlert >= COOLDOWN * 1000) {
      lastAlert = Date.now();
      const time = new Date().toLocaleTimeString('zh-CN', { hour12: false });
      const text = '⚡ ' + trig.join(' · ') + '，现价 $' + price.toFixed(1);
      log(text);
      try {
        fs.mkdirSync(OUT, { recursive: true });
        fs.writeFileSync(path.join(OUT, 'alert-latest.json'), JSON.stringify({
          time: new Date().toISOString(), price, triggers: trig, summary: text
        }, null, 2), 'utf8');
      } catch (e) { }
      await push(text);
    } else {
      log('ETH', price.toFixed(1), '· 5m', chg5.toFixed(2) + '%', '· 15m', chg15.toFixed(2) + '%', '· 量比', volRatio.toFixed(1));
    }
  } catch (e) {
    log('错误:', e.message);
  } finally {
    busy = false;
  }
}

log('大行情监控启动 | 间隔', INTERVAL + 's', '| 5m', MOVE5 + '%', '| 15m', MOVE15 + '%', '| 量比', VOL, '| 关键位', LEVELS.join(','));
tick();
setInterval(tick, INTERVAL * 1000);
process.on('SIGINT', () => { log('已停止'); process.exit(0); });
process.on('SIGTERM', () => { log('已停止'); process.exit(0); });

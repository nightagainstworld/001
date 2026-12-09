#!/usr/bin/env node
/* ============================================================
 * ETH 策略报告生成器（Node 18+，零依赖）
 * ------------------------------------------------------------
 * 用法：
 *   node scripts/generate-report.mjs --mode=auto
 *   node scripts/generate-report.mjs --mode=short --dry
 *   node scripts/generate-report.mjs --mode=long --mock
 * 环境变量（通知，任选其一或多个）：
 *   BARK_URL / NTFY_TOPIC / NTFY_URL / TG_BOT_TOKEN + TG_CHAT_ID
 *   DINGTALK_WEBHOOK / FEISHU_WEBHOOK / SERVERCHAN_KEY
 * 环境变量（手动数据）：
 *   MVRV=0.58  ETF_FLOW=-70（百万美元）  BTC_PRICE=46000
 * ============================================================ */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CFG = require(path.join(ROOT, 'config.js'));
const RL = require(path.join(ROOT, 'report.js'));

const args = Object.fromEntries(process.argv.slice(2).map(a => {
  const [k, v] = a.replace(/^--/, '').split('=');
  return [k, v === undefined ? true : v];
}));
const MODE = args.mode || 'auto';
const DRY = !!args.dry;
const MOCK = !!args.mock;

const OUT = path.join(ROOT, 'reports');
const UA = 'Mozilla/5.0 (compatible; eth-strategy-bot/0.2)';

function log(...a) { console.log('[report]', ...a); }

async function jget(url, ms = 10000) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), ms);
  try {
    const r = await fetch(url, { signal: ctrl.signal, headers: { 'User-Agent': UA, 'Accept': 'application/json' } });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    return await r.json();
  } finally { clearTimeout(t); }
}

/* ---------- 行情（Binance → OKX → CoinGecko） ---------- */
async function getMarket() {
  // 日线 7 根，用于"本轮区间"
  let daily = null, hourly = null, tick = null;

  for (const fn of [binance, okx, gecko]) {
    try {
      const t = await fn();
      if (t) { tick = t; break; }
    } catch (e) { log('行情源失败:', e.message); }
  }
  if (!tick) throw new Error('所有行情源都失败');

  try { daily = await binanceDaily(); } catch (e) { try { daily = await okxDaily(); } catch (e2) { } }
  try { hourly = await binanceKlines('1h', 100); } catch (e) { try { hourly = await okxKlines('1h', 100); } catch (e2) { } }

  let high = tick.high24, low = tick.low24;
  if (daily && daily.length >= 3) {
    high = Math.max(...daily.map(k => k[2]));
    low = Math.min(...daily.map(k => k[3]));
  }

  let funding = null, oi = null, oiChangePct = null;
  try {
    const f = await jget('https://fapi.binance.com/fapi/v1/premiumIndex?symbol=ETHUSDT');
    funding = +f.lastFundingRate * 100;
  } catch (e) { }
  try {
    const o = await jget('https://fapi.binance.com/futures/data/openInterestHist?symbol=ETHUSDT&period=1d&limit=2');
    if (Array.isArray(o) && o.length >= 2) {
      const last = +o[o.length - 1].sumOpenInterestValue / 1e8;
      const prev = +o[o.length - 2].sumOpenInterestValue / 1e8;
      oi = last; oiChangePct = prev ? (last / prev - 1) * 100 : null;
    }
  } catch (e) { }

  return {
    price: tick.price, change24: tick.change24, high24: high, low24: low,
    volume24: tick.volume24, funding, oi, oiChangePct,
    atr: hourly ? RL.atr(hourly, 14) : null,
    source: tick.source,
    mvrv: process.env.MVRV ? parseFloat(process.env.MVRV) : null,
    shortLiq: CFG.short.shortLiq, longLiq: CFG.short.longLiq,
    equity: 4000
  };
}

async function binance() {
  const j = await jget('https://api.binance.com/api/v3/ticker/24hr?symbol=ETHUSDT');
  return { price: +j.lastPrice, change24: +j.priceChangePercent, high24: +j.highPrice, low24: +j.lowPrice, volume24: +j.quoteVolume, source: 'Binance' };
}
async function binanceKlines(interval, limit) {
  const j = await jget(`https://api.binance.com/api/v3/klines?symbol=ETHUSDT&interval=${interval}&limit=${limit}`);
  return j.map(k => [+k[0], +k[1], +k[2], +k[3], +k[4], +k[5]]);
}
async function binanceDaily() { return binanceKlines('1d', 7); }
async function okx() {
  const j = await jget('https://www.okx.com/api/v5/market/ticker?instId=ETH-USDT');
  const d = j.data[0], open = +d.open24h, last = +d.last;
  return { price: last, change24: open ? (last / open - 1) * 100 : null, high24: +d.high24h, low24: +d.low24h, volume24: +d.volCcy24h * last, source: 'OKX' };
}
async function okxKlines(interval, limit) {
  const map = { '15m': '15m', '1h': '1H', '4h': '4H', '1d': '1D' };
  const j = await jget(`https://www.okx.com/api/v5/market/candles?instId=ETH-USDT&bar=${map[interval] || '1H'}&limit=${limit}`);
  return j.data.map(k => [+k[0], +k[1], +k[2], +k[3], +k[4], +k[5]]).reverse();
}
async function okxDaily() { return okxKlines('1d', 7); }
async function gecko() {
  const j = await jget('https://api.coingecko.com/api/v3/simple/price?ids=ethereum&vs_currencies=usd&include_24hr_change=true&include_24hr_vol=true&include_24hr_high_low=true');
  const e = j.ethereum || {};
  return { price: e.usd, change24: e.usd_24h_change, high24: e.usd_24h_high, low24: e.usd_24h_low, volume24: e.usd_24h_vol, source: 'CoinGecko' };
}

const MOCK_SNAP = {
  price: 1440, change24: 10.1, high24: 1597.5, low24: 1242.7, volume24: 4.7e9,
  funding: 0.0031, oi: 186.4, oiChangePct: 5.85, atr: 26, source: '示例数据',
  mvrv: 0.58, shortLiq: 1481, longLiq: 1342, equity: 4000
};

/* ---------- 推送 ---------- */
async function pushAll(title, summary, full) {
  const prefix = (CFG.notify && CFG.notify.prefix) || '[ETH策略]';
  const results = [];
  const tasks = [];

  if (process.env.BARK_URL) {
    tasks.push((async () => {
      const r = await fetch(process.env.BARK_URL.replace(/\/$/, ''), {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title: prefix + ' ' + title, body: summary, group: 'eth-strategy', level: 'active' })
      });
      results.push('Bark:' + r.status);
    })());
  }
  if (process.env.NTFY_TOPIC) {
    tasks.push((async () => {
      const base = (process.env.NTFY_URL || 'https://ntfy.sh').replace(/\/$/, '');
      const r = await fetch(`${base}/${encodeURIComponent(process.env.NTFY_TOPIC)}`, {
        method: 'POST', body: summary,
        headers: { 'Title': 'ETH-Report', 'Priority': 'default', 'Tags': 'chart_with_upwards_trend' }
      });
      results.push('ntfy:' + r.status);
    })());
  }
  if (process.env.TG_BOT_TOKEN && process.env.TG_CHAT_ID) {
    tasks.push((async () => {
      const r = await fetch(`https://api.telegram.org/bot${process.env.TG_BOT_TOKEN}/sendMessage`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ chat_id: process.env.TG_CHAT_ID, text: prefix + ' ' + title + '\n\n' + full.slice(0, 3800), disable_web_page_preview: true })
      });
      results.push('Telegram:' + r.status);
    })());
  }
  if (process.env.DINGTALK_WEBHOOK) {
    tasks.push((async () => {
      const r = await fetch(process.env.DINGTALK_WEBHOOK, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ msgtype: 'text', text: { content: prefix + ' ' + title + '\n' + summary } })
      });
      results.push('钉钉:' + r.status);
    })());
  }
  if (process.env.FEISHU_WEBHOOK) {
    tasks.push((async () => {
      const r = await fetch(process.env.FEISHU_WEBHOOK, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ msg_type: 'text', content: { text: prefix + ' ' + title + '\n' + summary } })
      });
      results.push('飞书:' + r.status);
    })());
  }
  if (process.env.SERVERCHAN_KEY) {
    tasks.push((async () => {
      const r = await fetch(`https://sctapi.ftqq.com/${process.env.SERVERCHAN_KEY}.send`, {
        method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ title: prefix + ' ' + title, desp: summary })
      });
      results.push('Server酱:' + r.status);
    })());
  }

  await Promise.allSettled(tasks);
  if (results.length) log('推送结果:', results.join(', '));
  else log('未配置通知渠道（BARK_URL / NTFY_TOPIC / TG_* 等），跳过推送');
}

/* ---------- 写文件 ---------- */
function writeReport(rep, slot) {
  fs.mkdirSync(OUT, { recursive: true });
  const name = rep.mode === 'long' ? 'latest-long.json' : 'latest-short.json';
  fs.writeFileSync(path.join(OUT, name), JSON.stringify(rep, null, 2), 'utf8');

  const histFile = path.join(OUT, 'history.json');
  let hist = [];
  try { hist = JSON.parse(fs.readFileSync(histFile, 'utf8')); } catch (e) { }
  if (!Array.isArray(hist)) hist = [];
  hist.push({ mode: rep.mode, title: rep.title, time: rep.time, price: rep.price, summary: rep.summary, slot: slot || null });
  fs.writeFileSync(histFile, JSON.stringify(hist.slice(-60), null, 2), 'utf8');
  log('已写入 reports/' + name + '（history ' + hist.length + ' 条）');
}

/* ---------- 主流程 ---------- */
(async () => {
  const slot = args.slot || (new Date().getUTCHours() >= 8 ? 'evening' : 'morning');
  const now = new Date();
  let snap;
  if (MOCK) {
    snap = { ...MOCK_SNAP };
    log('MOCK 模式：使用内置快照');
  } else {
    snap = await getMarket();
    log(`行情 ${snap.source}: ETH ${snap.price}（24h ${snap.change24}%）区间 ${snap.low24}–${snap.high24} 资金费 ${snap.funding}% OI ${snap.oi}亿 ATR ${snap.atr ? snap.atr.toFixed(1) : '—'}`);
  }

  const opts = {
    now, mvrv: snap.mvrv,
    etfFlow: process.env.ETF_FLOW ? parseFloat(process.env.ETF_FLOW) : undefined,
    btc: process.env.BTC_PRICE ? parseFloat(process.env.BTC_PRICE) : undefined,
    eventSoon: (CFG.events || []).some(e => {
      const d = Math.round((Date.UTC(...e.date.split('-').map((x, i) => i === 1 ? +x - 1 : +x)) - Date.now()) / 86400000);
      return d >= 0 && d <= 2;
    }),
    budget: CFG.long.defaultBudget
  };

  const shortRep = RL.buildShort(snap, CFG, opts);
  const dueLong = RL.isLongDue(now, CFG);
  const mode = MODE === 'auto' ? 'auto' : MODE;

  if (mode === 'short' || mode === 'auto') {
    log('生成短线日报：' + shortRep.title);
    if (!DRY) {
      writeReport(shortRep, slot);
      await pushAll(shortRep.title, shortRep.summary, shortRep.body);
    } else {
      console.log('\n' + shortRep.body + '\n');
    }
  }

  if (mode === 'long' || (mode === 'auto' && dueLong && slot === 'morning')) {
    const longRep = RL.buildLong(snap, CFG, opts);
    log('生成长线报告：' + longRep.title);
    if (!DRY) {
      writeReport(longRep, slot);
      await pushAll(longRep.title, longRep.summary, longRep.body);
    } else {
      console.log('\n' + longRep.body + '\n');
    }
  } else if (mode === 'auto') {
    log('长线报告今天不到 3 日周期，跳过（每 ' + CFG.long.reportEveryDays + ' 天一次，北京时间 08:00）');
  }

  log('完成');
})().catch(e => { console.error('[report] 失败:', e.message); process.exit(1); });

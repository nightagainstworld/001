/* ============================================================
 * ETH 大行情监控 · Cloudflare Worker（免费计划即可）
 * ------------------------------------------------------------
 * 部署：
 *   1) npm i -g wrangler  （或 npx wrangler）
 *   2) wrangler kv namespace create ETH_KV   ← 可选，但强烈建议（用于冷却去重）
 *   3) 把返回的 id 填进 wrangler.toml 的 [[kv_namespaces]]
 *   4) wrangler secret put NTFY_TOPIC        ← 手机 ntfy 订阅的 topic
 *   5) wrangler deploy
 * 运行：Cron 每分钟触发一次，检测 5 分钟 K 线的涨跌/量比/关键位；
 *       触发后推送 ntfy（也支持 Telegram），冷却默认 5 分钟。
 * ============================================================ */
export default {
  async scheduled(event, env, ctx) {
    ctx.waitUntil(run(env));
  },
  async fetch(request, env) {
    if (new URL(request.url).pathname === '/run') {
      await run(env);
      return new Response('ran');
    }
    return new Response('ETH big-move monitor worker. cron: * * * * *');
  }
};

async function jget(url, ms = 8000) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), ms);
  try {
    const r = await fetch(url, { signal: ctrl.signal, headers: { 'User-Agent': 'eth-monitor-worker/1.0' } });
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

async function push(env, text) {
  const tasks = [];
  if (env.NTFY_TOPIC) {
    const base = (env.NTFY_URL || 'https://ntfy.sh').replace(/\/$/, '');
    tasks.push(fetch(`${base}/${encodeURIComponent(env.NTFY_TOPIC)}`, {
      method: 'POST', body: text,
      headers: { 'Title': 'ETH-Alert', 'Priority': 'high', 'Tags': 'rotating_light' }
    }));
  }
  if (env.TG_BOT_TOKEN && env.TG_CHAT_ID) {
    tasks.push(fetch(`https://api.telegram.org/bot${env.TG_BOT_TOKEN}/sendMessage`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id: env.TG_CHAT_ID, text: text, disable_web_page_preview: true })
    }));
  }
  await Promise.allSettled(tasks);
}

async function run(env) {
  const MOVE5 = Number(env.MOVE5M_PCT || 0.8);
  const MOVE15 = Number(env.MOVE15M_PCT || 1.5);
  const VOL = Number(env.VOL_RATIO || 3);
  const COOLDOWN = Number(env.COOLDOWN_SEC || 300);
  const LEVELS = String(env.LEVELS || '1401,1440,1484,1500')
    .split(',').map(x => parseFloat(x.trim())).filter(x => !isNaN(x));

  const k = await klines5m();
  if (!k || k.length < 7) return;

  const done = k[k.length - 2];
  const prev = k[k.length - 3];
  const base15 = k[k.length - 5];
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
  LEVELS.forEach(lv => { if (Math.abs(price - lv) / lv < 0.0008) trig.push('关键位 ' + lv + ' 附近'); });
  if (!trig.length) return;

  // 冷却（建议绑定 KV；没有 KV 时退化为"每根 5m K 线最多提醒一次"靠 cron 频率）
  if (env.ETH_KV) {
    const last = Number(await env.ETH_KV.get('lastAlert')) || 0;
    if (Date.now() - last < COOLDOWN * 1000) return;
    await env.ETH_KV.put('lastAlert', String(Date.now()), { expirationTtl: 3600 });
  }

  const text = '⚡ ' + trig.join(' · ') + '，现价 $' + price.toFixed(1);
  await push(env, text);
}

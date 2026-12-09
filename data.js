/* ============================================================
 * ETH 双策略助手 · 行情数据层（浏览器）
 * 免费公开接口，按 Binance → OKX → CoinGecko 顺序降级；
 * 全部失败时保留上一次缓存，并标记来源为"缓存"。
 * ============================================================ */
(function () {
  'use strict';
  const state = {
    price: null, change24: null, high24: null, low24: null, volume24: null,
    funding: null, oi: null, oiChangePct: null, atr: null,
    source: '—', updatedAt: 0, klines: [], interval: '1h', error: null
  };

  function fetchJson(url, ms) {
    return new Promise((resolve, reject) => {
      const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
      const timer = setTimeout(() => { if (ctrl) ctrl.abort(); reject(new Error('timeout')); }, ms || 8000);
      fetch(url, ctrl ? { signal: ctrl.signal, cache: 'no-store' } : { cache: 'no-store' })
        .then(r => { clearTimeout(timer); if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); })
        .then(resolve).catch(err => { clearTimeout(timer); reject(err); });
    });
  }

  /* Binance 24h ticker */
  async function binanceTicker() {
    const j = await fetchJson('https://api.binance.com/api/v3/ticker/24hr?symbol=ETHUSDT');
    return {
      price: +j.lastPrice, change24: +j.priceChangePercent,
      high24: +j.highPrice, low24: +j.lowPrice, volume24: +j.quoteVolume, source: 'Binance'
    };
  }
  async function binanceKlines(interval, limit) {
    const j = await fetchJson('https://api.binance.com/api/v3/klines?symbol=ETHUSDT&interval=' + interval + '&limit=' + (limit || 100));
    return j.map(k => [+k[0], +k[1], +k[2], +k[3], +k[4], +k[5]]);
  }
  async function binanceFunding() {
    const j = await fetchJson('https://fapi.binance.com/fapi/v1/premiumIndex?symbol=ETHUSDT');
    return { funding: +j.lastFundingRate * 100, oi: null };
  }
  async function binanceOI() {
    const j = await fetchJson('https://fapi.binance.com/futures/data/openInterestHist?symbol=ETHUSDT&period=1d&limit=2');
    if (!Array.isArray(j) || j.length < 2) return {};
    const last = +j[j.length - 1].sumOpenInterestValue / 1e8;
    const prev = +j[j.length - 2].sumOpenInterestValue / 1e8;
    return { oi: last, oiChangePct: prev ? (last / prev - 1) * 100 : null };
  }

  /* OKX 备用 */
  async function okxTicker() {
    const j = await fetchJson('https://www.okx.com/api/v5/market/ticker?instId=ETH-USDT');
    const d = j.data[0];
    const open = +d.open24h, last = +d.last;
    return {
      price: last, change24: open ? (last / open - 1) * 100 : null,
      high24: +d.high24h, low24: +d.low24h, volume24: +d.volCcy24h * last, source: 'OKX'
    };
  }
  async function okxKlines(interval, limit) {
    const map = { '15m': '15m', '1h': '1H', '4h': '4H', '1d': '1D' };
    const j = await fetchJson('https://www.okx.com/api/v5/market/candles?instId=ETH-USDT&bar=' + (map[interval] || '1H') + '&limit=' + (limit || 100));
    return j.data.map(k => [+k[0], +k[1], +k[2], +k[3], +k[4], +k[5]]).reverse();
  }

  /* CoinGecko 兜底 */
  async function geckoPrice() {
    const j = await fetchJson('https://api.coingecko.com/api/v3/simple/price?ids=ethereum&vs_currencies=usd&include_24hr_change=true&include_24hr_vol=true&include_24hr_high_low=true');
    const e = j.ethereum || {};
    return {
      price: e.usd, change24: e.usd_24h_change, high24: e.usd_24h_high, low24: e.usd_24h_low,
      volume24: e.usd_24h_vol, source: 'CoinGecko'
    };
  }
  async function geckoKlines(limit) {
    const j = await fetchJson('https://api.coingecko.com/api/v3/coins/ethereum/market_chart?vs_currency=usd&days=7&interval=hourly');
    const prices = (j.prices || []).slice(-(limit || 100));
    return prices.map(p => [p[0], p[1], p[1], p[1], p[1], 0]);
  }

  function calcAtr(klines, n) {
    n = n || 14;
    if (!klines || klines.length < n + 1) return null;
    const trs = [];
    for (let i = 1; i < klines.length; i++) {
      const h = klines[i][2], l = klines[i][3], pc = klines[i - 1][4];
      trs.push(Math.max(h - l, Math.abs(h - pc), Math.abs(l - pc)));
    }
    const last = trs.slice(-n);
    return last.reduce((a, b) => a + b, 0) / last.length;
  }

  async function refresh() {
    let tick = null;
    for (const fn of [binanceTicker, okxTicker, geckoPrice]) {
      try { tick = await fn(); if (tick && tick.price) break; } catch (e) { tick = null; }
    }
    if (!tick) { state.error = '行情获取失败'; state.source = state.source === '—' ? '手动' : state.source; return state; }

    let klines = null;
    for (const fn of [binanceKlines, okxKlines]) {
      try { klines = await fn('1h', 100); if (klines && klines.length > 20) break; } catch (e) { klines = null; }
    }
    if (!klines) { try { klines = await geckoKlines(100); } catch (e) { klines = null; } }

    let funding = null, oi = null, oiChangePct = null;
    try { const f = await binanceFunding(); funding = f.funding; } catch (e) { }
    try { const o = await binanceOI(); if (o.oi !== undefined) { oi = o.oi; oiChangePct = o.oiChangePct; } } catch (e) { }

    Object.assign(state, tick, {
      funding: funding, oi: oi, oiChangePct: oiChangePct,
      atr: calcAtr(klines), klines: klines || [], updatedAt: Date.now(), error: null
    });
    return state;
  }

  async function klinesFor(interval, limit) {
    for (const fn of [binanceKlines, okxKlines]) {
      try {
        const k = await fn(interval, limit || 100);
        if (k && k.length) { state.klines = k; state.interval = interval; return k; }
      } catch (e) { }
    }
    try { const k = await geckoKlines(limit); if (k && k.length) { state.klines = k; state.interval = interval; return k; } } catch (e) { }
    return state.klines;
  }

  /* 大行情快照：用已完成的 5 分钟 K 线算涨跌与量比（避免用到半根 K 线） */
  async function monitorSnapshot() {
    let k = null;
    for (const fn of [binanceKlines, okxKlines]) {
      try { k = await fn('5m', 12); if (k && k.length >= 8) break; } catch (e) { k = null; }
    }
    if (!k || k.length < 6) return null;
    const done = k[k.length - 2];        // 最近一根已完成的 5m
    const prev = k[k.length - 3];        // 再前一根
    const c15base = k[k.length - 4];     // 3 根前（≈15 分钟）
    const price = state.price || done[4];
    const chg5 = prev[4] ? (done[4] / prev[4] - 1) * 100 : 0;
    const chg15 = c15base ? (done[4] / c15base[4] - 1) * 100 : 0;
    const vols = k.slice(-7, -2).map(x => x[5]);          // 前 5 根已完成成交量
    const avgVol = vols.reduce((a, b) => a + b, 0) / (vols.length || 1) || 1;
    const volRatio = done[5] / avgVol;
    const recent = k.slice(-4);
    return {
      price: price, chg5: chg5, chg15: chg15, volRatio: volRatio,
      high: Math.max(...recent.map(x => x[2])), low: Math.min(...recent.map(x => x[3])),
      ts: Date.now(), candleTime: done[0]
    };
  }

  let timer = null, visBound = false, lastCb = null, lastSec = 20;
  function start(cb, sec) {
    if (typeof cb === 'function') lastCb = cb;
    if (sec) lastSec = sec;
    stop();
    const tick = async () => {
      try { await refresh(); } catch (e) { }
      if (typeof lastCb === 'function') lastCb(state);
    };
    tick();
    timer = setInterval(tick, lastSec * 1000);
    if (!visBound) {
      visBound = true;
      document.addEventListener('visibilitychange', () => { if (document.hidden) stop(); else start(); });
    }
  }
  function stop() { if (timer) { clearInterval(timer); timer = null; } }

  window.Market = { state: state, refresh: refresh, start: start, stop: stop, klinesFor: klinesFor, calcAtr: calcAtr, monitorSnapshot: monitorSnapshot };
})();

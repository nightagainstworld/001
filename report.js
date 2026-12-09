/* ============================================================
 * ETH 双策略助手 · 报告生成逻辑（浏览器 / Node 共用）
 * ------------------------------------------------------------
 * 浏览器：window.ReportLogic
 * Node  ：require('./report.js')
 * 输入 snapshot + config，输出 { mode, title, time, summary, body, plans }
 * ============================================================ */
(function (root, factory) {
  const R = factory();
  if (typeof module === 'object' && module.exports) module.exports = R;
  else root.ReportLogic = R;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  function num(n, d) {
    d = d || 0;
    if (n === null || n === undefined || isNaN(n)) return '—';
    return Number(n).toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d });
  }
  function usd(n, d) { return '$' + num(n, d); }
  function pct(n, d) { d = d == null ? 1 : d; if (isNaN(n)) return '—'; return (n * 100).toFixed(d) + '%'; }
  function signedPct(n, d) { d = d == null ? 1 : d; return (n >= 0 ? '+' : '') + (n * 100).toFixed(d) + '%'; }
  function pad(n) { return String(n).padStart(2, '0'); }
  function beijingTime(date) {
    const d = date || new Date();
    const t = new Date(d.getTime() + 8 * 3600 * 1000);
    return t.getUTCFullYear() + '-' + pad(t.getUTCMonth() + 1) + '-' + pad(t.getUTCDate()) + ' ' + pad(t.getUTCHours()) + ':' + pad(t.getUTCMinutes());
  }
  function dayIndex(date) {
    const d = date || new Date();
    return Math.floor(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) / 86400000);
  }
  function isLongDue(date, cfg) {
    const every = (cfg.long && cfg.long.reportEveryDays) || 3;
    return dayIndex(date) % every === 0;
  }

  /* ATR(14)，klines: [time, open, high, low, close, volume, ...] */
  function atr(klines, n) {
    n = n || 14;
    if (!Array.isArray(klines) || klines.length < n + 1) return null;
    const trs = [];
    for (let i = 1; i < klines.length; i++) {
      const h = +klines[i][2], l = +klines[i][3], pc = +klines[i - 1][4];
      trs.push(Math.max(h - l, Math.abs(h - pc), Math.abs(l - pc)));
    }
    const last = trs.slice(-n);
    return last.reduce((a, b) => a + b, 0) / last.length;
  }

  function retraceLevels(low, high, cfg) {
    const rs = (cfg.short && cfg.short.retrace) || [0.382, 0.5, 0.618];
    const range = high - low;
    return rs.map(r => ({ r: r, price: low + range * r }));
  }

  function planCalc(e, s, t, snap, cfg) {
    const risk = Math.abs(e - s), reward = Math.abs(t - e);
    const c = cfg.costs || { takerPct: 0.05, slippagePct: 0.05 };
    const costPct = ((c.takerPct || 0) * 2 + (c.slippagePct || 0) * 2) / 100;
    const notional = (cfg.short.minEth || 0.01) * e;
    const costUsd = notional * costPct;
    const rr = risk > 0 ? reward / risk : 0;
    const netRr = risk > 0 ? (reward - costUsd) / (risk + costUsd) : 0;
    const riskUsd = (snap.equity || 0) * ((cfg.short.riskPct || 0.2) / 100);
    const size = risk > 0 ? riskUsd / risk : 0;
    return {
      entry: e, stop: s, tp: t, risk: risk, reward: reward, rr: rr,
      netRr: netRr, costUsd: costUsd, minSize: cfg.short.minEth || 0.01,
      minMargin: (cfg.short.minEth || 0.01) * e / (cfg.short.leverage || 3),
      minRiskUsd: (cfg.short.minEth || 0.01) * risk,
      theorySize: size,
      theoryMargin: size * e / (cfg.short.leverage || 3)
    };
  }

  function autoFlags(snap, cfg, extra) {
    extra = extra || {};
    const f = [
      { key: 'etf', label: 'ETF 仍在净流出', hit: typeof extra.etfFlow === 'number' ? extra.etfFlow < 0 : false },
      { key: 'funding', label: '资金费率过热（>0.005%/8h）', hit: typeof snap.funding === 'number' ? snap.funding > 0.005 : false },
      { key: 'oi', label: 'OI 24h 激增（>3%）', hit: typeof snap.oiChangePct === 'number' ? snap.oiChangePct > 3 : false },
      { key: 'btc', label: 'BTC 跌破 40,000', hit: typeof extra.btc === 'number' ? extra.btc < 40000 : false },
      { key: 'event', label: '48h 内有大事件', hit: !!extra.eventSoon }
    ];
    return f;
  }

  function planLines(title, p, cfg) {
    return [
      '【' + title + '】',
      '入场 ' + usd(p.entry, 1) + ' / 止损 ' + usd(p.stop, 1) + ' / 止盈 ' + usd(p.tp, 1),
      'R:R ' + p.rr.toFixed(2) + '（含成本净 ' + p.netRr.toFixed(2) + '）· 最小 ' + p.minSize + ' ETH 需保证金 ' + usd(p.minMargin, 1) + ' · 该档风险 ' + usd(p.minRiskUsd, 1),
      '按 ' + (cfg.short.riskPct || 0.2) + '% 风险理论仓位 ' + p.theorySize.toFixed(3) + ' ETH（保证金 ' + usd(p.theoryMargin, 1) + '）'
    ];
  }

  function buildShort(snap, cfg, opts) {
    opts = opts || {};
    const now = opts.now || new Date();
    const price = +snap.price;
    const high = +(snap.high24 || cfg.short.defaultHigh);
    const low = +(snap.low24 || cfg.short.defaultLow);
    const range = high - low;
    const S = cfg.short || {};
    const shortLiq = +(snap.shortLiq || S.shortLiq);
    const longLiq = +(snap.longLiq || S.longLiq);
    const levels = retraceLevels(low, high, cfg);
    const e1 = Math.round(shortLiq * 1.001 * 10) / 10;
    const s1 = Math.round(shortLiq * 1.04 * 10) / 10;
    const t1 = Math.round((low + range * 0.30) * 10) / 10;
    const e2 = Math.round(low * 1.01 * 10) / 10;
    const s2 = Math.round(low * 0.955 * 10) / 10;
    const t2 = Math.round((low + range * 0.382) * 10) / 10;
    const pA = planCalc(e1, s1, t1, snap, cfg);
    const pB = planCalc(e2, s2, t2, snap, cfg);
    const flags = autoFlags(snap, cfg, opts);
    const hits = flags.filter(f => f.hit).length;
    const verdict = hits <= 1 ? '可以 1 档轻仓，止损照挂' : hits <= 3 ? '减半：只挂 1 档，不加仓' : '不挂：空仓等信号';

    const chg = snap.change24;
    const lines = [];
    lines.push('━━━━━━━━━━━━━━━━━━');
    lines.push('📊 ETH 短线日报 · ' + beijingTime(now) + '（北京时间）');
    lines.push('━━━━━━━━━━━━━━━━━━');
    lines.push('【盘面】现价 ' + usd(price, 1) + (typeof chg === 'number' ? '（24h ' + signedPct(chg / 100) + '）' : ''));
    lines.push('区间 ' + usd(low, 1) + ' – ' + usd(high, 1) + (snap.volume24 ? ' · 24h 成交额 ' + usd(snap.volume24) : ''));
    if (snap.funding !== undefined) lines.push('资金费 ' + (snap.funding >= 0 ? '+' : '') + Number(snap.funding).toFixed(4) + '%/8h' +
      (snap.oi ? ' · OI ' + usd(snap.oi) + (typeof snap.oiChangePct === 'number' ? '（24h ' + signedPct(snap.oiChangePct / 100) + '）' : '') : '') +
      (snap.atr ? ' · 1h ATR ' + usd(snap.atr, 1) + '（' + pct(snap.atr / price, 1) + '）' : ''));
    lines.push('');
    lines.push('【关键位】');
    lines.push('上方 ' + usd(high, 1) + '（24h 高） · ' + usd(shortLiq, 1) + '（空头清算带，' + signedPct(shortLiq / price - 1) + '）');
    lines.push('下方 ' + usd(longLiq, 1) + '（多头清算带，' + signedPct(longLiq / price - 1) + '） · ' + usd(low, 1) + '（本轮低点）');
    lines.push('回撤位 ' + levels.map(l => l.r + '=' + usd(l.price, 1)).join(' / '));
    lines.push('');
    planLines('计划 A · 反抽空（主）', pA, cfg).forEach(x => lines.push(x));
    lines.push('');
    planLines('计划 B · 深跌接多（备）', pB, cfg).forEach(x => lines.push(x));
    lines.push('');
    lines.push('【检查 ' + hits + '/5 项风险成立】');
    flags.forEach(f => lines.push((f.hit ? '✔ ' : '✘ ') + f.label));
    lines.push('');
    lines.push('【结论】' + (opts.conclusion || '反弹按"空头回补"处理，不追多；空单等清算带、多单等破位收回。'));
    lines.push('【失效】' + (opts.invalidation || '1h 收盘站上 ' + usd(Math.round(shortLiq * 1.04), 0) + ' 或 BTC 站上 48,000 → 空单逻辑作废。'));
    lines.push('');
    lines.push('数据源 ' + (snap.source || '手动') + ' · 生成于 ' + new Date(now).toISOString() + ' · 仅供参考');

    return {
      mode: 'short',
      title: 'ETH 短线日报 · ' + beijingTime(now),
      time: new Date(now).toISOString(),
      price: price,
      summary: 'ETH ' + usd(price, 1) + (typeof chg === 'number' ? '（24h ' + signedPct(chg / 100) + '）' : '') +
        ' · 空 ' + usd(e1, 0) + '/' + usd(s1, 0) + ' · 多 ' + usd(e2, 0) + '/' + usd(s2, 0) + ' · ' + verdict,
      body: lines.join('\n'),
      plans: { short: pA, long: pB },
      flags: flags,
      verdict: verdict
    };
  }

  function buildLong(snap, cfg, opts) {
    opts = opts || {};
    const now = opts.now || new Date();
    const price = +snap.price;
    const L = cfg.long || {};
    const ath = L.ath || 4953.7;
    const dd = price / ath - 1;
    const mvrv = typeof snap.mvrv === 'number' ? snap.mvrv : (opts.mvrv || null);
    let band = null;
    if (mvrv !== null) {
      const bands = L.mvrvBands || [];
      for (let i = 0; i < bands.length; i++) if (mvrv >= bands[i].min) { band = bands[i]; break; }
    }
    const tranches = (L.tranches || []).slice();
    const next = tranches.filter(t => price > t.price)[0] || null;
    const active = tranches.filter(t => price <= t.price);
    const budget = opts.budget || L.defaultBudget || 4000;
    const monthly = budget * (L.defaultDcaRatio || 0.4) / 12;
    const mult = band ? band.mult : 1;

    const lines = [];
    lines.push('━━━━━━━━━━━━━━━━━━');
    lines.push('📈 ETH 长线吸筹报告 · ' + beijingTime(now) + '（每 3 日）');
    lines.push('━━━━━━━━━━━━━━━━━━');
    lines.push('【估值】现价 ' + usd(price, 0) + ' · ATH 回撤 ' + pct(dd, 1) + ' · MVRV ' + (mvrv === null ? '未填' : mvrv.toFixed(2)));
    lines.push('当前处于 ' + (active.length ? active[0].label + ' 档区间' : '未进入任何档位') +
      (next ? ' · 下一档 ' + next.label + '（' + usd(next.price, 0) + '，还差 ' + pct(next.price / price - 1, 1) + '）' : ' · 已到最深档'));
    lines.push('MVRV 系数 ' + (band ? '×' + band.mult.toFixed(1) + '（' + band.note + '）' : '—') +
      ' · 本月建议定投 ' + usd(monthly * mult, 0));
    lines.push('');
    lines.push('【执行】');
    if (active.length) lines.push('✔ 已可执行：' + active.map(t => t.label).join('、') + '（按各档计划金额买入）');
    else lines.push('⏸ 暂不到档：继续按月定投，不追价');
    if (next) lines.push('⏳ 下一档 ' + next.label + '：' + usd(next.price, 0) + '，到价再买，不提前');
    lines.push('🧾 长期止盈：MVRV > ' + ((L.trim && L.trim.mvrvHigh) || 2) + ' 或价格 > 成本 ' + ((L.trim && L.trim.costMultiple) || 2.5) + ' 倍时，分批减 30%');
    lines.push('');
    lines.push('【纪律】只用闲钱、不加杠杆、不追价；单日暴跌也只执行计划内一档。');
    lines.push('数据源 ' + (snap.source || '手动') + ' · 生成于 ' + new Date(now).toISOString() + ' · 仅供参考');

    return {
      mode: 'long',
      title: 'ETH 长线吸筹报告 · ' + beijingTime(now),
      time: new Date(now).toISOString(),
      price: price,
      summary: 'ETH ' + usd(price, 0) + ' · ATH ' + pct(dd, 1) + ' · MVRV ' + (mvrv === null ? '—' : mvrv.toFixed(2)) +
        ' · ' + (active.length ? active[0].label + ' 档可执行' : '继续定投') + ' · 本月 ' + usd(monthly * mult, 0),
      body: lines.join('\n'),
      mvrv: mvrv, mult: mult, drawdown: dd
    };
  }

  function build(snap, cfg, opts) {
    opts = opts || {};
    const mode = opts.mode || 'short';
    if (mode === 'long') return buildLong(snap, cfg, opts);
    return buildShort(snap, cfg, opts);
  }

  return {
    build: build, buildShort: buildShort, buildLong: buildLong,
    atr: atr, retraceLevels: retraceLevels, planCalc: planCalc,
    isLongDue: isLongDue, dayIndex: dayIndex, beijingTime: beijingTime,
    num: num, usd: usd, pct: pct
  };
});

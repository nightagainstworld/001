/* ============================================================
 * ETH 双策略助手 · app.js（v0.2 交易软件版）
 * 行情 / 短线 / 长线 / 报告 / 更多
 * 依赖：config.js, report.js, data.js
 * ============================================================ */
(function () {
  'use strict';
  const DEF = window.STRATEGY;
  const RL = window.ReportLogic;
  const MK = window.Market;
  const KEY = 'eth.dual.v2';
  const $ = (s) => document.querySelector(s);
  const MIN_ETH = DEF.short.minEth;

  const D = {
    tab: 'market',
    interval: '1h',
    manual: { price: 1440, btc: 46585, mvrv: 0.58, etfFlow: -70, shortLiq: 1481, longLiq: 1342, high: 1597.5, low: 1242.7 },
    budget: DEF.long.defaultBudget,
    dcaRatio: DEF.long.defaultDcaRatio,
    buys: [], trades: [], reports: [],
    cfg: null,
    plan: { e1: null, s1: null, t1: null, e2: null, s2: null, t2: null },
    monitor: { on: false, th: {}, alerts: [], lastPrice: null, lastCheck: 0, busy: false },
    ntfy: ''
  };
  let st = clone(D);

  function clone(o) { return JSON.parse(JSON.stringify(o)); }
  function cfg() { return st.cfg || DEF; }
  function num(n, d) { d = d || 0; if (n === null || n === undefined || isNaN(n)) return '—'; return Number(n).toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d }); }
  function usd(n, d) { return '$' + num(n, d); }
  function pct(n, d) { d = d == null ? 1 : d; if (n === null || isNaN(n)) return '—'; return (n * 100).toFixed(d) + '%'; }
  function signed(n, d) { d = d == null ? 1 : d; return (n >= 0 ? '+' : '') + (n * 100).toFixed(d) + '%'; }
  function esc(s) { return String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])); }
  function uid() { return Date.now().toString(36) + Math.random().toString(36).slice(2, 6); }
  function today() { const d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); }
  function daysTo(dateStr) { const p = dateStr.split('-').map(Number); const t = Date.UTC(p[0], p[1] - 1, p[2]); const n = new Date(); const b = Date.UTC(n.getFullYear(), n.getMonth(), n.getDate()); return Math.round((t - b) / 86400000); }

  /* ---------- 存取 ---------- */
  function load() {
    try {
      const raw = localStorage.getItem(KEY);
      if (!raw) return;
      const o = JSON.parse(raw);
      st = clone(D);
      ['tab', 'interval', 'budget', 'dcaRatio', 'ntfy'].forEach(k => { if (o[k] !== undefined) st[k] = o[k]; });
      if (o.manual) Object.assign(st.manual, o.manual);
      if (o.plan) Object.assign(st.plan, o.plan);
      if (Array.isArray(o.buys)) st.buys = o.buys;
      if (Array.isArray(o.trades)) st.trades = o.trades;
      if (Array.isArray(o.reports)) st.reports = o.reports;
      if (o.monitor) {
        if (typeof o.monitor.on === 'boolean') st.monitor.on = o.monitor.on;
        if (o.monitor.th) st.monitor.th = o.monitor.th;
        if (Array.isArray(o.monitor.alerts)) st.monitor.alerts = o.monitor.alerts;
        if (o.monitor.lastPrice) st.monitor.lastPrice = o.monitor.lastPrice;
      }
      if (o.cfg) st.cfg = o.cfg;
    } catch (e) { }
  }
  function save() { try { localStorage.setItem(KEY, JSON.stringify(st)); } catch (e) { toast('存储失败：' + e.message); } }

  /* ---------- 行情快照 ---------- */
  function snap() {
    const m = MK.state;
    return {
      price: m.price || st.manual.price,
      change24: m.change24,
      high24: st.manual.high, low24: st.manual.low,
      volume24: m.volume24, funding: m.funding, oi: m.oi, oiChangePct: m.oiChangePct,
      atr: m.atr, source: m.source || '手动',
      mvrv: st.manual.mvrv, shortLiq: st.manual.shortLiq, longLiq: st.manual.longLiq
    };
  }
  function livePrice() { return (MK.state.price || st.manual.price) || 0; }
  function planDefaults() {
    const s = snap();
    const range = s.high24 - s.low24;
    return {
      e1: Math.round(s.shortLiq * 1.001 * 10) / 10,
      s1: Math.round(s.shortLiq * 1.04 * 10) / 10,
      t1: Math.round((s.low24 + range * 0.30) * 10) / 10,
      e2: Math.round(s.low24 * 1.01 * 10) / 10,
      s2: Math.round(s.low24 * 0.955 * 10) / 10,
      t2: Math.round((s.low24 + range * 0.382) * 10) / 10
    };
  }
  function planVals() {
    const d = planDefaults();
    return {
      e1: st.plan.e1 || d.e1, s1: st.plan.s1 || d.s1, t1: st.plan.t1 || d.t1,
      e2: st.plan.e2 || d.e2, s2: st.plan.s2 || d.s2, t2: st.plan.t2 || d.t2
    };
  }
  function calcPlan(e, s, t) {
    const c = cfg();
    const risk = Math.abs(e - s), reward = Math.abs(t - e);
    const costs = c.costs || { takerPct: 0.05, slippagePct: 0.05 };
    const costPct = ((costs.takerPct || 0) * 2 + (costs.slippagePct || 0) * 2) / 100;
    const notional = MIN_ETH * e;
    const costUsd = notional * costPct;
    return {
      risk: risk, reward: reward, rr: risk ? reward / risk : 0,
      netRr: risk ? (reward - costUsd) / (risk + costUsd) : 0, costUsd: costUsd,
      margin: notional / (c.short.leverage || 3), minRisk: MIN_ETH * risk
    };
  }
  function autoFlags() {
    const s = snap(), c = cfg();
    const ev = (c.events || []).map(e => daysTo(e.date)).filter(d => d >= 0 && d <= 2);
    return [
      { label: 'ETF 仍在净流出', hit: st.manual.etfFlow < 0 },
      { label: '资金费率过热（>0.005%/8h）', hit: typeof s.funding === 'number' && s.funding > 0.005 },
      { label: 'OI 24h 激增（>3%）', hit: typeof s.oiChangePct === 'number' && s.oiChangePct > 3 },
      { label: 'BTC 跌破 40,000', hit: st.manual.btc < 40000 },
      { label: '48h 内有大事件', hit: ev.length > 0 }
    ];
  }
  function mvrvBand(mvrv) {
    const bands = cfg().long.mvrvBands;
    for (let i = 0; i < bands.length; i++) if (mvrv >= bands[i].min) return bands[i];
    return bands[bands.length - 1];
  }

  /* ---------- 大行情监控 ---------- */
  function monCfg() { return Object.assign({}, (cfg().monitor || {}), st.monitor.th || {}); }
  function monitorStatusText() {
    const ago = st.monitor.lastCheck ? Math.round((Date.now() - st.monitor.lastCheck) / 1000) : null;
    const last = st.monitor.alerts[0];
    return (st.monitor.on ? '运行中' : '已关闭') +
      (ago === null ? ' · 尚未检查' : ' · ' + ago + 's 前检查') +
      (last ? ' · 最近触发 ' + last.time : '');
  }
  function monitorCard() {
    const m = monCfg();
    const levels = (m.levels || []).join(', ');
    const alerts = st.monitor.alerts.slice(0, 8);
    return card('⚡ 大行情监控 <span class="badge ' + (st.monitor.on ? 'g' : '') + '">' + (st.monitor.on ? '运行中' : '已关闭') + '</span>', '' +
      '<div class="chk"><span>开启实时监控<small>每 ' + (m.pollSec || 10) + ' 秒轮询一次，按需开启、关闭即停</small></span>' +
      '<label class="switch"><input type="checkbox" data-monitor="on" ' + (st.monitor.on ? 'checked' : '') + '><i></i></label></div>' +
      '<div class="grid3" style="margin-top:10px">' +
        '<label class="f">5m 涨跌 %<input type="number" step="0.1" data-mon="move5mPct" value="' + m.move5mPct + '"></label>' +
        '<label class="f">15m 涨跌 %<input type="number" step="0.1" data-mon="move15mPct" value="' + m.move15mPct + '"></label>' +
        '<label class="f">量比阈值<input type="number" step="0.1" data-mon="volRatio" value="' + m.volRatio + '"></label>' +
      '</div>' +
      '<label class="f" style="margin-top:8px">关键位（逗号分隔）<input type="text" data-mon="levels" value="' + esc(levels) + '"></label>' +
      '<div class="chk" style="margin-top:6px"><span>触发时推送到手机<small>需先在「报告」页填 ntfy topic</small></span>' +
      '<label class="switch"><input type="checkbox" data-monitor="ntfyPush" ' + (m.ntfyPush ? 'checked' : '') + '><i></i></label></div>' +
      '<div class="row" style="margin-top:8px">' +
        '<button class="btn small ghost" data-action="mon-check">立即检查</button>' +
        '<button class="btn small ghost" data-action="mon-test">测试推送</button>' +
        '<button class="btn small" data-action="gen-move">生成大行情快报</button>' +
      '</div>' +
      '<p class="note" id="mon-status">' + monitorStatusText() + '</p>' +
      (alerts.length ? '<div class="alerts">' + alerts.map(a => '<div class="alert-item"><b>' + a.time + '</b><span>' + esc(a.text) + '</span></div>').join('') +
        '<button class="btn small ghost" data-action="mon-clear" style="margin-top:6px">清空记录</button></div>' : '<p class="note">暂无触发记录。</p>'));
  }

  /* ---------- 通用块 ---------- */
  function card(title, body, cls) { return '<div class="card ' + (cls || '') + '"><h3>' + title + '</h3>' + body + '</div>'; }
  function kv(k, v, cls) { return '<div class="kv"><span>' + k + '</span><b class="' + (cls || '') + '">' + v + '</b></div>'; }

  function header() {
    const m = MK.state;
    const price = m.price || st.manual.price;
    const chg = m.change24;
    const up = typeof chg === 'number' ? chg >= 0 : null;
    const ago = m.updatedAt ? Math.max(0, Math.round((Date.now() - m.updatedAt) / 1000)) : null;
    $('#subtitle').innerHTML = 'ETH/USDT · ' + (m.source || '手动') + (ago === null ? '' : ' · ' + ago + 's前') +
      ' <span class="dot ' + (m.error ? 'err' : 'ok') + '"></span>';
    $('#head-price').textContent = usd(price, 1);
    const chip = $('#head-chg');
    chip.className = 'chg ' + (up === null ? '' : up ? 'up' : 'down');
    chip.textContent = typeof chg === 'number' ? (up ? '+' : '') + chg.toFixed(2) + '%' : '—';
    chip.style.display = 'inline-block';
    $('#head-extra').textContent = [
      '24h ' + usd(m.low24, 0) + '–' + usd(m.high24, 0),
      m.funding !== null && m.funding !== undefined ? '费率 ' + m.funding.toFixed(4) + '%' : '',
      m.oi ? 'OI ' + num(m.oi, 1) + '亿' : '',
      m.atr ? 'ATR ' + usd(m.atr, 1) : ''
    ].filter(Boolean).join(' · ');
  }

  /* ---------- 视图：行情 ---------- */
  function viewMarket() {
    const s = snap(), m = MK.state, c = cfg();
    const range = s.high24 - s.low24;
    const r382 = s.low24 + range * 0.382, r500 = s.low24 + range * 0.5, r618 = s.low24 + range * 0.618;
    const events = (c.events || []).map(e => ({ ...e, d: daysTo(e.date) })).filter(e => e.d >= -1);
    const rows = [
      ['空头清算带', s.shortLiq, s.shortLiq / s.price - 1, 'y'],
      ['0.382 回撤', r382, r382 / s.price - 1, ''],
      ['0.5 回撤', r500, r500 / s.price - 1, ''],
      ['0.618 回撤', r618, r618 / s.price - 1, ''],
      ['多头清算带', s.longLiq, s.longLiq / s.price - 1, 'y'],
      ['本轮低点', s.low24, s.low24 / s.price - 1, 'r']
    ].map(r => '<div class="lv-row ' + (r[1] > s.price ? 'above' : 'below') + '"><span>' + r[0] + '</span><b class="mono">' + usd(r[1], 1) + '</b><i class="' + (r[1] > s.price ? 'up' : 'down') + '">' + signed(r[2], 1) + '</i></div>').join('');

    return card('K 线 · ETH/USDT', '' +
      '<div class="chart-wrap"><canvas id="chart"></canvas></div>' +
      '<div class="intervals">' + c.data.intervals.map(iv => '<button data-action="interval" data-iv="' + iv + '" class="' + (st.interval === iv ? 'on' : '') + '">' + iv + '</button>').join('') + '</div>' +
      '<p class="note">横线：黄色=清算带，灰虚线=回撤位。数据 ' + (m.source || '手动') + '，页面可见时每 ' + c.data.pollSec + ' 秒刷新。</p>') +
      card('关键位', '<div class="levels">' + rows + '</div>') +
      monitorCard() +
      card('盘面', '' +
        kv('24h 成交额', m.volume24 ? usd(m.volume24) : '—') +
        kv('资金费率', m.funding === null || m.funding === undefined ? '—' : (m.funding >= 0 ? '+' : '') + m.funding.toFixed(4) + '%/8h', m.funding > 0 ? 'up' : 'down') +
        kv('OI', m.oi ? num(m.oi, 1) + ' 亿美元' + (m.oiChangePct === null ? '' : '（24h ' + signed(m.oiChangePct / 100) + '）') : '—') +
        kv('1h ATR', m.atr ? usd(m.atr, 1) + '（' + pct(m.atr / s.price, 2) + '）' : '—') +
        kv('MVRV', st.manual.mvrv.toFixed(2) + '（' + mvrvBand(st.manual.mvrv).note + '）') +
        kv('ETH/BTC', num(s.price / st.manual.btc, 5))) +
      card('事件日历', '<ul class="list">' + events.map(e => '<li><div class="ico">' + (e.d <= 1 ? '🔔' : '📅') + '</div><div><div>' + esc(e.label) + '</div><div class="sub">' + e.date + ' · ' + (e.d === 0 ? '今天' : e.d + ' 天后') + '</div></div></li>').join('') + '</ul>');
  }

  /* ---------- 图表 ---------- */
  function drawChart() {
    const cv = document.getElementById('chart');
    if (!cv) return;
    const box = cv.parentElement.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    const W = Math.max(280, Math.floor(box.width - 2));
    const H = 232;
    cv.width = W * dpr; cv.height = H * dpr; cv.style.width = W + 'px'; cv.style.height = H + 'px';
    const ctx = cv.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);
    const ks = MK.state.klines;
    const s = snap();
    const levels = [
      { p: s.shortLiq, c: '#f0b90b', t: '空头清算' },
      { p: s.longLiq, c: '#f0b90b', t: '多头清算' },
      { p: s.low24 + (s.high24 - s.low24) * 0.382, c: '#5f7488', t: '0.382' },
      { p: s.high24, c: '#5f7488', t: '区间高' }
    ];
    if (!ks || ks.length < 2) {
      ctx.fillStyle = '#5f7488'; ctx.font = '12px sans-serif'; ctx.fillText('等待行情…（可手动输入价格）', 12, H / 2);
      return;
    }
    const padL = 6, padR = 56, padT = 12, padB = 18, volH = 34;
    const n = ks.length;
    let lo = Math.min(...ks.map(k => k[3])), hi = Math.max(...ks.map(k => k[2]));
    levels.forEach(l => { if (l.p) { lo = Math.min(lo, l.p); hi = Math.max(hi, l.p); } });
    const pad = (hi - lo) * 0.04 || 1;
    lo -= pad; hi += pad;
    const plotH = H - padT - padB - volH - 6;
    const xf = i => padL + (i + 0.5) * (W - padL - padR) / n;
    const yf = v => padT + (hi - v) / (hi - lo) * plotH;
    const cw = Math.max(1.5, (W - padL - padR) / n * 0.62);

    // 网格
    ctx.strokeStyle = 'rgba(255,255,255,.06)'; ctx.fillStyle = '#5f7488'; ctx.font = '10px ui-monospace,monospace';
    for (let g = 0; g <= 3; g++) {
      const v = lo + (hi - lo) * g / 3, y = yf(v);
      ctx.beginPath(); ctx.moveTo(padL, y); ctx.lineTo(W - padR, y); ctx.stroke();
      ctx.fillText(usd(v, 0), W - padR + 6, y + 3);
    }
    // 成交量
    const vmax = Math.max(...ks.map(k => k[5])) || 1;
    ks.forEach((k, i) => {
      const h = (k[5] / vmax) * volH;
      ctx.fillStyle = k[4] >= k[1] ? 'rgba(53,208,127,.35)' : 'rgba(255,92,92,.35)';
      ctx.fillRect(xf(i) - cw / 2, H - padB - h, cw, h);
    });
    // K 线
    ks.forEach((k, i) => {
      const o = k[1], h = k[2], l = k[3], cl = k[4];
      const up = cl >= o;
      ctx.strokeStyle = up ? '#35d07f' : '#ff5c5c';
      ctx.fillStyle = up ? '#35d07f' : '#ff5c5c';
      const x = xf(i);
      ctx.beginPath(); ctx.moveTo(x, yf(h)); ctx.lineTo(x, yf(l)); ctx.stroke();
      const y1 = yf(Math.max(o, cl)), y2 = yf(Math.min(o, cl));
      ctx.fillRect(x - cw / 2, y1, cw, Math.max(1, y2 - y1));
    });
    // 水平线
    levels.forEach(l => {
      if (!l.p || l.p < lo || l.p > hi) return;
      const y = yf(l.p);
      ctx.setLineDash(l.t.indexOf('清算') >= 0 ? [4, 4] : [2, 3]);
      ctx.strokeStyle = l.c; ctx.globalAlpha = 0.9;
      ctx.beginPath(); ctx.moveTo(padL, y); ctx.lineTo(W - padR, y); ctx.stroke();
      ctx.globalAlpha = 1; ctx.fillStyle = l.c; ctx.font = '9px sans-serif';
      ctx.fillText(l.t + ' ' + usd(l.p, 0), padL + 4, y - 3);
    });
    ctx.setLineDash([]);
    // 最新价
    const last = ks[ks.length - 1][4], ly = yf(last);
    ctx.strokeStyle = '#4da3ff'; ctx.beginPath(); ctx.moveTo(padL, ly); ctx.lineTo(W - padR, ly); ctx.stroke();
    ctx.fillStyle = '#4da3ff'; ctx.fillRect(W - padR, ly - 9, padR, 18);
    ctx.fillStyle = '#04121f'; ctx.font = 'bold 10px ui-monospace,monospace';
    ctx.fillText(usd(last, 1), W - padR + 5, ly + 3);
  }

  /* ---------- 视图：短线 ---------- */
  function viewShort() {
    const s = snap(), pv = planVals(), A = calcPlan(pv.e1, pv.s1, pv.t1), B = calcPlan(pv.e2, pv.s2, pv.t2);
    const flags = autoFlags(), hits = flags.filter(f => f.hit).length;
    const verdict = hits <= 1 ? '🟢 可以 1 档轻仓，止损照挂' : hits <= 3 ? '🟡 减半：只挂 1 档' : '🔴 不挂：空仓等信号';
    const c = cfg();
    const planCard = (name, tag, p, keys, cls) =>
      card(name + ' <span class="tag ' + cls + '">' + tag + '</span>', '' +
        '<div class="ticket">' +
          '<div class="grid3">' +
            '<label class="f">入场<input type="number" step="0.1" data-plan="' + keys[0] + '" value="' + p.entry + '"></label>' +
            '<label class="f">止损<input type="number" step="0.1" data-plan="' + keys[1] + '" value="' + p.stop + '"></label>' +
            '<label class="f">止盈<input type="number" step="0.1" data-plan="' + keys[2] + '" value="' + p.tp + '"></label>' +
          '</div>' +
          '<div class="ticket-stats">' +
            '<div><small>R:R</small><b class="' + (p.rr >= 1.5 ? 'up' : 'yellow') + '">' + p.rr.toFixed(2) + '</b></div>' +
            '<div><small>净 R:R</small><b>' + p.netRr.toFixed(2) + '</b></div>' +
            '<div><small>最小单风险</small><b>' + usd(p.minRisk, 1) + '</b></div>' +
            '<div><small>保证金</small><b>' + usd(p.margin, 1) + '</b></div>' +
          '</div>' +
          '<button class="btn ghost small" data-action="copy-plan" data-plan="' + [name, p.entry, p.stop, p.tp, p.rr.toFixed(2)].join('|') + '">复制下单参数</button>' +
        '</div>', 'pad0');

    return '' +
      card('数据（自动带入）', '' +
        '<div class="grid2">' +
          '<label class="f">本轮高点<input type="number" step="0.1" data-manual="high" value="' + s.high24 + '"></label>' +
          '<label class="f">本轮低点<input type="number" step="0.1" data-manual="low" value="' + s.low24 + '"></label>' +
          '<label class="f">空头清算带<input type="number" step="0.1" data-manual="shortLiq" value="' + s.shortLiq + '"></label>' +
          '<label class="f">多头清算带<input type="number" step="0.1" data-manual="longLiq" value="' + s.longLiq + '"></label>' +
        '</div>' +
        '<button class="btn ghost small" data-action="reset-plan">↺ 套用建议位（清算带/回撤位）</button>' +
        '<p class="note">现价 ' + usd(s.price, 1) + ' · ' + (MK.state.source || '手动') + '。清算带/区间需按最新 Coinglass、盘面手动更新。</p>') +
      planCard('计划 A · 反抽空（主）', '空', A, ['e1', 's1', 't1'], 'red') +
      planCard('计划 B · 深跌接多（备）', '多', B, ['e2', 's2', 't2'], 'green') +
      card('下单前检查 ' + hits + '/5', '<div class="flags">' +
        flags.map(f => '<div class="flag ' + (f.hit ? 'hit' : '') + '">' + (f.hit ? '✔' : '✘') + ' ' + f.label + '</div>').join('') +
        '<div class="verdict">' + verdict + '</div>' +
        '<p class="note">检查项自动读取：ETF 用「更多」里手填的净流；费率/OI 用实时行情；事件按日历。风险项越多越少做。</p></div>') +
      card('成本', '<div class="note">' + (c.costs.note || '') + ' · 吃单 ' + c.costs.takerPct + '%/边 · 滑点 ' + c.costs.slippagePct + '%/边 · 净 R:R 已扣双边成本。</div>');
  }

  /* ---------- 视图：长线 ---------- */
  function viewLong() {
    const s = snap(), c = cfg(), L = c.long;
    const dd = s.price / L.ath - 1;
    const band = mvrvBand(st.manual.mvrv);
    const dca = st.budget * st.dcaRatio, opp = st.budget * (1 - st.dcaRatio);
    const wsum = L.tranches.reduce((a, t) => a + t.weight, 0);
    const monthly = dca / 12;
    const totalEth = st.buys.reduce((a, b) => a + b.usd / b.price, 0);
    const totalUsd = st.buys.reduce((a, b) => a + b.usd, 0);
    const avg = totalEth ? totalUsd / totalEth : 0;
    const pnl = totalEth * s.price - totalUsd;
    const rows = L.tranches.map(t => {
      const trig = s.price <= t.price;
      return '<tr class="' + (trig ? 'now' : '') + '"><td>' + t.label + '<div class="sub dim">' + (trig ? '<span class="badge g">已进入</span>' : '还差 ' + pct(t.price / s.price - 1, 1)) + '</div></td>' +
        '<td class="mono">' + usd(t.price) + '</td><td class="mono">' + usd(opp * t.weight / wsum) + '</td>' +
        '<td><button class="btn small ghost" data-action="fill-tranche" data-price="' + t.price + '">记</button></td></tr>';
    }).join('');
    const buys = st.buys.slice().reverse().map(b => '<tr><td>' + esc(b.date) + '<div class="sub dim">' + (b.kind === 'dca' ? '定投' : '档位') + '</div></td><td class="mono">' + usd(b.price) + '</td><td class="mono">' + usd(b.usd) + '</td><td><button class="btn small danger" data-action="del-buy" data-id="' + b.id + '">删</button></td></tr>').join('');

    return '' +
      card('长线估值', '<div class="grid3">' +
        '<div><small>现价</small><div class="big">' + usd(s.price, 0) + '</div></div>' +
        '<div><small>ATH 回撤</small><div class="big down">' + pct(dd, 1) + '</div></div>' +
        '<div><small>MVRV</small><div class="big">' + st.manual.mvrv.toFixed(2) + '</div></div>' +
        '</div>' + kv('当前档位', L.tranches.filter(t => s.price <= t.price)[0] ? L.tranches.filter(t => s.price <= t.price)[0].label : '未触发') +
        kv('MVRV 系数', '×' + band.mult.toFixed(1) + '（' + band.note + '）') +
        kv('本月建议定投', usd(monthly * band.mult), 'up') +
        '<div class="grid2" style="margin-top:10px">' +
          '<label class="f">总预算 USD<input type="number" step="100" data-field="budget" value="' + st.budget + '"></label>' +
          '<label class="f">时间定投占比<input type="number" step="0.05" data-field="dcaRatio" value="' + st.dcaRatio + '"></label>' +
        '</div>') +
      card('ATH 回撤阶梯', '<table><thead><tr><th>档位</th><th>价格</th><th>计划金额</th><th></th></tr></thead><tbody>' + rows + '</tbody></table><p class="note">单档金额 = 机会资金 × 权重 ÷ 总权重；到档才买。</p>') +
      card('持仓与定投', kv('累计投入', usd(totalUsd)) + kv('累计 ETH', totalEth.toFixed(4)) + kv('平均成本', avg ? usd(avg) : '—') +
        kv('浮动盈亏', (pnl >= 0 ? '+' : '') + usd(pnl) + '（' + (totalUsd ? pct(pnl / totalUsd, 1) : '—') + '）', pnl >= 0 ? 'up' : 'down') +
        '<div class="row" style="margin-top:10px"><label class="f" style="flex:1">价格<input type="number" step="0.1" id="buy-price" value="' + s.price + '"></label>' +
        '<label class="f" style="flex:1">金额 USD<input type="number" step="10" id="buy-usd" value="' + Math.round(monthly * band.mult) + '"></label></div>' +
        '<button class="btn" data-action="add-buy">记录一笔买入</button>' +
        (st.buys.length ? '<table style="margin-top:10px"><thead><tr><th>日期</th><th>价格</th><th>金额</th><th></th></tr></thead><tbody>' + buys + '</tbody></table>' : '')) +
      card('长线纪律', '<p class="note">只用闲钱、不加杠杆、不追价；单日暴跌也只执行计划内一档。MVRV &gt; ' + L.trim.mvrvHigh + ' 或价格 &gt; 成本 ' + L.trim.costMultiple + ' 倍时，分批减 ' + pct(L.trim.ratio, 0) + '。</p>');
  }

  /* ---------- 视图：报告 ---------- */
  function viewReport() {
    const c = cfg(), s = snap();
    const local = st.reports.slice().reverse();
    const list = local.length ? local.map(r =>
      '<details class="rep"><summary><b>' + esc(r.title) + '</b><span class="sub dim">' + new Date(r.time).toLocaleString('zh-CN') + ' · ' + (r.source || 'local') + '</span></summary>' +
      '<pre class="report">' + esc(r.body) + '</pre>' +
      '<div class="row"><button class="btn ghost small" data-action="copy-report" data-id="' + r.id + '">复制</button>' +
      '<button class="btn ghost small" data-action="push-report" data-id="' + r.id + '">推到手机(ntfy)</button>' +
      '<button class="btn small danger" data-action="del-report" data-id="' + r.id + '">删除</button></div></details>').join('') :
      '<p class="note">还没有报告。点上面按钮生成，或等云端 08:00/18:00 自动推送。</p>';

    return '' +
      card('自动报告排程', kv('短线日报', '每天 08:00 / 18:00（北京时间）') +
        kv('长线报告', '每 3 天 08:00') +
        kv('生成方式', '云端 GitHub Actions（免费）→ 推送 Bark / ntfy / Telegram / 钉钉') +
        '<p class="note">页面关闭也能生成，因为跑在云端；本机 PWA 只负责展示与手动一键生成。</p>') +
      card('一键生成（本机）', '<div class="row">' +
        '<button class="btn" data-action="gen-short">生成短线日报</button>' +
        '<button class="btn ghost" data-action="gen-long">生成长线报告</button></div>' +
        '<p class="note">用当前行情 + 下方手动参数即时生成，存本机并显示在下方；可复制、可推送到手机。</p>') +
      card('手机推送设置（ntfy，免费）', '<label class="f">ntfy topic（如 eth-lead-8f3k2）<input type="text" data-field="ntfy" value="' + esc(st.ntfy) + '" placeholder="在手机 ntfy App 里订阅同名 topic"></label>' +
        '<p class="note">手机装 ntfy App → 订阅同一个 topic → 这里填 topic → 报告“推到手机”。云端自动推送则用 scripts 里的环境变量（见 README）。</p>') +
      card('云端最新报告', '<div id="cloud-reports"><p class="note">加载中…</p></div>') +
      card('本机报告（' + local.length + '）', list) +
      card('交易记录', '<div class="grid2">' +
        '<label class="f">日期<input type="date" id="t-date" value="' + today() + '"></label>' +
        '<label class="f">结果 R<input type="number" step="0.1" id="t-r" value="0"></label>' +
        '<label class="f">入场<input type="number" step="0.1" id="t-entry" value="' + s.price + '"></label>' +
        '<label class="f">数量 ETH<input type="number" step="0.01" id="t-size" value="0.01"></label>' +
        '</div><button class="btn" data-action="add-trade">保存交易</button>' +
        (st.trades.length ? '<table style="margin-top:10px"><thead><tr><th>日期</th><th>入场</th><th>数量</th><th>R</th><th></th></tr></thead><tbody>' +
          st.trades.slice().reverse().map(t => '<tr><td>' + esc(t.date) + '</td><td class="mono">' + usd(t.entry) + '</td><td class="mono">' + t.size + '</td><td class="mono ' + (t.rz >= 0 ? 'up' : 'down') + '">' + (t.rz >= 0 ? '+' : '') + Number(t.rz).toFixed(2) + 'R</td><td><button class="btn small danger" data-action="del-trade" data-id="' + t.id + '">删</button></td></tr>').join('') + '</tbody></table>' : ''));
  }

  /* ---------- 视图：更多 ---------- */
  function viewMore() {
    const c = cfg(), meta = c.meta || DEF.meta;
    const log = (meta.changelog || []).map(x => '<li><div class="ico">•</div><div><div>v' + esc(x.v) + ' · ' + esc(x.date) + '</div><div class="sub">' + esc(x.note) + '</div></div></li>').join('');
    return '' +
      card('手动输入（非实时项）', '<div class="grid2">' +
        '<label class="f">MVRV<input type="number" step="0.01" data-manual="mvrv" value="' + st.manual.mvrv + '"></label>' +
        '<label class="f">BTC 现价<input type="number" step="1" data-manual="btc" value="' + st.manual.btc + '"></label>' +
        '<label class="f">ETF 日净流(百万$)<input type="number" step="1" data-manual="etfFlow" value="' + st.manual.etfFlow + '"></label>' +
        '<label class="f">空头清算带<input type="number" step="0.1" data-manual="shortLiq" value="' + st.manual.shortLiq + '"></label>' +
        '<label class="f">多头清算带<input type="number" step="0.1" data-manual="longLiq" value="' + st.manual.longLiq + '"></label>' +
        '<label class="f">本轮高点<input type="number" step="0.1" data-manual="high" value="' + st.manual.high + '"></label>' +
        '<label class="f">本轮低点<input type="number" step="0.1" data-manual="low" value="' + st.manual.low + '"></label>' +
        '<label class="f">ETH 手动价（断网用）<input type="number" step="0.1" data-manual="price" value="' + st.manual.price + '"></label>' +
      '</div>') +
      card('参数设置（迭代入口）', '<textarea id="cfg-json" spellcheck="false">' + esc(JSON.stringify(c, null, 2)) + '</textarea>' +
        '<div class="row" style="margin-top:10px"><button class="btn small" data-action="save-cfg">保存</button><button class="btn small ghost" data-action="reset-cfg">恢复默认</button></div>') +
      card('数据备份', '<div class="row"><button class="btn small ghost" data-action="export">导出 JSON</button><button class="btn small ghost" data-action="import">导入 JSON</button></div><input type="file" id="import-file" accept="application/json" style="display:none">') +
      card('迭代日志', '<ul class="list">' + log + '</ul>') +
      card('部署与成本', '<p class="note">静态页面可放 GitHub Pages / Netlify / Vercel（免费）。定时报告跑在 GitHub Actions（公开仓库免费，私有仓库每月 2000 分钟，足够）。推送用 Bark / ntfy / Telegram（免费）。行情用 Binance / OKX / CoinGecko 公开接口（免费，有速率限制）。合计成本 ≈ $0/月；唯一可选支出是自建 VPS（约 $3–5/月）或付费行情 API。</p>') +
      card('免责声明', '<p class="note">本工具只做记录与计算，不构成投资建议；行情可能延迟或失败，实盘前以交易所数据为准。合约可能亏掉全部保证金，请只用亏得起的钱。</p><p class="foot">' + esc(meta.name) + ' v' + esc(meta.version) + ' · ' + esc(meta.updated) + '</p>');
  }

  /* ---------- 报告生成 ---------- */
  function snapshotForReport() {
    const s = snap();
    return {
      price: s.price, change24: s.change24, high24: s.high24, low24: s.low24,
      volume24: s.volume24, funding: s.funding, oi: s.oi, oiChangePct: s.oiChangePct,
      atr: s.atr, source: s.source, mvrv: s.mvrv, shortLiq: s.shortLiq, longLiq: s.longLiq, equity: 4000
    };
  }
  function genReport(mode, source) {
    const c = cfg();
    const now = new Date();
    const rep = mode === 'long' ? RL.buildLong(snapshotForReport(), c, { now: now, mvrv: st.manual.mvrv }) : RL.buildShort(snapshotForReport(), c, { now: now, etfFlow: st.manual.etfFlow, btc: st.manual.btc });
    rep.id = uid(); rep.source = source || 'local';
    st.reports = st.reports.concat(rep).slice(-60);
    save(); st.tab = 'report'; renderAll(); toast('已生成：' + rep.title);
  }
  function pushNtfy(text) {
    if (!st.ntfy) { toast('先在「报告」页填 ntfy topic'); return; }
    fetch('https://ntfy.sh/' + encodeURIComponent(st.ntfy), {
      method: 'POST', body: text,
      headers: { 'Title': 'ETH-Alert', 'Priority': 'high', 'Tags': 'rotating_light' }
    }).then(r => { if (!r.ok) throw new Error('HTTP ' + r.status); })
      .catch(e => toast('推送失败：' + e.message));
  }

  /* ---------- 大行情轮询 ---------- */
  let monTimer = null;
  function startMon() {
    stopMon();
    if (!st.monitor.on) return;
    const sec = Math.max(5, monCfg().pollSec || 10);
    monTimer = setInterval(checkMon, sec * 1000);
    setTimeout(checkMon, 1200);
  }
  function stopMon() { if (monTimer) { clearInterval(monTimer); monTimer = null; } }
  function showBanner(text) {
    let b = document.getElementById('alert-banner');
    if (!b) { b = document.createElement('div'); b.id = 'alert-banner'; document.body.appendChild(b); }
    b.textContent = text;
    b.classList.add('show');
    clearTimeout(showBanner._t);
    showBanner._t = setTimeout(() => b.classList.remove('show'), 20000);
  }
  async function checkMon() {
    if (st.monitor.busy) return;
    st.monitor.busy = true;
    try {
      const s = await MK.monitorSnapshot();
      st.monitor.lastCheck = Date.now();
      if (!s) { save(); return; }
      const m = monCfg();
      const trig = [];
      if (Math.abs(s.chg5) >= (m.move5mPct || 0.8)) trig.push((s.chg5 > 0 ? '急涨' : '急跌') + ' ' + s.chg5.toFixed(2) + '%（5m）');
      if (Math.abs(s.chg15) >= (m.move15mPct || 1.5)) trig.push((s.chg15 > 0 ? '急涨' : '急跌') + ' ' + s.chg15.toFixed(2) + '%（15m）');
      if (s.volRatio >= (m.volRatio || 3)) trig.push('量比 ' + s.volRatio.toFixed(1) + 'x');
      const lastP = st.monitor.lastPrice;
      if (lastP) (m.levels || []).forEach(lv => {
        if ((lastP < lv && s.price >= lv) || (lastP > lv && s.price <= lv)) trig.push('关键位 ' + num(lv) + ' 突破');
      });
      st.monitor.lastPrice = s.price;
      if (trig.length) {
        const last = st.monitor.alerts[0];
        const cool = (m.cooldownSec || 300) * 1000;
        if (!last || Date.now() - last.ts > cool) {
          const d = new Date();
          const time = String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
          const text = trig.join(' · ') + '，现价 ' + usd(s.price, 1) + '（近 20 分钟 ' + usd(s.low, 0) + '–' + usd(s.high, 0) + '）';
          st.monitor.alerts.unshift({ id: uid(), ts: Date.now(), time: time, price: s.price, text: text });
          st.monitor.alerts = st.monitor.alerts.slice(0, 20);
          save();
          showBanner('⚡ ' + text);
          try { if (navigator.vibrate) navigator.vibrate([80, 40, 80]); } catch (e) { }
          if (m.ntfyPush) pushNtfy(text);
          if (st.tab === 'market') renderAll();
        }
      } else {
        save();
        const el = document.getElementById('mon-status');
        if (el) el.textContent = monitorStatusText();
      }
    } catch (e) { }
    finally { st.monitor.busy = false; }
  }

  function pushReport(rep) {
    if (!st.ntfy) { toast('先在“报告”页填 ntfy topic'); return; }
    fetch('https://ntfy.sh/' + encodeURIComponent(st.ntfy), {
      method: 'POST', body: rep.summary,
      headers: { 'Title': 'ETH-Report', 'Priority': 'default', 'Tags': 'chart_with_upwards_trend' }
    }).then(r => { if (!r.ok) throw new Error('HTTP ' + r.status); toast('已推送到手机 ntfy'); })
      .catch(e => toast('推送失败：' + e.message + '（浏览器跨域）'));
  }
  async function loadCloudReports() {
    const box = $('#cloud-reports');
    if (!box) return;
    const list = [];
    try {
      const r = await fetch('reports/alert-latest.json', { cache: 'no-store' });
      if (r.ok) {
        const a = await r.json();
        if (a && a.summary) list.push({
          title: '⚡ 云端大行情告警 · ' + new Date(a.time).toLocaleString('zh-CN'),
          time: a.time,
          body: a.summary + '\n\n触发：' + (a.triggers || []).join(' / ') + '\n（来自云端 monitor / worker）'
        });
      }
    } catch (e) { }
    for (const name of ['reports/latest-short.json', 'reports/latest-long.json']) {
      try {
        const r = await fetch(name, { cache: 'no-store' });
        if (!r.ok) continue;
        const j = await r.json();
        if (j && j.body) list.push(j);
      } catch (e) { }
    }
    if (!list.length) { box.innerHTML = '<p class="note">未找到云端报告（部署到服务器并运行一次 Actions 后出现；本机打开时该路径可能为空）。</p>'; return; }
    box.innerHTML = list.map(r => '<details class="rep"><summary><b>' + esc(r.title) + '</b><span class="sub dim">' + new Date(r.time).toLocaleString('zh-CN') + '</span></summary><pre class="report">' + esc(r.body) + '</pre>' +
      '<button class="btn ghost small" data-action="copy-report" data-cloud="' + esc(r.time) + '">复制</button></details>').join('');
    window.__cloudReports = list;
  }

  /* ---------- 渲染 ---------- */
  function renderAll() {
    $('#view-market').innerHTML = viewMarket();
    $('#view-short').innerHTML = viewShort();
    $('#view-long').innerHTML = viewLong();
    $('#view-report').innerHTML = viewReport();
    $('#view-more').innerHTML = viewMore();
    document.querySelectorAll('.view').forEach(v => v.classList.remove('active'));
    const el = document.getElementById('view-' + st.tab);
    if (el) el.classList.add('active');
    document.querySelectorAll('#tabbar button').forEach(b => b.classList.toggle('active', b.dataset.tab === st.tab));
    header();
    if (st.tab === 'market') setTimeout(drawChart, 30);
    if (st.tab === 'report') loadCloudReports();
  }

  /* ---------- 事件 ---------- */
  function toast(msg) {
    const t = $('#toast'); t.textContent = msg; t.classList.add('show');
    clearTimeout(toast._t); toast._t = setTimeout(() => t.classList.remove('show'), 2400);
  }
  function setField(k, v) {
    if (k === 'budget' || k === 'dcaRatio') st[k] = v;
    else if (k === 'ntfy') st.ntfy = v;
  }

  document.addEventListener('change', function (e) {
    const t = e.target;
    if (t.id === 'import-file') { handleImport(t); return; }
    if (t.dataset && t.dataset.monitor) {
      if (t.dataset.monitor === 'on') { st.monitor.on = t.checked; save(); startMon(); }
      else if (t.dataset.monitor === 'ntfyPush') { st.monitor.th.ntfyPush = t.checked; save(); }
      renderAll(); return;
    }
    if (t.dataset && t.dataset.mon) {
      const k = t.dataset.mon;
      if (k === 'levels') st.monitor.th.levels = t.value.split(',').map(x => parseFloat(x.trim())).filter(x => !isNaN(x));
      else st.monitor.th[k] = parseFloat(t.value);
      save(); renderAll(); return;
    }
    if (t.dataset.manual) { st.manual[t.dataset.manual] = parseFloat(t.value); save(); renderAll(); return; }
    if (t.dataset.plan) { const v = parseFloat(t.value); if (!isNaN(v)) { st.plan[t.dataset.plan] = v; save(); renderAll(); } return; }
    if (t.dataset.field) { const v = t.type === 'number' ? parseFloat(t.value) : t.value; if (typeof v === 'number' && isNaN(v)) return; setField(t.dataset.field, v); save(); renderAll(); }
  });

  document.addEventListener('click', function (e) {
    const el = e.target.closest('[data-action]');
    if (!el) return;
    const a = el.dataset.action;
    if (a === 'interval') { st.interval = el.dataset.iv; save(); MK.klinesFor(st.interval, cfg().data.klineLimit).then(() => drawChart()); document.querySelectorAll('.intervals button').forEach(b => b.classList.toggle('on', b.dataset.iv === st.interval)); }
    else if (a === 'reset-plan') { st.plan = { e1: null, s1: null, t1: null, e2: null, s2: null, t2: null }; save(); renderAll(); toast('已套用建议位'); }
    else if (a === 'copy-plan') { const t = el.dataset.plan; const txt = 'ETH ' + t.replace(/\|/g, ' · '); copy(txt); }
    else if (a === 'gen-short') genReport('short');
    else if (a === 'gen-long') genReport('long');
    else if (a === 'gen-move') genReport('short', '大行情');
    else if (a === 'mon-check') { toast('检查中…'); checkMon().then(() => renderAll()); }
    else if (a === 'mon-test') { pushNtfy('测试：ETH 大行情监控推送正常'); toast('已尝试推送（需填 ntfy topic）'); }
    else if (a === 'mon-clear') { st.monitor.alerts = []; save(); renderAll(); }
    else if (a === 'push-report') { const r = st.reports.find(x => x.id === el.dataset.id); if (r) pushReport(r); }
    else if (a === 'copy-report') {
      let r = st.reports.find(x => x.id === el.dataset.id);
      if (!r && el.dataset.cloud && window.__cloudReports) r = window.__cloudReports.find(x => String(x.time) === el.dataset.cloud);
      if (r) copy(r.body);
    }
    else if (a === 'del-report') { st.reports = st.reports.filter(x => x.id !== el.dataset.id); save(); renderAll(); }
    else if (a === 'add-buy') {
      const price = parseFloat($('#buy-price').value), amt = parseFloat($('#buy-usd').value);
      if (!price || !amt) { toast('价格/金额要填正数'); return; }
      st.buys.push({ id: uid(), date: today(), price: price, usd: amt, kind: 'dca' }); save(); renderAll(); toast('已记录买入');
    }
    else if (a === 'fill-tranche') { const p = parseFloat(el.dataset.price); const inp = $('#buy-price'); if (inp) inp.value = p; toast('已填价，填金额后点记录'); }
    else if (a === 'del-buy') { st.buys = st.buys.filter(x => x.id !== el.dataset.id); save(); renderAll(); }
    else if (a === 'add-trade') {
      const entry = parseFloat($('#t-entry').value), size = parseFloat($('#t-size').value), rz = parseFloat($('#t-r').value);
      if (isNaN(entry) || isNaN(size) || isNaN(rz)) { toast('填完整'); return; }
      st.trades.push({ id: uid(), date: $('#t-date').value || today(), entry: entry, size: size, rz: rz }); save(); renderAll(); toast('已保存');
    }
    else if (a === 'del-trade') { st.trades = st.trades.filter(x => x.id !== el.dataset.id); save(); renderAll(); }
    else if (a === 'save-cfg') { try { st.cfg = JSON.parse($('#cfg-json').value); save(); renderAll(); toast('参数已保存'); } catch (err) { toast('JSON 错误：' + err.message); } }
    else if (a === 'reset-cfg') { st.cfg = null; save(); renderAll(); toast('已恢复默认'); }
    else if (a === 'export') {
      const blob = new Blob([JSON.stringify({ app: 'eth-dual-strategy', v: 2, at: new Date().toISOString(), state: st }, null, 2)], { type: 'application/json' });
      const u = URL.createObjectURL(blob), a2 = document.createElement('a');
      a2.href = u; a2.download = 'eth-strategy-backup-' + today() + '.json'; a2.click();
      setTimeout(() => URL.revokeObjectURL(u), 2000); toast('已导出');
    }
    else if (a === 'import') { $('#import-file').click(); }
  });

  function copy(txt) {
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(txt).then(() => toast('已复制'), () => toast(txt));
    else toast(txt);
  }
  function handleImport(input) {
    const f = input.files && input.files[0]; if (!f) return;
    const r = new FileReader();
    r.onload = () => {
      try {
        const o = JSON.parse(r.result), s = o.state || o;
        if (s.manual) Object.assign(st.manual, s.manual);
        if (s.plan) Object.assign(st.plan, s.plan);
        if (Array.isArray(s.buys)) st.buys = s.buys;
        if (Array.isArray(s.trades)) st.trades = s.trades;
        if (Array.isArray(s.reports)) st.reports = s.reports;
        if (s.cfg) st.cfg = s.cfg;
        save(); renderAll(); toast('导入成功');
      } catch (err) { toast('导入失败：' + err.message); }
    };
    r.readAsText(f);
  }

  document.querySelectorAll('#tabbar button').forEach(b => b.addEventListener('click', () => {
    st.tab = b.dataset.tab; save(); renderAll();
  }));

  /* ---------- 启动 ---------- */
  load();
  renderAll();
  startMon();
  MK.start(() => {
    header();
    const tag = document.activeElement && document.activeElement.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
    if (st.tab === 'market' || st.tab === 'short' || st.tab === 'long') { renderAll(); }
  }, cfg().data.pollSec);
  if ('serviceWorker' in navigator && location.protocol.indexOf('http') === 0) navigator.serviceWorker.register('./sw.js').catch(() => { });
})();

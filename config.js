/* ============================================================
 * ETH 双策略助手 · 策略参数（v0.2）
 * ------------------------------------------------------------
 * 浏览器和 Node 都能加载（Node 里用 require 拿到同一份配置）：
 *   - 浏览器：window.STRATEGY
 *   - 服务器：require('./config.js')
 * 这是"迭代"的主要入口；也可以在 App「更多 → 参数设置」里在线改。
 * ============================================================ */
(function (root, factory) {
  const C = factory();
  if (typeof module === 'object' && module.exports) module.exports = C;
  else root.STRATEGY = C;
})(typeof self !== 'undefined' ? self : this, function () {
  return {
    meta: {
      name: "ETH 双策略助手",
      version: "0.3.0",
      updated: "2026-12-09",
      changelog: [
        { v: "0.3.0", date: "2026-12-09", note: "加大行情实时监控模块（App 一键开关）+ Node 常驻监控 + Cloudflare Worker 每分钟监控" },
        { v: "0.2.0", date: "2026-12-06", note: "交易软件式界面 + 实时行情/K线 + 自动日报（08:00/18:00）+ 三日长线报告 + 一键生成 + 云端推送脚本" },
        { v: "0.1.0", date: "2026-12-06", note: "首版：长线阶梯吸筹 + 短线回补计算器 + 复盘日志" }
      ]
    },

    /* ---------- 长线现货底部吸筹 ---------- */
    long: {
      ath: 4953.7,
      defaultBudget: 4000,
      defaultDcaRatio: 0.4,
      tranches: [
        { label: "ATH −70%", price: 1486, weight: 1.0 },
        { label: "ATH −75%", price: 1238, weight: 1.5 },
        { label: "ATH −80%", price: 991,  weight: 2.0 },
        { label: "ATH −85%", price: 743,  weight: 2.5 },
        { label: "ATH −90%", price: 495,  weight: 3.0 }
      ],
      mvrvBands: [
        { min: 0.90, mult: 0.0, note: "不买，等回落" },
        { min: 0.80, mult: 0.5, note: "轻仓试探" },
        { min: 0.60, mult: 1.0, note: "正常定投" },
        { min: 0.50, mult: 1.5, note: "加倍吸筹" },
        { min: 0.00, mult: 2.5, note: "重仓区间" }
      ],
      trim: { mvrvHigh: 2.0, costMultiple: 2.5, ratio: 0.3 },
      reportEveryDays: 3,
      reportHour: 8
    },

    /* ---------- 短线回补 / 修复 ---------- */
    short: {
      minEth: 0.01,
      leverage: 3,
      riskPct: 0.2,
      defaultHigh: 1597.5,
      defaultLow: 1242.7,
      shortLiq: 1481,
      longLiq: 1342,
      retrace: [0.382, 0.5, 0.618],
      reportHours: [8, 18]
    },

    /* ---------- 交易成本（用于净 R:R） ---------- */
    costs: {
      takerPct: 0.05,      // 单边吃单手续费 %
      makerPct: 0.02,
      slippagePct: 0.05,   // 单边预估滑点 %
      note: "0.01 ETH 一档时，手续费+滑点约 $0.05–0.15，通常 < 风险的 0.3%"
    },

    /* ---------- 行情数据 ---------- */
    data: {
      pollSec: 20,             // 页面可见时刷新间隔（秒）
      klineLimit: 96,
      intervals: ["15m", "1h", "4h", "1d"],
      sources: ["binance", "okx", "coingecko"]
    },

    /* ---------- 通知 ---------- */
    notify: { prefix: "[ETH策略]" },

    /* ---------- 大行情实时监控（按需开启） ---------- */
    monitor: {
      enabled: false,          // 默认关闭，App 里一键开
      pollSec: 10,             // 开启后每 10 秒检查一次
      move5mPct: 0.8,          // 5 分钟涨跌 ≥ 0.8% 触发
      move15mPct: 1.5,         // 15 分钟涨跌 ≥ 1.5% 触发
      volRatio: 3.0,           // 5 分钟量比 ≥ 3 倍触发
      levels: [1401, 1440, 1484, 1500],   // 关键位突破触发
      cooldownSec: 300,        // 同类提醒冷却 5 分钟
      ntfyPush: false,         // 触发时是否推到手机（需在报告页填 ntfy topic）
      note: "大行情模块：只在开启期间轮询，不占云端资源；适合猛涨猛跌时临时打开"
    },

    /* ---------- 事件日历 ---------- */
    events: [
      { date: "2026-12-07", label: "周一：美股开盘 / ETF 数据窗口" },
      { date: "2026-12-08", label: "FOMC 议息会议（12/8–12/9）" },
      { date: "2026-12-25", label: "ETH 大额期权到期" }
    ]
  };
});

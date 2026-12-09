/* UI 冒烟测试：用最小 DOM 桩加载 app.js，验证五个视图都渲染出来
 * 运行：node scripts/test-ui.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

global.window = {};
window.STRATEGY = require(path.join(ROOT, 'config.js'));
window.ReportLogic = require(path.join(ROOT, 'report.js'));

const mkEl = () => ({
  innerHTML: '', textContent: '', value: '', dataset: {}, style: {},
  classList: { add() { }, remove() { }, toggle() { } },
  addEventListener() { }, click() { }, appendChild() { },
  parentElement: { getBoundingClientRect: () => ({ width: 360, height: 230 }) },
  getBoundingClientRect: () => ({ width: 360, height: 230 }),
  getContext: () => ({ setTransform() { }, clearRect() { }, beginPath() { }, moveTo() { }, lineTo() { }, stroke() { }, fill() { }, fillRect() { }, fillText() { }, setLineDash() { } })
});
const reg = {};
global.document = {
  querySelector: (s) => reg[s] || (reg[s] = mkEl()),
  querySelectorAll: () => [],
  getElementById: (s) => reg['#' + s] || (reg['#' + s] = mkEl()),
  addEventListener: () => { },
  createElement: () => mkEl(),
  hidden: false
};
global.localStorage = { getItem: () => null, setItem: () => { }, removeItem: () => { } };
Object.defineProperty(global, 'navigator', { value: {}, configurable: true, writable: true });
Object.defineProperty(global, 'location', { value: { protocol: 'file:' }, configurable: true, writable: true });
global.FileReader = function () { };
global.Blob = function () { };
global.URL = { createObjectURL: () => '', revokeObjectURL: () => { } };
global.fetch = () => Promise.reject(new Error('offline'));

window.Market = {
  state: { price: 1440, change24: 10.1, high24: 1453.9, low24: 1242.7, volume24: 4.7e9, funding: 0.0031, oi: 186.4, oiChangePct: 5.85, atr: 26, source: 'test', updatedAt: Date.now(), klines: [] },
  start() { }, stop() { }, klinesFor() { return Promise.resolve([]); }, refresh() { return Promise.resolve(); }
};

const src = fs.readFileSync(path.join(ROOT, 'app.js'), 'utf8');
eval(src);

const checks = [
  ['行情视图', (reg['#view-market'].innerHTML || '').includes('K 线')],
  ['行情含关键位', (reg['#view-market'].innerHTML || '').includes('关键位')],
  ['短线计划 A', (reg['#view-short'].innerHTML || '').includes('计划 A')],
  ['短线计划 B', (reg['#view-short'].innerHTML || '').includes('计划 B')],
  ['短线净R:R', (reg['#view-short'].innerHTML || '').includes('净 R:R')],
  ['长线阶梯', (reg['#view-long'].innerHTML || '').includes('ATH 回撤阶梯')],
  ['报告排程', (reg['#view-report'].innerHTML || '').includes('自动报告排程')],
  ['报告一键生成', (reg['#view-report'].innerHTML || '').includes('生成短线日报')],
  ['更多参数设置', (reg['#view-more'].innerHTML || '').includes('参数设置')],
  ['更多部署成本', (reg['#view-more'].innerHTML || '').includes('GitHub Actions')]
];
let bad = 0;
checks.forEach(([n, ok]) => { console.log((ok ? 'PASS' : 'FAIL') + ' · ' + n); if (!ok) bad++; });
if (bad) { console.error(bad + ' failed'); process.exit(1); }
console.log('UI SMOKE OK');
process.exit(0);

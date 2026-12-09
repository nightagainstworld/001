/* 报告逻辑冒烟测试：node scripts/test-report.mjs */
import assert from 'node:assert';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CFG = require(path.join(ROOT, 'config.js'));
const RL = require(path.join(ROOT, 'report.js'));

const snap = {
  price: 1440, change24: 10.1, high24: 1597.5, low24: 1242.7, volume24: 4.7e9,
  funding: 0.0031, oi: 186.4, oiChangePct: 5.85, atr: 26, source: 'test',
  mvrv: 0.58, shortLiq: 1481, longLiq: 1342, equity: 4000
};
const now = new Date('2026-12-06T10:00:00Z');

// ATR
const klines = [];
for (let i = 0; i < 20; i++) klines.push([i * 3600000, 100 + i, 110 + i, 90 + i, 105 + i, 10]);
const a = RL.atr(klines, 14);
assert.ok(a > 0, 'ATR 应为正数');

// 短线
const s = RL.buildShort(snap, CFG, { now, etfFlow: -70, btc: 43000, eventSoon: true });
assert.ok(s.body.includes('计划 A'), '短线报告应包含计划 A');
assert.ok(s.body.includes('计划 B'), '短线报告应包含计划 B');
assert.ok(s.plans.short.rr > 0, '空单 R:R 应大于 0');
assert.ok(s.plans.short.netRr > 0, '净 R:R 应大于 0');
assert.ok(s.summary.length > 10, 'summary 应有内容');

// 长线
const l = RL.buildLong(snap, CFG, { now, mvrv: 0.58 });
assert.ok(l.body.includes('长线吸筹'), '长线报告标题');
assert.ok(l.body.includes('ATH'), '长线报告应含 ATH 回撤');
assert.strictEqual(typeof l.drawdown, 'number');

// 排程
assert.strictEqual(typeof RL.isLongDue(now, CFG), 'boolean');

// 成本计算
const p = RL.planCalc(1500, 1560, 1380, snap, CFG);
assert.ok(p.costUsd > 0, '成本应大于 0');
assert.ok(p.netRr < p.rr, '净 R:R 应小于名义 R:R');

console.log('REPORT TESTS OK');
console.log('— 短线摘要：' + s.summary);
console.log('— 长线摘要：' + l.summary);

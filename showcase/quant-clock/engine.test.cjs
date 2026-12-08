'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const Engine = require('./engine.js');
const Audit = require('./audit.js');
const { review } = require('./gateway.cjs');

const closeTo = (actual, expected) => assert(Math.abs(actual - expected) < 1e-12, `${actual} != ${expected}`);

test('the same seed reproduces bars; the three test windows partition the holding periods', () => {
  const run = Engine.run();
  assert.deepEqual(run.bars, Engine.run().bars);
  assert.notDeepEqual(run.bars, Engine.run({ ...run.config, seed: 43 }).bars);
  const windows = ['trend', 'reversal', 'chop'].flatMap(window =>
    Engine.run({ ...run.config, window }).results.clean.rows.map(row => row.fill));
  assert.deepEqual(windows, run.results.clean.rows.map(row => row.fill));
  assert.equal(run.results.leak.violations, 150);
  assert.equal(run.results.clean.violations, 0);
});

test('mutating a future price changes the leaked position but leaves the causal position fixed', () => {
  const original = [100, 110, 100, 120, 100];
  const changed = [100, 110, 100, 80, 100];
  const rowAtFirstFill = (bars, kind) => Engine.backtest(bars, { kind, bps: 0 }).rows[0];
  const safe = rowAtFirstFill(original, 'clean');
  const safeAfter = rowAtFirstFill(changed, 'clean');
  assert.equal(safe.source, safe.decision);
  assert(safe.decision < safe.fill);
  assert.equal(safe.position, safeAfter.position);
  assert.notEqual(safe.marketReturn, safeAfter.marketReturn);
  assert.equal(rowAtFirstFill(original, 'leak').position, 1);
  assert.equal(rowAtFirstFill(changed, 'leak').position, 0);
});

test('buy costs, terminal liquidation, and the interval net return reconcile by hand', () => {
  const bps = 25;
  const rate = bps / 10000;
  const result = Engine.backtest([100, 110, 100, 120], { kind: 'clean', bps });
  const row = result.rows[0];
  const notional = 1 / (1 + rate);
  assert.equal(result.fills, 2);
  assert.equal(row.trade, 'buy');
  assert.equal(row.liquidation, true);
  closeTo(row.openingFee, notional * rate);
  closeTo(row.closingFee, notional * 1.2 * rate);
  closeTo(result.equity, notional * 1.2 * (1 - rate));
  closeTo(row.netReturn, result.net);
});

test('remaining in cash incurs no fees; remaining invested does not create recurring fills', () => {
  const cash = Engine.backtest([110, 100, 90, 100], { kind: 'clean', bps: 25 });
  assert.equal(cash.fills, 0);
  assert.equal(cash.equity, 1);
  const stock = Engine.backtest([100, 110, 120, 118, 117], { kind: 'hold', bps: 25 });
  assert.equal(stock.fills, 2);
  closeTo(stock.equity, 1 / 1.0025 * (117 / 120) * .9975);
  closeTo(stock.drawdown, 1 - stock.equity);
});

test('the cost audit reruns the same fills and windows use independent ledgers', () => {
  const run = Engine.run();
  const costs = Audit.execute('costs', run);
  assert.equal(costs.rows[0][0], 0);
  assert.equal(costs.rows[1][1], run.results.clean.net);
  assert(costs.rows.every((row, index, rows) => index === 0 || row[1] < rows[index - 1][1]));
  assert.equal(Audit.execute('windows', run).rows.length, 3);
  assert.equal(Audit.execute('clock', run).evidence.source, 3);
});

test('invalid configuration, window bounds, prices and tool IDs stop cleanly', () => {
  assert.throws(() => Engine.run({ ...Engine.DEFAULT, seed: 0 }), /种子/);
  assert.throws(() => Engine.run({ ...Engine.DEFAULT, bps: 151 }), /费用/);
  assert.throws(() => Engine.backtest([100, 101, 102, 103], { kind: 'clean', bps: 0, last: 3 }), /超出范围/);
  assert.throws(() => Engine.backtest([100, , 102, 103], { kind: 'clean', bps: 0 }), /正数/);
  assert.throws(() => Audit.execute('unknown', Engine.run()), /超出/);
});

test('the model selects an allowed tool; only the engine supplies evidence; invalid output falls back', async () => {
  const input = { question: '这个结果站得住吗？', config: Engine.DEFAULT };
  const accepted = await review(input, { ask: async () => ({ check: 'windows', tokens: 7, rows: ['made up'] }) });
  assert.equal(accepted.mode, 'model');
  assert.equal(accepted.check, 'windows');
  assert.deepEqual(accepted.result, Audit.execute('windows', Engine.run()));
  const fallback = await review({ ...input, question: '每次扣一点会怎样？' }, { ask: async () => ({ check: 'unknown' }) });
  assert.equal(fallback.mode, 'rules');
  assert.equal(fallback.check, 'costs');
});

test('an unambiguous phrase constrains an incorrect model selection and both are recorded', async () => {
  const result = await review({ question: '有没有看过未来价格？', config: Engine.DEFAULT }, {
    ask: async () => ({ check: 'costs', tokens: 7 })
  });
  assert.equal(result.modelChoice, 'costs');
  assert.equal(result.check, 'clock');
  assert.deepEqual(result.clue, { check: 'clock', phrase: '未来价格' });
  assert.equal(result.result.evidence.source, 3);
  assert.equal(Audit.explicitTopic('费用压力和未来数据都讨论一下'), null);
});

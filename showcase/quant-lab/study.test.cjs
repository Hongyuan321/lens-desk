'use strict';
const assert = require('node:assert/strict');
const test = require('node:test');
const { Readable } = require('node:stream');
const Clock = require('../quant-clock/engine.js');
const Study = require('./study.js');
const Receipt = require('./receipt.js');
const Audit = require('./audit.js');
const { review } = require('./gateway.cjs');
const { createServer } = require('./server.cjs');

test('same parameters reproduce every trial and each training fold has a strict time boundary', async () => {
  const run = Study.run();
  assert.deepEqual(Study.run(), run);
  assert.equal(await Receipt.digest(Study.run()), await Receipt.digest(run));
  assert.equal(run.folds.length, 5);
  assert.equal(run.trialCount, 50);
  for (const fold of run.folds) {
    assert(fold.trainSettlement < fold.decision);
    assert(fold.decision < fold.testFirst);
    assert.equal(fold.trainLast - fold.trainFirst + 1, run.config.train);
    assert.equal(fold.testLast - fold.testFirst + 1, run.config.test);
    assert.equal(fold.trials[0].id, fold.winner);
  }
  assert.equal(run.results.walk.violations, 0);
});

test('a future price mutation alters rewards without altering the decision already taken', () => {
  const config = Study.defaultConfig;
  const base = Clock.market(config.seed);
  const before = Study.run(config, base);
  const edited = [...base];
  edited[before.first + 1] *= 1.10;
  const after = Study.run(config, edited);
  assert.deepEqual(after.folds[0].trials, before.folds[0].trials);
  assert.equal(after.folds[0].winner, before.folds[0].winner);
  assert.equal(after.results.walk.rows[0].position, before.results.walk.rows[0].position);
  assert.notEqual(after.results.walk.rows[0].marketReturn, before.results.walk.rows[0].marketReturn);
});

test('walk-forward is continuous at the fold boundaries and baselines use the same horizon', () => {
  const run = Study.run();
  const { rows } = run.results.walk;
  for (const result of Object.values(run.results)) {
    assert.equal(result.rows[0].fill, run.first);
    assert.equal(result.rows.at(-1).fill, run.last);
    assert.equal(result.rows.length, run.folds.length * run.config.test);
  }
  for (const fold of run.folds.slice(1)) {
    const index = fold.testFirst - run.first;
    assert.equal(rows[index].before, rows[index - 1].equity);
    assert.equal(rows[index - 1].liquidation, false);
  }
  assert.equal(run.hindsightWinner, run.hindsightTrials[0].id);
  assert.equal(run.results.hindsight.net, run.hindsightTrials[0].net);
});

test('fixed-plan fee stress keeps trades constant and the default cost reproduces the run', () => {
  const run = Study.run();
  assert(run.stress.every(row => row.walk.fills === run.results.walk.fills));
  assert.equal(run.stress.find(row => row.bps === run.config.bps).walk.net, run.results.walk.net);
  assert(run.stress[0].walk.net > run.stress.at(-1).walk.net);
  const small = Study.run({ ...run.config, family: 'reversion', train: 70, test: 24 });
  assert.equal(small.folds.length, 2);
  assert.equal(small.trialCount, 10);
  assert(small.folds.every(fold => fold.trials.every(trial => trial.id.startsWith('R'))));
});

test('causal replay rejects future, missing and non-binary decisions', () => {
  const bars = [100, 110, 100, 120];
  const replay = decisions => Clock.replay(bars, { bps: 25, first: 2, decisions });
  assert.throws(() => replay([{ source: 2, signal: .1, position: 1 }]), /信号时点/);
  assert.throws(() => replay([{ source: 1, signal: .1, position: 2 }]), /仓位/);
  assert.throws(() => replay(new Array(1)), /仓位/);
  assert.throws(() => Study.run({ ...Study.defaultConfig, train: 31 }), /超出/);
});

test('receipt detects both a simple edit and an edit with a recomputed hash', async () => {
  const receipt = await Receipt.seal(Study.run());
  assert.equal((await Receipt.verify(receipt, Study.run)).opportunities, 90);
  receipt.notebook.push({ text: '这是使用者留下的独立笔记。' });
  assert.equal((await Receipt.verify(receipt, Study.run)).sha256, receipt.sha256);
  receipt.run.results.walk.net += .1;
  await assert.rejects(Receipt.verify(receipt, Study.run), /SHA-256 不匹配/);
  receipt.sha256 = await Receipt.digest(receipt.run);
  await assert.rejects(Receipt.verify(receipt, Study.run), /重算结果/);
});

test('matrix covers the predeclared seed range and independently repeats each experiment', () => {
  const config = Study.defaultConfig;
  const matrix = Study.matrix(config, { from: 9, count: 4 });
  assert.deepEqual(matrix.rows.map(row => row.seed), [9, 10, 11, 12]);
  for (const row of matrix.rows) {
    const run = Study.run({ ...config, seed: row.seed });
    assert.equal(row.walk, run.results.walk.net);
    assert.equal(row.delta, row.walk - row.hold);
  }
  assert.equal(matrix.summary.beatHold, matrix.rows.filter(row => row.delta > 1e-12).length);
  assert.throws(() => Study.matrix(config, { from: 0xffffffff, count: 2 }), /连续/);
});

test('model action is checked against explicit input; all evidence is recomputed', async () => {
  const config = Study.defaultConfig;
  const fixed = await review({ config, question: '核查隔离期。' }, {
    ask: async () => ({ check: 'selection', report: { rows: ['fake'] }, tokens: 4 })
  });
  assert.equal(fixed.mode, 'model');
  assert.equal(fixed.raw, 'selection');
  assert.equal(fixed.check, 'temporal');
  assert.deepEqual(fixed.report, Audit.execute('temporal', Study.run()));
  const bad = await review({ config, question: '看看费用。' }, { ask: async () => ({ check: 'unknown' }) });
  assert.equal(bad.mode, 'rules');
  assert.equal(bad.check, 'friction');
});

test('local request handler serves the shared clock and validates audit inputs', async () => {
  const server = createServer({ audit: input => review(input, { ask: async () => ({ check: 'temporal' }) }) });
  const handler = server.listeners('request')[0];
  async function request(method, url, body, origin = 'http://127.0.0.1:4185') {
    const req = Readable.from(body == null ? [] : [Buffer.from(body)]);
    Object.assign(req, { method, url, headers: { host: '127.0.0.1:4185', origin, 'content-type': 'application/json' } });
    return new Promise((resolve, reject) => {
      const res = { writeHead(status) { this.status = status; }, setHeader() {}, end(data) { resolve({ status: this.status, data }); } };
      Promise.resolve(handler(req, res)).catch(reject);
    });
  }
  assert.equal((await request('GET', '/quant-clock/engine.js')).status, 200);
  assert.equal((await request('GET', '/data-clock.js')).status, 200);
  assert.equal((await request('GET', '/data-clock-ui.js')).status, 200);
  assert.equal((await request('GET', '/research-notes.js')).status, 200);
  assert.equal((await request('GET', '/macro-ui.js')).status, 200);
  assert.equal((await request('GET', '/macro-events.js')).status, 200);
  assert.equal((await request('GET', '/macro-receipt.js')).status, 200);
  assert.equal((await request('GET', '/bls-payrolls.json')).status, 200);
  assert.equal((await request('GET', '/payroll-vintages.json')).status, 200);
  assert.equal((await request('GET', '/payroll-vintages-earlier.json')).status, 200);
  assert.equal((await request('GET', '/payroll-backfill-ui.js')).status, 200);
  assert.equal((await request('POST', '/api/audit', '{')).status, 400);
  assert.equal((await request('POST', '/api/audit', 'x'.repeat(4097))).status, 413);
  const body = JSON.stringify({ config: Study.defaultConfig, question: '看看时点。' });
  assert.equal((await request('POST', '/api/audit', body, 'https://example.org')).status, 403);
  const result = await request('POST', '/api/audit', body);
  assert.equal(result.status, 200);
  assert.equal(JSON.parse(result.data).report.rows.length, 5);
});

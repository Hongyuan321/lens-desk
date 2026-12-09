'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const DataClock = require('./data-clock.js');
const { matrix } = require('./data-clock-matrix.cjs');

test('zero delay is a paired negative control across the declared seeds', () => {
  const result = matrix({ from: 41, count: 3, delays: [0] });
  const run = result.cases[0];
  assert.deepEqual(run.rows.map(row => row.seed), [41, 42, 43]);
  assert.deepEqual(run.summary, { higher: 0, tied: 3, lower: 0, medianPairedDifference: 0, withWinnerChanges: 0, withSkippedFolds: 0 });
  assert(run.rows.every(row => row.marketFills === row.checkedFills));
});

test('reported differences are between the two paths on the same seed and fee', () => {
  const run = matrix({ from: 40, count: 5, bps: 30, delays: [4, 1] });
  assert.deepEqual(run.cases.map(row => row.delay), [1, 4]);
  for (const item of run.cases) {
    const sample = item.rows.find(row => row.seed === 42);
    const calc = DataClock.run(DataClock.sample(42, item.delay), { candidate: 'M8', bps: 30 }).rolling.compare;
    assert.equal(sample.delta, calc.pointInTime.net - calc.marketClock.net);
    assert.equal(item.summary.higher + item.summary.tied + item.summary.lower, run.count);
    const median = item.rows.map(row => row.delta).sort((a, b) => a - b)[2];
    assert.equal(item.summary.medianPairedDifference, median);
  }
});

test('invalid seed range and duplicate delays are rejected', () => {
  assert.throws(() => matrix({ from: 0xffffffff, count: 2 }), /有效范围/);
  assert.throws(() => matrix({ delays: [1, 1] }), /不能重复/);
  assert.throws(() => matrix({ delays: [5] }), /0 至 4/);
});

'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const DataClock = require('./data-clock.js');
const Study = require('./study.js');
const Clock = require('../quant-clock/engine.js');

const one = { candidate: 'M1', bps: 25 };

test('the three policies agree when every price is available at the event time', () => {
  const result = DataClock.run(DataClock.sample(42, 0));
  assert.equal(result.delayed, 0);
  assert.equal(result.usedOlder, 0);
  assert.deepEqual(result.compare.marketClock, result.compare.strict);
  assert.deepEqual(result.compare.strict, result.compare.lastSeen);
  assert(result.training.every(fold => fold.shift === 0 && fold.latePrices === 0 && fold.originalWinner === fold.eligibleWinner));
  const walk = Study.run().results.walk;
  assert.equal(result.rolling.periods, walk.rows.length);
  assert.equal(result.rolling.skippedFolds, 0);
  assert.equal(result.rolling.compare.checked.net, walk.net);
  assert.deepEqual(result.rolling.compare.marketClock, result.rolling.compare.signalsOnly);
  assert.deepEqual(result.rolling.compare.signalsOnly, result.rolling.compare.checked);
  assert.deepEqual(result.rolling.compare.checked, result.rolling.compare.pointInTime);
});

test('a complete training window with no historically visible signals cannot select a candidate', () => {
  const tape = DataClock.sample(42, 0);
  tape.bars = tape.bars.map(row => ({
    ...row, availableAt: new Date(Date.parse(row.marketAt) + 86400000).toISOString()
  }));
  const result = DataClock.run(tape);
  assert(result.training.every(fold => fold.eligibleWinner && fold.pointInTimeWinner === null && fold.pointInTimeSignals === 0));
  const { rolling } = result;
  assert(rolling.evidence.every(row => row.pointInTimeStatus === 'no-training-signals' && row.positions.pointInTime === 0));
  assert.equal(rolling.pointInTimeNoFit, rolling.periods);
  assert.equal(rolling.compare.pointInTime.fills, 0);
});

test('historical winner derives its coverage from the original decision times', () => {
  const tape = DataClock.sample(42, 4);
  const { training, rolling } = DataClock.run(tape);
  for (const [index, fold] of training.entries()) {
    if (!fold.pointInTimeWinner) continue;
    const candidate = Study.candidates.find(item => item.id === fold.pointInTimeWinner);
    const windows = Study.trainingWindows(Study.defaultConfig, tape.bars.length).windows;
    let count = 0;
    for (let fill = windows[index].trainFirst - fold.shift; fill <= windows[index].trainLast - fold.shift; fill++) {
      const source = fill - 1;
      const [first, end] = [tape.bars[source - candidate.lookback], tape.bars[source]];
      if (first.availableAt <= end.marketAt && end.availableAt <= end.marketAt) count++;
    }
    assert.equal(fold.pointInTimeSignals, count);
  }
  assert(rolling.evidence.filter(row => row.pointInTimeStatus === 'available').every(row => row.pointInTimeRequiredAt <= row.decisionAt));
});

test('out-of-sample ledger follows checked candidates and keeps capital across folds', () => {
  const tape = DataClock.sample(42, 4);
  const result = DataClock.run(tape);
  const { rolling } = result;
  assert.equal(rolling.periods, 90);
  assert.equal(rolling.skippedFolds, 1);
  assert.equal(rolling.checkedNoWindow, 18);
  assert.equal(result.training[2].eligibleWinner, 'R3');
  assert(rolling.evidence.slice(0, 18).every(row => row.status === 'no-window' && row.equity.checked === 1));
  assert(rolling.evidence.filter(row => row.fold === 3).every(row => row.checkedCandidate === 'R3'));
  assert(rolling.evidence.filter(row => row.status === 'available').every(row => row.checkedRequiredAt <= row.decisionAt));
  assert(rolling.evidence.filter(row => row.status === 'late').every(row => row.positions.checked === 0));
  const account = Clock.replay(tape.bars.map(bar => bar.open), {
    first: rolling.evidence[0].fill, bps: 25,
    decisions: rolling.evidence.map(row => ({ source: null, signal: null, position: row.positions.checked }))
  });
  assert.equal(account.net, rolling.compare.checked.net);
  assert.deepEqual(account.rows.map(row => row.equity), rolling.evidence.map(row => row.equity.checked));
});

test('a report at the supported tape limit can still be reopened', () => {
  const tape = DataClock.sample();
  const sample = tape.bars;
  tape.bars = Array.from({ length: 512 }, (_, index) => ({
    marketAt: new Date(Date.UTC(2021, 0, index + 1)).toISOString(),
    availableAt: new Date(Date.UTC(2021, 0, index + 1 + (index % 5 === 0 ? 4 : 0))).toISOString(),
    open: sample[index % sample.length].open
  }));
  const report = DataClock.report(tape);
  assert.deepEqual(DataClock.decode(JSON.stringify(report, null, 2)), tape);
});

test('a late training settlement moves the window back or skips if it lacks warm-up prices', () => {
  const tape = DataClock.sample(42, 0);
  const [first, second] = Study.trainingWindows(Study.defaultConfig, tape.bars.length).windows;
  for (const fold of [first, second]) {
    tape.bars[fold.trainSettlement].availableAt = tape.bars[fold.testFirst].marketAt;
  }
  const { training } = DataClock.run(tape);
  assert.equal(training[0].latePrices, 1);
  assert.equal(training[0].eligibleWinner, null);
  assert.equal(training[0].shift, null);
  assert.equal(training[1].latePrices, 1);
  assert.equal(training[1].shift, 1);
  assert.equal(training[1].eligibleSettlementAt, tape.bars[second.trainSettlement - 1].marketAt);
  assert.equal(training[1].decisionAt, tape.bars[second.decision].marketAt);
  const prices = tape.bars.map(bar => bar.open);
  assert.equal(training[1].eligibleWinner,
    Study.trainingRanking(prices, Study.defaultConfig, second.trainFirst - 1, second.trainLast - 1)[0].id);
});

test('the same cutoff accepts a release at the decision and reports insufficient samples separately', () => {
  const tape = DataClock.sample(42, 0);
  const first = Study.trainingWindows(Study.defaultConfig, tape.bars.length).windows[0];
  tape.bars[first.trainSettlement].availableAt = tape.bars[first.decision].marketAt;
  assert.equal(DataClock.run(tape).training[0].shift, 0);
  tape.bars = tape.bars.slice(0, 20);
  assert.deepEqual(DataClock.run(tape).training, []);
});

test('the latest fully visible pair preserves the candidate lookback when either endpoint is delayed', () => {
  const tape = DataClock.sample(42, 0);
  const points = tape.bars;
  points[2].availableAt = points[5].marketAt;
  const result = DataClock.run(tape, one);
  const newestMissing = result.evidence.find(row => row.decisionAt === points[2].marketAt);
  const previousMissing = result.evidence.find(row => row.decisionAt === points[3].marketAt);
  assert(newestMissing.delayed && previousMissing.delayed);
  assert.equal(newestMissing.strictPosition, 0);
  assert.equal(previousMissing.strictPosition, 0);
  assert.equal(previousMissing.source, 1);
  assert.equal(previousMissing.observedLag, 2);
  assert(result.evidence.every(row => row.sourceReadyAt === null || row.sourceReadyAt <= row.decisionAt));
});

test('no complete visible pair means cash; an observation received exactly at decision is available', () => {
  const tape = DataClock.sample(42, 0);
  tape.bars[1].availableAt = tape.bars[2].marketAt;
  const result = DataClock.run(tape, one);
  assert.equal(result.evidence[0].source, null);
  assert.equal(result.evidence[0].asOfPosition, 0);
  assert.equal(result.noVisiblePair, 1);
  assert.equal(result.evidence[1].decisionAt, tape.bars[1].availableAt);
  assert.equal(result.evidence[1].delayed, false);
  assert.equal(result.evidence[1].observedLag, 0);
});

test('tape input validates canonical order, real dates, finite quotes and visibility chronology', () => {
  const sample = DataClock.sample();
  const mutate = change => {
    const copy = structuredClone(sample);
    change(copy);
    return () => DataClock.validate(copy);
  };
  assert.throws(mutate(tape => { tape.bars[1].marketAt = tape.bars[0].marketAt; }), /第 2 条/);
  assert.throws(mutate(tape => { tape.bars[1].availableAt = tape.bars[0].marketAt; }), /第 2 条/);
  assert.throws(mutate(tape => { tape.bars[0].availableAt = '2020-02-30T09:00:00.000Z'; }), /第 1 条/);
  assert.throws(mutate(tape => { tape.bars[0].open = Infinity; }), /第 1 条/);
  assert.throws(mutate(tape => { tape.version = 2; }), /版本/);
  sample.bars[0].availableAt = '2020-01-01T09:00:00Z';
  assert.equal(DataClock.validate(sample).bars[0].availableAt, '2020-01-01T09:00:00.000Z');
});

test('explicit offsets normalize to the same dataset and do not change any visibility decision', () => {
  const canonical = DataClock.sample(42, 4);
  const mixed = structuredClone(canonical);
  const withOffset = (iso, minutes, suffix) => new Date(Date.parse(iso) + minutes * 60000).toISOString().slice(0, -1) + suffix;
  for (const [index, row] of mixed.bars.entries()) {
    row.marketAt = index % 2 ? withOffset(row.marketAt, -300, '-05:00') : withOffset(row.marketAt, 480, '+08:00');
    row.availableAt = index % 2 ? withOffset(row.availableAt, 480, '+08:00') : withOffset(row.availableAt, -270, '-04:30');
  }
  assert.deepEqual(DataClock.validate(mixed), canonical);
  assert.deepEqual(DataClock.report(mixed), DataClock.report(canonical));
});

test('offsets cannot hide duplicate market times, late chronology or invalid local dates', () => {
  const tape = DataClock.sample(42, 0);
  const corrupt = (index, attr, value) => {
    const changed = structuredClone(tape);
    changed.bars[index][attr] = value;
    return () => DataClock.validate(changed);
  };
  assert.throws(corrupt(1, 'marketAt', '2020-01-01T17:00:00+08:00'), /第 2 条/);
  assert.throws(corrupt(0, 'availableAt', '2020-01-01T16:30:00+08:00'), /第 1 条/);
  assert.throws(corrupt(0, 'availableAt', '2020-02-30T09:00:00+08:00'), /第 1 条/);
  assert.throws(corrupt(0, 'availableAt', '2020-01-01T18:00:00+08:60'), /第 1 条/);
});

test('reopening a report reloads timestamps and ignores any edited analysis', () => {
  const original = DataClock.report(DataClock.sample());
  const edited = structuredClone(original);
  edited.result.delayed = 999;
  edited.result.evidence.length = 0;
  const tape = DataClock.decode(JSON.stringify(edited));
  assert.deepEqual(DataClock.report(tape), original);
  assert.throws(() => DataClock.decode('{'), /有效的/);
  assert.throws(() => DataClock.decode('字'.repeat(Math.floor(DataClock.maxBytes / 3) + 1)), /1 MB/);
});

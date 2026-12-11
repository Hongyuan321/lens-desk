'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const Backfill = require('./payroll-backfill.js');
const sample = require('./payroll-vintages.json');
const earlier = require('./payroll-vintages-earlier.json');
const historical = require('./payroll-vintages-2022.json');

test('the completed window holds 12 consecutive months and 36 estimates with official archive links', () => {
  const rows = Backfill.compile(sample);
  assert.equal(rows.length, 12);
  assert.equal(rows[0].month, '2024-09');
  assert.equal(rows.at(-1).month, '2025-08');
  const versions = rows.flatMap(row => row.versions);
  assert.equal(versions.length, 36);
  assert.equal(new Set(versions.map(version => version.source)).size, 14);
  assert.equal(rows.at(-1).versions[1].publishedAt, '2025-11-20T13:30:00.000Z');
  assert.equal(rows.at(-1).versions[2].source, 'https://www.bls.gov/news.release/archives/empsit_12162025.htm');
});

test('an estimate becomes visible at its exact archived release time and later changes cannot rewrite the first read', () => {
  const june = Backfill.compile(sample).find(row => row.month === '2025-06');
  const at = cutoff => Backfill.asOf(june.versions, cutoff)?.value ?? null;
  assert.equal(at('2025-07-03T12:29:59.999Z'), null);
  assert.equal(at('2025-07-03T12:30:00.000Z'), 147000);
  assert.equal(at('2025-08-01T12:29:59.999Z'), 147000);
  assert.equal(at('2025-08-01T12:30:00.000Z'), 14000);
  assert.equal(at('2025-09-05T12:30:00.000Z'), -13000);
});

test('the 50,000 rule and positive-growth rule each flip two months, with three distinct months in the union', () => {
  const report = Backfill.run(sample);
  assert.deepEqual(report.results.map(({ changed, total, months, alreadyChangedAtSecondRelease }) => ({
    changed, total, months, alreadyChangedAtSecondRelease
  })), [
    { changed: 2, total: 12, months: ['2025-05', '2025-06'], alreadyChangedAtSecondRelease: ['2025-06'] },
    { changed: 2, total: 12, months: ['2025-06', '2025-08'], alreadyChangedAtSecondRelease: ['2025-08'] }
  ]);
  assert.deepEqual(report.anyRuleChanged, ['2025-05', '2025-06', '2025-08']);
  assert.equal(report.valueChanged, 12);
});

test('gaps, missing estimates and duplicate release dates stop the audit', () => {
  const withChange = change => {
    const data = structuredClone(sample);
    change(data.months);
    return () => Backfill.compile(data);
  };
  assert.throws(withChange(rows => { rows[2].month = '2024-12'; }), /按月连续/);
  assert.throws(withChange(rows => { rows[2].estimates[1] = null; }), /估计值/);
  assert.throws(withChange(rows => { rows[2].releases[1] = rows[2].releases[0]; }), /发布时间/);
  assert.throws(withChange(rows => { rows.pop(); }), /12 个月/);
});

test('the normal CLI entry point regenerates the committed evidence byte for byte', () => {
  const fromCLI = execFileSync(process.execPath, [path.join(__dirname, 'payroll-backfill.cjs')]);
  const expected = readFileSync(path.join(__dirname, 'payroll-backfill-evidence.json'));
  assert.deepEqual(fromCLI, expected);
});

test('same calendar months across the contiguous windows produce 0 versus 3 changed months with the same rules', () => {
  const comparison = Backfill.compare(earlier, sample);
  assert.equal(comparison.earlier.sampleFrom, '2023-09');
  assert.equal(comparison.earlier.sampleThrough, '2024-08');
  assert.equal(comparison.earlier.rows.length, 12);
  assert.equal(new Set(comparison.earlier.rows.flatMap(row => row.versions.map(version => version.source))).size, 14);
  assert.deepEqual(comparison.metrics.map(row => [row.earlierChanged, row.laterChanged]), [[0, 2], [0, 2], [0, 3], [12, 12]]);
  assert.equal(comparison.metrics.find(row => row.id === 'any-rule').differencePercentagePoints, 25);
  assert.deepEqual(comparison.earlier.rows.at(-1).versions.map(version => version.value), [142000, 159000, 78000]);
  assert(comparison.earlier.rows.every(row => row.versions.every(version => version.value >= 50000)));
  assert.throws(() => Backfill.compare(earlier, earlier), /不重叠/);
  assert.throws(() => Backfill.compare(sample, earlier), /升序/);
});

test('the comparison CLI rebuilds the paired evidence byte for byte', () => {
  const output = execFileSync(process.execPath, [path.join(__dirname, 'payroll-backfill.cjs'), '--compare']);
  assert.deepEqual(output, readFileSync(path.join(__dirname, 'payroll-window-comparison.json')));
});

test('a temporary revision flip is visible even when the first and third decisions agree', () => {
  const comparison = Backfill.compare(earlier, sample);
  const trace = Backfill.thresholdTrace(comparison, 100000);
  const july = trace.earlier.affected.find(row => row.month === '2024-07');
  assert.equal(trace.earlier.restored, 1);
  assert.equal(trace.earlier.lasting, 1);
  assert.equal(trace.later.restored, 0);
  assert.equal(trace.later.lasting, 2);
  assert.equal(july.restored, true);
  assert.deepEqual(july.versions.map(version => [version.value, version.passed]), [
    [114000, true], [89000, false], [144000, true]
  ]);
  assert.match(july.versions[1].source, /empsit_09062024\.htm/);
  assert.equal(Backfill.thresholdTrace(comparison, 89000).earlier.restored, 0);
  assert.throws(() => Backfill.thresholdTrace(comparison, 100000.5), /整数/);
  const fromCLI = execFileSync(process.execPath, [
    path.join(__dirname, 'payroll-backfill.cjs'), '--compare', '--threshold=100000'
  ]);
  assert.deepEqual(fromCLI, readFileSync(path.join(__dirname, 'payroll-threshold-evidence.json')));
});

test('the threshold sweep changes only after an estimate and covers every integer without gaps', () => {
  const pair = Backfill.compare(earlier, sample);
  const sweep = Backfill.thresholdSweep(pair);
  assert.equal(sweep.from, -26000);
  assert.equal(sweep.through, 353001);
  assert.equal(sweep.intervals.length, 68);
  let next = sweep.from;
  for (const interval of sweep.intervals) {
    assert.equal(interval.from, next);
    assert(interval.through >= interval.from);
    next = interval.through + 1;
    for (const value of [interval.from, interval.through]) {
      const trace = Backfill.thresholdTrace(pair, value);
      for (const key of ['earlier', 'later']) {
        assert.equal(trace[key].lasting, interval[key].lasting);
        assert.equal(trace[key].restored, interval[key].restored);
      }
    }
  }
  assert.equal(next - 1, sweep.through);
  function julyRestored(threshold) {
    return Backfill.thresholdTrace(pair, threshold).earlier.affected.some(row => row.month === '2024-07' && row.restored);
  }
  assert.deepEqual([89000, 89001, 114000, 114001].map(julyRestored), [false, true, true, false]);
  const fromCLI = execFileSync(process.execPath, [path.join(__dirname, 'payroll-backfill.cjs'), '--compare', '--sweep']);
  assert.deepEqual(fromCLI, readFileSync(path.join(__dirname, 'payroll-threshold-sweep.json')));
});

test('an added 12-month window reuses the frozen rules and preserves the two existing reports', () => {
  const series = Backfill.history([historical, earlier, sample]);
  assert.equal(series.sampleFrom, '2022-09');
  assert.equal(series.sampleThrough, '2025-08');
  assert.equal(series.total, 36);
  assert.equal(series.valueChanged, 36);
  assert.deepEqual(series.windows.map(w => w.anyRuleChanged.length), [0, 0, 3]);
  assert.deepEqual(series.windows[0].results.map(rule => rule.changed), [0, 0]);
  const pair = Backfill.compare(earlier, sample);
  assert.deepEqual(series.windows.slice(1), [pair.earlier, pair.later]);
  assert.throws(() => Backfill.history([historical, sample]), /按月连续/);
  const cli = execFileSync(process.execPath, [path.join(__dirname, 'payroll-backfill.cjs'), '--history']);
  assert.deepEqual(cli, readFileSync(path.join(__dirname, 'payroll-window-history.json')));
});

test('the fixed waiting study distinguishes a UTC day from a BLS release date', () => {
  const history = Backfill.history([historical, earlier, sample]);
  const waiting = Backfill.waitingStudy(history);
  assert.equal(waiting.total, 36);
  assert.deepEqual(waiting.scenarios.map(item => [item.days, item.byVersion, item.changed]), [
    [0, [36, 0, 0], 3], [28, [15, 21, 0], 3], [35, [3, 33, 0], 3], [63, [1, 7, 28], 2], [70, [1, 2, 33], 1]
  ]);
  assert.deepEqual(waiting.scenarios.map(item => [item.dateOnlyLeaks, item.dateOnlyDecisionChanges]),
    [[0, 0], [1, 0], [2, 0], [4, 0], [1, 0]]);
  const historyRows = new Map(history.windows.flatMap(item => item.rows).map(row => [row.month, row]));
  for (const scenario of waiting.scenarios) {
    for (const row of scenario.rows) {
      const historicalRow = historyRows.get(row.month);
      assert.equal(Date.parse(row.cutoff) - Date.parse(historicalRow.cutoff), scenario.days * 86400000, row.month);
      assert.equal(row.visible, Backfill.asOf(historicalRow.versions, row.cutoff), row.month);
      assert.equal(row.reference.stage, 3, row.month);
      const dayOnly = historicalRow.versions.findLast(quote => quote.publishedAt.slice(0, 10) <= row.cutoff.slice(0, 10));
      assert.equal(row.dateOnlyLeak?.quote ?? row.visible, dayOnly, row.month);
      if (row.dateOnlyLeak) assert.equal(row.dateOnlyLeak.aheadMs, 3600000, row.month);
    }
  }
  const day70 = waiting.scenarios.at(-1);
  const october = day70.rows.find(row => row.month === '2024-10');
  assert.equal(october.cutoff, '2025-01-10T12:30:00.000Z');
  assert.equal(october.reference.publishedAt, '2025-01-10T13:30:00.000Z');
  assert.equal(october.visible.stage, 2);
  assert.equal(october.dateOnlyLeak.quote, october.reference);
  const august = day70.rows.find(row => row.month === '2025-08');
  assert.equal(august.visible.stage, 1);
  assert.deepEqual(august.differentRules, ['growth']);
  const cli = execFileSync(process.execPath, [path.join(__dirname, 'payroll-backfill.cjs'), '--waiting'], { encoding: 'utf8' });
  assert.equal(cli, JSON.stringify(waiting, null, 2) + '\n');
});

test('a one-minute decision deadline treats a simultaneous arrival as visible and omits unread initial estimates', () => {
  const series = Backfill.history([historical, earlier, sample]);
  const result = Backfill.releaseDelayStudy(series);
  const { decisionDelayMs, scenarios } = result;
  assert.equal(decisionDelayMs, 60000);
  assert.deepEqual(scenarios.map(item => [item.collectionDelayMs, item.total, item.comparable, item.unavailable, item.flipped]),
    [[0, 108, 108, 0, 0], [60000, 108, 108, 0, 0], [120000, 108, 72, 36, 4]]);
  const delayed = scenarios.at(-1);
  assert.deepEqual(delayed.byStage.map(item => [item.stale, item.unavailable, item.flipped]), [[0, 36, 0], [36, 0, 2], [36, 0, 2]]);
  assert.deepEqual(delayed.flippedMonths, ['2025-05', '2025-06', '2025-08']);
  const june = delayed.cases.filter(row => row.month === '2025-06');
  assert.deepEqual(june.map(row => [row.collected.value, row.published.value, row.differentRules]),
    [[147000, 14000, ['gain-50k']], [14000, -13000, ['growth']]]);
  const cli = execFileSync(process.execPath, [path.join(__dirname, 'payroll-backfill.cjs'), '--latency']);
  assert.deepEqual(cli, readFileSync(path.join(__dirname, 'payroll-release-delay.json')));
});

test('each latency threshold band has exactly the same affected releases at either integer boundary', () => {
  const series = Backfill.history([historical, earlier, sample]);
  const sweep = Backfill.releaseLagSweep(series);
  assert.equal(sweep.comparable, 72);
  assert.equal(sweep.unavailable, 36);
  assert.equal(sweep.intervals[0].from, -50000000);
  assert.equal(sweep.intervals.at(-1).through, 50000000);
  let next = -50000000;
  for (const band of sweep.intervals) {
    assert.equal(band.from, next);
    const atStart = Backfill.releaseLagThreshold(sweep, band.from);
    const atEnd = Backfill.releaseLagThreshold(sweep, band.through);
    assert.deepEqual(atStart.cases, atEnd.cases, String(band.from));
    const direct = sweep.comparableRows.filter(row =>
      Math.min(row.collected.value, row.published.value) < band.from &&
      band.from <= Math.max(row.collected.value, row.published.value));
    assert.deepEqual(atStart.cases, direct);
    assert.equal(atStart.cases.length, band.changed);
    assert.equal(new Set(atStart.cases.map(row => row.month)).size, band.changedMonths);
    next = band.through + 1;
  }
  assert.equal(Backfill.releaseLagThreshold(sweep, 50000).changed, 2);
  assert.equal(Backfill.releaseLagThreshold(sweep, 270000).changed, 14);
  assert.equal(Math.max(...sweep.intervals.map(band => band.changed)), 14);
  const output = execFileSync(process.execPath, [path.join(__dirname, 'payroll-backfill.cjs'), '--latency-sweep']);
  assert.deepEqual(output, readFileSync(path.join(__dirname, 'payroll-release-lag-sweep.json')));
});

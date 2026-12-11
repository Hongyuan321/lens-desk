'use strict';
const assert = require('node:assert/strict');
const observationLog = require('./macro-arrival-observations.json');
const scenarioLog = require('./macro-arrival-scenario.json');
const evidence = require('./macro-arrival-evidence.json');
const sealed = require('./macro-arrival-receipt-example.json');
const sweep = require('./payroll-release-lag-sweep.json');
const sourceWindows = [
  require('./payroll-vintages-2022.json'), require('./payroll-vintages-earlier.json'), require('./payroll-vintages.json')
];

const toUtc = value => new Date(value).toISOString();

function archiveUtc(date) {
  const [year, month, day] = date.split('-').map(Number);
  assert(year >= 2007, 'This independent oracle uses the modern U.S. daylight-saving rule.');
  const firstSunday = monthIndex => 1 + (7 - new Date(Date.UTC(year, monthIndex, 1)).getUTCDay()) % 7;
  const localDay = Date.UTC(year, month - 1, day);
  const firstDay = Date.UTC(year, 2, firstSunday(2) + 7);
  const lastDay = Date.UTC(year, 10, firstSunday(10));
  const utcHour = firstDay <= localDay && localDay < lastDay ? 12 : 13;
  return toUtc(Date.UTC(year, month - 1, day, utcHour, 30));
}

function latestAt(records, gate) {
  let latest = null;
  for (const record of records) {
    if (gate(record) && (latest === null || Date.parse(record.publishedAt) > Date.parse(latest.publishedAt))) latest = record;
  }
  return latest;
}

function compareCheckpoint(result, log, cutoff) {
  assert.equal(result.cutoff, cutoff);
  const instant = Date.parse(cutoff);
  const collector = new Map(log.observations.map(record => [record.id, Date.parse(record.collectedAt)]));
  const config = new Map();
  const sources = sealed.sources.official.events.filter(event => !event.scheduled);
  for (const [key, kind, reading, condition] of [
    ['cpi', 'cpi', event => event.monthlyPct, value => value < 0],
    ['core-cpi', 'cpi', event => event.core?.monthlyPct ?? null, value => value < 0],
    ['fomc', 'fomc', event => event.changeBps, value => value > 0]
  ]) {
    config.set(key, { condition, series: sources.filter(event => event.kind === kind).map(event => ({
      id: event.id, value: reading(event), publishedAt: event.at
    })) });
  }
  const payroll = new Map();
  for (const release of sealed.sources.payroll.releases) {
    const publishedAt = archiveUtc(release.archiveDate);
    payroll.set(release.month, [{ id: release.id, value: release.initial, publishedAt }]);
    for (const revision of release.revisions) {
      const series = payroll.get(revision.month);
      if (!series) continue;
      assert.equal(series.at(-1).value, revision.previous);
      series.push({ id: release.id, value: revision.value, publishedAt });
    }
  }
  for (const [month, series] of payroll) config.set('payroll-' + month, {
    series, condition: value => value >= result.threshold
  });
  const expected = { comparable: 0, flipped: 0, sameJudgment: 0, sameRelease: 0, unknown: 0, notPublished: 0 };
  const keys = new Set();
  for (const row of result.rows) {
    assert(!keys.has(row.key), row.key);
    keys.add(row.key);
    const { series, condition } = config.get(row.key);
    const publish = latestAt(series, candidate => Date.parse(candidate.publishedAt) <= instant);
    const collect = latestAt(series, candidate => Date.parse(candidate.publishedAt) <= instant && collector.get(candidate.id) <= instant);
    for (const [reference, actual] of [[publish, row.byPublication], [collect, row.byCollection]]) {
      if (!reference) assert.equal(actual, null, row.key);
      else {
        const { id, publishedAt, value } = actual;
        assert.deepEqual({ id, publishedAt, value }, reference, row.key);
        assert.equal(actual.judgment, reference.value === null ? null : condition(reference.value), row.key);
      }
    }
    if (!publish) expected.notPublished++;
    else if (!collect || collect.value === null || publish.value === null) expected.unknown++;
    else {
      expected.comparable++;
      if (condition(publish.value) !== condition(collect.value)) expected.flipped++;
      else if (publish.id === collect.id) expected.sameRelease++;
      else expected.sameJudgment++;
    }
  }
  assert.deepEqual(keys, new Set(config.keys()));
  assert.deepEqual(result.summary, expected);
  return keys.size;
}

let replayRows = 0;
for (const log of [observationLog, scenarioLog]) {
  const { cases } = evidence.groups.find(group => group.mode === log.mode);
  assert.equal(cases.length, log.checkpoints.length);
  for (const [index, checkpoint] of log.checkpoints.entries()) {
    assert.equal(cases[index].label, checkpoint.label);
    replayRows += compareCheckpoint(cases[index].result, log, checkpoint.cutoff);
  }
}

const officialPairs = [];
let firstReleaseMissing = 0;
for (const { months } of sourceWindows) {
  for (const entry of months) {
    const stamps = entry.releases.map(archiveUtc);
    for (const [index, publishedAt] of stamps.entries()) {
      const cutoff = Date.parse(publishedAt) + 60000;
      const candidates = stamps.map((value, stage) => ({ stage, at: Date.parse(value) + 120000 }))
        .filter(item => item.at <= cutoff).sort((a, b) => b.at - a.at);
      if (!candidates.length) { firstReleaseMissing++; continue; }
      officialPairs.push({ month: entry.month, stage: index + 1, publishedAt, cutoff: toUtc(cutoff),
        previousStage: candidates[0].stage + 1, previous: entry.estimates[candidates[0].stage], actual: entry.estimates[index] });
    }
  }
}
assert.equal(firstReleaseMissing, sweep.unavailable);
assert.equal(officialPairs.length, sweep.comparable);
assert.deepEqual(officialPairs, sweep.comparableRows.map(row => ({
  month: row.month, stage: row.published.stage, publishedAt: row.published.publishedAt, cutoff: row.cutoff,
  previousStage: row.collected.stage, previous: row.collected.value, actual: row.published.value
})));
let last = -50000001;
let thresholdComparisons = 0;
for (const band of sweep.intervals) {
  assert.equal(band.from, last + 1);
  assert(band.from <= band.through);
  for (const threshold of [band.from, band.through]) {
    const flips = officialPairs.filter(({ actual, previous }) => Math.min(actual, previous) < threshold && threshold <= Math.max(actual, previous));
    thresholdComparisons += officialPairs.length;
    assert.equal(flips.length, band.changed);
    assert.equal(new Set(flips.map(row => row.month)).size, band.changedMonths);
  }
  last = band.through;
}
assert.equal(last, 50000000);
console.log(JSON.stringify({ verified: true, replayRows, historicalDecisionPoints: officialPairs.length + firstReleaseMissing,
  comparablePairs: officialPairs.length, thresholdBands: sweep.intervals.length, thresholdComparisons }));

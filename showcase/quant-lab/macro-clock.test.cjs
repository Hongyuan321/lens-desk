'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
const Clock = require('./macro-clock.js');
const Source = require('./macro-source.cjs');
const Events = require('./macro-events.js');
const sample = require('./bls-payrolls.json');

test('archive embargo at 08:30 Eastern maps to different UTC hours across daylight saving', () => {
  assert.equal(Clock.releaseTime('2026-10-02'), '2026-10-02T12:30:00.000Z');
  assert.equal(Clock.releaseTime('2026-11-06'), '2026-11-06T13:30:00.000Z');
  assert.throws(() => Clock.releaseTime('2026-02-30'), /无效/);
});

test('the September payroll estimate changes only at each official release', () => {
  const before = Clock.report(sample, { cutoff: '2026-10-02T12:29:59.999Z' });
  const initial = Clock.report(sample, { cutoff: '2026-10-02T12:30:00.000Z' });
  const revision = Clock.report(sample, { cutoff: '2026-11-06T13:30:00.000Z' });
  const beforeFinal = Clock.report(sample, { cutoff: '2026-12-04T13:29:59.999Z' });
  const final = Clock.report(sample, { cutoff: '2026-12-04T13:30:00.000Z' });
  assert.deepEqual([before, initial, revision, beforeFinal, final].map(report => report.rows[0].asOf?.value), [
    undefined, 29000, 60000, 60000, 3000
  ]);
  assert.equal(revision.rows[0].passedAsOf, true);
  assert.equal(revision.rows[0].passedLatest, false);
  assert.equal(revision.changed, 1);
  assert.equal(beforeFinal.rows.at(-1).asOf, null);
  assert.equal(final.rows.at(-1).asOf.value, -6000);
});

test('threshold equality is inclusive; a missing observation is never labeled a failure', () => {
  const cutoff = '2026-11-06T13:30:00.000Z';
  const at = threshold => Clock.report(sample, { cutoff, threshold });
  assert.equal(at(60000).changed, 1);
  assert.equal(at(60001).changed, 0);
  assert.equal(at(3000).changed, 0);
  assert.equal(at(150000).rows[1].passedAsOf, true);
  assert.equal(at(150000).rows[1].passedLatest, false);
  assert.equal(at(-6000).rows[2].passedAsOf, null);
  assert.throws(() => at(2.5), /整数/);
});

test('a later revision affects the hindsight comparison, while an earlier view stays fixed', () => {
  const cutoff = '2026-11-06T13:30:00.000Z';
  const throughOctober = { ...sample, releases: sample.releases.slice(0, -1) };
  const early = Clock.report(throughOctober, { cutoff });
  const full = Clock.report(sample, { cutoff });
  assert.deepEqual(early.rows.map(row => row.asOf), full.rows.slice(0, -1).map(row => row.asOf));
  assert.equal(early.changed, 0);
  assert.equal(full.changed, 1);
  assert.equal(full.rows[0].latest.url, 'https://www.bls.gov/news.release/archives/empsit_12042026.htm');
});

test('duplicate releases, missing months and a broken carry-forward revision fail validation', () => {
  const reversed = { ...sample, releases: sample.releases.slice().reverse() };
  assert.throws(() => Clock.compile(reversed), /连续性/);
  assert.throws(() => Clock.compile({ ...sample, releases: [sample.releases[0], sample.releases[2]] }), /连续性/);
  const wrong = structuredClone(sample);
  wrong.releases[2].revisions[0].previous = 999;
  assert.throws(() => Clock.compile(wrong), /前值/);
  assert.equal(Clock.compile(sample).histories.has('2026-08'), false);
});

function mockArchive(headline) {
  return `<pre>Release ID USDL-27-0001
  8:30 a.m. (ET) Friday, January 8, 2027
  THE EMPLOYMENT SITUATION — DECEMBER 2026
  ${headline}
  This news release presents two surveys.
  Total nonfarm payroll employment for October was revised up by 6,000, from +144,000 to +150,000,
  and the change for November was revised down by 1,000, from &minus;6,000 to &minus;7,000.</pre>`;
}

test('the archive importer validates its date, revision arithmetic and cross-month handoff', () => {
  const html = mockArchive('Total nonfarm payroll employment decreased by 9,000 in December.');
  const release = Source.parseRelease(html, '2027-01-08');
  assert.equal(release.initial, -9000);
  assert.deepEqual(release.revisions.map(row => row.value), [150000, -7000]);
  const updated = Source.importRelease(sample, release);
  assert.equal(Clock.report(updated).rows.at(-1).asOf.value, -9000);
  assert.equal(updated.releases.length, 4);
  assert.equal(Source.importRelease(updated, release), updated);
  assert.throws(() => Source.importRelease(updated, { ...release, initial: 1 }), /记录/);
  assert.throws(() => Source.parseRelease(html, '2027-01-09'), /归档地址/);
  assert.throws(() => Source.parseRelease(html.replace('by 6,000', 'by 5,000'), '2027-01-08'), /增减数/);
  assert.throws(() => Source.parseRelease('<html>Access denied</html>', '2027-01-08'), /识别/);
});

test('a parenthesized first estimate is parsed separately from unemployment and revisions', () => {
  const html = mockArchive('Both nonfarm payroll employment (+29,000) and unemployment (4.2 percent) changed little.');
  assert.equal(Source.parseRelease(html, '2027-01-08').initial, 29000);
});

test('the policy announcement switches at 19:00 UTC while the implementation date stays separate', () => {
  const before = Events.atCutoff('2026-12-09T18:59:59.999Z');
  const after = Events.atCutoff('2026-12-09T19:00:00.000Z');
  assert.deepEqual(before.compare[1].asOf.targetPct, [3.75, 4]);
  assert.deepEqual(before.compare[1].latest.targetPct, [4, 4.25]);
  assert.equal(before.timeline.find(event => event.id === 'fomc-2026-12-09').status, 'after-cutoff');
  assert.deepEqual(after.compare[1].asOf.targetPct, [4, 4.25]);
  assert.equal(after.compare[1].asOf.changeBps, 25);
  assert.equal(after.compare[1].asOf.effectiveDate, '2026-12-10');
  assert.equal(after.timeline.find(event => event.id === 'fomc-2026-12-09').status, 'visible');
});

test('a CPI release updates the monthly rate and preserves a missing annual comparison', () => {
  const before = Events.atCutoff('2026-11-10T13:29:59.999Z').compare[0];
  const after = Events.atCutoff('2026-11-10T13:30:00.000Z').compare[0];
  assert.equal(before.asOf.monthlyPct, 0.6);
  assert.equal(before.asOf.annualPct, 3.7);
  assert.equal(after.asOf.monthlyPct, 0.4);
  assert.equal(after.asOf.annualPct, null);
  assert.match(after.asOf.source, /cpi_11102026/);
});

test('a scheduled CPI cannot become an observation when its calendar time passes', () => {
  const report = Events.withEvents(Clock.report(sample, { cutoff: '2027-01-13T13:30:00.000Z' }));
  const future = report.officialEvents.timeline.find(event => event.id === 'cpi-2026-12');
  assert.equal(future.status, 'schedule-only');
  assert.equal('monthlyPct' in future, false);
  assert.equal(report.officialEvents.compare[0].asOf.period, '2026-11');
  assert.equal(report.rows.at(-1).asOf.value, -6000);
});

test('November CPI becomes visible exactly at official publication and preserves the FOMC snapshot', () => {
  const fomc = Events.atCutoff('2026-12-09T19:00:00.000Z');
  const prior = Events.atCutoff('2026-12-10T13:29:59.999Z');
  const at = Events.atCutoff('2026-12-10T13:30:00.000Z');
  assert.equal(fomc.compare[0].asOf.period, '2026-10');
  assert.equal(prior.compare[0].asOf.monthlyPct, 0.4);
  assert.equal(prior.compare[0].asOf.annualPct, null);
  assert.equal(at.compare[0].asOf.monthlyPct, -0.1);
  assert.equal(at.compare[0].asOf.annualPct, 3.7);
  assert.equal(at.compare[0].asOf.releaseId, 'USDL-26-1764');
});

test('the 2022 history window excludes later releases and never carries records across uncovered years', () => {
  const before = Events.atCutoff('2022-06-15T17:59:59.999Z');
  const at = Events.atCutoff('2022-06-15T18:00:00.000Z');
  assert.deepEqual(before.compare[1].asOf.targetPct, [0.75, 1]);
  assert.deepEqual(at.compare[1].asOf.targetPct, [1.5, 1.75]);
  assert.equal(at.compare[0].asOf.annualPct, 8.6);
  assert.equal(at.compare[0].latest.annualPct, 9.1);
  assert(at.timeline.every(event => event.at.startsWith('2022')));
  const gap = Events.atCutoff('2024-06-15T18:00:00.000Z');
  assert.equal(gap.coverage, null);
  assert(gap.compare.every(row => row.asOf === null && row.latest === null));
  assert.deepEqual(gap.timeline, []);
});

test('the published review cases reproduce their declared outputs', () => {
  const { run } = require('./review-cases.cjs');
  const all = run();
  assert.equal(all.total, 6);
  assert.equal(all.passed, all.total, JSON.stringify(all.cases.filter(record => !record.pass)));
  assert.equal(all.assertions, 25);
  assert.equal(run('MACRO-2022-CPI').total, 1);
  assert.throws(() => run('UNKNOWN'), /没有找到/);
});

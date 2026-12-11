'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { execFileSync } = require('node:child_process');
const { createHash } = require('node:crypto');
const { readFileSync } = require('node:fs');
const { mkdtemp, rmdir, unlink, writeFile } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const Arrival = require('./macro-arrival.js');
const { observe, watch, collect, bundleCapture, verifyCapture } = require('./macro-arrival.cjs');
const Receipt = require('./receipt.js');
const { readCpiTable } = require('./macro-cpi-intake.cjs');
const dataset = require('./bls-payrolls.json');
const observed = require('./macro-arrival-observations.json');
const scenario = require('./macro-arrival-scenario.json');
const cpiAt = '2026-12-10T13:30:00.000Z';
const find = (report, key) => report.rows.find(row => row.key === key);
const cpiTable = (monthly, annual, coreMonthly, coreAnnual) => `
  <table><caption>Table A. Percent changes in CPI for All Urban Consumers</caption>
  <thead><tr><th>Item</th><th>Seasonally adjusted changes from preceding month</th><th>Un-adjusted 12-mos.</th></tr></thead>
  <tbody><tr><th>All items</th><td>0.1</td><td>${monthly}</td><td>${annual}</td></tr>
  <tr><th>All items less food and energy</th><td>0.1</td><td>${coreMonthly}</td><td>${coreAnnual}</td></tr></tbody></table>`;

test('the intake handles October CPI missing annual comparisons without replacing them with zero', () => {
  const table = cpiTable('0.4', '&mdash;', '0.3', '-');
  assert.deepEqual(readCpiTable(table), { monthlyPct: 0.4, annualPct: null, core: { monthlyPct: 0.3, annualPct: null } });
  assert.throws(() => readCpiTable(table.replace('Un-adjusted 12-mos.', 'annual index')), /表头/);
  assert.throws(() => readCpiTable(cpiTable('-', '2.9', '0.3', '3.1')), /数值/);
});

test('actual staged collection separates missing evidence, flipped decisions and unchanged decisions', () => {
  const [before, between, after] = observed.checkpoints.map(({ cutoff }) => Arrival.compare(dataset, observed, { cutoff }));
  assert.equal(before.summary.comparable, 0);
  assert.equal(before.summary.unknown, 6);
  assert.deepEqual(between.summary, { comparable: 5, flipped: 3, sameJudgment: 2, sameRelease: 0, unknown: 1, notPublished: 0 });
  assert.deepEqual(between.rows.filter(row => row.status === 'flipped').map(row => row.key), ['cpi', 'fomc', 'payroll-2026-09']);
  const september = find(between, 'payroll-2026-09');
  assert.deepEqual([september.byPublication.value, september.byCollection.value], [3000, 60000]);
  assert.equal(find(between, 'payroll-2026-11').byCollection, null);
  assert.equal(find(between, 'core-cpi').status, 'same-judgment');
  assert.equal(after.summary.sameRelease, 6);
});

test('scenario never reads a scheduled release, and coincident collection is immediately visible', () => {
  const september = Arrival.compare(dataset, scenario, { cutoff: '2026-12-04T13:31:00.000Z', threshold: 60000 });
  assert.equal(find(september, 'payroll-2026-09').byCollection.judgment, true);
  const notPublished = Arrival.compare(dataset, scenario, { cutoff: '2026-12-10T13:29:59.999Z' });
  assert.equal(find(notPublished, 'cpi').byPublication.id, 'cpi-2026-10');
  for (const cutoff of [cpiAt, '2026-12-10T13:31:59.999Z']) {
    const row = find(Arrival.compare(dataset, scenario, { cutoff }), 'cpi');
    assert.equal(row.status, 'flipped');
    assert.equal(row.byCollection.id, 'cpi-2026-10');
  }
  const ready = Arrival.compare(dataset, scenario, { cutoff: '2026-12-10T13:32:00.000Z' });
  assert.equal(find(ready, 'cpi').status, 'same-release');
  const future = Arrival.compare(dataset, scenario, { cutoff: '2027-01-13T13:30:00.000Z' });
  assert.equal(find(future, 'cpi').byPublication.id, 'cpi-2026-11');
});

test('a late older version never replaces a more recent release already collected', () => {
  const data = structuredClone(scenario);
  data.observations.find(item => item.id === 'cpi-2026-10').collectedAt = '2026-12-11T13:30:00.000Z';
  const report = Arrival.compare(dataset, data, { cutoff: '2026-12-11T14:00:00.000Z' });
  assert.equal(find(report, 'cpi').byCollection.id, 'cpi-2026-11');
});

test('reject invalid or cross-wired clocks and keep unmapped IDs out of custom snapshots', () => {
  const invalid = structuredClone(scenario);
  invalid.observations[0].collectedAt = '2026-11-10T13:29:59.999Z';
  assert.throws(() => Arrival.validate(invalid), /两个时间/);
  invalid.observations[0].collectedAt = observed.observations[0].collectedAt;
  invalid.observations[0].source = invalid.observations[1].source;
  assert.throws(() => Arrival.compare(dataset, invalid), /来源不符/);
  invalid.observations[0].source = 'javascript:alert(0)';
  assert.throws(() => Arrival.validate(invalid), /来源/);
  const shorter = { ...dataset, releases: dataset.releases.slice(0, 2) };
  assert.deepEqual(Arrival.compare(shorter, observed).unmatched, ['USDL-26-1747']);
});

test('collector timestamps the complete body, checks document identity and preserves earlier evidence', async () => {
  const log = { ...observed, observations: [], checkpoints: [] };
  const source = 'https://www.bls.gov/news.release/archives/cpi_12102026.htm';
  const timestamps = ['2026-12-10T13:30:00.000Z', '2026-12-10T13:30:01.004Z'];
  const now = () => timestamps.shift();
  const request = async (url, options) => {
    assert.equal(url, source);
    assert.equal(options.redirect, 'error');
    return new Response('<p>8:30 a.m. (ET) Thursday, December 10, 2026 USDL-26-1764</p><p>CONSUMER PRICE INDEX – NOVEMBER 2026</p>', {
      headers: { 'Content-Type': 'text/html' }
    });
  };
  const recorded = await observe(dataset, log, 'cpi-2026-11', { request, now });
  const [item] = recorded.observations;
  assert.equal(item.publishedAt, cpiAt);
  assert.equal(item.collectedAt, '2026-12-10T13:30:01.004Z');
  assert.equal(item.evidence.startedAt, cpiAt);
  assert.match(item.evidence.sha256, /^[0-9a-f]{64}$/);
  assert.deepEqual(await observe(dataset, recorded, 'cpi-2026-11', { request, now: () => '2026-12-13T10:00:00.000Z' }), recorded);
  await assert.rejects(observe(dataset, log, 'cpi-2026-11', {
    request: async () => new Response('<p>CONSUMER PRICE INDEX – OCTOBER 2026</p>', { headers: { 'Content-Type': 'text/html' } }),
    now: () => '2026-12-13T10:00:00.000Z'
  }), /标题/);
  await assert.rejects(observe(dataset, scenario, 'cpi-2026-11', { request }), /实际采集台账/);
});

test('scheduled CPI polling waits for the planned time, records a missing check, and confirms the official timestamp from HTML', async () => {
  const log = { ...observed, observations: [], checkpoints: [] };
  let time = Date.parse('2027-01-13T13:29:57.000Z');
  const now = () => new Date(time).toISOString();
  const attempts = [];
  const pause = async ms => { time += ms; };
  const request = async (url, options) => {
    assert.equal(url, 'https://www.bls.gov/news.release/archives/cpi_01132027.htm');
    assert.equal(options.cache, 'no-store');
    attempts.push(now());
    time += 250;
    if (attempts.length === 1) return new Response(null, { status: 404 });
    return new Response('<p>8:30 a.m. (ET) Wednesday, January 13, 2027 USDL-27-0000</p><h1>Consumer Price Index – December 2026</h1>', {
      headers: { 'Content-Type': 'text/html' }
    });
  };
  const captured = await watch(dataset, log, 'cpi-2026-12', { duration: 30, interval: 5, now, pause, request });
  const [item] = captured.observations;
  assert.deepEqual(attempts, ['2027-01-13T13:30:00.000Z', '2027-01-13T13:30:05.250Z']);
  assert.equal(item.publishedAt, '2027-01-13T13:30:00.000Z');
  assert.equal(item.collectedAt, '2027-01-13T13:30:05.500Z');
  assert.equal(item.evidence.lastNotFoundAt, '2027-01-13T13:30:00.250Z');
  assert.equal(item.evidence.releaseId, 'USDL-27-0000');
  assert.deepEqual(Arrival.compare(dataset, captured, { cutoff: now() }).unmatched, ['cpi-2026-12']);
  assert.deepEqual(log.observations, []);
  await assert.rejects(watch(dataset, log, 'cpi-2026-12', {
    duration: 5, interval: 5, now: () => '2027-01-13T13:29:00.000Z', pause, request
  }), /超出本次监听窗口/);
  const unavailable = async () => new Response(null, { status: 404 });
  await assert.rejects(watch(dataset, log, 'cpi-2026-12', { duration: 12, interval: 5, now, pause, request: unavailable }), /窗口结束/);
  await assert.rejects(watch(dataset, log, 'cpi-2026-12', {
    duration: 20, interval: 5, now, pause, request: async () => new Response(null, { status: 403 })
  }), /HTTP 403/);
});

test('a raw offline capture verifies provenance fields, its body and the recognizable official announcement', async t => {
  const log = { ...observed, observations: [], checkpoints: [] };
  const html = '<p>8:30 a.m. (ET) Thursday, December 10, 2026 USDL-26-1764</p><p>CONSUMER PRICE INDEX – NOVEMBER 2026</p>' +
    cpiTable('&minus;0.1', '3.7', '0.2', '2.9');
  const capture = await collect(dataset, log, 'cpi-2026-11', {
    request: async () => new Response(html, { headers: { 'Content-Type': 'text/html' } }),
    now: () => '2026-12-10T13:30:02.123Z'
  });
  const document = await bundleCapture(capture);
  const verified = await verifyCapture(document);
  assert.equal(verified.bytes, Buffer.byteLength(html));
  assert.equal(verified.earliestCollectedAt, '2026-12-10T13:30:02.123Z');
  const dir = await mkdtemp(join(tmpdir(), 'quant-capture-'));
  const bundle = join(dir, 'capture.json');
  t.after(async () => {
    await unlink(bundle);
    await rmdir(dir);
  });
  await writeFile(bundle, JSON.stringify(document));
  const cli = join(__dirname, 'macro-arrival.cjs');
  assert.deepEqual(JSON.parse(execFileSync(process.execPath, [cli, 'verify-capture', '--bundle=' + bundle], { encoding: 'utf8' })), verified);
  assert.deepEqual(JSON.parse(execFileSync(process.execPath, [cli, 'recover-log', '--bundle=' + bundle], { encoding: 'utf8' })), capture.journal);
  const reviewed = JSON.parse(execFileSync(process.execPath, [cli, 'inspect-cpi', '--bundle=' + bundle], { encoding: 'utf8' }));
  assert.deepEqual(reviewed.fields.map(item => [item.official, item.status]),
    [[-0.1, 'match'], [3.7, 'match'], [0.2, 'match'], [2.9, 'match']]);
  assert.equal(reviewed.draft.releaseId, 'USDL-26-1764');
  const changed = structuredClone(document);
  const wrong = Buffer.from(html.replace('NOVEMBER', 'OCTOBER'));
  changed.bodyBase64 = wrong.toString('base64');
  await assert.rejects(verifyCapture(changed), /采集包内容与 SHA-256/);
  const { sha256, ...payload } = changed;
  await assert.rejects(verifyCapture({ ...payload, sha256: await Receipt.digest(payload) }), /采集正文/);
  payload.observation.evidence.sha256 = createHash('sha256').update(wrong).digest('hex');
  payload.observation.evidence.bytes = wrong.length;
  await assert.rejects(verifyCapture({ ...payload, sha256: await Receipt.digest(payload) }), /CPI 标题/);
});

test('the committed comparison is reproduced byte for byte by the normal CLI', () => {
  const output = execFileSync(process.execPath, [join(__dirname, 'macro-arrival.cjs'), 'study']);
  assert.deepEqual(output, readFileSync(join(__dirname, 'macro-arrival-evidence.json')));
});

test('the exact timeline splits at releases, observations and coverage boundaries', () => {
  const recorded = Arrival.timeline(dataset, observed, Arrival.timelineExamples.observed);
  assert.equal(recorded.durationMs, 25000);
  assert.equal(recorded.anyFlipMs, 22000);
  assert.deepEqual(recorded.intervals.map(item => [item.durationMs, item.flipped.length, item.summary.unknown]),
    [[2000, 0, 6], [22000, 3, 1], [1000, 0, 0]]);
  const assumed = Arrival.timeline(dataset, scenario, Arrival.timelineExamples.scenario);
  assert.deepEqual(assumed.intervals.map(item => [item.durationMs, item.flipped.map(row => row.key)]),
    [[1, []], [120000, ['cpi']], [1, []]]);
  assert.equal(assumed.anyFlipMs, 120000);
  assert.equal(assumed.rules.find(item => item.key === 'core-cpi').flippedMs, 0);
  const coverage = Arrival.timeline(dataset, observed, {
    from: '2026-09-30T23:59:59.999Z', until: '2026-10-01T00:00:00.001Z'
  });
  assert.equal(coverage.intervals.length, 2);
  assert.equal(coverage.intervals.at(-1).from, '2026-10-01T00:00:00.000Z');
  assert.throws(() => Arrival.timeline(dataset, observed, { from: cpiAt, until: cpiAt }), /起点须早于/);
  const output = execFileSync(process.execPath, [join(__dirname, 'macro-arrival.cjs'), 'timeline-study']);
  assert.deepEqual(output, readFileSync(join(__dirname, 'macro-arrival-timeline-evidence.json')));
});

test('two actual channels can disagree on a version without counting an unmeasured series', () => {
  const fixture = Arrival.validateChannelStudy(require('./macro-arrival-channels.json'));
  const [before, middle, after] = fixture.checkpoints.map(({ cutoff }) =>
    Arrival.compareChannels(dataset, fixture.left, fixture.right, { cutoff }));
  assert.equal(before.summary.flipped, 0);
  assert.deepEqual(middle.summary, { comparable: 2, flipped: 1, unknown: 4, notPublished: 0 });
  const headline = find(middle, 'cpi');
  assert.deepEqual([headline.left.value, headline.right.value], [-0.1, 0.4]);
  assert.match(headline.left.observedSource, /12102026\.htm$/);
  assert.match(headline.right.observedSource, /11102026\.pdf$/);
  assert.equal(find(middle, 'core-cpi').status, 'same-judgment');
  assert.equal(middle.captures.find(item => item.id === 'cpi-2026-11').timeDifferenceMs, 2000);
  assert.equal(after.summary.flipped, 0);
  assert.throws(() => Arrival.compareChannels(dataset, fixture.left, scenario), /同一种台账类型/);
  const output = execFileSync(process.execPath, [join(__dirname, 'macro-arrival.cjs'), 'channel-study']);
  assert.deepEqual(output, readFileSync(join(__dirname, 'macro-arrival-channel-evidence.json')));
});

test('a freshness rule trades coverage for abstention and measures age from publication', () => {
  const cutoff = '2026-12-10T13:31:00.000Z';
  const study = Arrival.freshness(Arrival.compare(dataset, scenario, { cutoff }));
  const baseline = study.policies[0];
  const seven = study.policies.find(policy => policy.maxAgeDays === 7);
  assert.deepEqual(baseline.summary, { comparable: 6, flipped: 1, stale: 0, unknown: 0, notPublished: 0 });
  assert.deepEqual(seven.summary, { comparable: 4, flipped: 0, stale: 2, unknown: 0, notPublished: 0 });
  assert.equal(seven.rows.find(row => row.key === 'cpi').status, 'stale');
  assert.equal(seven.rows.find(row => row.key === 'cpi').chosen, null);
  const aged = Arrival.freshness(Arrival.compare(dataset, observed, { cutoff: observed.checkpoints[1].cutoff }));
  const headline = aged.policies.find(policy => policy.maxAgeDays === 7).rows.find(row => row.key === 'cpi');
  assert.equal(headline.status, 'stale');
  assert.equal(headline.ageMs, Date.parse(aged.cutoff) - Date.parse(headline.observed.publishedAt));
  const report = Arrival.compare(dataset, scenario, { cutoff: '2026-12-05T13:30:00.000Z' });
  const boundary = Arrival.freshness(report).policies.find(policy => policy.maxAgeDays === 1);
  assert.equal(boundary.rows.find(row => row.key === 'payroll-2026-09').ageMs, 86400000);
  assert.notEqual(boundary.rows.find(row => row.key === 'payroll-2026-09').status, 'stale');
  const output = execFileSync(process.execPath, [join(__dirname, 'macro-arrival.cjs'), 'freshness',
    '--log=' + join(__dirname, 'macro-arrival-scenario.json'), '--cutoff=' + cutoff]);
  assert.deepEqual(output, readFileSync(join(__dirname, 'macro-arrival-freshness-evidence.json')));
});

test('channel adoption can use the first sighting or wait for the same release in both logs', () => {
  const { left, right, checkpoints } = require('./macro-arrival-channels.json');
  const { cutoff } = checkpoints[1];
  const report = Arrival.channelPolicies(dataset, left, right, { cutoff });
  const [first, both] = report.policies.map(policy => find(policy.result, 'cpi'));
  assert.equal(first.byCollection.id, 'cpi-2026-11');
  assert.equal(first.status, 'same-release');
  assert.equal(both.byCollection.id, 'cpi-2026-10');
  assert.equal(both.status, 'flipped');
  const settled = Arrival.channelPolicies(dataset, left, right, { cutoff: checkpoints[2].cutoff });
  assert(settled.policies.every(policy => find(policy.result, 'cpi').status === 'same-release'));
  const noOldPdf = { ...right, observations: right.observations.slice(1) };
  const partial = Arrival.channelPolicies(dataset, left, noOldPdf, { cutoff });
  assert.equal(find(partial.policies[1].result, 'cpi').status, 'unknown');
  const output = execFileSync(process.execPath, [join(__dirname, 'macro-arrival.cjs'), 'channel-policy-study']);
  assert.deepEqual(output, readFileSync(join(__dirname, 'macro-arrival-channel-policies.json')));
});

test('a separate offline implementation reproduces the archived collection and threshold checks', () => {
  const checked = JSON.parse(execFileSync(process.execPath, [join(__dirname, 'verify-collection-study.cjs')], { encoding: 'utf8' }));
  assert.deepEqual(checked, { verified: true, replayRows: 54, historicalDecisionPoints: 108,
    comparablePairs: 72, thresholdBands: 88, thresholdComparisons: 12672 });
});

test('the shareable Markdown summary keeps measured and assumed evidence labelled and escapes the custom title', () => {
  const cutoff = observed.checkpoints[1].cutoff;
  const brief = Arrival.brief(Arrival.compare(dataset, observed, { cutoff }));
  assert.match(brief, /实际采集记录[\s\S]*可比较 5 项，翻转 3 项，信息不足 1 项/);
  assert.match(brief, /2026-09 非农[^\n]*3000 个岗位[^\n]*60000 个岗位/);
  const custom = { ...scenario, label: '[另一个链接](https://example.com)\n<em>带入标题</em>' };
  const scenarioBrief = Arrival.brief(Arrival.compare(dataset, custom, { cutoff: cpiAt }));
  assert.match(scenarioBrief, /假设情景/);
  assert(!scenarioBrief.includes('<em>'));
  assert(scenarioBrief.includes('\\[另一个链接\\]'));
  const fromCli = execFileSync(process.execPath, [join(__dirname, 'macro-arrival.cjs'), 'brief',
    '--log=' + join(__dirname, 'macro-arrival-observations.json'), '--cutoff=' + cutoff], { encoding: 'utf8' });
  assert.equal(fromCli, brief);
});

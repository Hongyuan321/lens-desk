'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const Backfill = require('./payroll-backfill.js');
const sample = require('./payroll-vintages.json');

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

'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
const Macro = require('./macro-receipt.js');
const Receipt = require('./receipt.js');
const { withEvents } = require('./macro-events.js');
const Payroll = require('./macro-clock.js');
const Events = require('./macro-events.js');
const sample = require('./bls-payrolls.json');

const config = { cutoff: '2026-12-10T13:30:00.000Z', threshold: 50000 };

async function resign(body) {
  const { sha256, ...payload } = body;
  return { ...payload, sha256: await Receipt.digest(payload) };
}

test('the macro receipt saves source releases, reproduces the report and reads a durable example', async () => {
  const receipt = await Macro.seal(sample, config);
  assert.deepEqual(receipt.result, withEvents(Payroll.report(sample, config)));
  assert.equal(receipt.result.officialEvents.compare[0].asOf.annualPct, 3.7);
  assert.deepEqual(receipt.result.officialEvents.compare[0].asOf.core, { monthlyPct: 0.2, annualPct: 2.9 });
  assert.equal((await Macro.verify(receipt)).releases, receipt.sources.official.events.length);
  const archived = require('./macro-cpi-receipt-example.json');
  assert.equal((await Macro.verify(archived)).cutoff, receipt.result.cutoff);
  assert.equal(archived.result.officialEvents.compare[0].asOf.annualPct, 3.7);
});

test('verification rejects edits even when derived results are given a new hash', async () => {
  const receipt = await Macro.seal(sample, config);
  receipt.result.officialEvents.compare[0].asOf.annualPct = 99;
  await assert.rejects(Macro.verify(receipt), /SHA-256/);
  await assert.rejects(Macro.verify(await resign(receipt)), /重算/);
});

test('a cutoff outside the curated coverage can still preserve the payroll snapshot', async () => {
  const receipt = await Macro.seal(sample, { cutoff: '2024-09-01T12:30:00.000Z' });
  assert.equal(receipt.sources.official.coverage, null);
  assert.equal((await Macro.verify(receipt)).releases, 0);
});

test('resigning an invalid official source does not make it eligible for replay', async () => {
  const receipt = await Macro.seal(sample, config);
  receipt.sources.official.events[0].source = 'https://example.org/cpi';
  await assert.rejects(Macro.verify(await resign(receipt)), /公告来源/);
});

test('receipt preview source metadata is validated before displaying a resubmitted snapshot', async () => {
  const receipt = await Macro.seal(sample, config);
  receipt.sources.official.events[0].sourceLabel = { toString: 'invalid' };
  await assert.rejects(Macro.verify(await resign(receipt)), /来源标签/);
});

test('core CPI must preserve numeric or explicitly missing annual data', async () => {
  const receipt = await Macro.seal(sample, config);
  receipt.sources.official.events.find(event => event.id === 'cpi-2026-10').core.annualPct = '0';
  await assert.rejects(Macro.verify(await resign(receipt)), /核心 CPI/);
});

test('a dual-clock receipt independently replays the frozen data and original collection clock', async () => {
  const log = require('./macro-arrival-observations.json');
  const { cutoff } = log.checkpoints[1];
  const document = await Macro.seal(sample, { cutoff, threshold: 50000 }, log);
  assert.equal(document.version, 2);
  assert.deepEqual(document, require('./macro-arrival-receipt-example.json'));
  const recent = Events.events.find(event => event.id === 'cpi-2026-11');
  const original = recent.monthlyPct;
  try {
    recent.monthlyPct = 0.7;
    assert.equal((await Macro.verify(document)).collection.flipped, 3);
  } finally { recent.monthlyPct = original; }
  document.sources.collectionLog.observations[0].collectedAt = log.checkpoints.at(-1).cutoff;
  await assert.rejects(Macro.verify(document), /SHA-256/);
  await assert.rejects(Macro.verify(await resign(document)), /重算不一致/);
});

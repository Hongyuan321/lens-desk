'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { change, seed, localDate } = require('../workflow');
const { list, toSnapshot, fromSnapshot, compare, snapshotLimit } = require('../handoff');

const now = new Date(2026, 11, 9, 11);
const catalog = seed(now);
const out = change(catalog[0], { type: 'lend', borrower: '样例团队私人字段', actor: '出借人私人字段', due: localDate(now) }, now);
const camera = change(out, { type: 'receive', counts: [1, 1, 1, 0], actor: '清点人私人字段' }, now);
const partial = change(camera, { type: 'review', counts: [1, 1, 1, 1], actor: '复核人私人字段', note: '复核说明私人字段' }, now);

test('核对包只导出器材事实，导入后重新派生排序标签和摘要', () => {
  const items = list([camera, ...catalog.slice(1)], now);
  const text = toSnapshot(items, now);
  assert.doesNotMatch(text, /私人字段|loan|actor|borrower|events/);
  const restored = fromSnapshot(text);
  assert.equal(restored.generatedAt, now.toISOString());
  assert.deepEqual(restored.items.map(({ id, key, detail }) => [id, key, detail]),
    items.map(({ id, key, detail }) => [id, key, detail]));
});

test('两台设备可以比较一致、事实差异和单边待办', () => {
  const source = fromSnapshot(toSnapshot(list([camera, catalog[1]], now), now));
  const local = list([partial, catalog[1], catalog[2]], now);
  assert.deepEqual(compare(source, local).map(row => row.status), ['changed', 'same', 'local']);
  assert.deepEqual(compare(source, []).map(row => row.status), ['incoming', 'incoming']);
  assert.equal(compare(source, local)[0].current.detail, '电池缺 1 件');
  assert.equal(camera.received[3], 0);
});

test('两边无待办可以核对，跨日后今日应还会标成有差异', () => {
  const blank = fromSnapshot(toSnapshot([], now));
  assert.deepEqual(compare(blank, []), []);
  const exported = fromSnapshot(toSnapshot(list([out], now), now));
  const tomorrow = new Date(2026, 11, 10, 11);
  assert.equal(exported.items[0].key, 'today');
  assert.equal(compare(exported, list([out], tomorrow))[0].status, 'changed');
});

test('拒绝错误版本、畸形 JSON、超长包和重复或未知器材', () => {
  const source = JSON.parse(toSnapshot(list([camera], now), now));
  assert.throws(() => fromSnapshot('{'), /JSON/);
  assert.throws(() => fromSnapshot('字'.repeat(snapshotLimit)), /16 KB/);
  assert.throws(() => fromSnapshot(JSON.stringify({ ...source, version: 2 })), /版本/);
  assert.throws(() => fromSnapshot(JSON.stringify({ ...source, items: [source.items[0], source.items[0]] })), /数量/);
  assert.throws(() => fromSnapshot(JSON.stringify({ ...source, items: [{ id: 'UNKNOWN', due: localDate(now) }] })), /未知器材/);
});

test('配件必须属于对应套装，日期必须真实且在生成日或之前', () => {
  const source = JSON.parse(toSnapshot([], now));
  const read = items => fromSnapshot(JSON.stringify({ ...source, items }));
  assert.throws(() => read([{ id: 'AUD-02', missing: [{ part: 'SD 存储卡', expected: 1, received: 0 }] }]), /套装清单/);
  assert.throws(() => read([{ id: 'CAM-01', due: '2026-02-30' }]), /日期/);
  assert.throws(() => read([{ id: 'CAM-01', due: '2026-12-10' }]), /日期/);
});

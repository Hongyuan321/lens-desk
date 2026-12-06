'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { conflicts, alternatives, move } = require('./logic');
const { record } = require('../review');
const rooms = ['A', 'B'];
const bookings = [
  { id: 'R1', room: 'A', start: '09:00', end: '10:00' },
  { id: 'R2', room: 'A', start: '09:40', end: '10:20' },
  { id: 'R3', room: 'A', start: '10:20', end: '11:00' },
  { id: 'R4', room: 'B', start: '09:00', end: '10:00' }
];

test('仅同场地正长度重叠形成冲突，首尾相接可接续', () => {
  assert.deepEqual(conflicts(bookings).map(pair => pair.map(item => item.id)), [['R1', 'R2']]);
});

test('候选可落地，保留原时长且未修改输入', () => {
  const slots = alternatives(bookings, 'R2', rooms);
  assert.deepEqual(slots[0], { room: 'B', start: '10:00', end: '10:40' });
  for (const slot of slots) assert.equal(conflicts(move(bookings, 'R2', slot, rooms)).length, 0);
  assert.equal(bookings[1].room, 'A');
});

test('修改必须保持原时长并避开已有预约与关闭时间', () => {
  for (const [slot, message] of [
    [{ room: 'B', start: '09:30', end: '10:10' }, /重叠/],
    [{ room: 'A', start: '19:50', end: '20:00' }, /原预约时长/],
    [{ room: 'B', start: '20:50', end: '21:30' }, /08:00/]
  ]) assert.throws(() => move(bookings, 'R2', slot, rooms), message);
});

test('人写的理由必须真实输入，记录含前后数据和时间', () => {
  const now = new Date('2026-12-06T01:00:00.000Z');
  const before = bookings[1];
  const after = move(bookings, 'R2', alternatives(bookings, 'R2', rooms)[0], rooms)[1];
  assert.throws(() => record({ reviewer: '甲', reason: ' ', before, after }, now), /处理依据/);
  assert.throws(() => record({ reviewer: ' ', reason: '可换室', before, after }, now), /复核人/);
  const event = record({ reviewer: '甲', reason: ' 可换室 ', before, after }, now);
  assert.equal(event.at, now.toISOString());
  assert.equal(event.reason, '可换室');
  assert.equal(event.before.room, 'A');
  assert.equal(event.after.room, 'B');
});

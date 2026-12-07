'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const room = require('../room/logic');
const data = require('../data/logic');
const { record } = require('../review');
const { verify } = require('./logic');
const time = new Date('2026-12-07T01:00:00.000Z');
const logged = fields => record({ reviewer: '测试员', reason: '对照当时的数据', ...fields }, time);

function roomFile() {
  const bookings = room.sampleBookings();
  const before = bookings[1];
  const after = room.move(bookings, before.id, room.alternatives(bookings, before.id, room.rooms)[0], room.rooms)[1];
  return { sample: true, records: [logged({ action: '批准调整', before, after })] };
}

function dataFile(source = data.sample) {
  const rows = data.parseCsv(source);
  const identity = { source: data.fingerprint(source), example: source === data.sample };
  const event = (index, from, to) => logged({ action: to + '样本', before: { ...identity, index, cells: rows[index], decision: from }, after: { decision: to } });
  return { ...identity, records: [event(1, '待复核', '保留'), event(2, '待复核', '排除'), event(1, '保留', '排除')] };
}

test('场地从示例台账回放并复算冲突变化', () => {
  const result = verify(roomFile());
  assert.equal(result.kind, '场地复核');
  assert.equal(result.checked.length, 1);
  assert.match(result.summary, /由 1 组变为 0 组/);
});

test('修改场地记录或再次塞入同一操作能定位到错误序号', () => {
  const file = roomFile();
  file.records.push(structuredClone(file.records[0]));
  assert.throws(() => verify(file), /第 2 条.*原预约/);
  file.records.pop();
  file.records[0].after.end = '10:15';
  assert.throws(() => verify(file), /第 1 条.*原预约时长/);
});

test('数据质检保留改判顺序，重新计算待复核与异常数', () => {
  const result = verify(dataFile());
  assert.equal(result.checked.length, 3);
  assert.match(result.checked[2].effect, /保留 → 排除/);
  assert.match(result.summary, /0 条待复核.*还有 0 条/);
});

test('自带数据需要原文，改动数字或错行都会拦截', () => {
  const source = data.sample.replace('91', '92');
  const file = dataFile(source);
  assert.throws(() => verify(file), /原始 CSV/);
  assert.throws(() => verify(file, data.sample), /不一致/);
  assert.equal(verify(file, source).checked.length, 3);
  file.records[0].before.cells[1] = '77';
  assert.throws(() => verify(file, source), /第 1 条.*样本行/);
});

test('改动前序或移除依据能定位至相应操作', () => {
  const file = dataFile();
  file.records[2].before.decision = '待复核';
  assert.throws(() => verify(file), /第 3 条.*前序操作/);
  file.records[0].reason = ' ';
  assert.throws(() => verify(file), /第 1 条.*处理依据/);
});

test('记录通过时仍可明确显示保留数据的未决问题', () => {
  const file = dataFile();
  file.records = file.records.slice(0, 1);
  assert.match(verify(file).summary, /1 条待复核.*还有 2 条/);
  assert.throws(() => verify({ sample: true, records: [] }), /没有可回放/);
});

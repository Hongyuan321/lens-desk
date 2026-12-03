'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { list, toText } = require('../handoff');
const { seed, change, localDate } = require('../workflow');

const now = new Date(2026, 11, 3, 10);
const [camera, overdue, missing] = seed(now);

function lend(kit, due) {
  return change(kit, { type: 'lend', actor: '甲', borrower: '演示组', due }, now);
}

function receive(kit, counts, time = now) {
  return change(kit, { type: 'receive', actor: '乙', counts }, time);
}

test('存储介质、逾期、普通缺件和今日应还按明示顺序排列', () => {
  const media = receive(lend(camera, localDate(now)), [1, 1, 1, 0]);
  const today = lend({ ...camera, id: 'CAM-02' }, localDate(now));
  const queue = list([missing, today, overdue, media], now);
  assert.deepEqual(queue.map(item => item.key), ['media', 'overdue', 'missing', 'today']);
  assert.equal(queue[0].detail, '电池缺 1 件、SD 存储卡缺 1 件');
  assert.equal(queue[2].id, 'LGT-03');
});

test('远期借出和已齐套器材不进入待办，过零点后今日应还变为逾期', () => {
  const tomorrow = new Date(2026, 11, 4, 0, 1);
  const upcoming = lend(camera, localDate(tomorrow));
  assert.deepEqual(list([camera, upcoming], now), []);
  assert.equal(list([upcoming], tomorrow)[0].key, 'today');
  assert.equal(list([upcoming], new Date(2026, 11, 5))[0].key, 'overdue');
});

test('部分补件只显示剩余缺项，结案移出待办，历史事件仍可查看', () => {
  const media = receive(lend(camera, localDate(now)), [1, 1, 0, 0]);
  const review = { type: 'review', actor: '丙', note: '按清点单复核' };
  const partial = change(media, { ...review, counts: [1, 1, 0, 1] }, now);
  const [remaining] = list([partial], now);
  assert.equal(remaining.key, 'missing');
  assert.equal(remaining.detail, '电池缺 2 件');
  const done = change(partial, { ...review, counts: [1, 1, 2, 1] }, now);
  assert.equal(list([done], now).length, 0);
  assert.deepEqual(done.events.slice(-3).map(event => event.title), ['归还清点', '缺件复核', '缺件复核']);
});

test('同级待办按本次最初清点时间排序，复核不会把已积压事项排到末尾', () => {
  const firstLoan = lend(camera, localDate(now));
  const secondLoan = lend({ ...camera, id: 'CAM-02' }, localDate(now));
  const first = receive(firstLoan, [1, 1, 0, 1], now);
  const second = receive(secondLoan, [1, 1, 0, 1], new Date(2026, 11, 3, 10, 5));
  const checked = change(first, { type: 'review', actor: '丙', counts: [1, 1, 1, 1], note: '找到一块电池' }, new Date(2026, 11, 3, 10, 10));
  assert.deepEqual(list([second, checked], now).map(item => item.id), ['CAM-01', 'CAM-02']);
});

test('交接清单沿用优先级，包含器材和剩余缺项，省略借用与复核人信息', () => {
  const out = change(camera, { type: 'lend', actor: '借出人甲', borrower: '内部团队甲', due: localDate(now) }, now);
  const pending = receive(out, [1, 1, 0, 0]);
  const checked = change(pending, { type: 'review', actor: '复核人乙', counts: [1, 1, 1, 0], note: '内部备注甲' }, now);
  const text = toText(list([overdue, checked], now), now);
  assert.match(text, /生成时间 2026-12-03 10:00/);
  assert.match(text, /待处理 2 项/);
  assert.match(text, /1\. CAM-01 活动摄影套装 · 存储介质缺失\n   电池缺 1 件、SD 存储卡缺 1 件/);
  assert.match(text, /2\. AUD-02 .*逾期未还/);
  assert.doesNotMatch(text, /借出人甲|复核人乙|内部团队甲|内部备注甲|校刊采访组/);
});

test('没有待办也可生成带时间的空清单', () => {
  const text = toText(list([camera], now), now);
  assert.match(text, /待处理 0 项/);
  assert.match(text, /当前没有到期或待复核的器材/);
});

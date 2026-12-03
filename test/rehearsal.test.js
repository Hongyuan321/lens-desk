'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { list } = require('../handoff');
const { change, seed } = require('../workflow');

function checkout(index, borrower, due, at) {
  const time = new Date(at);
  const item = seed(time)[index];
  // Each rehearsal starts with its own freshly inventoried kit.
  const kit = { ...item, state: 'ready', loan: null, received: null, events: [{ ...item.events[0], time: time.toISOString() }] };
  return change(kit, { type: 'lend', actor: '出借值班员', borrower, due }, time);
}

test('辩论赛摄影跨班交接，找回存储卡以后仍要等电池补齐', () => {
  const out = checkout(0, '辩论赛摄影组', '2026-12-03', '2026-12-03T16:20:00');
  const receiveTime = new Date('2026-12-03T20:45:00');
  const pending = change(out, { type: 'receive', actor: '晚班值班员', counts: [1, 1, 1, 0] }, receiveTime);
  assert.equal(list([pending], receiveTime)[0].key, 'media');
  assert.equal(pending.loan.borrower, '辩论赛摄影组');

  const morning = new Date('2026-12-04T08:10:00');
  const partial = change(pending, { type: 'review', actor: '早班值班员', counts: [1, 1, 1, 1], note: '从机包内袋取回存储卡并复点' }, morning);
  assert.equal(list([partial], morning)[0].detail, '电池缺 1 件');
  const nextLoan = { type: 'lend', actor: '早班值班员', borrower: '讲座摄影组', due: '2026-12-04' };
  assert.throws(() => change(partial, nextLoan, morning), /当前状态无法执行/);

  const completedAt = new Date('2026-12-04T08:35:00');
  const done = change(partial, { type: 'review', actor: '早班值班员', counts: [1, 1, 2, 1], note: '在充电位找到电池，已核对标签' }, completedAt);
  assert.equal(list([done], completedAt).length, 0);
  const next = change(done, nextLoan, new Date('2026-12-04T08:45:00'));
  assert.equal(next.loan.borrower, '讲座摄影组');
  assert.match(next.events.at(-4).detail, /辩论赛摄影组.*SD 存储卡 × 1/);
});

test('校刊采访逾期后交回器材，待办切换为缺麦克风复核', () => {
  const out = checkout(1, '校刊采访组', '2026-12-03', '2026-12-03T14:00:00');
  const morning = new Date('2026-12-04T09:00:00');
  assert.equal(list([out], morning)[0].key, 'overdue');
  const pending = change(out, { type: 'receive', actor: '早班值班员', counts: [1, 1, 1] }, morning);
  const queue = list([pending], morning);
  assert.deepEqual(queue.map(item => [item.key, item.detail]), [['missing', '领夹麦克风缺 1 件']]);
  assert.equal(pending.loan.borrower, '校刊采访组');
});

test('社团招新补光器材疑似补齐，缺少核对依据时仍待复核', () => {
  const out = checkout(2, '社团招新直播组', '2026-12-03', '2026-12-03T11:30:00');
  const pending = change(out, { type: 'receive', actor: '日班值班员', counts: [2, 2, 1] }, new Date('2026-12-03T17:10:00'));
  const time = new Date('2026-12-03T17:35:00');
  const review = { type: 'review', actor: '日班值班员', counts: [2, 2, 2], note: ' ' };
  assert.throws(() => change(pending, review, time), /复核依据/);
  assert.equal(list([pending], time)[0].detail, '电源适配器缺 1 件');
  assert.equal(pending.events.length, 3);
  const done = change(pending, { ...review, note: '找到原套装适配器，规格和标签已核对' }, new Date('2026-12-03T18:05:00'));
  assert.equal(done.state, 'ready');
  assert.match(done.events.at(-1).detail, /规格和标签已核对/);
});

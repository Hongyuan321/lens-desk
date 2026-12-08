'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { seed, change, localDate } = require('../workflow');
const { evidence, retrieve } = require('../review-agent');
const { draftReview } = require('../model-gateway');
const { createServer } = require('../serve');

const now = new Date(2026, 11, 3, 10);
const kits = seed(now);
const out = change(kits[0], { type: 'lend', actor: '值班 A', borrower: '演示摄影组', due: localDate(now) }, now);
const camera = change(out, { type: 'receive', actor: '值班 A', counts: [1, 1, 2, 0] }, now);
const snapshot = evidence(camera);
const sample = { handoff: '复核 SD 存储卡和收纳袋，保持待复核。', citations: ['P01', 'P02'] };

function modelResult(action = 'P02') {
  return { ok: true, json: async () => ({ message: { content: JSON.stringify({ action }) }, eval_count: 38 }) };
}

test('只输出缺件事实，按缺件类型检索规程', () => {
  assert.deepEqual(snapshot, { missing: [{ part: 'SD 存储卡', expected: 1, received: 0 }] });
  assert.deepEqual(retrieve(snapshot).map(source => source.id), ['P01', 'P02', 'P05']);
  assert.deepEqual(retrieve(evidence(kits[2])).map(source => source.id), ['P01', 'P03', 'P05']);
  assert.throws(() => evidence(kits[0]));
  assert.throws(() => retrieve({ missing: [{ part: 'SD 存储卡', expected: 2, received: 1 }] }));
  assert.throws(() => retrieve({ missing: [...snapshot.missing, ...evidence(kits[2]).missing] }));
});

test('模型接收最少数据，返回可追踪的交接草稿', async () => {
  const result = await draftReview(snapshot, { engine: 'ollama', model: 'test-model', fetchModel: async (url, options) => {
    assert.match(url, /127\.0\.0\.1:11434\/api\/chat$/);
    assert.doesNotMatch(options.body, /演示摄影组|值班 A/);
    const input = JSON.parse(options.body).messages.at(-1).content;
    assert.match(input, /SD 存储卡应有 1 件，实收 0 件，缺 1 件/);
    assert.match(input, /P02 按清点顺序检查卡槽和收纳袋/);
    assert.doesNotMatch(input, /P03/);
    return modelResult();
  } });
  assert.equal(result.mode, 'model');
  assert.equal(result.outputTokens, 38);
  assert.match(result.requestId, /^[\da-f-]{36}$/);
  assert.deepEqual(result.citations, sample.citations);
  assert.match(result.handoff, /SD 存储卡缺 1 件/);
  assert.equal(result.selectedAction, 'P02');
});

test('处置动作越界、缺专项和模型停机都降级为规则建议', async () => {
  for (const action of ['P03', 'P01', 'P05']) {
    const draft = await draftReview(snapshot, { fetchModel: async () => modelResult(action) });
    assert.equal(draft.mode, 'rules');
    assert.equal(draft.reason, 'invalid_output');
  }
  const offline = await draftReview(snapshot, { fetchModel: async () => { throw Error('offline'); } });
  assert.equal(offline.reason, 'unavailable');
  assert.match(offline.handoff, /SD 存储卡缺 1 件/);
  const slow = await draftReview(snapshot, { fetchModel: async () => { throw new DOMException('timed out', 'TimeoutError'); } });
  assert.equal(slow.reason, 'timeout');
  const mixed = { missing: [...snapshot.missing, { part: '电池', expected: 2, received: 1 }] };
  const badPriority = await draftReview(mixed, { fetchModel: async () => modelResult('P03') });
  assert.equal(badPriority.reason, 'invalid_output');
  assert.ok(badPriority.handoff.indexOf('卡槽') < badPriority.handoff.indexOf('充电点'));
});

test('采纳建议只附到人工复核事件，清点决定是否恢复可借', () => {
  const draft = { ...sample, mode: 'model', model: 'test-model', requestId: 'test-request' };
  const action = { type: 'review', actor: '值班 B', note: '按清单复点', counts: [1, 1, 2, 0], draft };
  const pending = change(camera, action, now);
  assert.equal(pending.state, 'review');
  assert.deepEqual(pending.events.at(-1).draft, draft);
  assert.equal(camera.events.at(-1).draft, undefined);
  const done = change(pending, { ...action, counts: [1, 1, 2, 1], draft: undefined }, now);
  assert.equal(done.state, 'ready');
  assert.equal(done.events.at(-1).draft, undefined);
  assert.equal(done.events.at(-2).draft.requestId, 'test-request');
});

test('不采纳时保留原建议、模型请求编号和人工原因，齐套仍取决于清点', () => {
  const draft = { ...sample, mode: 'model', model: 'test-model', requestId: 'test-request', decision: 'reject' };
  const review = { type: 'review', actor: '值班 B', note: '按套装清单复点', counts: [1, 1, 2, 0] };
  const rejected = change(camera, { ...review, draft: { ...draft, decisionNote: '值班员改为先联系借用组' } }, now);
  assert.equal(rejected.state, 'review');
  assert.deepEqual(rejected.events.at(-1).draft, { ...draft, decisionNote: '值班员改为先联系借用组' });
  const completed = change(camera, { ...review, counts: [1, 1, 2, 1], draft: { ...draft, decisionNote: '已找到 SD 卡，无需继续查找' } }, now);
  assert.equal(completed.state, 'ready');
  assert.equal(completed.events.at(-1).draft.decision, 'reject');
});

test('拒绝空原因和未知处置，采纳时仅留存采纳决定', () => {
  const draft = { ...sample, mode: 'rules', decision: 'reject' };
  const review = { type: 'review', actor: '值班 B', note: '按套装清单复点', counts: [1, 1, 2, 0] };
  const eventCount = camera.events.length;
  assert.throws(() => change(camera, { ...review, draft: { ...draft, decisionNote: ' ' } }, now), /不采纳原因/);
  assert.throws(() => change(camera, { ...review, draft: { ...draft, decision: 'other' } }, now), /建议处置/);
  assert.equal(camera.events.length, eventCount);
  const accepted = change(camera, { ...review, draft: { ...draft, decision: 'accept', decisionNote: '未采用的输入' } }, now);
  assert.equal(accepted.events.at(-1).draft.decision, 'accept');
  assert.equal(accepted.events.at(-1).draft.decisionNote, undefined);
});

test('规则回退原因随处置保存，同时兼容既有草稿', () => {
  const action = { type: 'review', actor: '值班 B', note: '按清单复点', counts: [1, 1, 2, 0] };
  const known = { ...sample, mode: 'rules', reason: 'timeout', decision: 'accept' };
  const pending = change(camera, { ...action, draft: known }, now);
  assert.equal(pending.events.at(-1).draft.reason, 'timeout');
  assert.equal(pending.state, 'review');
  for (const patch of [{ reason: undefined }, { reason: 'unexpected' }, { mode: 'model' }]) {
    const result = change(camera, { ...action, draft: { ...known, ...patch } }, now);
    assert.equal(Object.hasOwn(result.events.at(-1).draft, 'reason'), false);
  }
});

test('HTTP 接口可读静态页，拒绝无效、跨站和超限请求', async t => {
  const server = createServer({ analyze: payload => draftReview(payload, { fetchModel: async () => modelResult() }) });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const url = `http://127.0.0.1:${server.address().port}`;
  const post = (body, headers = {}) => fetch(url + '/api/review', {
    method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body
  });
  assert.equal((await fetch(url + '/review-agent.js')).status, 200);
  assert.equal((await (await post(JSON.stringify(snapshot))).json()).mode, 'model');
  assert.equal((await post('{')).status, 400);
  assert.equal((await post(JSON.stringify(snapshot), { Origin: 'https://example.org' })).status, 403);
  assert.equal((await post(JSON.stringify(snapshot), { 'Content-Type': 'text/plain' })).status, 415);
  assert.equal((await post('x'.repeat(4097))).status, 413);
});

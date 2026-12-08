'use strict';
const assert = require('node:assert/strict');
const path = require('node:path');
const { Readable } = require('node:stream');
const { seed, change } = require(path.resolve('workflow.js'));
const { list, toText } = require(path.resolve('handoff.js'));
const { evidence } = require(path.resolve('review-agent.js'));
const { draftReview } = require(path.resolve('model-gateway.js'));
const { createServer } = require(path.resolve('serve.js'));

(async () => {
  const now = new Date(2026, 11, 9, 10);
  const actor = '验收经办';
  const borrower = '样例摄影组';
  const initial = seed(now);
  const lend = { type: 'lend', actor, borrower, due: '2026-12-09' };
  const out = change(initial[0], lend, now);
  const received = change(out, { type: 'receive', actor, counts: [1, 1, 1, 0] }, now);
  const partial = change(received, { type: 'review', actor, counts: [1, 1, 1, 1], note: '模拟找回存储卡' }, now);
  assert.throws(() => change(partial, lend, now), /当前状态/);
  assert.throws(() => change(partial, { type: 'review', actor, counts: [1, 1, 1, 0], note: '模拟数量倒退' }, now), /累计实收/);
  const done = change(partial, { type: 'review', actor, counts: [1, 1, 2, 1], note: '模拟电池补齐并核对' }, now);
  const firstQueue = list([received, ...initial.slice(1)], now);
  const afterQueue = list([partial, ...initial.slice(1)], now);
  const exportText = toText(afterQueue, now);
  assert.deepEqual(firstQueue.map(item => item.key), ['media', 'overdue', 'missing']);
  assert.equal(afterQueue.find(item => item.id === 'CAM-01').detail, '电池缺 1 件');
  assert.equal(list([done], now).length, 0);
  assert.doesNotMatch(exportText, /样例摄影组|验收经办/);

  const snapshot = evidence(received);
  const modelResponse = action => ({ ok: true, json: async () => ({ message: { content: JSON.stringify({ action }) }, eval_count: 12 }) });
  const traces = [];
  for (const action of ['P02', 'P03', 'P99']) {
    const response = await draftReview(snapshot, { engine: 'ollama', fetchModel: async (_, { body }) => {
      assert.doesNotMatch(body, /样例摄影组|验收经办/);
      return modelResponse(action);
    } });
    traces.push({ input: action, mode: response.mode, reason: response.reason, citations: response.citations });
  }
  assert.deepEqual(traces.map(row => row.mode), ['model', 'rules', 'rules']);
  const timeout = await draftReview(snapshot, { fetchModel: async () => { throw new DOMException('timeout', 'TimeoutError'); } });
  const offline = await draftReview(snapshot, { fetchModel: async () => { throw Error('offline'); } });
  assert.equal(timeout.reason, 'timeout');
  assert.equal(offline.reason, 'unavailable');

  const server = createServer({ analyze: data => draftReview(data, { fetchModel: async () => modelResponse('P02') }) });
  function dispatch(method, url, body, extra = {}) {
    const req = Readable.from(body == null ? [] : [Buffer.from(body)]);
    Object.assign(req, { method, url, socket: { localPort: 4173 },
      headers: { host: '127.0.0.1:4173', 'content-type': 'application/json', ...extra } });
    return new Promise((resolve, reject) => {
      const res = { writeHead(status, headers) { this.status = status; this.headers = headers; return this; },
        end(data) { resolve({ status: this.status, data }); } };
      Promise.resolve(server.listeners('request')[0](req, res)).catch(reject);
    });
  }
  const input = JSON.stringify(snapshot);
  const http = [];
  for (const [name, args, expected] of [
    ['静态主页', ['GET', '/'], 200],
    ['业务材料页', ['GET', '/docs/fieldwork.html'], 200],
    ['合法 JSON', ['POST', '/api/review', input], 200],
    ['截断 JSON', ['POST', '/api/review', '{'], 400],
    ['外部来源', ['POST', '/api/review', input, { origin: 'https://example.org' }], 403],
    ['正文类型不符', ['POST', '/api/review', input, { 'content-type': 'text/plain' }], 415],
    ['超限正文', ['POST', '/api/review', 'x'.repeat(4097)], 413]
  ]) {
    const actual = await dispatch(...args);
    assert.equal(actual.status, expected);
    http.push({ name, status: actual.status });
  }

  console.log(JSON.stringify({
    workflow: { states: [initial[0], out, received, partial, done].map(item => item.state),
      firstQueue: firstQueue.map(item => item.key), remaining: afterQueue.find(item => item.id === 'CAM-01').detail, retainedEvents: done.events.length },
    model: [...traces, { input: 'timeout', mode: timeout.mode, reason: timeout.reason }, { input: 'offline', mode: offline.mode, reason: offline.reason }],
    http
  }, null, 2));
})().catch(error => { console.error(error); process.exitCode = 1; });

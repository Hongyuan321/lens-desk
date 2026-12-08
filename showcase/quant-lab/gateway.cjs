'use strict';
const { randomUUID } = require('node:crypto');
const Study = require('./study.js');
const Audit = require('./audit.js');
const Receipt = require('./receipt.js');
const schema = { type: 'object', additionalProperties: false, required: ['check'],
  properties: { check: { type: 'string', enum: Object.keys(Audit.checks) } } };

async function complete(messages, model) {
  const response = await fetch('http://127.0.0.1:8080/v1/chat/completions', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(13000),
    body: JSON.stringify({ model, messages, temperature: 0, stream: false, max_tokens: 48,
      response_format: { type: 'json_schema', schema } })
  });
  if (!response.ok) throw Error('模型服务未就绪。');
  const reply = await response.json();
  return { ...JSON.parse(reply.choices[0].message.content), tokens: reply.usage?.completion_tokens };
}

async function review({ config, question }, { ask = complete, model = process.env.QUANT_LAB_MODEL || 'qwen2.5:0.5b' } = {}) {
  question = Audit.questionText(question);
  const run = Study.run(config);
  const started = Date.now();
  const explicit = Audit.explicit(question);
  const messages = [
    { role: 'system', content: '选择量化复核工具，只输出 JSON {"check":"工具编号"}。工具 temporal 核查先后时点、隔离期和未来数据。selection 核查选策略、候选多少、事后挑最优。friction 核查交易频繁、手续费和损耗。' },
    { role: 'user', content: '开仓前就拿到了结算价吗？' },
    { role: 'assistant', content: '{"check":"temporal"}' },
    { role: 'user', content: '试太多次再挑胜者，会不会把噪声当成优势？' },
    { role: 'assistant', content: '{"check":"selection"}' },
    { role: 'user', content: '每换一次仓就扣一点，最后还有优势吗？' },
    { role: 'assistant', content: '{"check":"friction"}' },
    { role: 'user', content: question }
  ];
  let raw, tokens, fallback;
  try {
    const response = await ask(messages, model, schema);
    if (typeof response?.check !== 'string' || !Object.hasOwn(Audit.checks, response.check)) throw Error('未知工具');
    raw = response.check;
    tokens = response.tokens;
  } catch (error) {
    fallback = error.name === 'TimeoutError' ? '模型超时' : '模型未返回有效工具编号';
  }
  const check = explicit || raw || 'temporal';
  return { requestId: randomUUID(), mode: raw ? 'model' : 'rules', model: raw ? model : undefined, raw, explicit,
    question, tokens, check, fallback, elapsedMs: Date.now() - started, sha256: await Receipt.digest(run), report: Audit.execute(check, run) };
}

module.exports = { review };

'use strict';
const { randomUUID } = require('node:crypto');
const Study = require('./study.js');
const Audit = require('./audit.js');
const Receipt = require('./receipt.js');
const schema = { type: 'object', additionalProperties: false, required: ['check'],
  properties: { check: { type: 'string', enum: Audit.actions } } };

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
  const messages = [
    { role: 'system', content: '给当前合成走步回测选择复核工具。只输出 JSON {"check":"选择"}。temporal 检查信号、数据、结算和成交的先后。selection 比较选参、事后冠军和走步。friction 检查每次变动的扣款、券商佣金和净收益。两个独立问题用 + 合并工具，按 temporal、selection、friction 顺序。问题只问整个实验好不好，选 clarify。宏观经济公告、真实行情、日常话题和其他任务选 unsupported。' },
    { role: 'user', content: '开仓前就拿到了结算价吗？' },
    { role: 'assistant', content: '{"check":"temporal"}' },
    { role: 'user', content: '试太多次再挑胜者，会不会把噪声当成优势？' },
    { role: 'assistant', content: '{"check":"selection"}' },
    { role: 'user', content: '每换一次仓就扣一点，最后还有优势吗？' },
    { role: 'assistant', content: '{"check":"friction"}' },
    { role: 'user', content: '信号有用到尚未看到的价格吗？再核对一下扣掉交易费以后结果如何。' },
    { role: 'assistant', content: '{"check":"temporal+friction"}' },
    { role: 'user', content: '哪天公布上个月的通胀读数？' },
    { role: 'assistant', content: '{"check":"unsupported"}' },
    { role: 'user', content: '帮我看看这组实验。' },
    { role: 'assistant', content: '{"check":"clarify"}' },
    { role: 'user', content: question }
  ];
  let raw, tokens, fallback;
  try {
    const response = await ask(messages, model, schema);
    if (!Audit.actions.includes(response?.check)) throw Error('未知复核选择');
    raw = response.check;
    tokens = response.tokens;
  } catch (error) {
    fallback = error.name === 'TimeoutError' ? '模型超时' : '模型未返回有效工具编号';
  }
  const plan = Audit.plan(question, raw);
  const reports = plan.checks.map(check => Audit.execute(check, run));
  const explicit = plan.matched.length === 1 ? plan.matched[0] : null;
  const check = plan.checks.length === 1 ? plan.checks[0] : null;
  return { ...plan, requestId: randomUUID(), mode: raw ? 'model' : 'rules', model: raw ? model : undefined, raw, explicit,
    question, tokens, check, fallback, elapsedMs: Date.now() - started, sha256: await Receipt.digest(run),
    reports, report: check ? reports[0] : null };
}

module.exports = { review };

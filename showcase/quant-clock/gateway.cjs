'use strict';
const { randomUUID } = require('node:crypto');
const Engine = require('./engine.js');
const Audit = require('./audit.js');

const schema = {
  type: 'object', additionalProperties: false, required: ['check'],
  properties: { check: { type: 'string', enum: Object.keys(Audit.checks) } }
};

async function complete(messages, model) {
  const response = await fetch('http://127.0.0.1:8080/v1/chat/completions', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(12000),
    body: JSON.stringify({ model, messages, temperature: 0, stream: false, max_tokens: 32,
      response_format: { type: 'json_schema', schema } })
  });
  if (!response.ok) throw Error('模型请求失败');
  const data = await response.json();
  return { ...JSON.parse(data.choices[0].message.content), tokens: data.usage?.completion_tokens };
}

async function review({ question, config }, { ask = complete, model = process.env.QUANT_MODEL || 'qwen2.5:0.5b' } = {}) {
  question = Audit.questionText(question);
  const run = Engine.run(config);
  const requestId = randomUUID();
  const started = Date.now();
  let check;
  let modelChoice;
  let clue;
  let tokens;
  let fallback;
  try {
    const selection = await ask([
      { role: 'system', content: '你负责选择一个量化回测复核实验，不能回答问题本身。可调用的实验只有 clock（核查数据时点、未来函数、偷看答案），costs（复跑费用摩擦、频繁成交磨损和净收益），windows（分市场阶段查看收益、风格和区间是否稳定）。输出 JSON {"check":"编号"}。' },
      { role: 'user', content: '会不会在下注之前就看到了结果？' },
      { role: 'assistant', content: '{"check":"clock"}' },
      { role: 'user', content: '频繁买进卖出，每次扣一笔，最后还剩多少？' },
      { role: 'assistant', content: '{"check":"costs"}' },
      { role: 'user', content: '只在某种行情管用吗？把这条曲线拆开看。' },
      { role: 'assistant', content: '{"check":"windows"}' },
      { role: 'user', content: question }
    ], model);
    if (typeof selection?.check !== 'string' || !Object.hasOwn(Audit.checks, selection.check)) throw Error('非法复核编号');
    modelChoice = selection.check;
    clue = Audit.explicitTopic(question);
    check = clue?.check || modelChoice;
    tokens = selection.tokens;
  } catch (error) {
    check = Audit.ruleChoice(question);
    fallback = error.name === 'TimeoutError' ? '模型超时，已使用规则路由' : '模型未提供可用编号，已使用规则路由';
  }
  return { requestId, mode: fallback ? 'rules' : 'model', ...(fallback ? { fallback } : { model, modelChoice, tokens, clue }),
    elapsedMs: Date.now() - started, question, config: run.config, check, result: Audit.execute(check, run) };
}

module.exports = { review };

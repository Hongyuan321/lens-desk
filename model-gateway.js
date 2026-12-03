'use strict';
const { randomUUID } = require('node:crypto');
const ReviewAgent = require('./review-agent');

async function draftReview(snapshot, { fetchModel = fetch, engine = process.env.LENS_MODEL_ENGINE || 'ollama',
  model = process.env.LENS_MODEL || 'qwen2.5:0.5b' } = {}) {
  const sources = ReviewAgent.retrieve(snapshot);
  const requestId = randomUUID();
  const started = Date.now();
  const options = ReviewAgent.actionOptions(sources);
  const schema = {
    type: 'object', additionalProperties: false, required: ['action'],
    properties: { action: { type: 'string', enum: options.map(option => option.id) } }
  };
  const messages = [
    { role: 'system', content: 'Select one checklist action from the choices. First address missing storage media because it can carry campus footage. Return the chosen ID in the action field of a JSON object.' },
    { role: 'user', content: 'SD card and a battery are missing. P02 checks the SD card slot. P03 checks the battery charger. Which comes first?' },
    { role: 'assistant', content: '{"action":"P02"}' },
    { role: 'user', content: [
      ...snapshot.missing.map(({ part, expected, received }) => `${part}应有 ${expected} 件，实收 ${received} 件，缺 ${expected - received} 件。`),
      ...options.slice().reverse().map(option => `${option.id} ${option.text}`)
    ].join('\n') }
  ];
  let reason = 'unavailable';
  try {
    const compatible = engine === 'llama.cpp';
    const url = compatible ? 'http://127.0.0.1:8080/v1/chat/completions' : 'http://127.0.0.1:11434/api/chat';
    const payload = compatible
      ? { model, messages, stream: false, temperature: 0, max_tokens: 64, response_format: { type: 'json_schema', schema } }
      : { model, messages, stream: false, format: schema, options: { temperature: 0, num_predict: 64 } };
    const response = await fetchModel(url, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload), signal: AbortSignal.timeout(25000)
    });
    if (!response.ok) throw Error('模型服务返回非成功状态');
    reason = 'invalid_output';
    const completion = await response.json();
    const content = compatible ? completion.choices?.[0]?.message?.content : completion.message?.content;
    const selection = JSON.parse(content);
    if (!selection || Object.keys(selection).length !== 1) throw Error('模型输出结构无效');
    if (options.some(option => option.id === 'P02') && selection.action !== 'P02') {
      throw Error('存储介质缺失时须优先执行 P02');
    }
    const draft = ReviewAgent.validateDraft(ReviewAgent.modelDraft(snapshot, selection.action, sources), sources);
    const outputTokens = compatible ? completion.usage?.completion_tokens : completion.eval_count;
    return { ...draft, selectedAction: selection.action, sources, mode: 'model', engine, model, requestId, elapsedMs: Date.now() - started, outputTokens };
  } catch (error) {
    if (error.name === 'TimeoutError') reason = 'timeout';
    return { handoff: ReviewAgent.ruleDraft(snapshot, sources), citations: sources.map(source => source.id),
      sources, mode: 'rules', reason, requestId, elapsedMs: Date.now() - started };
  }
}

module.exports = { draftReview };

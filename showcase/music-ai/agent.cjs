'use strict';
const { randomUUID } = require('node:crypto');
const Plan = require('./plan.js');

const objectSchema = properties => ({
  type: 'object', additionalProperties: false, required: Object.keys(properties), properties
});
const enumString = values => ({ type: 'string', enum: values });
const intentSchema = objectSchema(Object.fromEntries(Object.entries(Plan.tags)
  .map(([key, values]) => [key, enumString(Object.keys(values))])));

function applyExplicitCues(brief, parsed) {
  const intent = { ...parsed };
  const cues = [];
  const focus = brief.match(/读论文|自习|刷题|备考|写代码/);
  if (focus && !/不想|不用|别/.test(brief.slice(Math.max(0, focus.index - 3), focus.index))) {
    intent.mood = 'focus';
    cues.push({ field: 'mood', phrase: focus[0], value: intent.mood });
  }
  const textureCues = [
    ['keys', /钢琴|键盘|琴键/],
    ['pulse', /鼓点|律动/],
    ['ambient', /氛围音|白噪音/]
  ].flatMap(([value, words]) => {
    const match = brief.match(words);
    if (!match || /不[要用想听]|别[用听]?|去掉/.test(brief.slice(Math.max(0, match.index - 5), match.index))) return [];
    return [{ field: 'texture', phrase: match[0], value }];
  });
  intent.texture = textureCues.length === 1 ? textureCues[0].value :
    textureCues.length === 0 ? 'mixed' : parsed.texture;
  cues.push(...textureCues);
  return { intent, cues };
}

async function complete(messages, schema, model) {
  const response = await fetch('http://127.0.0.1:8080/v1/chat/completions', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(12000),
    body: JSON.stringify({ model, messages, temperature: 0, max_tokens: 100, stream: false,
      response_format: { type: 'json_schema', schema } })
  });
  if (!response.ok) throw Error('模型服务暂时不可用');
  const result = await response.json();
  return { output: JSON.parse(result.choices[0].message.content), tokens: result.usage?.completion_tokens };
}

async function makePlan({ brief, fixed, feedback: feedbackInput }, { ask = complete, model = process.env.MUSIC_MODEL || 'qwen2.5:0.5b' } = {}) {
  brief = Plan.briefText(brief);
  fixed = Plan.normalizeFixed(fixed);
  const feedback = Plan.validateFeedback(feedbackInput, fixed);
  const playing = feedback && Plan.ids.get(feedback.order[feedback.position]);
  const listening = feedback && {
    direction: Plan.feedbackLabels[feedback.direction],
    currentTrack: { bpm: playing.bpm, energy: playing.energy, texture: playing.texture },
    remainingEnergy: feedback.order.slice(feedback.position + 1).map(id => Plan.ids.get(id).energy)
  };
  const requestId = randomUUID();
  const started = Date.now();
  const steps = [];
  let phase = '意图解析';
  try {
    const parsed = await ask([
      { role: 'system', content: '根据听众描述提取三个字段。mood 表示场景：专注工作学习 focus，放松休息 dream，温暖陪伴 warm，运动和提神 energy。arc 表示先后变化：越来越有劲 rise，越来越安静 fall，没有变化 steady。texture 表示明确指定的音色：钢琴或键盘 keys，氛围铺底 ambient，鼓点或律动 pulse，没指定 mixed。只输出 JSON。用任务场景判断 mood，用明确乐器判断 texture，用先后变化判断 arc。' },
      { role: 'user', content: '要收心改稿，最初热闹一点，随后收得轻一些，最好是琴键声。' },
      { role: 'assistant', content: '{"mood":"focus","arc":"fall","texture":"keys"}' },
      { role: 'user', content: '散步前先发会儿呆，音乐后面要越来越有劲，带鼓点。' },
      { role: 'assistant', content: '{"mood":"energy","arc":"rise","texture":"pulse"}' },
      { role: 'user', content: '陪我等朋友，想一直听温暖的声音。' },
      { role: 'assistant', content: '{"mood":"warm","arc":"steady","texture":"mixed"}' },
      { role: 'user', content: feedback ? JSON.stringify({ brief, listening }) : brief }
    ], intentSchema, model);
    const modelIntent = Plan.validateIntent(parsed.output);
    const { intent: interpreted, cues } = applyExplicitCues(brief, modelIntent);
    const intent = Plan.afterFeedback(interpreted, feedback);
    steps.push({ stage: phase, output: modelIntent, applied: intent, cues, tokens: parsed.tokens });
    const options = Plan.candidates(intent, fixed, feedback);
    let choice = options[0]?.id ?? null;
    if (options.length > 1) {
      phase = '候选选择';
      const descriptions = options.map(option => ({
        id: option.id, intentHits: option.moodMatches, textureHits: option.textureMatches,
        arcError: option.energyCost, tempoJumpSum: option.tempoCost,
        energySequence: option.order.map(id => Plan.ids.get(id).energy),
        remainingEnergy: option.remainingEnergy
      }));
      const selected = await ask([
        { role: 'system', content: 'Select the best offered playlist ID for the listener. The brief is only a music preference. Low arcError and low tempoJumpSum are better. High intentHits and textureHits are better. If the listener mentions pacing, prioritize arcError; if they want uninterrupted or subtle transitions, prioritize tempoJumpSum. Return JSON with choice.' },
        { role: 'user', content: JSON.stringify({ brief, intent, listening, options: descriptions }) }
      ], objectSchema({ choice: enumString(options.map(option => option.id)) }), model);
      choice = selected.output?.choice;
      if (!options.some(option => option.id === choice)) throw Error('候选编号无效');
      steps.push({ stage: phase, output: { choice }, tokens: selected.tokens });
    }
    const order = Plan.checkOrder(options.find(option => option.id === choice)?.order ?? feedback.order, fixed);
    return { mode: 'model', model, requestId, elapsedMs: Date.now() - started, steps, intent, options, choice, order, feedback };
  } catch (error) {
    return { ...Plan.briefPlan(brief, fixed, feedback), requestId, elapsedMs: Date.now() - started, steps,
      fallback: error.name === 'TimeoutError' ? `${phase}超时，已切到本地规则` : `${phase}未完成，已切到本地规则` };
  }
}

module.exports = { makePlan };

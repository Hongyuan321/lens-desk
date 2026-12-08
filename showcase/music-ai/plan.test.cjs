'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const Plan = require('./plan.js');
const { makePlan } = require('./agent.cjs');

test('candidates are distinct, reproducible and keep fixed positions', () => {
  const intent = { mood: 'energy', arc: 'rise', texture: 'pulse' };
  const fixed = { 0: 'still', 2: 'work' };
  const options = Plan.candidates(intent, fixed);
  assert.deepEqual(Plan.candidates(intent, fixed), options);
  assert.equal(new Set(options.map(option => option.order.join())).size, 3);
  assert.equal(options.find(option => option.id === 'B').tempoCost, Math.min(...options.map(option => option.tempoCost)));
  for (const option of options) {
    assert.deepEqual(Plan.checkOrder(option.order, fixed), option.order);
    assert.equal(option.moodMatches, option.order.filter(id => Plan.ids.get(id).mood === 'energy').length);
  }
  assert.throws(() => Plan.checkOrder(['pages', 'still', 'work', 'dawn'], fixed), /已固定/);
  assert.throws(() => Plan.normalizeFixed({ 0: 'still', 1: 'still' }), /不能重复/);
});

test('two model outputs actually drive the final playlist', async () => {
  const fixed = { 0: 'still' };
  const responses = [{ mood: 'dream', arc: 'fall', texture: 'mixed' }, { choice: 'B' }];
  let calls = 0;
  const plan = await makePlan({ brief: '给房间留一点安静。', fixed }, {
    ask: async (messages, schema) => {
      assert(messages.at(-1).content.includes('给房间留一点安静。'));
      assert(schema.required.length > 0);
      return { output: responses[calls++], tokens: 12 };
    }
  });
  assert.equal(calls, 2);
  assert.equal(plan.mode, 'model');
  assert.equal(plan.steps.length, 2);
  assert.deepEqual(plan.intent, responses[0]);
  assert.deepEqual(plan.order, Plan.candidates(responses[0], fixed)[1].order);
});

test('explicit instruments constrain the model while unspoken sound preferences stay open', async () => {
  const ask = async (_, schema) => ({ output: schema.required.includes('choice') ? { choice: 'A' } :
    { mood: 'warm', arc: 'fall', texture: 'pulse' } });
  const withPiano = await makePlan({ brief: '读论文，只留钢琴。' }, { ask });
  assert.deepEqual(withPiano.intent, { mood: 'focus', arc: 'fall', texture: 'keys' });
  assert.equal(withPiano.steps[0].output.texture, 'pulse');
  assert.equal(withPiano.steps[0].cues[1].phrase, '钢琴');
  const open = await makePlan({ brief: '陪我慢慢安静下来，别放鼓点。' }, { ask });
  assert.equal(open.intent.texture, 'mixed');
});

test('invalid model classification or candidate falls back with a valid queue', async () => {
  const fixed = { 1: 'work' };
  const brief = '想安静阅读，保留钢琴。';
  const badIntent = await makePlan({ brief, fixed }, {
    ask: async () => ({ output: { mood: ['dream'], arc: 'fall', texture: 'keys' } })
  });
  const badChoice = await makePlan({ brief, fixed }, {
    ask: async (_, schema) => ({ output: schema.required.includes('choice') ? { choice: 'Z' } :
      { mood: 'dream', arc: 'fall', texture: 'keys' } })
  });
  for (const plan of [badIntent, badChoice]) {
    assert.equal(plan.mode, 'rules');
    assert.deepEqual(plan.order, Plan.briefPlan(brief, fixed).order);
    assert.equal(plan.order[1], 'work');
  }
  assert.equal(badChoice.steps.length, 1);
});

test('when all slots are fixed one model call suffices', async () => {
  const fixed = { 0: 'still', 1: 'pages', 2: 'work', 3: 'dawn' };
  let calls = 0;
  const plan = await makePlan({ brief: '写作', fixed }, {
    ask: async () => { calls++; return { output: { mood: 'focus', arc: 'steady', texture: 'mixed' } }; }
  });
  assert.equal(calls, 1);
  assert.deepEqual(plan.order, Object.values(fixed));
});

test('empty briefs and missing edit reasons are rejected', () => {
  assert.throws(() => Plan.briefPlan(' '), /播放意图/);
  assert.throws(() => Plan.reasonText(' '), /人工修改理由/);
  assert.equal(Plan.reasonText('  今晚放轻一点  '), '今晚放轻一点');
});

test('live feedback preserves the started prefix and locked slots and moves the remaining energy', () => {
  const order = ['still', 'pages', 'work', 'sun'];
  const fixed = { 3: 'sun' };
  for (const direction of ['calm', 'lift']) {
    const feedback = { direction, position: 1, order };
    const plan = Plan.briefPlan('想听点背景音乐。', fixed, feedback);
    assert(plan.options.length > 0);
    assert.equal(plan.intent.arc, direction === 'calm' ? 'fall' : 'rise');
    for (const option of plan.options) {
      assert.deepEqual(option.order.slice(0, 2), order.slice(0, 2));
      assert.equal(option.order[3], 'sun');
      const { before, after } = option.remainingEnergy;
      assert(direction === 'calm' ? after < before : after > before);
    }
  }
});

test('infeasible feedback offers no change and rejects mismatched snapshots', () => {
  const order = ['still', 'pages', 'work', 'run'];
  const feedback = { direction: 'lift', position: 2, order };
  const plan = Plan.briefPlan('还想提一点速度。', {}, feedback);
  assert.deepEqual(plan.options, []);
  assert.deepEqual(plan.order, order);
  assert.equal(plan.choice, null);
  assert.throws(() => Plan.briefPlan('再快一些。', { 3: 'sun' }, feedback), /已固定/);
  assert.throws(() => Plan.briefPlan('再快一些。', {}, { ...feedback, position: 3 }), /前 3 首/);
});

test('model receives listening context and can select only directionally valid candidates', async () => {
  const feedback = { direction: 'calm', position: 1, order: ['street', 'run', 'work', 'sun'] };
  const plan = await makePlan({ brief: '写材料时的背景音乐。', fixed: {}, feedback }, {
    ask: async (messages, schema) => {
      const input = JSON.parse(messages.at(-1).content);
      assert.equal(input.listening.direction, '更安静');
      assert.equal(input.listening.currentTrack.bpm, 124);
      if (schema.required.includes('mood')) return { output: { mood: 'focus', arc: 'steady', texture: 'mixed' } };
      assert(input.options.every(option => option.remainingEnergy.after < option.remainingEnergy.before));
      return { output: { choice: schema.properties.choice.enum.at(-1) } };
    }
  });
  assert.equal(plan.mode, 'model');
  assert.equal(plan.steps.length, 2);
  assert.equal(plan.intent.arc, 'fall');
  assert.deepEqual(plan.order.slice(0, 2), feedback.order.slice(0, 2));
});

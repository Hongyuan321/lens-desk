'use strict';
const { makePlan } = require('./agent.cjs');
const { briefPlan } = require('./plan.js');

const cases = [
  ['读论文，想让声音从耳边慢慢退到背景，只留钢琴。', { mood: 'focus', arc: 'fall', texture: 'keys' }],
  ['阴雨天，我想从发呆走到出门。后半段要有步子和鼓点，前段留白多一点。', { mood: 'energy', arc: 'rise', texture: 'pulse' }],
  ['泡一杯茶，等朋友来，想一直有一点暖意。', { mood: 'warm', arc: 'steady', texture: 'mixed' }],
  ['灯关了，脑袋还在转。陪我慢慢沉下去。', { mood: 'dream', arc: 'fall', texture: 'mixed' }]
];
const hits = (intent, expected) => Object.keys(expected).filter(key => intent[key] === expected[key]).length;

async function evaluate() {
  const rows = [];
  const fixed = { 0: 'still' };
  for (const [brief, expected] of cases) {
    const actual = await makePlan({ brief, fixed });
    const baseline = briefPlan(brief, fixed);
    rows.push({
      brief, fixed, expected, baseline: { intent: baseline.intent, order: baseline.order, hits: hits(baseline.intent, expected) },
      actual: { ...actual, hits: hits(actual.intent, expected), fixedKept: actual.order[0] === fixed[0] }
    });
  }
  const sum = (rows, source) => rows.reduce((total, row) => total + row[source].hits, 0);
  console.log(JSON.stringify({
    sample: '四条预设验收意图；期望标签是人工可复核的实验定义',
    labelsPerMode: rows.length * 3,
    rulesHits: sum(rows, 'baseline'),
    modelHits: rows.every(row => row.actual.mode === 'model') ? sum(rows, 'actual') : null,
    rows
  }, null, 2));
  if (rows.some(row => row.actual.mode !== 'model' || !row.actual.fixedKept)) process.exitCode = 1;
}

evaluate().catch(error => { console.error(error); process.exitCode = 1; });

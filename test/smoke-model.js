'use strict';

const cases = [
  {
    name: '相机缺 SD 存储卡',
    missing: [{ part: 'SD 存储卡', expected: 1, received: 0 }],
    priority: ['P02']
  },
  {
    name: '补光套装缺适配器',
    missing: [{ part: '电源适配器', expected: 2, received: 1 }],
    priority: ['P03']
  },
  {
    name: '相机缺 SD 存储卡和电池',
    missing: [{ part: 'SD 存储卡', expected: 1, received: 0 }, { part: '电池', expected: 2, received: 1 }],
    priority: ['P02'],
    acceptsPriorityFallback: true
  },
  {
    name: '相机缺镜头和电池',
    missing: [{ part: '标准变焦镜头', expected: 1, received: 0 }, { part: '电池', expected: 2, received: 1 }],
    priority: ['P03', 'P04']
  }
];

async function run() {
  const results = [];
  for (const scenario of cases) {
    const input = { missing: scenario.missing };
    const response = await fetch('http://127.0.0.1:4173/api/review', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input)
    });
    const result = await response.json();
    const countsMatch = input.missing.every(({ part, expected, received }) =>
      result.handoff?.includes(`${part}缺 ${expected - received} 件`));
    const validModel = result.mode === 'model' && scenario.priority.includes(result.selectedAction);
    const guarded = scenario.acceptsPriorityFallback && result.mode === 'rules' && result.reason === 'invalid_output' &&
      result.handoff.indexOf('卡槽') >= 0 && result.handoff.indexOf('卡槽') < result.handoff.indexOf('充电点');
    const passed = response.ok && countsMatch && (validModel || guarded);
    results.push({ case: scenario.name, input, expectedActions: scenario.priority, acceptsPriorityFallback: !!scenario.acceptsPriorityFallback,
      httpStatus: response.status, passed, result });
  }
  console.log(JSON.stringify(results, null, 2));
  if (results.some(result => !result.passed)) process.exitCode = 1;
}

run().catch(error => {
  console.error('模型验收请求失败：' + error.message);
  process.exitCode = 1;
});

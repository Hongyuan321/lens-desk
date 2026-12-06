'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { dataset, scan, usingSet, run, replay } = require('../dist/dedupe');

test('两种方法保留首次出现顺序，计数采用各自的定义', () => {
  const sample = [2, 1, 2, 0, 1];
  assert.deepEqual(scan(sample), { output: [2, 1, 0], comparisons: 6 });
  assert.deepEqual(usingSet(sample), { output: [2, 1, 0], lookups: 5 });
});

test('相同参数生成相同输入和报告，变化随机种子会改变输入顺序', () => {
  const config = { count: 1000, duplicatePercent: 35, seed: 2026 };
  assert.deepEqual(dataset(config), dataset(config));
  assert.deepEqual(run(config), run(config));
  assert.notEqual(run(config).inputFingerprint, run({ ...config, seed: 2027 }).inputFingerprint);
});

test('无重复的边界采用 n(n-1)/2 次比较和 n 次 Set 查询', () => {
  const report = run({ count: 500, duplicatePercent: 0, seed: 0 });
  assert.equal(report.actualDuplicates, 0);
  assert.equal(report.baseline.comparisons, 500 * 499 / 2);
  assert.equal(report.candidate.lookups, 500);
  assert.equal(report.sameOutput, true);
});

test('高重复比例和最大规模仍保留同一份有序结果', () => {
  const report = run({ count: 4000, duplicatePercent: 95, seed: 0xffffffff });
  assert.equal(report.actualDuplicates, 3800);
  assert.equal(report.baseline.uniqueCount, 200);
  assert.equal(report.candidate.uniqueCount, 200);
  assert.equal(report.sameOutput, true);
});

test('阻止越界样本、无效比例和超范围种子', () => {
  const valid = { count: 100, duplicatePercent: 35, seed: 2026 };
  for (const invalid of [{ count: 4001 }, { count: 1.5 }, { duplicatePercent: 96 }, { seed: -1 }, { seed: 0x100000000 }]) {
    assert.throws(() => run({ ...valid, ...invalid }));
  }
});

test('导入导出往返相同，修改记录数值和输入指纹可被发现', () => {
  const report = run({ count: 100, duplicatePercent: 90, seed: 123 });
  assert.deepEqual(replay(JSON.parse(JSON.stringify(report))), { result: report, matches: true });
  assert.equal(replay({ ...report, baseline: { ...report.baseline, comparisons: 0 } }).matches, false);
  assert.equal(replay({ ...report, inputFingerprint: '12345678' }).matches, false);
  assert.throws(() => replay({ ...report, version: 'older' }), /实验版本/);
});

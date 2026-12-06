'use strict';

const ReproductionLab = (() => {
  const version = 'dedupe-v1';

  function dataset({ count, duplicatePercent, seed }) {
    if (!Number.isInteger(count) || count < 10 || count > 4000) throw Error('样本数应为 10 至 4000 的整数');
    if (!Number.isInteger(duplicatePercent) || duplicatePercent < 0 || duplicatePercent > 95) throw Error('重复比例应为 0 至 95 的整数');
    if (!Number.isInteger(seed) || seed < 0 || seed > 0xffffffff) throw Error('种子应为 0 至 4294967295 的整数');

    const unique = Math.max(1, Math.round(count * (100 - duplicatePercent) / 100));
    let state = seed;
    function next() {
      state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
      return state;
    }
    const values = Array.from({ length: count }, (_, i) => i < unique ? i : next() % unique);
    for (let i = values.length - 1; i > 0; i--) {
      const j = next() % (i + 1);
      [values[i], values[j]] = [values[j], values[i]];
    }
    return values;
  }

  function scan(values) {
    const output = [];
    let comparisons = 0;
    for (const value of values) {
      const exists = output.some(existing => {
        comparisons++;
        return existing === value;
      });
      if (!exists) output.push(value);
    }
    return { output, comparisons };
  }

  function usingSet(values) {
    const seen = new Set();
    let lookups = 0;
    for (const value of values) {
      lookups++;
      if (!seen.has(value)) seen.add(value);
    }
    return { output: [...seen], lookups };
  }

  function run(config) {
    const { count, duplicatePercent, seed } = config;
    const values = dataset({ count, duplicatePercent, seed });
    const baseline = scan(values);
    const candidate = usingSet(values);
    let inputHash = 2166136261;
    for (const value of values) inputHash = Math.imul(inputHash ^ value, 16777619);

    return {
      version, config: { count, duplicatePercent, seed },
      inputFingerprint: (inputHash >>> 0).toString(16).padStart(8, '0'),
      actualDuplicates: count - baseline.output.length,
      baseline: { comparisons: baseline.comparisons, uniqueCount: baseline.output.length },
      candidate: { lookups: candidate.lookups, uniqueCount: candidate.output.length },
      sameOutput: baseline.output.length === candidate.output.length && baseline.output.every((value, i) => value === candidate.output[i])
    };
  }

  function replay(saved) {
    if (saved?.version !== version || !saved.config) throw Error('请选择来自当前实验版本的 JSON 记录');
    const result = run(saved.config);
    const matches = saved.inputFingerprint === result.inputFingerprint && saved.actualDuplicates === result.actualDuplicates &&
      saved.baseline?.comparisons === result.baseline.comparisons && saved.baseline?.uniqueCount === result.baseline.uniqueCount &&
      saved.candidate?.lookups === result.candidate.lookups && saved.candidate?.uniqueCount === result.candidate.uniqueCount &&
      saved.sameOutput === result.sameOutput;
    return { result, matches };
  }

  return { dataset, scan, usingSet, run, replay };
})();

if (typeof module !== 'undefined' && module.exports) module.exports = ReproductionLab;

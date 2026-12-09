'use strict';
const QuantStudy = (() => {
  const Clock = typeof module !== 'undefined' && module.exports ? require('../quant-clock/engine.js') : QuantClock;
  const version = 'walkforward-v1';
  const defaultConfig = { seed: 42, bps: 25, train: 42, test: 18, family: 'all' };
  const families = { all: '两种策略族', momentum: '只选动量', reversion: '只选反转' };
  const gap = 2;
  const lookbacks = [1, 3, 5, 8, 12];
  const candidates = ['momentum', 'reversion'].flatMap(family => lookbacks.map(lookback => ({
    id: (family === 'momentum' ? 'M' : 'R') + lookback,
    label: (family === 'momentum' ? '动量' : '反转') + ' · ' + lookback + ' 期',
    family, lookback
  })));

  function configuration(input = defaultConfig) {
    const { seed, bps } = Clock.configuration({ ...input, window: 'all' });
    const { train, test, family } = input;
    if (!Number.isInteger(train) || train < 32 || train > 70 || !Number.isInteger(test) || test < 12 || test > 24 ||
        typeof family !== 'string' || !Object.hasOwn(families, family)) throw Error('训练、测试长度或候选范围超出限制。');
    return { seed, bps, train, test, family };
  }

  function decidePair(candidate, source, earlier, latest) {
    const signal = latest / earlier - 1;
    const position = candidate.family === 'momentum' ? Number(signal > 0) : Number(signal < 0);
    return { source, signal, position };
  }

  function decide(bars, candidate, source) {
    return decidePair(candidate, source, bars[source - candidate.lookback], bars[source]);
  }

  function plan(bars, candidate, first, last, decideAt = decide) {
    return Array.from({ length: last - first + 1 }, (_, index) => decideAt(bars, candidate, first + index - 1));
  }

  function summary(ledger) {
    const { net, drawdown, fills, fees, violations } = ledger;
    return { net, drawdown, fills, fees, violations };
  }

  function rank(bars, candidates, first, last, bps, decideAt) {
    return candidates.map(candidate => ({
      ...candidate, ...summary(Clock.replay(bars, { bps, first, decisions: plan(bars, candidate, first, last, decideAt) }))
    })).sort((a, b) => b.net - a.net || a.drawdown - b.drawdown || (a.id < b.id ? -1 : 1));
  }

  function candidatePool(config) {
    return candidates.filter(candidate => config.family === 'all' || candidate.family === config.family);
  }

  function trainingWindows(config, size) {
    const maxLookback = Math.max(...candidatePool(config).map(candidate => candidate.lookback));
    const first = maxLookback + 1 + config.train + gap;
    const windows = [];
    for (let testFirst = first; testFirst + config.test <= size - 1; testFirst += config.test) {
      const trainFirst = testFirst - config.train - gap;
      const trainLast = testFirst - gap - 1;
      windows.push({ number: windows.length + 1, trainFirst, trainLast, trainSettlement: trainLast + 1,
        decision: testFirst - 1, testFirst, testLast: testFirst + config.test - 1 });
    }
    return { first, maxLookback, windows };
  }

  function trainingRanking(bars, config, first, last, decideAt) {
    return rank(bars.slice(0, last + 2), candidatePool(config), first, last, config.bps, decideAt);
  }

  function run(input = defaultConfig, supplied) {
    const config = configuration(input);
    const bars = supplied ?? Clock.market(config.seed);
    const selected = candidatePool(config);
    const { first, windows: schedule } = trainingWindows(config, bars.length);
    const folds = [];
    const decisions = [];
    for (const window of schedule) {
      const ranking = trainingRanking(bars, config, window.trainFirst, window.trainLast);
      const winner = ranking[0];
      folds.push({ ...window, winner: winner.id, trials: ranking });
      decisions.push(...plan(bars, winner, window.testFirst, window.testLast));
    }
    if (folds.length < 2) throw Error('价格序列不足以形成两段完整样本外窗口。');
    const last = folds.at(-1).testLast;
    const causal = Clock.replay(bars, { first, bps: config.bps, decisions });
    const hold = Clock.backtest(bars, { kind: 'hold', first, last, bps: config.bps });
    const hindsightRank = rank(bars, selected, first, last, config.bps);
    const hindsightWinner = hindsightRank[0];
    const hindsight = Clock.replay(bars, { first, bps: config.bps, decisions: plan(bars, hindsightWinner, first, last) });
    const stressFees = [...new Set([0, config.bps, 75, 150])].sort((a, b) => a - b);
    const stress = stressFees.map(bps => ({
      bps,
      walk: summary(Clock.replay(bars, { first, bps, decisions })),
      hold: summary(Clock.backtest(bars, { kind: 'hold', first, last, bps }))
    }));
    const windows = folds.map(fold => {
      const entry = causal.rows[fold.testFirst - first];
      const exit = causal.rows[fold.testLast - first];
      return { ...fold, net: exit.equity / entry.before - 1 };
    });
    return {
      version, config, market: { name: 'seeded-open-only', length: bars.length }, first, last, gap, folds: windows,
      trialCount: selected.length * windows.length, hindsightWinner: hindsightWinner.id, hindsightTrials: hindsightRank,
      results: { walk: { ...summary(causal), rows: causal.rows }, hold: { ...summary(hold), rows: hold.rows },
        hindsight: { ...summary(hindsight), rows: hindsight.rows } }, stress
    };
  }

  function matrix(input = defaultConfig, { from = 1, count = 16 } = {}) {
    const config = configuration(input);
    if (!Number.isInteger(from) || from < 1 || !Number.isInteger(count) || count < 1 || count > 32 ||
        from + count - 1 > 0xffffffff) throw Error('批量实验须在种子范围内选择连续 1 至 32 个种子。');
    const rows = Array.from({ length: count }, (_, offset) => {
      const seed = from + offset;
      const runResult = run({ ...config, seed });
      const { walk, hold, hindsight } = runResult.results;
      return { seed, walk: walk.net, hold: hold.net, hindsight: hindsight.net, delta: walk.net - hold.net,
        drawdown: walk.drawdown, fills: walk.fills, selections: runResult.folds.map(fold => fold.winner) };
    });
    const median = key => {
      const sorted = rows.map(row => row[key]).sort((a, b) => a - b);
      return (sorted[Math.floor((count - 1) / 2)] + sorted[Math.floor(count / 2)]) / 2;
    };
    const { seed, ...parameters } = config;
    return { version, parameters, from, count, rows,
      summary: { beatHold: rows.filter(row => row.delta > 1e-12).length,
        positive: rows.filter(row => row.walk > 1e-12).length, medianWalk: median('walk'),
        medianHold: median('hold'), medianDelta: median('delta') } };
  }

  return { version, defaultConfig, families, candidates, configuration, run, matrix, trainingWindows, trainingRanking, decide, decidePair };
})();
if (typeof module !== 'undefined' && module.exports) module.exports = QuantStudy;

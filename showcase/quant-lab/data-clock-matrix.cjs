'use strict';
const DataClock = require('./data-clock.js');

function median(values) {
  const scores = [...values].sort((a, b) => a - b);
  return (scores[Math.floor((scores.length - 1) / 2)] + scores[Math.floor(scores.length / 2)]) / 2;
}

function matrix({ from = 1, count = 16, bps = 25, delays = [0, 1, 4] } = {}) {
  if (!Number.isInteger(from) || from < 1 || !Number.isInteger(count) || count < 1 || count > 32 ||
      from + count - 1 > 0xffffffff) throw Error('批量时钟实验须在有效范围内选择连续 1 至 32 个种子。');
  if (!Array.isArray(delays) || !delays.length || delays.length > 5 ||
      !delays.every(delay => Number.isInteger(delay) && delay >= 0 && delay <= 4) ||
      new Set(delays).size !== delays.length) throw Error('延迟须为 0 至 4 天，且各档不能重复。');
  const config = { candidate: DataClock.defaultConfig.candidate, bps };
  const epsilon = 1e-12;
  const cases = [...delays].sort((a, b) => a - b).map(delay => {
    const rows = Array.from({ length: count }, (_, index) => {
      const seed = from + index;
      const result = DataClock.run(DataClock.sample(seed, delay), config);
      const { marketClock, pointInTime } = result.rolling.compare;
      const switches = result.training.filter(fold => fold.pointInTimeWinner && fold.pointInTimeWinner !== fold.originalWinner).length;
      return { seed, market: marketClock.net, checked: pointInTime.net, delta: pointInTime.net - marketClock.net,
        marketFills: marketClock.fills, checkedFills: pointInTime.fills, switches,
        skippedFolds: result.training.filter(fold => fold.pointInTimeWinner === null).length };
    });
    return { delay, rows, summary: {
      higher: rows.filter(row => row.delta > epsilon).length,
      tied: rows.filter(row => Math.abs(row.delta) <= epsilon).length,
      lower: rows.filter(row => row.delta < -epsilon).length,
      medianPairedDifference: median(rows.map(row => row.delta)),
      withWinnerChanges: rows.filter(row => row.switches > 0).length,
      withSkippedFolds: rows.filter(row => row.skippedFolds > 0).length
    } };
  });
  return { format: 'quant-lab-data-clock-matrix', version: 1, from, count, bps, sample: 'seeded-open-only', cases };
}

module.exports = { matrix };

const assert = require('node:assert/strict');
const {experiment, stableScores} = require('./model.js');
for (const seed of [42, 43, 44]) {
  for (const rate of [1, 0.99, 0.95, 0.5]) {
    const {rows, stats} = experiment(seed, rate);
    assert.equal(rows.length, 240);
    assert.equal(rows.filter(r => r.label).length, 120);
    for (const {pair, scores} of rows) {
      const changed = pair[0].flatMap((v, i) => v !== pair[1][i] ? [i] : []);
      assert.deepEqual(changed, [0, 1, 10, 11]);
      assert.ok(scores.flat().every(p => p >= 0 && p <= 1));
    }
    for (const m of stats) {
      assert.ok(m.loss.every(Number.isFinite));
      assert.ok(m.loss[0] > m.loss.at(-1));
    }
    const summary = stableScores(rows);
    assert.equal(summary.count, rows.length - stats[0].flips);
    if (rate === 1) assert.deepEqual(summary, {count: 0, mean: null, largest: null});
    if (rate === 0.5) assert.deepEqual(stats[0], stats[1]);
    if (seed === 43 && rate === 0.95) {
      assert.equal(summary.count, 240);
      assert.equal(summary.largest.index, 113);
      assert.equal(summary.largest.change.toFixed(5), '0.34112');
      assert.equal(summary.mean.toFixed(5), '0.03010');
    }
    if (rate === 1) assert.equal(stats[0].flips, 240);
    assert.equal(stats[1].flips, 0);
    console.log(seed, rate, ...stats.flatMap(m => [...m.correct, m.flips]));
  }
}
assert.deepEqual(experiment(42, 0.99).stats, experiment(42, 0.99).stats);

const assert = require('node:assert/strict');
const {experiment} = require('./model.js');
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
    if (rate === 0.5) assert.deepEqual(stats[0], stats[1]);
    if (rate === 1) assert.equal(stats[0].flips, 240);
    assert.equal(stats[1].flips, 0);
    console.log(seed, rate, ...stats.flatMap(m => [...m.correct, m.flips]));
  }
}
assert.deepEqual(experiment(42, 0.99).stats, experiment(42, 0.99).stats);

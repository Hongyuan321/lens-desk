const assert = require('node:assert/strict');
const {experiment, stableScores, occlude} = require('./model.js');
// A known linear predictor catches cumulative masks and transposed indices.
const fixture = [0, 0.5, 1];
const probe = occlude(fixture, x => x[0] + 2 * x[1] + 4 * x[2]);
assert.deepEqual(probe.after, [5.5, 5, 3]);
assert.deepEqual(probe.changes, [0.5, 0, 2]);
assert.deepEqual(fixture, [0, 0.5, 1]);
assert.equal(occlude(fixture, () => 0.25).peak, 0);

for (const seed of [42, 43, 44]) {
  for (const rate of [1, 0.99, 0.95, 0.5]) {
    const {rows, stats, inspect} = experiment(seed, rate);
    assert.equal(rows.length, 240);
    const snapshot = structuredClone(rows[113]);
    for (const side of [0, 1]) {
      const maps = inspect(113, side);
      for (const [group, map] of maps.entries()) {
        assert.equal(map.before, snapshot.scores[group][side]);
        assert.equal(map.after.length, 100);
        assert.ok(map.after.every(p => p >= 0 && p <= 1));
        assert.equal(map.changes[map.index], Math.max(...map.changes));
      }
      if (rate === 0.5) assert.deepEqual(maps[0], maps[1]);
      if (seed === 43 && rate === 0.95 && side === 1) {
        assert.equal(maps[0].index, 56);
        assert.equal(maps[0].after[56].toFixed(5), '0.21553');
        assert.equal(maps[1].index, 46);
      }
    }
    assert.deepEqual(rows[113], snapshot);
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

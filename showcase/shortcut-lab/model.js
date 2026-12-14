// 角标实验 · binary classifier, row-major grayscale pixels
const Lab = (() => {
  function random(seed) {
    let state = seed >>> 0;
    return () => {
      state = (Math.imul(1664525, state) + 1013904223) >>> 0;
      return state / 4294967296;
    };
  }

  function samples(seed, count) {
    const rng = random(seed);
    return Array.from({length: count}, (_, i) => {
      const label = i % 2;
      const cx = 4 + Math.floor(rng() * 3);
      const cy = 4 + Math.floor(rng() * 3);
      const pixels = Array.from({length: 100}, () => rng() * 0.18);
      for (let t = -2; t <= 2; t++) {
        const x = label ? t : 0;
        pixels[(cy + t) * 10 + cx + x] = 0.85;
        pixels[(cy - x) * 10 + cx + t] = 0.85;
      }
      return {label, pixels, coin: rng()};
    });
  }

  function stamp(sample, bit) {
    const input = sample.pixels.slice();
    for (const i of [0, 1, 10, 11]) input[i] = bit;
    return input;
  }

  function network(seed) {
    const rng = random(seed);
    const sizes = [100, 24, 12, 1];
    const layers = sizes.slice(1).map((width, i) =>
      Array.from({length: width}, () => ({
        bias: 0,
        weights: Float64Array.from({length: sizes[i]},
          () => (2 * rng() - 1) * Math.sqrt(6 / sizes[i]))
      }))
    );
    function forward(input) {
      const values = [input];
      for (const layer of layers) {
        const prev = values.at(-1);
        values.push(layer.map(({weights, bias}) => {
          let z = bias;
          for (let j = 0; j < prev.length; j++) z += weights[j] * prev[j];
          return layer.length === 1 ? 1 / (1 + Math.exp(-z)) : Math.max(0, z);
        }));
      }
      return values;
    }
    function step(input, label) {
      const values = forward(input);
      const p = values.at(-1)[0];
      let delta = [p - label]; // sigmoid + binary cross-entropy
      for (let k = layers.length - 1; k >= 0; k--) {
        const prev = values[k];
        const back = new Float64Array(prev.length);
        layers[k].forEach((unit, i) => {
          const grad = delta[i];
          for (let j = 0; j < prev.length; j++) {
            if (prev[j] <= 0) continue;
            if (k) back[j] += grad * unit.weights[j];
            unit.weights[j] -= 0.025 * grad * prev[j];
          }
          unit.bias -= 0.025 * grad;
        });
        delta = back;
      }
      return -Math.log(Math.max(1e-12, label ? p : 1 - p));
    }
    return {step, predict: input => forward(input).at(-1)[0]};
  }

  function experiment(seed, correlation, epochs = 12) {
    const train = samples(seed, 480);
    const test = samples(seed + 10000, 240);
    const order = random(seed + 20000);
    const models = [correlation, 0.5].map(rate => ({
      net: network(seed + 30000),
      inputs: train.map(s => stamp(s, s.coin < rate ? s.label : 1 - s.label)),
      loss: []
    }));
    const indices = train.map((_, i) => i);
    for (let e = 0; e < epochs; e++) {
      for (let i = indices.length - 1; i > 0; i--) {
        const j = Math.floor(order() * (i + 1));
        [indices[i], indices[j]] = [indices[j], indices[i]];
      }
      for (const model of models) {
        let loss = 0;
        for (const i of indices) loss += model.net.step(model.inputs[i], train[i].label);
        model.loss.push(loss / train.length);
      }
    }
    const rows = test.map(s => {
      const pair = [stamp(s, s.label), stamp(s, 1 - s.label)];
      return {label: s.label, pair, scores: models.map(m => pair.map(m.net.predict))};
    });
    const stats = models.map((m, i) => {
      const correct = [0, 0];
      let flips = 0;
      for (const row of rows) {
        const predictions = row.scores[i].map(p => Number(p >= 0.5));
        predictions.forEach((y, k) => { if (y === row.label) correct[k]++; });
        if (predictions[0] !== predictions[1]) flips++;
      }
      return {correct, flips, loss: m.loss};
    });
    function inspect(index, side) {
      const row = rows[index];
      return models.map(({net}, group) =>
        occlude(row.pair[side], net.predict, row.scores[group][side]));
    }
    return {seed, correlation, epochs, rows, stats, inspect};
  }
  function occlude(pixels, predict, before = predict(pixels)) {
    const masked = pixels.slice();
    const after = pixels.map((value, i) => {
      masked[i] = 0.5;
      const score = predict(masked);
      masked[i] = value;
      return score;
    });
    const changes = after.map(score => Math.abs(score - before));
    const peak = Math.max(...changes);
    return {before, after, changes, peak, index: changes.indexOf(peak)};
  }

  function stableScores(rows, group = 0) {
    let count = 0;
    let total = 0;
    let largest = null;
    rows.forEach((row, index) => {
      const [before, after] = row.scores[group];
      if ((before >= 0.5) !== (after >= 0.5)) return;
      const change = Math.abs(after - before);
      count++;
      total += change;
      if (!largest || change > largest.change) largest = {index, change};
    });
    return {count, mean: count ? total / count : null, largest};
  }

  return {experiment, stableScores, occlude};
})();
if (typeof module !== 'undefined') module.exports = Lab;

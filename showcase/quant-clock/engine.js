'use strict';
const QuantClock = (() => {
  const kinds = { clean: '按时钟交易', leak: '错位对照', hold: '买入持有' };
  const windows = { all: '全样本', trend: '趋势段', reversal: '反转段', chop: '震荡段' };
  const DEFAULT = { seed: 42, bps: 25, window: 'all' };
  const maxBps = 150;
  const day = index => 'D' + String(index + 1).padStart(3, '0');

  function configuration({ seed, bps, window } = DEFAULT) {
    if (!Number.isInteger(seed) || seed < 1 || seed > 0xffffffff) throw Error('种子须为 1 至 4294967295 的整数。');
    if (!Number.isInteger(bps) || bps < 0 || bps > maxBps) throw Error(`单边费用须为 0 至 ${maxBps} 基点的整数。`);
    if (typeof window !== 'string' || !Object.hasOwn(windows, window)) throw Error('样本区间无效。');
    return { seed, bps, window };
  }

  function market(seed) {
    configuration({ ...DEFAULT, seed });
    let state = seed;
    let previous = 0;
    const bars = [100];
    for (let index = 1; index <= 152; index++) {
      state = (Math.imul(1664525, state) + 1013904223) >>> 0;
      const noise = (state / 2 ** 32 - .5) * .048;
      const drift = index <= 52 ? .0010 : index <= 102 ? -.0008 : 0;
      const memory = index <= 52 ? .64 : index <= 102 ? -.68 : .04;
      previous = Math.max(-.055, Math.min(.055, drift + memory * previous + noise));
      bars.push(Number((bars.at(-1) * (1 + previous)).toFixed(5)));
    }
    return bars;
  }

  function bounds(window, length) {
    if (window === 'trend') return { first: 2, last: 51 };
    if (window === 'reversal') return { first: 52, last: 101 };
    if (window === 'chop') return { first: 102, last: 151 };
    return { first: 2, last: length - 2 };
  }

  function checkBars(bars) {
    if (!Array.isArray(bars) || bars.length < 4 || Array.from(bars).some(price => !Number.isFinite(price) || price <= 0)) {
      throw Error('价格序列须包含至少四个正数。');
    }
  }

  function checkRange(bars, bps, first, last) {
    if (!Number.isInteger(bps) || bps < 0 || bps > maxBps || !Number.isInteger(first) || !Number.isInteger(last) ||
        first < 2 || last < first || last >= bars.length - 1) {
      throw Error('回测参数超出范围。');
    }
  }

  function settle(bars, kind, bps, first, decisions) {
    const rate = bps / 10000;
    let equity = 1;
    let peak = 1;
    let drawdown = 0;
    let held = 0;
    let fills = 0;
    let totalFee = 0;
    const rows = [];
    for (const [index, { source, signal, position }] of decisions.entries()) {
      const fill = first + index;
      const decision = fill - 1;
      const before = equity;
      const changed = position !== held;
      const trade = changed ? position ? 'buy' : 'sell' : null;
      let openingFee = 0;
      if (trade) {
        openingFee = position ? equity - equity / (1 + rate) : equity * rate;
        fills++;
      }
      const marketReturn = bars[fill + 1] / bars[fill] - 1;
      equity = (equity - openingFee) * (1 + position * marketReturn);
      const liquidation = index === decisions.length - 1 && position === 1;
      const closingFee = liquidation ? equity * rate : 0;
      if (liquidation) fills++;
      equity -= closingFee;
      totalFee += openingFee + closingFee;
      peak = Math.max(peak, equity);
      drawdown = Math.max(drawdown, 1 - equity / peak);
      rows.push({ fill, decision, exit: fill + 1, source, signal, position, trade, liquidation, openingFee, closingFee,
        marketReturn, before, equity, netReturn: equity / before - 1, lookAhead: source !== null && source > decision });
      held = position;
    }
    return { kind, equity, net: equity - 1, drawdown, fills, fees: totalFee, rows,
      violations: rows.filter(row => row.lookAhead).length };
  }

  function backtest(bars, { kind, bps, first = 2, last = bars.length - 2 }) {
    checkBars(bars);
    checkRange(bars, bps, first, last);
    if (typeof kind !== 'string' || !Object.hasOwn(kinds, kind)) throw Error('回测参数超出范围。');
    const decisions = Array.from({ length: last - first + 1 }, (_, index) => {
      const fill = first + index;
      const source = kind === 'hold' ? null : kind === 'clean' ? fill - 1 : fill + 1;
      const signal = source === null ? null : bars[source] / bars[source - 1] - 1;
      return { source, signal, position: source === null || signal > 0 ? 1 : 0 };
    });
    return settle(bars, kind, bps, first, decisions);
  }

  function replay(bars, { bps, first, decisions }) {
    checkBars(bars);
    if (!Array.isArray(decisions) || !decisions.length) throw Error('未提供仓位序列。');
    checkRange(bars, bps, first, first + decisions.length - 1);
    for (const [index, action] of decisions.entries()) {
      if (!action || ![0, 1].includes(action.position) ||
          (action.source === null ? action.signal !== null : !Number.isInteger(action.source) || action.source < 0 ||
            action.source > first + index - 1 || !Number.isFinite(action.signal))) {
        throw Error('仓位或信号时点无效。');
      }
    }
    return settle(bars, 'replay', bps, first, decisions);
  }

  function run(input = DEFAULT) {
    const config = configuration(input);
    const bars = market(config.seed);
    const range = bounds(config.window, bars.length);
    const results = Object.fromEntries(Object.keys(kinds).map(kind => [kind, backtest(bars, { kind, bps: config.bps, ...range })]));
    return { config, bars, range, results };
  }

  return { kinds, windows, DEFAULT, maxBps, day, configuration, market, bounds, backtest, replay, run };
})();
if (typeof module !== 'undefined' && module.exports) module.exports = QuantClock;

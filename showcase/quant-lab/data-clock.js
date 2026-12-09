'use strict';
const StudyDataClock = (() => {
  const Clock = typeof module !== 'undefined' && module.exports ? require('../quant-clock/engine.js') : QuantClock;
  const Study = typeof module !== 'undefined' && module.exports ? require('./study.js') : QuantStudy;
  const tapeFormat = 'quant-lab-open-tape';
  const reportFormat = 'quant-lab-data-clock';
  const maxBytes = 1024 * 1024;
  const sizeError = '价格文件或时钟报告不能超过 1 MB。';
  const defaultConfig = { candidate: 'M8', bps: 25 };
  const cash = { source: null, signal: null, position: 0 };

  function epoch(value) {
    if (typeof value !== 'string') return NaN;
    const parts = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(\.\d{3})?(Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/.exec(value);
    if (!parts) return NaN;
    const [, wall, millis = '.000', zone] = parts;
    const local = wall + millis + 'Z';
    const wallTime = Date.parse(local);
    if (!Number.isFinite(wallTime) || new Date(wallTime).toISOString() !== local) return NaN;
    if (zone === 'Z') return wallTime;
    const minutes = Number(zone.slice(1, 3)) * 60 + Number(zone.slice(4));
    const instant = wallTime - (zone[0] === '+' ? 1 : -1) * minutes * 60000;
    const utcYear = new Date(instant).getUTCFullYear();
    return utcYear >= 0 && utcYear <= 9999 ? instant : NaN;
  }

  function validate(tape) {
    if (tape?.format !== tapeFormat || tape.version !== 1) throw Error('价格文件的格式或版本无效。');
    if (typeof tape.label !== 'string' || !tape.label.trim() || tape.label.trim().length > 80 ||
        !Array.isArray(tape.bars) || tape.bars.length < 16 || tape.bars.length > 512) {
      throw Error('需要 1 至 80 字的来源说明及 16 至 512 条价格。');
    }
    let previous = -Infinity;
    const bars = Array.from(tape.bars, (row, index) => {
      const market = epoch(row?.marketAt);
      const available = epoch(row?.availableAt);
      if (!Number.isFinite(market) || market <= previous || !Number.isFinite(available) || available < market ||
          !Number.isFinite(row?.open) || row.open <= 0) {
        throw Error(`第 ${index + 1} 条价格有误。核对日期顺序、可见时间及开盘价。`);
      }
      previous = market;
      return { marketAt: new Date(market).toISOString(), availableAt: new Date(available).toISOString(), open: row.open };
    });
    return { format: tapeFormat, version: 1, label: tape.label.trim(), bars };
  }

  function sample(seed = 42, delay = 1) {
    if (!Number.isInteger(delay) || delay < 0 || delay > 4) throw Error('样例延迟须为 0 至 4 天。');
    const prices = Clock.market(seed);
    const bars = prices.map((open, index) => {
      const calendar = index + 1;
      const release = calendar + (calendar % 5 === 0 ? delay : 0);
      return { marketAt: new Date(Date.UTC(2020, 0, calendar, 9)).toISOString(),
        availableAt: new Date(Date.UTC(2020, 0, release, 9)).toISOString(), open };
    });
    return { format: tapeFormat, version: 1, label: `合成开盘价 · 种子 ${seed} · 每五条延迟 ${delay} 天`, bars };
  }

  function decode(text) {
    if (typeof text !== 'string' || new TextEncoder().encode(text).length > maxBytes) throw Error(sizeError);
    let value;
    try { value = JSON.parse(text.replace(/^\uFEFF/, '')); }
    catch { throw Error('请选择有效的价格 JSON 文件。'); }
    if (value?.format === reportFormat && value.version !== 1) throw Error('时钟报告的版本无效。');
    return validate(value?.format === reportFormat ? value.dataset : value);
  }

  function stats(account) {
    return { net: account.net, drawdown: account.drawdown, fills: account.fills, fees: account.fees };
  }

  function accountFor(prices, first, bps, decisions) {
    const account = Clock.replay(prices, { first, bps, decisions });
    if (!Number.isFinite(account.equity) || account.equity <= 0) throw Error('价格跨度无法稳定计算净值，请核对价格单位。');
    return account;
  }

  function availableAt(available, candidate, source) {
    return Math.max(available[source], available[source - candidate.lookback]);
  }

  function historicalWinner({ prices, available, market }, config, first, last) {
    const coverage = new Map();
    const ranking = Study.trainingRanking(prices, config, first, last, (observed, candidate, source) => {
      if (availableAt(available, candidate, source) > market[source]) return cash;
      coverage.set(candidate.id, (coverage.get(candidate.id) ?? 0) + 1);
      return Study.decide(observed, candidate, source);
    });
    const winner = ranking.find(row => coverage.has(row.id));
    return { pointInTimeWinner: winner?.id ?? null, pointInTimeSignals: coverage.get(winner?.id) ?? 0 };
  }

  function trainingAudit({ bars, prices, available, market }, config, { maxLookback, windows }) {
    return windows.map(window => {
      const cutoff = market[window.decision];
      // The earliest lookback input and the last settlement bound the complete training data.
      const needed = (start, last) => available.slice(start - 1 - maxLookback, last + 2);
      const latePrices = needed(window.trainFirst, window.trainLast).filter(time => time > cutoff).length;
      let first = window.trainFirst;
      let last = window.trainLast;
      while (first > maxLookback && needed(first, last).some(time => time > cutoff)) {
        first--;
        last--;
      }
      const known = first > maxLookback;
      const originalWinner = Study.trainingRanking(prices, config, window.trainFirst, window.trainLast)[0].id;
      const eligibleWinner = known ? latePrices ? Study.trainingRanking(prices, config, first, last)[0].id : originalWinner : null;
      return { fold: window.number, decisionAt: bars[window.decision].marketAt,
        plannedSettlementAt: bars[window.trainSettlement].marketAt, latePrices, originalWinner,
        eligibleSettlementAt: known ? bars[last + 1].marketAt : null, eligibleWinner,
        shift: known ? window.trainFirst - first : null,
        ...(known ? historicalWinner({ prices, available, market }, config, first, last) :
          { pointInTimeWinner: null, pointInTimeSignals: 0 }) };
    });
  }

  function rollingAudit(tape, { first, windows }, training, bps) {
    if (!windows.length) return null;
    const { bars, prices, available, market } = tape;
    const lookup = new Map(Study.candidates.map(candidate => [candidate.id, candidate]));
    const paths = { marketClock: [], signalsOnly: [], checked: [], pointInTime: [] };
    const evidence = [];
    const visibility = (candidate, source, inactive) => {
      if (!candidate) return { status: inactive, requiredAt: null, decision: cash };
      const ready = availableAt(available, candidate, source);
      const timely = ready <= market[source];
      return { status: timely ? 'available' : 'late', requiredAt: new Date(ready).toISOString(),
        decision: timely ? Study.decide(prices, candidate, source) : cash };
    };
    for (const [index, window] of windows.entries()) {
      const fold = training[index];
      const original = lookup.get(fold.originalWinner);
      const eligible = lookup.get(fold.eligibleWinner);
      const pointInTime = lookup.get(fold.pointInTimeWinner);
      for (let fill = window.testFirst; fill <= window.testLast; fill++) {
        const source = fill - 1;
        const baseline = Study.decide(prices, original, source);
        const signals = visibility(original, source);
        const checked = visibility(eligible, source, 'no-window');
        const historical = visibility(pointInTime, source, eligible ? 'no-training-signals' : 'no-window');
        paths.marketClock.push(baseline);
        paths.signalsOnly.push(signals.decision);
        paths.checked.push(checked.decision);
        paths.pointInTime.push(historical.decision);
        evidence.push({ fold: fold.fold, fill, decisionAt: bars[source].marketAt, openingAt: bars[fill].marketAt,
          originalCandidate: original.id, checkedCandidate: eligible?.id ?? null, pointInTimeCandidate: pointInTime?.id ?? null,
          originalRequiredAt: signals.requiredAt, checkedRequiredAt: checked.requiredAt, pointInTimeRequiredAt: historical.requiredAt,
          signalStatus: signals.status, status: checked.status, pointInTimeStatus: historical.status,
          positions: { marketClock: baseline.position, signalsOnly: signals.decision.position,
            checked: checked.decision.position, pointInTime: historical.decision.position } });
      }
    }
    const accounts = Object.fromEntries(Object.entries(paths).map(([id, decisions]) => [id, accountFor(prices, first, bps, decisions)]));
    for (const [index, row] of evidence.entries()) {
      row.equity = Object.fromEntries(Object.entries(accounts).map(([id, ledger]) => [id, ledger.rows[index].equity]));
    }
    return { periods: evidence.length, skippedFolds: training.filter(fold => fold.eligibleWinner === null).length,
      signalsOnlyLate: evidence.filter(row => row.signalStatus === 'late').length,
      checkedLate: evidence.filter(row => row.status === 'late').length,
      checkedNoWindow: evidence.filter(row => row.status === 'no-window').length,
      pointInTimeLate: evidence.filter(row => row.pointInTimeStatus === 'late').length,
      pointInTimeNoFit: evidence.filter(row => ['no-window', 'no-training-signals'].includes(row.pointInTimeStatus)).length,
      compare: Object.fromEntries(Object.entries(accounts).map(([id, ledger]) => [id, stats(ledger)])), evidence };
  }

  function run(input, { candidate: id, bps } = defaultConfig) {
    const dataset = validate(input);
    const candidate = Study.candidates.find(item => item.id === id);
    if (!candidate || !Number.isInteger(bps) || bps < 0 || bps > Clock.maxBps) throw Error('候选或费用超出范围。');
    const { bars } = dataset;
    const prices = bars.map(row => row.open);
    const available = bars.map(row => epoch(row.availableAt));
    const market = bars.map(row => epoch(row.marketAt));
    const first = candidate.lookback + 1;
    const horizon = bars.length - first - 1;
    const reported = [], strict = [], lastSeen = [], evidence = [];
    const readyAt = source => availableAt(available, candidate, source);
    const signalAt = source => Study.decide(prices, candidate, source);

    for (let offset = 0; offset < horizon; offset++) {
      const fill = first + offset;
      const expected = fill - 1;
      const decision = market[expected];
      const delayed = readyAt(expected) > decision;
      let source = expected;
      while (source >= candidate.lookback && readyAt(source) > decision) source--;
      const baseline = signalAt(expected);
      const asOf = source >= candidate.lookback ? signalAt(source) : cash;
      reported.push(baseline);
      strict.push(delayed ? cash : baseline);
      lastSeen.push(asOf);
      evidence.push({
        fill, decisionAt: bars[expected].marketAt,
        openingAt: bars[fill].marketAt, requiredAt: new Date(readyAt(expected)).toISOString(), delayed,
        source: asOf.source, sourceReadyAt: asOf.source === null ? null : new Date(readyAt(asOf.source)).toISOString(),
        observedLag: asOf.source === null ? null : expected - asOf.source,
        marketPosition: baseline.position, strictPosition: delayed ? 0 : baseline.position, asOfPosition: asOf.position
      });
    }
    const compare = {};
    for (const [key, decisions] of Object.entries({ marketClock: reported, strict, lastSeen })) {
      compare[key] = stats(accountFor(prices, first, bps, decisions));
    }
    const tape = { bars, prices, available, market };
    const config = { ...Study.defaultConfig, bps };
    const schedule = Study.trainingWindows(config, bars.length);
    const training = trainingAudit(tape, config, schedule);
    return { config: { candidate: id, bps }, periods: horizon, delayed: evidence.filter(row => row.delayed).length,
      usedOlder: evidence.filter(row => row.observedLag > 0).length, noVisiblePair: evidence.filter(row => row.source === null).length,
      compare, evidence, training, rolling: rollingAudit(tape, schedule, training, bps) };
  }

  function report(dataset, config) {
    const normalized = validate(dataset);
    return { format: reportFormat, version: 1, dataset: normalized, result: run(normalized, config) };
  }

  return { sample, validate, decode, run, report, defaultConfig, maxBytes, sizeError };
})();
if (typeof module !== 'undefined' && module.exports) module.exports = StudyDataClock;

'use strict';
const StudyDataClock = (() => {
  const Clock = typeof module !== 'undefined' && module.exports ? require('../quant-clock/engine.js') : QuantClock;
  const Study = typeof module !== 'undefined' && module.exports ? require('./study.js') : QuantStudy;
  const tapeFormat = 'quant-lab-open-tape';
  const reportFormat = 'quant-lab-data-clock';
  const maxBytes = 2 * 1024 * 1024;
  const sizeError = '价格文件或时钟报告不能超过 2 MB。';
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
    if (tape?.format !== tapeFormat || ![1, 2].includes(tape.version)) throw Error('价格文件的格式或版本无效。');
    if (typeof tape.label !== 'string' || !tape.label.trim() || tape.label.trim().length > 80 ||
        !Array.isArray(tape.bars) || tape.bars.length < 16 || tape.bars.length > 512) {
      throw Error('需要 1 至 80 字的来源说明及 16 至 512 条价格。');
    }
    let previous = -Infinity;
    const bars = Array.from(tape.bars, (row, index) => {
      const market = epoch(row?.marketAt);
      const settled = epoch(tape.version === 1 ? row?.availableAt : row?.settledAt);
      if (!Number.isFinite(market) || market <= previous || !Number.isFinite(settled) || settled < market ||
          !Number.isFinite(row?.open) || row.open <= 0) {
        throw Error(`第 ${index + 1} 条价格有误。核对日期顺序、可见时间及开盘价。`);
      }
      previous = market;
      const marketAt = new Date(market).toISOString();
      if (tape.version === 1) return { marketAt, availableAt: new Date(settled).toISOString(), open: row.open };
      if (!Array.isArray(row.versions) || row.versions.length < 1 || row.versions.length > 8) {
        throw Error(`第 ${index + 1} 条价格须含 1 至 8 个报价版本。`);
      }
      let last = -Infinity;
      const versions = Array.from(row.versions, quote => {
        const at = epoch(quote?.availableAt);
        if (!Number.isFinite(at) || at < market || at <= last || !Number.isFinite(quote?.value) || quote.value <= 0) {
          throw Error(`第 ${index + 1} 条价格的报价版本有误。按发布时间排序，并核对报价数值。`);
        }
        last = at;
        return { availableAt: new Date(at).toISOString(), value: quote.value };
      });
      return { marketAt, settledAt: new Date(settled).toISOString(), open: row.open, versions };
    });
    return { format: tapeFormat, version: tape.version, label: tape.label.trim(), bars };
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

  function revisionSample(seed = 42, delay = 1) {
    const source = sample(seed, delay);
    const bars = source.bars.map(({ marketAt, availableAt, open }, index) => {
      const revised = index % 7 === 0;
      const settledAt = revised ? new Date(epoch(availableAt) + 3 * 86400000).toISOString() : availableAt;
      const first = revised ? Number((open * (index % 2 ? 1.04 : .96)).toFixed(5)) : open;
      const versions = [{ availableAt, value: first }];
      if (revised) versions.push({ availableAt: settledAt, value: open });
      return { marketAt, settledAt, open, versions };
    });
    return { format: tapeFormat, version: 2, label: `修订样例 · 种子 ${seed} · 每五条延迟 ${delay} 天`, bars };
  }

  function read(text) {
    if (typeof text !== 'string' || new TextEncoder().encode(text).length > maxBytes) throw Error(sizeError);
    let value;
    try { value = JSON.parse(text.replace(/^\uFEFF/, '')); }
    catch { throw Error('请选择有效的价格 JSON 文件。'); }
    if (value?.format !== reportFormat) return { dataset: validate(value), config: null };
    if (value.version !== 1) throw Error('时钟报告的版本无效。');
    const config = value.result?.config;
    return { dataset: validate(value.dataset), config: config ? { candidate: config.candidate, bps: config.bps } : null };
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

  function timeTape(dataset) {
    const bars = dataset.bars;
    const quotes = bars.map(row => (row.versions ?? [{ value: row.open, availableAt: row.availableAt }])
      .map((item, index) => ({ at: epoch(item.availableAt), value: item.value, index: index + 1 })));
    return { bars, prices: bars.map(row => row.open), market: bars.map(row => epoch(row.marketAt)),
      available: quotes.map(history => history[0].at), settled: bars.map(row => epoch(row.settledAt ?? row.availableAt)),
      quotes, revised: dataset.version === 2 };
  }

  function quotePair(tape, candidate, source, cutoff) {
    const previous = tape.quotes[source - candidate.lookback].findLast(quote => quote.at <= cutoff);
    const latest = tape.quotes[source].findLast(quote => quote.at <= cutoff);
    return previous && latest ? { cutoff: Math.max(previous.at, latest.at), versions: [previous.index, latest.index],
      decision: Study.decidePair(candidate, source, previous.value, latest.value) } : null;
  }

  function historicalWinner(tape, config, first, last) {
    const { prices, market } = tape;
    const coverage = new Map();
    const ranking = Study.trainingRanking(prices, config, first, last, (_, candidate, source) => {
      const pair = quotePair(tape, candidate, source, market[source]);
      if (!pair) return cash;
      coverage.set(candidate.id, (coverage.get(candidate.id) ?? 0) + 1);
      return pair.decision;
    });
    const winner = ranking.find(row => coverage.has(row.id));
    return { pointInTimeWinner: winner?.id ?? null, pointInTimeSignals: coverage.get(winner?.id) ?? 0 };
  }

  function trainingAudit(tape, config, { maxLookback, windows }) {
    const { bars, prices, available, market, settled, revised } = tape;
    const rankAt = (start, last, asOf) => Study.trainingRanking(prices, config, start, last,
      (_, candidate, source) => quotePair(tape, candidate, source, asOf)?.decision ?? cash)[0].id;
    return windows.map(window => {
      const cutoff = market[window.decision];
      const needed = (start, last) => {
        const earliest = start - 1 - maxLookback;
        return available.slice(earliest, last + 2).map((at, offset) => {
          const index = earliest + offset;
          return Math.max(index < last ? at : -Infinity, index >= start ? settled[index] : -Infinity);
        });
      };
      const latePrices = needed(window.trainFirst, window.trainLast).filter(time => time > cutoff).length;
      let first = window.trainFirst;
      let last = window.trainLast;
      while (first > maxLookback && needed(first, last).some(time => time > cutoff)) {
        first--;
        last--;
      }
      const known = first > maxLookback;
      const originalWinner = rankAt(window.trainFirst, window.trainLast, Infinity);
      let eligibleWinner = null;
      if (known) eligibleWinner = latePrices || revised ? rankAt(first, last, cutoff) : originalWinner;
      return { fold: window.number, decisionAt: bars[window.decision].marketAt,
        plannedSettlementAt: bars[window.trainSettlement].marketAt, latePrices, originalWinner,
        eligibleSettlementAt: known ? bars[last + 1].marketAt : null, eligibleWinner,
        shift: known ? window.trainFirst - first : null,
        ...(known ? historicalWinner(tape, config, first, last) :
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
      const picked = quotePair(tape, candidate, source, market[source]);
      return { status: picked ? 'available' : 'late', requiredAt: new Date(ready).toISOString(),
        decision: picked?.decision ?? cash, versions: picked?.versions ?? null };
    };
    for (const [index, window] of windows.entries()) {
      const fold = training[index];
      const original = lookup.get(fold.originalWinner);
      const eligible = lookup.get(fold.eligibleWinner);
      const pointInTime = lookup.get(fold.pointInTimeWinner);
      for (let fill = window.testFirst; fill <= window.testLast; fill++) {
        const source = fill - 1;
        const baseline = quotePair(tape, original, source, Infinity).decision;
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
            checked: checked.decision.position, pointInTime: historical.decision.position },
          ...(tape.revised && { pointInTimeVersions: historical.versions ?? null }) });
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
    const tape = timeTape(dataset);
    const { bars, prices, available, market } = tape;
    const first = candidate.lookback + 1;
    const horizon = bars.length - first - 1;
    const reported = [], strict = [], lastSeen = [], evidence = [];
    const readyAt = source => availableAt(available, candidate, source);

    for (let offset = 0; offset < horizon; offset++) {
      const fill = first + offset;
      const expected = fill - 1;
      const decision = market[expected];
      const delayed = readyAt(expected) > decision;
      let source = expected;
      while (source >= candidate.lookback && readyAt(source) > decision) source--;
      const baseline = quotePair(tape, candidate, expected, Infinity);
      const strictPair = delayed ? null : quotePair(tape, candidate, expected, decision);
      const asOfPair = source >= candidate.lookback ? quotePair(tape, candidate, source, decision) : null;
      const asOf = asOfPair?.decision ?? cash;
      reported.push(baseline.decision);
      strict.push(strictPair?.decision ?? cash);
      lastSeen.push(asOf);
      evidence.push({
        fill, decisionAt: bars[expected].marketAt,
        openingAt: bars[fill].marketAt, requiredAt: new Date(readyAt(expected)).toISOString(), delayed,
        source: asOf.source, sourceReadyAt: asOfPair ? new Date(asOfPair.cutoff).toISOString() : null,
        observedLag: asOf.source === null ? null : expected - asOf.source,
        marketPosition: baseline.decision.position, strictPosition: strictPair?.decision.position ?? 0, asOfPosition: asOf.position,
        ...(tape.revised && { versions: { final: baseline.versions, strict: strictPair?.versions ?? null, asOf: asOfPair?.versions ?? null } })
      });
    }
    const compare = {};
    for (const [key, decisions] of Object.entries({ marketClock: reported, strict, lastSeen })) {
      compare[key] = stats(accountFor(prices, first, bps, decisions));
    }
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

  return { sample, revisionSample, validate, read, decode: text => read(text).dataset, run, report, defaultConfig, maxBytes, sizeError };
})();
if (typeof module !== 'undefined' && module.exports) module.exports = StudyDataClock;

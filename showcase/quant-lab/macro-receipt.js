'use strict';
const MacroReceipt = (() => {
  const isNode = typeof module !== 'undefined' && module.exports;
  const Payroll = isNode ? require('./macro-clock.js') : PayrollClock;
  const Events = isNode ? require('./macro-events.js') : OfficialMacroEvents;
  const Arrival = isNode ? require('./macro-arrival.js') : MacroArrival;
  const Receipt = isNode ? require('./receipt.js') : StudyReceipt;
  const format = 'quant-lab-macro-receipt';
  const maxBytes = 2 * 1024 * 1024;

  function dateValid(value, onlyDate = false) {
    if (typeof value !== 'string') return false;
    const date = new Date(onlyDate ? value + 'T00:00:00.000Z' : value);
    return Number.isFinite(date.valueOf()) && value === (onlyDate ? date.toISOString().slice(0, 10) : date.toISOString());
  }

  function officialSource(value) {
    try {
      const url = new URL(value);
      return url.protocol === 'https:' && ['www.bls.gov', 'www.federalreserve.gov'].includes(url.host) &&
        !url.username && !url.password;
    } catch { return false; }
  }

  function validateEventSnapshot(snapshot, cutoff) {
    if (!snapshot || !Array.isArray(snapshot.events) || snapshot.events.length > 160) throw Error('宏观公告快照有误。');
    const { coverage } = snapshot;
    if (coverage === null && snapshot.events.length === 0) return;
    if (!coverage || typeof coverage.id !== 'string' || typeof coverage.label !== 'string' ||
        !dateValid(coverage.from, true) || !dateValid(coverage.until, true) ||
        !(coverage.from <= cutoff && cutoff < coverage.until)) throw Error('公告快照未覆盖回放时点。');
    let previous = '';
    const ids = new Set();
    for (const event of snapshot.events) {
      if (!event || typeof event.id !== 'string' || ids.has(event.id) || typeof event.label !== 'string' ||
          !dateValid(event.at) || event.at < coverage.from || event.at >= coverage.until || event.at < previous ||
          !['cpi', 'fomc'].includes(event.kind) || !officialSource(event.source)) throw Error('公告来源、时间或编号有误。');
      for (const field of ['missingSource', 'effectiveSource', 'sourceArchive']) {
        if (Object.hasOwn(event, field) && !officialSource(event[field])) throw Error('公告附带的来源地址有误。');
      }
      if (['sourceLabel', 'releaseId'].some(field => Object.hasOwn(event, field) && typeof event[field] !== 'string') ||
          (Object.hasOwn(event, 'effectiveDate') && !dateValid(event.effectiveDate, true))) {
        throw Error('公告编号、来源标签或实施日期有误。');
      }
      if (Object.hasOwn(event, 'core') && (event.kind !== 'cpi' || event.scheduled || !event.core ||
          !Number.isFinite(event.core.monthlyPct) ||
          (event.core.annualPct !== null && !Number.isFinite(event.core.annualPct)))) {
        throw Error('核心 CPI 的读数有误。');
      }
      if (event.scheduled !== true) {
        const valid = event.kind === 'cpi'
          ? typeof event.period === 'string' && /^\d{4}-(?:0[1-9]|1[0-2])$/.test(event.period) &&
            Number.isFinite(event.monthlyPct) && (event.annualPct === null || Number.isFinite(event.annualPct))
          : Array.isArray(event.targetPct) && event.targetPct.length === 2 &&
            event.targetPct.every(rate => Number.isFinite(rate)) && event.targetPct[0] <= event.targetPct[1] &&
            Number.isInteger(event.changeBps);
        if (!valid) throw Error('正式公告的读数有误。');
      }
      ids.add(event.id);
      previous = event.at;
    }
  }

  function calculation(payrollReplay, sources, version) {
    const replay = Events.withEvents(payrollReplay, sources.official);
    if (version === 2) {
      const { cutoff, threshold } = replay;
      replay.collection = Arrival.compare(sources.payroll, sources.collectionLog, { cutoff, threshold }, sources.official);
    }
    return replay;
  }

  async function seal(dataset, config, log) {
    const payroll = structuredClone(dataset);
    const replay = Payroll.report(payroll, config);
    const official = structuredClone(Events.snapshotFor(replay.cutoff));
    validateEventSnapshot(official, replay.cutoff);
    const sources = { payroll, official };
    const version = log === undefined ? 1 : 2;
    if (version === 2) sources.collectionLog = structuredClone(log);
    const body = { format, version, sources, result: calculation(replay, sources, version) };
    return { ...body, sha256: await Receipt.digest(body) };
  }

  async function verify(receipt) {
    if (receipt?.format !== format || ![1, 2].includes(receipt.version) || !receipt.sources || !receipt.result ||
        typeof receipt.sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(receipt.sha256)) throw Error('宏观回执格式有误。');
    const { sha256, ...body } = receipt;
    if (await Receipt.digest(body) !== sha256) throw Error('回执内容与 SHA-256 不一致。');
    const { cutoff, threshold } = body.result;
    if (!dateValid(cutoff) || !Number.isInteger(threshold)) throw Error('回执缺少有效的回放参数。');
    const { payroll, official } = body.sources;
    validateEventSnapshot(official, cutoff);
    const replay = calculation(Payroll.report(payroll, { cutoff, threshold }), body.sources, body.version);
    if (await Receipt.digest(replay) !== await Receipt.digest(body.result)) throw Error('回执结果与原始快照重算不一致。');
    return { verified: true, sha256, cutoff, threshold, months: replay.rows.length,
      releases: official.events.length, changed: replay.changed,
      ...(replay.collection ? { collection: replay.collection.summary } : {}) };
  }

  return { seal, verify, maxBytes };
})();
if (typeof module !== 'undefined' && module.exports) module.exports = MacroReceipt;

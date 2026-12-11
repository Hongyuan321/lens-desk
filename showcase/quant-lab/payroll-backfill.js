'use strict';
const PayrollBackfill = (() => {
  const Clock = typeof module !== 'undefined' && module.exports ? require('./macro-clock.js') : PayrollClock;
  const thresholdLimit = 50000000;
  const rules = [
    { id: 'gain-50k', label: '新增至少 50,000 个岗位', passes: value => value >= 50000 },
    { id: 'growth', label: '岗位净增长（大于零）', passes: value => value > 0 }
  ];

  function monthNumber(month) {
    const match = typeof month === 'string' && /^(\d{4})-(0[1-9]|1[0-2])$/.exec(month);
    return match ? Number(match[1]) * 12 + Number(match[2]) - 1 : NaN;
  }

  function compile(snapshot) {
    if (snapshot?.format !== 'quant-lab-ces-vintages' || snapshot.version !== 1 ||
        !Array.isArray(snapshot.months) || snapshot.months.length !== 12) {
      throw Error('非农回填样本需要连续 12 个月的完整记录。');
    }
    let lastMonth = null;
    return Array.from(snapshot.months, entry => {
      const month = monthNumber(entry?.month);
      if (!Number.isInteger(month) || (lastMonth !== null && month !== lastMonth + 1) ||
          !Array.isArray(entry.releases) || entry.releases.length !== 3 ||
          !Array.isArray(entry.estimates) || entry.estimates.length !== 3) {
        throw Error('统计月份必须按月连续，每月须对应三次正式发布。');
      }
      lastMonth = month;
      let previous = '';
      const versions = Array.from(entry.releases, (date, index) => {
        const publishedAt = Clock.releaseTime(date);
        const value = entry.estimates[index];
        if (monthNumber(date.slice(0, 7)) <= month || publishedAt <= previous || !Number.isSafeInteger(value)) {
          throw Error(`${entry.month} 的发布时间或估计值有误。`);
        }
        previous = publishedAt;
        return { stage: index + 1, publishedAt, value, source: Clock.archiveUrl(date) };
      });
      return { month: entry.month, versions };
    });
  }

  function asOf(versions, cutoff) {
    return versions.findLast(quote => quote.publishedAt <= cutoff) ?? null;
  }

  function run(snapshot) {
    const rows = compile(snapshot).map(({ month, versions }) => {
      const cutoff = versions[0].publishedAt;
      const first = asOf(versions, cutoff);
      const third = versions[2];
      const decisions = rules.map(rule => {
        const original = rule.passes(first.value);
        const revised = rule.passes(third.value);
        return { rule: rule.id, original, revised, changed: original !== revised,
          afterFirstRevision: rule.passes(versions[1].value) };
      });
      return { month, cutoff, versions, revision: third.value - first.value, decisions };
    });
    const results = rules.map(({ id, label }, index) => {
      const flipped = rows.filter(row => row.decisions[index].changed);
      const firstRevision = rows.filter(row => row.decisions[index].afterFirstRevision !== row.decisions[index].original);
      return { id, label, changed: flipped.length, total: rows.length, months: flipped.map(row => row.month),
        alreadyChangedAtSecondRelease: firstRevision.map(row => row.month) };
    });
    return { format: 'quant-lab-payroll-backfill', version: 1, sampleFrom: rows[0].month, sampleThrough: rows.at(-1).month,
      lastPublicationAt: rows.at(-1).versions[2].publishedAt, revisionTable: snapshot.revisionTable,
      results, anyRuleChanged: rows.filter(row => row.decisions.some(item => item.changed)).map(row => row.month),
      valueChanged: rows.filter(row => row.revision !== 0).length, rows };
  }

  function compare(earlier, later) {
    const first = run(earlier);
    const second = run(later);
    if (first.sampleThrough >= second.sampleFrom || first.sampleFrom.slice(5) !== second.sampleFrom.slice(5)) {
      throw Error('对照需要从相同日历月开始、按时间升序排列的两段不重叠样本。');
    }
    const before = [...first.results.map(item => item.changed), first.anyRuleChanged.length, first.valueChanged];
    const after = [...second.results.map(item => item.changed), second.anyRuleChanged.length, second.valueChanged];
    const metrics = [...rules.map(({ id, label }) => ({ id, label })),
      { id: 'any-rule', label: '至少一种判断改写（按月去重）' },
      { id: 'value', label: '第三版与首报数值不同' }
    ].map((metric, index) => ({ ...metric, earlierChanged: before[index], laterChanged: after[index],
      differencePercentagePoints: (after[index] / second.rows.length - before[index] / first.rows.length) * 100 }));
    return { format: 'quant-lab-payroll-window-comparison', version: 1, earlier: first, later: second, metrics };
  }

  function thresholdTrace(comparison, threshold) {
    if (!Number.isInteger(threshold) || Math.abs(threshold) > thresholdLimit) throw Error('岗位门槛须为范围内的整数。');
    function windowTrace(report) {
      const affected = report.rows.flatMap(row => {
        const versions = row.versions.map(quote => ({ ...quote, passed: quote.value >= threshold }));
        const [first, second, third] = versions;
        if (first.passed === second.passed && first.passed === third.passed) return [];
        return [{ month: row.month, restored: first.passed === third.passed, versions }];
      });
      const restored = affected.filter(row => row.restored).length;
      return { sampleFrom: report.sampleFrom, sampleThrough: report.sampleThrough, total: report.rows.length,
        lasting: affected.length - restored, restored, affected };
    }
    return { format: 'quant-lab-payroll-threshold-trace', version: 1, threshold,
      earlier: windowTrace(comparison.earlier), later: windowTrace(comparison.later) };
  }

  function thresholdSweep(comparison) {
    const values = [comparison.earlier, comparison.later]
      .flatMap(window => window.rows.flatMap(row => row.versions.map(quote => quote.value)));
    const bounded = value => Math.max(-thresholdLimit, Math.min(thresholdLimit, value));
    const from = bounded(Math.min(...values));
    const through = bounded(Math.max(...values) + 1);
    // A quote still passes at equality. It fails at the next integer.
    const edges = [...new Set([from, ...values.map(value => value + 1).filter(value => from < value && value <= through)])]
      .sort((a, b) => a - b);
    const counts = window => ({ lasting: window.lasting, restored: window.restored });
    return { format: 'quant-lab-payroll-threshold-sweep', version: 1, from, through,
      intervals: edges.map((edge, index) => {
        const trace = thresholdTrace(comparison, edge);
        return { from: edge, through: (edges[index + 1] ?? through + 1) - 1,
          earlier: counts(trace.earlier), later: counts(trace.later) };
      }) };
  }

  function history(snapshots) {
    const windows = snapshots.map(run);
    if (windows.length < 2 || windows.some((window, index) => index &&
        monthNumber(window.sampleFrom) !== monthNumber(windows[index - 1].sampleThrough) + 1)) {
      throw Error('历史对照需要至少两段按月连续的窗口。');
    }
    return { format: 'quant-lab-payroll-window-history', version: 1,
      sampleFrom: windows[0].sampleFrom, sampleThrough: windows.at(-1).sampleThrough,
      total: windows.reduce((sum, window) => sum + window.rows.length, 0),
      anyRuleChanged: windows.flatMap(window => window.anyRuleChanged),
      valueChanged: windows.reduce((sum, window) => sum + window.valueChanged, 0), windows };
  }

  function waitingStudy(historyReport) {
    const day = 24 * 60 * 60 * 1000;
    const delays = [0, 28, 35, 63, 70];
    const historyRows = historyReport.windows.flatMap(window => window.rows);
    const different = (a, b) => rules.filter(rule => rule.passes(a.value) !== rule.passes(b.value)).map(rule => rule.id);
    const scenarios = delays.map(days => {
      const rows = historyRows.map(row => {
        const cutoff = new Date(Date.parse(row.cutoff) + days * day).toISOString();
        const visible = asOf(row.versions, cutoff);
        const reference = row.versions[2];
        const sameDate = asOf(row.versions, cutoff.slice(0, 10) + 'T23:59:59.999Z');
        const dateOnlyLeak = sameDate.publishedAt > cutoff ? {
          quote: sameDate,
          aheadMs: Date.parse(sameDate.publishedAt) - Date.parse(cutoff),
          differentRules: different(visible, sameDate)
        } : null;
        return { month: row.month, cutoff, visible, reference, differentRules: different(visible, reference), dateOnlyLeak };
      });
      return { days, byVersion: [1, 2, 3].map(stage => rows.filter(row => row.visible.stage === stage).length),
        changed: rows.filter(row => row.differentRules.length).length,
        dateOnlyLeaks: rows.filter(row => row.dateOnlyLeak).length,
        dateOnlyDecisionChanges: rows.filter(row => row.dateOnlyLeak?.differentRules.length).length,
        valueChanged: rows.filter(row => row.visible.value !== row.reference.value).length, rows };
    });
    return { format: 'quant-lab-payroll-waiting-study', version: 1, sampleFrom: historyReport.sampleFrom,
      sampleThrough: historyReport.sampleThrough, total: historyRows.length,
      rules: rules.map(({ id, label }) => ({ id, label })), scenarios };
  }

  const releaseDecisionDelayMs = 60000;
  const releaseLongCollectionDelayMs = 120000;

  function releaseDelayRows(months, collectionDelayMs) {
    return months.flatMap(({ month, versions }) => versions.map(published => {
      const cutoffMs = Date.parse(published.publishedAt) + releaseDecisionDelayMs;
      const cutoff = new Date(cutoffMs).toISOString();
      const collected = versions.findLast(quote => Date.parse(quote.publishedAt) + collectionDelayMs <= cutoffMs) ?? null;
      const differentRules = collected ? rules.filter(rule => rule.passes(published.value) !== rule.passes(collected.value))
        .map(rule => rule.id) : [];
      return { month, cutoff, published, collected, differentRules };
    }));
  }

  function releaseDelayStudy(historyReport) {
    const months = historyReport.windows.flatMap(window => window.rows);
    const delays = [0, releaseDecisionDelayMs, releaseLongCollectionDelayMs];
    const scenarios = delays.map(collectionDelayMs => {
      const rows = releaseDelayRows(months, collectionDelayMs);
      const flipped = rows.filter(row => row.differentRules.length);
      const byStage = [1, 2, 3].map(stage => {
        const group = rows.filter(row => row.published.stage === stage);
        const comparable = group.filter(row => row.collected);
        return { stage, total: group.length, comparable: comparable.length, unavailable: group.length - comparable.length,
          stale: comparable.filter(row => row.published.stage !== row.collected.stage).length,
          flipped: comparable.filter(row => row.differentRules.length).length };
      });
      return { collectionDelayMs, byStage, total: rows.length,
        comparable: byStage.reduce((sum, group) => sum + group.comparable, 0),
        unavailable: byStage.reduce((sum, group) => sum + group.unavailable, 0),
        flipped: flipped.length, flippedMonths: [...new Set(flipped.map(row => row.month))], cases: flipped };
    });
    return { format: 'quant-lab-payroll-release-delay', version: 1, sampleFrom: historyReport.sampleFrom,
      sampleThrough: historyReport.sampleThrough, months: months.length, decisionDelayMs: releaseDecisionDelayMs,
      rules: rules.map(({ id, label }) => ({ id, label })),
      scenarios };
  }

  function crossesThreshold({ published, collected }, threshold) {
    return (published.value >= threshold) !== (collected.value >= threshold);
  }

  function releaseLagThreshold(report, threshold) {
    if (!Number.isInteger(threshold) || Math.abs(threshold) > thresholdLimit) throw Error('岗位门槛须为范围内的整数。');
    const interval = report.intervals.find(band => band.from <= threshold && threshold <= band.through);
    const cases = report.comparableRows.filter(row => crossesThreshold(row, threshold));
    return { ...interval, cases };
  }

  function releaseLagSweep(historyReport) {
    const months = historyReport.windows.flatMap(window => window.rows);
    const decisions = releaseDelayRows(months, releaseLongCollectionDelayMs);
    const comparableRows = decisions.filter(row => row.collected).map(({ differentRules, ...row }) => row);
    // A reported number still passes at equality, so the next integer is the boundary.
    const candidates = comparableRows.filter(row => row.published.value !== row.collected.value)
      .flatMap(row => [row.published.value + 1, row.collected.value + 1]);
    const starts = [-thresholdLimit, ...new Set(candidates.filter(value => value > -thresholdLimit && value <= thresholdLimit))]
      .sort((a, b) => a - b);
    const intervals = starts.map((from, index) => {
      const cases = comparableRows.filter(row => crossesThreshold(row, from));
      return { from, through: (starts[index + 1] ?? thresholdLimit + 1) - 1,
        changed: cases.length, changedMonths: new Set(cases.map(row => row.month)).size };
    });
    return { format: 'quant-lab-payroll-release-lag-sweep', version: 1, sampleFrom: historyReport.sampleFrom,
      sampleThrough: historyReport.sampleThrough, decisionDelayMs: releaseDecisionDelayMs,
      collectionDelayMs: releaseLongCollectionDelayMs, total: decisions.length, comparable: comparableRows.length,
      unavailable: decisions.length - comparableRows.length, intervals, comparableRows };
  }

  return { compile, asOf, run, compare, thresholdTrace, thresholdSweep, history, waitingStudy, releaseDelayStudy,
    releaseLagSweep, releaseLagThreshold };
})();
if (typeof module !== 'undefined' && module.exports) module.exports = PayrollBackfill;

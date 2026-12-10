'use strict';
const PayrollBackfill = (() => {
  const Clock = typeof module !== 'undefined' && module.exports ? require('./macro-clock.js') : PayrollClock;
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

  return { compile, asOf, run };
})();
if (typeof module !== 'undefined' && module.exports) module.exports = PayrollBackfill;

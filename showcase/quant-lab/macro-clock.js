'use strict';
const PayrollClock = (() => {
  const format = 'quant-lab-bls-payrolls';
  const archiveIndex = 'https://www.bls.gov/bls/news-release/empsit.htm';
  const eastern = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', timeZoneName: 'longOffset' });
  const YYYYMM = /^(\d{4})-(0[1-9]|1[0-2])$/;
  const number = value => Number.isInteger(value) && Math.abs(value) <= 50000000;

  function monthIndex(str) {
    const parts = typeof str === 'string' && YYYYMM.exec(str);
    return parts ? Number(parts[1]) * 12 + Number(parts[2]) - 1 : NaN;
  }

  function releaseTime(date) {
    if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date)) throw Error('发布日期须为 YYYY-MM-DD。');
    const wallTime = Date.parse(date + 'T08:30:00Z');
    if (!Number.isFinite(wallTime) || new Date(wallTime).toISOString().slice(0, 10) !== date) throw Error('无效的发布日期。');
    const offset = eastern.formatToParts(new Date(wallTime + 18000000)).find(part => part.type === 'timeZoneName').value;
    return new Date(date + 'T08:30:00' + offset.slice(3)).toISOString();
  }

  function archiveUrl(date) {
    const [year, month, day] = date.split('-');
    return `https://www.bls.gov/news.release/archives/empsit_${month}${day}${year}.htm`;
  }

  function compile(dataset) {
    if (dataset?.format !== format || dataset.version !== 1 || !Array.isArray(dataset.releases) ||
        dataset.releases.length < 1 || dataset.releases.length > 120) throw Error('需要 1 至 120 期劳工统计局公告。');
    const histories = new Map();
    const ids = new Set();
    let lastDate = '', lastMonth = null;
    const releases = dataset.releases.map(release => {
      const publishedAt = releaseTime(release?.archiveDate);
      const month = monthIndex(release.month);
      if (!/^USDL-\d{2}-\d{4}$/.test(release.id) || ids.has(release.id) ||
          !Number.isFinite(month) || month >= monthIndex(release.archiveDate.slice(0, 7)) ||
          (lastMonth !== null && month !== lastMonth + 1) || publishedAt <= lastDate ||
          !number(release.initial) || !Array.isArray(release.revisions) || release.revisions.length !== 2) {
        throw Error(`公告 ${release.id ?? '编号未知'} 格式有误，检查月份连续性、编号、日期和数值。`);
      }
      ids.add(release.id);
      lastDate = publishedAt;
      lastMonth = month;
      const url = archiveUrl(release.archiveDate);
      const source = { id: release.id, publishedAt, url };
      const revisionMonths = new Set();
      for (const revision of release.revisions) {
        const previousMonth = monthIndex(revision?.month);
        if (![month - 2, month - 1].includes(previousMonth) || revisionMonths.has(revision.month) ||
            !number(revision.previous) || !number(revision.value)) throw Error(`公告 ${release.id} 的修订项有误。`);
        revisionMonths.add(revision.month);
        const history = histories.get(revision.month);
        if (!history) continue;
        if (history.at(-1).value !== revision.previous) throw Error(`${revision.month} 的前值与上一版公告不符。`);
        history.push({ ...source, value: revision.value });
      }
      histories.set(release.month, [{ ...source, value: release.initial }]);
      return { month: release.month, initial: release.initial, ...source };
    });
    return { releases, histories };
  }

  function report(dataset, { cutoff, threshold = 50000 } = {}) {
    const { releases, histories } = compile(dataset);
    cutoff ??= releases.at(-1).publishedAt;
    const instant = new Date(cutoff);
    if (typeof cutoff !== 'string' || !Number.isFinite(instant.valueOf()) || instant.toISOString() !== cutoff ||
        !number(threshold)) throw Error('需要 UTC 决策时点和有效的整数门槛。');
    const rows = Array.from(histories, ([month, versions]) => {
      const asOf = versions.findLast(version => version.publishedAt <= cutoff) ?? null;
      const latest = versions.at(-1);
      return { month, asOf, latest, versions, passedAsOf: asOf ? asOf.value >= threshold : null,
        passedLatest: latest.value >= threshold };
    });
    return { format: 'quant-lab-macro-replay', version: 1, cutoff, threshold,
      snapshotThrough: releases.at(-1).publishedAt, changed: rows.filter(row =>
        row.passedAsOf !== null && row.passedAsOf !== row.passedLatest).length, rows };
  }

  return { format, archiveIndex, archiveUrl, compile, releaseTime, report };
})();
if (typeof module !== 'undefined' && module.exports) module.exports = PayrollClock;

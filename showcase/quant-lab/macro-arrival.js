'use strict';
const MacroArrival = (() => {
  const isNode = typeof module !== 'undefined' && module.exports;
  const Payroll = isNode ? require('./macro-clock.js') : PayrollClock;
  const Events = isNode ? require('./macro-events.js') : OfficialMacroEvents;
  const format = 'quant-lab-macro-arrival-log';
  const maxBytes = 512 * 1024;

  function iso(value) {
    return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value) &&
      Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value;
  }

  function officialUrl(value) {
    if (typeof value !== 'string') return false;
    try {
      const url = new URL(value);
      return url.protocol === 'https:' && ['www.bls.gov', 'www.federalreserve.gov'].includes(url.host) &&
        !url.username && !url.password;
    } catch { return false; }
  }

  function catalog(dataset, official = Events.events) {
    const { releases } = Payroll.compile(dataset);
    return new Map([
      ...official.filter(event => !event.scheduled).map(event => [event.id, {
        id: event.id, label: event.label, kind: event.kind, publishedAt: event.at, source: event.source
      }]),
      ...releases.map(release => [release.id, {
        id: release.id, label: release.month + ' 非农公告', kind: 'payroll', publishedAt: release.publishedAt, source: release.url
      }])
    ]);
  }

  function validate(log) {
    if (log?.format !== format || log.version !== 1 || !['observed', 'scenario'].includes(log.mode) ||
        typeof log.label !== 'string' || !log.label.trim() || log.label.length > 80 ||
        !Array.isArray(log.observations) || log.observations.length > 300 ||
        !Array.isArray(log.checkpoints) || log.checkpoints.length > 20) throw Error('采集台账格式有误。');
    const ids = new Set();
    for (const observation of log.observations) {
      if (!observation || typeof observation.id !== 'string' || !/^[a-z\d-]{1,48}$/i.test(observation.id) ||
          ids.has(observation.id) || !iso(observation.publishedAt) || !iso(observation.collectedAt) ||
          observation.collectedAt < observation.publishedAt || !officialUrl(observation.source)) {
        throw Error('采集台账的公告编号、两个时间或来源有误。');
      }
      const evidence = observation.evidence;
      if (log.mode === 'observed' && (!evidence || !['archive-lookup', 'http-body'].includes(evidence.method) ||
          !iso(evidence.startedAt) || evidence.startedAt > observation.collectedAt ||
          (Object.hasOwn(evidence, 'observedSource') && !officialUrl(evidence.observedSource)) ||
          (evidence.method === 'http-body' && (typeof evidence.sha256 !== 'string' || !/^[a-f\d]{64}$/.test(evidence.sha256) ||
            !Number.isInteger(evidence.bytes) || evidence.bytes < 1 ||
            (Object.hasOwn(evidence, 'releaseId') && !/^USDL-\d{2}-\d{4}$/.test(evidence.releaseId)) ||
            (Object.hasOwn(evidence, 'lastNotFoundAt') && (!iso(evidence.lastNotFoundAt) ||
              evidence.lastNotFoundAt > evidence.startedAt)))) ||
          (evidence.method === 'archive-lookup' && (typeof evidence.detail !== 'string' || !evidence.detail.trim() ||
            evidence.detail.length > 140)))) throw Error('实际采集记录缺少有效的取证信息。');
      if (log.mode === 'scenario' && Object.hasOwn(observation, 'evidence')) throw Error('情景时间不能登记为实测。');
      ids.add(observation.id);
    }
    const checkpoints = new Set();
    for (const item of log.checkpoints) {
      if (!item || !iso(item.cutoff) || checkpoints.has(item.cutoff) ||
          typeof item.label !== 'string' || !item.label.trim() || item.label.length > 65) throw Error('采集回放时点有误。');
      checkpoints.add(item.cutoff);
    }
    return log;
  }

  function bind(log, releases) {
    const matched = new Map();
    const unmatched = [];
    for (const item of validate(log).observations) {
      const release = releases.get(item.id);
      if (!release) { unmatched.push(item.id); continue; }
      if (release.publishedAt !== item.publishedAt || release.source !== item.source) {
        throw Error(`采集记录 ${item.id} 与官方发布时间或来源不符。`);
      }
      matched.set(item.id, item);
    }
    return { matched, unmatched };
  }

  function compare(dataset, log, config = {}, officialSnapshot) {
    const payroll = Payroll.report(dataset, config);
    const { cutoff, threshold } = payroll;
    const official = officialSnapshot ?? Events.snapshotFor(cutoff);
    const { matched, unmatched } = bind(log, catalog(dataset, official.events));
    const rows = [];

    function row(key, label, rule, versions, read, passes) {
      function choice(version) {
        if (!version) return null;
        const value = read(version);
        return {
          id: version.id, label: version.label ?? label, source: version.source ?? version.url, value,
          publishedAt: version.at ?? version.publishedAt, collectedAt: matched.get(version.id)?.collectedAt ?? null,
          judgment: value === null ? null : passes(value)
        };
      }
      const visible = versions.filter(item => (item.at ?? item.publishedAt) <= cutoff);
      const byPublication = choice(visible.at(-1));
      const byCollection = choice(visible.findLast(item => matched.get(item.id)?.collectedAt <= cutoff));
      const comparable = typeof byPublication?.judgment === 'boolean' && typeof byCollection?.judgment === 'boolean';
      const status = !byPublication ? 'not-published' : !comparable ? 'unknown' :
        byPublication.judgment !== byCollection.judgment ? 'flipped' :
        byPublication.id !== byCollection.id ? 'same-judgment' : 'same-release';
      const observedAt = byPublication?.collectedAt;
      const collection = !byPublication ? null : observedAt == null ? 'no-record' : observedAt <= cutoff ? 'collected' : 'later';
      rows.push({ key, label, rule, byPublication, byCollection, collection, status });
    }

    const published = official.events.filter(event => !event.scheduled);
    const cpi = published.filter(event => event.kind === 'cpi');
    row('cpi', '总体 CPI 季调环比', '环比为负', cpi, event => event.monthlyPct, value => value < 0);
    row('core-cpi', '核心 CPI 季调环比', '环比为负', cpi, event => event.core?.monthlyPct ?? null, value => value < 0);
    row('fomc', '利率决议变动', '加息', published.filter(event => event.kind === 'fomc'),
      event => event.changeBps, value => value > 0);
    for (const month of payroll.rows) {
      row('payroll-' + month.month, month.month + ' 非农', '达到岗位门槛', month.versions, item => item.value, value => value >= threshold);
    }
    const summary = { comparable: 0, flipped: 0, sameJudgment: 0, sameRelease: 0, unknown: 0, notPublished: 0 };
    const totals = { flipped: 'flipped', 'same-judgment': 'sameJudgment', 'same-release': 'sameRelease',
      unknown: 'unknown', 'not-published': 'notPublished' };
    for (const item of rows) summary[totals[item.status]]++;
    summary.comparable = summary.flipped + summary.sameJudgment + summary.sameRelease;
    const observations = [...matched.values()].map(item => ({
      ...item, delayMs: Date.parse(item.collectedAt) - Date.parse(item.publishedAt), visible: item.collectedAt <= cutoff
    })).sort((a, b) => a.collectedAt.localeCompare(b.collectedAt) || a.id.localeCompare(b.id));
    return { format: 'quant-lab-macro-arrival-report', version: 1, mode: log.mode, label: log.label, cutoff, threshold,
      coverage: official.coverage, summary, rows, observations, unmatched };
  }

  function timeline(dataset, log, { from, until, threshold } = {}) {
    if (!iso(from) || !iso(until) || from >= until) throw Error('需要两个 UTC 时间，起点须早于终点。');
    const releases = catalog(dataset);
    const { matched } = bind(log, releases);
    const changes = [...Events.coverageBoundaries, ...Array.from(releases.values(), item => item.publishedAt),
      ...Array.from(matched.values(), item => item.collectedAt)];
    const edges = [from, ...[...new Set(changes.filter(at => from < at && at < until))].sort(), until];
    const byRule = new Map();
    let anyFlipMs = 0;
    const intervals = edges.slice(0, -1).map((start, index) => {
      const end = edges[index + 1];
      const durationMs = Date.parse(end) - Date.parse(start);
      const { rows, summary } = compare(dataset, log, { cutoff: start, threshold });
      if (summary.flipped) anyFlipMs += durationMs;
      const flipped = [];
      for (const row of rows) {
        if (!byRule.has(row.key)) byRule.set(row.key, { key: row.key, label: row.label, flippedMs: 0, unknownMs: 0, notPublishedMs: 0 });
        const tally = byRule.get(row.key);
        if (row.status === 'flipped') {
          tally.flippedMs += durationMs;
          flipped.push({ key: row.key, label: row.label, byPublication: row.byPublication, byCollection: row.byCollection });
        }
        if (row.status === 'unknown') tally.unknownMs += durationMs;
        if (row.status === 'not-published') tally.notPublishedMs += durationMs;
      }
      return { from: start, until: end, durationMs, summary, flipped };
    });
    return { format: 'quant-lab-macro-arrival-timeline', version: 1, mode: log.mode, label: log.label, from, until,
      threshold: threshold ?? 50000, durationMs: Date.parse(until) - Date.parse(from), anyFlipMs, rules: [...byRule.values()], intervals };
  }

  const timelineExamples = {
    observed: { from: '2026-12-11T17:33:23.000Z', until: '2026-12-11T17:33:48.000Z' },
    scenario: { from: '2026-12-10T13:29:59.999Z', until: '2026-12-10T13:32:00.001Z' }
  };

  function compareChannels(dataset, left, right, config) {
    const a = compare(dataset, left, config);
    const b = compare(dataset, right, config);
    if (a.mode !== b.mode) throw Error('两条采集渠道须使用同一种台账类型。');
    const indexA = new Map(a.observations.map(item => [item.id, item]));
    const indexB = new Map(b.observations.map(item => [item.id, item]));
    function annotate(choice, index) {
      if (!choice) return null;
      const { evidence } = index.get(choice.id);
      return { ...choice, observedSource: evidence?.observedSource ?? choice.source };
    }
    const { cutoff, threshold } = a;
    const rows = a.rows.map((row, index) => {
      const byA = annotate(row.byCollection, indexA);
      const byB = annotate(b.rows[index].byCollection, indexB);
      const comparable = typeof byA?.judgment === 'boolean' && typeof byB?.judgment === 'boolean';
      const status = !row.byPublication ? 'not-published' : !comparable ? 'unknown' :
        byA.judgment !== byB.judgment ? 'flipped' : byA.id !== byB.id ? 'same-judgment' : 'same-release';
      return { key: row.key, label: row.label, rule: row.rule, official: row.byPublication, left: byA, right: byB, status };
    });
    const comparable = rows.filter(row => !['unknown', 'not-published'].includes(row.status)).length;
    const flipped = rows.filter(row => row.status === 'flipped').length;
    const unknown = rows.filter(row => row.status === 'unknown').length;
    const captures = a.observations.flatMap(first => {
      const second = indexB.get(first.id);
      if (!second) return [];
      return [{ id: first.id, publishedAt: first.publishedAt,
        left: { collectedAt: first.collectedAt, source: first.evidence?.observedSource ?? first.source },
        right: { collectedAt: second.collectedAt, source: second.evidence?.observedSource ?? second.source },
        timeDifferenceMs: Date.parse(second.collectedAt) - Date.parse(first.collectedAt) }];
    });
    return { format: 'quant-lab-macro-channel-comparison', version: 1, mode: a.mode, leftLabel: a.label, rightLabel: b.label,
      cutoff, threshold, summary: { comparable, flipped, unknown, notPublished: rows.length - comparable - unknown }, rows, captures };
  }

  function validateChannelStudy(study) {
    if (study?.format !== 'quant-lab-macro-arrival-channel-study' || study.version !== 1) throw Error('渠道样例格式有误。');
    validate({ ...study.left, checkpoints: study.checkpoints });
    validate(study.right);
    if (study.left.mode !== study.right.mode) throw Error('渠道样例的台账类型不一致。');
    return study;
  }

  function channelPolicies(dataset, left, right, config) {
    const { cutoff, threshold } = Payroll.report(dataset, config);
    const official = Events.snapshotFor(cutoff);
    const releases = catalog(dataset, official.events);
    const { matched: a, unmatched: leftUnmatched } = bind(left, releases);
    const { matched: b, unmatched: rightUnmatched } = bind(right, releases);
    if (left.mode !== right.mode) throw Error('两条采集渠道须使用同一种台账类型。');
    const earliest = [];
    const confirmed = [];
    for (const id of new Set([...a.keys(), ...b.keys()])) {
      const first = a.get(id);
      const second = b.get(id);
      if (!first || !second) {
        earliest.push(first ?? second);
        continue;
      }
      const leftFirst = first.collectedAt <= second.collectedAt;
      earliest.push(leftFirst ? first : second);
      confirmed.push(leftFirst ? second : first);
    }
    const proposals = [
      { id: 'any', label: '任一路取到即采用', observations: earliest },
      { id: 'both', label: '两路都取到再采用', observations: confirmed }
    ];
    const policies = proposals.map(({ id, label, observations }) => ({
      id, label, result: compare(dataset, { ...left, label, observations }, { cutoff, threshold }, official)
    }));
    return { format: 'quant-lab-macro-channel-policies', version: 1, leftLabel: left.label, rightLabel: right.label,
      mode: left.mode, cutoff, threshold, unmatched: { left: leftUnmatched, right: rightUnmatched }, policies };
  }

  function freshness(report) {
    const cutoff = Date.parse(report.cutoff);
    const day = 86400000;
    const ages = report.rows.map(row => row.byCollection ? cutoff - Date.parse(row.byCollection.publishedAt) : null);
    const policies = [null, 1, 7, 30, 62].map(maxAgeDays => {
      const rows = report.rows.map((row, index) => {
        const ageMs = ages[index];
        const rejected = maxAgeDays !== null && typeof row.byCollection?.judgment === 'boolean' && ageMs > maxAgeDays * day;
        return { key: row.key, label: row.label, ageMs, official: row.byPublication,
          observed: row.byCollection, chosen: rejected ? null : row.byCollection, status: rejected ? 'stale' : row.status };
      });
      const summary = { comparable: 0, flipped: 0, stale: 0, unknown: 0, notPublished: 0 };
      for (const row of rows) {
        if (row.status === 'stale') summary.stale++;
        else if (row.status === 'unknown') summary.unknown++;
        else if (row.status === 'not-published') summary.notPublished++;
        else {
          summary.comparable++;
          if (row.status === 'flipped') summary.flipped++;
        }
      }
      return { maxAgeDays, summary, rows };
    });
    return { format: 'quant-lab-macro-arrival-freshness', version: 1, mode: report.mode, label: report.label,
      cutoff: report.cutoff, threshold: report.threshold, policies };
  }

  function brief(report) {
    const cell = value => String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
      .replace(/[\r\n]+/g, ' ').replace(/[\\|[\]]/g, character => '\\' + character);
    function describe(choice, asCollected, unit) {
      if (!choice) return '该时点无可用记录';
      const judgment = choice.judgment === null ? '无法判断' : choice.judgment ? '是' : '否';
      return (choice.value === null ? '缺读数' : choice.value + unit) + '（' + judgment + '） · ' +
        (asCollected ? choice.collectedAt : choice.publishedAt) + ' · [' + cell(choice.id) + '](' + choice.source + ')';
    }
    const { summary } = report;
    const statuses = { flipped: '判断翻转', 'same-judgment': '版本不同，判断相同', 'same-release': '版本相同',
      unknown: '信息不足', 'not-published': '未发布或无覆盖' };
    const lines = [
      '# 砺算双时钟复跑',
      '',
      '台账为「' + cell(report.label) + '」，类型为' + (report.mode === 'observed' ? '实际采集记录。' : '假设情景。'),
      '截止时点为 ' + report.cutoff + '。非农岗位门槛为 ' + report.threshold + '。',
      '',
      '可比较 ' + summary.comparable + ' 项，翻转 ' + summary.flipped + ' 项，信息不足 ' + summary.unknown +
        ' 项，未发布或无覆盖 ' + summary.notPublished + ' 项。',
      '',
      '| 指标与判断 | 按公布时点看到的版本 | 按采集时点取得的版本 | 结果 |',
      '| --- | --- | --- | --- |'
    ];
    for (const row of report.rows) {
      const unit = row.key === 'fomc' ? ' 基点' : row.key.startsWith('payroll-') ? ' 个岗位' : '%';
      lines.push('| ' + [cell(row.label + ' · ' + row.rule), describe(row.byPublication, false, unit),
        describe(row.byCollection, true, unit), statuses[row.status]].join(' | ') + ' |');
    }
    lines.push('', '同一台账与截止时点可用浏览器或命令行复跑。完整输入与 SHA-256 可从双时钟验算回执核对。', '');
    return lines.join('\n');
  }

  return { format, maxBytes, iso, validate, catalog, compare, timeline, timelineExamples,
    compareChannels, validateChannelStudy, channelPolicies, freshness, brief };
})();
if (typeof module !== 'undefined' && module.exports) module.exports = MacroArrival;

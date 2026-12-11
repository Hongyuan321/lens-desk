'use strict';
const OfficialMacroEvents = (() => {
  const events = [
    {
      id: 'fomc-2022-05-04', kind: 'fomc', label: '2022 年 5 月利率决议', at: '2022-05-04T18:00:00.000Z',
      targetPct: [0.75, 1], changeBps: 50, effectiveDate: '2022-05-05',
      source: 'https://www.federalreserve.gov/newsevents/pressreleases/monetary20220504a.htm',
      effectiveSource: 'https://www.federalreserve.gov/newsevents/pressreleases/monetary20220504a1.htm'
    },
    {
      id: 'cpi-2022-05', kind: 'cpi', label: '2022 年 5 月 CPI', period: '2022-05', at: '2022-06-10T12:30:00.000Z',
      monthlyPct: 1, annualPct: 8.6, source: 'https://www.bls.gov/news.release/archives/cpi_06102022.htm'
    },
    {
      id: 'fomc-2022-06-15', kind: 'fomc', label: '2022 年 6 月利率决议', at: '2022-06-15T18:00:00.000Z',
      targetPct: [1.5, 1.75], changeBps: 75, effectiveDate: '2022-06-16',
      source: 'https://www.federalreserve.gov/newsevents/pressreleases/monetary20220615a.htm',
      effectiveSource: 'https://www.federalreserve.gov/newsevents/pressreleases/monetary20220615a1.htm'
    },
    {
      id: 'cpi-2022-06', kind: 'cpi', label: '2022 年 6 月 CPI', period: '2022-06', at: '2022-07-13T12:30:00.000Z',
      monthlyPct: 1.3, annualPct: 9.1, source: 'https://www.bls.gov/news.release/archives/cpi_07132022.htm'
    },
    {
      id: 'fomc-2022-07-27', kind: 'fomc', label: '2022 年 7 月利率决议', at: '2022-07-27T18:00:00.000Z',
      targetPct: [2.25, 2.5], changeBps: 75, effectiveDate: '2022-07-28',
      source: 'https://www.federalreserve.gov/newsevents/pressreleases/monetary20220727a.htm',
      effectiveSource: 'https://www.federalreserve.gov/newsevents/pressreleases/monetary20220727a1.htm'
    },
    {
      id: 'cpi-2026-09', kind: 'cpi', label: '9 月 CPI', period: '2026-09', at: '2026-10-14T12:30:00.000Z',
      monthlyPct: 0.6, annualPct: 3.7, source: 'https://www.bls.gov/news.release/archives/cpi_10142026.htm'
    },
    {
      id: 'fomc-2026-10-28', kind: 'fomc', label: '10 月利率决议', at: '2026-10-28T18:00:00.000Z',
      targetPct: [3.75, 4], changeBps: 0,
      source: 'https://www.federalreserve.gov/newsevents/pressreleases/monetary20261028a.htm'
    },
    {
      id: 'cpi-2026-10', kind: 'cpi', label: '10 月 CPI', period: '2026-10', at: '2026-11-10T13:30:00.000Z',
      monthlyPct: 0.4, annualPct: null, core: { monthlyPct: 0.3, annualPct: null },
      missingSource: 'https://www.bls.gov/cpi/notices/2026/12m-changes-202610.htm',
      source: 'https://www.bls.gov/news.release/archives/cpi_11102026.htm'
    },
    {
      id: 'fomc-2026-12-09', kind: 'fomc', label: '12 月利率决议', at: '2026-12-09T19:00:00.000Z',
      targetPct: [4, 4.25], changeBps: 25, effectiveDate: '2026-12-10',
      source: 'https://www.federalreserve.gov/newsevents/pressreleases/monetary20261209a.htm',
      effectiveSource: 'https://www.federalreserve.gov/newsevents/pressreleases/monetary20261209a1.htm'
    },
    {
      id: 'cpi-2026-11', kind: 'cpi', label: '11 月 CPI', period: '2026-11', at: '2026-12-10T13:30:00.000Z',
      monthlyPct: -0.1, annualPct: 3.7, core: { monthlyPct: 0.2, annualPct: 2.9 }, releaseId: 'USDL-26-1764',
      source: 'https://www.bls.gov/news.release/archives/cpi_12102026.htm'
    },
    {
      id: 'cpi-2026-12', kind: 'cpi', label: '12 月 CPI', period: '2026-12', at: '2027-01-13T13:30:00.000Z',
      scheduled: true, source: 'https://www.bls.gov/schedule/news_release/cpi.htm'
    }
  ];

  const windows = [
    { id: 'tightening-2022', label: '2022 年 5–7 月 · 加息阶段', from: '2022-05-04', until: '2022-08-01' },
    { id: 'releases-2026', label: '2026 年 10 月起 · 近期公告', from: '2026-10-01', until: '2027-01-14' }
  ];
  const coverageBoundaries = windows.flatMap(window => [window.from, window.until].map(day => day + 'T00:00:00.000Z'));

  const presets = [
    ['决议公布前', '2026-12-09T18:59:59.999Z'],
    ['决议公布时', '2026-12-09T19:00:00.000Z'],
    ['11 月 CPI 公布前', '2026-12-10T13:29:59.999Z'],
    ['11 月 CPI 公布时', '2026-12-10T13:30:00.000Z'],
    ['历史 · 2022 年 6 月决议', '2022-06-15T18:00:00.000Z'],
    ['历史 · 2022 年 6 月 CPI', '2022-07-13T12:30:00.000Z']
  ];

  function snapshotFor(cutoff) {
    const coverage = windows.find(window => window.from <= cutoff && cutoff < window.until) ?? null;
    return { coverage, events: coverage ? events.filter(event => coverage.from <= event.at && event.at < coverage.until) : [] };
  }

  function replayLink(question) {
    const dates = [...question.matchAll(/(?<!\d)(20\d{2})(?:\s*年\s*(0?[1-9]|1[0-2])\s*月|-(0[1-9]|1[0-2])(?![\d-]))/g)];
    if (dates.length !== 1 || /(?:公布|发布|决议)\s*(?:之前|以前|前|后)|PCE|非农/i.test(question)) return null;
    const cpi = /\bCPI\b|消费者价格指数/i.test(question);
    const fomc = /\bFOMC\b|利率决议|美联储.{0,12}(?:决议|加息|降息)/i.test(question);
    if (cpi === fomc) return null;
    const [, year, chineseMonth, isoMonth] = dates[0];
    const month = chineseMonth ?? isoMonth;
    const period = year + '-' + month.padStart(2, '0');
    const matches = events.filter(event => !event.scheduled &&
      (cpi ? event.kind === 'cpi' && event.period === period : event.kind === 'fomc' && event.at.startsWith(period)));
    if (matches.length !== 1 || (cpi && /核心|除(?:去)?食品/.test(question) && !matches[0].core)) return null;
    const { at } = matches[0];
    const name = cpi ? 'CPI' : '利率决议';
    return { label: `查看 ${year} 年 ${Number(month)} 月 ${name} 公布时`, href: `?at=${encodeURIComponent(at)}#macro-clock` };
  }

  function atCutoff(cutoff, snapshot = snapshotFor(cutoff)) {
    const { coverage, events: scoped } = snapshot;
    const published = scoped.filter(event => !event.scheduled);
    const compare = ['cpi', 'fomc'].map(kind => {
      const series = published.filter(event => event.kind === kind);
      return { kind, asOf: series.findLast(event => event.at <= cutoff) ?? null, latest: series.at(-1) ?? null };
    });
    const timeline = scoped.map(event => ({ ...event, status: event.scheduled ? 'schedule-only' :
      event.at <= cutoff ? 'visible' : 'after-cutoff' }));
    return { coverage, compare, timeline };
  }

  function withEvents(payrollReport, snapshot) {
    return { ...payrollReport, officialEvents: atCutoff(payrollReport.cutoff, snapshot) };
  }

  return { events, presets, coverageBoundaries, snapshotFor, replayLink, atCutoff, withEvents };
})();
if (typeof module !== 'undefined' && module.exports) module.exports = OfficialMacroEvents;

'use strict';
const OfficialMacroEvents = (() => {
  const events = [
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
      monthlyPct: 0.4, annualPct: null,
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
      scheduled: true, source: 'https://www.bls.gov/schedule/news_release/cpi.htm'
    }
  ];

  const presets = [
    ['决议公布前', '2026-12-09T18:59:59.999Z'],
    ['决议公布时', '2026-12-09T19:00:00.000Z'],
    ['11 月 CPI 计划发布时', '2026-12-10T13:30:00.000Z']
  ];

  function atCutoff(cutoff) {
    const published = events.filter(event => !event.scheduled);
    const compare = ['cpi', 'fomc'].map(kind => {
      const series = published.filter(event => event.kind === kind);
      return { kind, asOf: series.findLast(event => event.at <= cutoff) ?? null, latest: series.at(-1) ?? null };
    });
    const timeline = events.map(event => ({ ...event, status: event.scheduled ? 'schedule-only' :
      event.at <= cutoff ? 'visible' : 'after-cutoff' }));
    return { compare, timeline };
  }

  function withEvents(payrollReport) {
    return { ...payrollReport, officialEvents: atCutoff(payrollReport.cutoff) };
  }

  return { events, presets, atCutoff, withEvents };
})();
if (typeof module !== 'undefined' && module.exports) module.exports = OfficialMacroEvents;

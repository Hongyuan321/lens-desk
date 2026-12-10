'use strict';
(() => {
  const $ = id => document.getElementById(id);
  const signed = new Intl.NumberFormat('zh-CN', { signDisplay: 'exceptZero' });
  const button = $('payroll-backfill-run');
  const guideRun = $('guide-run');
  const guideJune = $('guide-june');
  const download = $('payroll-backfill-download');
  const guideDownload = $('guide-download');
  const status = $('payroll-backfill-status');
  const guideStatus = $('guide-status');
  const windowPicker = $('payroll-backfill-window');
  let snapshots, result;

  function renderWindow() {
    const report = result[windowPicker.value];
    const labels = new Map(report.results.map(rule => [rule.id, rule.label]));
    const rows = $('payroll-backfill-rows');
    rows.replaceChildren();
    for (const record of report.rows) {
      const row = rows.insertRow();
      row.id = 'payroll-month-' + record.month;
      row.tabIndex = -1;
      row.insertCell().textContent = record.month;
      for (const quote of record.versions) {
        const link = document.createElement('a');
        link.className = 'text-link';
        link.href = quote.source;
        link.textContent = quote.publishedAt.slice(0, 10);
        link.setAttribute('aria-label', `${record.month} 第 ${quote.stage} 版原公告 ${link.textContent}`);
        row.insertCell().append(signed.format(quote.value), ' · ', link);
      }
      const outcomes = record.decisions.filter(item => item.changed);
      const decision = row.insertCell();
      if (!outcomes.length) {
        decision.textContent = '判断相同';
        continue;
      }
      decision.className = 'macro-emphasis';
      for (const outcome of outcomes) {
        const stage = outcome.afterFirstRevision !== outcome.original ? 2 : 3;
        const quote = record.versions[stage - 1];
        const item = document.createElement('div');
        const link = document.createElement('a');
        link.className = 'text-link';
        link.href = quote.source;
        link.textContent = `${quote.publishedAt.slice(0, 10)} 第 ${stage} 版`;
        item.append(labels.get(outcome.rule) + ' · 首次翻转 ', link);
        decision.append(item);
      }
    }
  }

  function render(report) {
    result = report;
    const period = window => `${window.sampleFrom} 至 ${window.sampleThrough}`;
    const proportion = (count, window) => `${count} / ${window.rows.length}（${(count * 100 / window.rows.length).toFixed(1)}%）`;
    $('payroll-earlier-label').textContent = period(report.earlier);
    $('payroll-later-label').textContent = period(report.later);
    const summary = $('payroll-backfill-summary');
    summary.replaceChildren();
    for (const metric of report.metrics) {
      const row = summary.insertRow();
      const difference = metric.differencePercentagePoints;
      const title = document.createElement('th');
      title.scope = 'row';
      title.textContent = metric.label;
      row.append(title);
      row.insertCell().textContent = proportion(metric.earlierChanged, report.earlier);
      row.insertCell().textContent = proportion(metric.laterChanged, report.later);
      row.insertCell().textContent = (difference > 0 ? '+' : '') + difference.toFixed(1);
      if (metric.id === 'any-rule') row.className = 'macro-emphasis';
    }
    $('payroll-backfill-compare').hidden = false;
    $('payroll-backfill-window-label').hidden = false;
    $('payroll-backfill-table').hidden = false;
    download.disabled = guideDownload.disabled = false;
    guideJune.hidden = false;
    renderWindow();
    status.textContent = '已复跑两段。切换逐月明细，再点日期即可打开该版的 BLS 原公告。';
    guideStatus.textContent = `复跑结果 · 前段改写 ${report.earlier.anyRuleChanged.length}／${report.earlier.rows.length}，后段 ${report.later.anyRuleChanged.length}／${report.later.rows.length} 个月。`;
  }

  async function loadSnapshot(file) {
    const response = await fetch(file);
    if (!response.ok) throw Error('读取快照失败，可以从仓库下载后用命令行复算。');
    return response.json();
  }

  async function replay() {
    button.disabled = guideRun.disabled = true;
    status.textContent = guideStatus.textContent = '读取官方公告快照并复算。';
    try {
      const data = snapshots ?? await Promise.all(['payroll-vintages-earlier.json', 'payroll-vintages.json'].map(loadSnapshot));
      render(PayrollBackfill.compare(...data));
      snapshots = data;
    } catch (error) { status.textContent = guideStatus.textContent = error.message; }
    finally { button.disabled = guideRun.disabled = false; }
  }

  function downloadEvidence() {
    const file = new Blob([JSON.stringify(result, null, 2) + '\n'], { type: 'application/json' });
    const link = document.createElement('a');
    link.href = URL.createObjectURL(file);
    link.download = 'payroll-window-comparison.json';
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  }

  windowPicker.addEventListener('change', renderWindow);
  button.addEventListener('click', replay);
  guideRun.addEventListener('click', replay);
  guideJune.addEventListener('click', () => {
    windowPicker.value = 'later';
    renderWindow();
    const target = $('payroll-month-2025-06');
    target.scrollIntoView({ block: 'center', inline: 'nearest' });
    target.focus({ preventScroll: true });
  });
  download.addEventListener('click', downloadEvidence);
  guideDownload.addEventListener('click', downloadEvidence);
})();

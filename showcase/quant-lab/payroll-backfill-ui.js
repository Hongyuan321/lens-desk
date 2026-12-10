'use strict';
(() => {
  const $ = id => document.getElementById(id);
  const signed = new Intl.NumberFormat('zh-CN', { signDisplay: 'exceptZero' });
  const button = $('payroll-backfill-run');
  const download = $('payroll-backfill-download');
  const status = $('payroll-backfill-status');
  let snapshot, result;

  function render(report) {
    result = report;
    const summary = $('payroll-backfill-summary');
    summary.replaceChildren();
    const labels = new Map(report.results.map(rule => [rule.id, rule.label]));
    const overview = report.results.map(rule => [rule.label, rule.changed, rule.months]);
    overview.push(['至少一种判断被改写', report.anyRuleChanged.length, report.anyRuleChanged]);
    for (const [label, count, months] of overview) {
      const entry = document.createElement('div');
      const title = document.createElement('dt');
      const data = document.createElement('dd');
      title.textContent = label;
      data.textContent = `${count} / ${report.rows.length} 个月 · ${months.join('、') || '无'}`;
      entry.append(title, data);
      summary.append(entry);
    }
    const rows = $('payroll-backfill-rows');
    rows.replaceChildren();
    for (const record of report.rows) {
      const row = rows.insertRow();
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
      decision.textContent = outcomes.map(item => labels.get(item.rule)).join('、') || '判断相同';
      if (outcomes.length) decision.className = 'macro-emphasis';
    }
    $('payroll-backfill-table').hidden = false;
    download.disabled = false;
    status.textContent = `复跑完成。第三版更改了 ${report.valueChanged} / ${report.rows.length} 个月的数值。每个日期链接指向对应原公告。`;
  }

  button.addEventListener('click', async () => {
    button.disabled = true;
    status.textContent = '读取官方公告快照并复算。';
    try {
      if (!snapshot) {
        const response = await fetch('payroll-vintages.json');
        if (!response.ok) throw Error('读取快照失败，可以从仓库下载后使用命令行复算。');
        const data = await response.json();
        render(PayrollBackfill.run(data));
        snapshot = data;
      } else render(PayrollBackfill.run(snapshot));
    } catch (error) { status.textContent = error.message; }
    finally { button.disabled = false; }
  });

  download.addEventListener('click', () => {
    const file = new Blob([JSON.stringify(result, null, 2) + '\n'], { type: 'application/json' });
    const link = document.createElement('a');
    link.href = URL.createObjectURL(file);
    link.download = 'payroll-backfill-evidence.json';
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  });
})();

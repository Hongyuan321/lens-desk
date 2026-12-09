'use strict';
(() => {
  const $ = id => document.getElementById(id);
  const DataClock = StudyDataClock;
  const home = QuantStudy.defaultConfig.seed;
  const pct = value => (value * 100).toFixed(2) + '%';
  const position = value => value ? '多仓' : '现金';
  let uploaded = null;
  let exampleVersion = 1;
  let current;
  let revision = 0;

  function element(tag, text) {
    const node = document.createElement(tag);
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function table(headers, rows) {
    const result = element('table');
    const title = result.createTHead().insertRow();
    for (const label of headers) {
      const cell = element('th', label);
      cell.scope = 'col';
      title.append(cell);
    }
    const body = result.createTBody();
    for (const values of rows) {
      const row = body.insertRow();
      for (const value of values) row.insertCell().textContent = value;
    }
    return result;
  }

  function facts(id, values) {
    $(id).replaceChildren(...values.map(([label, value]) => {
      const cell = element('div');
      cell.append(element('dt', label), element('dd', value));
      return cell;
    }));
  }

  function versionPair(source, candidateId, selected) {
    if (!selected) return '当时没有完整报价对';
    const candidate = QuantStudy.candidates.find(item => item.id === candidateId);
    return [source - candidate.lookback, source].map((index, n) => {
      const quote = current.dataset.bars[index].versions[selected[n] - 1];
      return `V${selected[n]} · ${quote.value} · ${quote.availableAt}`;
    }).join(' / ');
  }

  function showPoint(index) {
    const row = current.result.evidence[index];
    $('clock-slider-title').textContent = `查看单期 · ${index + 1} / ${current.result.periods}`;
    $('clock-evidence-status').textContent = row.delayed ?
      '原定信号需要的价格晚于决策时点才可见。' : '原定的两条价格在决策时均可见。';
    const available = row.source === null ? '暂无完整可见价格对' :
      `${current.dataset.bars[row.source].marketAt} · 滞后 ${row.observedLag} 个开盘`;
    const detail = [
      ['决策时间（UTC）', row.decisionAt],
      ['下次模拟成交（UTC）', row.openingAt],
      ['原定价格对首次齐备（UTC）', row.requiredAt],
      ['最近可见价格对的末端', available],
      ['最近价格对最迟可见（UTC）', row.sourceReadyAt || '尚无可见价格对'],
      ['三条对照的仓位', `乐观 ${position(row.marketPosition)} · 严格 ${position(row.strictPosition)} · 最近可见 ${position(row.asOfPosition)}`]
    ];
    if (row.versions) {
      const candidate = current.result.config.candidate;
      detail.push(['决策当刻使用的版本', versionPair(row.fill - 1, candidate, row.versions.strict)],
        ['最终版本（事后对照）', versionPair(row.fill - 1, candidate, row.versions.final)],
        ['最近可见路径使用的版本', versionPair(row.source, candidate, row.versions.asOf)]);
    }
    facts('clock-evidence', detail);
  }

  function showRollingPoint(index) {
    const rolling = current.result.rolling;
    const row = rolling.evidence[index];
    $('clock-rolling-label').textContent = `查看样本外单期 · ${index + 1} / ${rolling.periods}`;
    const status = { available: '通过', late: '信号晚到，持现金', 'no-window': '无完整训练窗，持现金',
      'no-training-signals': '训练期无可见信号，持现金' };
    const detail = [
      ['决策时间（UTC）', row.decisionAt],
      ['逐时点路径状态', status[row.pointInTimeStatus]],
      ['原窗 / 可用窗 / 逐时点候选', [row.originalCandidate, row.checkedCandidate, row.pointInTimeCandidate].map(id => id ?? '跳过').join(' / ')],
      ['逐时点价格对首次齐备（UTC）', row.pointInTimeRequiredAt ?? '无待用价格对'],
      ['四条路径仓位（按表格顺序）', Object.values(row.positions).map(position).join(' / ')],
      ['逐时点净值（初值 100）', (row.equity.pointInTime * 100).toFixed(2)]
    ];
    if (current.dataset.version === 2) detail.push(['逐时点路径使用的版本',
      versionPair(row.fill - 1, row.pointInTimeCandidate, row.pointInTimeVersions)]);
    facts('clock-rolling-evidence', detail);
  }

  function renderRolling(rolling) {
    $('clock-rolling-box').hidden = !rolling;
    $('clock-rolling-table').replaceChildren();
    if (!rolling) {
      $('clock-rolling-status').textContent = '当前价格条数不足以形成样本外区间。';
      return;
    }
    $('clock-rolling-status').textContent = `连续跑 ${rolling.periods} 期。逐时点路径因无可选候选持现金 ${rolling.pointInTimeNoFit} 期，因样本外信号晚到持现金 ${rolling.pointInTimeLate} 期。`;
    const labels = { marketClock: '原窗选参，假设即时可见', signalsOnly: '沿用原窗选参，只核对样本外信号',
      checked: '可用窗选参，核对样本外信号', pointInTime: '训练和样本外均逐时点核对' };
    $('clock-rolling-table').append(table(['路径', '净收益', '最大回撤', '成交次数'], Object.entries(rolling.compare)
      .map(([key, data]) => [labels[key], pct(data.net), pct(data.drawdown), data.fills])));
    const slider = $('clock-rolling-slider');
    slider.max = rolling.periods - 1;
    const changed = rolling.evidence.findIndex(row => row.positions.pointInTime !== row.positions.marketClock);
    slider.value = Math.max(0, changed);
    showRollingPoint(slider.valueAsNumber);
  }

  function render(report) {
    current = report;
    const { compare, periods, delayed, usedOlder } = report.result;
    $('clock-source').textContent = `${report.dataset.label} · 检查 ${periods} 期 · ${delayed} 期信号未按时可见 · ${usedOlder} 期用了更早的价格对`;
    $('clock-summary').replaceChildren(table(['执行方式', '净收益', '最大回撤', '成交次数'], [
      ['仅按行情时钟（乐观对照）', compare.marketClock],
      ['严格可见（缺信号持现金）', compare.strict],
      ['最近可见（保持回看长度）', compare.lastSeen]
    ].map(([label, data]) => [label, pct(data.net), pct(data.drawdown), data.fills])));
    $('clock-training').replaceChildren(report.result.training.length ? table(
      ['折', '选参时刻（UTC）', '原结算（UTC）', '原窗未发布', '原窗赢家', '可用窗结算（UTC）', '可用窗赢家', '逐时点赢家', '赢家可见信号'],
      report.result.training.map(item => [item.fold, item.decisionAt, item.plannedSettlementAt, item.latePrices, item.originalWinner,
        item.eligibleSettlementAt ?? '无完整可用窗', item.eligibleWinner ?? '跳过',
        item.pointInTimeWinner ?? '跳过', item.pointInTimeSignals + ' / 42'])) :
      element('p', '当前价格条数不足以形成完整训练与测试窗口。'));
    renderRolling(report.result.rolling);
    const slider = $('clock-slider');
    slider.max = periods - 1;
    const differentVersion = row => row.versions?.strict?.some((number, index) => number !== row.versions.final[index]);
    const versionsChangedPosition = report.result.evidence.findIndex(row => differentVersion(row) && row.marketPosition !== row.strictPosition);
    const comparedVersions = report.result.evidence.findIndex(differentVersion);
    const firstChanged = report.result.evidence.findIndex(row => row.delayed &&
      (row.marketPosition !== row.strictPosition || row.marketPosition !== row.asOfPosition));
    const firstLate = report.result.evidence.findIndex(row => row.delayed);
    slider.value = [versionsChangedPosition, comparedVersions, firstChanged, firstLate].find(index => index >= 0) ?? 0;
    $('clock-export').disabled = false;
    showPoint(slider.valueAsNumber);
  }

  function calculate(dataset = uploaded, version = exampleVersion) {
    const sample = version === 2 ? DataClock.revisionSample : DataClock.sample;
    return DataClock.report(dataset || sample(home, $('clock-delay').valueAsNumber),
      { candidate: $('clock-candidate').value, bps: $('clock-bps').valueAsNumber });
  }

  function useExample(version) {
    revision++;
    try {
      render(calculate(null, version));
      uploaded = null;
      exampleVersion = version;
      $('clock-delay').disabled = false;
      $('clock-reset').hidden = true;
      $('clock-revision-example').textContent = version === 2 ? '返回单版本样例' : '加载报价修订样例';
      $('clock-message').textContent = version === 2 ? '已加载含修订的合成样例。' : '已恢复合成样例。';
    } catch (error) { $('clock-message').textContent = error.message; }
  }

  for (const item of QuantStudy.candidates) $('clock-candidate').add(new Option(item.label, item.id));
  $('clock-candidate').value = DataClock.defaultConfig.candidate;
  $('clock-config').addEventListener('submit', event => {
    event.preventDefault();
    try {
      render(calculate());
      $('clock-message').textContent = '已按当前参数重算。';
    } catch (error) { $('clock-message').textContent = error.message; }
  });
  $('clock-slider').addEventListener('input', event => showPoint(event.target.valueAsNumber));
  $('clock-rolling-slider').addEventListener('input', event => showRollingPoint(event.target.valueAsNumber));
  $('clock-open').addEventListener('click', () => $('clock-file').click());
  $('clock-file').addEventListener('change', async event => {
    const file = event.target.files[0];
    event.target.value = '';
    if (!file) return;
    const request = ++revision;
    try {
      if (file.size > DataClock.maxBytes) throw Error(DataClock.sizeError);
      const { dataset, config } = DataClock.read(await file.text());
      if (request !== revision) return;
      const report = config ? DataClock.report(dataset, config) : calculate(dataset);
      render(report);
      $('clock-candidate').value = report.result.config.candidate;
      $('clock-bps').value = report.result.config.bps;
      uploaded = dataset;
      $('clock-delay').disabled = true;
      $('clock-reset').hidden = false;
      $('clock-message').textContent = '已使用文件中的开盘与可见时间。';
    } catch (error) {
      if (request === revision) $('clock-message').textContent = '打开失败 · ' + error.message;
    }
  });
  $('clock-reset').addEventListener('click', () => useExample(exampleVersion));
  $('clock-revision-example').addEventListener('click', () => useExample(exampleVersion === 1 ? 2 : 1));
  function saveFile(name, content, type) {
    const blob = new Blob([content], { type });
    const url = URL.createObjectURL(blob);
    const link = element('a');
    link.href = url;
    link.download = name;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  $('clock-export').addEventListener('click', () => saveFile(
    `砺算-数据时钟-${current.result.config.candidate}.json`, JSON.stringify(current, null, 2), 'application/json'));
  StudyResearchNotes.mount({ getReport: () => current, saveFile });
  render(calculate());
})();

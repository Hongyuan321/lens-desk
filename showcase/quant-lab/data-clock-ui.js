'use strict';
(() => {
  const $ = id => document.getElementById(id);
  const DataClock = StudyDataClock;
  const home = QuantStudy.defaultConfig.seed;
  const pct = value => (value * 100).toFixed(2) + '%';
  const position = value => value ? '多仓' : '现金';
  let uploaded = null;
  let current;
  let revision = 0;

  function element(tag, text) {
    const node = document.createElement(tag);
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function showPoint(index) {
    const row = current.result.evidence[index];
    $('clock-slider-title').textContent = `查看单期 · ${index + 1} / ${current.result.periods}`;
    $('clock-evidence-status').textContent = row.delayed ?
      '原定信号需要的价格晚于决策时点才可见。' : '原定的两条价格在决策时均可见。';
    const available = row.source === null ? '暂无完整可见价格对' :
      `${current.dataset.bars[row.source].marketAt} · 滞后 ${row.observedLag} 个开盘`;
    $('clock-evidence').replaceChildren(...[
      ['决策时间（UTC）', row.decisionAt],
      ['下次模拟成交（UTC）', row.openingAt],
      ['原定价格对最迟可见（UTC）', row.requiredAt],
      ['最近可见价格对的末端', available],
      ['最近价格对最迟可见（UTC）', row.sourceReadyAt || '尚无可见价格对'],
      ['三条对照的仓位', `乐观 ${position(row.marketPosition)} · 严格 ${position(row.strictPosition)} · 最近可见 ${position(row.asOfPosition)}`]
    ].map(([label, text]) => {
      const cell = element('div');
      cell.append(element('dt', label), element('dd', text));
      return cell;
    }));
  }

  function render(report) {
    current = report;
    const { compare, periods, delayed, usedOlder } = report.result;
    $('clock-source').textContent = `${report.dataset.label} · 检查 ${periods} 期 · ${delayed} 期信号未按时可见 · ${usedOlder} 期用了更早的价格对`;
    const table = element('table');
    const headers = table.createTHead().insertRow();
    for (const label of ['执行方式', '净收益', '最大回撤', '成交次数']) {
      const cell = element('th', label);
      cell.scope = 'col';
      headers.append(cell);
    }
    const body = table.createTBody();
    for (const [label, data] of [
      ['仅按行情时钟（乐观对照）', compare.marketClock],
      ['严格可见（缺信号持现金）', compare.strict],
      ['最近可见（保持回看长度）', compare.lastSeen]
    ]) {
      const row = body.insertRow();
      for (const value of [label, pct(data.net), pct(data.drawdown), data.fills]) row.insertCell().textContent = value;
    }
    $('clock-summary').replaceChildren(table);
    const training = element('table');
    const titles = training.createTHead().insertRow();
    for (const text of ['折', '选参时刻（UTC）', '原结算（UTC）', '原窗未发布', '原窗赢家', '可用窗结算（UTC）', '复算赢家']) {
      const cell = element('th', text);
      cell.scope = 'col';
      titles.append(cell);
    }
    const trainingRows = training.createTBody();
    for (const item of report.result.training) {
      const row = trainingRows.insertRow();
      for (const value of [item.fold, item.decisionAt, item.plannedSettlementAt, item.latePrices, item.originalWinner,
        item.eligibleSettlementAt ?? '无完整可用窗', item.eligibleWinner ?? '跳过']) row.insertCell().textContent = value;
    }
    $('clock-training').replaceChildren(report.result.training.length ?
      training : element('p', '当前价格条数不足以形成完整训练与测试窗口。'));
    const slider = $('clock-slider');
    slider.max = periods - 1;
    const firstChanged = report.result.evidence.findIndex(row => row.delayed &&
      (row.marketPosition !== row.strictPosition || row.marketPosition !== row.asOfPosition));
    slider.value = firstChanged >= 0 ? firstChanged : Math.max(0, report.result.evidence.findIndex(row => row.delayed));
    $('clock-export').disabled = false;
    showPoint(slider.valueAsNumber);
  }

  function calculate(dataset = uploaded) {
    return DataClock.report(dataset || DataClock.sample(home, $('clock-delay').valueAsNumber),
      { candidate: $('clock-candidate').value, bps: $('clock-bps').valueAsNumber });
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
  $('clock-open').addEventListener('click', () => $('clock-file').click());
  $('clock-file').addEventListener('change', async event => {
    const file = event.target.files[0];
    event.target.value = '';
    if (!file) return;
    const request = ++revision;
    try {
      if (file.size > DataClock.maxBytes) throw Error('价格文件不能超过 512 KB。');
      const tape = DataClock.decode(await file.text());
      if (request !== revision) return;
      render(calculate(tape));
      uploaded = tape;
      $('clock-delay').disabled = true;
      $('clock-reset').hidden = false;
      $('clock-message').textContent = '已使用文件中的开盘与可见时间。';
    } catch (error) {
      if (request === revision) $('clock-message').textContent = '打开失败 · ' + error.message;
    }
  });
  $('clock-reset').addEventListener('click', () => {
    revision++;
    try {
      render(calculate(null));
      uploaded = null;
      $('clock-delay').disabled = false;
      $('clock-reset').hidden = true;
      $('clock-message').textContent = '已恢复合成样例。';
    } catch (error) { $('clock-message').textContent = error.message; }
  });
  $('clock-export').addEventListener('click', () => {
    const blob = new Blob([JSON.stringify(current, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = element('a');
    link.href = url;
    link.download = `砺算-数据时钟-${current.result.config.candidate}.json`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  });
  render(calculate());
})();

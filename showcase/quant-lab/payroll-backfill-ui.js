'use strict';
(() => {
  const $ = id => document.getElementById(id);
  const signed = new Intl.NumberFormat('zh-CN', { signDisplay: 'exceptZero' });
  const button = $('payroll-backfill-run');
  const historyRun = $('payroll-history-run');
  const historyDownload = $('payroll-history-download');
  const guideRun = $('guide-run');
  const guideJune = $('guide-june');
  const download = $('payroll-backfill-download');
  const guideDownload = $('guide-download');
  const status = $('payroll-backfill-status');
  const guideStatus = $('guide-status');
  const windowPicker = $('payroll-backfill-window');
  const waitingPicker = $('payroll-waiting-days');
  const latencyValue = $('payroll-latency-value');
  const threshold = $('payroll-threshold-value');
  const curve = $('payroll-threshold-curve');
  const axisLabels = new Intl.NumberFormat('zh-CN');
  let snapshots, oldestSnapshot, result, history, waiting, latency, lagSweep, sweep, bounds;

  function renderWindow() {
    const report = windowPicker.value === 'oldest' ? history.windows[0] : result[windowPicker.value];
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

  function renderHistory(report) {
    history = report;
    const rows = $('payroll-history-rows');
    rows.replaceChildren();
    function addRow(label, changed, revised, total) {
      const row = rows.insertRow();
      const title = document.createElement('th');
      title.scope = 'row';
      title.textContent = label;
      row.append(title);
      row.insertCell().textContent = `${changed}／${total}（${(changed * 100 / total).toFixed(1)}%）`;
      row.insertCell().textContent = `${revised}／${total}`;
    }
    for (const window of report.windows) {
      addRow(`${window.sampleFrom} 至 ${window.sampleThrough}`, window.anyRuleChanged.length, window.valueChanged, window.rows.length);
    }
    addRow('三段合计', report.anyRuleChanged.length, report.valueChanged, report.total);
    $('payroll-history-table').hidden = false;
    const oldest = $('payroll-history-window');
    oldest.disabled = oldest.hidden = false;
    historyDownload.disabled = false;
  }

  function renderWaiting(report) {
    waiting = PayrollBackfill.waitingStudy(report);
    const rows = $('payroll-waiting-summary');
    rows.replaceChildren();
    for (const scenario of waiting.scenarios) {
      const row = rows.insertRow();
      const title = document.createElement('th');
      title.scope = 'row';
      title.textContent = scenario.days + ' 天';
      row.append(title);
      for (const count of scenario.byVersion) row.insertCell().textContent = count;
      row.insertCell().textContent = `${scenario.changed}／${waiting.total}`;
      row.insertCell().textContent = `${scenario.dateOnlyLeaks}／${waiting.total}`;
    }
    const selected = waitingPicker.value || String(waiting.scenarios.at(-1).days);
    waitingPicker.replaceChildren(...waiting.scenarios.map(scenario => new Option(scenario.days + ' 天', scenario.days)));
    waitingPicker.value = selected;
    renderWaitingRows();
    $('payroll-waiting-study').hidden = false;
  }

  function renderWaitingRows() {
    const scenario = waiting.scenarios.find(item => item.days === Number(waitingPicker.value));
    const labels = new Map(waiting.rules.map(rule => [rule.id, rule.label]));
    const rows = $('payroll-waiting-rows');
    rows.replaceChildren();
    $('payroll-date-only-status').textContent =
      `如果比较 UTC 日期并采用同一天最后一版，会提前读到 ${scenario.dateOnlyLeaks} 个月的版本，其中 ${scenario.dateOnlyDecisionChanges} 个月的判断也会被改写。`;
    const time = value => value.slice(0, 16).replace('T', ' ');
    for (const record of scenario.rows.filter(item => item.visible.stage < 3)) {
      const row = rows.insertRow();
      row.insertCell().textContent = record.month;
      row.insertCell().textContent = time(record.cutoff);
      for (const quote of [record.visible, record.reference]) {
        const link = document.createElement('a');
        link.className = 'text-link';
        link.href = quote.source;
        link.textContent = `第 ${quote.stage} 版 · ${signed.format(quote.value)}`;
        const cell = row.insertCell();
        cell.append(link);
        if (quote === record.reference) cell.append(' · ' + time(quote.publishedAt));
      }
      row.insertCell().textContent = record.differentRules.map(rule => labels.get(rule)).join('、') || '判断相同';
      const dateOnlyCell = row.insertCell();
      const leak = record.dateOnlyLeak;
      if (leak) {
        const link = document.createElement('a');
        link.href = leak.quote.source;
        link.className = 'text-link';
        link.textContent = `第 ${leak.quote.stage} 版 · ${signed.format(leak.quote.value)}`;
        dateOnlyCell.append(link, ` · 提前 ${leak.aheadMs / 60000} 分钟`);
      } else dateOnlyCell.textContent = '与时点选取相同';
      if (record.differentRules.length) row.className = 'macro-emphasis';
    }
  }

  function renderLatency(historyReport) {
    latency = PayrollBackfill.releaseDelayStudy(historyReport);
    lagSweep = PayrollBackfill.releaseLagSweep(historyReport);
    const rows = $('payroll-latency-summary');
    rows.replaceChildren();
    for (const scenario of latency.scenarios) {
      const row = rows.insertRow();
      const title = document.createElement('th');
      title.scope = 'row';
      title.textContent = scenario.collectionDelayMs / 1000 + ' 秒';
      row.append(title);
      row.insertCell().textContent = scenario.comparable + '／' + scenario.total;
      row.insertCell().textContent = scenario.flipped + '／' + scenario.comparable;
      row.insertCell().textContent = scenario.unavailable;
    }
    const longest = latency.scenarios.at(-1);
    $('payroll-latency-status').textContent = `延迟 120 秒时共 ${longest.flipped} 次版本判断翻转，涉及 ${longest.flippedMonths.length} 个统计月。`;
    const labels = new Map(latency.rules.map(rule => [rule.id, rule.label]));
    const cases = $('payroll-latency-cases');
    cases.replaceChildren();
    for (const incident of longest.cases) {
      const row = cases.insertRow();
      row.insertCell().textContent = incident.month;
      for (const version of [incident.published, incident.collected]) {
        const link = document.createElement('a');
        link.href = version.source;
        link.className = 'text-link';
        link.textContent = `第 ${version.stage} 版 · ${signed.format(version.value)}`;
        row.insertCell().append(link);
      }
      row.insertCell().textContent = incident.differentRules.map(rule => labels.get(rule)).join('、');
    }
    $('payroll-latency-study').hidden = false;
    renderLatencyThreshold();
  }

  function renderLatencyThreshold() {
    if (!lagSweep) return;
    const table = $('payroll-latency-threshold-table');
    const status = $('payroll-latency-threshold-status');
    if (!latencyValue.validity.valid) {
      status.textContent = '请输入范围内的整数岗位数。';
      table.hidden = true;
      return;
    }
    const band = PayrollBackfill.releaseLagThreshold(lagSweep, latencyValue.valueAsNumber);
    status.textContent = `延迟 120 秒时，${lagSweep.comparable} 个可比较时点有 ${band.changed} 次翻转，涉及 ${band.changedMonths} 个月。` +
      `同一组案例在 ${axisLabels.format(band.from)} 至 ${axisLabels.format(band.through)} 之间保持不变。`;
    const rows = $('payroll-latency-threshold-rows');
    rows.replaceChildren();
    for (const item of band.cases) {
      const row = rows.insertRow();
      row.insertCell().textContent = item.month;
      for (const version of [item.published, item.collected]) {
        const link = document.createElement('a');
        link.className = 'text-link';
        link.href = version.source;
        link.textContent = `第 ${version.stage} 版 · ${signed.format(version.value)}`;
        row.insertCell().append(link);
      }
    }
    table.hidden = !rows.rows.length;
  }

  function render(report) {
    result = report;
    sweep = PayrollBackfill.thresholdSweep(report);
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
    $('payroll-threshold-trace').hidden = false;
    download.disabled = guideDownload.disabled = false;
    guideJune.hidden = false;
    renderWindow();
    renderThreshold();
    status.textContent = '已复跑两段。切换逐月明细，再点日期即可打开该版的 BLS 原公告。';
    guideStatus.textContent = `复跑结果 · 前段改写 ${report.earlier.anyRuleChanged.length}／${report.earlier.rows.length}，后段 ${report.later.anyRuleChanged.length}／${report.later.rows.length} 个月。`;
  }

  function renderThreshold() {
    const message = $('payroll-threshold-status');
    const interval = $('payroll-threshold-interval');
    const table = $('payroll-threshold-table');
    const rows = $('payroll-threshold-rows');
    rows.replaceChildren();
    drawCurve();
    if (!threshold.validity.valid) {
      message.textContent = '请输入范围内的整数门槛。';
      interval.textContent = '';
      table.hidden = true;
      return;
    }
    const value = threshold.valueAsNumber;
    const trace = PayrollBackfill.thresholdTrace(result, value);
    const band = sweep.intervals.find(item => item.from <= value && value <= item.through);
    interval.textContent = band ? `门槛从 ${axisLabels.format(band.from)} 调到 ${axisLabels.format(band.through)} 个岗位，各月三版判断均保持当前状态。` :
      '当前门槛超出图示范围。';
    message.textContent = `前段第三版改写 ${trace.earlier.lasting} 个月、中途翻转后恢复 ${trace.earlier.restored} 个月。后段分别为 ${trace.later.lasting} 和 ${trace.later.restored} 个月。`;
    for (const [label, window] of [['前段', trace.earlier], ['后段', trace.later]]) {
      for (const affected of window.affected) {
        const row = rows.insertRow();
        row.insertCell().textContent = `${label} ${affected.month}`;
        for (const quote of affected.versions) {
          const link = document.createElement('a');
          link.href = quote.source;
          link.className = 'text-link';
          link.textContent = `${signed.format(quote.value)} · ${quote.passed ? '达标' : '未达标'}`;
          row.insertCell().append(link);
        }
        row.insertCell().textContent = affected.restored ? '中途翻转后恢复' : '第三版与首报不同';
      }
    }
    table.hidden = !rows.rows.length;
  }

  function drawCurve() {
    const width = curve.clientWidth;
    const height = curve.clientHeight;
    if (!sweep || !width || !height) return;
    const scale = window.devicePixelRatio || 1;
    curve.width = Math.round(width * scale);
    curve.height = Math.round(height * scale);
    const ctx = curve.getContext('2d');
    ctx.scale(scale, scale);
    const left = 25, right = width - 19, top = 12, bottom = height - 27;
    bounds = { left, right };
    const total = state => state.lasting + state.restored;
    const maximum = Math.max(1, ...sweep.intervals.flatMap(item => [total(item.earlier), total(item.later)]));
    const x = value => left + (value - sweep.from) / (sweep.through - sweep.from || 1) * (right - left);
    const y = count => bottom - count / maximum * (bottom - top);
    const ticks = [...new Set([0, Math.floor(maximum / 2), maximum])];
    ctx.font = '11px system-ui';
    ctx.fillStyle = '#abb5c5';
    ctx.strokeStyle = '#343d4e';
    ctx.textAlign = 'right';
    for (const tick of ticks) {
      ctx.fillText(String(tick), left - 6, y(tick) + 4);
      ctx.beginPath();
      ctx.moveTo(left, y(tick));
      ctx.lineTo(right, y(tick));
      ctx.stroke();
    }
    ctx.textAlign = 'left';
    ctx.fillText(axisLabels.format(sweep.from), left, height - 8);
    ctx.textAlign = 'right';
    ctx.fillText(axisLabels.format(sweep.through), right, height - 8);
    const value = threshold.valueAsNumber;
    if (threshold.validity.valid && value >= sweep.from && value <= sweep.through) {
      ctx.strokeStyle = '#abb5c5';
      ctx.setLineDash([4, 4]);
      ctx.beginPath();
      ctx.moveTo(x(value), top);
      ctx.lineTo(x(value), bottom);
      ctx.stroke();
      ctx.setLineDash([]);
    }
    ctx.lineWidth = 2;
    for (const [key, color] of [['earlier', '#80bee9'], ['later', '#cde986']]) {
      ctx.strokeStyle = color;
      ctx.beginPath();
      ctx.moveTo(left, y(total(sweep.intervals[0][key])));
      sweep.intervals.forEach((item, index) => {
        const level = y(total(item[key]));
        ctx.lineTo(x(item.from), level);
        ctx.lineTo(x(sweep.intervals[index + 1]?.from ?? sweep.through), level);
      });
      ctx.stroke();
    }
  }

  async function loadSnapshot(file) {
    const response = await fetch(file);
    if (!response.ok) throw Error('读取快照失败，可以从仓库下载后用命令行复算。');
    return response.json();
  }

  async function replay(withHistory = false) {
    button.disabled = guideRun.disabled = historyRun.disabled = true;
    status.textContent = guideStatus.textContent = '读取官方公告快照并复算。';
    try {
      const data = snapshots ?? await Promise.all(['payroll-vintages-earlier.json', 'payroll-vintages.json'].map(loadSnapshot));
      render(PayrollBackfill.compare(...data));
      snapshots = data;
      if (withHistory) {
        const oldest = oldestSnapshot ?? await loadSnapshot('payroll-vintages-2022.json');
        const historyReport = PayrollBackfill.history([oldest, ...data]);
        renderHistory(historyReport);
        renderWaiting(historyReport);
        renderLatency(historyReport);
        oldestSnapshot = oldest;
        status.textContent = '三段复跑完成。可以切换到任意窗口核对三版公告。';
      }
    } catch (error) {
      status.textContent = error.message;
      if (!result) guideStatus.textContent = error.message;
    } finally { button.disabled = guideRun.disabled = historyRun.disabled = false; }
  }

  function downloadEvidence(report, name) {
    const file = new Blob([JSON.stringify(report, null, 2) + '\n'], { type: 'application/json' });
    const link = document.createElement('a');
    link.href = URL.createObjectURL(file);
    link.download = name;
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  }

  windowPicker.addEventListener('change', renderWindow);
  waitingPicker.addEventListener('change', renderWaitingRows);
  latencyValue.addEventListener('input', renderLatencyThreshold);
  threshold.addEventListener('input', renderThreshold);
  new ResizeObserver(drawCurve).observe(curve);
  curve.addEventListener('click', event => {
    if (!bounds || bounds.right <= bounds.left) return;
    const fraction = Math.min(1, Math.max(0, (event.offsetX - bounds.left) / (bounds.right - bounds.left)));
    threshold.value = Math.round(sweep.from + fraction * (sweep.through - sweep.from));
    renderThreshold();
  });
  button.addEventListener('click', () => replay());
  guideRun.addEventListener('click', () => replay());
  historyRun.addEventListener('click', () => replay(true));
  guideJune.addEventListener('click', () => {
    windowPicker.value = 'later';
    renderWindow();
    const target = $('payroll-month-2025-06');
    target.scrollIntoView({ block: 'center', inline: 'nearest' });
    target.focus({ preventScroll: true });
  });
  const downloadComparison = () => downloadEvidence(result, 'payroll-window-comparison.json');
  download.addEventListener('click', downloadComparison);
  guideDownload.addEventListener('click', downloadComparison);
  historyDownload.addEventListener('click', () => downloadEvidence(history, 'payroll-window-history.json'));
  $('payroll-waiting-download').addEventListener('click', () => downloadEvidence(waiting, 'payroll-waiting-study.json'));
  $('payroll-latency-download').addEventListener('click', () => downloadEvidence(latency, 'payroll-release-delay.json'));
  $('payroll-latency-sweep-export').addEventListener('click', () => downloadEvidence(lagSweep, 'payroll-release-lag-sweep.json'));

  async function openLinkedLatency() {
    if (location.hash !== '#payroll-latency-study') return;
    const panel = $('payroll-latency-study');
    if (panel.hidden && !historyRun.disabled) await replay(true);
    if (!panel.hidden && location.hash === '#payroll-latency-study') {
      panel.open = true;
      panel.scrollIntoView();
    }
  }
  openLinkedLatency();
  window.addEventListener('hashchange', openLinkedLatency);
})();

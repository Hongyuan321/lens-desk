'use strict';
(() => {
  const $ = id => document.getElementById(id);
  const cutoff = $('macro-cutoff');
  const month = $('macro-month');
  const threshold = $('macro-threshold');
  const status = $('macro-status');
  const share = $('macro-share');
  const seal = $('macro-seal');
  const receiptStatus = $('macro-receipt-status');
  const verifyStatus = $('macro-verify-status');
  const receiptPreview = $('macro-receipt-preview');
  const shareBox = $('macro-link-box');
  const shareStatus = $('macro-link-status');
  const arrivalPicker = $('macro-arrival-log');
  const checkpoint = $('macro-arrival-checkpoint');
  const arrivalStatus = $('macro-arrival-status');
  const arrivalExport = $('macro-arrival-export');
  const arrivalSeal = $('macro-arrival-seal');
  const arrivalShare = $('macro-arrival-share');
  const arrivalLinkStatus = $('macro-arrival-link-status');
  const arrivalDetails = $('macro-arrival');
  const durationDetails = $('macro-arrival-intervals');
  const durationExport = $('macro-arrival-interval-download');
  const freshnessDetails = $('macro-arrival-freshness');
  const channelDetails = $('macro-arrival-channels');
  const channelCheckpoint = $('macro-channel-checkpoint');
  const channelStatus = $('macro-channel-status');
  const channelDownload = $('macro-channel-export');
  const channelShare = $('macro-channel-share');
  const channelLinkStatus = $('macro-channel-link-status');
  const channelPolicyDetails = $('macro-channel-policy');
  const arrivalLogs = new Map();
  const signed = new Intl.NumberFormat('zh-CN', { signDisplay: 'exceptZero' });
  const intervals = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 3 });
  let sample, dataset, active, sealing = false;
  let revision = 0;
  let verification = 0;
  let view = 0;
  let arrivalReport, arrivalTimeline, arrivalFreshness, arrivalRead = 0;
  let channels, channelReport, channelPolicyReport;

  function snapshotHash(payroll, at) {
    return StudyReceipt.digest({ payroll, official: OfficialMacroEvents.snapshotFor(at) });
  }

  function sourceLink(version, label = version.id) {
    const link = document.createElement('a');
    link.className = 'text-link';
    link.href = version.url ?? version.source;
    link.textContent = label;
    return link;
  }

  function describe(row) {
    if (!row.asOf) return '当时尚未发布';
    if (row.passedAsOf === row.passedLatest) return row.passedAsOf ? '均达标' : '均未达标';
    return row.passedAsOf ? '达标 → 未达标' : '未达标 → 达标';
  }

  function officialValue(event) {
    if (event.kind === 'fomc') {
      const range = event.targetPct.map(value => value.toFixed(2)).join('–') + '%';
      const change = event.changeBps ? signed.format(event.changeBps) + ' 基点' : '区间维持';
      return `${range}（${change}）`;
    }
    return cpiValue(event);
  }

  function cpiValue({ monthlyPct, annualPct }) {
    return `环比 ${signed.format(monthlyPct)}% · 同比 ${annualPct === null ? '缺报' : signed.format(annualPct) + '%'}`;
  }

  function releaseUnit(key) {
    if (key === 'fomc') return ' 基点';
    return key.startsWith('payroll-') ? ' 个岗位' : '%';
  }

  function fillEventRows(rows, comparisons) {
    rows.replaceChildren();
    for (const comparison of comparisons) {
      const row = rows.insertRow();
      const name = row.insertCell();
      name.textContent = comparison.kind === 'cpi' ? 'CPI-U 总体' : '联邦基金利率目标区间';
      if (comparison.asOf?.core || comparison.latest?.core) {
        name.append(document.createElement('br'), '核心 CPI（除食品和能源）');
      }
      for (const event of [comparison.asOf, comparison.latest]) {
        const cell = row.insertCell();
        if (!event) {
          cell.textContent = '此快照在该时点前无记录';
          continue;
        }
        cell.append(event.label + ' · ' + officialValue(event), ' · ',
          sourceLink({ source: event.source }, event.sourceLabel ?? '原公告'));
        if (event.releaseId) cell.append(' · ' + event.releaseId);
        if (event.sourceArchive) cell.append(' · ', sourceLink({ source: event.sourceArchive }, '官方归档目录'));
        if (event.missingSource) cell.append(' · ', sourceLink({ source: event.missingSource }, '缺报说明'));
        if (event.effectiveDate) cell.append(` · ${event.effectiveDate} 实施`);
        if (event.effectiveSource) cell.append(' · ', sourceLink({ source: event.effectiveSource }, '实施文件'));
        if (event.core) cell.append(document.createElement('br'), '核心 · ' + cpiValue(event.core));
      }
    }
  }

  function renderEvents(evidence) {
    $('macro-coverage').textContent = evidence.coverage ?
      `研究时段 · ${evidence.coverage.label}。仅显示已收录的公告。` : '这个截止时间不在已收录的 CPI 与利率研究时段内。';
    fillEventRows($('macro-event-rows'), evidence.compare);
    $('macro-event-table').hidden = false;
    const labels = { 'schedule-only': '仅核实到发布日程', visible: '当时可见', 'after-cutoff': '随后公布' };
    $('macro-event-timeline').replaceChildren(...evidence.timeline.map(event => {
      const item = document.createElement('li');
      item.append(`${event.at.slice(0, 16).replace('T', ' ')} UTC · ${event.label} · ${labels[event.status]} · `,
        sourceLink(event, event.scheduled ? '官方日程' : event.sourceLabel ?? '原公告'));
      return item;
    }));
  }

  function renderArrival() {
    arrivalReport = null;
    arrivalTimeline = null;
    arrivalFreshness = null;
    durationDetails.hidden = durationExport.disabled = true;
    freshnessDetails.hidden = true;
    arrivalShare.disabled = arrivalSeal.disabled = arrivalExport.disabled = true;
    $('macro-arrival-table').hidden = $('macro-arrival-evidence').hidden = true;
    const log = arrivalLogs.get(arrivalPicker.value);
    checkpoint.value = log?.checkpoints.some(item => item.cutoff === cutoff.value) ? cutoff.value : '';
    if (!log || !active) return;
    try {
      arrivalReport = MacroArrival.compare(dataset, log, { cutoff: active.cutoff, threshold: active.threshold });
    } catch (error) {
      arrivalStatus.textContent = '采集对照无法运行 · ' + error.message;
      return;
    }
    const { summary, rows, observations, unmatched } = arrivalReport;
    const mode = log.mode === 'observed' ? '实际采集台账' : '假设情景';
    arrivalStatus.textContent = `${mode} · ${summary.flipped}／${summary.comparable} 项可比较判断翻转，${summary.unknown} 项信息不足，${summary.notPublished} 项未发布或无快照覆盖。` +
      (unmatched.length ? `当前快照没有匹配到 ${unmatched.length} 条采集记录。` : '');
    const names = { flipped: '判断翻转', 'same-judgment': '版本不同，判断相同', 'same-release': '版本与判断相同',
      unknown: '信息不足', 'not-published': '未发布或无覆盖' };
    const table = $('macro-arrival-rows');
    table.replaceChildren();
    for (const item of rows) {
      const row = table.insertRow();
      const heading = document.createElement('th');
      heading.scope = 'row';
      heading.textContent = item.label + ' · ' + item.rule;
      row.append(heading);
      const unit = releaseUnit(item.key);
      for (const version of [item.byPublication, item.byCollection]) {
        const cell = row.insertCell();
        if (!version) cell.textContent = '该时点无可用记录';
        else {
          const value = version.value === null ? '缺读数' : signed.format(version.value) + unit;
          const outcome = version.judgment === null ? '' : version.judgment ? '（是）' : '（否）';
          cell.append(value + outcome + ' · ', sourceLink(version, version.id));
        }
      }
      const result = row.insertCell();
      result.textContent = names[item.status];
      if (item.collection === 'later') result.append(' · 最新公告稍后采到');
      if (item.collection === 'no-record') result.append(' · 最新公告无采集记录');
      if (item.status === 'flipped') result.className = 'macro-emphasis';
    }
    const history = $('macro-arrival-observations');
    history.replaceChildren();
    for (const item of observations) {
      const row = history.insertRow();
      row.insertCell().append(sourceLink(item));
      row.insertCell().textContent = item.publishedAt;
      row.insertCell().textContent = item.collectedAt;
      row.insertCell().textContent = `${intervals.format(item.delayMs / 1000)} 秒`;
    }
    $('macro-arrival-table').hidden = false;
    $('macro-arrival-evidence').hidden = observations.length === 0;
    arrivalExport.disabled = false;
    arrivalSeal.disabled = sealing;
    arrivalShare.disabled = dataset !== sample || arrivalPicker.value === 'imported';
    durationDetails.hidden = !Object.hasOwn(MacroArrival.timelineExamples, arrivalPicker.value);
    freshnessDetails.hidden = false;
    renderArrivalTimeline();
    renderFreshness();
  }

  function renderArrivalTimeline() {
    if (!durationDetails.open || durationDetails.hidden || !arrivalReport) return;
    const log = arrivalLogs.get(arrivalPicker.value);
    const range = MacroArrival.timelineExamples[arrivalPicker.value];
    const { threshold } = arrivalReport;
    arrivalTimeline = MacroArrival.timeline(dataset, log, { ...range, threshold });
    const seconds = value => intervals.format(value / 1000) + ' 秒';
    $('macro-arrival-interval-status').textContent =
      `从开始到结束共 ${seconds(arrivalTimeline.durationMs)}。其中至少一项判断翻转的时间合计 ${seconds(arrivalTimeline.anyFlipMs)}。每段包含开始时点，结束时点归下一段。`;
    const rows = $('macro-arrival-interval-rows');
    rows.replaceChildren();
    for (const item of arrivalTimeline.intervals) {
      const row = rows.insertRow();
      row.insertCell().textContent = item.from;
      row.insertCell().textContent = item.until;
      row.insertCell().textContent = seconds(item.durationMs);
      row.insertCell().textContent = item.flipped.map(check => check.label).join('、') ||
        (item.summary.unknown ? '有信息不足的判断' : '无翻转');
    }
    durationExport.disabled = false;
  }

  function renderFreshness() {
    if (!freshnessDetails.open || !arrivalReport) return;
    arrivalFreshness = MacroArrival.freshness(arrivalReport);
    const rows = $('macro-arrival-freshness-rows');
    rows.replaceChildren();
    for (const policy of arrivalFreshness.policies) {
      const row = rows.insertRow();
      const title = document.createElement('th');
      title.scope = 'row';
      title.textContent = policy.maxAgeDays === null ? '沿用最新已采版本' : `最多 ${policy.maxAgeDays} 天`;
      row.append(title);
      const { comparable, flipped, stale, unknown, notPublished } = policy.summary;
      for (const count of [comparable, flipped, stale, unknown + notPublished]) row.insertCell().textContent = count;
    }
  }

  function adjustArrival() {
    arrivalLinkStatus.textContent = '';
    const log = arrivalLogs.get(arrivalPicker.value);
    checkpoint.replaceChildren(new Option('选择时点', ''), ...(log?.checkpoints ?? []).map(item => new Option(item.label, item.cutoff)));
    checkpoint.disabled = !log?.checkpoints.length || !dataset;
    renderArrival();
  }

  function renderChannels() {
    channelReport = null;
    channelPolicyReport = null;
    channelPolicyDetails.hidden = true;
    channelShare.disabled = channelDownload.disabled = true;
    $('macro-channel-table').hidden = true;
    if (!active || !channels || !channelDetails.open) return;
    channelCheckpoint.value = channels.checkpoints.some(item => item.cutoff === active.cutoff) ? active.cutoff : '';
    try {
      channelReport = MacroArrival.compareChannels(dataset, channels.left, channels.right, {
        cutoff: active.cutoff, threshold: active.threshold
      });
    } catch (error) {
      channelStatus.textContent = '渠道对照无法运行 · ' + error.message;
      return;
    }
    const { comparable, flipped, unknown } = channelReport.summary;
    channelStatus.textContent = `两个实际归档台账 · ${flipped}／${comparable} 项可比判断不同，${unknown} 项信息不足。`;
    const rows = $('macro-channel-rows');
    rows.replaceChildren();
    for (const item of channelReport.rows.filter(row => row.left || row.right)) {
      const row = rows.insertRow();
      row.insertCell().textContent = item.label + ' · ' + item.rule;
      for (const side of [item.left, item.right]) {
        const cell = row.insertCell();
        if (!side) cell.textContent = '没有该时点可用的版本';
        else cell.append(`${side.label} · ${side.value === null ? '缺读数' : signed.format(side.value) + releaseUnit(item.key)} · `,
          sourceLink({ source: side.observedSource }, '采集来源'));
      }
      const outcome = row.insertCell();
      outcome.textContent = { flipped: '判断不同', 'same-judgment': '版本不同，判断相同', 'same-release': '版本相同',
        unknown: '信息不足' }[item.status];
      if (item.status === 'flipped') outcome.className = 'macro-emphasis';
    }
    $('macro-channel-table').hidden = !rows.rows.length;
    channelDownload.disabled = false;
    channelShare.disabled = dataset !== sample;
    channelPolicyDetails.hidden = false;
    renderChannelPolicies();
  }

  function renderChannelPolicies() {
    if (!channelPolicyDetails.open || !channelReport) return;
    const { cutoff, threshold } = channelReport;
    channelPolicyReport = MacroArrival.channelPolicies(dataset, channels.left, channels.right, { cutoff, threshold });
    const rows = $('macro-channel-policy-rows');
    rows.replaceChildren();
    for (const policy of channelPolicyReport.policies) {
      const row = rows.insertRow();
      row.insertCell().textContent = policy.label;
      const cpi = policy.result.rows.find(item => item.key === 'cpi')?.byCollection;
      const readout = row.insertCell();
      if (cpi) readout.append(`${cpi.label} · ${signed.format(cpi.value)}% · `, sourceLink(cpi, '原公告'));
      else readout.textContent = '无可用版本';
      const { comparable, flipped, unknown } = policy.result.summary;
      row.insertCell().textContent = `${flipped}／${comparable} 项判断不同，${unknown} 项信息不足`;
    }
  }

  function selectCutoff(at) {
    if (!Array.from(cutoff.options).some(option => option.value === at)) cutoff.add(new Option(at + ' · 自定义', at));
    cutoff.value = at;
  }

  function render() {
    if (!dataset) return;
    view++;
    shareBox.hidden = true;
    shareStatus.textContent = '';
    share.disabled = dataset !== sample || !threshold.validity.valid;
    seal.disabled = sealing || !threshold.validity.valid;
    const officialEvents = OfficialMacroEvents.atCutoff(cutoff.value);
    renderEvents(officialEvents);
    if (!threshold.validity.valid) {
      active = null;
      $('macro-export').disabled = true;
      $('macro-table').hidden = true;
      $('macro-versions').replaceChildren();
      status.textContent = '请填写范围内的整数门槛。';
      renderArrival();
      renderChannels();
      return;
    }
    active = { ...PayrollClock.report(dataset, { cutoff: cutoff.value, threshold: threshold.valueAsNumber }), officialEvents };
    renderArrival();
    renderChannels();
    $('macro-export').disabled = false;
    const firstMonth = active.rows[0].month;
    const beforePayrollCoverage = firstMonth > active.cutoff.slice(0, 7);
    $('macro-table').hidden = beforePayrollCoverage;
    if (beforePayrollCoverage) {
      $('macro-versions').replaceChildren();
      status.textContent = `非农就业快照从 ${firstMonth} 开始，这个时点的非农数据未收录。`;
      return;
    }
    const rows = $('macro-rows');
    rows.replaceChildren();
    for (const record of active.rows) {
      const row = rows.insertRow();
      row.insertCell().textContent = record.month;
      for (const version of [record.asOf, record.latest]) {
        const cell = row.insertCell();
        if (version) cell.append(signed.format(version.value), ' · ', sourceLink(version));
        else cell.textContent = '待发布';
      }
      const result = row.insertCell();
      result.textContent = describe(record);
      if (record.asOf && record.passedAsOf !== record.passedLatest) result.className = 'macro-emphasis';
    }
    const picked = active.rows.find(row => row.month === month.value);
    $('macro-versions').replaceChildren(...picked.versions.map(version => {
      const item = document.createElement('li');
      const visibility = version.publishedAt <= active.cutoff ? '当时已发布' : '之后发布';
      item.append(`${version.publishedAt.replace('T', ' ')} · ${signed.format(version.value)} · ${visibility} · `, sourceLink(version));
      return item;
    }));
    status.textContent = `${active.changed} 个当时已有数据的月份因后续修订改变门槛判断。`;
  }

  function restoreLink() {
    const query = new URLSearchParams(location.search);
    if (!['at', 'jobs', 'month'].some(key => query.has(key))) return true;
    const at = query.get('at') ?? cutoff.value;
    const jobs = query.get('jobs') ?? threshold.value;
    const selected = query.get('month') ?? month.value;
    const has = (control, value) => Array.from(control.options).some(option => option.value === value);
    const savedThreshold = Number(jobs);
    if (!MacroArrival.iso(at) || !/^-?\d+$/.test(jobs) || !Number.isSafeInteger(savedThreshold) ||
        savedThreshold < Number(threshold.min) || savedThreshold > Number(threshold.max) || !has(month, selected)) {
      return false;
    }
    selectCutoff(at);
    threshold.value = jobs;
    month.value = selected;
    return true;
  }

  async function checkLinkedSnapshot() {
    const expected = new URLSearchParams(location.search).get('snapshot');
    if (expected === null || !active) return;
    const checkedView = view;
    try {
      if (!/^[0-9a-f]{64}$/.test(expected)) throw Error('链接中的快照摘要格式有误。');
      const current = await snapshotHash(dataset, active.cutoff);
      if (checkedView === view) shareStatus.textContent = current === expected ?
        '已恢复回放参数，快照与链接一致。' :
        '已恢复回放参数。仓库快照与链接发布时不同，原结果可通过当时下载的回执重算。';
    } catch (error) {
      if (checkedView === view) shareStatus.textContent = '已恢复回放参数。' + error.message;
    }
  }

  async function checkLinkedLedger(source, resultStatus, stillSelected = () => true) {
    const expected = new URLSearchParams(location.search).get('ledger');
    if (expected === null || !source) return;
    try {
      if (!/^[0-9a-f]{64}$/.test(expected)) throw Error('台账摘要格式有误。');
      const matches = await StudyReceipt.digest(source) === expected;
      if (stillSelected()) resultStatus.textContent = matches ? '台账与分享链接一致。' :
        '台账已更新。该链接使用当前台账，当时的结果可从原回执或下载证据复查。';
    } catch (error) { if (stillSelected()) resultStatus.textContent = error.message; }
  }

  function use(data, useLinkedState = false) {
    const { releases, histories } = PayrollClock.compile(data);
    const events = new Map(OfficialMacroEvents.events.map(event => [event.at, event.label + (event.scheduled ? '（仅日程）' : '')]));
    for (const item of releases) events.set(item.publishedAt, item.month + ' 非农');
    const newCutoffs = Array.from(events).sort(([a], [b]) => a.localeCompare(b)).flatMap(([at, label]) => {
      const before = new Date(Date.parse(at) - 1).toISOString();
      return [new Option(`${at.slice(0, 10)} ${label}前 1 毫秒`, before),
        new Option(`${at.slice(0, 10)} ${label} · ${at.slice(11, 16)}`, at)];
    });
    cutoff.replaceChildren(...newCutoffs);
    cutoff.value = (releases.at(-2) ?? releases[0]).publishedAt;
    month.replaceChildren(...Array.from(histories.keys(), key => new Option(key, key)));
    month.value = (releases.at(-3) ?? releases[0]).month;
    dataset = data;
    cutoff.disabled = month.disabled = false;
    $('macro-reset').hidden = !sample || data === sample;
    $('macro-source').textContent = `CPI 与利率公告核验于 2026-12-10。非农使用${data === sample ? '仓库' : '导入'}快照，截至 ${releases.at(-1).publishedAt.slice(0, 10)} 公告，共 ${releases.length} 期。`;
    const validLink = !useLinkedState || restoreLink();
    render();
    checkpoint.disabled = !arrivalLogs.get(arrivalPicker.value)?.checkpoints.length;
    channelCheckpoint.disabled = !channels;
    if (!validLink) shareStatus.textContent = '该链接的回放参数不可用，已恢复默认值。';
    else if (useLinkedState) checkLinkedSnapshot();
  }

  cutoff.addEventListener('change', render);
  month.addEventListener('change', render);
  threshold.addEventListener('input', render);
  for (const [label, value] of OfficialMacroEvents.presets) {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = label;
    button.addEventListener('click', () => {
      if (!dataset) return;
      cutoff.value = value;
      render();
    });
    $('macro-presets').append(button);
  }
  $('macro-import').addEventListener('click', () => $('macro-file').click());
  $('macro-file').addEventListener('change', async event => {
    const [file] = event.target.files;
    event.target.value = '';
    if (!file) return;
    const request = ++revision;
    try {
      if (file.size > 512 * 1024) throw Error('文件超过 512 KB。');
      const data = JSON.parse((await file.text()).replace(/^\uFEFF/, ''));
      if (request === revision) use(data);
    } catch (error) {
      if (request === revision) status.textContent = '打开失败 · ' + error.message;
    }
  });
  $('macro-reset').addEventListener('click', () => { revision++; use(sample); });
  arrivalPicker.addEventListener('change', adjustArrival);
  durationDetails.addEventListener('toggle', renderArrivalTimeline);
  freshnessDetails.addEventListener('toggle', renderFreshness);
  channelDetails.addEventListener('toggle', renderChannels);
  channelPolicyDetails.addEventListener('toggle', renderChannelPolicies);
  channelCheckpoint.addEventListener('change', () => {
    if (!dataset || !channelCheckpoint.value) return;
    selectCutoff(channelCheckpoint.value);
    render();
  });
  checkpoint.addEventListener('change', () => {
    if (!dataset || !checkpoint.value) return;
    selectCutoff(checkpoint.value);
    render();
  });
  const arrivalInput = $('macro-arrival-file');
  $('macro-arrival-import').addEventListener('click', () => arrivalInput.click());
  arrivalInput.addEventListener('change', async () => {
    const [file] = arrivalInput.files;
    arrivalInput.value = '';
    if (!file) return;
    const request = ++arrivalRead;
    try {
      if (file.size > MacroArrival.maxBytes) throw Error('采集台账不能超过 512 KB。');
      const log = MacroArrival.validate(JSON.parse((await file.text()).replace(/^\uFEFF/, '')));
      if (request !== arrivalRead) return;
      if (active) MacroArrival.compare(dataset, log, { cutoff: active.cutoff, threshold: active.threshold });
      if (!arrivalLogs.has('imported')) arrivalPicker.add(new Option('导入的台账', 'imported'));
      arrivalLogs.set('imported', log);
      arrivalPicker.value = 'imported';
      arrivalPicker.disabled = false;
      adjustArrival();
    } catch (error) {
      if (request === arrivalRead) arrivalStatus.textContent = '打开台账失败 · ' + error.message;
    }
  });
  async function copyReplay({ anchor = 'macro-clock', resultStatus = shareStatus, ledger, arrival } = {}) {
    if (!active || dataset !== sample) return;
    const sharedView = ++view;
    const stillSelected = () => sharedView === view && (!arrival ||
      (arrivalPicker.value === arrival && arrivalLogs.get(arrival) === ledger));
    const url = new URL(location.href);
    const params = new URLSearchParams({ at: active.cutoff, jobs: active.threshold, month: month.value });
    if (arrival) params.set('arrival', arrival);
    try {
      params.set('snapshot', await snapshotHash(sample, active.cutoff));
      if (ledger) params.set('ledger', await StudyReceipt.digest(ledger));
    }
    catch { /* The state link still works when SHA-256 is unavailable. */ }
    if (!stillSelected()) return;
    url.search = params.toString();
    url.hash = anchor;
    const field = $('macro-share-url');
    field.value = url.href;
    shareBox.hidden = false;
    try {
      await navigator.clipboard.writeText(field.value);
      if (stillSelected()) resultStatus.textContent = params.has('snapshot') ?
        '已复制回放参数与快照摘要。' : '已复制回放参数。当前环境无法计算快照摘要。';
    } catch {
      if (stillSelected()) {
        field.focus();
        field.select();
        resultStatus.textContent = params.has('snapshot') ? '可以手动复制回放链接。' : '可以手动复制回放链接。当前环境无法计算快照摘要。';
      }
    }
  }
  share.addEventListener('click', () => copyReplay());
  arrivalShare.addEventListener('click', () => copyReplay({ anchor: 'macro-arrival', resultStatus: arrivalLinkStatus,
    ledger: arrivalLogs.get(arrivalPicker.value), arrival: arrivalPicker.value }));
  channelShare.addEventListener('click', () => copyReplay({ anchor: 'macro-arrival-channels',
    resultStatus: channelLinkStatus, ledger: channels }));
  function saveEvidence(filename, data) {
    const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2) + '\n'], { type: 'application/json' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  arrivalExport.addEventListener('click', () => {
    if (arrivalReport) saveEvidence('macro-arrival-' + arrivalReport.cutoff.slice(0, 10) + '.json', arrivalReport);
  });
  durationExport.addEventListener('click', () => {
    if (arrivalTimeline) saveEvidence('macro-arrival-timeline-' + arrivalTimeline.mode + '.json', arrivalTimeline);
  });
  $('macro-arrival-freshness-export').addEventListener('click', () => {
    if (arrivalFreshness) saveEvidence('macro-arrival-freshness.json', arrivalFreshness);
  });
  channelDownload.addEventListener('click', () => {
    if (channelReport) saveEvidence('macro-channel-comparison.json', channelReport);
  });
  $('macro-channel-policy-export').addEventListener('click', () => {
    if (channelPolicyReport) saveEvidence('macro-channel-policies.json', channelPolicyReport);
  });
  $('macro-export').addEventListener('click', () => saveEvidence(`bls-replay-${active.cutoff.slice(0, 10)}.json`, active));
  async function downloadReceipt(log) {
    if (!active || sealing) return;
    const { cutoff, threshold: chosenThreshold } = active;
    sealing = seal.disabled = arrivalSeal.disabled = true;
    const progress = log ? arrivalStatus : receiptStatus;
    progress.textContent = log ? '正在封存官方快照、采集台账与回放结果。' : '正在封存官方快照与回放结果。';
    try {
      const report = await MacroReceipt.seal(dataset, { cutoff, threshold: chosenThreshold }, log);
      const prefix = log ? 'macro-arrival-receipt-' : 'macro-receipt-';
      saveEvidence(prefix + cutoff.slice(0, 10) + '.json', report);
      progress.textContent = `回执已下载 · SHA-256 ${report.sha256.slice(0, 12)}…`;
    } catch (error) { progress.textContent = error.message; }
    finally {
      sealing = false;
      seal.disabled = !active;
      arrivalSeal.disabled = !arrivalReport;
    }
  }
  seal.addEventListener('click', () => downloadReceipt());
  arrivalSeal.addEventListener('click', () => downloadReceipt(arrivalLogs.get(arrivalPicker.value)));
  const receiptInput = $('macro-receipt-file');

  function showReceipt(result) {
    const { coverage, compare } = result.officialEvents;
    $('macro-receipt-coverage').textContent = coverage ?
      `${coverage.label} · 读数取自这份回执保存的快照。` : '回执的截止时点没有收录 CPI 和利率公告。';
    fillEventRows($('macro-receipt-event-rows'), compare);
    $('macro-receipt-payroll').textContent = `非农门槛 ${result.threshold.toLocaleString('zh-CN')} 个岗位 · ${result.changed} 个月被后续修订改写判断`;
    const collection = $('macro-receipt-collection');
    collection.hidden = !result.collection;
    if (result.collection) {
      const { summary, mode } = result.collection;
      collection.textContent = `双时钟 · ${mode === 'observed' ? '实际采集台账' : '假设情景'} · ${summary.flipped}／${summary.comparable} 项翻转，${summary.unknown} 项信息不足`;
    }
    $('macro-receipt-flips').replaceChildren(...result.rows
      .filter(row => row.asOf && row.passedAsOf !== row.passedLatest)
      .map(row => {
        const item = document.createElement('li');
        item.append(`${row.month} · ${describe(row)} · `,
          sourceLink(row.asOf, signed.format(row.asOf.value) + '（当时已知）'), ' → ',
          sourceLink(row.latest, signed.format(row.latest.value) + '（快照最新）'));
        return item;
      }));
    receiptPreview.hidden = false;
  }

  $('macro-verify').addEventListener('click', () => receiptInput.click());
  receiptInput.addEventListener('change', async event => {
    const [file] = event.target.files;
    event.target.value = '';
    if (!file) return;
    const request = ++verification;
    receiptPreview.hidden = true;
    receiptPreview.open = false;
    verifyStatus.textContent = '正在从回执保存的原始快照重算。';
    try {
      if (file.size > MacroReceipt.maxBytes) throw Error('回执不能超过 2 MB。');
      const raw = (await file.text()).replace(/^\uFEFF/, '');
      const receipt = JSON.parse(raw);
      const checked = await MacroReceipt.verify(receipt);
      if (request === verification) {
        showReceipt(receipt.result);
        verifyStatus.textContent = `验算通过 · ${checked.cutoff} · ${checked.months} 个月非农数据 · ${checked.releases} 条公告 · SHA-256 ${checked.sha256.slice(0, 12)}…`;
      }
    } catch (error) {
      if (request === verification) {
        receiptPreview.hidden = true;
        verifyStatus.textContent = '验算失败 · ' + (error instanceof SyntaxError ? '文件不是有效 JSON。' : error.message);
      }
    }
  });

  fetch('bls-payrolls.json').then(response => {
    if (!response.ok) throw Error('无法读取仓库快照。');
    return response.json();
  }).then(data => {
    sample = data;
    if (!dataset) use(data, true);
    else $('macro-reset').hidden = dataset === data;
  }).catch(() => {
    if (!dataset) $('macro-source').textContent = '仓库快照加载失败。可以打开本机快照 JSON。';
  });
  const builtInLogs = [
    ['observed', 'macro-arrival-observations.json'], ['scenario', 'macro-arrival-scenario.json']
  ];
  function openLinkedPanel() {
    const details = [arrivalDetails, channelDetails].find(item => '#' + item.id === location.hash);
    if (details) details.open = true;
  }
  openLinkedPanel();
  window.addEventListener('hashchange', openLinkedPanel);
  Promise.allSettled(builtInLogs.map(async ([key, file]) => {
    const response = await fetch(file);
    if (!response.ok) throw Error('采集台账读取失败。');
    const log = MacroArrival.validate(await response.json());
    if (log.mode !== key) throw Error('采集台账类型与入口不一致。');
    return [key, log];
  })).then(results => {
    for (const entry of results) {
      if (entry.status === 'fulfilled') arrivalLogs.set(...entry.value);
    }
    for (const option of arrivalPicker.options) option.disabled = !arrivalLogs.has(option.value);
    if (arrivalLogs.size) {
      const requested = new URLSearchParams(location.search).get('arrival');
      if (arrivalPicker.value !== 'imported' && arrivalLogs.has(requested)) arrivalPicker.value = requested;
      if (!arrivalLogs.has(arrivalPicker.value)) arrivalPicker.value = arrivalLogs.keys().next().value;
      arrivalPicker.disabled = false;
      adjustArrival();
      if (location.hash === '#macro-arrival') {
        checkLinkedLedger(arrivalLogs.get(requested), arrivalLinkStatus, () => arrivalPicker.value === requested);
      }
    } else arrivalStatus.textContent = '仓库采集台账加载失败。可以打开本机台账 JSON。';
  });
  fetch('macro-arrival-channels.json').then(response => {
    if (!response.ok) throw Error('渠道台账读取失败。');
    return response.json();
  }).then(data => {
    channels = MacroArrival.validateChannelStudy(data);
    channelCheckpoint.replaceChildren(new Option('选择时点', ''), ...channels.checkpoints.map(item => new Option(item.label, item.cutoff)));
    channelCheckpoint.disabled = !dataset;
    renderChannels();
    if (location.hash === '#macro-arrival-channels') checkLinkedLedger(channels, channelLinkStatus);
  }).catch(error => {
    channelStatus.textContent = '打开渠道台账失败 · ' + error.message;
  });
})();

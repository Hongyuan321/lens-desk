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
  const signed = new Intl.NumberFormat('zh-CN', { signDisplay: 'exceptZero' });
  let sample, dataset, active, sealing = false;
  let revision = 0;
  let verification = 0;
  let view = 0;
  const collection = MacroCollectionUI.mount({ sourceLink, saveEvidence, onShare: copyReplay, onSeal: downloadReceipt,
    onCutoff(at) {
      selectCutoff(at);
      render();
    }
  });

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
      collection.render({ dataset, active, cutoffValue: cutoff.value, canShare: dataset === sample, sealing });
      return;
    }
    active = { ...PayrollClock.report(dataset, { cutoff: cutoff.value, threshold: threshold.valueAsNumber }), officialEvents };
    collection.render({ dataset, active, cutoffValue: cutoff.value, canShare: dataset === sample, sealing });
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
  async function copyReplay({ anchor = 'macro-clock', resultStatus = shareStatus, ledger, arrival, isCurrent = () => true } = {}) {
    if (!active || dataset !== sample) return;
    const sharedView = ++view;
    const stillSelected = () => sharedView === view && isCurrent();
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
  function saveEvidence(filename, data) {
    const markdown = typeof data === 'string';
    const contents = markdown ? data : JSON.stringify(data, null, 2) + '\n';
    const url = URL.createObjectURL(new Blob([contents], { type: markdown ? 'text/markdown;charset=utf-8' : 'application/json' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  $('macro-export').addEventListener('click', () => saveEvidence(`bls-replay-${active.cutoff.slice(0, 10)}.json`, active));
  async function downloadReceipt(log, progress = receiptStatus) {
    if (!active || sealing) return;
    const { cutoff, threshold: chosenThreshold } = active;
    sealing = seal.disabled = true;
    collection.setSealing(true);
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
      collection.setSealing(false);
    }
  }
  seal.addEventListener('click', () => downloadReceipt());
  const receiptInput = $('macro-receipt-file');

  function showReceipt(result) {
    const { coverage, compare } = result.officialEvents;
    $('macro-receipt-coverage').textContent = coverage ?
      `${coverage.label} · 读数取自这份回执保存的快照。` : '回执的截止时点没有收录 CPI 和利率公告。';
    fillEventRows($('macro-receipt-event-rows'), compare);
    $('macro-receipt-payroll').textContent = `非农门槛 ${result.threshold.toLocaleString('zh-CN')} 个岗位 · ${result.changed} 个月被后续修订改写判断`;
    const collection = $('macro-receipt-collection');
    const collectionTable = $('macro-receipt-collection-table');
    collection.hidden = collectionTable.hidden = !result.collection;
    if (result.collection) {
      const { summary, mode } = result.collection;
      collection.textContent = `双时钟 · ${mode === 'observed' ? '实际采集台账' : '假设情景'} · ${summary.flipped}／${summary.comparable} 项翻转，${summary.unknown} 项信息不足`;
      MacroCollectionUI.fillComparisonRows($('macro-receipt-collection-rows'), result.collection.rows, sourceLink);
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
})();

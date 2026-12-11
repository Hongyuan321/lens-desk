'use strict';
const MacroCollectionUI = (() => {
  const signed = new Intl.NumberFormat('zh-CN', { signDisplay: 'exceptZero' });

  function releaseUnit(key) {
    if (key === 'fomc') return ' 基点';
    return key.startsWith('payroll-') ? ' 个岗位' : '%';
  }

  function fillComparisonRows(table, rows, sourceLink) {
    const names = { flipped: '判断翻转', 'same-judgment': '版本不同，判断相同', 'same-release': '版本与判断相同',
      unknown: '信息不足', 'not-published': '未发布或无覆盖' };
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
  }

  function mount({ sourceLink, saveEvidence, onCutoff, onShare, onSeal }) {
    const $ = id => document.getElementById(id);
    const arrivalPicker = $('macro-arrival-log');
    const checkpoint = $('macro-arrival-checkpoint');
    const arrivalStatus = $('macro-arrival-status');
    const arrivalExport = $('macro-arrival-export');
    const briefExport = $('macro-arrival-brief');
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
    const intervals = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 3 });
    let dataset, active, cutoffValue, canShare = false, sealing = false;
    let arrivalReport, arrivalTimeline, arrivalFreshness, arrivalRead = 0;
    let channels, channelReport, channelPolicyReport;

    function renderArrival() {
      arrivalReport = null;
      arrivalTimeline = null;
      arrivalFreshness = null;
      durationDetails.hidden = durationExport.disabled = true;
      freshnessDetails.hidden = true;
      arrivalShare.disabled = arrivalSeal.disabled = arrivalExport.disabled = briefExport.disabled = true;
      $('macro-arrival-table').hidden = $('macro-arrival-evidence').hidden = true;
      const log = arrivalLogs.get(arrivalPicker.value);
      checkpoint.value = log?.checkpoints.some(item => item.cutoff === cutoffValue) ? cutoffValue : '';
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
      fillComparisonRows($('macro-arrival-rows'), rows, sourceLink);
      const history = $('macro-arrival-observations');
      history.replaceChildren();
      const methodNames = { 'archive-lookup': '官方归档查询', 'http-body': '已校验的 HTTP 正文' };
      for (const item of observations) {
        const row = history.insertRow();
        row.insertCell().append(sourceLink(item));
        row.insertCell().textContent = item.publishedAt;
        row.insertCell().textContent = item.collectedAt;
        row.insertCell().textContent = `${intervals.format(item.delayMs / 1000)} 秒`;
        row.insertCell().textContent = methodNames[item.evidence?.method] ?? '假设采集时点';
      }
      $('macro-arrival-table').hidden = false;
      $('macro-arrival-evidence').hidden = observations.length === 0;
      arrivalExport.disabled = false;
      briefExport.disabled = false;
      arrivalSeal.disabled = sealing;
      arrivalShare.disabled = !canShare || arrivalPicker.value === 'imported';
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
      channelShare.disabled = !canShare;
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

    arrivalPicker.addEventListener('change', adjustArrival);
    durationDetails.addEventListener('toggle', renderArrivalTimeline);
    freshnessDetails.addEventListener('toggle', renderFreshness);
    channelDetails.addEventListener('toggle', renderChannels);
    channelPolicyDetails.addEventListener('toggle', renderChannelPolicies);
    channelCheckpoint.addEventListener('change', () => {
      if (!dataset || !channelCheckpoint.value) return;
      onCutoff(channelCheckpoint.value);
    });
    checkpoint.addEventListener('change', () => {
      if (!dataset || !checkpoint.value) return;
      onCutoff(checkpoint.value);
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
    arrivalShare.addEventListener('click', () => {
      const arrival = arrivalPicker.value;
      const ledger = arrivalLogs.get(arrival);
      onShare({ anchor: 'macro-arrival', resultStatus: arrivalLinkStatus, ledger, arrival,
        isCurrent: () => arrivalPicker.value === arrival && arrivalLogs.get(arrival) === ledger });
    });
    channelShare.addEventListener('click', () => onShare({ anchor: 'macro-arrival-channels',
      resultStatus: channelLinkStatus, ledger: channels }));
    arrivalSeal.addEventListener('click', () => onSeal(arrivalLogs.get(arrivalPicker.value), arrivalStatus));

    arrivalExport.addEventListener('click', () => {
      if (arrivalReport) saveEvidence('macro-arrival-' + arrivalReport.cutoff.slice(0, 10) + '.json', arrivalReport);
    });
    briefExport.addEventListener('click', () => {
      if (arrivalReport) saveEvidence('macro-arrival-brief.md', MacroArrival.brief(arrivalReport));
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

    return {
      render(state) {
        ({ dataset, active, cutoffValue, canShare, sealing } = state);
        checkpoint.disabled = !dataset || !arrivalLogs.get(arrivalPicker.value)?.checkpoints.length;
        channelCheckpoint.disabled = !dataset || !channels;
        renderArrival();
        renderChannels();
      },
      setSealing(value) {
        sealing = value;
        arrivalSeal.disabled = value || !arrivalReport;
      }
    };
  }

  return { mount, fillComparisonRows };
})();

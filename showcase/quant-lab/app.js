'use strict';
(() => {
  const $ = id => document.getElementById(id);
  const Study = QuantStudy;
  const Audit = StudyAudit;
  const Receipt = StudyReceipt;
  const local = location.origin === 'http://127.0.0.1:4185';
  const series = { walk: ['走步测试', '#cde986'], hold: ['买入持有', '#80bee9'], hindsight: ['事后优选', '#efad97'] };
  const storage = 'lens-desk:quant-lab-notes:v1';
  const day = QuantClock.day;
  const percent = n => (n * 100).toFixed(2) + '%';
  let run = Study.run();
  let selected = 0;
  let sha;
  let hashJob;
  let audit = null;
  let revision = 0;
  let plot;
  let notes = [];
  try {
    const saved = JSON.parse(localStorage.getItem(storage));
    if (Array.isArray(saved)) notes = saved.filter(row => typeof row?.text === 'string' && typeof row.at === 'string' &&
      typeof row.sha256 === 'string' && row.text.length <= 240).slice(0, 30);
  } catch { /* Read new notes in this session if local storage is unavailable. */ }

  function el(tag, text, className) {
    const node = document.createElement(tag);
    if (text !== undefined) node.textContent = text;
    if (className) node.className = className;
    return node;
  }

  function table(columns, values, formats, highlight = -1) {
    const result = el('table');
    const header = result.createTHead().insertRow();
    columns.forEach(label => {
      const cell = el('th', label);
      cell.scope = 'col';
      header.append(cell);
    });
    const body = result.createTBody();
    for (const [index, row] of values.entries()) {
      const tr = body.insertRow();
      if (index === highlight) tr.className = 'winner';
      row.forEach((value, column) => {
        tr.insertCell().textContent = formats[column] === 'percent' ? percent(value) : value;
      });
    }
    return result;
  }

  function chart() {
    const canvas = $('chart');
    const width = canvas.clientWidth;
    const height = canvas.clientHeight;
    if (!width || !height) return;
    const scale = devicePixelRatio || 1;
    canvas.width = Math.round(width * scale);
    canvas.height = Math.round(height * scale);
    const ctx = canvas.getContext('2d');
    ctx.scale(scale, scale);
    const left = 34, right = width - 12, top = 10, bottom = height - 22;
    const length = run.results.walk.rows.length;
    const amounts = Object.values(run.results).flatMap(model => model.rows.map(row => row.equity));
    const low = Math.floor((Math.min(1, ...amounts) - .02) * 20) / 20;
    const high = Math.ceil((Math.max(1, ...amounts) + .02) * 20) / 20;
    const x = index => left + (right - left) * index / length;
    const y = amount => bottom - (bottom - top) * (amount - low) / (high - low);
    plot = { left, right, length };

    const fold = run.folds[selected];
    const begin = x(fold.testFirst - run.first);
    const end = x(fold.testLast - run.first + 1);
    ctx.fillStyle = '#cde98618';
    ctx.fillRect(begin, top, end - begin, bottom - top);
    ctx.font = '11px Consolas, monospace';
    ctx.textAlign = 'right';
    for (let step = 0; step < 5; step++) {
      const tick = low + (high - low) * step / 4;
      const lineY = y(tick);
      ctx.strokeStyle = '#394456';
      ctx.beginPath();
      ctx.moveTo(left, lineY);
      ctx.lineTo(right, lineY);
      ctx.stroke();
      ctx.fillStyle = '#abb5c5';
      ctx.fillText(Math.round(tick * 100), left - 6, lineY + 4);
    }
    ctx.setLineDash([3, 4]);
    for (const part of run.folds.slice(1)) {
      const px = x(part.testFirst - run.first);
      ctx.beginPath();
      ctx.moveTo(px, top);
      ctx.lineTo(px, bottom);
      ctx.stroke();
    }
    for (const kind of ['hindsight', 'hold', 'walk']) {
      ctx.strokeStyle = series[kind][1];
      ctx.lineWidth = kind === 'walk' ? 2.5 : 1.6;
      ctx.setLineDash(kind === 'hindsight' ? [5, 4] : []);
      ctx.beginPath();
      ctx.moveTo(x(0), y(1));
      run.results[kind].rows.forEach((row, index) => ctx.lineTo(x(index + 1), y(row.equity)));
      ctx.stroke();
    }
    ctx.fillStyle = '#abb5c5';
    ctx.textAlign = 'left';
    ctx.fillText(day(run.first), left, height - 4);
    ctx.textAlign = 'right';
    ctx.fillText(day(run.last + 1), right, height - 4);
  }

  function chooseFold(index) {
    selected = index;
    const fold = run.folds[index];
    for (const [number, button] of Array.from($('fold-tabs').children).entries()) {
      button.setAttribute('aria-pressed', String(number === index));
    }
    $('fold-details').replaceChildren(...[
      ['训练成交', `${day(fold.trainFirst)} → ${day(fold.trainLast)}`],
      ['训练最后结算', day(fold.trainSettlement)],
      ['测试首日决策', day(fold.decision)],
      ['测试成交', `${day(fold.testFirst)} → ${day(fold.testLast)}`],
      ['训练选中', fold.trials[0].label],
      ['该折实际净收益', percent(fold.net)]
    ].map(([term, value]) => {
      const segment = el('div');
      segment.append(el('dt', term), el('dd', value));
      return segment;
    }));
    $('ranking').replaceChildren(table(['候选', '训练净收益', '回撤'], fold.trials.map(item => [item.label, item.net, item.drawdown]),
      ['text', 'percent', 'percent'], 0));
    chart();
  }

  function renderNotes() {
    $('notes').replaceChildren(...notes.map(note => {
      const row = el('li');
      const selectedChecks = Array.isArray(note.checks) ? note.checks : note.check ? [note.check] : [];
      const auditText = selectedChecks.length ? ' · ' + selectedChecks.map(check => Audit.checks[check]).join('、') : '';
      row.append(el('small', new Date(note.at).toLocaleString('zh-CN') + ' · ' + note.sha256.slice(0, 10) + auditText, 'muted'),
        el('p', note.text));
      return row;
    }));
  }

  function view(current) {
    run = current;
    revision++;
    audit = null;
    sha = null;
    $('ask').disabled = false;
    $('audit-result').replaceChildren();
    $('audit-mode').textContent = '';
    $('receipt-status').textContent = '';
    const { config } = current;
    $('active-config').textContent = `种子 ${config.seed} · ${config.bps} 基点 · ${current.folds.length} 折`;
    $('trial-count').textContent = `${current.trialCount} 次训练尝试`;
    $('scope').textContent = `${current.results.walk.rows.length} 个样本外持有区间。事后优选参考在完整测试窗选固定参数。`;
    $('metrics').replaceChildren(...Object.entries(series).map(([key, [label, color]]) => {
      const card = el('div', undefined, 'metric');
      const result = current.results[key];
      card.style.setProperty('--series', color);
      card.append(el('small', label), el('strong', percent(result.net)), el('small', `回撤 ${percent(result.drawdown)} · 成交 ${result.fills} 次`));
      return card;
    }));
    $('fold-tabs').replaceChildren(...current.folds.map((fold, index) => {
      const button = el('button', `第 ${fold.number} 折`);
      button.addEventListener('click', () => chooseFold(index));
      return button;
    }));
    chooseFold(0);
    $('hash').textContent = '正在计算实验 SHA-256…';
    hashJob = Receipt.digest(current).then(value => {
      if (run === current) {
        sha = value;
        $('hash').textContent = 'SHA-256 ' + sha;
      }
      return value;
    }).catch(error => {
      if (run === current) $('hash').textContent = error.message;
      return null;
    });
  }

  function renderAudit(result) {
    audit = result;
    $('audit-mode').textContent = result.mode === 'model' ? '本地模型选择 · ' + result.model :
      result.mode === 'manual' ? '手动复核' : '规则路由' + (result.fallback ? ' · ' + result.fallback : '');
    const area = $('audit-result');
    area.replaceChildren();
    if (result.message) area.append(el('p', result.message));
    if (result.status === 'clarify' && result.matched?.length) {
      area.append(el('p', '已识别 · ' + result.matched.map(check => Audit.checks[check]).join('、'), 'muted'));
    }
    if (result.raw) {
      const rawLabel = { clarify: '请求澄清', unsupported: '超出范围' }[result.raw] ??
        result.raw.split('+').map(check => Audit.checks[check]).join('、');
      const executed = result.checks.map(check => Audit.checks[check]).join('、') || '未运行检查';
      const source = result.decisionSource === 'model' ? '模型' : '规则';
      area.append(el('p', `模型原始选择 · ${rawLabel} · ${source}决定 · ${executed}`, 'muted'));
    }
    for (const check of result.checks) {
      const report = Audit.execute(check, run);
      const section = el('section');
      const scroller = el('div', undefined, 'table-scroll');
      scroller.append(table(report.columns, report.rows, report.formats));
      section.append(el('h3', report.id + ' · ' + report.title), el('p', report.summary, 'muted'), scroller);
      area.append(section);
    }
    if (result.destinations.length) {
      const shortcuts = el('div', undefined, 'shortcuts');
      const links = result.destinations.flatMap(key =>
        key === 'macro' && result.macroLinks ? result.macroLinks : [Audit.destinations[key]]);
      for (const destination of links) {
        const link = el('a', destination.label, 'text-link');
        link.href = destination.href;
        shortcuts.append(link);
      }
      area.append(shortcuts);
    }
  }

  for (const [value, label] of Object.entries(Study.families)) $('family').add(new Option(label, value));
  $('runtime').textContent = local ? '本地模型入口' : '浏览器规则复核';
  $('config').addEventListener('submit', event => {
    event.preventDefault();
    try {
      const config = Object.fromEntries(['seed', 'bps', 'train', 'test'].map(id => [id, $(id).valueAsNumber]));
      view(Study.run({ ...config, family: $('family').value }));
      $('status').textContent = '已按新参数重新生成实验。';
    } catch (error) { $('status').textContent = error.message; }
  });
  $('chart').addEventListener('pointerdown', event => {
    if (!plot) return;
    const fraction = (event.offsetX - plot.left) / (plot.right - plot.left);
    const index = Math.min(plot.length - 1, Math.max(0, Math.floor(fraction * plot.length)));
    chooseFold(run.folds.findIndex(fold => run.first + index <= fold.testLast));
  });
  new ResizeObserver(chart).observe($('chart'));

  for (const [check, label] of Object.entries(Audit.checks)) {
    const button = el('button', label);
    button.type = 'button';
    button.addEventListener('click', () => {
      revision++;
      $('ask').disabled = false;
      renderAudit({ mode: 'manual', status: 'run', checks: [check], destinations: [], decisionSource: 'manual' });
    });
    $('audit-buttons').append(button);
  }
  $('ask-form').addEventListener('submit', async event => {
    event.preventDefault();
    const current = ++revision;
    const experiment = run;
    const hash = hashJob;
    $('ask').disabled = true;
    $('audit-mode').textContent = '正在选择检查…';
    try {
      const question = Audit.questionText($('question').value);
      let result = { mode: 'rules', ...Audit.plan(question) };
      if (local) {
        try {
          const response = await fetch('/api/audit', { method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ config: experiment.config, question }), signal: AbortSignal.timeout(15000) });
          if (!response.ok) throw Error('本地入口不可用');
          const remote = await response.json();
          const sha256 = await hash;
          if (!sha256 || remote.sha256 !== sha256 || remote.question !== question ||
              (remote.raw != null && !Audit.actions.includes(remote.raw))) throw Error('复核结果与当前实验不一致');
          result = { ...remote, ...Audit.plan(question, remote.raw) };
        } catch {
          result.fallback = '本地复核未返回可用结果';
        }
      }
      if (current === revision) renderAudit(result);
    } catch (error) {
      if (current === revision) $('audit-mode').textContent = error.message;
    } finally {
      if (current === revision) $('ask').disabled = false;
    }
  });

  $('note-form').addEventListener('submit', async event => {
    event.preventDefault();
    const box = $('note');
    const text = box.value.trim();
    const selectedAudit = audit;
    const sha256 = await hashJob;
    if (!sha256 || !text) {
      $('note-status').textContent = '请输入判断，等实验摘要计算完成。';
      return;
    }
    const checks = selectedAudit?.checks;
    notes = [{ sha256, text, at: new Date().toISOString(), checks,
      check: checks?.length === 1 ? checks[0] : undefined }, ...notes].slice(0, 30);
    if (box.value.trim() === text) box.value = '';
    try {
      localStorage.setItem(storage, JSON.stringify(notes));
      $('note-status').textContent = '判断已保存在当前浏览器。';
    } catch { $('note-status').textContent = '本次判断已记录，请导出以保留。'; }
    renderNotes();
  });

  $('export').addEventListener('click', async () => {
    const experiment = run;
    const selectedAudit = audit;
    try {
      const sha256 = await hashJob;
      if (!sha256) throw Error('当前环境无法导出实验摘要。');
      const report = await Receipt.seal(experiment, notes.filter(note => note.sha256 === sha256));
      if (selectedAudit) {
        const reports = selectedAudit.checks.map(check => Audit.execute(check, experiment));
        const single = reports.length === 1 ? { check: selectedAudit.checks[0], report: reports[0] } : {};
        report.audit = { mode: selectedAudit.mode, status: selectedAudit.status, raw: selectedAudit.raw,
          decisionSource: selectedAudit.decisionSource, checks: selectedAudit.checks, destinations: selectedAudit.destinations,
          requestId: selectedAudit.requestId, reports, ...single };
      }
      const data = new Blob([JSON.stringify(report, null, 2)], { type: 'application/json' });
      const link = el('a');
      const url = URL.createObjectURL(data);
      link.href = url;
      link.download = `砺算-${experiment.config.seed}-${sha256.slice(0, 9)}.json`;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      $('receipt-status').textContent = '实验 JSON 已导出。';
    } catch (error) { $('receipt-status').textContent = error.message; }
  });
  $('verify-file').addEventListener('click', () => $('receipt-file').click());
  $('receipt-file').addEventListener('change', async event => {
    const file = event.target.files[0];
    event.target.value = '';
    if (!file) return;
    try {
      if (file.size > 1024 * 1024) throw Error('实验文件不能超过 1 MB。');
      const content = await file.text();
      const receipt = await Receipt.verify(JSON.parse(content), Study.run);
      $('receipt-status').textContent = `复跑通过 · ${receipt.folds} 折 · ${receipt.opportunities} 个样本外区间 · ${receipt.sha256.slice(0, 12)}`;
    } catch (error) {
      $('receipt-status').textContent = error instanceof SyntaxError ? 'JSON 格式无效。' : error.message;
    }
  });

  view(run);
  renderNotes();
})();

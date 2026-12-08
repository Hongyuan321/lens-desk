'use strict';
(() => {
  const $ = id => document.getElementById(id);
  const Engine = QuantClock;
  const Audit = QuantAudit;
  const kinds = ['clean', 'leak', 'hold'];
  const colors = { clean: '#00644f', leak: '#a1422e', hold: '#59637a' };
  const local = location.origin === 'http://127.0.0.1:4182';
  const pct = value => (value * 100).toFixed(2) + '%';
  let experiment = Engine.run();
  let review = null;
  let reviews = [];
  let auditRevision = 0;
  let cursor = 0;
  let plot;

  function element(tag, content, className) {
    const node = document.createElement(tag);
    if (content !== undefined) node.textContent = content;
    if (className) node.className = className;
    return node;
  }

  function liveConfig() {
    return { seed: $('seed').valueAsNumber, bps: $('cost').valueAsNumber, window: $('window').value };
  }

  function refresh() {
    const { config, results } = experiment;
    $('active-config').textContent = `种子 ${config.seed} · ${config.bps} 基点 · ${Engine.windows[config.window]}`;
    $('metrics').replaceChildren(...kinds.map(kind => {
      const stats = results[kind];
      const card = element('div', undefined, 'metric');
      card.style.setProperty('--series', colors[kind]);
      card.append(element('small', Engine.kinds[kind]), element('strong', pct(stats.net)),
        element('small', `回撤 ${pct(stats.drawdown)} · 成交 ${stats.fills} 次`),
        element('small', `越界 ${stats.violations} / ${stats.rows.length} 期`));
      return card;
    }));
    $('cursor').max = results.clean.rows.length - 1;
    select(0);
  }

  function drawChart() {
    const canvas = $('chart');
    const width = canvas.clientWidth;
    const height = canvas.clientHeight;
    if (!width || !height) return;
    const scale = window.devicePixelRatio || 1;
    canvas.width = Math.round(width * scale);
    canvas.height = Math.round(height * scale);
    const ctx = canvas.getContext('2d');
    ctx.scale(scale, scale);
    const left = 57;
    const top = 12;
    const right = width - 13;
    const bottom = height - 25;
    const { results } = experiment;
    const values = kinds.flatMap(kind => results[kind].rows.map(row => row.equity));
    const low = Math.floor((Math.min(1, ...values) - .06) * 5) / 5;
    const high = Math.ceil((Math.max(1, ...values) + .06) * 5) / 5;
    const count = results.clean.rows.length;
    const x = ordinal => left + (right - left) * ordinal / count;
    const y = value => bottom - (bottom - top) * (value - low) / (high - low);
    plot = { left, right, count };

    ctx.font = '11px ui-monospace, Consolas, monospace';
    ctx.fillStyle = '#5a655b';
    ctx.textAlign = 'right';
    for (let step = 0; step <= 4; step++) {
      const tick = low + (high - low) * step / 4;
      const heightAt = y(tick);
      ctx.strokeStyle = '#dfe3d7';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(left, heightAt);
      ctx.lineTo(right, heightAt);
      ctx.stroke();
      ctx.fillText((tick * 100).toFixed(0), left - 8, heightAt + 4);
    }
    ctx.textAlign = 'left';
    ctx.fillText(Engine.day(experiment.range.first), left, height - 6);
    ctx.textAlign = 'right';
    ctx.fillText(Engine.day(experiment.range.last + 1), right, height - 6);

    for (const kind of ['hold', 'clean', 'leak']) {
      ctx.strokeStyle = colors[kind];
      ctx.lineWidth = kind === 'hold' ? 1.4 : 2.4;
      ctx.setLineDash(kind === 'hold' ? [5, 3] : []);
      ctx.beginPath();
      ctx.moveTo(x(0), y(1));
      results[kind].rows.forEach((row, index) => ctx.lineTo(x(index + 1), y(row.equity)));
      ctx.stroke();
    }
    ctx.setLineDash([3, 5]);
    ctx.strokeStyle = '#8b9184';
    ctx.lineWidth = 1;
    const cursorX = x(cursor + 1);
    ctx.beginPath();
    ctx.moveTo(cursorX, top);
    ctx.lineTo(cursorX, bottom);
    ctx.stroke();
    for (const kind of kinds) {
      ctx.fillStyle = colors[kind];
      ctx.beginPath();
      ctx.arc(cursorX, y(results[kind].rows[cursor].equity), 3, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  function select(index) {
    cursor = index;
    $('cursor').value = index;
    const { clean, leak } = experiment.results;
    const legal = clean.rows[index];
    const bad = leak.rows[index];
    const day = Engine.day;
    $('probe-day').textContent = day(legal.fill);
    $('cursor-label').textContent = `查看单期 · ${index + 1} / ${clean.rows.length}`;
    $('probe').replaceChildren(...[legal, bad].map(row => {
      const section = element('div', undefined, 'reading');
      section.dataset.danger = row.lookAhead;
      const signal = row.position ? '多仓' : '现金';
      section.append(element('strong', row.lookAhead ? '错位对照' : '按时钟交易', row.lookAhead ? 'danger' : ''),
        element('p', `决策 ${day(row.decision)} · 信号读取 ${day(row.source)}`),
        element('p', `信号 ${pct(row.signal)} · ${signal} · 本期净收益 ${pct(row.netReturn)}`),
        element('p', row.lookAhead ? `越界 · 信号读到了退出日 ${day(row.exit)} 的开盘价。` : '信号所需的两个开盘价在决策时均已出现。', row.lookAhead ? 'danger' : 'subtle'));
      return section;
    }));
    $('period').textContent = `持有区间 ${day(legal.fill)} 开盘 → ${day(legal.exit)} 开盘。该区间合成价格涨跌 ${pct(legal.marketReturn)}。`;
    drawChart();
  }

  function displayReview(value) {
    const report = value.result;
    const box = element('div', undefined, 'result');
    box.append(element('strong', report.title), element('p', report.summary, 'subtle'));
    if (value.clue && value.modelChoice !== value.check) {
      box.append(element('p', `原话「${value.clue.phrase}」将模型选择的「${Audit.checks[value.modelChoice]}」校正为「${report.title}」。`, 'subtle'));
    }
    if (report.costRanges) {
      const { maxBps, positive, beatsHold } = report.costRanges;
      const ranges = element('dl', undefined, 'cost-ranges');
      for (const [label, bands] of [['策略净收益为正', positive], ['策略跑赢买入持有', beatsHold]]) {
        const band = element('div');
        const text = bands.map(({ fromBps, toBps }) =>
          fromBps === toBps ? String(fromBps) : `${fromBps}–${toBps}`).join('、');
        band.append(element('dt', label), element('dd', text ? text + ' 基点' : '扫描范围内未出现'));
        ranges.append(band);
      }
      box.append(ranges, element('p', `逐个重算 0–${maxBps} 的整数单边基点，表格列出区间边缘与常用费率。`, 'subtle'));
    }
    const scroller = element('div', undefined, 'table-scroll');
    const table = element('table');
    const headings = table.createTHead().insertRow();
    report.columns.forEach(heading => {
      const cell = element('th', heading);
      cell.scope = 'col';
      headings.append(cell);
    });
    const body = table.createTBody();
    report.rows.forEach(values => {
      const row = body.insertRow();
      values.forEach((cell, index) => {
        row.insertCell().textContent = report.formats[index] === 'percent' ? pct(cell) : cell;
      });
    });
    scroller.append(table);
    box.append(scroller);
    if (report.evidence) {
      const { decision, source } = report.evidence;
      box.append(element('p', `首条越界证据 · 决策 ${Engine.day(decision)}，读取 ${Engine.day(source)}。`, 'subtle'));
    }
    $('audit-result').replaceChildren(box);
    $('review-source').textContent = value.mode === 'model' ? `模型复核 · ${value.model}` :
      value.mode === 'manual' ? '手动执行' : value.fallback || '规则选择';
  }

  function saveReview(value) {
    review = value;
    reviews = [...reviews.slice(-11), value];
    displayReview(value);
  }

  function localReview(question, snapshot, fallback) {
    const check = Audit.ruleChoice(question);
    return { mode: 'rules', fallback, question, check, config: snapshot.config, result: Audit.execute(check, snapshot) };
  }

  $('parameters').addEventListener('input', () => {
    $('cost-label').textContent = $('cost').value + ' 基点';
    const config = liveConfig();
    $('status').textContent = Object.keys(config).some(field => config[field] !== experiment.config[field]) ?
      '参数已修改，点击「运行对照」更新结果。' : '';
  });
  $('parameters').addEventListener('submit', event => {
    event.preventDefault();
    try {
      experiment = Engine.run(liveConfig());
      review = null;
      reviews = [];
      auditRevision++;
      $('audit-button').disabled = false;
      $('audit-result').replaceChildren();
      $('review-source').textContent = '';
      $('status').textContent = '';
      refresh();
    } catch (error) {
      $('status').textContent = error.message;
    }
  });
  $('cursor').addEventListener('input', event => select(event.target.valueAsNumber));
  $('chart').addEventListener('pointerdown', event => {
    const fraction = (event.offsetX - plot.left) / (plot.right - plot.left);
    const position = Math.min(plot.count - 1, Math.max(0, Math.round(fraction * plot.count) - 1));
    select(position);
  });
  new ResizeObserver(drawChart).observe($('chart'));
  for (const button of document.querySelectorAll('[data-check]')) {
    button.addEventListener('click', () => {
      auditRevision++;
      $('audit-button').disabled = false;
      const check = button.dataset.check;
      const previous = reviews.findLast(entry => entry.mode !== 'manual');
      saveReview({ mode: 'manual', check, config: experiment.config, previousRequestId: previous?.requestId,
        question: previous?.question, result: Audit.execute(check, experiment) });
    });
  }
  $('audit-form').addEventListener('submit', async event => {
    event.preventDefault();
    const snapshot = experiment;
    const revision = ++auditRevision;
    const button = $('audit-button');
    button.disabled = true;
    $('audit-result').replaceChildren();
    $('review-source').textContent = '复核中…';
    review = null;
    try {
      const question = Audit.questionText($('question').value);
      let response;
      if (local) {
        try {
          const pending = await fetch('/api/audit', {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ question, config: snapshot.config }), signal: AbortSignal.timeout(14000)
          });
          if (!pending.ok) throw Error('复核服务未响应。');
          response = await pending.json();
        } catch {
          response = localReview(question, snapshot, '本地服务未就绪，已使用规则');
        }
      } else {
        response = localReview(question, snapshot);
      }
      if (revision === auditRevision) saveReview(response);
    } catch (error) {
      if (revision === auditRevision) $('review-source').textContent = error.message;
    } finally {
      if (revision === auditRevision) button.disabled = false;
    }
  });

  $('export').addEventListener('click', () => {
    const report = { schema: 1, market: 'seeded-open-only', ...experiment, cursor, review, reviews };
    const url = URL.createObjectURL(new Blob([JSON.stringify(report, null, 2)], { type: 'application/json' }));
    const link = element('a');
    link.href = url;
    link.download = `时序验算-${experiment.config.seed}-${experiment.config.window}.json`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  });

  $('runtime').textContent = local ? '本地模型入口' : '浏览器规则复核';
  refresh();
})();

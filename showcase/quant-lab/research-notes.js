'use strict';
const StudyResearchNotes = (() => {
  const storageKey = 'quant-lab-clock-research-v1';
  const $ = id => document.getElementById(id);
  const percent = number => (number * 100).toFixed(2) + '%';
  const pp = number => (number * 100).toFixed(2) + ' 个百分点';

  async function snapshot(report) {
    const { config, compare, rolling, periods } = report.result;
    return {
      id: await StudyReceipt.digest(report), time: new Date().toISOString(), label: report.dataset.label,
      version: report.dataset.version, ...config, periods, strict: compare.strict,
      oos: rolling ? { periods: rolling.periods, ...rolling.compare.pointInTime } : null
    };
  }

  function describe(item) {
    const oos = item.oos ? `样本外逐时点 ${percent(item.oos.net)}（${item.oos.periods} 期、${item.oos.fills} 次成交）` : '无完整样本外区间';
    return `${item.label} · V${item.version} · ${item.candidate} · ${item.bps} 基点 · 固定严格路径 ${percent(item.strict.net)}（${item.periods} 期） · ${oos}`;
  }

  const file = (slot, item) => `clock-${slot}-${item.id.slice(0, 12)}.json`;
  const quote = value => value.replace(/[\\<>&`*_\[\]~|]/g, character => '&#' + character.charCodeAt(0) + ';')
    .split(/\r?\n/).map(line => '> ' + line).join('\n');

  function markdown(note) {
    const { a, b } = note;
    const cases = [['A', a], ['B', b]].flatMap(([slot, item]) => [
      `### ${slot} · ${file(slot, item)}`, '', quote(describe(item)), '',
      `- 锁定时间（UTC） ${item.time}`, `- 报告内容 SHA-256 \`${item.id}\``, ''
    ]);
    return ['# 数据时钟 A/B 复盘', '', '## 事前判断', '', quote(note.hypothesis), '',
      '## 两份报告', '', ...cases,
      '## 复跑与观察', '',
      `固定严格路径净收益 B 相对 A 变化 ${pp(b.strict.net - a.strict.net)}。比较前先核对是否使用相同成交区间。`,
      '', quote(note.observation), '', '## 想请读者复跑的问题', '', quote(note.question), '',
      '将 A/B JSON 附到讨论。浏览器用「打开价格 JSON」重算，也可以在仓库根目录执行以下命令。', '',
      '```sh', `node showcase/quant-lab/cli.cjs clock --input=${file('A', a)}`,
      `node showcase/quant-lab/cli.cjs clock --input=${file('B', b)}`, '```', ''].join('\n');
  }

  function loadNotes() {
    try {
      const notes = JSON.parse(localStorage.getItem(storageKey) ?? '[]');
      if (!Array.isArray(notes)) return [];
      return notes.filter(note => note?.a?.id && note?.b?.id && typeof note.observation === 'string').slice(0, 8);
    } catch { return []; }
  }

  function mount({ getReport, saveFile }) {
    const form = $('clock-note-form');
    const hypothesis = $('clock-hypothesis');
    const observation = $('clock-observation');
    const question = $('clock-question');
    const status = $('clock-note-status');
    const chooser = $('clock-note-history');
    const pinA = $('clock-pin-a');
    const pinB = $('clock-pin-b');
    const save = $('clock-note-save');
    const exportNote = $('clock-note-export');
    const reports = { A: $('clock-report-a'), B: $('clock-report-b') };
    let a, b, recordedHypothesis;
    let busy = false;
    let notes = loadNotes();

    function renderPins() {
      const pins = $('clock-pins');
      pins.replaceChildren();
      for (const [slot, item] of [['A', a], ['B', b]]) {
        const row = document.createElement('div');
        const name = document.createElement('dt');
        const detail = document.createElement('dd');
        name.textContent = item ? `${slot} · ${item.data.id.slice(0, 12)}` : slot;
        detail.textContent = item ? describe(item.data) : '尚未锁定';
        row.append(name, detail);
        pins.append(row);
        reports[slot].disabled = !item;
      }
      pinA.disabled = busy;
      pinB.disabled = busy || !a;
      save.disabled = busy || !b;
    }

    function preview() {
      const note = notes[Number(chooser.value)];
      $('clock-note-preview').textContent = note ? `事前判断 · ${note.hypothesis}\n复跑证据 · ${note.observation}\n讨论问题 · ${note.question}` : '';
    }

    function renderNotes() {
      chooser.replaceChildren(...notes.map((note, index) => new Option(
        `${note.time.slice(0, 16).replace('T', ' ')} UTC · ${note.question.slice(0, 30)}`, index)));
      if (!notes.length) chooser.add(new Option('暂无复盘', ''));
      chooser.disabled = exportNote.disabled = !notes.length;
      preview();
    }

    async function capture(slot) {
      const idea = hypothesis.value.trim();
      if (slot === 'A' && !idea) {
        status.textContent = '先写下事前判断，再锁定 A。';
        hypothesis.focus();
        return;
      }
      busy = true;
      renderPins();
      try {
        const report = getReport();
        const item = { report, data: await snapshot(report) };
        if (slot === 'A') {
          a = item;
          b = undefined;
          recordedHypothesis = idea;
          status.textContent = '已锁定 A 与事前判断。改一个条件并重跑，再锁定 B。';
        } else if (a.data.id === item.data.id) {
          status.textContent = '当前报告和 A 相同。请改一个条件并重跑。';
        } else {
          b = item;
          status.textContent = '已锁定 B。用具体数据解释原判断是否需要修改。';
        }
      } catch (error) { status.textContent = error.message; }
      finally {
        busy = false;
        renderPins();
      }
    }

    pinA.addEventListener('click', () => capture('A'));
    pinB.addEventListener('click', () => capture('B'));
    for (const [slot, button] of Object.entries(reports)) {
      button.addEventListener('click', () => {
        const item = slot === 'A' ? a : b;
        saveFile(file(slot, item.data), JSON.stringify(item.report, null, 2), 'application/json');
      });
    }
    form.addEventListener('submit', event => {
      event.preventDefault();
      if (!b || busy) return;
      if (hypothesis.value.trim() !== recordedHypothesis) {
        status.textContent = '事前判断已经修改。请重新锁定 A 与 B。';
        return;
      }
      if (!observation.value.trim() || !question.value.trim()) {
        status.textContent = '请填写复跑证据与想请读者复跑的问题。';
        return;
      }
      const note = { time: new Date().toISOString(), a: a.data, b: b.data, hypothesis: recordedHypothesis,
        observation: observation.value.trim(), question: question.value.trim() };
      notes = [note, ...notes].slice(0, 8);
      renderNotes();
      try {
        localStorage.setItem(storageKey, JSON.stringify(notes));
        status.textContent = '复盘已保存到此浏览器。可以导出讨论 Markdown。';
      } catch {
        status.textContent = '浏览器存储不可用。请在关闭前导出讨论 Markdown。';
      }
    });
    chooser.addEventListener('change', preview);
    exportNote.addEventListener('click', () => {
      const note = notes[Number(chooser.value)];
      saveFile(`clock-review-${note.time.replace(/[:.]/g, '-')}.md`, markdown(note), 'text/markdown;charset=utf-8');
    });
    renderPins();
    renderNotes();
  }

  return { mount };
})();

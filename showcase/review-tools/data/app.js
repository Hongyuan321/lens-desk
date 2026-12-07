'use strict';
const $ = id => document.getElementById(id);
const key = 'course-review-data-v1';
const { sample, fingerprint } = DataReview;
const initial = { source: sample, decisions: {}, log: [] };
let state = CourseReview.load(key, initial);
let rows = DataReview.parseCsv(state.source);
const form = $('review');

function render(preferred) {
  const esc = CourseReview.esc;
  const marks = DataReview.issues(rows);
  const pending = marks.filter(({ index }) => !state.decisions[index]);
  $('summary').textContent = `${state.source === sample ? '合成样例' : '本机输入'} · ${rows.length} 条 · ${marks.length} 条有异常 · ${pending.length} 条待复核`;
  $('rows').innerHTML = marks.map(({ index, flags }) => `<tr><td>${index + 1}</td><td>${esc(rows[index].join(' / '))}</td><td>${esc(flags.join('、'))}</td><td>${esc(state.decisions[index] || '待复核')}</td></tr>`).join('') || '<tr><td colspan="4">当前没有异常行。</td></tr>';
  $('selected').innerHTML = marks.map(({ index }) => `<option value="${index}">第 ${index + 1} 条 · ${esc(rows[index][0] || '无编号')}</option>`).join('');
  $('selected').value = preferred ?? pending[0]?.index ?? marks[0]?.index ?? '';
  $('save').disabled = !marks.length;
  const current = currentLog();
  $('history').innerHTML = CourseReview.history(current, entry => `第 ${entry.before.index + 1} 条 · ${entry.before.cells.join(' / ')} · ${entry.before.decision} 改为 ${entry.after.decision}`);
  $('export-log').disabled = !current.length;
}

function currentLog() {
  return logsFor(state.source, rows, state.log);
}

function logsFor(source, parsed, log) {
  const id = fingerprint(source);
  return log.filter(({ before }) => before.source === id && before.example === (source === sample) &&
    JSON.stringify(before.cells) === JSON.stringify(parsed[before.index]));
}

$('input').value = state.source;
$('scan').addEventListener('submit', event => {
  event.preventDefault();
  try {
    const source = $('input').value;
    const parsed = DataReview.parseCsv(source);
    const fresh = CourseReview.load(key, initial);
    const decisions = source === fresh.source ? fresh.decisions : Object.fromEntries(logsFor(source, parsed, fresh.log)
      .map(entry => [entry.before.index, entry.after.decision]));
    const next = { source, decisions, log: fresh.log };
    CourseReview.save(key, next);
    state = next;
    rows = parsed;
    render();
    $('scan-status').textContent = '已检查当前 CSV。';
    $('review-status').textContent = $('export-status').textContent = '';
  } catch (error) { $('scan-status').textContent = error.message; }
});
form.addEventListener('submit', event => {
  event.preventDefault();
  try {
    if ($('input').value !== state.source) throw Error('输入有改动，请先点击检查数据');
    const fields = Object.fromEntries(new FormData(form));
    const index = Number(fields.selected);
    const fresh = CourseReview.load(key, initial);
    if (fresh.source !== state.source || fresh.decisions[index] !== state.decisions[index]) throw Error('记录已有变动，请刷新后重新复核');
    if (!DataReview.issues(rows).some(mark => mark.index === index) || !['保留', '排除'].includes(fields.decision)) throw Error('请选择需要复核的行');
    const before = { source: fingerprint(state.source), example: state.source === sample, index, cells: rows[index], decision: fresh.decisions[index] || '待复核' };
    if (before.decision === fields.decision) throw Error('该行已有相同的复核结果');
    const entry = CourseReview.record({ ...fields, action: fields.decision + '样本', before, after: { decision: fields.decision } });
    const next = { ...fresh, decisions: { ...fresh.decisions, [index]: fields.decision }, log: [...fresh.log, entry] };
    CourseReview.save(key, next);
    state = next;
    render();
    form.elements.reason.value = '';
    $('review-status').textContent = '已保留本次判断与依据。';
    $('export-status').textContent = '';
  } catch (error) { $('review-status').textContent = error.message; }
});
$('export-csv').addEventListener('click', () => {
  try {
    if ($('input').value !== state.source) throw Error('输入有改动，请先点击检查数据');
    const csv = DataReview.clean(rows, state.decisions);
    CourseReview.download('清理后的实验数据.csv', '\uFEFF' + csv, 'text/csv;charset=utf-8');
    $('export-status').textContent = '已生成清理数据。';
  } catch (error) { $('export-status').textContent = error.message; }
});
$('export-log').addEventListener('click', () => CourseReview.download('数据复核记录.json', JSON.stringify({ source: fingerprint(state.source), example: state.source === sample, records: currentLog() }, null, 2)));
render();

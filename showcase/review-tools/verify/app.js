'use strict';
const $ = id => document.getElementById(id);
$('verify').addEventListener('submit', async event => {
  event.preventDefault();
  const file = $('record-file').files[0];
  const source = $('source').value;
  $('result').hidden = true;
  $('run-check').disabled = true;
  try {
    if (!file || file.size > 2 * 1024 * 1024) throw Error('请选择不超过 2 MB 的复核 JSON');
    const report = JSON.parse((await file.text()).replace(/^\uFEFF/, ''));
    const result = ReplayReview.verify(report, source);
    const esc = CourseReview.esc;
    $('status').textContent = `${result.kind}：${result.checked.length} 条记录通过核验。${result.summary}`;
    $('steps').innerHTML = result.checked.map((entry, i) => `<li><strong>${i + 1}. ${esc(entry.action)}</strong><div class="muted">${esc(entry.reviewer)} · ${esc(new Date(entry.at).toLocaleString('zh-CN', { hour12: false }))}</div><p>${esc(entry.effect)}</p><p>依据 ${esc(entry.reason)}</p></li>`).join('');
    $('result').hidden = false;
  } catch (error) {
    $('status').textContent = error instanceof SyntaxError ? '文件内容不是有效的 JSON。' : '核验未通过。' + error.message;
  } finally { $('run-check').disabled = false; }
});

'use strict';
const CourseReview = (() => {
  function record({ reviewer, reason, action, before, after }, now = new Date()) {
    const person = String(reviewer ?? '').trim();
    const note = String(reason ?? '').trim();
    if (!person || person.length > 40) throw Error('请填写 1 至 40 字的复核人或值班代号');
    if (!note || note.length > 180) throw Error('请填写 1 至 180 字的处理依据');
    return { at: now.toISOString(), reviewer: person, reason: note, action, before, after };
  }

  function load(key, fallback) {
    try { return JSON.parse(localStorage.getItem(key) || 'null') ?? structuredClone(fallback); }
    catch { return structuredClone(fallback); }
  }

  function save(key, state) { localStorage.setItem(key, JSON.stringify(state)); }

  function esc(value) {
    return String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }

  function download(name, body, type = 'application/json') {
    const url = URL.createObjectURL(new Blob([body], { type }));
    const link = document.createElement('a');
    link.href = url;
    link.download = name;
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function history(entries, label) {
    return entries.length ? [...entries].reverse().map(entry => `<li><strong>${esc(entry.action)}</strong><div class="muted">${esc(new Date(entry.at).toLocaleString('zh-CN', { hour12: false }))} · ${esc(entry.reviewer)}</div><p>${esc(label(entry))}</p><p>依据 ${esc(entry.reason)}</p></li>`).join('') : '<li class="muted">还没有人工复核记录。</li>';
  }

  return { record, load, save, esc, download, history };
})();
if (typeof module !== 'undefined' && module.exports) module.exports = CourseReview;

'use strict';
const DataReview = (() => {
  const header = ['sample_id', 'score', 'group'];
  const sample = 'sample_id,score,group\nS-01,91,A\nS-01,87,B\nS-02,150,B\nS-03,76,B';

  function fingerprint(source) {
    let hash = 2166136261;
    for (let i = 0; i < source.length; i++) hash = Math.imul(hash ^ source.charCodeAt(i), 16777619);
    return (hash >>> 0).toString(16).padStart(8, '0');
  }

  function parseCsv(input) {
    const source = input.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
    const rows = [];
    let row = [], value = '', quoted = false, closed = false;
    const pushCell = () => { row.push(value); value = ''; closed = false; };
    const pushRow = () => { pushCell(); if (row.length > 1 || row[0].trim()) rows.push(row); row = []; };
    for (let i = 0; i < source.length; i++) {
      const char = source[i];
      if (quoted) {
        if (char === '"' && source[i + 1] === '"') { value += '"'; i++; }
        else if (char === '"') { quoted = false; closed = true; }
        else value += char;
      } else if (char === ',') pushCell();
      else if (char === '\n') pushRow();
      else if (closed) throw Error('引号字段结束后应接逗号或换行');
      else if (char === '"') {
        if (value) throw Error('带引号的字段须从引号开始');
        quoted = true;
      } else value += char;
    }
    if (quoted) throw Error('CSV 有未闭合的引号');
    pushRow();
    const fields = rows.shift();
    if (fields?.length !== header.length || fields.some((field, i) => field.trim() !== header[i])) throw Error('表头须为 sample_id,score,group');
    if (rows.length > 500) throw Error('一次最多检查 500 条样本');
    if (rows.some(cells => cells.length !== header.length)) throw Error('每条样本须有三列');
    return rows.map(cells => cells.map(cell => cell.trim()));
  }

  function issues(rows) {
    const seen = new Set();
    return rows.flatMap(([id, score, group], index) => {
      const flags = [];
      if (!/^[\p{L}\p{N}][\p{L}\p{N}_-]{0,39}$/u.test(id)) flags.push('样本编号无效');
      if (id && seen.has(id)) flags.push('样本编号重复');
      if (id) seen.add(id);
      if (!/^\d+(?:\.\d+)?$/.test(score) || Number(score) > 100) flags.push('分数须在 0 至 100');
      if (!/^[\p{L}\p{N}][\p{L}\p{N} _-]{0,39}$/u.test(group)) flags.push('组别无效');
      return flags.length ? [{ index, flags }] : [];
    });
  }

  function clean(rows, decisions) {
    if (issues(rows).some(({ index }) => !['保留', '排除'].includes(decisions[index]))) throw Error('请先复核所有标记行');
    const kept = rows.filter((_, index) => decisions[index] !== '排除');
    if (issues(kept).length) throw Error('保留的数据仍有异常，请修改有关复核决定');
    return [header, ...kept].map(row => row.join(',')).join('\r\n') + '\r\n';
  }

  return { sample, fingerprint, parseCsv, issues, clean };
})();
if (typeof module !== 'undefined' && module.exports) module.exports = DataReview;

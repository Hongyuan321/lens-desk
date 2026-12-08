'use strict';
const StudyReceipt = (() => {
  const format = 'quant-study-receipt';
  const schema = 1;
  const digestPattern = /^[0-9a-f]{64}$/;

  function canonical(value) {
    if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']';
    if (value !== null && typeof value === 'object') {
      return '{' + Object.keys(value).sort().map(key => JSON.stringify(key) + ':' + canonical(value[key])).join(',') + '}';
    }
    return JSON.stringify(value);
  }

  async function digest(run) {
    const crypto = typeof module !== 'undefined' && module.exports ? require('node:crypto').webcrypto : globalThis.crypto;
    if (!crypto?.subtle) throw Error('当前环境无法计算 SHA-256，请使用 HTTPS 页面或命令行。');
    const bytes = new TextEncoder().encode(canonical(run));
    const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
    return Array.from(hash, value => value.toString(16).padStart(2, '0')).join('');
  }

  async function seal(run, notebook = []) {
    return { format, schema, sha256: await digest(run), run, notebook };
  }

  async function verify(receipt, rerun) {
    if (receipt?.format !== format || receipt.schema !== schema || !digestPattern.test(receipt.sha256) || !receipt.run?.config) {
      throw Error('实验文件的格式或版本无效。');
    }
    if (await digest(receipt.run) !== receipt.sha256) throw Error('实验数据与 SHA-256 不匹配。');
    const expected = rerun(receipt.run.config);
    if (await digest(expected) !== receipt.sha256) throw Error('当前引擎重算结果与实验文件不一致。');
    return { sha256: receipt.sha256, config: expected.config, version: expected.version, folds: expected.folds.length,
      opportunities: expected.results.walk.rows.length };
  }

  return { digest, seal, verify };
})();
if (typeof module !== 'undefined' && module.exports) module.exports = StudyReceipt;

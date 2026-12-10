'use strict';
const { writeFile } = require('node:fs/promises');
const Audit = require('./audit.js');
const Study = require('./study.js');
const cases = require('./audit-split-cases.json');
const origin = 'http://127.0.0.1:4185';

function splitQuestion(question) {
  return question.split(/[。！？!?；;\n]+|[，,]?(?:并且|同时|另外|顺便)/)
    .map(part => part.trim().replace(/^[，,]+|[，,]+$/g, '')).filter(Boolean);
}

function merge(choices) {
  if (!choices.length || choices.some(choice => !Audit.actions.includes(choice))) return null;
  if (choices.every(choice => choice === 'unsupported')) return 'unsupported';
  if (choices.some(choice => choice === 'clarify' || choice === 'unsupported')) return 'clarify';
  const selected = new Set(choices.flatMap(choice => choice.split('+')));
  return Object.keys(Audit.checks).filter(check => selected.has(check)).join('+');
}

async function propose(question) {
  const response = await fetch(origin + '/api/audit', {
    method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json' },
    body: JSON.stringify({ config: Study.defaultConfig, question }), signal: AbortSignal.timeout(18000)
  });
  if (!response.ok) throw Error(`复核 API 返回 HTTP ${response.status}。`);
  const result = await response.json();
  if (result.mode !== 'model' || !Audit.actions.includes(result.raw)) throw Error('本地模型没有返回可记录的原始选择。');
  return { question, raw: result.raw, tokens: result.tokens ?? null, model: result.model };
}

async function experiment(ask = propose) {
  const rows = [];
  for (const { id, question, expected } of cases) {
    const baseline = await ask(question);
    const parts = splitQuestion(question);
    const requests = [];
    if (parts.length > 1) {
      for (const part of parts) requests.push(await ask(part));
    }
    const composed = requests.length ? merge(requests.map(part => part.raw)) : baseline.raw;
    rows.push({ id, expected, baseline, requests, composed,
      baselineMatch: baseline.raw === expected, composedMatch: composed === expected });
  }
  const mixed = rows.filter(row => row.expected.includes('+'));
  const count = (list, field) => list.filter(item => item[field]).length;
  return { format: 'quant-lab-audit-split-experiment', version: 1, testedAt: new Date().toISOString(),
    total: rows.length, mixed: mixed.length, requests: rows.reduce((sum, row) => sum + 1 + row.requests.length, 0),
    baselineMatches: count(rows, 'baselineMatch'), composedMatches: count(rows, 'composedMatch'),
    baselineMixedMatches: count(mixed, 'baselineMatch'), composedMixedMatches: count(mixed, 'composedMatch'), rows };
}

async function main([arg, ...extra]) {
  const out = arg?.match(/^--out=(.+)$/)?.[1];
  if (extra.length || (arg && !out)) throw Error('用法 · audit-split-experiment.cjs [--out=report.json]');
  const report = await experiment();
  const content = JSON.stringify(report, null, 2) + '\n';
  if (out) await writeFile(out, content, { flag: 'wx' });
  else process.stdout.write(content);
}

if (require.main === module) main(process.argv.slice(2)).catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});

module.exports = { splitQuestion, merge };

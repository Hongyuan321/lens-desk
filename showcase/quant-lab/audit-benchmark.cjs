'use strict';
const { isDeepStrictEqual } = require('node:util');
const { writeFile } = require('node:fs/promises');
const Audit = require('./audit.js');
const Study = require('./study.js');
const Receipt = require('./receipt.js');
const suites = {
  base: require('./audit-benchmark-cases.json'),
  arrival: require('./audit-arrival-cases.json')
};
const origin = 'http://127.0.0.1:4185';

function matches(actual, expected) {
  return actual.status === expected.status && isDeepStrictEqual(actual.checks, expected.checks) &&
    isDeepStrictEqual(actual.destinations, expected.destinations ?? []);
}

async function main(args) {
  const outs = args.filter(arg => /^--out=.+$/.test(arg));
  const selected = args.filter(arg => /^--cases=(?:base|arrival)$/.test(arg));
  if (outs.length > 1 || selected.length > 1 || args.length !== outs.length + selected.length) {
    throw Error('用法 · audit-benchmark.cjs [--cases=base|arrival] [--out=report.json]');
  }
  const out = outs[0]?.slice(6);
  const suite = selected[0]?.slice(8) ?? 'base';
  const cases = suites[suite];
  const run = Study.run();
  const sha256 = await Receipt.digest(run);
  const rows = [];
  for (const item of cases) {
    const response = await fetch(origin + '/api/audit', {
      method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json' },
      body: JSON.stringify({ config: run.config, question: item.question }), signal: AbortSignal.timeout(18000)
    });
    if (!response.ok) throw Error(`案例 ${item.id} 请求失败，HTTP ${response.status}。`);
    const live = await response.json();
    const rules = Audit.plan(item.question);
    const expected = { status: item.status, checks: item.checks, destinations: item.destinations ?? [] };
    const expectedRaw = item.expectedRaw ?? (item.checks.length ? item.checks.join('+') : 'unsupported');
    const reports = item.checks.map(check => Audit.execute(check, run));
    const evidenceMatches = live.sha256 === sha256 && isDeepStrictEqual(live.reports, reports);
    rows.push({ id: item.id, question: item.question, expected, ...(item.expectedRaw ? { expectedRaw } : {}),
      model: live.model ?? null, mode: live.mode, raw: live.raw ?? null,
      tokens: live.tokens ?? null, rawMatches: live.raw === expectedRaw, decisionSource: live.decisionSource,
      executed: { status: live.status, checks: live.checks, destinations: live.destinations,
        reports: live.reports.map(report => report.id) },
      rules: { status: rules.status, checks: rules.checks, destinations: rules.destinations },
      modelResponded: live.mode === 'model' && Audit.actions.includes(live.raw),
      executedMatches: matches(live, expected) && evidenceMatches,
      rulesMatch: matches(rules, expected) });
  }
  const count = key => rows.filter(row => row[key]).length;
  const report = { format: 'quant-lab-audit-benchmark', version: 1, transport: 'local audit HTTP with llama-server',
    ...(suite === 'arrival' ? { suite } : {}),
    testedAt: new Date().toISOString(), experimentSha256: sha256, total: rows.length,
    modelResponses: count('modelResponded'), rawMatches: count('rawMatches'),
    executedMatches: count('executedMatches'), rulesMatches: count('rulesMatch'), rows };
  const content = JSON.stringify(report, null, 2) + '\n';
  if (out) await writeFile(out, content, { flag: 'wx' });
  else process.stdout.write(content);
  if ([report.modelResponses, report.executedMatches, report.rulesMatches].some(value => value !== report.total)) {
    process.exitCode = 1;
  }
}

main(process.argv.slice(2)).catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});

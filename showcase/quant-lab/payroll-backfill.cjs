'use strict';
const fs = require('node:fs/promises');
const Backfill = require('./payroll-backfill.js');
const data = require('./payroll-vintages.json');
const earlier = require('./payroll-vintages-earlier.json');
const history = require('./payroll-vintages-2022.json');

async function main(args) {
  const outputs = args.filter(arg => /^--out=.+/.test(arg));
  const modes = args.filter(arg => ['--compare', '--history', '--waiting', '--latency', '--latency-sweep'].includes(arg));
  const [mode] = modes;
  const thresholds = args.filter(arg => /^--threshold=-?\d+$/.test(arg));
  const sweeps = args.filter(arg => arg === '--sweep');
  if (outputs.length > 1 || modes.length > 1 || thresholds.length + sweeps.length > 1 ||
      ((thresholds.length || sweeps.length) && mode !== '--compare') ||
      outputs.length + modes.length + thresholds.length + sweeps.length !== args.length) {
    throw Error('用法 · payroll-backfill.cjs [--history | --waiting | --latency | --latency-sweep | --compare [--threshold=100000 | --sweep]] [--out=report.json]');
  }
  const output = outputs[0]?.slice(6);
  const comparison = mode === '--compare' ? Backfill.compare(earlier, data) : null;
  let report;
  if (mode && mode !== '--compare') {
    const series = Backfill.history([history, earlier, data]);
    const run = { '--waiting': Backfill.waitingStudy, '--latency': Backfill.releaseDelayStudy,
      '--latency-sweep': Backfill.releaseLagSweep }[mode];
    report = run ? run(series) : series;
  } else report = comparison ?? Backfill.run(data);
  if (thresholds.length) report = Backfill.thresholdTrace(comparison, Number(thresholds[0].slice(12)));
  if (sweeps.length) report = Backfill.thresholdSweep(comparison);
  const text = JSON.stringify(report, null, 2) + '\n';
  if (output) await fs.writeFile(output, text, { encoding: 'utf8', flag: 'wx' });
  else process.stdout.write(text);
}

if (require.main === module) main(process.argv.slice(2)).catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});

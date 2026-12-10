'use strict';
const fs = require('node:fs/promises');
const Backfill = require('./payroll-backfill.js');
const data = require('./payroll-vintages.json');
const earlier = require('./payroll-vintages-earlier.json');
const history = require('./payroll-vintages-2022.json');

async function main(args) {
  const outputs = args.filter(arg => /^--out=.+/.test(arg));
  const comparisons = args.filter(arg => arg === '--compare');
  const thresholds = args.filter(arg => /^--threshold=-?\d+$/.test(arg));
  const sweeps = args.filter(arg => arg === '--sweep');
  const histories = args.filter(arg => arg === '--history');
  const waiting = args.filter(arg => arg === '--waiting');
  if (outputs.length > 1 || comparisons.length + histories.length + waiting.length > 1 || thresholds.length + sweeps.length > 1 ||
      ((thresholds.length || sweeps.length) && !comparisons.length) ||
      outputs.length + comparisons.length + thresholds.length + sweeps.length + histories.length + waiting.length !== args.length) {
    throw Error('用法 · payroll-backfill.cjs [--history | --waiting | --compare [--threshold=100000 | --sweep]] [--out=report.json]');
  }
  const output = outputs[0]?.slice(6);
  const comparison = comparisons.length ? Backfill.compare(earlier, data) : null;
  let report = (histories.length || waiting.length) ? Backfill.history([history, earlier, data]) : comparison ?? Backfill.run(data);
  if (waiting.length) report = Backfill.waitingStudy(report);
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

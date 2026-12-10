'use strict';
const fs = require('node:fs/promises');
const Backfill = require('./payroll-backfill.js');
const data = require('./payroll-vintages.json');
const earlier = require('./payroll-vintages-earlier.json');

async function main(args) {
  const outputs = args.filter(arg => /^--out=.+/.test(arg));
  const comparisons = args.filter(arg => arg === '--compare');
  if (outputs.length > 1 || comparisons.length > 1 || outputs.length + comparisons.length !== args.length) {
    throw Error('用法 · payroll-backfill.cjs [--compare] [--out=report.json]');
  }
  const output = outputs[0]?.slice(6);
  const report = comparisons.length ? Backfill.compare(earlier, data) : Backfill.run(data);
  const text = JSON.stringify(report, null, 2) + '\n';
  if (output) await fs.writeFile(output, text, { encoding: 'utf8', flag: 'wx' });
  else process.stdout.write(text);
}

if (require.main === module) main(process.argv.slice(2)).catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});

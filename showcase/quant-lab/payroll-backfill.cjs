'use strict';
const fs = require('node:fs/promises');
const Backfill = require('./payroll-backfill.js');
const data = require('./payroll-vintages.json');

async function main([arg, ...extra]) {
  const output = arg?.match(/^--out=(.+)$/)?.[1];
  if (extra.length || (arg !== undefined && !output)) {
    throw Error('用法 · payroll-backfill.cjs [--out=report.json]');
  }
  const text = JSON.stringify(Backfill.run(data), null, 2) + '\n';
  if (output) await fs.writeFile(output, text, { encoding: 'utf8', flag: 'wx' });
  else process.stdout.write(text);
}

if (require.main === module) main(process.argv.slice(2)).catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});

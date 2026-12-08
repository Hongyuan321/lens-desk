'use strict';
const fs = require('node:fs/promises');
const Study = require('./study.js');
const Receipt = require('./receipt.js');
const limit = 1024 * 1024;

async function main([command, ...args]) {
  if (command === 'run' || command === 'matrix') {
    const config = { ...Study.defaultConfig };
    const batch = {};
    let output;
    const permitted = new Set(['bps', 'train', 'test', 'family', 'out',
      ...(command === 'run' ? ['seed'] : ['from', 'count'])]);
    const seen = new Set();
    for (const argument of args) {
      const match = argument.match(/^--([a-z]+)=(.+)$/);
      if (!match || !permitted.has(match[1]) || seen.has(match[1])) throw Error('参数无效或重复 · ' + argument);
      const [, key, value] = match;
      seen.add(key);
      if (key === 'out') output = value;
      else if (key === 'from' || key === 'count') batch[key] = Number(value);
      else config[key] = key === 'family' ? value : Number(value);
    }
    const result = command === 'run' ? await Receipt.seal(Study.run(config)) : Study.matrix(config, batch);
    const text = JSON.stringify(result, null, 2) + '\n';
    if (output) {
      await fs.writeFile(output, text, { encoding: 'utf8', flag: 'wx' });
      const details = command === 'run' ? { sha256: result.sha256, folds: result.run.folds.length } : result.summary;
      console.log(JSON.stringify({ file: output, ...details }));
    } else process.stdout.write(text);
    return;
  }
  if (command === 'verify' && args.length === 1) {
    if ((await fs.stat(args[0])).size > limit) throw Error('实验文件不能超过 1 MB。');
    const receipt = JSON.parse(await fs.readFile(args[0], 'utf8'));
    console.log(JSON.stringify({ verified: true, ...await Receipt.verify(receipt, Study.run) }));
    return;
  }
  throw Error('用法 · cli.cjs run [--seed=42] [--out=run.json] | verify run.json | matrix [--from=1] [--count=16] [--out=matrix.json]。运行支持 --bps、--train、--test、--family。');
}

main(process.argv.slice(2)).catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});

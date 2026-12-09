'use strict';
const fs = require('node:fs/promises');
const Study = require('./study.js');
const Receipt = require('./receipt.js');
const DataClock = require('./data-clock.js');
const ClockMatrix = require('./data-clock-matrix.cjs');
const limit = 1024 * 1024;

function flags(args, permitted) {
  const parsed = Object.create(null);
  for (const argument of args) {
    const match = argument.match(/^--([a-z]+)=(.+)$/);
    if (!match || !permitted.includes(match[1]) || Object.hasOwn(parsed, match[1])) throw Error('参数无效或重复 · ' + argument);
    parsed[match[1]] = match[2];
  }
  return parsed;
}

async function write(data, output, details) {
  const text = JSON.stringify(data, null, 2) + '\n';
  if (output) {
    await fs.writeFile(output, text, { encoding: 'utf8', flag: 'wx' });
    console.log(JSON.stringify({ file: output, ...details }));
  } else process.stdout.write(text);
}

async function main([command, ...args]) {
  if (command === 'run' || command === 'matrix') {
    const config = { ...Study.defaultConfig };
    const batch = {};
    const { out, ...options } = flags(args, ['bps', 'train', 'test', 'family', 'out',
      ...(command === 'run' ? ['seed'] : ['from', 'count'])]);
    for (const [key, value] of Object.entries(options)) {
      if (key === 'from' || key === 'count') batch[key] = Number(value);
      else config[key] = key === 'family' ? value : Number(value);
    }
    const result = command === 'run' ? await Receipt.seal(Study.run(config)) : Study.matrix(config, batch);
    await write(result, out, command === 'run' ? { sha256: result.sha256, folds: result.run.folds.length } : result.summary);
    return;
  }
  if (command === 'clock') {
    const { input, seed, delay, version, candidate, bps, out } = flags(args, ['input', 'seed', 'delay', 'version', 'candidate', 'bps', 'out']);
    if (version !== undefined && version !== '1' && version !== '2') throw Error('样例版本须为 1 或 2。');
    if (input && [seed, delay, version].some(value => value !== undefined)) throw Error('价格文件已声明可见时间，请移除样例参数。');
    if (input && (await fs.stat(input)).size > DataClock.maxBytes) throw Error(DataClock.sizeError);
    const sample = version === '2' ? DataClock.revisionSample : DataClock.sample;
    const saved = input ? DataClock.read(await fs.readFile(input, 'utf8')) : null;
    const tape = saved?.dataset ?? sample(Number(seed ?? 42), Number(delay ?? 1));
    const report = DataClock.report(tape, { candidate: candidate ?? saved?.config?.candidate ?? DataClock.defaultConfig.candidate,
      bps: bps === undefined ? saved?.config?.bps ?? DataClock.defaultConfig.bps : Number(bps) });
    const { periods, delayed, usedOlder } = report.result;
    await write(report, out, { periods, delayed, usedOlder });
    return;
  }
  if (command === 'clock-matrix') {
    const { from, count, bps, delays, out } = flags(args, ['from', 'count', 'bps', 'delays', 'out']);
    if (delays !== undefined && !/^[0-4](,[0-4]){0,4}$/.test(delays)) throw Error('延迟参数使用逗号分隔，例如 --delays=0,1,4。');
    const result = ClockMatrix.matrix({ from: Number(from ?? 1), count: Number(count ?? 16), bps: Number(bps ?? 25),
      delays: delays?.split(',').map(Number) });
    await write(result, out, { seedCount: result.count, cases: result.cases.map(({ delay, summary }) => ({ delay, ...summary })) });
    return;
  }
  if (command === 'verify' && args.length === 1) {
    if ((await fs.stat(args[0])).size > limit) throw Error('实验文件不能超过 1 MB。');
    const receipt = JSON.parse(await fs.readFile(args[0], 'utf8'));
    console.log(JSON.stringify({ verified: true, ...await Receipt.verify(receipt, Study.run) }));
    return;
  }
  throw Error('用法 · cli.cjs run [--seed=42] [--out=run.json] | verify run.json | matrix [--from=1] [--count=16] | clock [--input=tape.json] [--version=2] [--delay=1] [--candidate=M8] [--out=clock.json] | clock-matrix [--from=1] [--count=16] [--delays=0,1,4] [--out=matrix.json]');
}

main(process.argv.slice(2)).catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});

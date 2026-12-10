'use strict';
const { execFile } = require('node:child_process');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { promisify } = require('node:util');
const Study = require('./study.js');
const { review } = require('./gateway.cjs');
const Audit = require('./audit.js');

const runFile = promisify(execFile);
const cases = [
  ['复核每折训练结算跟首次决定的时间边界。', 'temporal'],
  ['如果多试几个候选再选最好，会高估多少？', 'selection'],
  ['每次变化都被扣一点，优势究竟剩多少？', 'friction']
];

async function main([runner, weights, ...extra]) {
  if (!runner || !weights || extra.length) throw Error('用法 · model-smoke.cjs <llama-completion 路径> <Qwen GGUF 路径>');
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'quant-lab-smoke-'));
  const promptFile = path.join(directory, 'prompt.txt');
  const grammarFile = path.join(directory, 'check.gbnf');
  try {
    const actions = Audit.actions.map(action => JSON.stringify(action)).join(' | ');
    const grammar = String.raw`root ::= "{\"check\":\"" (${actions}) "\"}"`;
    await fs.writeFile(grammarFile, grammar + '\n', 'utf8');
    const ask = async messages => {
      const prompt = messages.map(({ role, content }) => `<|im_start|>${role}\n${content}<|im_end|>\n`).join('') +
        '<|im_start|>assistant\n';
      await fs.writeFile(promptFile, prompt, 'utf8');
      const { stdout } = await runFile(path.resolve(runner), ['-m', path.resolve(weights), '-f', promptFile,
        '-n', '48', '-c', '2048', '-t', '4', '--temp', '0', '-no-cnv', '--no-display-prompt',
        '--grammar-file', grammarFile], { timeout: 20000, maxBuffer: 1024 * 1024, windowsHide: true });
      const result = stdout.match(/\{"check":"[a-z+]+"\}/);
      if (!result) throw Error('模型输出未包含已知编号。');
      return JSON.parse(result[0]);
    };
    const rows = [];
    for (const [question, expected] of cases) {
      rows.push({ expected, ...await review({ config: Study.defaultConfig, question }, { ask, model: '本机 Qwen GGUF · llama-completion' }) });
    }
    console.log(JSON.stringify({ transport: 'llama-completion CLI', rows }, null, 2));
    if (rows.some(row => row.mode !== 'model' || row.check !== row.expected)) process.exitCode = 1;
  } finally {
    await Promise.all([promptFile, grammarFile].map(file => fs.unlink(file).catch(error => {
      if (error.code !== 'ENOENT') throw error;
    })));
    await fs.rmdir(directory);
  }
}

main(process.argv.slice(2)).catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});

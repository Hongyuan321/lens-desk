'use strict';
const { readFile, stat, writeFile } = require('node:fs/promises');
const { createHash } = require('node:crypto');
const { isDeepStrictEqual } = require('node:util');
const { join } = require('node:path');
const Arrival = require('./macro-arrival.js');
const Events = require('./macro-events.js');
const { parseRelease } = require('./macro-source.cjs');
const dataPath = name => join(__dirname, name);
const maxBody = 4 * 1024 * 1024;

async function readJson(path, maxBytes = Arrival.maxBytes) {
  if ((await stat(path)).size > maxBytes) throw Error('JSON 文件超过大小限制。');
  return JSON.parse((await readFile(path, 'utf8')).replace(/^\uFEFF/, ''));
}

function checkDocument(dataset, publication, body) {
  if (publication.kind === 'payroll') {
    const expected = dataset.releases.find(item => item.id === publication.id);
    if (!isDeepStrictEqual(parseRelease(body, expected.archiveDate), expected)) throw Error('非农公告读数与快照不同。');
    return;
  }
  const text = body.replace(/<[^>]*>/g, ' ').replace(/&nbsp;|&#160;/gi, ' ').replace(/\s+/g, ' ');
  const event = Events.events.find(item => item.id === publication.id);
  if (publication.kind === 'cpi') {
    const month = new Date(event.period + '-15T12:00:00Z').toLocaleString('en-US', { month: 'long', timeZone: 'UTC' });
    const title = new RegExp(`Consumer Price Index\\s*(?:[-–—]+|&mdash;|&ndash;)\\s*${month}\\s+${event.period.slice(0, 4)}\\b`, 'i');
    if (!title.test(text) || (event.releaseId && !text.includes(event.releaseId))) throw Error('CPI 标题或公告编号与快照不同。');
    return;
  }
  const date = new Date(event.at).toLocaleDateString('en-US', {
    year: 'numeric', month: 'long', day: '2-digit', timeZone: 'America/New_York'
  });
  const dateText = date.replace(/ 0(?=\d,)/, ' ');
  if (!/Federal Reserve issues FOMC statement/i.test(text) ||
      (!text.includes(date) && !text.includes(dateText))) throw Error('利率决议标题或公布日期与快照不同。');
}

async function observe(dataset, log, id, { request = fetch, now = () => new Date().toISOString() } = {}) {
  const publication = Arrival.catalog(dataset).get(id);
  if (!publication) throw Error('没有找到已核验的正式公告编号。');
  Arrival.validate(log);
  if (log.mode !== 'observed') throw Error('实测只能写入实际采集台账。');
  const startedAt = now();
  const response = await request(publication.source, { redirect: 'error', signal: AbortSignal.timeout(15000) });
  if (!response.ok || !response.headers.get('content-type')?.includes('text/html') || !response.body) {
    throw Error(`官方归档返回 HTTP ${response.status} 或非 HTML 内容。`);
  }
  let bytes = 0;
  const chunks = [];
  for await (const chunk of response.body) {
    bytes += chunk.length;
    if (bytes > maxBody) throw Error('官方页面超过 4 MB。');
    chunks.push(chunk);
  }
  const collectedAt = now();
  const buffer = Buffer.concat(chunks);
  checkDocument(dataset, publication, buffer.toString('utf8'));
  const { publishedAt, source } = publication;
  const observation = {
    id, publishedAt, collectedAt, source,
    evidence: { method: 'http-body', startedAt, bytes, sha256: createHash('sha256').update(buffer).digest('hex') }
  };
  const previous = log.observations.find(item => item.id === id);
  if (previous && (previous.publishedAt !== publishedAt || previous.source !== source)) {
    throw Error('已有采集记录与官方公告身份不符。');
  }
  const observations = log.observations.filter(item => item.id !== id);
  observations.push(previous && previous.collectedAt <= collectedAt ? previous : observation);
  observations.sort((a, b) => a.collectedAt.localeCompare(b.collectedAt) || a.id.localeCompare(b.id));
  return Arrival.validate({ ...log, observations });
}

function runCheckpoints(dataset, log, threshold) {
  return { mode: log.mode, label: log.label, cases: log.checkpoints.map(item => ({
    label: item.label, result: Arrival.compare(dataset, log, { cutoff: item.cutoff, threshold })
  })) };
}

async function main([command, ...args]) {
  const options = Object.create(null);
  for (const arg of args) {
    const match = /^--(snapshot|log|cutoff|threshold|id|out)=(.+)$/.exec(arg);
    if (!match || Object.hasOwn(options, match[1])) throw Error('无效或重复的参数 · ' + arg);
    options[match[1]] = match[2];
  }
  const { snapshot = dataPath('bls-payrolls.json'), log, cutoff, threshold, id, out } = options;
  const jobs = threshold === undefined ? undefined : Number(threshold);
  const dataset = await readJson(snapshot);
  let result;
  if (command === 'replay' && log && Arrival.iso(cutoff) && !id) {
    result = Arrival.compare(dataset, await readJson(log), { cutoff, threshold: jobs });
  } else if (command === 'observe' && id && cutoff === undefined && threshold === undefined) {
    const existing = log ? await readJson(log) :
      { format: Arrival.format, version: 1, mode: 'observed', label: '本地官方归档采集', checkpoints: [], observations: [] };
    result = await observe(dataset, existing, id);
  } else if (command === 'study' && !log && cutoff === undefined && !id) {
    const logs = await Promise.all(['macro-arrival-observations.json', 'macro-arrival-scenario.json']
      .map(name => readJson(dataPath(name))));
    result = { format: 'quant-lab-macro-arrival-study', version: 1,
      groups: logs.map(item => runCheckpoints(dataset, item, jobs)) };
  } else {
    throw Error('用法 · macro-arrival.cjs study | replay --log=journal.json --cutoff=UTC | observe --id=公告编号 [--log=journal.json]，可加 --out=新文件.json');
  }
  const text = JSON.stringify(result, null, 2) + '\n';
  if (out) await writeFile(out, text, { flag: 'wx' });
  else process.stdout.write(text);
}

if (require.main === module) main(process.argv.slice(2)).catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
module.exports = { observe };

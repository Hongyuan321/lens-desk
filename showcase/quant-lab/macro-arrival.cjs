'use strict';
const { readFile, stat, writeFile } = require('node:fs/promises');
const { createHash } = require('node:crypto');
const { isDeepStrictEqual } = require('node:util');
const { join } = require('node:path');
const { setTimeout: sleep } = require('node:timers/promises');
const Arrival = require('./macro-arrival.js');
const Events = require('./macro-events.js');
const Payroll = require('./macro-clock.js');
const { parseRelease } = require('./macro-source.cjs');
const dataPath = name => join(__dirname, name);
const maxBody = 4 * 1024 * 1024;
const months = 'January February March April May June July August September October November December'.split(' ');

async function readJson(path, maxBytes = Arrival.maxBytes) {
  if ((await stat(path)).size > maxBytes) throw Error('JSON 文件超过大小限制。');
  return JSON.parse((await readFile(path, 'utf8')).replace(/^\uFEFF/, ''));
}

function captureTarget(dataset, id) {
  const known = Arrival.catalog(dataset).get(id);
  if (known) return known;
  const event = Events.events.find(item => item.id === id && item.scheduled && item.kind === 'cpi');
  if (!event) throw Error('没有找到可采集的正式公告或 CPI 日程。');
  const [year, month, day] = event.at.slice(0, 10).split('-');
  return { id, kind: 'cpi', publishedAt: event.at, planned: true, schedule: event.source,
    source: `https://www.bls.gov/news.release/archives/cpi_${month}${day}${year}.htm` };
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
    const timing = /\b8:30\s*a\.m\.\s*\(ET\)\s+\w+,\s+(\w+)\s+(\d{1,2}),\s+(\d{4})/i.exec(text);
    const id = /\bUSDL-\d{2}-\d{4}\b/.exec(text)?.[0];
    if (!title.test(text) || !timing || !id || (event.releaseId && event.releaseId !== id)) {
      throw Error('CPI 标题、公告编号或官方时间无法核对。');
    }
    const [, pubMonth, day, year] = timing;
    const number = months.findIndex(name => name.toLowerCase() === pubMonth.toLowerCase()) + 1;
    const publishedAt = Payroll.releaseTime(`${year}-${String(number).padStart(2, '0')}-${day.padStart(2, '0')}`);
    if (publishedAt !== publication.publishedAt) throw Error('CPI 正文时间与已登记时点不同，请核对改期。');
    return id;
  }
  const date = new Date(event.at).toLocaleDateString('en-US', {
    year: 'numeric', month: 'long', day: '2-digit', timeZone: 'America/New_York'
  });
  const dateText = date.replace(/ 0(?=\d,)/, ' ');
  if (!/Federal Reserve issues FOMC statement/i.test(text) ||
      (!text.includes(date) && !text.includes(dateText))) throw Error('利率决议标题或公布日期与快照不同。');
}

async function observe(dataset, log, id, {
  request = fetch, now = () => new Date().toISOString(), timeoutMs = 15000, lastNotFoundAt
} = {}) {
  const publication = captureTarget(dataset, id);
  Arrival.validate(log);
  if (log.mode !== 'observed') throw Error('实测只能写入实际采集台账。');
  const startedAt = now();
  if (publication.planned && startedAt < publication.publishedAt) throw Error('还没有到计划公布时点。');
  const response = await request(publication.source, { redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(timeoutMs) });
  if (response.status === 404) {
    const error = Error('这个采集端暂未在官方归档找到正文。');
    error.notFoundAt = now();
    await response.body?.cancel();
    throw error;
  }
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
  const releaseId = checkDocument(dataset, publication, buffer.toString('utf8'));
  const { publishedAt, source } = publication;
  const observation = {
    id, publishedAt, collectedAt, source,
    evidence: { method: 'http-body', startedAt, bytes, sha256: createHash('sha256').update(buffer).digest('hex'),
      ...(releaseId ? { releaseId } : {}), ...(lastNotFoundAt ? { lastNotFoundAt } : {}) }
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

async function watch(dataset, log, id, { duration = 180, interval = 10, request, pause = sleep,
  now = () => new Date().toISOString() } = {}) {
  if (!Number.isInteger(duration) || duration < 1 || duration > 900 ||
      !Number.isInteger(interval) || interval < 5 || interval > 60) throw Error('监听时长须在 1–900 秒，间隔须在 5–60 秒。');
  const publication = captureTarget(dataset, id);
  Arrival.validate(log);
  if (log.mode !== 'observed') throw Error('实测只能写入实际采集台账。');
  const start = Date.parse(now());
  const deadline = start + duration * 1000;
  const waitForRelease = Date.parse(publication.publishedAt) - start;
  if (waitForRelease >= duration * 1000) throw Error('计划发布时间超出本次监听窗口。');
  if (waitForRelease > 0) await pause(waitForRelease);
  let lastNotFoundAt;
  while (Date.parse(now()) < deadline) {
    const remaining = deadline - Date.parse(now());
    if (remaining < 1) break;
    try {
      const result = await observe(dataset, log, id, { request, now, lastNotFoundAt, timeoutMs: Math.min(remaining, 15000) });
      if (Date.parse(result.observations.find(item => item.id === id).collectedAt) <= deadline) return result;
      break;
    } catch (error) {
      if (!error.notFoundAt) throw error;
      lastNotFoundAt = error.notFoundAt;
      const pauseMs = Math.min(interval * 1000, deadline - Date.parse(now()));
      if (pauseMs > 0) await pause(pauseMs);
    }
  }
  throw Error('监听窗口结束，尚未成功取得正文。' + (lastNotFoundAt ? `最后一次 404 · ${lastNotFoundAt}` : ''));
}

function runCheckpoints(dataset, log, threshold) {
  return { mode: log.mode, label: log.label, cases: log.checkpoints.map(item => ({
    label: item.label, result: Arrival.compare(dataset, log, { cutoff: item.cutoff, threshold })
  })) };
}

async function main([command, ...args]) {
  const options = Object.create(null);
  for (const arg of args) {
    const match = /^--(snapshot|log|cutoff|threshold|id|out|duration|interval|from|until|left|right)=(.+)$/.exec(arg);
    if (!match || Object.hasOwn(options, match[1])) throw Error('无效或重复的参数 · ' + arg);
    options[match[1]] = match[2];
  }
  const { snapshot = dataPath('bls-payrolls.json'), log, cutoff, threshold, id, out, duration, interval, from, until, left, right } = options;
  if (command !== 'watch' && (duration !== undefined || interval !== undefined)) throw Error('时长和间隔用于 watch。');
  if (command !== 'timeline' && (from !== undefined || until !== undefined)) throw Error('起止时间用于 timeline。');
  if (!['channels', 'channel-policies'].includes(command) && (left !== undefined || right !== undefined)) {
    throw Error('左右台账用于 channels 或 channel-policies。');
  }
  const jobs = threshold === undefined ? undefined : Number(threshold);
  const dataset = await readJson(snapshot);
  let result;
  if (['replay', 'freshness'].includes(command) && log && Arrival.iso(cutoff) && !id) {
    result = Arrival.compare(dataset, await readJson(log), { cutoff, threshold: jobs });
    if (command === 'freshness') result = Arrival.freshness(result);
  } else if (command === 'timeline' && log && cutoff === undefined && !id) {
    result = Arrival.timeline(dataset, await readJson(log), { from, until, threshold: jobs });
  } else if (['channels', 'channel-policies'].includes(command) && left && right && !log && Arrival.iso(cutoff) && !id) {
    const [a, b] = await Promise.all([readJson(left), readJson(right)]);
    const run = command === 'channels' ? Arrival.compareChannels : Arrival.channelPolicies;
    result = run(dataset, a, b, { cutoff, threshold: jobs });
  } else if (['channel-study', 'channel-policy-study'].includes(command) && !log && cutoff === undefined && !id) {
    const study = Arrival.validateChannelStudy(await readJson(dataPath('macro-arrival-channels.json')));
    const pair = command === 'channel-study';
    const run = pair ? Arrival.compareChannels : Arrival.channelPolicies;
    result = { format: pair ? 'quant-lab-macro-arrival-channel-results' : 'quant-lab-macro-channel-policy-study',
      version: 1, cases: study.checkpoints.map(item => ({
        label: item.label, result: run(dataset, study.left, study.right, { cutoff: item.cutoff, threshold: jobs })
    })) };
  } else if (['observe', 'watch'].includes(command) && id && cutoff === undefined && threshold === undefined) {
    const existing = log ? await readJson(log) :
      { format: Arrival.format, version: 1, mode: 'observed', label: '本地官方归档采集', checkpoints: [], observations: [] };
    result = command === 'observe' ? await observe(dataset, existing, id) : await watch(dataset, existing, id, {
      duration: duration === undefined ? undefined : Number(duration), interval: interval === undefined ? undefined : Number(interval)
    });
  } else if (command === 'plan' && id && !log && cutoff === undefined && threshold === undefined) {
    const target = captureTarget(dataset, id);
    const { publishedAt, planned, ...identity } = target;
    result = { ...identity, ...(planned ? { scheduledAt: publishedAt } : { publishedAt }) };
  } else if (['study', 'timeline-study'].includes(command) && !log && cutoff === undefined && !id) {
    const logs = await Promise.all(['macro-arrival-observations.json', 'macro-arrival-scenario.json']
      .map(name => readJson(dataPath(name))));
    if (command === 'study') result = { format: 'quant-lab-macro-arrival-study', version: 1,
      groups: logs.map(item => runCheckpoints(dataset, item, jobs)) };
    else result = { format: 'quant-lab-macro-arrival-timeline-study', version: 1,
      groups: logs.map(item => Arrival.timeline(dataset, item, { ...Arrival.timelineExamples[item.mode], threshold: jobs })) };
  } else {
    throw Error('用法 · macro-arrival.cjs study、timeline-study、channel-study 或 channel-policy-study | replay 或 freshness --log=journal.json --cutoff=UTC | timeline --log=journal.json --from=UTC --until=UTC | channels 或 channel-policies --left=a.json --right=b.json --cutoff=UTC | plan 或 observe --id=公告编号 | watch --id=公告编号 [--duration=180 --interval=10]，可加 --out=新文件.json');
  }
  const text = JSON.stringify(result, null, 2) + '\n';
  if (out) await writeFile(out, text, { flag: 'wx' });
  else process.stdout.write(text);
}

if (require.main === module) main(process.argv.slice(2)).catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
module.exports = { observe, watch };

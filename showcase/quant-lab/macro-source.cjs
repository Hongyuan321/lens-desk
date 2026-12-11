'use strict';
const { readFile, stat, writeFile } = require('node:fs/promises');
const { isDeepStrictEqual } = require('node:util');
const path = require('node:path');
const Clock = require('./macro-clock.js');
const Events = require('./macro-events.js');
const Arrival = require('./macro-arrival.js');
const MacroReceipt = require('./macro-receipt.js');
const months = 'January February March April May June July August September October November December'.split(' ');
const published = /\b(USDL-\d{2}-\d{4})\s+8:30\s+a\.m\.\s*\(ET\)\s+\w+,\s+(\w+)\s+(\d{1,2}),\s+(\d{4})/i;
const title = /THE EMPLOYMENT SITUATION\s*[-–—]\s*(\w+)\s+(\d{4})/i;
const monthIndex = name => months.findIndex(month => month.toLowerCase() === name.toLowerCase());
const num = value => Number(value.replaceAll(',', ''));
const signed = '([+\\-]?[0-9,]+)';
const revisionPattern = /(?:total nonfarm payroll employment|the change) for (\w+) was revised (up|down) by ([\d,]+),?\s+from ([+\-]?[\d,]+) to ([+\-]?[\d,]+)/gi;

function textFromHtml(html) {
  return html.replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi, ' ').replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;|&#160;|&#xA0;/gi, ' ').replace(/&minus;|&#8722;|&#x2212;|−/gi, '-')
    .replace(/&ndash;|&mdash;/gi, '-').replace(/\s+/g, ' ');
}

function parseRelease(html, archiveDate) {
  Clock.releaseTime(archiveDate);
  const text = textFromHtml(html);
  const header = published.exec(text);
  const section = title.exec(text);
  if (!header || !section || header.index > section.index) throw Error('无法识别公告编号、发布时间或报道月份。');
  const [, id, pubMonth, day, pubYear] = header;
  const month = monthIndex(section[1]);
  const year = Number(section[2]);
  const verifiedDate = `${pubYear}-${String(monthIndex(pubMonth) + 1).padStart(2, '0')}-${day.padStart(2, '0')}`;
  if (verifiedDate !== archiveDate || month < 0) throw Error('公告中的日期与归档地址不符。');
  const period = `${year}-${String(month + 1).padStart(2, '0')}`;
  const body = text.slice(section.index + section[0].length);
  const lead = body.split(/This news release presents/i)[0].slice(0, 450);
  const withAmount = new RegExp('nonfarm payroll employment[^().]{0,95}\\(' + signed + '\\)', 'i').exec(lead);
  const movement = new RegExp('nonfarm payroll employment\\s+(?:(?:in \\w+ )?)(increased|rose|grew|edged up|decreased|fell|declined|edged down) by ' + signed, 'i').exec(lead);
  if (!withAmount && !movement) throw Error('无法可靠识别首报就业变动，请人工核对公告结构。');
  const initial = withAmount ? num(withAmount[1]) :
    (/^(increased|rose|grew|edged up)$/i.test(movement[1]) ? 1 : -1) * Math.abs(num(movement[2]));
  const revisions = Array.from(body.matchAll(revisionPattern), ([, name, direction, amount, previous, revised]) => {
    const oldMonth = monthIndex(name);
    const oldYear = year - Number(oldMonth > month);
    const value = num(revised);
    previous = num(previous);
    if (oldMonth < 0 || value - previous !== (direction.toLowerCase() === 'down' ? -1 : 1) * num(amount)) {
      throw Error('公告修订的月份或增减数无法核对。');
    }
    return { month: `${oldYear}-${String(oldMonth + 1).padStart(2, '0')}`, previous, value };
  });
  if (revisions.length !== 2) throw Error('公告需要两条可核对的月度修订，建议人工核对。');
  return { id, archiveDate, month: period, initial, revisions };
}

async function fetchArchive(date) {
  const response = await fetch(Clock.archiveUrl(date), { redirect: 'error', signal: AbortSignal.timeout(12000) });
  if (!response.ok || !response.headers.get('content-type')?.includes('text/html')) {
    throw Error(`BLS 返回 HTTP ${response.status}。可从官方归档保存 HTML 后离线导入。`);
  }
  return response.text();
}

function importRelease(dataset, release) {
  Clock.compile(dataset);
  const sameDate = dataset.releases.find(item => item.archiveDate === release.archiveDate);
  if (sameDate) {
    if (!isDeepStrictEqual(sameDate, release)) throw Error('同一发布日期的记录与仓库快照不同，请人工核对。');
    return dataset;
  }
  const next = { ...dataset, releases: [...dataset.releases, release] };
  Clock.compile(next);
  return next;
}

async function main([command, ...args]) {
  const options = Object.create(null);
  for (const arg of args) {
    const match = /^--(snapshot|date|html|cutoff|threshold|receipt|arrival-log|out)=(.+)$/.exec(arg);
    if (!match || Object.hasOwn(options, match[1])) throw Error('无效或重复的参数 · ' + arg);
    options[match[1]] = match[2];
  }
  const { snapshot = path.join(__dirname, 'bls-payrolls.json'), date, html, cutoff, threshold, receipt, out } = options;
  const logPath = options['arrival-log'];
  if (command === 'verify' && receipt && Object.keys(options).length === 1) {
    if ((await stat(receipt)).size > MacroReceipt.maxBytes) throw Error('回执不能超过 2 MB。');
    const data = await readFile(receipt, 'utf8');
    console.log(JSON.stringify(await MacroReceipt.verify(JSON.parse(data))));
    return;
  }
  const dataset = JSON.parse(await readFile(snapshot, 'utf8'));
  let result;
  if (['replay', 'seal'].includes(command) && !date && !html && !receipt && (!logPath || command === 'seal')) {
    const config = { cutoff, threshold: threshold === undefined ? undefined : Number(threshold) };
    let log;
    if (logPath) {
      if ((await stat(logPath)).size > Arrival.maxBytes) throw Error('采集台账不能超过 512 KB。');
      log = JSON.parse((await readFile(logPath, 'utf8')).replace(/^\uFEFF/, ''));
    }
    result = command === 'seal' ? await MacroReceipt.seal(dataset, config, log) : Events.withEvents(Clock.report(dataset, config));
  } else if (command === 'import' && date && !cutoff && threshold === undefined && !receipt && !logPath) {
    Clock.releaseTime(date);
    const source = html ? await readFile(html, 'utf8') : await fetchArchive(date);
    result = importRelease(dataset, parseRelease(source, date));
  } else {
    throw Error('用法 · macro-source.cjs replay 或 seal [--cutoff=2026-11-06T13:30:00.000Z] [--threshold=50000]，seal 可加 --arrival-log=journal.json | verify --receipt=macro.json | import --date=YYYY-MM-DD [--html=release.htm] [--snapshot=feed.json] [--out=new.json]');
  }
  const text = JSON.stringify(result, null, 2) + '\n';
  if (out) await writeFile(out, text, { flag: 'wx' });
  else process.stdout.write(text);
}

if (require.main === module) main(process.argv.slice(2)).catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
module.exports = { parseRelease, importRelease };

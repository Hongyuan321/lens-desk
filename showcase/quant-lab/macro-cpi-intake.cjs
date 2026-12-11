'use strict';

function plain(html) {
  return html.replace(/<sup\b[^>]*>[\s\S]*?<\/sup>/gi, '').replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;|&#160;|&#xA0;/gi, ' ').replace(/&minus;|&#8722;|&#x2212;|−/gi, '-')
    .replace(/&ndash;|&mdash;/gi, '—').replace(/\s+/g, ' ').trim();
}

function percent(value, allowMissing) {
  if (allowMissing && /^[-—–]+$/.test(value)) return null;
  if (!/^[+-]?\d+(?:\.\d+)?$/.test(value) || !Number.isFinite(Number(value))) {
    throw Error('CPI Table A 的最新月或同比数值无法解析。');
  }
  return Number(value);
}

function readCpiTable(html) {
  const title = /Table A\.\s*Percent changes in CPI for All Urban Consumers/i;
  let previousEnd = 0;
  for (const table of html.matchAll(/<table\b[^>]*>([\s\S]*?)<\/table>/gi)) {
    const [markup, inside] = table;
    const previousText = plain(html.slice(Math.max(previousEnd, table.index - 1800), table.index));
    previousEnd = table.index + markup.length;
    const headerMarkup = /<thead\b[^>]*>([\s\S]*?)<\/thead>/i.exec(inside)?.[1] ??
      inside.split(/<t[hd]\b[^>]*>\s*All items\s*<\/t[hd]>/i)[0];
    const header = plain(headerMarkup);
    const caption = plain(/<caption\b[^>]*>([\s\S]*?)<\/caption>/i.exec(inside)?.[1] ?? '');
    if (!title.test(caption) && !title.test(header) && !title.test(previousText)) continue;
    if (!/seasonally adjusted changes from preceding month/i.test(header) ||
        !/un(?:\s*[-—–]\s*)?adjusted\s+12(?:-mos\.|\s+months?)/i.test(header)) {
      throw Error('CPI Table A 的季调环比或未季调同比表头无法核对。');
    }
    const wanted = new Map([['all items', 'headline'], ['all items less food and energy', 'core']]);
    const entries = new Map();
    for (const row of inside.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)) {
      const cells = [...row[1].matchAll(/<(th|td)\b[^>]*>([\s\S]*?)<\/\1>/gi)].map(cell => plain(cell[2]));
      const kind = wanted.get(cells[0]?.toLowerCase());
      if (!kind) continue;
      if (entries.has(kind) || cells.length < 3) throw Error('CPI Table A 的总体或核心行有重复或缺列。');
      entries.set(kind, { monthlyPct: percent(cells.at(-2), false), annualPct: percent(cells.at(-1), true) });
    }
    if (entries.size !== 2) throw Error('CPI Table A 缺少总体或核心行。');
    return { ...entries.get('headline'), core: entries.get('core') };
  }
  throw Error('找不到 CPI Table A，请核对公告文本结构。');
}

function inspect(document, known) {
  const { publication, observation, bodyBase64 } = document;
  if (publication.kind !== 'cpi') throw Error('当前读数核查支持 CPI 公告的 HTML Table A。');
  const readings = readCpiTable(Buffer.from(bodyBase64, 'base64').toString('utf8'));
  const [year, month] = publication.period.split('-');
  const draft = {
    id: publication.id, kind: 'cpi', label: `${Number(month)} 月 CPI`, period: `${year}-${month}`,
    at: observation.publishedAt, ...readings, releaseId: observation.evidence.releaseId, source: observation.source
  };
  const fields = [
    ['总体环比', draft.monthlyPct, known?.monthlyPct],
    ['总体同比', draft.annualPct, known?.annualPct],
    ['核心环比', draft.core.monthlyPct, known?.core?.monthlyPct],
    ['核心同比', draft.core.annualPct, known?.core?.annualPct]
  ].map(([label, official, current]) => ({ label, official, current: current ?? null,
    status: current === undefined ? 'unrecorded' : current === official ? 'match' : 'different' }));
  return { format: 'quant-lab-cpi-intake', version: 1, sourceTable: 'Table A', collectedAt: observation.collectedAt,
    bodySha256: observation.evidence.sha256, draft, fields };
}

module.exports = { readCpiTable, inspect };

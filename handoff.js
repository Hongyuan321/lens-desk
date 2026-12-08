/* Derive the shift queue from the same ledger and review rules as the detail view. */
const HandoffQueue = (() => {
  const isNode = typeof module !== 'undefined' && module.exports;
  const workflow = isNode ? require('./workflow') : LensDesk;
  const review = isNode ? require('./review-agent') : ReviewAgent;
  const priorities = {
    media: { rank: 0, label: '存储介质缺失', action: '优先追查素材介质' },
    overdue: { rank: 1, label: '逾期未还', action: '跟进归还时间' },
    missing: { rank: 2, label: '缺件待复核', action: '继续补件与清点' },
    today: { rank: 3, label: '今日应还', action: '准备逐项清点' }
  };
  const snapshotFormat = 'lens-desk-handoff';
  const snapshotLimit = 16 * 1024;

  function missingDetail(parts) {
    return parts.map(item => `${item.part}缺 ${item.expected - item.received} 件`).join('、');
  }

  function missingKey(parts) {
    return review.requiresMediaPriority(review.retrieve({ missing: parts })) ? 'media' : 'missing';
  }

  function forKit(kit, today) {
    if (kit.state === 'review') {
      const { missing } = review.evidence(kit);
      const key = missingKey(missing);
      const since = kit.events.findLast(event => event.title === '归还清点')?.time ?? kit.loan.started;
      return { key, since, detail: missingDetail(missing), missing };
    }
    if (kit.state === 'out' && kit.loan.due <= today) {
      return {
        key: kit.loan.due < today ? 'overdue' : 'today', since: kit.loan.due, detail: `应还 ${kit.loan.due}`, due: kit.loan.due
      };
    }
    return null;
  }

  function list(kits, now = new Date()) {
    const today = workflow.localDate(now);
    return kits.flatMap(kit => {
      const item = forKit(kit, today);
      return item ? [{ id: kit.id, name: kit.name, ...item, ...priorities[item.key] }] : [];
    }).sort((a, b) => a.rank - b.rank || a.since.localeCompare(b.since) || a.id.localeCompare(b.id));
  }

  function toText(items, now = new Date()) {
    const clock = [now.getHours(), now.getMinutes()].map(value => String(value).padStart(2, '0')).join(':');
    const lines = ['映务台换班交接清单', `生成时间 ${workflow.localDate(now)} ${clock}（本地时间）`, `待处理 ${items.length} 项`, ''];
    if (!items.length) lines.push('当前没有到期或待复核的器材。');
    for (const [index, item] of items.entries()) {
      lines.push(`${index + 1}. ${item.id} ${item.name} · ${item.label}`, `   ${item.detail} · ${item.action}`);
    }
    lines.push('', '按生成时的台账整理。后续处理时请核对当前状态。');
    return lines.join('\n') + '\n';
  }

  function toSnapshot(items, now = new Date()) {
    return JSON.stringify({
      format: snapshotFormat,
      version: 1,
      generatedAt: now.toISOString(),
      asOfDay: workflow.localDate(now),
      items: items.map(({ id, due, missing }) => due ? { id, due } : { id, missing })
    }, null, 2) + '\n';
  }

  function isDay(value) {
    return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) &&
      workflow.localDate(new Date(value + 'T12:00:00')) === value;
  }

  function fromSnapshot(text) {
    if (typeof text !== 'string' || new TextEncoder().encode(text).length > snapshotLimit) throw Error('核对包不能超过 16 KB。');
    let snapshot;
    try { snapshot = JSON.parse(text); }
    catch { throw Error('请打开有效的 JSON 核对包。'); }
    const { format, version, generatedAt, asOfDay, items } = snapshot || {};
    if (format !== snapshotFormat || version !== 1) throw Error('核对包格式或版本不受支持。');
    if (typeof generatedAt !== 'string') throw Error('核对包的生成时间无效。');
    const timestamp = new Date(generatedAt);
    const catalog = new Map(workflow.catalog().map(item => [item.id, item]));
    if (Number.isNaN(timestamp.getTime()) || timestamp.toISOString() !== generatedAt || !isDay(asOfDay) ||
        !Array.isArray(items) || items.length > catalog.size || new Set(items.map(item => item?.id)).size !== items.length) {
      throw Error('核对包的时间或待办数量无效。');
    }
    const entries = items.map(item => {
      const kit = catalog.get(item?.id);
      if (!kit) throw Error('核对包含有未知器材编号。');
      const { id, name, parts } = kit;
      let key;
      let detail;
      if (Object.hasOwn(item, 'due')) {
        if (!isDay(item.due) || item.due > asOfDay || Object.hasOwn(item, 'missing')) throw Error('核对包的应还日期无效。');
        key = item.due < asOfDay ? 'overdue' : 'today';
        detail = `应还 ${item.due}`;
      } else {
        const missingByPart = new Map();
        if (!Array.isArray(item.missing) || item.missing.length < 1 || item.missing.length > parts.length) {
          throw Error('核对包缺少有效的配件清点数据。');
        }
        for (const fact of item.missing) {
          const part = parts.find(entry => entry.name === fact?.part);
          if (!part || missingByPart.has(part.name) || fact.expected !== part.qty ||
              !Number.isInteger(fact.received) || fact.received < 0 || fact.received >= part.qty) {
            throw Error('核对包的配件数量与套装清单不符。');
          }
          missingByPart.set(part.name, { part: part.name, expected: part.qty, received: fact.received });
        }
        const missing = parts.filter(part => missingByPart.has(part.name)).map(part => missingByPart.get(part.name));
        key = missingKey(missing);
        detail = missingDetail(missing);
      }
      return { id, name, key, detail, ...priorities[key] };
    });
    return { generatedAt, asOfDay, items: entries };
  }

  function compare(snapshot, localItems) {
    const local = new Map(localItems.map(item => [item.id, item]));
    const rows = snapshot.items.map(incoming => {
      const current = local.get(incoming.id);
      local.delete(incoming.id);
      const status = !current ? 'incoming' :
        current.key === incoming.key && current.detail === incoming.detail ? 'same' : 'changed';
      return { status, incoming, current };
    });
    return rows.concat([...local.values()].map(current => ({ status: 'local', current })));
  }

  return { list, toText, toSnapshot, fromSnapshot, compare, snapshotLimit };
})();
if (typeof module !== 'undefined' && module.exports) module.exports = HandoffQueue;

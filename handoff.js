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

  function forKit(kit, today) {
    if (kit.state === 'review') {
      const snapshot = review.evidence(kit);
      const key = review.requiresMediaPriority(review.retrieve(snapshot)) ? 'media' : 'missing';
      const since = kit.events.findLast(event => event.title === '归还清点')?.time ?? kit.loan.started;
      return {
        key, since, detail: snapshot.missing.map(item => `${item.part}缺 ${item.expected - item.received} 件`).join('、')
      };
    }
    if (kit.state === 'out' && kit.loan.due <= today) {
      return {
        key: kit.loan.due < today ? 'overdue' : 'today', since: kit.loan.due, detail: `应还 ${kit.loan.due}`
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

  return { list, toText };
})();
if (typeof module !== 'undefined' && module.exports) module.exports = HandoffQueue;

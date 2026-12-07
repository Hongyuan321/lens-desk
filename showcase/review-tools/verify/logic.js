'use strict';
const ReplayReview = (() => {
  const node = typeof module !== 'undefined' && module.exports;
  const scheduling = node ? require('../room/logic') : RoomReview;
  const datasets = node ? require('../data/logic') : DataReview;
  const reviews = node ? require('../review') : CourseReview;

  function steps(records, replay) {
    return records.map((entry, index) => {
      try {
        if (!entry || typeof entry.reviewer !== 'string' || typeof entry.reason !== 'string' ||
          typeof entry.at !== 'string' || new Date(entry.at).toISOString() !== entry.at) throw Error('复核人、依据或时间格式无效');
        const checked = reviews.record(entry, new Date(entry.at));
        return { ...checked, effect: replay(entry) };
      } catch (error) {
        throw Error(`第 ${index + 1} 条：${error instanceof RangeError ? '时间格式无效' : error.message}`);
      }
    });
  }

  function sameBooking(left, right) {
    return !!left && !!right && ['id', 'title', 'room', 'start', 'end'].every(field => left[field] === right[field]);
  }

  function room(report) {
    let bookings = scheduling.sampleBookings();
    const initial = scheduling.conflicts(bookings).length;
    const checked = steps(report.records, entry => {
      const before = bookings.find(booking => booking.id === entry.before?.id);
      if (entry.action !== '批准调整' || !sameBooking(before, entry.before)) throw Error('原预约与当前回放状态不一致');
      if (!entry.after) throw Error('缺少调整后的预约');
      const next = scheduling.move(bookings, before.id, entry.after, scheduling.rooms);
      const after = next.find(booking => booking.id === before.id);
      if (!sameBooking(after, entry.after)) throw Error('调整后的预约与规则计算不一致');
      bookings = next;
      return `${before.id} ${before.room} ${before.start}–${before.end} → ${after.room} ${after.start}–${after.end}`;
    });
    return { kind: '场地复核', checked, summary: `冲突由 ${initial} 组变为 ${scheduling.conflicts(bookings).length} 组。` };
  }

  function data(report, rawSource) {
    if (!rawSource && !report.example) throw Error('请粘贴当时检查的原始 CSV');
    const source = rawSource || datasets.sample;
    if (report.source !== datasets.fingerprint(source) || report.example !== (source === datasets.sample)) throw Error('原始 CSV 与记录中的数据来源不一致');
    const rows = datasets.parseCsv(source);
    const flagged = new Set(datasets.issues(rows).map(item => item.index));
    const decisions = Object.create(null);
    const checked = steps(report.records, entry => {
      const before = entry.before;
      const index = before?.index;
      if (before?.source !== report.source || before?.example !== report.example || !flagged.has(index) ||
        !Array.isArray(before.cells) || before.cells.length !== 3 || before.cells.some((cell, i) => cell !== rows[index][i])) throw Error('样本行与原始 CSV 不一致');
      if (before.decision !== (decisions[index] ?? '待复核')) throw Error('原决定与前序操作不一致');
      const decision = entry.after?.decision;
      if (!['保留', '排除'].includes(decision) || decision === before.decision || entry.action !== decision + '样本') throw Error('处置结果无效');
      decisions[index] = decision;
      return `第 ${index + 1} 条 · ${rows[index][0]} · ${before.decision} → ${decision}`;
    });
    const remaining = datasets.issues(rows.filter((_, index) => decisions[index] !== '排除')).length;
    const pending = [...flagged].filter(index => !decisions[index]).length;
    return { kind: '数据质检', checked, summary: `原数据 ${rows.length} 条，${pending} 条待复核，保留数据还有 ${remaining} 条被规则标记。` };
  }

  function verify(report, source = '') {
    if (!Array.isArray(report?.records) || !report.records.length) throw Error('记录文件里没有可回放的复核操作');
    if (typeof report.source === 'string' && typeof report.example === 'boolean') return data(report, source);
    if (report.sample === true) return room(report);
    throw Error('记录格式与场地工具或数据工具的导出格式不一致');
  }

  return { verify };
})();
if (typeof module !== 'undefined' && module.exports) module.exports = ReplayReview;

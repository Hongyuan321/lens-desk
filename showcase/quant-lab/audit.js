'use strict';
const StudyAudit = (() => {
  const Clock = typeof module !== 'undefined' && module.exports ? require('../quant-clock/engine.js') : QuantClock;
  const checks = { temporal: '时间边界核查', selection: '选择偏差对照', friction: '固定计划费用复跑' };
  const cues = {
    temporal: /结算|时钟|前视|未来数据|隔离期|越界|时间边界/,
    selection: /事后|选参数|尝试|选优|候选|样本外/,
    friction: /费用|成本|手续费|摩擦|换手|基点/
  };

  function questionText(value) {
    if (typeof value !== 'string' || !value.trim() || value.trim().length > 180) throw Error('请填写 1 至 180 字的复核问题。');
    return value.trim();
  }

  function explicit(question) {
    const hits = Object.entries(cues).filter(([, pattern]) => pattern.test(question));
    return hits.length === 1 ? hits[0][0] : null;
  }

  function execute(check, run) {
    if (check === 'temporal') {
      const rows = run.folds.map(fold => {
        const safe = fold.trainSettlement < fold.decision;
        return [fold.number, Clock.day(fold.trainSettlement), Clock.day(fold.decision), Clock.day(fold.testFirst), safe ? '通过' : '越界'];
      });
      return { id: 'T01', title: checks.temporal,
        summary: `走步测试的逐期仓位越界数为 ${run.results.walk.violations}。下表核查每折选参时最晚可见的训练结算日。`,
        columns: ['折', '训练最后结算', '测试首日决策', '测试首次成交', '复核'], rows,
        formats: ['text', 'text', 'text', 'text', 'text'] };
    }
    if (check === 'selection') {
      return { id: 'S01', title: checks.selection,
        summary: `每折仅按训练结果选参，共尝试 ${run.trialCount} 次。事后对照查看了整个测试区间，展示这项信息差。`,
        columns: ['方案', '候选选择', '同一区间净收益', '最大回撤'],
        rows: [
          ['走步', run.folds.map(fold => fold.winner).join(' → '), run.results.walk.net, run.results.walk.drawdown],
          ['事后优选参考', run.hindsightWinner, run.results.hindsight.net, run.results.hindsight.drawdown],
          ['买入持有', '固定基准', run.results.hold.net, run.results.hold.drawdown]
        ], formats: ['text', 'text', 'percent', 'percent'] };
    }
    if (check === 'friction') {
      return { id: 'C01', title: checks.friction, summary: '冻结原走步计划的每一笔仓位，使用同一起点和终点改变单边费率。',
        columns: ['费率（基点）', '冻结计划净收益', '买入持有净收益', '计划成交次数'],
        rows: run.stress.map(item => [item.bps, item.walk.net, item.hold.net, item.walk.fills]),
        formats: ['text', 'percent', 'percent', 'text'] };
    }
    throw Error('复核工具编号不受支持。');
  }

  return { checks, questionText, explicit, execute };
})();
if (typeof module !== 'undefined' && module.exports) module.exports = StudyAudit;

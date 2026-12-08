'use strict';
const QuantAudit = (() => {
  const Engine = typeof module !== 'undefined' && module.exports ? require('./engine.js') : QuantClock;
  const checks = {
    clock: '核对信息时点',
    costs: '复跑费用压力',
    windows: '分段复跑'
  };
  const vocabulary = {
    clock: /未来价格|前视|未来数据|未来函数|数据时点|时间戳|可用时间|越界/,
    costs: /费用|费率|摩擦|成本|佣金|换手|千分|基点|每次扣|每笔扣/,
    windows: /分段|趋势|反转|震荡|区间|阶段|稳定|换.*行情/
  };

  function questionText(value) {
    if (typeof value !== 'string' || !value.trim() || value.trim().length > 180) throw Error('请输入 1 至 180 字的复核问题。');
    return value.trim();
  }

  function explicitTopic(question) {
    const clues = Object.entries(vocabulary).flatMap(([check, pattern]) => {
      const phrase = question.match(pattern)?.[0];
      return phrase ? [{ check, phrase }] : [];
    });
    return clues.length === 1 ? clues[0] : null;
  }

  function ruleChoice(question) {
    return explicitTopic(question)?.check || 'clock';
  }

  function ranges(rows, qualifies) {
    const bands = [];
    for (const row of rows) {
      if (!qualifies(row)) continue;
      const bps = row[0];
      const last = bands.at(-1);
      if (last && last.toBps + 1 === bps) last.toBps = bps;
      else bands.push({ fromBps: bps, toBps: bps });
    }
    return bands;
  }

  function costStress(run) {
    const sweep = Array.from({ length: Engine.maxBps + 1 }, (_, bps) => {
      const clean = Engine.backtest(run.bars, { kind: 'clean', bps, ...run.range });
      const hold = Engine.backtest(run.bars, { kind: 'hold', bps, ...run.range });
      return [bps, clean.net, hold.net, clean.fees];
    });
    const threshold = 1e-12; // Treat float rounding near zero as a tie.
    const positive = ranges(sweep, row => row[1] > threshold);
    const beatsHold = ranges(sweep, row => row[1] - row[2] > threshold);
    const boundaries = [...positive, ...beatsHold].flatMap(({ fromBps, toBps }) =>
      [fromBps - 1, fromBps, toBps, toBps + 1]);
    const levels = [...new Set([0, 25, 75, Engine.maxBps, run.config.bps, ...boundaries])]
      .filter(bps => bps >= 0 && bps <= Engine.maxBps).sort((a, b) => a - b);
    return {
      rows: levels.map(bps => sweep[bps]),
      costRanges: { maxBps: Engine.maxBps, positive, beatsHold }
    };
  }

  function execute(check, run) {
    const { config, results } = run;
    if (check === 'clock') {
      const row = results.leak.rows.find(row => row.lookAhead);
      return {
        title: checks.clock, summary: '用同一条多仓／空仓规则，只更换信号的读取时点。',
        columns: ['运行方式', '越界行数', '净收益', '成交次数'],
        rows: ['leak', 'clean', 'hold'].map(key => [
          Engine.kinds[key], results[key].violations, results[key].net, results[key].fills
        ]),
        formats: ['text', 'count', 'percent', 'count'],
        evidence: { decision: row.decision, fill: row.fill, source: row.source, exit: row.exit }
      };
    }
    if (check === 'costs') {
      return {
        title: checks.costs, summary: '保持信号与区间固定，改变单边成交费后重算现金与净值。',
        columns: ['单边费用（基点）', '按时钟交易', '买入持有', '策略累计费用'],
        ...costStress(run),
        formats: ['count', 'percent', 'percent', 'percent']
      };
    }
    if (check === 'windows') {
      return {
        title: checks.windows, summary: '三个窗口分别从现金开始，最后一个开盘退出；每段使用同一规则与费率。',
        columns: ['合成行情段', '按时钟交易', '买入持有', '策略最大回撤'],
        rows: ['trend', 'reversal', 'chop'].map(window => {
          const segment = Engine.run({ ...config, window }).results;
          return [Engine.windows[window], segment.clean.net, segment.hold.net, segment.clean.drawdown];
        }),
        formats: ['text', 'percent', 'percent', 'percent']
      };
    }
    throw Error('复核编号超出可执行范围。');
  }

  return { checks, questionText, explicitTopic, ruleChoice, execute };
})();
if (typeof module !== 'undefined' && module.exports) module.exports = QuantAudit;

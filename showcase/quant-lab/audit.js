'use strict';
const StudyAudit = (() => {
  const Clock = typeof module !== 'undefined' && module.exports ? require('../quant-clock/engine.js') : QuantClock;
  const Macro = typeof module !== 'undefined' && module.exports ? require('./macro-events.js') : OfficialMacroEvents;
  const checks = { temporal: '时间边界核查', selection: '选择偏差对照', friction: '固定计划费用复跑' };
  const cues = {
    temporal: /训练.{0,10}结算|结算.{0,14}(?:时间|决策|开仓|成交)|结算价|时点|前视|未来数据|隔离期|越界|时间边界|偷看.{0,10}(?:价格|行情|数据)|(?:成交|入场|开仓).{0,18}(?:之前|以前|前).{0,26}(?:信号|依据|训练|信息|观测|数据)|(?:依据|观测).{0,8}前一天|前一天.{0,8}(?:依据|看到|观测)|当时.{0,10}(?:知道|看见|可用)/,
    selection: /事后|选参|选参数|选优|候选|挑.{0,5}冠军|冠军.{0,12}(?:下回|下一|逐折|滚动)|试.{0,10}(?:回看长度|多套|太多次)|留最好的|(?:整段|全段).{0,12}挑/,
    friction: /费用|成本|手续费|佣金|摩擦|换手|基点|券商.{0,4}的钱|付给券商|(?:变化|换仓|成交|操作|交易|转一次方向).{0,10}(?:扣|少一点|损耗)/
  };
  const hints = { temporal: /顺序|前一天|什么时候|当场|版本|先到|开盘前/,
    selection: /筛掉|赢家|胜出|拿第一|最好那个|运气|碰巧/,
    friction: /扣费|折损|磨损|交钱|余额|开支|损耗/ };
  const destinations = {
    payroll: { label: '非农回填跨期对照', href: '#payroll-backfill' },
    payrollLatency: { label: '非农公布后 60 秒实验', href: '#payroll-latency-study' },
    macro: { label: '宏观发布回放', href: '#macro-clock' },
    arrival: { label: '官方发布时间与实际采集时间', href: '#macro-arrival' },
    channels: { label: 'BLS HTML 与 PDF 两路采集', href: '#macro-arrival-channels' },
    clock: { label: '数据时钟实验', href: '#data-clock' },
    audit: { label: '查看可用复核工具', href: '#audit-buttons' }
  };
  const actions = [...Object.keys(checks), 'temporal+selection', 'temporal+friction', 'selection+friction',
    'temporal+selection+friction', 'clarify', 'unsupported'];
  const domain = /回测|实验|净值|回撤|行情|账户|持仓|仓位|交易|成交|买入|卖出|走步|样本外|样本内|策略|信号|开盘|收盘/;
  const unrelated = /航班|机票|行程|旅游|旅行|酒店|咖啡|红茶|食谱|天气|借相机|写诗|推荐.{0,7}(?:股票|基金)|预测.{0,8}(?:股价|涨跌)/;

  function questionText(value) {
    if (typeof value !== 'string' || !value.trim() || value.trim().length > 180) throw Error('请填写 1 至 180 字的复核问题。');
    return value.trim();
  }

  function destinationFor(part) {
    const payroll = /非农|岗位增量/.test(part);
    const cpi = /CPI|消费者价格指数/i.test(part);
    const macro = payroll || cpi || /PCE|FOMC|BLS|美联储|官方公告|利率决议|通胀/i.test(part);
    if (cpi && /HTML.*PDF|PDF.*HTML|两(?:个|条)渠道/i.test(part)) return 'channels';
    if (payroll && /历史|36\s*个月|202[2-5]/.test(part) && /(?:60|120)\s*秒/.test(part)) return 'payrollLatency';
    if (macro && /采集|入库|进台账|数据到达/.test(part)) return 'arrival';
    if ((payroll || /BLS/i.test(part)) && /回填|跨期|双窗口|两段/.test(part)) return 'payroll';
    if (macro) return 'macro';
    if (/报价版本|报价修订|开盘.{0,5}修订|数据时钟|报价.{0,8}晚到/.test(part)) return 'clock';
    return null;
  }

  function checksFor(part) {
    return unrelated.test(part) ? [] : Object.keys(cues).filter(check => cues[check].test(part));
  }

  function plan(question, raw = null) {
    const text = questionText(question);
    const links = new Set();
    const macroLinks = new Map();
    const evidence = new Set();
    const other = [];
    const trim = part => part.trim().replace(/^[，,\s]+|[，,\s]+$/g, '');
    const parts = text.split(/[。！？!?；;\n]+|[，,]?(?:另外|另请|顺便|还想问|再帮我|并且|并检查|也看看|同时(?:请|帮我|也)?(?:看|查|核对|检查))/)
      .map(trim).filter(Boolean).flatMap(part => {
        if (!destinationFor(part)) return [part];
        const choices = part.split(/以及|[和与、]/).map(trim).filter(Boolean);
        // Keep a reference such as “公告和实施” together unless the other part has its own intent.
        return choices.every(choice => destinationFor(choice) || checksFor(choice).length || unrelated.test(choice)) ? choices : [part];
      });
    for (const part of parts) {
      const destination = destinationFor(part);
      if (destination) {
        links.add(destination);
        if (destination === 'macro') {
          const link = Macro.replayLink(part) ?? destinations.macro;
          macroLinks.set(link.href, link);
        }
        continue;
      }
      const hits = checksFor(part);
      if (hits.length) hits.forEach(check => evidence.add(check));
      else other.push(part);
    }
    const matched = Object.keys(checks).filter(check => evidence.has(check));
    const linksTo = [...links];
    const macroNavigation = [...macroLinks.values()];
    const specificMacroLinks = macroNavigation.some(link => link !== destinations.macro) ? { macroLinks: macroNavigation } : {};
    if ((matched.length || linksTo.length) && other.length) {
      return { status: 'clarify', checks: [], matched, destinations: linksTo, decisionSource: 'rules', ...specificMacroLinks,
        message: linksTo.length ? '已找到数据查询的入口。请把剩下的问题单独提出，或直接选择要执行的检查。' :
          '识别到部分复核需求。请把剩下的问题单独提出，或直接选择要执行的检查。' };
    }
    if (matched.length) {
      return { status: 'run', checks: matched, matched, destinations: linksTo, decisionSource: 'rules', ...specificMacroLinks,
        ...(linksTo.length ? { message: '问题中的数据查询部分请到对应入口核对。' } : {}) };
    }
    if (linksTo.length) {
      return { status: 'redirect', checks: [], matched, destinations: linksTo, decisionSource: 'rules', ...specificMacroLinks,
        message: '这个问题请到对应的数据实验查看。当前的走步复核没有运行。' };
    }
    const proposed = typeof raw === 'string' ? raw.split('+') : [];
    const inDomain = domain.test(text) && !unrelated.test(text);
    if (parts.length === 1 && inDomain && actions.includes(raw) &&
        proposed.every(check => hints[check]?.test(text))) {
      return { status: 'run', checks: proposed, matched, destinations: [], decisionSource: 'model' };
    }
    if (inDomain) {
      return { status: 'clarify', checks: [], matched, destinations: [], decisionSource: 'rules',
        message: '请说明要核对时间边界、选参偏差还是费用。也可以直接选择上方的检查按钮。' };
    }
    return { status: 'unsupported', checks: [], matched, destinations: ['audit'], decisionSource: 'rules',
      message: '这个问题超出砺算的走步复核范围。当前支持时间边界、选参偏差和费用核查。' };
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

  return { checks, destinations, actions, questionText, plan, execute };
})();
if (typeof module !== 'undefined' && module.exports) module.exports = StudyAudit;

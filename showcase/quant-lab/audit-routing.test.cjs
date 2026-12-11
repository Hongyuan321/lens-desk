'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
const Audit = require('./audit.js');
const Study = require('./study.js');
const { review } = require('./gateway.cjs');
const cases = require('./audit-benchmark-cases.json');

test('all twelve examples route safely in browser rules and when the model picks the wrong tool', async () => {
  const config = Study.defaultConfig;
  for (const item of cases) {
    const plan = Audit.plan(item.question);
    assert.equal(plan.status, item.status, item.id);
    assert.deepEqual(plan.checks, item.checks, item.id);
    assert.deepEqual(plan.destinations, item.destinations ?? [], item.id);
    const actual = await review({ config, question: item.question }, {
      ask: async () => ({ check: 'clarify', reports: [{ id: 'injected' }] })
    });
    assert.equal(actual.raw, 'clarify', item.id);
    assert.equal(actual.status, item.status, item.id);
    assert.deepEqual(actual.checks, item.checks, item.id);
    assert.deepEqual(actual.destinations, item.destinations ?? [], item.id);
    assert.deepEqual(actual.reports, item.checks.map(check => Audit.execute(check, Study.run())), item.id);
  }
});

test('a mixed request can run the audit and link to a second module without inventing a report', () => {
  const plan = Audit.plan('请查手续费和 CPI 同比。');
  assert.deepEqual(plan.checks, ['friction']);
  assert.deepEqual(plan.destinations, ['macro']);
  assert.deepEqual(Audit.plan('11 月非农首报是多少？').destinations, ['macro']);
  assert.equal(Audit.plan('今天买机票的成本多少？', 'friction').status, 'unsupported');
});

test('compound data questions retain the second request and references about one announcement stay together', async () => {
  const known = await review({ config: Study.defaultConfig, question: '查 CPI 并且要核对佣金。' }, {
    ask: async () => ({ check: 'unsupported' })
  });
  assert.equal(known.raw, 'unsupported');
  assert.deepEqual(known.destinations, ['macro']);
  assert.deepEqual(known.reports.map(report => report.id), ['C01']);
  for (const question of ['看 11 月 CPI。顺便解释这张图。', '看 11 月 CPI 和明天的航班。']) {
    const plan = Audit.plan(question, 'temporal');
    assert.equal(plan.status, 'clarify');
    assert.deepEqual(plan.destinations, ['macro']);
    assert.deepEqual(plan.checks, []);
  }
  const exchange = Audit.plan('看 11 月 CPI，同时核对选参。');
  assert.deepEqual(exchange.destinations, ['macro']);
  assert.deepEqual(exchange.checks, ['selection']);
  assert.equal(Audit.plan('FOMC 公告和实施是同一天吗？').status, 'redirect');
});

test('dated macro questions link to the matching published event without dropping other intents', () => {
  const plan = Audit.plan('查 2026 年 11 月核心 CPI 同比，并且核对佣金。', 'unsupported');
  assert.deepEqual(plan.checks, ['friction']);
  assert.deepEqual(plan.destinations, ['macro']);
  assert.deepEqual(plan.macroLinks, [{ label: '查看 2026 年 11 月 CPI 公布时',
    href: '?at=2026-12-10T13%3A30%3A00.000Z#macro-clock' }]);
  const mixed = Audit.plan('2022-06 FOMC 公告和实施是同一天吗？顺便查 2026 年 11 月 CPI。');
  assert.deepEqual(mixed.macroLinks.map(link => new URL(link.href, 'https://example.com').searchParams.get('at')),
    ['2022-06-15T18:00:00.000Z', '2026-12-10T13:30:00.000Z']);
  assert.equal(Audit.plan('2026 年 12 月 CPI 是多少？').macroLinks, undefined);
  assert.equal(Audit.plan('2026 年 11 月 CPI 公布前看到了什么？').macroLinks, undefined);
  assert.equal(Audit.plan('2022 年 6 月核心 CPI 是多少？').macroLinks, undefined);
  assert.equal(Audit.plan('11 月 CPI 同比多少？').macroLinks, undefined);
  const mixedCoverage = Audit.plan('查 2026 年 11 月 CPI。顺便查 2027 年 1 月非农。');
  assert.equal(mixedCoverage.macroLinks.at(-1).href, '#macro-clock');
});

test('the dual-clock suite preserves multi-intent routing and the actual model audit trail', () => {
  const questions = require('./audit-arrival-cases.json');
  const evidence = require('./audit-arrival-evidence.json');
  assert.equal(evidence.suite, 'arrival');
  assert.equal(evidence.rows.length, questions.length);
  for (const [index, expected] of questions.entries()) {
    const row = evidence.rows[index];
    assert.equal(row.id, expected.id);
    assert.equal(row.question, expected.question);
    assert.equal(row.expectedRaw, expected.expectedRaw);
    assert(Audit.actions.includes(row.raw), row.id);
    for (const raw of [undefined, row.raw]) {
      const plan = Audit.plan(row.question, raw);
      assert.equal(plan.status, expected.status, row.id);
      assert.deepEqual(plan.checks, expected.checks, row.id);
      assert.deepEqual(plan.destinations, expected.destinations, row.id);
    }
    assert.deepEqual(row.executed, { status: expected.status, checks: expected.checks, destinations: expected.destinations,
      reports: expected.checks.map(check => Audit.execute(check, Study.run()).id) });
  }
  assert.equal(evidence.rawMatches, evidence.rows.filter(row => row.raw === row.expectedRaw).length);
});

test('rule and model routing can ask for clarification and never silently default to temporal', async () => {
  const uncertain = await review({ config: Study.defaultConfig, question: '这个实验到底该信哪部分？' }, {
    ask: async () => ({ check: 'clarify' })
  });
  assert.equal(uncertain.status, 'clarify');
  assert.deepEqual(uncertain.reports, []);
  const partial = Audit.plan('核对费用。顺便解释这张图的意思。', 'friction');
  assert.equal(partial.status, 'clarify');
  assert.deepEqual(partial.matched, ['friction']);
  assert.deepEqual(partial.checks, []);
});

test('an in-scope model plan without explicit rules preserves multiple checks and report order', async () => {
  const actual = await review({ config: Study.defaultConfig, question: '回测里筛掉的方案和扣费，对结果都有什么影响？' }, {
    ask: async () => ({ check: 'selection+friction' })
  });
  assert.equal(actual.decisionSource, 'model');
  assert.deepEqual(actual.checks, ['selection', 'friction']);
  assert.deepEqual(actual.reports.map(report => report.id), ['S01', 'C01']);
  assert.equal(Audit.plan('这个回测我有两处疑惑。', 'selection+friction').status, 'clarify');
  assert.equal(Audit.plan('这个回测筛掉的方案重要吗？', 'temporal').status, 'clarify');
});

test('the original single-check result stays available and fallback retains explicit requested checks', async () => {
  assert.deepEqual(Audit.plan('每折训练最后一次结算，会比测试首日决策早吗？').checks, ['temporal']);
  const single = await review({ config: Study.defaultConfig, question: '核查时点。' }, { ask: async () => ({}) });
  assert.equal(single.mode, 'rules');
  assert.equal(single.check, 'temporal');
  assert.equal(single.report.id, 'T01');
  const mixed = await review({ config: Study.defaultConfig, question: '复核隔离期和手续费。' }, { ask: async () => ({}) });
  assert.deepEqual(mixed.reports.map(report => report.id), ['T01', 'C01']);
  assert.equal(mixed.report, null);
});

test('the archived live benchmark still yields the reported execution and evidence IDs', () => {
  const evidence = require('./audit-benchmark-evidence.json');
  assert.equal(evidence.rows.length, cases.length);
  for (const [index, row] of evidence.rows.entries()) {
    const expected = cases[index];
    assert.equal(row.id, expected.id);
    assert.equal(row.question, expected.question);
    assert(Audit.actions.includes(row.raw), expected.id);
    const replay = Audit.plan(row.question, row.raw);
    assert.equal(replay.status, row.executed.status, expected.id);
    assert.deepEqual(replay.checks, row.executed.checks, expected.id);
    assert.deepEqual(replay.destinations, row.executed.destinations, expected.id);
    assert.deepEqual(replay.checks.map(check => Audit.execute(check, Study.run()).id), row.executed.reports, expected.id);
  }
});

test('the model split experiment preserves clause evidence and exact-match counts', () => {
  const { splitQuestion, merge } = require('./audit-split-experiment.cjs');
  const splitCases = require('./audit-split-cases.json');
  const evidence = require('./audit-split-evidence.json');
  assert.equal(merge(['friction', 'selection+friction', 'temporal']), 'temporal+selection+friction');
  assert.equal(merge(['unsupported', 'unsupported']), 'unsupported');
  assert.equal(merge(['temporal', 'unsupported']), 'clarify');
  assert.equal(merge(['selection', 'clarify']), 'clarify');
  assert.equal(merge(['']), null);
  assert.equal(evidence.rows.length, splitCases.length);
  const mixed = evidence.rows.filter(row => row.expected.includes('+'));
  assert.equal(evidence.total, evidence.rows.length);
  assert.equal(evidence.mixed, mixed.length);
  assert.equal(evidence.requests, evidence.rows.length + evidence.rows.flatMap(row => row.requests).length);
  for (const [index, row] of evidence.rows.entries()) {
    const item = splitCases[index];
    assert.equal(row.id, item.id);
    assert.equal(row.expected, item.expected);
    assert.equal(row.baseline.question, item.question);
    assert(Audit.actions.includes(row.baseline.raw), item.id);
    const parts = splitQuestion(item.question);
    assert.deepEqual(row.requests.map(request => request.question), parts.length > 1 ? parts : []);
    const choice = row.requests.length ? merge(row.requests.map(request => request.raw)) : row.baseline.raw;
    assert.equal(row.composed, choice, item.id);
    assert.equal(row.baselineMatch, row.baseline.raw === item.expected, item.id);
    assert.equal(row.composedMatch, choice === item.expected, item.id);
  }
  assert.equal(evidence.baselineMatches, evidence.rows.filter(row => row.baselineMatch).length);
  assert.equal(evidence.composedMatches, evidence.rows.filter(row => row.composedMatch).length);
  assert.equal(evidence.baselineMixedMatches, mixed.filter(row => row.baselineMatch).length);
  assert.equal(evidence.composedMixedMatches, mixed.filter(row => row.composedMatch).length);
});

'use strict';
const { isDeepStrictEqual } = require('node:util');
const Payroll = require('./macro-clock.js');
const Events = require('./macro-events.js');
const manifest = require('./review-cases.json');
const dataset = require('./bls-payrolls.json');

function run(caseId) {
  const cases = caseId === undefined ? manifest.cases : manifest.cases.filter(item => item.id === caseId);
  if (!cases.length) throw Error(`没有找到评审案例 ${caseId}。`);
  const results = cases.map(({ id, question, cutoff, threshold, checks }) => {
    const report = Events.withEvents(Payroll.report(dataset, { cutoff, threshold }));
    const observations = checks.map(({ path, equals }) => {
      const actual = path.split('.').reduce((value, key) => value?.[key], report);
      return { path, expected: equals, actual, pass: isDeepStrictEqual(actual, equals) };
    });
    return { id, question, cutoff, observations, pass: observations.every(check => check.pass) };
  });
  return { schema: manifest.schema, cases: results, passed: results.filter(item => item.pass).length,
    total: results.length, assertions: results.reduce((sum, item) => sum + item.observations.length, 0) };
}

if (require.main === module) {
  try {
    const [arg, ...extra] = process.argv.slice(2);
    const match = arg?.match(/^--case=([A-Z0-9-]+)$/);
    if (extra.length || (arg && !match)) throw Error('用法 · review-cases.cjs [--case=MACRO-2022-JUN]');
    const report = run(match?.[1]);
    process.stdout.write(JSON.stringify(report, null, 2) + '\n');
    if (report.passed !== report.total) process.exitCode = 1;
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}

module.exports = { run };

'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { parseCsv, issues, clean } = require('./logic');
const header = 'sample_id,score,group\n';

test('解析 BOM、CRLF、逗号、双引号与引号内换行', () => {
  const source = '\uFEFF' + header.replace('\n', '\r\n') + 'S-1,90,"含逗号,和""引号""\r\n同一字段"\r\n';
  assert.deepEqual(parseCsv(source), [['S-1', '90', '含逗号,和"引号"\n同一字段']]);
});

test('拒绝伪表头、缺列、超量和不合法的引号', () => {
  assert.throws(() => parseCsv('"sample_id,score,group"\nS-1,90,A'), /表头/);
  assert.throws(() => parseCsv(header + 'S-1,90'), /三列/);
  assert.throws(() => parseCsv(header + 'S-1,90,A\n'.repeat(501)), /500/);
  assert.throws(() => parseCsv(header + 'S-1,90,"A'), /未闭合/);
  assert.throws(() => parseCsv(header + 'S-1,90,"A"B'), /逗号或换行/);
});

test('重复、无效分数、缺组别和公式式字段提示保持确定', () => {
  const rows = parseCsv(header + 'S-1,100,A\nS-1,10.5,A\nS-2,120,\n=1+1,9,=1+1');
  assert.deepEqual(issues(rows), [
    { index: 1, flags: ['样本编号重复'] },
    { index: 2, flags: ['分数须在 0 至 100', '组别无效'] },
    { index: 3, flags: ['样本编号无效', '组别无效'] }
  ]);
});

test('保留异常有记录价值，导出前仍会重新检查保留的数据', () => {
  const rows = parseCsv(header + 'S-01,91,A\nS-01,87,B\nS-02,150,B\nS-03,76,B');
  assert.throws(() => clean(rows, { 1: '排除' }), /复核所有/);
  assert.throws(() => clean(rows, { 1: '保留', 2: '排除' }), /仍有异常/);
  assert.equal(clean(rows, { 1: '排除', 2: '排除' }), 'sample_id,score,group\r\nS-01,91,A\r\nS-03,76,B\r\n');
  assert.equal(rows.length, 4);
});

test('首条重复本身无效并被排除时，后条可由人恢复保留', () => {
  const rows = parseCsv(header + 'S-01,130,A\nS-01,87,B');
  assert.equal(clean(rows, { 0: '排除', 1: '保留' }), 'sample_id,score,group\r\nS-01,87,B\r\n');
});

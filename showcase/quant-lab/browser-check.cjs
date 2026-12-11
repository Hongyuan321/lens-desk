'use strict';
const assert = require('node:assert/strict');
const { once } = require('node:events');
const { readFile } = require('node:fs/promises');
const { chromium } = require('playwright');
const { createServer } = require('./server.cjs');
const { review } = require('./gateway.cjs');
const Backfill = require('./payroll-backfill.js');
const MacroReceipt = require('./macro-receipt.js');
const payroll = require('./bls-payrolls.json');
const url = 'http://127.0.0.1:4185/';

async function download(page, id) {
  const [file] = await Promise.all([page.waitForEvent('download'), page.locator(id).click()]);
  return JSON.parse(await readFile(await file.path(), 'utf8'));
}

async function testBackfill(page) {
  await page.locator('#guide-run').press('Enter');
  await page.locator('#guide-june').waitFor();
  assert.match(await page.locator('#guide-status').innerText(), /0／12[\s\S]*3／12/);
  await page.locator('#guide-june').press('Enter');
  assert.equal(await page.evaluate(() => document.activeElement.id), 'payroll-month-2025-06');
  const releases = [
    require('./payroll-vintages-2022.json'), require('./payroll-vintages-earlier.json'),
    require('./payroll-vintages.json')
  ];
  const comparison = Backfill.compare(...releases.slice(1));
  assert.deepEqual(await download(page, '#guide-download'), comparison);
  const oldestPath = '**/payroll-vintages-2022.json';
  await page.route(oldestPath, route => route.fulfill({ status: 503 }), { times: 1 });
  await page.locator('#payroll-history-run').click();
  await page.waitForFunction(() => /读取快照失败/.test(document.querySelector('#payroll-backfill-status').textContent));
  assert.equal(await page.locator('#payroll-history-table').isHidden(), true);
  assert.equal(await page.locator('#payroll-backfill-table').isVisible(), true);
  await page.locator('#payroll-history-run').press('Enter');
  await page.locator('#payroll-history-table').waitFor();
  const history = Backfill.history(releases);
  assert.deepEqual(await download(page, '#payroll-history-download'), history);
  await page.locator('#payroll-waiting-study summary').press('Enter');
  assert.match(await page.locator('#payroll-waiting-rows tr').first().innerText(), /2024-10[\s\S]*提前 60 分钟/);
  assert.deepEqual(await download(page, '#payroll-waiting-download'), Backfill.waitingStudy(history));
}

async function testMacro(page) {
  const select = page.locator('#macro-cutoff');
  const before = '2026-12-10T13:29:59.999Z';
  const at = '2026-12-10T13:30:00.000Z';
  const cpi = page.locator('#macro-event-rows tr').first().locator('td').nth(1);
  await select.selectOption(at);
  assert.match(await cpi.innerText(), /11 月 CPI[\s\S]*\+3\.7%/);
  assert.match(await cpi.innerText(), /核心 · 环比 \+0\.2% · 同比 \+2\.9%/);
  const receipt = await download(page, '#macro-seal');
  assert.equal((await MacroReceipt.verify(receipt)).cutoff, at);
  await page.locator('#macro-share').click();
  const field = page.locator('#macro-share-url');
  await field.waitFor();
  const link = new URL(await field.inputValue());
  assert.equal(link.searchParams.get('at'), at);
  assert.match(link.searchParams.get('snapshot'), /^[0-9a-f]{64}$/);
  await page.goto(link.href);
  const message = page.locator('#macro-link-status');
  await message.getByText('已恢复回放参数，快照与链接一致。').waitFor();
  const changedPayroll = structuredClone(payroll);
  changedPayroll.releases.at(-1).initial++;
  await page.route('**/bls-payrolls.json', route => route.fulfill({ json: changedPayroll }), { times: 1 });
  await page.reload();
  await message.getByText(/仓库快照与链接发布时不同/).waitFor();
  assert.equal(await select.inputValue(), at);
  await select.selectOption(before);
  assert.match(await cpi.innerText(), /10 月 CPI/);
  assert.match(await cpi.innerText(), /核心 · 环比 \+0\.3% · 同比 缺报/);
  const upload = value => page.locator('#macro-receipt-file').setInputFiles({
    name: 'receipt.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(value))
  });
  await upload(receipt);
  const preview = page.locator('#macro-receipt-preview');
  await preview.locator('summary').click();
  assert.match(await preview.locator('#macro-receipt-event-rows tr').first().innerText(), /11 月 CPI[\s\S]*\+3\.7%/);
  assert.match(await preview.locator('#macro-receipt-event-rows tr').first().innerText(), /核心 · 环比 \+0\.2% · 同比 \+2\.9%/);
  assert.equal(await select.inputValue(), before);
  receipt.result.changed++;
  await upload(receipt);
  await page.getByText(/验算失败.*SHA-256 不一致/).waitFor();
  assert.equal(await preview.isHidden(), true);
}

async function testAudit(page) {
  const question = page.locator('#question');
  const ask = page.locator('#ask');
  const result = page.locator('#audit-result');
  await question.fill('查 CPI 并且要核对佣金。');
  await ask.click();
  await result.getByRole('heading', { name: /C01/ }).waitFor();
  assert.match(await result.innerText(), /模型原始选择 · 超出范围/);
  assert.equal(await result.getByRole('link', { name: '宏观发布回放' }).getAttribute('href'), '#macro-clock');
  await question.fill('看 11 月 CPI 和明天的航班。');
  await ask.click();
  await result.getByText(/请把剩下的问题单独提出/).waitFor();
  assert.equal(await result.getByRole('heading').count(), 0);
  assert.equal(await result.getByRole('link', { name: '宏观发布回放' }).count(), 1);
  await question.fill('查 2026 年 11 月核心 CPI 同比，并且核对佣金。');
  await ask.click();
  const replay = result.getByRole('link', { name: '查看 2026 年 11 月 CPI 公布时' });
  await replay.waitFor();
  assert.equal(await result.getByRole('heading', { name: /C01/ }).count(), 1);
  await replay.click();
  await page.waitForFunction(() => document.querySelector('#macro-cutoff').value === '2026-12-10T13:30:00.000Z');
  const cpi = page.locator('#macro-event-rows tr').first().locator('td').nth(1);
  assert.match(await cpi.innerText(), /核心 · 环比 \+0\.2% · 同比 \+2\.9%/);
}

async function main() {
  const browser = await chromium.launch({ executablePath: process.env.QUANT_CHROMIUM_PATH || undefined });
  const server = createServer({ audit: request => review(request, {
    // Fix the proposed model decision so this browser test exercises a wrong choice.
    ask: async () => ({ check: 'unsupported' })
  }) });
  try {
    await once(server.listen(4185, '127.0.0.1'), 'listening');
    const page = await browser.newPage({ viewport: { width: 375, height: 850 }, acceptDownloads: true });
    const pageErrors = [];
    page.on('pageerror', error => pageErrors.push(error.message));
    await page.goto(url);
    await testBackfill(page);
    await testMacro(page);
    await testAudit(page);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    assert.deepEqual(pageErrors, []);
    console.log('PASS · 375px keyboard navigation, payroll evidence, macro receipts and compound audit routing');
  } finally {
    await browser.close();
    if (server.listening) await new Promise(resolve => server.close(resolve));
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });

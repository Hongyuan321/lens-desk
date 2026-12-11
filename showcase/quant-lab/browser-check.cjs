'use strict';
const assert = require('node:assert/strict');
const { once } = require('node:events');
const { readFile } = require('node:fs/promises');
const { resolve, relative, isAbsolute } = require('node:path');
const { chromium } = require('playwright');
const { createServer } = require('./server.cjs');
const { review } = require('./gateway.cjs');
const Backfill = require('./payroll-backfill.js');
const MacroReceipt = require('./macro-receipt.js');
const payroll = require('./bls-payrolls.json');
const localUrl = 'http://127.0.0.1:4185/';
const staticOrigin = 'https://quant-lab-test.invalid';
const sitePrefix = '/lens-desk/showcase/';
const staticUrl = staticOrigin + sitePrefix + 'quant-lab/';

async function staticAssets(page) {
  const showcase = resolve(__dirname, '..');
  await page.route(staticOrigin + sitePrefix + '**', async route => {
    const pathname = new URL(route.request().url()).pathname;
    const asset = decodeURIComponent(pathname.slice(sitePrefix.length));
    const file = resolve(showcase, asset.endsWith('/') ? asset + 'index.html' : asset);
    const subpath = relative(showcase, file);
    if (isAbsolute(subpath) || subpath.startsWith('..')) return route.fulfill({ status: 404 });
    try { return await route.fulfill({ path: file }); }
    catch { return route.fulfill({ status: 404 }); }
  });
}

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
  await page.locator('#payroll-latency-study > summary').press('Enter');
  const latency = page.locator('#payroll-latency-summary tr').last();
  assert.match(await latency.innerText(), /120 秒\s+72／108\s+4／72\s+36/);
  assert.equal(await page.locator('#payroll-latency-cases tr').count(), 4);
  assert.deepEqual(await download(page, '#payroll-latency-download'), Backfill.releaseDelayStudy(history));
  await page.locator('#payroll-latency-threshold > summary').press('Enter');
  assert.match(await page.locator('#payroll-latency-threshold-status').innerText(), /72 个可比较时点有 2 次翻转/);
  await page.locator('#payroll-latency-value').fill('270000');
  assert.match(await page.locator('#payroll-latency-threshold-status').innerText(), /14 次翻转，涉及 11 个月/);
  assert.equal(await page.locator('#payroll-latency-threshold-rows tr').count(), 14);
  assert.deepEqual(await download(page, '#payroll-latency-sweep-export'), Backfill.releaseLagSweep(history));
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
  assert.equal(await page.locator('#macro-receipt-collection-table').isHidden(), true);
  await preview.locator('summary').click();
  assert.match(await preview.locator('#macro-receipt-event-rows tr').first().innerText(), /11 月 CPI[\s\S]*\+3\.7%/);
  assert.match(await preview.locator('#macro-receipt-event-rows tr').first().innerText(), /核心 · 环比 \+0\.2% · 同比 \+2\.9%/);
  assert.equal(await select.inputValue(), before);
  receipt.result.changed++;
  await upload(receipt);
  await page.getByText(/验算失败.*SHA-256 不一致/).waitFor();
  assert.equal(await preview.isHidden(), true);
}

async function testAudit(page, expectsModel) {
  const question = page.locator('#question');
  const ask = page.locator('#ask');
  const result = page.locator('#audit-result');
  await question.fill('查 CPI 并且要核对佣金。');
  await ask.click();
  await result.getByRole('heading', { name: /C01/ }).waitFor();
  if (expectsModel) assert.match(await result.innerText(), /模型原始选择 · 超出范围/);
  else assert.match(await page.locator('#audit-mode').innerText(), /规则路由/);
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
  await question.fill('核对手续费，并且看非农入库延迟。');
  await ask.click();
  const arrivalLink = result.getByRole('link', { name: '官方发布时间与实际采集时间' });
  await arrivalLink.waitFor();
  assert.equal(await result.getByRole('heading', { name: /C01/ }).count(), 1);
  await arrivalLink.click();
  await page.waitForFunction(() => document.querySelector('#macro-arrival').open);
  await question.fill('首报公布后 60 秒就做判断，历史非农晚入库 120 秒的实验在哪里？');
  await ask.click();
  await result.getByRole('link', { name: '非农公布后 60 秒实验' }).click();
  await page.waitForFunction(() => document.querySelector('#payroll-latency-study').open);
  assert.match(await page.locator('#payroll-latency-summary tr').last().innerText(), /72／108[\s\S]*4／72/);
}

async function testArrival(page, url) {
  const panel = page.locator('#macro-arrival');
  if (!await panel.evaluate(element => element.open)) await panel.locator('summary').first().press('Enter');
  const logs = page.locator('#macro-arrival-log');
  const checkpoints = page.locator('#macro-arrival-checkpoint');
  const status = page.locator('#macro-arrival-status');
  const cutoff = page.locator('#macro-cutoff');
  const both = require('./macro-arrival-observations.json');
  await checkpoints.selectOption(both.checkpoints[1].cutoff);
  assert.equal(await cutoff.inputValue(), both.checkpoints[1].cutoff);
  assert.match(await status.innerText(), /3／5 项可比较判断翻转，1 项信息不足/);
  assert.match(await panel.getByRole('row', { name: /2026-09 非农/ }).innerText(), /\+3,000[\s\S]*\+60,000[\s\S]*判断翻转/);
  const evidence = await download(page, '#macro-arrival-export');
  assert.deepEqual(evidence, require('./macro-arrival.js').compare(payroll, both, { cutoff: both.checkpoints[1].cutoff }));
  await page.locator('#macro-arrival-intervals summary').press('Enter');
  await page.locator('#macro-arrival-interval-status').getByText(/合计 22 秒/).waitFor();
  assert.equal((await download(page, '#macro-arrival-interval-download')).anyFlipMs, 22000);
  const receipt = await download(page, '#macro-arrival-seal');
  assert.equal((await MacroReceipt.verify(receipt)).collection.flipped, 3);
  await logs.selectOption('scenario');
  await checkpoints.selectOption('2026-12-10T13:31:59.999Z');
  assert.match(await status.innerText(), /假设情景 · 1／6/);
  await page.locator('#macro-arrival-freshness summary').press('Enter');
  const seven = page.locator('#macro-arrival-freshness-rows').getByRole('row', { name: /最多 7 天/ });
  await seven.waitFor();
  assert.deepEqual(await seven.locator('td').allTextContents(), ['4', '0', '2', '0']);
  const freshness = await download(page, '#macro-arrival-freshness-export');
  assert.equal(freshness.policies.find(item => item.maxAgeDays === 7).summary.stale, 2);
  await checkpoints.selectOption('2026-12-10T13:32:00.000Z');
  assert.match(await status.innerText(), /假设情景 · 0／6/);
  assert.equal((await download(page, '#macro-arrival-interval-download')).anyFlipMs, 120000);
  await page.locator('#macro-receipt-file').setInputFiles({
    name: 'dual-clock.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(receipt))
  });
  await page.locator('#macro-receipt-preview summary').click();
  assert.match(await page.locator('#macro-receipt-collection').innerText(), /3／5 项翻转，1 项信息不足/);
  const sealedPayroll = page.locator('#macro-receipt-collection-rows').getByRole('row', { name: /2026-09 非农/ });
  assert.match(await sealedPayroll.innerText(), /\+3,000[\s\S]*\+60,000[\s\S]*判断翻转/);
  assert.match(await sealedPayroll.getByRole('link').first().getAttribute('href'), /empsit_12042026\.htm$/);
  assert.equal(await cutoff.inputValue(), '2026-12-10T13:32:00.000Z');
  const file = page.locator('#macro-arrival-file');
  await file.setInputFiles({ name: 'bad.json', mimeType: 'application/json', buffer: Buffer.from('{}') });
  await status.getByText(/打开台账失败/).waitFor();
  assert.equal(await logs.inputValue(), 'scenario');
  await file.setInputFiles({ name: 'recorded.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(both)) });
  await status.getByText(/实际采集台账/).waitFor();
  assert.equal(await logs.inputValue(), 'imported');
  assert.equal(await page.locator('#macro-arrival-share').isDisabled(), true);
  await page.goto(url + '?at=2026-12-10T13%3A31%3A59.999Z&arrival=scenario#macro-arrival');
  await status.getByText(/假设情景 · 1／6/).waitFor();
  assert.equal(await cutoff.inputValue(), '2026-12-10T13:31:59.999Z');
  assert.equal(await panel.evaluate(element => element.open), true);
  await page.locator('#macro-arrival-share').click();
  const shareField = page.locator('#macro-share-url');
  await shareField.waitFor();
  const arrivalLink = new URL(await shareField.inputValue());
  assert.equal(arrivalLink.hash, '#macro-arrival');
  assert.equal(arrivalLink.searchParams.get('arrival'), 'scenario');
  assert.match(arrivalLink.searchParams.get('ledger'), /^[0-9a-f]{64}$/);
  await page.goto(arrivalLink.href);
  const ledgerStatus = page.locator('#macro-arrival-link-status');
  await ledgerStatus.getByText('台账与分享链接一致。').waitFor();
  const revised = { ...require('./macro-arrival-scenario.json'), label: '更新后的情景标题' };
  await page.route('**/macro-arrival-scenario.json', route => route.fulfill({ json: revised }), { times: 1 });
  await page.reload();
  await ledgerStatus.getByText(/台账已更新/).waitFor();
  assert.equal(await cutoff.inputValue(), '2026-12-10T13:31:59.999Z');
  const channels = require('./macro-arrival-channels.json');
  await page.locator('#macro-arrival-channels > summary').press('Enter');
  await page.locator('#macro-channel-checkpoint').selectOption(channels.checkpoints[1].cutoff);
  await page.getByText(/两个实际归档台账 · 1／2/).waitFor();
  const rightSource = page.locator('#macro-channel-rows tr').first().getByRole('link', { name: '采集来源' }).last();
  assert.match(await rightSource.getAttribute('href'), /cpi_11102026\.pdf$/);
  assert.equal((await download(page, '#macro-channel-export')).summary.flipped, 1);
  await page.locator('#macro-channel-policy summary').press('Enter');
  const policyRows = page.locator('#macro-channel-policy-rows');
  await policyRows.getByText('两路都取到再采用').waitFor();
  assert.match(await policyRows.locator('tr').first().innerText(), /11 月 CPI[\s\S]*0／2/);
  assert.match(await policyRows.locator('tr').last().innerText(), /10 月 CPI[\s\S]*1／2/);
  assert.equal((await download(page, '#macro-channel-policy-export')).policies[1].result.summary.flipped, 1);
  await page.locator('#macro-channel-share').click();
  await shareField.waitFor();
  const channelLink = new URL(await shareField.inputValue());
  assert.equal(channelLink.hash, '#macro-arrival-channels');
  assert.match(channelLink.searchParams.get('ledger'), /^[0-9a-f]{64}$/);
  await page.goto(channelLink.href);
  await page.getByText('台账与分享链接一致。').waitFor();
}

async function testShortDemo(page, url) {
  await page.goto(url + '#quick-review');
  await page.getByRole('link', { name: '直接复跑两批归档实测' }).press('Enter');
  await page.getByText(/实际采集台账 · 3／5 项可比较判断翻转/).waitFor();
  assert.equal(await page.locator('#macro-cutoff').inputValue(), '2026-12-11T17:33:45.000Z');
  assert.equal(await page.locator('#macro-arrival').evaluate(element => element.open), true);
  const [note] = await Promise.all([page.waitForEvent('download'), page.locator('#macro-arrival-brief').click()]);
  assert.equal(note.suggestedFilename(), 'macro-arrival-brief.md');
  assert.match(await readFile(await note.path(), 'utf8'), /可比较 5 项，翻转 3 项，信息不足 1 项/);
}

async function main(args) {
  if (args.length > 1 || (args.length && !['--static', '--pages'].includes(args[0]))) {
    throw Error('用法 · browser-check.cjs [--static | --pages]');
  }
  const staticMode = args[0] === '--static';
  const pages = args[0] === '--pages';
  const url = staticMode ? staticUrl : pages ? 'https://hongyuan321.github.io' + sitePrefix + 'quant-lab/' : localUrl;
  const browser = await chromium.launch({ executablePath: process.env.QUANT_CHROMIUM_PATH || undefined });
  const server = !staticMode && !pages ? createServer({ audit: request => review(request, {
    // Fix the proposed model decision so this browser test exercises a wrong choice.
    ask: async () => ({ check: 'unsupported' })
  }) }) : null;
  try {
    if (server) await once(server.listen(4185, '127.0.0.1'), 'listening');
    const page = await browser.newPage({ viewport: { width: 375, height: 850 }, acceptDownloads: true });
    if (staticMode) await staticAssets(page);
    if (pages) page.setDefaultNavigationTimeout(16000);
    const pageErrors = [];
    page.on('pageerror', error => pageErrors.push(error.message));
    await page.goto(url);
    await testBackfill(page);
    await testMacro(page);
    await testAudit(page, Boolean(server));
    await testArrival(page, url);
    await testShortDemo(page, url);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    assert.deepEqual(pageErrors, []);
    const target = staticMode ? 'static Pages layout' : pages ? 'deployed GitHub Pages' : 'local study server';
    console.log('PASS · ' + target + ' · 375px keyboard navigation, release evidence, receipts, audit and collection replay');
  } finally {
    await browser.close();
    if (server?.listening) await new Promise(resolve => server.close(resolve));
  }
}

main(process.argv.slice(2)).catch(error => { console.error(error); process.exitCode = 1; });

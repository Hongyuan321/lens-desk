'use strict';
const http = require('node:http');
const fs = require('node:fs/promises');
const path = require('node:path');
const { review } = require('./gateway.cjs');
const port = 4185;
const host = '127.0.0.1:' + port;
const origin = 'http://' + host;
const assets = {
  '/': ['index.html', 'text/html'], '/index.html': ['index.html', 'text/html'],
  '/style.css': ['style.css', 'text/css'], '/app.js': ['app.js', 'text/javascript'],
  '/study.js': ['study.js', 'text/javascript'], '/receipt.js': ['receipt.js', 'text/javascript'],
  '/audit.js': ['audit.js', 'text/javascript'], '/quant-clock/engine.js': ['../quant-clock/engine.js', 'text/javascript'],
  '/data-clock.js': ['data-clock.js', 'text/javascript'], '/data-clock-ui.js': ['data-clock-ui.js', 'text/javascript'],
  '/research-notes.js': ['research-notes.js', 'text/javascript'],
  '/macro-clock.js': ['macro-clock.js', 'text/javascript'], '/macro-ui.js': ['macro-ui.js', 'text/javascript'],
  '/macro-events.js': ['macro-events.js', 'text/javascript'],
  '/macro-arrival.js': ['macro-arrival.js', 'text/javascript'],
  '/macro-collection-ui.js': ['macro-collection-ui.js', 'text/javascript'],
  '/macro-arrival-observations.json': ['macro-arrival-observations.json', 'application/json'],
  '/macro-arrival-scenario.json': ['macro-arrival-scenario.json', 'application/json'],
  '/macro-arrival-channels.json': ['macro-arrival-channels.json', 'application/json'],
  '/macro-receipt.js': ['macro-receipt.js', 'text/javascript'],
  '/bls-payrolls.json': ['bls-payrolls.json', 'application/json'],
  '/payroll-backfill.js': ['payroll-backfill.js', 'text/javascript'],
  '/payroll-backfill-ui.js': ['payroll-backfill-ui.js', 'text/javascript'],
  '/payroll-vintages.json': ['payroll-vintages.json', 'application/json'],
  '/payroll-vintages-earlier.json': ['payroll-vintages-earlier.json', 'application/json'],
  '/payroll-vintages-2022.json': ['payroll-vintages-2022.json', 'application/json'],
  '/payroll-window-comparison.json': ['payroll-window-comparison.json', 'application/json'],
  '/payroll-backfill-evidence.json': ['payroll-backfill-evidence.json', 'application/json']
};

function json(res, status, value) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(value));
}

function createServer({ audit = review } = {}) {
  return http.createServer(async (req, res) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    if (req.headers.host !== host) return json(res, 403, { error: '使用 127.0.0.1:4185 打开研究台。' });
    const route = req.url.split('?')[0];
    if (req.method === 'GET' && Object.hasOwn(assets, route)) {
      const [relative, type] = assets[route];
      try {
        const data = await fs.readFile(path.join(__dirname, relative));
        res.writeHead(200, { 'Content-Type': type + '; charset=utf-8' });
        return res.end(data);
      } catch {
        return json(res, 500, { error: '读取研究台文件失败。' });
      }
    }
    if (req.method !== 'POST' || route !== '/api/audit') return json(res, 404, { error: '路径不存在。' });
    if (req.headers.origin !== origin || req.headers['content-type']?.split(';')[0] !== 'application/json') {
      return json(res, 403, { error: '请从本机页面提交复核。' });
    }
    const chunks = [];
    let length = 0;
    try {
      for await (const chunk of req.iterator({ destroyOnReturn: false })) {
        length += chunk.length;
        if (length > 4096) {
          req.resume();
          return json(res, 413, { error: '请求超过 4 KB。' });
        }
        chunks.push(chunk);
      }
      const data = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      if (!data?.config) return json(res, 400, { error: '需要明确的实验参数。' });
      return json(res, 200, await audit(data));
    } catch (error) {
      return json(res, 400, { error: error instanceof SyntaxError ? 'JSON 格式无效。' : error.message });
    }
  });
}

if (require.main === module) createServer().listen(port, '127.0.0.1', () => console.log('砺算 ' + origin));
module.exports = { createServer };

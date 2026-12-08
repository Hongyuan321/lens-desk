'use strict';
const http = require('node:http');
const fs = require('node:fs/promises');
const path = require('node:path');
const { review } = require('./gateway.cjs');

const port = 4182;
const host = '127.0.0.1:' + port;
const origin = 'http://' + host;
const files = {
  '/': ['index.html', 'text/html'], '/index.html': ['index.html', 'text/html'],
  '/style.css': ['style.css', 'text/css'], '/engine.js': ['engine.js', 'text/javascript'],
  '/audit.js': ['audit.js', 'text/javascript'], '/app.js': ['app.js', 'text/javascript']
};

function json(res, status, body) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(body));
}

const server = http.createServer(async (req, res) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  if (req.headers.host !== host) return json(res, 403, { error: '请使用本机回环地址。' });
  const route = req.url.split('?')[0];
  if (req.method === 'GET' && Object.hasOwn(files, route)) {
    const [file, mime] = files[route];
    try {
      const body = await fs.readFile(path.join(__dirname, file));
      res.writeHead(200, { 'Content-Type': mime + '; charset=utf-8' });
      return res.end(body);
    } catch {
      return json(res, 500, { error: '页面文件读取失败。' });
    }
  }
  if (req.method !== 'POST' || route !== '/api/audit') return json(res, 404, { error: '路径不存在。' });
  if (req.headers.origin !== origin || req.headers['content-type']?.split(';')[0] !== 'application/json') {
    return json(res, 403, { error: '请在本机页面发起复核。' });
  }
  const chunks = [];
  let bytes = 0;
  let oversized = false;
  try {
    for await (const chunk of req) {
      bytes += chunk.length;
      if (bytes > 4096) {
        if (!oversized) json(res, 413, { error: '复核请求超过大小限制。' });
        oversized = true;
        continue;
      }
      chunks.push(chunk);
    }
    if (oversized) return;
    const input = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (!input?.config) return json(res, 400, { error: '需要明确的试验配置。' });
    return json(res, 200, await review(input));
  } catch (error) {
    if (!res.headersSent) json(res, 400, { error: error instanceof SyntaxError ? 'JSON 格式无效。' : error.message });
  }
});

server.listen(port, '127.0.0.1', () => console.log('时序验算 ' + origin));

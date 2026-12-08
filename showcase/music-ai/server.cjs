'use strict';
const http = require('node:http');
const fs = require('node:fs/promises');
const path = require('node:path');
const { makePlan } = require('./agent.cjs');

const files = {
  '/': ['index.html', 'text/html'], '/index.html': ['index.html', 'text/html'],
  '/style.css': ['style.css', 'text/css'], '/plan.js': ['plan.js', 'text/javascript'],
  '/audio.js': ['audio.js', 'text/javascript'], '/app.js': ['app.js', 'text/javascript']
};
const origin = 'http://127.0.0.1:4177';
function reply(res, code, message) {
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(message));
}

const server = http.createServer(async (req, res) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  if (req.headers.host !== '127.0.0.1:4177') return reply(res, 403, { error: '请通过 127.0.0.1:4177 打开' });
  const route = req.url.split('?')[0];
  if (req.method === 'GET' && Object.hasOwn(files, route)) {
    const [file, type] = files[route];
    try {
      const body = await fs.readFile(path.join(__dirname, file));
      res.writeHead(200, { 'Content-Type': type + '; charset=utf-8' });
      return res.end(body);
    } catch {
      return reply(res, 500, { error: '页面文件读取失败' });
    }
  }
  if (req.method !== 'POST' || route !== '/api/plan') return reply(res, 404, { error: '页面不存在' });
  if (req.headers.origin !== origin || req.headers['content-type']?.split(';')[0] !== 'application/json') {
    return reply(res, 403, { error: '请在本地播放器里提交意图' });
  }
  const chunks = [];
  let size = 0;
  try {
    for await (const chunk of req) {
      size += chunk.length;
      if (size > 4096) {
        req.resume();
        reply(res, 413, { error: '请求太长' });
        return;
      }
      chunks.push(chunk);
    }
    const input = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    reply(res, 200, await makePlan(input));
  } catch (error) {
    reply(res, 400, { error: error instanceof SyntaxError ? '请求格式无效' : error.message });
  }
});
server.listen(4177, '127.0.0.1', () => console.log('听序 ' + origin));

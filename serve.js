'use strict';
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { draftReview } = require('./model-gateway');

const files = {
  '/': 'index.html', '/index.html': 'index.html', '/app.js': 'app.js',
  '/workflow.js': 'workflow.js', '/review-agent.js': 'review-agent.js', '/style.css': 'style.css',
  '/handoff.js': 'handoff.js',
  '/docs/fieldwork.html': 'docs/fieldwork.html'
};
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' };

function json(res, status, data) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' })
    .end(JSON.stringify(data));
}

function createServer({ analyze = draftReview } = {}) {
  return http.createServer(async (req, res) => {
    const route = req.url.split('?')[0];
    if (route === '/api/review' && req.method === 'POST') {
      const origin = req.headers.origin;
      if (req.headers.host !== `127.0.0.1:${req.socket.localPort}` ||
        (origin && origin !== `http://${req.headers.host}`) || req.headers['sec-fetch-site'] === 'cross-site') {
        return json(res, 403, { error: '请在映务台本地页面发起复核请求' });
      }
      if (req.headers['content-type']?.split(';')[0] !== 'application/json') {
        return json(res, 415, { error: '复核接口接受 JSON' });
      }
      try {
        let length = 0;
        const chunks = [];
        for await (const chunk of req.iterator({ destroyOnReturn: false })) {
          length += chunk.length;
          if (length > 4096) {
            req.resume();
            return json(res, 413, { error: '复核请求过大' });
          }
          chunks.push(chunk);
        }
        return json(res, 200, await analyze(JSON.parse(Buffer.concat(chunks).toString('utf8'))));
      } catch {
        return json(res, 400, { error: '缺件数据无效，请刷新后重试' });
      }
    }
    if (req.method !== 'GET' || !Object.hasOwn(files, route)) return res.writeHead(404).end();
    const file = files[route];
    fs.readFile(path.join(__dirname, file), (error, bytes) => {
      if (error) return res.writeHead(500).end();
      res.writeHead(200, { 'Content-Type': types[path.extname(file)] + '; charset=utf-8' }).end(bytes);
    });
  });
}

if (require.main === module) {
  const server = createServer();
  server.on('error', error => { console.error('启动失败：' + error.message); process.exitCode = 1; });
  server.listen(4173, '127.0.0.1', () => console.log('映务台已启动：http://127.0.0.1:4173  （按 Ctrl+C 结束）'));
}
module.exports = { createServer };

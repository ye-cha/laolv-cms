'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');

const PORT = parseInt(process.env.PORT, 10) || 3400;
const STAT_URL = (process.env.STAT_URL || 'http://127.0.0.1:3300').replace(/\/$/, '');
const SITE_ID = process.env.SITE_ID || '';
const ROOT = path.join(__dirname, 'demo-site');

const ROUTES = {
  '/': 'index.html',
  '/download': 'download.html',
  '/pricing': 'pricing.html',
  '/gustwriter': 'gustwriter.html',
  '/feedback': 'feedback.html',
  '/docs': 'docs.html',
  '/blog': 'blog-chrome-vs-gust.html',
  '/blog/chrome-vs-gust': 'blog-chrome-vs-gust.html',
};

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};

const server = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://x');
  let p = u.pathname.replace(/\/$/, '') || '/';

  const file = ROUTES[p];
  if (file) {
    const fp = path.join(ROOT, file);
    if (!fs.existsSync(fp)) { res.writeHead(404); return res.end('missing page: ' + file); }
    let html = fs.readFileSync(fp, 'utf8');
    html = html.split('__STAT_URL__').join(STAT_URL).split('__SITE_ID__').join(SITE_ID);
    res.writeHead(200, { 'Content-Type': MIME['.html'], 'Cache-Control': 'no-store' });
    return res.end(html);
  }

  const safe = path.normalize(p).replace(/^(\.\.[/\\])+/, '');
  const fp = path.join(ROOT, safe);
  if (fs.existsSync(fp) && fs.statSync(fp).isFile()) {
    res.writeHead(200, {
      'Content-Type': MIME[path.extname(fp)] || 'application/octet-stream',
      'Cache-Control': 'no-cache',
    });
    return res.end(fs.readFileSync(fp));
  }

  const nf = path.join(ROOT, '404.html');
  res.writeHead(404, { 'Content-Type': MIME['.html'] });
  res.end(fs.readFileSync(nf, 'utf8').split('__STAT_URL__').join(STAT_URL).split('__SITE_ID__').join(SITE_ID));
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`演示站已启动 http://127.0.0.1:${PORT}  （统计源 ${STAT_URL}，站点 ${SITE_ID || '未指定'}）`);
  console.log('页面：' + Object.keys(ROUTES).join(' '));
});

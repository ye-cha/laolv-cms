'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ROOT = path.resolve(__dirname, '..');
const SRC = path.join(ROOT, 'blogsrv', 'public');

const FILES = [
  ['favicon.ico', '/favicon.ico', 'image/x-icon'],
  ['favicon.svg', '/favicon.svg', 'image/svg+xml'],
  ['favicon-16.png', '/favicon-16.png', 'image/png'],
  ['favicon-32.png', '/favicon-32.png', 'image/png'],
  ['favicon-48.png', '/favicon-48.png', 'image/png'],
  ['apple-touch-icon.png', '/apple-touch-icon.png', 'image/png'],
  ['icon-192.png', '/icon-192.png', 'image/png'],
  ['icon-512.png', '/icon-512.png', 'image/png'],
  ['mark-white.svg', '/mark-white.svg', 'image/svg+xml'],   
  ['mark-blue.svg', '/mark-blue.svg', 'image/svg+xml'],     
  ['icon-blue.svg', '/icon-blue.svg', 'image/svg+xml'],
  ['icon-black.svg', '/icon-black.svg', 'image/svg+xml'],
  
  ['mark-chake.svg', '/mark-chake.svg', 'image/svg+xml'],
  ['icon-chake.svg', '/icon-chake.svg', 'image/svg+xml'],
  ['icon-chake-180.png', '/icon-chake-180.png', 'image/png'],
  ['icon-chake-192.png', '/icon-chake-192.png', 'image/png'],
  ['icon-chake-512.png', '/icon-chake-512.png', 'image/png'],
];

const targets = ['blogsrv/lib/icons.js', 'bbssrv/lib/icons.js', 'stat2/lib/icons.js', 'codesrv/lib/icons.js', 'dirsrv/lib/icons.js'];

const payload = {};
const stamps = [];
for (const [file, url, type] of FILES) {
  const p = path.join(SRC, file);
  if (!fs.existsSync(p)) {
    console.error(`缺源文件：${p}`);
    process.exit(1);
  }
  const buf = fs.readFileSync(p);
  payload[url] = [type, buf.toString('base64')];
  stamps.push(file + ':' + crypto.createHash('sha256').update(buf).digest('hex').slice(0, 8));
}
const hash = crypto.createHash('sha256').update(stamps.join('|')).digest('hex').slice(0, 12);

const HEAD = `/* AUTO-GENERATED from blogsrv/public (${hash}) — 不要直接改这个文件。
 * 改图标：先跑 blogsrv/tools/make-favicon.js 生成整套，再跑 node shared/gen-icons.js */\n`;

const body = `
'use strict';
const FILES = ${JSON.stringify(payload, null, 2)};

const cache = new Map();

function get(p) {
  const hit = FILES[p];
  if (!hit) return null;
  let buf = cache.get(p);
  if (!buf) { buf = Buffer.from(hit[1], 'base64'); cache.set(p, buf); }
  return { type: hit[0], body: buf };
}

const V = '${hash}';
const HEAD_LINKS = [
  '<link rel="icon" href="/favicon.ico?v=' + V + '" sizes="48x48">',
  '<link rel="icon" href="/favicon.svg?v=' + V + '" type="image/svg+xml">',
  '<link rel="apple-touch-icon" href="/apple-touch-icon.png?v=' + V + '">',
  '<meta name="theme-color" content="#1690ff">',
].join('\\n');

function serve(res, pathname) {
  const f = get(pathname);
  if (!f) return false;
  const etag = '"' + f.body.length.toString(16) + '-' + pathname.replace(/[^a-z0-9]/g, '') + '"';
  const h = {
    'Content-Type': f.type,
    'Content-Length': f.body.length,
    'ETag': etag,
    'Cache-Control': 'public, max-age=604800',
  };
  if (res.req && res.req.headers['if-none-match'] === etag) {
    res.writeHead(304, { 'ETag': etag, 'Cache-Control': h['Cache-Control'] });
    return res.end(), true;
  }
  res.writeHead(200, h);
  res.end(f.body);
  return true;
}

module.exports = { FILES, get, serve, HEAD_LINKS };
`;

const check = process.argv.includes('--check');
let bad = 0, wrote = 0, skipped = 0;

for (const rel of targets) {
  const dir = path.dirname(path.join(ROOT, rel));
  if (!fs.existsSync(dir)) {
    if (!check) console.log(`  跳过 ${rel}（目录还不存在）`);
    skipped++;
    continue;
  }
  const file = path.join(ROOT, rel);
  const out = HEAD + body;
  if (check) {
    const cur = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
    if (cur !== out) { console.log(`  ✗ ${rel} 与源不一致`); bad++; }
    continue;
  }
  const old = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
  if (old !== out) { fs.writeFileSync(file, out); wrote++; }
}

if (check) {
  if (bad) { console.log(`图标不一致：${bad} 个（跑 node shared/gen-icons.js）`); process.exit(1); }
  console.log('图标一致');
} else {
  console.log(`图标已同步：写入 ${wrote} 个，跳过 ${skipped} 个（hash ${hash}）`);
}

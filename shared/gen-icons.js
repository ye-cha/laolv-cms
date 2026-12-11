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
  ['mark-white.svg', '/mark-white.svg', 'image/svg+xml'],   // 蓝底顶栏用
  ['mark-blue.svg', '/mark-blue.svg', 'image/svg+xml'],     // 白底用
  ['icon-blue.svg', '/icon-blue.svg', 'image/svg+xml'],
  ['icon-black.svg', '/icon-black.svg', 'image/svg+xml'],
  /* 茶客品牌（2026-12-04）：LOGO = 六条线的茶盏，色系 tea。
     ★ 加在这里而不是让 bbs 直接读 public/ —— bbssrv 的静态资源是
       **编译进 icons.js 的 base64 表**（一个文件都不落盘），
       新名字不加进这张表，BBS_MARK 指过去就是 404，而页面上只表现为
       "顶栏没有图标"，不会报错。 */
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
/** 图标与品牌标记（生成物，见文件头）。\n *  key = 对外路径，value = [Content-Type, base64]\n */
const FILES = ${JSON.stringify(payload, null, 2)};

const cache = new Map();

/** 取二进制（首次访问解码，之后常驻） */
function get(p) {
  const hit = FILES[p];
  if (!hit) return null;
  let buf = cache.get(p);
  if (!buf) { buf = Buffer.from(hit[1], 'base64'); cache.set(p, buf); }
  return { type: hit[0], body: buf };
}

/** 所有图标 <link> —— 四站 head 里必须是同一份，手机加到桌面的图标才会一样 */
/* ★ 带 ?v= 是必须的：图标是固定路径，浏览器和 CDN 都会长期缓存。
   2026-11-24 换图标时，统计站的 /favicon.ico 被边缘节点按旧的 max-age=604800
   一直发旧的（返回的还是 svg），用户看到的仍是错图标。带版本号等于换了个新地址，
   两层缓存都绕开。 */
const V = '${hash}';
const HEAD_LINKS = [
  '<link rel="icon" href="/favicon.ico?v=' + V + '" sizes="48x48">',
  '<link rel="icon" href="/favicon.svg?v=' + V + '" type="image/svg+xml">',
  '<link rel="apple-touch-icon" href="/apple-touch-icon.png?v=' + V + '">',
  '<meta name="theme-color" content="#1690ff">',
].join('\\n');

/**
 * 接管图标请求：命中返回 true（已写出响应），未命中返回 false 让调用方继续路由。
 * 各站调用点放在静态资源分支最前面一行即可。
 */
function serve(res, pathname) {
  const f = get(pathname);
  if (!f) return false;
  const etag = '"' + f.body.length.toString(16) + '-' + pathname.replace(/[^a-z0-9]/g, '') + '"';
  const h = {
    'Content-Type': f.type,
    'Content-Length': f.body.length,
    // 换图时文件名不变，用 ETag + 一周缓存兜住；带 ?v= 时视为永久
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

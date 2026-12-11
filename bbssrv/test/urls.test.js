'use strict';


const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const FILES = ['server.js', 'views/layout.js', 'views/list.js', 'views/topic.js', 'views/me.js', 'views/pm.js'];


const SHORT_OK = new Set(['en']);

const TECH_OK = new Set(['uploads', 'api', 'rss']);

const ABBR = new Set([
  'fav', 'mod', 'me', 'my', 'usr', 'cat', 'msg', 'notif', 'new', 'tmp', 'img', 'pg',
]);

let pass = 0, fail = 0;
const ok = (cond, name, extra) => {
  if (cond) { pass++; console.log('  ✅', name); }
  else { fail++; console.log('  ❌', name, extra === undefined ? '' : '→ ' + JSON.stringify(extra)); }
};


function checkPath(raw) {
  const p = String(raw || '').split('?')[0].split('#')[0];
  if (!p.startsWith('/') || p.startsWith('//')) return null;
  const segs = p.split('/').filter(Boolean);
  if (!segs.length) return null;                       
  const first = segs[0];
  if (/\.[a-z0-9]+$/i.test(first)) return null;        
  if (TECH_OK.has(first)) return null;
  if (SHORT_OK.has(first)) {
    
    return segs[1] ? checkPath('/' + segs.slice(1).join('/')) : null;
  }
  if (ABBR.has(first)) return `「/${first}/」是简写`;
  if (first.length < 3) return `「/${first}/」太短，只可能是简写`;
  return null;
}


function pathsIn(src) {
  const out = [];
  src.replace(/\/\*[\s\S]*?\*\//g, '').split('\n').forEach(line => {
    if (/^\s*\/\//.test(line)) return;
    let m;
    const reAttr = /(?:href|action)="(\/[^"${]*)/g;
    while ((m = reAttr.exec(line))) out.push({ p: m[1], line: line.trim(), attr: true });
    const reStr = /(['"`])(\/[a-z0-9][a-z0-9/_-]*)\1/g;
    while ((m = reStr.exec(line))) out.push({ p: m[2], line: line.trim(), attr: false });
  });
  return out;
}

console.log('\n【伪静态命名：只用完整单词】');

const bad = [];
const seen = new Set();
let scanned = 0;
for (const rel of FILES) {
  const src = fs.readFileSync(path.join(ROOT, rel), 'utf8');
  for (const { p, line, attr } of pathsIn(src)) {
    const key = rel + ' ' + p;
    if (seen.has(key)) continue;
    seen.add(key);
    scanned++;
    const why = checkPath(p);
    if (!why) continue;
    
    if (!attr && /\brest\b/.test(line)) continue;
    bad.push(`${rel}  ${p}  —— ${why}\n       ${line.slice(0, 90)}`);
  }
}

ok(bad.length === 0, `${scanned} 个站内地址字面量全部合规`, bad.slice(0, 10));
if (bad.length) console.log(bad.map(s => '     · ' + s).join('\n'));

console.log('\n【反向自检：坏地址必须被抓出来】');
ok(checkPath('/t/1') !== null, '/t/1 被判为简写', checkPath('/t/1'));
ok(checkPath('/c/program') !== null, '/c/program 被判为简写', checkPath('/c/program'));
ok(checkPath('/u/laolv') !== null, '/u/laolv 被判为简写', checkPath('/u/laolv'));
ok(checkPath('/me/favorites') !== null, '/me/favorites 被判为简写', checkPath('/me/favorites'));
ok(checkPath('/t/1/fav') !== null, '/t/1/fav 被判为简写', checkPath('/t/1/fav'));
ok(checkPath('/en/t/1') !== null, '/en/t/1 剥掉语言前缀后仍要被判', checkPath('/en/t/1'));
ok(checkPath('/topic/1') === null, '/topic/1 合规', checkPath('/topic/1'));
ok(checkPath('/category/program/page/2') === null, '/category/program/page/2 合规', checkPath('/category/program/page/2'));
ok(checkPath('/sitemap.xml') === null, '带扩展名的文件不算页面地址', checkPath('/sitemap.xml'));


const fake = "const href = `<a href=\"/t/1\">x</a>`; // rest === '/new'";
const hit = pathsIn(fake).filter(x => checkPath(x.p) && !(x.attr === false && /\brest\b/.test(x.line)));
ok(hit.length > 0, '生成链接不会被 rest 豁免放过', hit.map(x => x.p));

console.log(`\n通过 ${pass}，失败 ${fail}`);
if (fail) process.exit(1);

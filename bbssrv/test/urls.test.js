'use strict';
/**
 * 伪静态命名检查 —— 所有页面地址必须是**完整英文单词**（老吕 2026-11-23 定）
 *
 * 为什么要有这条机器检查：
 *   第一版是 `/c/program` `/t/1234` `/u/laolv` `/me/favorites` `/t/1/fav`。
 *   中文用户拼得出来（版块=category 首字母），但英文版用户看到 `/t/8` 只会问"t 是什么"。
 *   URL 是公开契约：发出去就被分享、被收录、被手敲，改一次的代价随时间线性上涨。
 *
 * 判定（对源码字符串字面量做静态扫描，不启动服务 —— 快，且覆盖模板里的每一个 href）：
 *   1. 路径第一段（跳过 /en 语言前缀）长度 < 3 → 只可能是简写，除非在白名单（en/uploads/api）
 *   2. 第一段命中缩写表（fav/mod/me/new/cat/…）→ 直接失败
 *   3. 带扩展名的段（bbs.css、sitemap.xml）跳过：那是文件，不是页面地址
 *
 * 两类字符串分开判（这是关键，不是偷懒）：
 *   · **生成链接**（href= / action=）→ 零豁免。页面上出现什么，用户就抄什么。
 *   · **接收旧地址**（`rest === '/new'` 这类路由判断）→ 允许出现旧名，
 *     因为它们只用来 301 或兼容旧表单，从不输出到页面。豁免必须整行带 `rest`，
 *     所以 `href="/new"` 混进来照样会被抓。
 *
 * 反向自检：把 `/t/1`、`/me/favorites` 喂进检查函数必须能被抓出来 ——
 *   否则哪天正则写坏了，这个测试会"全部通过"，等于没有。
 */

const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const FILES = ['server.js', 'views/layout.js', 'views/list.js', 'views/topic.js', 'views/me.js', 'views/pm.js'];

/** 允许的短段：/en 是 ISO 语言码（中文是默认语言，不出现在 URL 里） */
const SHORT_OK = new Set(['en']);
/** 技术段：不是"给人看的页面"，不适用这条规矩 */
const TECH_OK = new Set(['uploads', 'api', 'rss']);
/** 缩写黑名单：这些都是踩过的 */
const ABBR = new Set([
  'fav', 'mod', 'me', 'my', 'usr', 'cat', 'msg', 'notif', 'new', 'tmp', 'img', 'pg',
]);

let pass = 0, fail = 0;
const ok = (cond, name, extra) => {
  if (cond) { pass++; console.log('  ✅', name); }
  else { fail++; console.log('  ❌', name, extra === undefined ? '' : '→ ' + JSON.stringify(extra)); }
};

/** 判一个站内路径合不合规。返回 null = 合规，返回字符串 = 不合规原因。 */
function checkPath(raw) {
  const p = String(raw || '').split('?')[0].split('#')[0];
  if (!p.startsWith('/') || p.startsWith('//')) return null;
  const segs = p.split('/').filter(Boolean);
  if (!segs.length) return null;                       // 根路径
  const first = segs[0];
  if (/\.[a-z0-9]+$/i.test(first)) return null;        // bbs.css / sitemap.xml / favicon.svg
  if (TECH_OK.has(first)) return null;
  if (SHORT_OK.has(first)) {
    // /en 后面还要再看：/en/t/1 也不行
    return segs[1] ? checkPath('/' + segs.slice(1).join('/')) : null;
  }
  if (ABBR.has(first)) return `「/${first}/」是简写`;
  if (first.length < 3) return `「/${first}/」太短，只可能是简写`;
  return null;
}

/** 从源码抠出路径字面量：返回 [{p, line, attr}]，attr=true 表示是 href/action
 *  ★ 先剔注释：文档注释里会写「曾经是 /t/1」这种反例（反引号包着就是字符串），
 *    不剔的话检查器会把"举例"当成"代码"。块注释整体删，行注释整行丢；
 *    行尾 `//` 注释保留（字符串里可能有 `https://`，按行尾切会切坏）。 */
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
    // 路由判断里的旧名（只用来 301 / 兼容旧表单）放行；生成链接一律不放行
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

// 豁免不能外溢：href="/new" 这种"生成链接"即使同行有 rest 也必须被抓
const fake = "const href = `<a href=\"/t/1\">x</a>`; // rest === '/new'";
const hit = pathsIn(fake).filter(x => checkPath(x.p) && !(x.attr === false && /\brest\b/.test(x.line)));
ok(hit.length > 0, '生成链接不会被 rest 豁免放过', hit.map(x => x.p));

console.log(`\n通过 ${pass}，失败 ${fail}`);
if (fail) process.exit(1);

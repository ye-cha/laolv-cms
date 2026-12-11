#!/usr/bin/env node
/* ── G2 / P0-2 内核解耦 + 四壳模块闸门 ─────────────────────────────────────
   验收口径（文档 §7.1 P0-2）：
     「`laolvcore` 解耦 + 四款壳（§3.1 路线 B）——
       **laolvcom 不装 blog 模块时，`/admin` 不出现"文章/评论"菜单**」
   以及 §9 G2：「四款各打印 laolvcore 版本，四个版本号相同」。

   ★ 为什么这个闸门不需要起服务：
     菜单与路由归属都是**纯函数**（shared/modules.js 的 menuFor、
     installed.js 的 ownerOf），输入是"装了哪些模块"。起 HTTP 去数菜单还得先登录、
     还得有会话，而判据本身跟网络无关。**判据要点在真源上，不要在皮上。**
     （唯一必须起 HTTP 的是 P0-1 的 60 秒 200，那个另有脚本。）

   ★ 但必须同时验两件事，缺一条就是"菜单里没有、地址栏能进"：
     ① 菜单（menuFor）—— 没装的模块不出现
     ② 路由（ownerOf + has）—— 手打地址也 404，这才是真关门
   ──────────────────────────────────────────────────────────────────────── */
'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..');   // /opt/laolv-open/src 之类
const SHELLS = path.join(ROOT, 'opensource', 'shells');
const KERNEL = path.join(ROOT, 'blogsrv');          // 四个壳共用的同一份内核

const rows = [];
const check = (id, ok, msg) => rows.push({ id, ok: !!ok, msg });

let M, I;
try {
  M = require(path.join(KERNEL, 'lib', 'modules.js'));
  /* ownerOf 在 installed.js 里，而它 require 了 lib/db（会开库）。
     这里给一个临时库路径，避免在源码目录里留下 content.db。 */
  if (!process.env.CONTENT_DB) process.env.CONTENT_DB = path.join(require('os').tmpdir(), 'p02-probe.db');
  I = require(path.join(KERNEL, 'lib', 'installed.js'));
} catch (e) {
  console.error('加载内核失败（内核目录不对？）：', e && e.message);
  process.exit(2);
}

/* 把 menuFor 的结果摊平成 href 列表（含 sub 子项）—— 子项漏了等于菜单漏了 */
function flat(menu) {
  const out = [];
  const walk = list => (list || []).forEach(it => {
    if (it.href) out.push({ href: it.href, label: it.label, key: it.key });
    if (it.sub) walk(it.sub);
  });
  walk(menu);
  return out;
}

/* ★ 期望值必须按**真实 href** 写，不能凭记忆写"应该有"的名字。
   第一版我把企业站的「专页」写成 /admin/corp/pages、把统计写成 /admin/stat，
   结果两处 FAIL —— 错的不是代码，是判据（这已经是第 N 次）。 */
const WANT = {
  /* 壳 → { 必须有、必须没有 } */
  blog: { has: ['/admin/posts', '/admin/comments', '/admin/appearance', '/admin/media'], no: ['/admin/bbs', '/admin/corp', '/admin/platform'] },
  corp: { has: ['/admin/corp/products', '/admin/corp/docs', '/admin/corp/messages', '/admin/media'], no: ['/admin/posts', '/admin/comments', '/admin/blog', '/admin/appearance'] },
  forum: { has: ['/admin/bbs', '/admin/media'], no: ['/admin/posts', '/admin/comments', '/admin/corp'] },
  stat: { has: ['/admin/platform', '/admin/media'], no: ['/admin/posts', '/admin/comments', '/admin/bbs'] },
};

const shells = fs.existsSync(SHELLS)
  ? fs.readdirSync(SHELLS).filter(d => fs.existsSync(path.join(SHELLS, d, 'site.config.js')))
  : [];

check('T0', shells.length === 4, `四份壳配置都在（找到 ${shells.length} 份：${shells.join('、') || '无'}）`);

const got = {};
for (const k of shells) {
  const cfg = require(path.join(SHELLS, k, 'site.config.js'));
  const r = M.resolveModules({ configured: cfg.modules });
  const links = flat(M.menuFor({ installed: r.installed, role: 'admin' }));
  got[k] = { cfg, r, links, hrefs: links.map(x => x.href) };
}

/* ── G2：版本一致 ─────────────────────────────────────────────────────── */
const dirs = ['blogsrv', 'bbssrv', 'stat2', 'codesrv', 'dirsrv']
  .filter(d => fs.existsSync(path.join(ROOT, d, 'lib', 'modules.js')));
const vers = dirs.map(d => {
  try { return { d, v: require(path.join(ROOT, d, 'lib', 'modules.js')).VERSION || '(无)' }; }
  catch (e) { return { d, v: '(读不出)' }; }
});
const same = vers.length > 0 && vers.every(x => x.v === vers[0].v) && vers[0].v !== '(无)';
check('T1', same, `内核版本四款一致：${vers.map(x => x.d + '=' + x.v).join(' / ')}`);

/* 生成物与真源同源：头部 hash 必须一样，说明没人直接改过产物 */
const hashOf = f => {
  try { const m = fs.readFileSync(f, 'utf8').match(/AUTO-GENERATED from shared\/modules\.js \(([0-9a-f]{12})\)/); return m ? m[1] : ''; }
  catch (e) { return ''; }
};
const hashes = dirs.map(d => ({ d, h: hashOf(path.join(ROOT, d, 'lib', 'modules.js')) }));
const hSame = hashes.length > 0 && hashes.every(x => x.h && x.h === hashes[0].h);
check('T2', hSame, `产物与真源同源（hash：${hashes.map(x => x.d + ':' + (x.h || '无')).join(' / ')}）`);

/* ── P0-2：每个壳的模块集合与菜单 ─────────────────────────────────────── */
for (const k of ['blog', 'corp', 'forum', 'stat']) {
  const g = got[k];
  if (!g) { check('M-' + k, false, `壳 ${k} 的配置没找到`); continue; }
  const want = WANT[k] || { has: [], no: [] };
  const miss = want.has.filter(h => !g.hrefs.includes(h));
  const leak = want.no.filter(h => g.hrefs.includes(h));
  check('M-' + k, miss.length === 0 && leak.length === 0 && g.r.source === 'config',
    `${k} 壳：装了 ${g.r.installed.join(',')}（来源 ${g.r.source}），菜单 ${g.links.length} 项`
    + (miss.length ? `；缺 ${miss.join(',')}` : '')
    + (leak.length ? `；**不该有却出现** ${leak.join(',')}` : ''));
}

/* ── P0-2 关键判据：企业站壳不装 blog，手打 /admin/posts 也进不去 ─────── */
const corp = got['corp'];
if (corp) {
  const hasBlog = corp.r.installed.includes('blog');
  const owners = ['/admin/posts', '/admin/comments', '/admin/appearance'].map(p => ({ p, o: I.ownerOf(p) }));
  const allBlog = owners.every(x => x.o === 'blog');
  check('T3', !hasBlog && allBlog,
    `企业站壳不装 blog（installed 含 blog=${hasBlog}），`
    + `且文章/评论/主题三条路由的归属都是 blog（${owners.map(x => x.p + '→' + x.o).join('，')}）`
    + ' ⇒ 手打地址会被 has(owner) 拦掉');
}

/* ── 反向：博客壳不该出现论坛/统计/企业站的管理页 ─────────────────────── */
const blog = got['blog'];
if (blog) {
  const bad = ['bbs', 'stat', 'corp'].filter(m => blog.r.installed.includes(m));
  check('T4', bad.length === 0, `博客壳只装 core/content/blog（多装：${bad.join('、') || '无'}）`);
}

/* ── 每个壳都必须有 core 与 content（always 模块不能漏） ──────────────── */
const alwaysOk = ['blog', 'corp', 'forum', 'stat'].every(k => got[k]
  && got[k].r.installed.includes('core') && got[k].r.installed.includes('content'));
check('T5', alwaysOk, '四个壳都自动带上 core + content（always 模块）');

/* ── 真判据：**看得见就进得去** ──────────────────────────────────────────
   对每个壳，菜单里出现的每一条 /admin 地址，它归属的模块必须在该壳的
   installed 集合里 —— 否则侧栏有这一项、点进去是"未安装"。

   ★★ 为什么不用"菜单声明在哪个模块的数组里"来对账（我第一版就是那样写的）：
     门店那 7 项声明在 core 的 menu 数组里、用 `onlyWith:['corp']` 控可见性，
     而路由归属是 corp —— 声明位置与归属模块本来就可以不同（一个写在哪张表里，
     一个决定谁有权进），拿声明位置当判据会把这 7 项误报成 7 个 bug。
     **判据要盯行为，不要盯代码摆在哪。**
   ★ /admin/media 那次错配正是这条判据抓出来的：菜单看得见、owner 是 blog、
     企业站壳没装 blog → 点进去 404。这是"自己家的门打不开"，最该红的一类。 */
const unreachable = [];
for (const k of Object.keys(got)) {
  const inst = new Set(got[k].r.installed);
  for (const h of got[k].hrefs) {
    if (!h.startsWith('/admin')) continue;
    const owner = I.ownerOf(h.split('?')[0]);
    if (!inst.has(owner)) unreachable.push(`${k}壳 ${h} → 归属 ${owner}（没装）`);
  }
}
check('T6', unreachable.length === 0,
  `每个壳的菜单都"看得见就进得去"（进不去的 ${unreachable.length} 条${unreachable.length ? '：' + [...new Set(unreachable)].slice(0, 6).join('；') : ''}）`);

/* ── 附带核对：声明位置与归属不一致的地方，逐条确认是设计而非漏改 ──────
   只作提示，不影响判决（门店那 7 项就是设计如此）。 */
const DECL = {};
for (const k of Object.keys(M.MODULES)) {
  const walk = l => (l || []).forEach(it => {
    if (it.href) (DECL[it.href] = DECL[it.href] || new Set()).add(k);
    if (it.sub) walk(it.sub);
  });
  walk(M.MODULES[k].menu);
}
const noted = [];
for (const h of Object.keys(DECL)) {
  if (!h.startsWith('/admin')) continue;
  const owner = I.ownerOf(h.split('?')[0]);
  if (!DECL[h].has(owner)) noted.push(`${h}（声明 ${[...DECL[h]].join('+')} → 归属 ${owner}）`);
}

console.log('\n── G2 / P0-2 内核解耦 + 四壳模块闸门 ──');
for (const x of rows) console.log(`  ${x.ok ? 'PASS' : 'FAIL'}  ${x.id} ${x.msg}`);
if (noted.length) {
  console.log(`  提示  声明位置与归属不同的 ${noted.length} 处（设计如此，不计判决）：`);
  for (const n of noted.slice(0, 8)) console.log(`        · ${n}`);
}
const bad = rows.filter(x => !x.ok).length;
console.log(`合计 ${rows.length} 项：通过 ${rows.length - bad}，失败 ${bad}`);
console.log('判决：' + (bad ? 'FAIL' : 'PASS'));
process.exit(bad ? 1 : 0);

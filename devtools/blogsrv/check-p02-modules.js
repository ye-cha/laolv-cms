#!/usr/bin/env node

'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..');   
const SHELLS = path.join(ROOT, 'opensource', 'shells');
const KERNEL = path.join(ROOT, 'blogsrv');          

const rows = [];
const check = (id, ok, msg) => rows.push({ id, ok: !!ok, msg });

let M, I;
try {
  M = require(path.join(KERNEL, 'lib', 'modules.js'));
  
  if (!process.env.CONTENT_DB) process.env.CONTENT_DB = path.join(require('os').tmpdir(), 'p02-probe.db');
  I = require(path.join(KERNEL, 'lib', 'installed.js'));
} catch (e) {
  console.error('加载内核失败（内核目录不对？）：', e && e.message);
  process.exit(2);
}


function flat(menu) {
  const out = [];
  const walk = list => (list || []).forEach(it => {
    if (it.href) out.push({ href: it.href, label: it.label, key: it.key });
    if (it.sub) walk(it.sub);
  });
  walk(menu);
  return out;
}


const WANT = {
  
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


const dirs = ['blogsrv', 'bbssrv', 'stat2', 'codesrv', 'dirsrv']
  .filter(d => fs.existsSync(path.join(ROOT, d, 'lib', 'modules.js')));
const vers = dirs.map(d => {
  try { return { d, v: require(path.join(ROOT, d, 'lib', 'modules.js')).VERSION || '(无)' }; }
  catch (e) { return { d, v: '(读不出)' }; }
});
const same = vers.length > 0 && vers.every(x => x.v === vers[0].v) && vers[0].v !== '(无)';
check('T1', same, `内核版本四款一致：${vers.map(x => x.d + '=' + x.v).join(' / ')}`);


const hashOf = f => {
  try { const m = fs.readFileSync(f, 'utf8').match(/AUTO-GENERATED from shared\/modules\.js \(([0-9a-f]{12})\)/); return m ? m[1] : ''; }
  catch (e) { return ''; }
};
const hashes = dirs.map(d => ({ d, h: hashOf(path.join(ROOT, d, 'lib', 'modules.js')) }));
const hSame = hashes.length > 0 && hashes.every(x => x.h && x.h === hashes[0].h);
check('T2', hSame, `产物与真源同源（hash：${hashes.map(x => x.d + ':' + (x.h || '无')).join(' / ')}）`);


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


const blog = got['blog'];
if (blog) {
  const bad = ['bbs', 'stat', 'corp'].filter(m => blog.r.installed.includes(m));
  check('T4', bad.length === 0, `博客壳只装 core/content/blog（多装：${bad.join('、') || '无'}）`);
}


const alwaysOk = ['blog', 'corp', 'forum', 'stat'].every(k => got[k]
  && got[k].r.installed.includes('core') && got[k].r.installed.includes('content'));
check('T5', alwaysOk, '四个壳都自动带上 core + content（always 模块）');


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

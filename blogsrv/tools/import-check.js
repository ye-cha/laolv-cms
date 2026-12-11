'use strict';
/**
 * 搬家导入自测（不碰线上库）
 *
 *   node tools/import-check.js
 *
 * 做法：把 data/content.db 复制到临时目录 → CONTENT_DB 指向副本 →
 * 用 dirsrv 的转换器现场生成一个包（WXR 样例）→ 导入 → 逐条核对。
 * 跑完立刻删临时目录，真库一个字节都不动。
 */

const fs = require('fs');
const os = require('os');
const path = require('path');

const SRC = path.join(__dirname, '..', 'data', 'content.db');
const DIRSRV = path.join(__dirname, '..', '..', 'dirsrv');

let pass = 0;
const fails = [];
const ok = (n, c, d) => { if (c) pass++; else fails.push(n + (d ? '  →  ' + d : '')); };
const eq = (n, g, w) => ok(n, g === w, `期望 ${JSON.stringify(w)}，实际 ${JSON.stringify(g)}`);

if (!fs.existsSync(SRC)) {
  console.log('没有 data/content.db，跳过（这个测试要拿真库的副本跑）');
  process.exit(0);
}

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'blog-import-'));
const copy = path.join(tmp, 'content.db');
fs.copyFileSync(SRC, copy);
process.env.CONTENT_DB = copy;

const I = require('../lib/import-pack');
const A = require('../lib/admin-db');

// ── 1. 现场生成一个包（复用 dirsrv 的转换器，测的是真链路）──
const MIG = require(path.join(DIRSRV, 'lib', 'migrate'));
const PACK = require(path.join(DIRSRV, 'lib', 'migrate-pack'));

const wxr = fs.readFileSync(path.join(DIRSRV, 'test', 'fixtures', 'sample-wxr.xml'), 'utf8');
const pk = PACK.build(MIG.parse(wxr), { origin: 'https://old.example.com' });

// ── 2. 读包 ──
const pkg = I.read(pk.buffer);
eq('读包：文章数', pkg.posts.length, 4);
eq('读包：评论数', pkg.comments.length, 2);
eq('读包：老地址数', pkg.urls.length, 3);
eq('读包：格式标记', pkg.meta.format, 'laolvblog-import');
const p0 = pkg.posts.find(p => p.slug === 'cha-cun-san-nian');
ok('读包：front matter 解析', p0 && p0.title === '茶为什么要在产地存三年', JSON.stringify(p0 && p0.title));
ok('读包：分类是数组', p0 && Array.isArray(p0.cats) && p0.cats.length === 2, JSON.stringify(p0 && p0.cats));
ok('读包：正文是 Markdown', p0 && p0.body.includes('**勐海的仓库**'), (p0 && p0.body || '').slice(0, 40));

// ── 3. 算方案（这时库里应该还没有这些 slug）──
const before = A.open().prepare('SELECT COUNT(*) n FROM contents').get().n;
const pl = I.plan(pkg);
// 真库里本来就可能有同名 slug（比如 about），所以只断言"四篇都排进去了"
ok('方案：四篇都排进去了', pl.stats.new + pl.stats.rename === 4, JSON.stringify(pl.stats));
eq('方案：要建 3 个分类', pl.cats.length, 3);
ok('方案：分类名对', pl.cats.map(c => c.name).sort().join('/') === '仓储/程序/茶', JSON.stringify(pl.cats));

// 撞车：故意让 slug 与库里已有的重合
const existing = A.open().prepare('SELECT slug FROM contents WHERE slug IS NOT NULL LIMIT 1').get();
if (existing) {
  const pl2 = I.plan({ ...pkg, posts: [{ ...pkg.posts[0], slug: existing.slug }] });
  eq('方案：撞车改名', pl2.items[0].action, 'rename');
  ok('方案：新 slug 带后缀', pl2.items[0].finalSlug !== existing.slug, pl2.items[0].finalSlug);
}

// ── 4. 落库 ──
const res = I.apply(pkg, pl, { authorId: 1 });
eq('导入：文章数', res.contents, 4);
eq('导入：评论数', res.comments, 2);
eq('导入：老地址数', res.aliases, 3);
eq('导入：库里文章数增加了 4', A.open().prepare('SELECT COUNT(*) n FROM contents').get().n, before + 4);

// ── 5. 逐项核对落库结果 ──
const row = A.open().prepare('SELECT * FROM contents WHERE slug=?').get('cha-cun-san-nian');
ok('落库：文章在', !!row);
if (row) {
  eq('落库：类型', row.type, 'post');
  eq('落库：状态', row.status, 'publish');
  eq('落库：正文是 Markdown', row.content_format, 'markdown');
  ok('落库：正文完整', String(row.content).includes('**勐海的仓库**'));
  /* ★★ 2026-11-24 改成精确到秒：原来只断言"以 2026-11-20 开头"，
     于是 18:30（偏 +8h）、10:30（东八区当 UTC）都能过 —— 本地侥幸对、线上错 8 小时
     的事故就是这么漏掉的。库里的约定是 **UTC**，原文 wp:post_date 是东八区 10:30，
     正确落库值只能是 02:30:00。 */
  eq('落库：发布日期按 UTC 落库（东八区 10:30 → 02:30Z）',
    String(row.published_at), '2026-11-20 02:30:00');
  eq('落库：归档年月', row.pub_y, 2026);
  eq('落库：归档月', row.pub_m, 11);
  ok('落库：字数算出来了', Number(row.words) > 50, String(row.words));

  const metas = A.open().prepare(
    `SELECT m.name, m.type FROM relationships r JOIN metas m ON m.id=r.meta_id WHERE r.content_id=?`
  ).all(row.id);
  eq('落库：分类标签数', metas.length, 3);
  ok('落库：分类名对', metas.some(m => m.type === 'category' && m.name === '仓储'), JSON.stringify(metas));
  ok('落库：标签名对', metas.some(m => m.type === 'tag' && m.name === '普洱'), JSON.stringify(metas));

  const cs = A.open().prepare('SELECT * FROM comments WHERE content_id=? ORDER BY id').all(row.id);
  eq('落库：评论数', cs.length, 2);
  ok('落库：评论父子关系', cs[1] && cs[1].parent_id === cs[0].id, JSON.stringify(cs.map(c => c.parent_id)));
  /* 评论同理：夹具里 wp:comment_date 是东八区 12:00 / 14:00，落库应为 04:00 / 06:00 UTC */
  eq('落库：评论 1 时间按 UTC 落库', String(cs[0] && cs[0].created_at), '2026-11-20 04:00:00');
  eq('落库：评论 2 时间按 UTC 落库', String(cs[1] && cs[1].created_at), '2026-11-20 06:00:00');
  eq('落库：评论状态', cs[0] && cs[0].status, 'approved');
  ok('落库：评论正文是 Markdown', cs[0] && cs[0].body.includes('**湿度**'), cs[0] && cs[0].body);
}

// 草稿不能公开
const draft = A.open().prepare('SELECT status FROM contents WHERE slug=?').get('draft-one');
eq('落库：草稿仍是草稿', draft && draft.status, 'draft');

// 页面
const page = A.open().prepare('SELECT type FROM contents WHERE slug=?').get('about');
eq('落库：页面类型', page && page.type, 'page');

// ── 6. 老地址 301 ──
eq('301：/archives/101 有映射', I.resolveAlias('/archives/101'), '/cha-cun-san-nian.html');
const aboutRow = A.open().prepare("SELECT slug FROM contents WHERE title='关于' ORDER BY id DESC").get();
eq('301：带尾斜杠也认', I.resolveAlias('/about/'), '/' + encodeURIComponent(aboutRow.slug) + '.html');
eq('301：没映射的返回空', I.resolveAlias('/nope-xyz'), '');
eq('301：别名条数', I.aliasCount(), 3);

// ── 7. 重复导入幂等 ──
const pl3 = I.plan(pkg);
eq('重导：全部撞车改名', pl3.stats.rename, 4);
const res2 = I.apply(pkg, pl3, { authorId: 1 });
eq('重导：老地址不重复插入', res2.aliases, 0);
eq('重导：文章没有被覆盖成重复标题', A.open().prepare("SELECT COUNT(*) n FROM contents WHERE title='茶为什么要在产地存三年'").get().n, 2);

// ── 8. 坏包 ──
let threw = '';
try { I.read(Buffer.from('not a zip at all')); } catch (e) { threw = e.message; }
ok('坏包：非 zip 抛出中文提示', /zip/.test(threw), threw);
threw = '';
try { I.read(require(path.join(DIRSRV, 'lib', 'zip')).zip([{ name: 'a.txt', data: 'x' }])); }
catch (e) { threw = e.message; }
ok('坏包：缺 meta.json 有提示', /meta\.json/.test(threw), threw);

// ── 9. 后台页面渲染（不启服务，直接调渲染函数）──
const ADMIN_IMP = require('../lib/admin-import');
const mkCtx = (qs) => ({
  url: new URL('http://x/admin/import' + (qs || '')),
  me: { id: 1, username: 'laolv', role: 'admin' },
  pathname: '/admin/import', build: 'test', origin: 'https://laolv.org',
});
const up = ADMIN_IMP.page(mkCtx(''));
ok('页面：返回 {title,active,body}', up && up.title === '导入' && up.active === 'import' && !!up.body);
ok('页面：有上传表单', up.body.includes('enctype="multipart/form-data"'), up.body.slice(0, 80));
ok('页面：有搬家工具入口', up.body.includes('href="/migrate"'));
ok('页面：没有自己套 shell（否则后台会双菜单）', !up.body.includes('<!DOCTYPE'), '页面里出现了完整 HTML');

// 预览页：把包写进临时目录再渲染
fs.mkdirSync(ADMIN_IMP.TMP_DIR, { recursive: true });
const token = 'import-0123456789abcdef.zip';
const tokenPath = path.join(ADMIN_IMP.TMP_DIR, token);
fs.writeFileSync(tokenPath, pk.buffer);
const pv = ADMIN_IMP.page(mkCtx('?t=' + token));
ok('预览：会做什么的统计', pv.body.includes('篇内容'), '没有统计块');
ok('预览：列出文章标题', pv.body.includes('茶为什么要在产地存三年'));
ok('预览：有确认按钮', pv.body.includes('/admin/import/apply'));
ok('预览：显示老链接条数', pv.body.includes('条老链接'));
try { fs.unlinkSync(tokenPath); } catch (e) { /* 已删 */ }

/* ══════════════════════════════════════════════════════════════
   时间口径：库里存 UTC，显示一律北京时间（2026-11-24 方案 A）
   ══════════════════════════════════════════════════════════════

   这一段是**回归防线**。起因：库里曾经混着两种语义（东八区 / UTC），
   显示层 `slice(0,10)` 分不清，结果"大部分对、少数差一天"——
   而错的那几篇只在凌晨发布时才暴露，极难发现。

   现在口径统一了，所以断言要盯死两件事：
     ① time.js 的转换本身（含**跨日**这个最容易错的边界）
     ② 显示函数不许再绕过 time.js 直接 slice

   ★ 别写"某时区下应等于 X"这类断言 —— 那会把测试绑在跑测试的机器上。
     这里全部是"按 UTC 读入、输出固定值"，任何人任何机器跑都一样。 */
const TIME = require('../lib/time');
const VIEWS = require('../lib/views');
const ADMINLIB = require('../lib/admin');

eq('time：UTC 02:30 → 北京 10:30', TIME.bj('2026-11-20 02:30:00'), '2026-11-20 10:30:00');
eq('time：UTC 18:00 → 北京**次日** 02:00（跨日）', TIME.bj('2026-11-20 18:00:00'), '2026-11-21 02:00:00');
eq('time：UTC 10-31 18:00 → 北京 11-01（跨月）', TIME.day('2026-10-31 18:00:00'), '2026-11-01');
eq('time：跨月后归档年月是 11 月，不是 10 月',
  JSON.stringify(TIME.yearMonthBj('2026-10-31 18:00:00')), '{"y":2026,"m":11}');
eq('time：只有日期按 UTC 零点算', TIME.bj('2026-11-20'), '2026-11-20 08:00:00');
eq('time：带 Z 的不重复加偏移', TIME.bj('2026-11-20T02:30:00Z'), '2026-11-20 10:30:00');
eq('time：带 +08:00 的按偏移解析', TIME.bj('2026-11-20T10:30:00+08:00'), '2026-11-20 10:30:00');
eq('time：认不出就原样返回，不猜今天', TIME.bj('乱七八糟'), '乱七八糟');
eq('time：空值给空串', TIME.bj('') + '|' + TIME.day(null), '|');

/* 显示层：中英文日期都必须走北京时间 */
eq('前台中文日期跨日', VIEWS.fmtDate('zh', '2026-11-20 18:00:00'), '2026年11月21日');
eq('前台英文日期跨日', VIEWS.fmtDate('en', '2026-11-20 18:00:00'), 'Nov 21, 2026');
eq('前台中文日期不跨日', VIEWS.fmtDate('zh', '2026-11-20 02:30:00'), '2026年11月20日');
eq('后台列表时间跨日', ADMINLIB.fmtDate('2026-11-20 18:00:00'), '2026-11-21 02:00');

/* ★ 防回退：显示模块里不许再出现裸的时间 slice。
   这条比"值对不对"更重要 —— 一旦有人图省事写回 slice(0,10)，
   前面那些断言可能刚好还是绿的（因为样例时间不跨日），问题会重新潜伏。 */
for (const f of ['views.js', 'admin.js', 'comments.js', 'uc.js']) {
  const src = fs.readFileSync(path.join(__dirname, '..', 'lib', f), 'utf8');
  // 只查"用在时间字段上"的裸 slice：出现 published_at/created_at 且紧跟 slice(0,1x)
  const bad = /(published_at|created_at|updated_at)[^;\n]{0,40}?\.slice\(0,\s*1[06]\)/.test(src);
  ok(`${f} 没有绕开 time.js 直接截时间`, !bad, '出现了 xxx_at.slice(0,1x)');
}

// ── 收尾 ──
try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (e) { /* 临时目录删不掉不影响结论 */ }

console.log('');
if (fails.length) {
  console.log(`✗ ${fails.length} 项失败（通过 ${pass}）`);
  for (const f of fails) console.log('  · ' + f);
  process.exit(1);
}
console.log(`✓ 导入自测全部通过：${pass} 项`);

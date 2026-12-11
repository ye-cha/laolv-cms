'use strict';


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

const I = require('../../blogsrv/lib/import-pack');
const A = require('../../blogsrv/lib/admin-db');


const MIG = require(path.join(DIRSRV, 'lib', 'migrate'));
const PACK = require(path.join(DIRSRV, 'lib', 'migrate-pack'));

const wxr = fs.readFileSync(path.join(DIRSRV, 'test', 'fixtures', 'sample-wxr.xml'), 'utf8');
const pk = PACK.build(MIG.parse(wxr), { origin: 'https://old.example.com' });


const pkg = I.read(pk.buffer);
eq('读包：文章数', pkg.posts.length, 4);
eq('读包：评论数', pkg.comments.length, 2);
eq('读包：老地址数', pkg.urls.length, 3);
eq('读包：格式标记', pkg.meta.format, 'laolvblog-import');
const p0 = pkg.posts.find(p => p.slug === 'cha-cun-san-nian');
ok('读包：front matter 解析', p0 && p0.title === '茶为什么要在产地存三年', JSON.stringify(p0 && p0.title));
ok('读包：分类是数组', p0 && Array.isArray(p0.cats) && p0.cats.length === 2, JSON.stringify(p0 && p0.cats));
ok('读包：正文是 Markdown', p0 && p0.body.includes('**勐海的仓库**'), (p0 && p0.body || '').slice(0, 40));


const before = A.open().prepare('SELECT COUNT(*) n FROM contents').get().n;
const pl = I.plan(pkg);

ok('方案：四篇都排进去了', pl.stats.new + pl.stats.rename === 4, JSON.stringify(pl.stats));
eq('方案：要建 3 个分类', pl.cats.length, 3);
ok('方案：分类名对', pl.cats.map(c => c.name).sort().join('/') === '仓储/程序/茶', JSON.stringify(pl.cats));


const existing = A.open().prepare('SELECT slug FROM contents WHERE slug IS NOT NULL LIMIT 1').get();
if (existing) {
  const pl2 = I.plan({ ...pkg, posts: [{ ...pkg.posts[0], slug: existing.slug }] });
  eq('方案：撞车改名', pl2.items[0].action, 'rename');
  ok('方案：新 slug 带后缀', pl2.items[0].finalSlug !== existing.slug, pl2.items[0].finalSlug);
}


const res = I.apply(pkg, pl, { authorId: 1 });
eq('导入：文章数', res.contents, 4);
eq('导入：评论数', res.comments, 2);
eq('导入：老地址数', res.aliases, 3);
eq('导入：库里文章数增加了 4', A.open().prepare('SELECT COUNT(*) n FROM contents').get().n, before + 4);


const row = A.open().prepare('SELECT * FROM contents WHERE slug=?').get('cha-cun-san-nian');
ok('落库：文章在', !!row);
if (row) {
  eq('落库：类型', row.type, 'post');
  eq('落库：状态', row.status, 'publish');
  eq('落库：正文是 Markdown', row.content_format, 'markdown');
  ok('落库：正文完整', String(row.content).includes('**勐海的仓库**'));
  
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
  
  eq('落库：评论 1 时间按 UTC 落库', String(cs[0] && cs[0].created_at), '2026-11-20 04:00:00');
  eq('落库：评论 2 时间按 UTC 落库', String(cs[1] && cs[1].created_at), '2026-11-20 06:00:00');
  eq('落库：评论状态', cs[0] && cs[0].status, 'approved');
  ok('落库：评论正文是 Markdown', cs[0] && cs[0].body.includes('**湿度**'), cs[0] && cs[0].body);
}


const draft = A.open().prepare('SELECT status FROM contents WHERE slug=?').get('draft-one');
eq('落库：草稿仍是草稿', draft && draft.status, 'draft');


const page = A.open().prepare('SELECT type FROM contents WHERE slug=?').get('about');
eq('落库：页面类型', page && page.type, 'page');


eq('301：/archives/101 有映射', I.resolveAlias('/archives/101'), '/cha-cun-san-nian.html');
const aboutRow = A.open().prepare("SELECT slug FROM contents WHERE title='关于' ORDER BY id DESC").get();
eq('301：带尾斜杠也认', I.resolveAlias('/about/'), '/' + encodeURIComponent(aboutRow.slug) + '.html');
eq('301：没映射的返回空', I.resolveAlias('/nope-xyz'), '');
eq('301：别名条数', I.aliasCount(), 3);


const pl3 = I.plan(pkg);
eq('重导：全部撞车改名', pl3.stats.rename, 4);
const res2 = I.apply(pkg, pl3, { authorId: 1 });
eq('重导：老地址不重复插入', res2.aliases, 0);
eq('重导：文章没有被覆盖成重复标题', A.open().prepare("SELECT COUNT(*) n FROM contents WHERE title='茶为什么要在产地存三年'").get().n, 2);


let threw = '';
try { I.read(Buffer.from('not a zip at all')); } catch (e) { threw = e.message; }
ok('坏包：非 zip 抛出中文提示', /zip/.test(threw), threw);
threw = '';
try { I.read(require(path.join(DIRSRV, 'lib', 'zip')).zip([{ name: 'a.txt', data: 'x' }])); }
catch (e) { threw = e.message; }
ok('坏包：缺 meta.json 有提示', /meta\.json/.test(threw), threw);


const ADMIN_IMP = require('../../blogsrv/lib/admin-import');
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


fs.mkdirSync(ADMIN_IMP.TMP_DIR, { recursive: true });
const token = 'import-0123456789abcdef.zip';
const tokenPath = path.join(ADMIN_IMP.TMP_DIR, token);
fs.writeFileSync(tokenPath, pk.buffer);
const pv = ADMIN_IMP.page(mkCtx('?t=' + token));
ok('预览：会做什么的统计', pv.body.includes('篇内容'), '没有统计块');
ok('预览：列出文章标题', pv.body.includes('茶为什么要在产地存三年'));
ok('预览：有确认按钮', pv.body.includes('/admin/import/apply'));
ok('预览：显示老链接条数', pv.body.includes('条老链接'));
try { fs.unlinkSync(tokenPath); } catch (e) {  }


const TIME = require('../../blogsrv/lib/time');
const VIEWS = require('../../blogsrv/lib/views');
const ADMINLIB = require('../../blogsrv/lib/admin');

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


eq('前台中文日期跨日', VIEWS.fmtDate('zh', '2026-11-20 18:00:00'), '2026年11月21日');
eq('前台英文日期跨日', VIEWS.fmtDate('en', '2026-11-20 18:00:00'), 'Nov 21, 2026');
eq('前台中文日期不跨日', VIEWS.fmtDate('zh', '2026-11-20 02:30:00'), '2026年11月20日');
eq('后台列表时间跨日', ADMINLIB.fmtDate('2026-11-20 18:00:00'), '2026-11-21 02:00');


for (const f of ['views.js', 'admin.js', 'comments.js', 'uc.js']) {
  const src = fs.readFileSync(path.join(__dirname, '..', 'lib', f), 'utf8');
  
  const bad = /(published_at|created_at|updated_at)[^;\n]{0,40}?\.slice\(0,\s*1[06]\)/.test(src);
  ok(`${f} 没有绕开 time.js 直接截时间`, !bad, '出现了 xxx_at.slice(0,1x)');
}


try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (e) {  }

console.log('');
if (fails.length) {
  console.log(`✗ ${fails.length} 项失败（通过 ${pass}）`);
  for (const f of fails) console.log('  · ' + f);
  process.exit(1);
}
console.log(`✓ 导入自测全部通过：${pass} 项`);

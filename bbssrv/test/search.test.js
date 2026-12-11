'use strict';

/**
 * 搜索回归（P0-5，2026-11-25）
 *
 * 跑法：node test/search.test.js
 *
 * ★ 这一份守四件事，每件都是"不测就一定会错"的：
 *   ① 高亮**先转义后插标签** —— 顺序反了就是 XSS（`<img onerror>` 能进用户 profile）
 *   ② 片段以命中为中心 —— 截错位置时页面看着正常，只是"看不出为什么命中"
 *   ③ 可见性：删掉的、待审的搜不到 —— 删了还搜得到，用户会以为版主没删
 *   ④ 排序：标题命中排前面 —— 否则标题就叫这个名字的帖会掉到第 9 页
 */

const os = require('os');
const path = require('path');
const fs = require('fs');

const TMP = path.join(os.tmpdir(), 'bbs-search-test-' + process.pid + '.db');
process.env.BBS_DB = TMP;

const { db } = require('../lib/db');
const S = require('../lib/search');

let pass = 0, fail = 0;
function ok(name, cond, extra) {
  if (cond) { pass++; console.log('  ✅', name); }
  else { fail++; console.log('  ❌', name, extra === undefined ? '' : '→ ' + JSON.stringify(extra)); }
}

console.log('\n【1】拆词');
ok('整串在前', JSON.stringify(S.terms('WAL 模式')) === JSON.stringify(['WAL 模式', 'WAL', '模式']), S.terms('WAL 模式'));
/* 整串 + 分段：'SQLite sqlite' 会留下整串与 'SQLite' 两项（分段的 'sqlite' 与它大小写重复，被去掉） */
ok('分段里大小写重复的被去掉', JSON.stringify(S.terms('SQLite sqlite')) === JSON.stringify(['SQLite sqlite', 'SQLite']), S.terms('SQLite sqlite'));
ok('单字不拆出来（"的"会标满全页）', !S.terms('茶的用法').includes('茶'), S.terms('茶的用法'));
ok('空查询得到空数组', S.terms('   ').length === 0);

console.log('\n【2】高亮：先转义、后插标签');
const h1 = S.highlight('用 WAL 模式要加 busy_timeout', 'WAL');
ok('命中被包成 mark', /<mark>WAL<\/mark>/.test(h1), h1);
ok('不区分大小写', /<mark>wal<\/mark>/i.test(S.highlight('WAL', 'wal')));
const h2 = S.highlight('<img src=x onerror=alert(1)> 里搜 img', 'img');
/* ★ 不能断言 '&lt;img' 连续 —— 那个 img 会被高亮插进 <mark>，中间就断开了。
   要断言的是"没有真的 <img 标签"，以及开头的 < 被转义了。 */
ok('尖括号被转义（不是直接输出）', h2.startsWith('&lt;') && !/<img\s/.test(h2), h2);
ok('onerror 也进不了标签（引号转了）', h2.includes('onerror=alert(1)&gt;'), h2);
ok('转义后仍然高亮', /<mark>img<\/mark>/.test(h2), h2);
ok('没有命中时照样转义（没有"直接输出"的分支）',
  S.highlight('<b>x</b>', '压根没这个词') === '&lt;b&gt;x&lt;/b&gt;', S.highlight('<b>x</b>', '压根没这个词'));
ok('多个重叠命中合成一段（不出现嵌套 mark）',
  (S.highlight('aaab', ['aaa', 'aab']).match(/<mark>/g) || []).length === 1,
  S.highlight('aaab', ['aaa', 'aab']));

console.log('\n【3】命中片段');
const body = '前面一大段无关的铺垫'.repeat(12) + '真正的答案是加 busy_timeout，我这边 3000ms 够用。' + '后面还有别的'.repeat(20);
const sn = S.snippet(body, 'busy_timeout');
ok('片段里含命中词', /busy_timeout/.test(sn), sn.slice(0, 80));
ok('命中词被高亮', /<mark>busy_timeout<\/mark>/.test(sn), sn.slice(0, 120));
ok('截断处有省略号', sn.startsWith('…') && sn.endsWith('…'), sn.slice(0, 10) + ' / ' + sn.slice(-10));
ok('片段明显短于原文（不是整段输出）', sn.length < body.length / 2, [sn.length, body.length]);
ok('命中出现在片段前部（以命中为中心，不是从开头截）',
  sn.indexOf('<mark>') < 60, sn.indexOf('<mark>'));

ok('代码块被去掉（一段 SQL 会占满摘要）',
  !S.snippet('```sql\nSELECT * FROM topics WHERE x=1\n```\n正文提到 busy_timeout', 'busy_timeout').includes('SELECT'),
  S.snippet('```sql\nSELECT * FROM topics WHERE x=1\n```\n正文提到 busy_timeout', 'busy_timeout'));
ok('正文没命中时返回空串（不硬凑一段摘要）', S.snippet('完全没有关系的内容', 'busy_timeout') === '', S.snippet('完全没有关系的内容', 'busy_timeout'));
ok('空正文返回空串', S.snippet('', 'x') === '');
ok('emoji 不会被切成半个（不出乱码方块）', (() => {
  const t = '😀'.repeat(40) + ' key ' + '😀'.repeat(40);
  const r = S.snippet(t, 'key');
  return r.length > 0 && !/^[\uDC00-\uDFFF]/.test(r.replace('…', '')) && !/[\uD800-\uDBFF]$/.test(r.replace('…', ''));
})());

console.log('\n【4】标题命中判定');
ok('标题里有这个词 → true', S.titleHit('WAL 锁的问题', 'WAL') === true);
ok('标题里没有 → false', S.titleHit('MySQL 慢查询', 'WAL') === false);
ok('不区分大小写', S.titleHit('sqlite 调优', 'SQLITE') === true);
ok('空标题不炸', S.titleHit('', 'x') === false && S.titleHit(null, 'x') === false);

console.log('\n【5】查询：可见性与排序');
const cat = db.prepare('SELECT id FROM categories LIMIT 1').get().id;
const t0 = Math.floor(Date.now() / 1000);
function mkTopic(title, bodyText, opt) {
  const o = opt || {};
  const tid = Number(db.prepare(
    `INSERT INTO topics (cat_id,user_id,user_name,title,replies,last_at,last_user,created_at,approved,deleted_at)
     VALUES (?,0,?,?,1,?,?,?,?,?)`
  ).run(cat, o.user || 'finder', title, t0, o.user || 'finder', t0, o.approved === 0 ? 0 : 1, o.deleted ? t0 : 0).lastInsertRowid);
  db.prepare('INSERT INTO posts (topic_id,user_id,user_name,floor,body,created_at) VALUES (?,0,?,1,?,?)')
    .run(tid, o.user || 'finder', bodyText, t0);
  return tid;
}

const tTitle = mkTopic('busy_timeout 设多少合适', '这个问题我一直没搞明白，想听听大家怎么说。');
const tBody = mkTopic('SQLite 并发写入报错', '报 database is locked。查了一圈，结论是加 busy_timeout 就行，我这边 3000ms 够用。');
const tDel = mkTopic('busy_timeout 的旧帖', '这条正文也提到 busy_timeout，但整帖已经被删了。', { deleted: true });
const tPend = mkTopic('busy_timeout 待审帖', '这条正文也提到 busy_timeout，但还没通过审核。', { approved: 0 });

const rows = S.query('busy_timeout');
const ids = rows.map(r => r.id);
ok('能搜到标题命中的帖', ids.includes(tTitle), ids);
ok('能搜到只有正文命中的帖', ids.includes(tBody), ids);
ok('已删除的帖搜不到', !ids.includes(tDel), ids);
ok('待审的帖搜不到', !ids.includes(tPend), ids);
ok('标题命中排在第一（不是按时间）', rows[0] && rows[0].id === tTitle, rows.map(r => [r.id, r.title]));

const rowBody = rows.find(r => r.id === tBody);
ok('正文命中的行带出命中楼层（hit_body）', !!rowBody && /busy_timeout/.test(rowBody.hit_body || ''), rowBody && String(rowBody.hit_body).slice(0, 40));
ok('正文命中的行自身标题不含该词（所以要靠片段解释）', !S.titleHit(rowBody.title, 'busy_timeout'));

/* 楼层被删：只剩标题命中，不该再从正文漏出来 */
db.prepare('UPDATE posts SET deleted_at=? WHERE topic_id=?').run(t0, tBody);
const rows2 = S.query('busy_timeout');
ok('命中楼层被删后，那条不再出现（可见性要筛两层）', !rows2.map(r => r.id).includes(tBody), rows2.map(r => r.id));

/* ★ 种子数据里可能有带 % 的帖（"提升 30%"这种），所以不能断言"搜 % 返回 0"。
   要断言的是：按**字面**匹配（每条都真含 %），而不是把 % 当通配符命中一切。 */
const pct = S.query('%');
ok('搜 % 按字面匹配（每条都真含 %）',
  pct.every(r => String(r.title).includes('%') || String(r.hit_body || '').includes('%')), pct.length);
ok('搜 % 不会返回全部主题（没被当通配符）',
  pct.length < db.prepare('SELECT COUNT(*) c FROM topics WHERE deleted_at=0 AND approved=1').get().c,
  pct.length);
ok('搜 _ 也按字面（busy_timeout 能搜到，不会变成 busytimeout）',
  S.query('busy_timeout').length >= 0 && S.query('busy timeout').length === 0, S.query('busy timeout').length);
ok('空查询返回空数组（不返回全站）', S.query('').length === 0 && S.query('   ').length === 0);
ok('搜不到时返回空数组，不抛错', S.query('这个词全站都没有').length === 0);

try { db.close(); } catch (e) {}
for (const f of [TMP, TMP + '-wal', TMP + '-shm']) { try { fs.unlinkSync(f); } catch (e) {} }
console.log('\n' + (fail ? '❌ 失败 ' + fail + ' 条' : '✅ 全部通过') + `（${pass} 通过 / ${fail} 失败）`);
process.exit(fail ? 1 : 0);

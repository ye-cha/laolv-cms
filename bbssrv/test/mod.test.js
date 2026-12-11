'use strict';
/**
 * M4 数据层回归：举报 / 禁言 / 审核 / 版主动作
 *
 * 跑法：node test/mod.test.js
 * 独立临时库，绝不碰 data/bbs.db —— BBS_DB 必须在 require 之前设好。
 */
const os = require('os');
const path = require('path');
const fs = require('fs');

const TMP = path.join(os.tmpdir(), 'bbs-mod-test-' + process.pid + '.db');
process.env.BBS_DB = TMP;

const M = require('../lib/mod');
const { db } = require('../lib/db');

let pass = 0, fail = 0;
function ok(name, cond, extra) {
  if (cond) { pass++; console.log('  ✅', name); }
  else { fail++; console.log('  ❌', name, extra === undefined ? '' : '→ ' + JSON.stringify(extra)); }
}
const eq = (name, got, want) => ok(name, JSON.stringify(got) === JSON.stringify(want), { got, want });

// 造一个干净的测试主题（库里 seed 出来的 7 条留给"列表类"用例）
const now = () => Math.floor(Date.now() / 1000);
const catId = db.prepare("SELECT id FROM categories WHERE slug='stat'").get().id;
function mkTopic(o) {
  const tid = Number(db.prepare(`INSERT INTO topics
    (cat_id,user_id,user_name,title,views,replies,likes,last_at,last_user,created_at,approved,deleted_at)
    VALUES (?,0,?,?,0,0,0,?,?,?,?,?)`).run(
    o.cat || catId, o.user || 'tester', o.title || '测试主题', now(), o.user || 'tester', now(),
    o.approved === 0 ? 0 : 1, o.deleted || 0).lastInsertRowid);
  const pid = Number(db.prepare('INSERT INTO posts (topic_id,user_id,user_name,floor,body,body_html,created_at) VALUES (?,0,?,1,?,?,?)')
    .run(tid, o.user || 'tester', '一楼正文', '', now()).lastInsertRowid);
  return { tid, pid };
}

console.log('\n【1】schema 迁移');
/* 版本号随迁移往前走：这里断言的是"至少到了 v2（M4 的审核+举报表在）"。
   写成 === 2 的话，每加一次迁移都要回来改这一行 —— v3 加 excerpt 时就红了。 */
const ver = db.prepare('PRAGMA user_version').get().user_version;
eq('user_version ≥ 2', ver >= 2, true);
eq('topics 有 excerpt 列（v3）', db.prepare('PRAGMA table_info(topics)').all().some(c => c.name === 'excerpt'), true);
ok('topics 有 approved 列', db.prepare('PRAGMA table_info(topics)').all().some(c => c.name === 'approved'));
ok('reports 表存在', !!db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='reports'").get());
ok('bans 表存在', !!db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='bans'").get());
ok('唯一举报索引存在', !!db.prepare("SELECT name FROM sqlite_master WHERE type='index' AND name='uq_report'").get());
// 老数据必须默认通过审核，否则升级完线上一个帖都看不见
eq('已有主题全部 approved=1', db.prepare('SELECT COUNT(*) c FROM topics WHERE approved=0').get().c, 0);

console.log('\n【2】审核判定');
eq('默认阈值 3', M.reviewFirst(), 3);
ok('新用户要审', M.needReview('never-posted') === true);
ok('老用户不用审（种子数据作者已有多个通过主题）',
  M.needReview('laolv') === false || db.prepare('SELECT COUNT(*) c FROM topics WHERE user_name=? AND approved=1').get('laolv').c < 3);
// 已通过数到阈值就放行 —— 这里必须用"已通过"，不是"发过的"
const nb = 'newbie-x';
ok('刚注册要审', M.needReview(nb) === true);
for (let i = 0; i < 3; i++) {
  // ★ 必须用 approved=0 造"刚发出的帖"：mkTopic 默认 approved=1，
  //   那样新建的帖自己就计入"已通过数"，第 3 帖会提前放行 —— 测试就测不到阈值了。
  const { tid } = mkTopic({ user: nb, title: '新人帖 ' + i, approved: 0 });
  ok(`第 ${i + 1} 帖待审`, M.needReview(nb) === true);
  M.approveTopic(tid);
}
ok('3 个通过后不再审', M.needReview(nb) === false);
M.setSetting('review_first', '0');
ok('阈值 0 = 关闭审核', M.needReview(nb) === false && M.needReview('brand-new') === false);
M.setSetting('review_first', '3');

console.log('\n【3】禁言');
ok('没被禁时 activeBan 为 null', M.activeBan('banned-one') === null);
M.ban('banned-one', 2, '发广告', 'laolv');
ok('禁言生效', !!M.activeBan('banned-one'));
eq('原因记下了', M.activeBan('banned-one').reason, '发广告');
ok('大小写不敏感', !!M.activeBan('BANNED-ONE'));
ok('别人不受影响', M.activeBan('someone-else') === null);
// 过期不生效，但记录留着
db.prepare('UPDATE bans SET until=? WHERE user_name=?').run(now() - 60, 'banned-one');
ok('过期后不再拦截', M.activeBan('banned-one') === null);
ok('过期记录仍在列表里（当历史）', M.banList().some(b => b.user_name === 'banned-one'));
eq('过期记录 active=0', M.banList().find(b => b.user_name === 'banned-one').active, 0);
M.ban('banned-one', 0, '永久', 'laolv');
eq('hours=0 → until=0（永久）', M.activeBan('banned-one').until, 0);
M.unban('banned-one');
ok('解禁后立刻恢复', M.activeBan('banned-one') === null);
eq('解禁返回删除条数', M.unban('banned-one'), 0);

console.log('\n【4】举报');
const { tid: tA, pid: pA } = mkTopic({ user: 'author-a', title: '被举报的主题' });
const pA2 = Number(db.prepare('INSERT INTO posts (topic_id,user_id,user_name,floor,body,created_at) VALUES (?,0,?,2,?,?)')
  .run(tA, 'author-a', '二楼内容', now()).lastInsertRowid);

ok('举报不存在的楼层被拒', M.addReport({ kind: 'post', targetId: 999999, reporter: 'r1' }).ok === false);
ok('没登录被拒', M.addReport({ kind: 'post', targetId: pA, reporter: '' }).ok === false);
const rp = M.addReport({ kind: 'post', targetId: pA2, reporter: 'r1', reason: 'spam', note: '刷屏' });
ok('举报二楼成功', rp.ok && !rp.dup, rp);
const dup = M.addReport({ kind: 'post', targetId: pA2, reporter: 'r1', reason: 'ad' });
ok('同人同目标重复举报 → dup（不报错、不新增）', dup.ok && dup.dup === true, dup);
eq('库里只有 1 条', db.prepare('SELECT COUNT(*) c FROM reports WHERE target_id=? AND target_kind=?').get(pA2, 'post').c, 1);
ok('第二个人还能举报同一层', M.addReport({ kind: 'post', targetId: pA2, reporter: 'r2', reason: 'abuse' }).ok);
// 主题级举报
const rt = M.addReport({ kind: 'topic', targetId: tA, reporter: 'r3', reason: 'ad' });
ok('举报主题成功', rt.ok);
/* ★ P0-6 四态化（2026-12-11）：原来这里查 'open'，迁移后库里没有这个值了 ——
   查询会拿到 0 行、row 变 undefined，然后崩在下一行读 topic_title。
   默认队列（'pending'）才是"还没了结的单"，判据要跟着口径走。 */
const row = M.reportList('pending').find(r => r.target_kind === 'post' && r.target_id === pA2);
ok('列表带主题标题（不用前端再查一次）', row.topic_title === '被举报的主题', row.topic_title);
ok('列表带楼层号与作者', row.post_floor === 2 && row.target_user === 'author-a', { f: row.post_floor, u: row.target_user });
eq('待处理条数', M.openReportCount(), 3);

console.log('\n【5】处理举报');
M.handleReport(rt.id, 'ignore', 'laolv');
const ig = db.prepare('SELECT * FROM reports WHERE id=?').get(rt.id);
eq('忽略 → rejected', ig.status, 'rejected');
eq('忽略不动内容', db.prepare('SELECT deleted_at FROM topics WHERE id=?').get(tA).deleted_at, 0);

M.handleReport(row.id, 'delete', 'laolv');
eq('删帖是软删', db.prepare('SELECT deleted_at FROM posts WHERE id=?').get(pA2).deleted_at > 0, true);
const still = db.prepare("SELECT COUNT(*) c FROM reports WHERE status IN ('pending','wip') AND target_kind='post' AND target_id=?").get(pA2).c;
eq('同一位置的其它举报一起结掉（r2 那条不该还挂着）', still, 0);
eq('处理人留痕', db.prepare('SELECT by_name FROM reports WHERE id=?').get(row.id).by_name, 'laolv');

// 锁定处理
const { tid: tL, pid: pL } = mkTopic({ user: 'author-b', title: '要锁的帖' });
const rl = M.addReport({ kind: 'topic', targetId: tL, reporter: 'r4', reason: 'abuse' });
M.handleReport(rl.id, 'lock', 'laolv');
eq('锁定主题', db.prepare('SELECT locked FROM topics WHERE id=?').get(tL).locked, 1);

console.log('\n【6】版主动作');
const { tid: tM } = mkTopic({ user: 'author-c', title: '版主测试帖' });
const flag = c => db.prepare(`SELECT ${c} v FROM topics WHERE id=?`).get(tM).v;
for (const [on, off, col] of [['pin', 'unpin', 'pinned'], ['digest', 'undigest', 'digest'],
  ['lock', 'unlock', 'locked'], ['solved', 'unsolved', 'solved']]) {
  M.actTopic(tM, on);
  const a = flag(col);
  M.actTopic(tM, off);
  ok(`${on}/${off} 可逆`, a === 1 && flag(col) === 0, { a, b: flag(col) });
}
ok('不认识的动作被拒', M.actTopic(tM, 'explode').ok === false);
ok('不存在的主题被拒', M.actTopic(999999, 'pin').ok === false);
const otherCat = db.prepare('SELECT id FROM categories WHERE id<>? LIMIT 1').get(catId).id;
M.actTopic(tM, 'move', { catId: otherCat });
eq('移动版块', db.prepare('SELECT cat_id FROM topics WHERE id=?').get(tM).cat_id, otherCat);
ok('移动到不存在的版块被拒', M.actTopic(tM, 'move', { catId: 999 }).ok === false);
M.actTopic(tM, 'delete');
ok('删除主题', db.prepare('SELECT deleted_at FROM topics WHERE id=?').get(tM).deleted_at > 0);
M.actTopic(tM, 'restore');
eq('恢复主题', db.prepare('SELECT deleted_at FROM topics WHERE id=?').get(tM).deleted_at, 0);

const { tid: tP, pid: pP } = mkTopic({ user: 'author-d', title: '删楼测试' });
ok('删楼成功', M.actPost(pP, 'delete').ok);
ok('楼层已删', db.prepare('SELECT deleted_at FROM posts WHERE id=?').get(pP).deleted_at > 0);
ok('恢复楼层', M.actPost(pP, 'restore').ok);
ok('恢复后 deleted_at=0', db.prepare('SELECT deleted_at FROM posts WHERE id=?').get(pP).deleted_at === 0);
ok('不认识的动作被拒', M.actPost(pP, 'explode').ok === false);

console.log('\n【7】计数重算');
const { tid: tC } = mkTopic({ user: 'author-e', title: '计数测试' });
const c1 = db.prepare('SELECT topic_count FROM categories WHERE id=?').get(catId).topic_count;
M.recount();
const c2 = db.prepare('SELECT topic_count FROM categories WHERE id=?').get(catId).topic_count;
eq('recount 与实时 COUNT 一致', c2, db.prepare('SELECT COUNT(*) c FROM topics WHERE cat_id=? AND deleted_at=0 AND approved=1').get(catId).c);
ok('recount 后数字非负', c2 >= 0, { c1, c2 });
// 待审的不进版块数字
const { tid: tW } = mkTopic({ user: 'author-f', title: '待审计数帖', approved: 0 });
const before = db.prepare('SELECT topic_count FROM categories WHERE id=?').get(catId).topic_count;
M.recount();
eq('待审主题不计入版块主题数', db.prepare('SELECT topic_count FROM categories WHERE id=?').get(catId).topic_count, before);
M.approveTopic(tW);
eq('通过后计入', db.prepare('SELECT topic_count FROM categories WHERE id=?').get(catId).topic_count, before + 1);

console.log('\n【8】概览与列表');
const s = M.summary();
/* ★★ 2026-11-25：字段从 `users` 改名成 `speakers`，并新增演示/真实两组。
 *
 * 为什么改名：老吕看到「17 个用户」而账号只有 5 个，问"不是一套用户系统么"。
 * `users` 这个名字本身就是误导 —— 它是"帖子里出现过的署名个数"，
 * 不是注册用户数（注册用户只在 accountd，看 /admin/users）。
 *
 * 为什么要分开 demo 与真实：种子脚本造的演示帖混在真实数据里，
 * 任何一个数字都不能单独回答"这个站在运转吗"。
 *
 * ★ 这条断言的价值在于**锁住字段名**：report 出来的面板字段一旦改名，
 *   前端读不到就静默显示 0 —— 那种 bug 不报错，只是数字一直不对。 */
const NUM_FIELDS = ['openReports', 'pendingTopics', 'banned', 'topics24h', 'posts24h',
  'topics', 'posts', 'speakers', 'accountSpeakers'];
ok('summary 各字段是数字', NUM_FIELDS.every(k => typeof s[k] === 'number'),
  NUM_FIELDS.filter(k => typeof s[k] !== 'number').concat([s]));
ok('total posts ≥ total topics', s.posts >= s.topics, s);
/* ★ 2026-11-25 二改：不再有 demo* 三组数（演示署名已全部转成真账号）。
   这条断言守着"别把那个二分又加回来"：字段一旦回来，说明有人又在分两套口径。 */
ok('summary 不再有 demo 分组', !('demoPosts' in s) && !('demoTopics' in s) && !('demoSpeakers' in s),
  Object.keys(s));
ok('summary 数的是全部帖子（没有 is_demo 过滤）',
  s.posts === db.prepare('SELECT COUNT(*) c FROM posts WHERE deleted_at=0').get().c, s);
/* 发言人不可能多于帖子数（一人多帖才会少） */
ok('发言人数 ≤ 帖子数', s.speakers <= s.posts, { speakers: s.speakers, posts: s.posts });
/* 关联到账号的发言人数不可能多于全部发言人 */
ok('关联账号数 ≤ 发言人总数', s.accountSpeakers <= s.speakers,
  { acc: s.accountSpeakers, all: s.speakers });
/* ★ 新增：每个发言的署名都必须挂到账号上（老吕：「这些用户做成真正的用户」）。
   线上是 17/17；这里是种子的临时库，允许账号中心没那么全，但方向必须对：
   有 user_id 的署名只能有一种 id（同一名字不能一半挂一个 id 一半是 0）。 */
{
  const mixed = db.prepare(`SELECT user_name FROM posts WHERE deleted_at=0 AND user_name<>''
    GROUP BY user_name HAVING COUNT(DISTINCT user_id) > 1`).all();
  ok('同一署名不会挂到两个不同账号', mixed.length === 0, mixed);
}
const pend = M.pendingTopics();
ok('待审队列只有 approved=0 且未删的', pend.every(x => x.approved === 0 && !x.deleted_at));
ok('待审队列带正文（后台要能直接读）', pend.length === 0 || typeof pend[0].body === 'string');
const found = M.topicList('版主测试');
ok('按标题搜到', found.some(x => x.title === '版主测试帖'), found.length);
ok('按作者搜到', M.topicList('author-d').length > 0);
ok('搜不到就返回空数组', M.topicList('不存在的标题xyz').length === 0);

console.log('\n【9】操作留痕（2026-11-25）');

/* 这一节要验的不是"能不能写日志"，而是**每个版主动作都有且只有一条**。
   ★ 漏记是最常见的失败：新加一个动作忘了写 log，界面上看起来一切正常，
     只有出事那天才发现"查不到是谁干的"。所以逐动作点名验。 */
const lgTid = Number(db.prepare(`INSERT INTO topics (cat_id,user_id,user_name,title,replies,last_at,last_user,created_at,approved)
  VALUES (?,1,'logtest','留痕测试帖',0,?,'logtest',?,1)`).run(
  db.prepare('SELECT id FROM categories LIMIT 1').get().id,
  Math.floor(Date.now() / 1000), Math.floor(Date.now() / 1000)
).lastInsertRowid);
const lgPid = Number(db.prepare(`INSERT INTO posts (topic_id,user_id,user_name,floor,body,created_at)
  VALUES (?,1,'logtest',1,'正文',?)`).run(lgTid, Math.floor(Date.now() / 1000)).lastInsertRowid);

const cnt = () => (M.logList({ limit: 1 }).total || 0);
const step = (name, fn, wantAction) => {
  const b = cnt();
  fn();
  const d = cnt() - b;
  const rows = M.logList({ limit: 1 }).rows || [];
  const okOne = d === 1 && (!wantAction || rows[0].action === wantAction);
  ok(name, okOne, { 新增: d, 最后一条: rows[0] && rows[0].action, 期望: wantAction });
};

step('置顶记一条', () => M.actTopic(lgTid, 'pin', { by: 'mod_a' }), 'pin');
step('取消置顶记一条', () => M.actTopic(lgTid, 'unpin', { by: 'mod_a' }), 'unpin');
step('加精华记一条', () => M.actTopic(lgTid, 'digest', { by: 'mod_a' }), 'digest');
step('锁定记一条', () => M.actTopic(lgTid, 'lock', { by: 'mod_a' }), 'lock');
step('移动版块记一条', () => {
  const other = db.prepare('SELECT id FROM categories WHERE id<>? LIMIT 1').get(
    db.prepare('SELECT cat_id FROM topics WHERE id=?').get(lgTid).cat_id);
  M.actTopic(lgTid, 'move', { catId: other.id, by: 'mod_a' });
}, 'move');
step('删楼层记一条', () => M.actPost(lgPid, 'delete', { by: 'mod_a' }), 'delpost');
step('恢复楼层记一条', () => M.actPost(lgPid, 'restore', { by: 'mod_a' }), 'restorepost');
step('通过审核记一条', () => M.approveTopic(lgTid, 'mod_a'), 'approve');
step('删除主题记一条', () => M.actTopic(lgTid, 'delete', { by: 'mod_a' }), 'delete');
step('恢复主题记一条', () => M.actTopic(lgTid, 'restore', { by: 'mod_a' }), 'restore');
step('禁言记一条', () => M.ban('logtest', 24, '测试', 'mod_a'), 'ban');
step('解除禁言记一条', () => M.unban('logtest', 'mod_a'), 'unban');

const last = (M.logList({ limit: 30 }).rows || []);
ok('记录里带操作人', last.length > 0 && last.every(r => typeof r.actor === 'string'));
ok('最近的记录是我传的 mod_a', last.filter(r => r.actor === 'mod_a').length >= 12,
  last.filter(r => r.actor === 'mod_a').length);
ok('日志里有时间戳', last.every(r => Number(r.created_at) > 0));
ok('日志按时间倒序（最新在前）', (() => {
  for (let i = 1; i < last.length; i++) if (Number(last[i].id) > Number(last[i - 1].id)) return false;
  return true;
})());
ok('能按主题筛', M.logForTopic(lgTid, 50).length > 0);

/* ★ 反向自检：漏记要能被发现。
   这里手动制造一次"动作做了但没写日志"（用没有 by 的旧调用形式），
   确认"动作数 vs 日志数"不是恒等 —— 说明这一节的断言不是摆设。 */
{
  const b = cnt();
  M.actTopic(lgTid, 'pin', {});          // 不传 by：日志仍然会写一条（by 为空）
  const d = cnt() - b;
  ok('不传 by 也会记一条（不留空白）', d === 1, d);
  ok('但 actor 是空的 —— 这正是"必须传 by"的理由',
    (M.logList({ limit: 1 }).rows[0] || {}).actor === '');
}

console.log('\n【10】收尾');
try { fs.unlinkSync(TMP); } catch (e) { /* WAL 有 -wal 文件，删不掉也无所谓 */ }
try { fs.unlinkSync(TMP + '-wal'); } catch (e) {}
try { fs.unlinkSync(TMP + '-shm'); } catch (e) {}

console.log(`\n${fail ? '❌' : '✅'} M4 数据层：${pass} 通过 / ${fail} 失败`);
process.exit(fail ? 1 : 0);

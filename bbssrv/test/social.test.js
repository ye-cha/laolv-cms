'use strict';
/**
 * M3 数据层回归：通知扇出 / 未读 / 收藏
 *
 * 跑法：node test/social.test.js
 * 用**独立的临时库**（BBS_DB 指到系统临时目录），绝不碰 data/bbs.db。
 * 必须在 require social 之前设好 —— db.js 一 require 就建连接了。
 */
const os = require('os');
const path = require('path');
const fs = require('fs');

const TMP = path.join(os.tmpdir(), 'bbs-social-test-' + process.pid + '.db');
process.env.BBS_DB = TMP;

const S = require('../lib/social');
const { db } = require('../lib/db');

let pass = 0, fail = 0;
function ok(name, cond, extra) {
  if (cond) { pass++; console.log('  ✅', name); }
  else { fail++; console.log('  ❌', name, extra === undefined ? '' : '→ ' + JSON.stringify(extra)); }
}
function eq(name, got, want) { ok(name, JSON.stringify(got) === JSON.stringify(want), { got, want }); }

console.log('\n【1】@提及解析');
eq('行首 @laolv', S.extractMentions('@laolv 你好'), ['laolv']);
eq('标点后 @sqlite狗', S.extractMentions('看看这个，@sqlite狗，说得对'), ['sqlite狗']);
eq('邮箱不算提及', S.extractMentions('发到 a@b.com 就行'), []);
// 大小写不同的同一个名字只算一次（账号名不区分大小写，通知也只发一条）
eq('重复只算一次', S.extractMentions('@laolv @LAOLV 看'), ['laolv']);

console.log('\n【2】notify 基本规则');
const base = { topicId: 1, postId: 101, floor: 2, text: '回复内容' };
ok('自己给自己不通知', S.notify({ ...base, to: 'laolv', actor: 'laolv' }) === 0);
ok('缺收件人不通知', S.notify({ ...base, to: '', actor: 'x' }) === 0);
ok('正常通知写 1 条', S.notify({ ...base, to: 'laolv', actor: 'nodefan' }) === 1);
ok('同一楼层重复提交不重复写', S.notify({ ...base, to: 'laolv', actor: 'nodefan' }) === 0);

console.log('\n【3】fanout：主题作者 + @提及');
const sent = S.fanout({
  actor: 'nginxer', topicOwner: 'laolv', topicId: 2, postId: 202, floor: 3,
  text: '@sqlite狗 这个坑我也遇到了，顺便说下 @laolv 的方法管用',
});
ok('写了 2 条（作者1 + 提及1，@laolv 不重复）', sent === 2, sent);
ok('@了自己不发通知', S.fanout({
  actor: 'nodefan', topicOwner: 'nodefan', topicId: 3, postId: 303, floor: 1, text: '@nodefan 自问自答',
}) === 0);

console.log('\n【4】未读与已读');
// laolv 收两条：第 2 节 nodefan 回的 1 条 + 第 3 节 nginxer 回主题的 1 条
//（第 3 节里 @laolv 不再重复通知，因为已经是 topicOwner）
ok('laolv 未读 = 2', S.unread('laolv') === 2, S.unread('laolv'));
ok('大小写不敏感（LAOLV 也是同一个人）', S.unread('LAOLV') === 2, S.unread('LAOLV'));
ok('sqlite狗 未读 = 1', S.unread('sqlite狗') === 1, S.unread('sqlite狗'));
const cleared = S.markAllRead('laolv');
ok('标记已读返回 2 条', cleared === 2, cleared);
ok('标完未读归零', S.unread('laolv') === 0);
const list = S.list('laolv', 10, 0);
ok('列表仍能看到历史通知', list.length === 2, list.length);
ok('列表带 kind/reply 与 actor', list[0] && list[0].actor_name === 'nginxer' && list[0].kind === 'reply', list[0] && list[0].kind);

console.log('\n【5】收藏');
ok('初始未收藏', S.isFav('laolv', 1) === false);
ok('收藏 -> true', S.toggleFav('laolv', 1) === true);
ok('再点 -> 取消', S.toggleFav('laolv', 1) === false);
S.toggleFav('laolv', 2);
S.toggleFav('LAOLV', 3); // 大小写不同，同一个人
ok('收藏数 = 2', S.favCount('laolv') === 2, S.favCount('laolv'));
ok('favList 带主题标题', (S.favList('laolv', 10, 0)[0] || {}).title !== undefined);

console.log('\n【6】摘要清理');
const ex = S.excerptOf('## 标题\n\n**加粗** [链接](http://x) `code` 正文');
ok('去掉 markdown 记号', !/[#*`\[\]]/.test(ex), ex);

/* ═══════════════════════════════════════════════════════════════════════════
   【7】点赞（2026-11-25）
   ★ 这一节的核心不是"点了能加上"，而是**缓存列与明细恒等**。
     topics.likes 是缓存，likes 表是真相；两者一旦对不上，页面上就表现为
     "数字变了又回去 / 点了没反应"，用户会反复点。所以每次操作后都校验恒等。
   ═══════════════════════════════════════════════════════════════════════════ */
console.log('\n【7】点赞');

/** 恒等式：每个主题的缓存计数必须等于它下面所有楼层的点赞明细之和 */
function likeEq(tag) {
  const bad = db.prepare(`
    SELECT t.id, t.likes AS cached,
      (SELECT COUNT(*) FROM likes l JOIN posts p ON p.id=l.post_id
        WHERE p.topic_id=t.id) AS real
    FROM topics t WHERE t.likes <> 0 OR EXISTS(SELECT 1 FROM posts p2 WHERE p2.topic_id=t.id)
  `).all().filter(r => Number(r.cached) !== Number(r.real));
  ok('缓存列与明细恒等' + (tag ? '（' + tag + '）' : ''), bad.length === 0, bad);
}

// 造一条主题 + 两楼
const now0 = Math.floor(Date.now() / 1000);
const cat0 = db.prepare('SELECT id FROM categories LIMIT 1').get().id;
const tid0 = Number(db.prepare(`INSERT INTO topics (cat_id,user_id,user_name,title,replies,last_at,last_user,created_at,approved)
  VALUES (?,1,'liketest','点赞测试帖',1,?,?,?,1)`).run(cat0, now0, 'liketest', now0).lastInsertRowid);
const pid1 = Number(db.prepare(`INSERT INTO posts (topic_id,user_id,user_name,floor,body,created_at)
  VALUES (?,1,'liketest',1,'楼主正文',?)`).run(tid0, now0).lastInsertRowid);
const pid2 = Number(db.prepare(`INSERT INTO posts (topic_id,user_id,user_name,floor,body,created_at)
  VALUES (?,2,'helper',2,'这是答案',?)`).run(tid0, now0).lastInsertRowid);

ok('不能给自己点赞', S.toggleLike('helper', pid2).err === 'self');
likeEq('自赞被拒后（不该留下任何计数）');

let r1 = S.toggleLike('liketest', pid2);
ok('别人能赞', r1.ok && r1.on === true && r1.count === 1, r1);
likeEq('首次点赞');
ok('同一个人再点 = 取消', (() => { const r = S.toggleLike('liketest', pid2); return r.ok && r.on === false && r.count === 0; })());
likeEq('取消后');
S.toggleLike('liketest', pid2);
S.toggleLike('nginxer', pid2);
const r3 = S.toggleLike('laolv', pid2);
ok('三个人赞 = 3', r3.count === 3, r3);
likeEq('三人赞');
eq('likedSet 认得出我赞过', [...S.likedSet('nginxer', [pid1, pid2])], [pid2]);
eq('likedSet 没赞过就是空', [...S.likedSet('nobody-here', [pid1, pid2])], []);
eq('likeCounts 一次拿到整页', S.likeCounts([pid1, pid2]).get(pid2), 3);
ok('不存在的楼层点赞返回失败', S.toggleLike('laolv', 99999999).ok === false);

/* ═══════════════════════════════════════════════════════════════════════════
   【8】采纳 / 标记已解决（2026-11-25）
   ★ 重点是**权限**：非楼主非管理员必须被拒。文档 §P0-4「非楼主看不到按钮」
     只是前半句，服务端这一半才是真正拦住的。
   ═══════════════════════════════════════════════════════════════════════════ */
console.log('\n【8】采纳楼层');

ok('路人不能采纳', S.acceptAnswer(tid0, pid2, 'stranger', false).ok === false);
ok('路人不能取消已解决', S.unacceptAnswer(tid0, 'stranger', false).ok === false);
ok('不能采纳楼主自己的 1 楼', S.acceptAnswer(tid0, pid1, 'liketest', false).ok === false);
ok('不能采纳别的主题的楼层', S.acceptAnswer(tid0, 99999999, 'liketest', false).ok === false);

const acc = S.acceptAnswer(tid0, pid2, 'liketest', false);
ok('楼主能采纳自己主题里的 2 楼', acc.ok && acc.postId === pid2, acc);
const t0 = db.prepare('SELECT solved, solved_post_id FROM topics WHERE id=?').get(tid0);
ok('采纳后 solved=1 且记下楼层', Number(t0.solved) === 1 && Number(t0.solved_post_id) === pid2, t0);

// 已解决之后又来新回复：不许自动取消（答案不能因为有人再问就消失）
db.prepare('UPDATE topics SET replies=replies+1 WHERE id=?').run(tid0);
const t1 = db.prepare('SELECT solved, solved_post_id FROM topics WHERE id=?').get(tid0);
ok('新回复不自动取消已解决', Number(t1.solved) === 1 && Number(t1.solved_post_id) === pid2, t1);

ok('管理员能取消', S.unacceptAnswer(tid0, 'someadmin', true).ok === true);
const t2 = db.prepare('SELECT solved, solved_post_id FROM topics WHERE id=?').get(tid0);
ok('取消后两者都归零', Number(t2.solved) === 0 && Number(t2.solved_post_id) === 0, t2);

ok('只标已解决不指定楼层', (() => {
  const r = S.acceptAnswer(tid0, 0, 'liketest', false);
  const x = db.prepare('SELECT solved, solved_post_id FROM topics WHERE id=?').get(tid0);
  return r.ok && Number(x.solved) === 1 && Number(x.solved_post_id) === 0;
})());

/* ═══════════════════════════════════════════════════════════════════════════
   【9】未读标记（2026-11-25）
   ★ 这一节的价值全在**反例**：未读点"该消失时不消失"在页面上完全看不出异常，
     用户只会觉得"这个点点了没用"，然后就再也不信它了。
   ═══════════════════════════════════════════════════════════════════════════ */
console.log('\n【9】未读标记');

const nowU = Math.floor(Date.now() / 1000);
const catU = db.prepare('SELECT id FROM categories LIMIT 1').get().id;
const tU1 = Number(db.prepare(`INSERT INTO topics (cat_id,user_id,user_name,title,replies,last_at,last_user,created_at,approved)
  VALUES (?,1,'opener','未读测试一',2,?,'replier',?,1)`).run(catU, nowU, nowU - 1000).lastInsertRowid);
const tU2 = Number(db.prepare(`INSERT INTO topics (cat_id,user_id,user_name,title,replies,last_at,last_user,created_at,approved)
  VALUES (?,1,'opener','未读测试二',1,?,'opener',?,1)`).run(catU, nowU, nowU - 500).lastInsertRowid);

eq('游客（空名字）永远是空集', [...S.unreadSet('', [{ id: tU1 }, { id: tU2 }])], []);
eq('空主题列表返回空集', [...S.unreadSet('reader', [])], []);
ok('从没读过 → 未读', S.unreadSet('reader', [{ id: tU1 }]).has(tU1));
ok('另一条从没读过 → 也标未读', S.unreadSet('reader', [{ id: tU2 }]).has(tU2));

/* 读过之后（写一条比 last_at 更新的阅读记录）→ 不再未读 */
db.prepare(`INSERT INTO topic_views (user_name,topic_id,at) VALUES (?,?,?)
  ON CONFLICT(user_name,topic_id) DO UPDATE SET at=excluded.at`).run('reader', tU1, nowU + 10);
ok('读过且之后没新回复 → 不再未读', !S.unreadSet('reader', [{ id: tU1 }]).has(tU1));

/* 有新回复（last_at 推后）→ 又变成未读 */
db.prepare('UPDATE topics SET last_at=?, last_user=? WHERE id=?').run(nowU + 20, 'someone', tU1);
ok('读过之后又有人回 → 重新变未读', S.unreadSet('reader', [{ id: tU1 }]).has(tU1));

/* 最后一楼是我自己回的 → 不提醒自己 */
db.prepare('UPDATE topics SET last_at=?, last_user=? WHERE id=?').run(nowU + 30, 'reader', tU1);
ok('最后一楼是我自己 → 不算未读', !S.unreadSet('reader', [{ id: tU1 }]).has(tU1));

/* 大小写不同也算同一个人（账号名不区分大小写） */
db.prepare('UPDATE topics SET last_user=? WHERE id=?').run('READER', tU1);
ok('大小写不同仍算"我回的"', !S.unreadSet('reader', [{ id: tU1 }]).has(tU1));

/* 一次查一页：两条主题只返回该返回的那条。
   ★ 这里必须先让 reader **读过 tU2**，否则它也是"从没读过" → 也该标未读，
     就测不出"这一页里按条区分"这件事了。（第一版就是这个错，断言写反了。） */
db.prepare(`INSERT INTO topic_views (user_name,topic_id,at) VALUES (?,?,?)
  ON CONFLICT(user_name,topic_id) DO UPDATE SET at=excluded.at`).run('reader', tU2, nowU + 50);
db.prepare('UPDATE topics SET last_at=?, last_user=? WHERE id=?').run(nowU + 40, 'other', tU1);
const set = S.unreadSet('reader', [{ id: tU1 }, { id: tU2 }]);
ok('一页里只标该标的那条', set.has(tU1) && !set.has(tU2), [...set]);

/* 别人读没读，不影响我 */
ok('别人的阅读记录不影响我', S.unreadSet('another-reader', [{ id: tU2 }]).has(tU2));

console.log('\n' + (fail ? '❌ 失败 ' + fail + ' 条' : '✅ 全部通过') + `（${pass} 通过 / ${fail} 失败）`);

try { db.close(); } catch (e) {}
for (const f of [TMP, TMP + '-wal', TMP + '-shm']) {
  try { fs.unlinkSync(f); } catch (e) {}
}
process.exit(fail ? 1 : 0);

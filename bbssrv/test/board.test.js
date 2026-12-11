'use strict';

/**
 * 「论坛活没活」看板回归（P0-7，2026-11-25）
 *
 * 跑法：node test/board.test.js
 *
 * ★ 这一份最关键的一条是**用固定时间戳而不是 Date.now()**。
 *   用当前时间验"东八区日切"的断言，在 UTC 的机器上是绿的、在别的时区也是绿的，
 *   因为它根本没测到跨日那一刻。本项目在时区上出过事故
 *   （见 docs/时间与时区-唯一口径.md），所以这里全部用写死的时间。
 *
 * ★ 第二条关键：**概览卡上的"零回复 N"必须等于列表里的条数**。
 *   两个数字对不上，管理员会以为列表坏了，然后不再看这个看板。
 */

const os = require('os');
const path = require('path');
const fs = require('fs');

const TMP = path.join(os.tmpdir(), 'bbs-board-test-' + process.pid + '.db');
process.env.BBS_DB = TMP;

const { db } = require('../lib/db');
const B = require('../lib/board');
const T = require('../lib/time');

let pass = 0, fail = 0;
function ok(name, cond, extra) {
  if (cond) { pass++; console.log('  ✅', name); }
  else { fail++; console.log('  ❌', name, extra === undefined ? '' : '→ ' + JSON.stringify(extra)); }
}

/* 清空种子数据：这一份要断言精确数字，留着演示帖就永远是"大于等于" */
db.exec('DELETE FROM posts; DELETE FROM topics; DELETE FROM likes;');

const cat = db.prepare('SELECT id FROM categories LIMIT 1').get().id;
/* 固定"现在"：北京 2026-11-25 19:40 = UTC 11:40 */
const NOW = Math.floor(Date.UTC(2026, 10, 25, 11, 40) / 1000);
const HOUR = 3600;

let seq = 0;
function mkTopic(user, at, opt) {
  const o = opt || {};
  seq++;
  return Number(db.prepare(
    `INSERT INTO topics (cat_id,user_id,user_name,title,replies,last_at,last_user,created_at,approved,deleted_at)
     VALUES (?,0,?,?,0,?,?,?,?,?)`
  ).run(cat, user, '主题 ' + seq, at, user, at, o.approved === 0 ? 0 : 1, o.deleted ? at : 0).lastInsertRowid);
}
function mkPost(user, tid, at, deleted) {
  seq++;
  return Number(db.prepare(
    `INSERT INTO posts (topic_id,user_id,user_name,floor,body,created_at,deleted_at)
     VALUES (?,0,?,?,?,?,?)`
  ).run(tid, user, 2 + seq, '内容 ' + seq, at, deleted ? at : 0).lastInsertRowid);
}

console.log('\n【1】东八区日切（固定时间戳，不用 Date.now）');
/* 北京 11-25 00:30 已经算"今天"；它对应的 UTC 是 11-24 16:30 —— 用 UTC 判会算成昨天 */
ok('北京 11-25 00:30 的日界是 11-25 00:00',
  T.full(T.dayStart(Math.floor(Date.UTC(2026, 10, 24, 16, 30) / 1000))) === '2026-11-25 00:00');
ok('北京 11-25 23:59 的日界仍是 11-25 00:00',
  T.full(T.dayStart(Math.floor(Date.UTC(2026, 10, 25, 15, 59) / 1000))) === '2026-11-25 00:00');
ok('北京 11-26 00:01 的日界是 11-26 00:00',
  T.full(T.dayStart(Math.floor(Date.UTC(2026, 10, 25, 16, 1) / 1000))) === '2026-11-26 00:00');

console.log('\n【2】今天 / 昨天 / 更早');
/* 北京 11-25 10:00 = UTC 02:00（今天） */
const todayA = mkTopic('u_today', Math.floor(Date.UTC(2026, 10, 25, 2, 0) / 1000));
/* 北京 11-24 23:00 = UTC 15:00（昨天）—— 差 11 小时，用 86400 粗算能过、
   用"UTC 日"会算成今天，这个点就是用来抓那两种错的 */
const ydayA = mkTopic('u_yday', Math.floor(Date.UTC(2026, 10, 24, 15, 0) / 1000));
/* 北京 11-25 00:30（今天，但 UTC 还是 11-24） */
const todayB = mkTopic('u_today2', Math.floor(Date.UTC(2026, 10, 24, 16, 30) / 1000));

mkPost('u_replier', todayA, Math.floor(Date.UTC(2026, 10, 25, 3, 0) / 1000));
mkPost('u_replier', ydayA, Math.floor(Date.UTC(2026, 10, 24, 15, 30) / 1000));
db.prepare('INSERT INTO likes (user_name, post_id, created_at) VALUES (?,?,?)')
  .run('u_liker', 1, Math.floor(Date.UTC(2026, 10, 25, 4, 0) / 1000));

const s = B.stats(NOW);
ok('今日新主题 = 2（北京时间今天发的两条，含 UTC 还是昨天的 00:30 那条）', s.todayTopics === 2, s.todayTopics);
ok('今日新回复 = 1（昨天那条回复不算）', s.todayPosts === 1, s.todayPosts);
/* 发帖 2 人（u_today / u_today2）+ 回帖 1 人 + 点赞 1 人 = 4 个不同的人 */
ok('今日活跃人数 = 4（发帖 2 人 + 回帖 1 人 + 点赞 1 人，按人去重）',
  s.todayActive === 4, s.todayActive);
ok('今日点赞计入活跃（u_liker）', s.todayLikes === 1, s.todayLikes);
ok('series 是 7 个点', s.series.length === 7, s.series.length);
ok('最后一天是今天，且标了 isToday', s.series[6].isToday === true, s.series[6]);
ok('第一天的标签是 6 天前（11-19）', s.series[0].label === '11-19', s.series[0].label);
ok('今天那个点 = 4 人', s.series[6].active === 4, s.series[6]);
/* ★ 这条是防"两处口径各写一份"的：卡上的"今日活跃"和折线最后一点必须是同一个数，
   否则同一屏上两个数字打架，看板立刻失去信任。 */
ok('★ 折线最后一点 = 今日活跃人数（同一口径）',
  s.series[6].active === s.todayActive, [s.series[6].active, s.todayActive]);
ok('昨天那个点 = 2 人（发帖 1 + 回帖 1）', s.series[5].active === 2, s.series[5]);
ok('昨天那个点不含今天的人（不串日）', s.series[5].active !== s.series[6].active);
ok('weekActive = 7 天合计', s.weekActive === 4 + 2, s.weekActive);

console.log('\n【3】零回复的判据');
const fresh = mkTopic('u_fresh', NOW - 2 * HOUR);                 // 2 小时，不到 24h
const oldNoReply = mkTopic('u_sad', NOW - 25 * HOUR);            // 25 小时没人回
const oldReplied = mkTopic('u_ok', NOW - 25 * HOUR);
mkPost('u_helper', oldReplied, NOW - 20 * HOUR);                 // 有人回
const oldDeletedReply = mkTopic('u_sad2', NOW - 30 * HOUR);
mkPost('u_helper', oldDeletedReply, NOW - 29 * HOUR, true);      // 回复被删了
const gone = mkTopic('u_gone', NOW - 25 * HOUR, { deleted: true });   // 整帖被删

const s2 = B.stats(NOW);
ok('刚发不到 24 小时的不算零回复', s2.zeroReply >= 1);           // fresh 不在其中
const orphans = B.orphanList(50, NOW).map(r => r.id);
ok('25 小时没人回的算', orphans.includes(oldNoReply), orphans);
ok('有人回过的不算', !orphans.includes(oldReplied), orphans);
ok('不到 24 小时的不算（还没到该捞的时候）', !orphans.includes(fresh), orphans);
ok('回复被删了 → 算回"没人回"', orphans.includes(oldDeletedReply), orphans);
ok('整帖被删的不出现', !orphans.includes(gone), orphans);
ok('★ 卡上的数字 = 列表条数（同一套判据）', s2.zeroReply === orphans.length, [s2.zeroReply, orphans.length]);
ok('列表按发布时间正序（等得最久的在最前）',
  (() => { const l = B.orphanList(50, NOW); return l.length < 2 || l[0].created_at <= l[1].created_at; })(),
  B.orphanList(50, NOW).map(r => r.created_at));
ok('列表带出版块与作者（后台要显示，不然认不出是哪条）',
  (() => { const l = B.orphanList(1, NOW)[0]; return l && l.cat_name && l.user_name; })());

console.log('\n【4】折线');
const svg = B.sparkline(B.stats(NOW).series);
ok('有数据时画出 path', /<svg/.test(svg) && /<path/.test(svg), svg.slice(0, 60));
ok('有 7 个日期标签', (svg.match(/<text/g) || []).length === 7, (svg.match(/<text/g) || []).length);
ok('每个点都在 viewBox 内（不出现负坐标）', !/(cy|y)="-\d/.test(svg), svg.slice(0, 120));
ok('有 aria-label（屏幕阅读器读得出这 7 天）', /aria-label="近 7 天/.test(svg));

db.exec('DELETE FROM posts; DELETE FROM topics; DELETE FROM likes;');
const empty = B.stats(NOW);
ok('全 0 时不画平线，直接说没人发帖',
  /没有人发帖/.test(B.sparkline(empty.series)) && !/<path/.test(B.sparkline(empty.series)),
  B.sparkline(empty.series));
ok('全 0 时 zeroReply = 0', empty.zeroReply === 0, empty.zeroReply);
ok('空库不抛错', empty.series.length === 7 && empty.todayTopics === 0);

try { db.close(); } catch (e) {}
for (const f of [TMP, TMP + '-wal', TMP + '-shm']) { try { fs.unlinkSync(f); } catch (e) {} }
console.log('\n' + (fail ? '❌ 失败 ' + fail + ' 条' : '✅ 全部通过') + `（${pass} 通过 / ${fail} 失败）`);
process.exit(fail ? 1 : 0);

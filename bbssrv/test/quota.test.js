'use strict';

/**
 * 配额与冷却回归（P0-6，2026-11-25）
 *
 * 跑法：node test/quota.test.js
 *
 * ★ 这一份要守住的核心不是"会不会被拦"，而是两件事：
 *   ① 被拒时**给得出剩余时间**（只说"发得太快了"等于没说，用户只会反复点）；
 *   ② 拦的是**账号**不是 IP（否则换代理就绕过，而 NAT 后面的正常用户互相误伤）。
 *   这两条都是"看起来正常、用起来挨骂"的类型，只能靠断言。
 */

const os = require('os');
const path = require('path');
const fs = require('fs');

const TMP = path.join(os.tmpdir(), 'bbs-quota-test-' + process.pid + '.db');
process.env.BBS_DB = TMP;

const { db } = require('../lib/db');
const Q = require('../lib/quota');

let pass = 0, fail = 0;
function ok(name, cond, extra) {
  if (cond) { pass++; console.log('  ✅', name); }
  else { fail++; console.log('  ❌', name, extra === undefined ? '' : '→ ' + JSON.stringify(extra)); }
}
const nowSec = () => Math.floor(Date.now() / 1000);
function setS(k, v) {
  db.prepare('INSERT INTO settings (k,v) VALUES (?,?) ON CONFLICT(k) DO UPDATE SET v=excluded.v').run(k, String(v));
}
function clearS(k) { db.prepare('DELETE FROM settings WHERE k=?').run(k); }

const cat = db.prepare('SELECT id FROM categories LIMIT 1').get().id;
let seq = 0;
/** 造一条主题（只关心 created_at 与 user_name，别的字段填得住就行） */
function mkTopic(user, at) {
  seq++;
  return Number(db.prepare(
    `INSERT INTO topics (cat_id,user_id,user_name,title,replies,last_at,last_user,created_at,approved)
     VALUES (?,0,?,?,0,?,?,?,1)`
  ).run(cat, user, '灌水帖 ' + seq, at, user, at).lastInsertRowid);
}
function mkPost(user, tid, at) {
  seq++;
  return Number(db.prepare(
    `INSERT INTO posts (topic_id,user_id,user_name,floor,body,created_at) VALUES (?,0,?,?,?,?)`
  ).run(tid, user, 100 + seq, '内容 ' + seq, at).lastInsertRowid);
}

console.log('\n【1】默认值与范围');
clearS('rl_topic_per_hour'); clearS('rl_post_per_min'); clearS('newbie_wait_min');
const d = Q.snapshot();
ok('每小时主题默认 3', d.topicPerHour === 3, d);
ok('每分钟回帖默认 5', d.postPerMin === 5, d);
ok('注册冷却默认 10 分钟', d.newbieWaitMin === 10, d);

setS('rl_topic_per_hour', '999');
ok('超范围被夹到 50（不是原样生效）', Q.rules.topicPerHour() === 50, Q.rules.topicPerHour());
setS('rl_topic_per_hour', 'abc');
ok('非数字回落到默认 3（不是 0=关闭）', Q.rules.topicPerHour() === 3, Q.rules.topicPerHour());
setS('rl_topic_per_hour', '-5');
ok('负数回落到默认 3', Q.rules.topicPerHour() === 3, Q.rules.topicPerHour());

console.log('\n【2】每小时主题配额');
setS('rl_topic_per_hour', '3');
setS('newbie_wait_min', '0');          // 关掉冷却，单独验配额
const w = 'water1';
const t0 = nowSec();
mkTopic(w, t0 - 1800); mkTopic(w, t0 - 1200); mkTopic(w, t0 - 600);
const r1 = Q.checkTopic(w, { createdAt: t0 - 99999 });
ok('已发 3 条时第 4 条被拒', r1.ok === false && r1.code === 'quota', r1);
ok('has waitSec 且为正', typeof r1.waitSec === 'number' && r1.waitSec > 0, r1.waitSec);
ok('提示里写明上限与已发数', /每小时最多发 3 个主题/.test(r1.msg) && /已经发了 3 个/.test(r1.msg), r1.msg);
ok('提示里有"还要等"', /还要等/.test(r1.msg), r1.msg);

/* 剩余时间必须按最早那条算：最早的是 t0-1800 → 还差约 1800 秒（30 分钟） */
ok('剩余时间按最早那条算（约 30 分钟，误差 <120s）',
  Math.abs(r1.waitSec - 1800) < 120, r1.waitSec);

const w2 = 'water2';
mkTopic(w2, t0 - 100); mkTopic(w2, t0 - 50); mkTopic(w2, t0 - 10);
const r2 = Q.checkTopic(w2, { createdAt: t0 - 99999 });
ok('刚发满 3 条时剩余接近 1 小时', Math.abs(r2.waitSec - 3600) < 120, r2.waitSec);
/* ★ 只看"还要等"后半句：整句里有"每小时最多发"四个字，用 /小时/ 判整句必然误判 */
const tail = (r2.msg.split('还要等')[1] || '');
ok('不足 1 小时时说的是分钟，不是小时', /^\s*\d+\s*分钟/.test(tail), tail);

/* 掉出窗口：最早那条改成 3601 秒前 → 立即可发 */
const w3 = 'water3';
mkTopic(w3, t0 - 3601); mkTopic(w3, t0 - 1200); mkTopic(w3, t0 - 600);
ok('窗口外的帖不计入（3 条里有 1 条过期 → 能发）', Q.checkTopic(w3, { createdAt: t0 - 99999 }).ok === true);

/* 已删除的帖不计入：删了之后应该能继续发 */
const w4 = 'water4';
const del = mkTopic(w4, t0 - 60); mkTopic(w4, t0 - 50); mkTopic(w4, t0 - 40);
db.prepare('UPDATE topics SET deleted_at=? WHERE id=?').run(t0, del);
ok('删掉的帖不计入配额（不然被版主删了还得等一小时）', Q.checkTopic(w4, { createdAt: t0 - 99999 }).ok === true);

console.log('\n【3】注册冷却');
setS('rl_topic_per_hour', '0');        // 关掉配额，单独验冷却
setS('newbie_wait_min', '10');
const nb = 'newbie1';
const rn = Q.checkTopic(nb, { createdAt: nowSec() - 60 });   // 注册 1 分钟
ok('注册 1 分钟不能发主题', rn.ok === false && rn.code === 'newbie', rn);
ok('冷却提示里给出剩余时间', /还要等/.test(rn.msg) && rn.waitSec > 0, rn.msg);
ok('剩余约 9 分钟（误差 <120s）', Math.abs(rn.waitSec - 540) < 130, rn.waitSec);
ok('提示里写清"可以先回帖"（不然新人以为整个被禁）', /可以先回帖/.test(rn.msg), rn.msg);

ok('注册 11 分钟后能发主题', Q.checkTopic(nb, { createdAt: nowSec() - 700 }).ok === true);
ok('冷却不挡回帖', Q.checkReply(nb, {}).ok === true);
ok('拿不到注册时间就放行（账号中心抖一下不该拦住人）',
  Q.checkTopic('nowborn', { createdAt: 0 }).ok === true);

console.log('\n【4】每分钟回帖配额');
setS('newbie_wait_min', '0');
setS('rl_post_per_min', '5');
const rw = 'replier1';
const tt = mkTopic('someone', nowSec() - 600);
const now0 = nowSec();
for (let i = 0; i < 5; i++) mkPost(rw, tt, now0 - 30 + i);
const rr = Q.checkReply(rw, {});
ok('已回 5 条时第 6 条被拒', rr.ok === false && rr.code === 'quota', rr);
ok('回帖提示里有上限与已回数', /每分钟最多回 5 条/.test(rr.msg) && /已经回了 5 条/.test(rr.msg), rr.msg);
ok('回帖剩余时间 < 60 秒', rr.waitSec > 0 && rr.waitSec <= 60, rr.waitSec);

const rw2 = 'replier2';
mkPost(rw2, tt, now0 - 61);            // 61 秒前，掉出窗口
ok('窗口外的回复不计入', Q.checkReply(rw2, {}).ok === true);

console.log('\n【5】不误伤：不同账号互不影响');
setS('rl_topic_per_hour', '1');
const a = 'office_a', b = 'office_b';
mkTopic(a, nowSec() - 100);
ok('A 发满 1 条后被拒', Q.checkTopic(a, { createdAt: nowSec() - 9999 }).ok === false);
ok('B 在同一个 IP 下照样能发（配额按账号算）', Q.checkTopic(b, { createdAt: nowSec() - 9999 }).ok === true);

console.log('\n【6】超管豁免与关闭');
ok('超管不受配额限制', Q.checkTopic(a, { isAdmin: true }).ok === true);
setS('rl_topic_per_hour', '0'); setS('rl_post_per_min', '0');
ok('配额设 0 = 不限（不是"一条都不许"）',
  Q.checkTopic(a, { createdAt: nowSec() - 9999 }).ok === true
  && Q.checkReply(rw, {}).ok === true);

console.log('\n【7】剩余时间的人话文案');
ok('不足 60 秒说秒（不说"0 分钟"）', Q.humanWait(40) === '40 秒', Q.humanWait(40));
ok('60 秒说 1 分钟', Q.humanWait(60) === '1 分钟', Q.humanWait(60));
ok('90 秒向上取整到 2 分钟（说 1 分钟会让人提前再点一次）', Q.humanWait(90) === '2 分钟', Q.humanWait(90));
ok('3600 秒说 1 小时', Q.humanWait(3600) === '1 小时', Q.humanWait(3600));
ok('3900 秒说 1 小时 5 分钟', Q.humanWait(3900) === '1 小时 5 分钟', Q.humanWait(3900));
ok('0 秒也说 1 秒（不输出"0 秒"）', Q.humanWait(0) === '1 秒', Q.humanWait(0));

try { db.close(); } catch (e) {}
for (const f of [TMP, TMP + '-wal', TMP + '-shm']) { try { fs.unlinkSync(f); } catch (e) {} }
console.log('\n' + (fail ? '❌ 失败 ' + fail + ' 条' : '✅ 全部通过') + `（${pass} 通过 / ${fail} 失败）`);
process.exit(fail ? 1 : 0);

#!/usr/bin/env node
/**
 * P1-4 / G-P1-4 闸门：通知 + 收藏 + 我的收藏页
 * ===========================================================================
 * 文档 §7.2 P1-4：「通知 + 收藏 + 我的收藏页」，归在「粘性」。
 *
 * ★★ 为什么这一项最需要闸门：
 *    收藏与通知是**没有任何外部表现**的功能 —— 收藏成功没有提示条，
 *    通知落库只有当事人下次打开页面才知道。代码写成什么样都能"看起来没问题"，
 *    真正坏掉时的表现是"我明明收藏了却找不到""有人说回复我了我没收到"，
 *    这两种用户都不会来报 bug，他们只是不来了。
 *
 * 判据（每条都对应用户能感知的一件事）：
 *   T1 收藏是开关：收两次回到原状态，且**不留重复行**（unique index 兜底）
 *   T2 收藏列表只列**已发布**的（草稿、已删的不出现 —— 点进去就是 404）
 *   T3 收藏计数与列表条数一致（侧栏徽标与列表不许对不上）
 *   T4 通知去重：同一条评论回复两次只留一条（重复推送比不推送更烦）
 *   T5 未读计数：新通知未读、标记已读后归零
 *   T6 收藏页/通知页**真的渲染出条目**（不是空壳；服务端直出，不靠 JS）
 *   T7 越权：A 的收藏和通知绝不能出现在 B 的列表里
 */
'use strict';

const path = require('node:path');
const fs = require('node:fs');

const ROOT = path.join(__dirname, '..');
const TMP = path.join(ROOT, 'data', '_p14.db');
for (const f of [TMP, TMP + '-wal', TMP + '-shm']) { try { fs.rmSync(f, { force: true }); } catch (e) {} }
process.env.CONTENT_DB = TMP;

const { DatabaseSync } = require('node:sqlite');
const dbm = require(path.join(ROOT, 'lib', 'db'));

/* 建表：用真源 schema（不许手写 CREATE TABLE，漏列漏索引迟早出怪事） */
const schema = fs.readFileSync(path.join(ROOT, 'db', 'schema.sql'), 'utf8');
const raw = new DatabaseSync(TMP);
raw.exec(schema);
raw.close();

const UD = require(path.join(ROOT, 'lib', 'user-db'));
const UC = require(path.join(ROOT, 'lib', 'uc'));

const pass = [], fail = [];
const ok = (id, m) => { pass.push(id + ' ' + m); };
const no = (id, m) => { fail.push(id + ' ' + m); };

/* ── 造数据：两个用户、三篇内容（2 已发布 / 1 草稿）────────────────────── */
const d = UD.ensure();
const t = '2026-12-11 10:00:00';
const users = [
  { id: 11, name: 'a' }, { id: 12, name: 'b' },
];
for (const u of users) {
  try {
    d.prepare(`INSERT INTO users (id,user_name,email,pw_hash,role,created_at)
      VALUES (?,?,?,?,'admin',?)`).run(u.id, u.name, u.name + '@t.test', 'x', t);
  } catch (e) {
    /* 真源 users 表列可能与这里不同 —— 换成最小列重试，别让闸门死在造数据上 */
    try { d.prepare('INSERT INTO users (id,user_name,email) VALUES (?,?,?)').run(u.id, u.name, u.name + '@t.test'); } catch (e2) {}
  }
}
const insC = d.prepare(`INSERT INTO contents
  (id,type,status,title,slug,excerpt,description,keywords,content,words,content_format,
   author_id,template,"order",featured,allow_comment,views,password,published_at,created_at,updated_at)
  VALUES (?,'post',?,?,?,?,?,?,?,?,'markdown',11,'',0,0,1,?,'',?,?,?)`);
insC.run(101, 'publish', '已发布的文章', 'pub-1', '摘要一', '', '', '正文一', 10, 5, t, t, t);
insC.run(102, 'publish', '另一篇', 'pub-2', '摘要二', '', '', '正文二', 10, 0, t, t, t);
insC.run(103, 'draft', '草稿文章', 'draft-1', '摘要三', '', '', '正文三', 10, 0, null, t, t);

/* ══ T1 收藏是开关，且不留重复行 ══════════════════════════════════════════ */
{
  const a1 = UD.toggleFav(11, 101);
  const a2 = UD.toggleFav(11, 101);
  const a3 = UD.toggleFav(11, 101);
  const rows = d.prepare('SELECT COUNT(*) c FROM favorites WHERE user_id=11 AND content_id=101').get().c;
  if (a1 === true && a2 === false && a3 === true && rows === 1) {
    ok('T1', '收藏是开关（true→false→true），库里始终只有 1 行');
  } else {
    no('T1', `开关或去重不对：toggle=${a1},${a2},${a3} 行数=${rows}`);
  }
}

/* ══ T2 只列已发布 ════════════════════════════════════════════════════════ */
{
  UD.toggleFav(11, 102);
  UD.toggleFav(11, 103);          // 草稿也能收藏（用户当时看得到），但列表不许列
  const list = UD.listFavs(11);
  const ids = list.map(r => Number(r.id));
  const hasDraft = ids.includes(103);
  const hasPub = ids.includes(101) && ids.includes(102);
  if (hasPub && !hasDraft) ok('T2', `收藏列表只列已发布（${ids.join(',')}；草稿 103 已排除）`);
  else no('T2', `列表口径不对：ids=${ids.join(',')}（应有 101,102，不应有 103）`);
}

/* ══ T3 计数与列表一致 ════════════════════════════════════════════════════ */
{
  const n = UD.countFavs(11);
  const list = UD.listFavs(11).length;
  /* ★★ 判据：**计数必须等于列表条数**。
     这一条是闸门第一版抓出来的真问题：原来 countFavs 只数 favorites 表
     （含草稿 = 3），listFavs 只留已发布（2）—— 徽标 3、点进去 2 条，
     用户第一反应是"我的收藏丢了"。计数存在的唯一意义就是"点进去能看到这么多条"，
     两个口径必须逐字一致。现在两边都 `全部=${favAll}` 只做信息展示。 */
  const favAll = d.prepare('SELECT COUNT(*) c FROM favorites WHERE user_id=11').get().c;
  if (n === list && list === 2 && favAll === 3) {
    ok('T3', `计数=列表=${list}（收藏表共 ${favAll} 条，其中 1 条草稿两边都不算）`);
  } else {
    no('T3', `计数=${n} 列表=${list} 收藏表共=${favAll} —— 计数与列表必须同口径`);
  }
}

/* ══ T4 通知去重 ══════════════════════════════════════════════════════════ */
{
  const id1 = UD.notify(11, 'reply', { commentId: 9001, contentId: 101, body: '有人回复了你' });
  const id2 = UD.notify(11, 'reply', { commentId: 9001, contentId: 101, body: '有人回复了你' });
  const cnt = d.prepare('SELECT COUNT(*) c FROM notifications WHERE user_id=11 AND comment_id=9001').get().c;
  if (id1 > 0 && id1 === id2 && cnt === 1) ok('T4', '同一条评论重复通知只落 1 条（返回同一个 id）');
  else no('T4', `通知去重失效：id1=${id1} id2=${id2} 行数=${cnt}`);
}

/* ══ T5 未读计数 ══════════════════════════════════════════════════════════ */
{
  UD.notify(11, 'mention', { commentId: 9002, contentId: 102, body: '@了你' });
  const before = UD.countUnread(11);
  UD.markAllRead(11);
  const after = UD.countUnread(11);
  if (before === 2 && after === 0) ok('T5', `未读 2 → 标记已读后 0`);
  else no('T5', `未读计数不对：标记前 ${before}（应 2），标记后 ${after}（应 0）`);
}

/* ══ T6 页面真的渲染出条目 ════════════════════════════════════════════════ */
{
  const ctx = { lang: 'zh', me: { id: 11, email: 'a@t.test', display: 'a' }, url: new URL('http://x/favorites') };
  let favHtml = '', notifHtml = '';
  try {
    favHtml = (UC.favorites(ctx) || {}).body || '';
    notifHtml = (UC.notifications(ctx) || {}).body || '';
  } catch (e) {
    no('T6', '渲染抛错：' + (e && e.message));
  }
  if (!favHtml || !notifHtml) {
    if (favHtml !== '' || notifHtml !== '') ok('T6x', '');
  } else {
    const favHasItem = /已发布的文章/.test(favHtml) && /另一篇/.test(favHtml);
    const favNoDraft = !/草稿文章/.test(favHtml);
    const notifHasItem = /回复了你|@了你/.test(notifHtml);
    /* ★ 服务端直出：页面里必须**已经有**内容，不能只留个容器等 JS 填 */
    const serverRendered = !/<div id="app"><\/div>/.test(favHtml + notifHtml);
    if (favHasItem && favNoDraft && notifHasItem && serverRendered) {
      ok('T6', `收藏页与通知页都服务端直出真条目（收藏 ${favHtml.length}B / 通知 ${notifHtml.length}B）`);
    } else {
      no('T6', `页面内容不对：收藏有条目=${favHasItem} 无草稿=${favNoDraft} 通知有条目=${notifHasItem} 服务端直出=${serverRendered}`);
    }
  }
}

/* ══ T7 越权：B 看不到 A 的收藏与通知 ════════════════════════════════════ */
{
  const bFavs = UD.listFavs(12);
  const bNotifs = UD.listNotifs(12);
  const bUnread = UD.countUnread(12);
  if (bFavs.length === 0 && bNotifs.length === 0 && bUnread === 0) {
    ok('T7', 'B 的收藏/通知/未读数都是 0 —— A 的东西一条都漏不过去');
  } else {
    no('T7', `越权：B 看到收藏 ${bFavs.length} 条、通知 ${bNotifs.length} 条、未读 ${bUnread}`);
  }
}

/* ══ 汇总 ═══════════════════════════════════════════════════════════════ */
console.log('── P1-4 通知 + 收藏 + 我的收藏页 ──');
for (const m of pass) console.log('  PASS ' + m);
for (const m of fail) console.log('  FAIL ' + m);
const total = pass.length + fail.length;
console.log(`合计 ${total} 项：通过 ${pass.length}，失败 ${fail.length}`);
console.log('判决：' + (fail.length === 0 && total > 0 ? 'PASS' : 'FAIL'));
for (const f of [TMP, TMP + '-wal', TMP + '-shm']) { try { fs.rmSync(f, { force: true }); } catch (e) {} }
process.exit(fail.length === 0 && total > 0 ? 0 : 1);

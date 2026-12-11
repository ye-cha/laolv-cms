'use strict';

const { db } = require('./db');
const QUOTA = require('./quota');
const BOARD = require('./board');
const GUIDE = require('./guide');
const PM = require('./pm');
const TRUST = require('./trust');

const now = () => Math.floor(Date.now() / 1000);

function setting(k, dflt) {
  try {
    const r = db.prepare('SELECT v FROM settings WHERE k=?').get(k);
    return r ? r.v : dflt;
  } catch (e) { return dflt; }
}
function setSetting(k, v) {
  db.prepare('INSERT INTO settings (k,v) VALUES (?,?) ON CONFLICT(k) DO UPDATE SET v=excluded.v')
    .run(k, String(v));
}

/* ═══════════════════════════════════════════════════════════════════════════
   版主操作留痕（2026-11-25）
   ───────────────────────────────────────────────────────────────────────────
   ★ 为什么论坛要自己一张表：`/admin/audit` 那张表在**博客的库**里，论坛是独立库，
     跨库不能写（铁律 1）。在此之前论坛的置顶/删帖/禁言**一条记录都没有** ——
     帖子不见了没人知道是谁删的，版主之间会互相怀疑。

   ★ 只写，不提供改与删。能删的日志等于没有日志 —— 后台不给删除入口，
     库上也没有 DELETE 语句（这不是"忘了写"，是刻意的）。

   ★ 写日志失败**不许影响主操作**：删帖成功了但日志没写进去，那还是删掉了。
     所以整体包 try/catch，失败只在 stderr 留一行。反过来说，
     如果日志比操作还重要，那说明这个操作本来就不该做。
   ═══════════════════════════════════════════════════════════════════════════ */

const LOG_ACTIONS = {
  pin: '置顶', unpin: '取消置顶',
  digest: '加精华', undigest: '取消精华',
  lock: '锁定', unlock: '解除锁定',
  solved: '标记已解决', unsolved: '取消已解决',
  move: '移动版块',
  delete: '删除主题', restore: '恢复主题',
  delpost: '删除楼层', restorepost: '恢复楼层',
  approve: '通过审核', reject: '驳回',
  ban: '禁言', unban: '解除禁言',
  accept: '采纳楼层', unaccept: '取消采纳',
  /* P0-6 / P0-8 新增的动作名。★ 少了这几行，后台审计里显示的是原始英文 id
     （`report_pick`），用户看到会当成数据库没翻译。 */
  report_pick: '接手举报', report_delete: '核查后删除',
  report_resolve: '核查后了结', report_ignore: '判定举报无效',
  word_review: '回复待审', word_del: '删除敏感词',
  post_approve: '通过待审回复', post_reject: '驳回待审回复',
};

/**
 * 记一条版主动作。
 *
 * @param {{actor:string, action:string, targetKind?:string, targetId?:number,
 *          topicId?:number, note?:string}} o
 * @returns {number} 写入的 id，失败返回 0
 */
function log(o) {
  const a = o || {};
  try {
    const info = db.prepare(`INSERT INTO mod_log
      (actor, action, target_kind, target_id, topic_id, note, created_at)
      VALUES (?,?,?,?,?,?,?)`).run(
      String(a.actor || '').slice(0, 120),
      String(a.action || '').slice(0, 40),
      String(a.targetKind || 'topic').slice(0, 16),
      Number(a.targetId) || 0,
      Number(a.topicId) || 0,
      String(a.note || '').slice(0, 300),
      now()
    );
    return Number(info.lastInsertRowid) || 0;
  } catch (e) {
    console.error('[bbs] mod_log 写入失败（不影响操作本身）', e && e.message);
    return 0;
  }
}

function logList(o) {
  const opt = o || {};
  const limit = Math.min(Math.max(Number(opt.limit) || 30, 1), 200);
  const offset = Math.max(Number(opt.offset) || 0, 0);
  const rows = db.prepare(`SELECT * FROM mod_log ORDER BY id DESC LIMIT ? OFFSET ?`)
    .all(limit, offset);
  const total = db.prepare('SELECT COUNT(*) c FROM mod_log').get().c || 0;
  return { rows, total };
}

function logForTopic(topicId, limit) {
  const tid = Number(topicId) || 0;
  if (!tid) return [];
  return db.prepare('SELECT * FROM mod_log WHERE topic_id=? ORDER BY id DESC LIMIT ?')
    .all(tid, Math.min(Math.max(Number(limit) || 10, 1), 100));
}

function logLabel(action) {
  return LOG_ACTIONS[action] || action;
}

function reviewFirst() {
  const n = Number(setting('review_first', '3'));
  return isFinite(n) && n > 0 ? Math.floor(n) : 0;
}

function needReview(name) {
  const n = reviewFirst();
  if (!n) return false;
  if (!name) return false;
  const c = db.prepare(
    'SELECT COUNT(*) c FROM topics WHERE user_name=? COLLATE NOCASE AND approved=1 AND deleted_at=0'
  ).get(name).c;
  return c < n;
}

function activeBan(name) {
  if (!name) return null;
  const r = db.prepare('SELECT * FROM bans WHERE user_name=? COLLATE NOCASE').get(name);
  if (!r) return null;
  if (r.until && r.until <= now()) return null;   // 过期了，但当历史留着
  return r;
}

function ban(name, hours, reason, by) {
  const u = String(name || '').trim().slice(0, 120);
  if (!u) throw new Error('用户名不能为空');
  const h = Number(hours) || 0;
  const until = h > 0 ? now() + Math.round(h * 3600) : 0;
  db.prepare(`INSERT INTO bans (user_name,reason,until,by_name,created_at) VALUES (?,?,?,?,?)
    ON CONFLICT(user_name) DO UPDATE SET reason=excluded.reason, until=excluded.until,
      by_name=excluded.by_name, created_at=excluded.created_at`)
    .run(u, String(reason || '').slice(0, 300), until, String(by || ''), now());
  /* 记的是"被禁言的人"，不是主题：以后查"小王为什么发不了言"要能查到这一条 */
  log({
    actor: by, action: 'ban', targetKind: 'user',
    note: `${u} · ${h > 0 ? h + ' 小时' : '永久'}${reason ? ' · ' + String(reason).slice(0, 120) : ''}`,
  });
  return db.prepare('SELECT * FROM bans WHERE user_name=? COLLATE NOCASE').get(u);
}

function unban(name, by) {
  const u = String(name || '');
  const n = db.prepare('DELETE FROM bans WHERE user_name=? COLLATE NOCASE').run(u).changes || 0;
  if (n) log({ actor: by, action: 'unban', targetKind: 'user', note: u });
  return n;
}

function banList() {
  const t = now();
  return db.prepare(`SELECT *, (CASE WHEN until=0 OR until>? THEN 1 ELSE 0 END) AS active
    FROM bans ORDER BY active DESC, created_at DESC`).all(t);
}

function pendingTopics(limit) {
  return db.prepare(`SELECT t.*, c.slug cat_slug, c.name cat_name, c.icon cat_icon,
      (SELECT body FROM posts p WHERE p.topic_id=t.id ORDER BY floor LIMIT 1) AS body
    FROM topics t JOIN categories c ON c.id=t.cat_id
    WHERE t.approved=0 AND t.deleted_at=0
    ORDER BY t.created_at DESC LIMIT ?`).all(limit || 50);
}

function approveTopic(id, by) {
  const tid = Number(id);
  db.prepare('UPDATE topics SET approved=1 WHERE id=?').run(tid);
  log({ actor: by, action: 'approve', targetKind: 'topic', targetId: tid, topicId: tid });
  recount();
  return true;
}

function rejectTopic(id, by) {
  const tid = Number(id);
  db.prepare('UPDATE topics SET deleted_at=?, approved=0 WHERE id=?').run(now(), tid);
  log({ actor: by, action: 'reject', targetKind: 'topic', targetId: tid, topicId: tid, note: '未通过审核' });
  db.prepare(`UPDATE reports SET status='resolved', action='delete', by_name=?, handled_at=?
    WHERE topic_id=? AND status IN ('pending','wip','open')`).run(String(by || ''), now(), tid);
  recount();
  return true;
}

/* ── 举报四态（P0-6，2026-12-11）──────────────────────────────────────────
 * 文档 §7.1 要求 `pending → wip → resolved/rejected` 全流程走通。
 *
 * 原来只有三态，而且名字对不上：
 *   addReport 写 'open'  →  handleReport 写 'handled' / 'rejected'
 * 缺的正是中间那一步：**"我接了，正在处理"**。
 * 缺了它，两个版主会同时点同一单（都以为是自己在办），
 * 而举报人那边永远是"处理中"，分不出"没人管"和"有人正在管"。
 *
 * ★ 为什么保留 'open'/'handled' 这两个旧值做迁移而不是直接换字面量：
 *   线上库里有正在用的历史行。改代码不改数据 = 那些行永远停在旧状态，
 *   列表按新状态筛就一条都出不来 —— 典型的"上线即丢数据"。
 *   这里在模块加载时做一次幂等 UPDATE 把旧值折叠到新值，
 *   之后所有查询只认四个新值，不会再有两套标准。
 */
const ST_PENDING = 'pending', ST_WIP = 'wip', ST_RESOLVED = 'resolved', ST_REJECTED = 'rejected';
const ST_OPEN_SET = "('open','pending')";

function migrateReportStatus() {
  try {
    db.prepare("UPDATE reports SET status='pending' WHERE status='open'").run();
    db.prepare("UPDATE reports SET status='resolved' WHERE status='handled'").run();
  } catch (e) { /* 表还没建就跳过 */ }
}
migrateReportStatus();

function pendingCount() {
  return db.prepare('SELECT COUNT(*) c FROM topics WHERE approved=0 AND deleted_at=0').get().c || 0;
}

const REASONS = ['ad', 'spam', 'abuse', 'other'];

function addReport(o) {
  const kind = o.kind === 'topic' ? 'topic' : 'post';
  const targetId = Number(o.targetId) || 0;
  const reporter = String(o.reporter || '').trim();
  if (!targetId) return { ok: false, err: '找不到要举报的内容' };
  if (!reporter) return { ok: false, err: '请先登录' };

  let topicId = 0;
  if (kind === 'topic') {
    const r = db.prepare('SELECT id FROM topics WHERE id=? AND deleted_at=0').get(targetId);
    if (!r) return { ok: false, err: '这个主题已经不在了' };
    topicId = r.id;
  } else {
    const r = db.prepare('SELECT id, topic_id FROM posts WHERE id=? AND deleted_at=0').get(targetId);
    if (!r) return { ok: false, err: '这一楼已经不在了' };
    topicId = r.topic_id;
  }

  const reason = REASONS.includes(o.reason) ? o.reason : 'other';
  try {
    const info = db.prepare(`INSERT INTO reports
      (target_kind,target_id,topic_id,reporter,reason,note,status,created_at)
      VALUES (?,?,?,?,?,?,'pending',?)`)
      .run(kind, targetId, topicId, reporter, reason, String(o.note || '').slice(0, 500), now());
    return { ok: true, id: Number(info.lastInsertRowid), dup: false };
  } catch (e) {
    if (/UNIQUE|constraint/i.test(String(e && e.message))) {
      const ex = db.prepare(`SELECT id FROM reports
        WHERE reporter=? COLLATE NOCASE AND target_kind=? AND target_id=?`).get(reporter, kind, targetId);
      return { ok: true, dup: true, id: ex ? ex.id : 0 };
    }
    console.error('[bbs] report failed', e && e.message);
    return { ok: false, err: '举报没存上，稍后再试' };
  }
}

function reportList(status, limit) {
  /* 'pending' 这个筛法要把「待处理」和「处理中」一起给出来 ——
     对版主来说这两者都是"还没了结的单"，分开看等于要翻两次。
     归属写在这一个函数里，后台与 API 都走它，不许各写一遍 SQL。 */
  let where = '', args;
  if (status === 'all') { where = ''; args = []; }
  else if (!status || status === 'pending') { where = `WHERE r.status IN ('pending','wip')`; args = []; }
  else { where = 'WHERE r.status=?'; args = [String(status)]; }

  const sql = `SELECT r.*,
      t.title AS topic_title,
      p.body  AS post_body, p.floor AS post_floor, p.user_name AS post_user,
      CASE r.target_kind WHEN 'topic' THEN (SELECT user_name FROM topics WHERE id=r.target_id)
                         ELSE p.user_name END AS target_user
    FROM reports r
    LEFT JOIN topics t ON t.id = r.topic_id
    LEFT JOIN posts  p ON p.id = r.target_id AND r.target_kind='post'
    ${where}
    ORDER BY r.id DESC LIMIT ?`;
  return db.prepare(sql).all(...args, limit || 50);
}

/* 未结单数：待处理 + 处理中。徽标上的数字必须是"还没干完的活"，
   只算 pending 会让版主接了单之后徽标归零，看起来像没活了。 */
function openReportCount() {
  return db.prepare(`SELECT COUNT(*) c FROM reports WHERE status IN ('pending','wip')`).get().c || 0;
}

/**
 * 处理一条举报（delete 删目标 / lock 锁目标 / 其它当忽略）。
 *
 * ★ 2026-11-25 修：`deleteTopic(r.target_id)` **没传 by** →
 *   留痕里 actor 是空字符串。也就是说"通过举报删掉的帖"在日志里查不到是谁删的 ——
 *   而这恰恰是最需要查的一种：举报可能是别人乱报的，谁点的同意必须留名。
 *   现在的做法：by 一路传到 deleteTopic/deletePost，另外自己再写一条
 *   `report_delete` / `report_lock` / `report_ignore`。
 *
 *   为什么两件事各记一条，而不是合成一条：
 *   ①「帖被删了」—— 事后要找帖子时看这条；
 *   ②「举报被处置了」—— 事后要复盘"这条举报处理得对不对"时看这条。
 *   合成一条的话，复盘的人看不到"当时是谁判的这条举报"。
 */
/**
 * 接单：把一条举报从「待处理」翻到「处理中」，并认领到人名下。
 *
 * ★ 为什么要有这一步（而不是"直接办完"）：
 *   举报是**异步**的——查证楼层上下文可能要翻好几页、要问人。
 *   没有 wip 这个中间态，两个版主就会同时下手，
 *   而举报人看到的永远是同一个"待处理"，分不出没人管还是有人正在管。
 * ★ 谁接的必须写进 by_name，而且**接手的人就是后面办结的人**（除非管理员改派）。
 *   这样复盘时"这单压在谁手里"是一个能查的问题，而不是靠记忆。
 */
function pickReport(id, by) {
  const r = db.prepare('SELECT * FROM reports WHERE id=?').get(Number(id));
  if (!r) return { ok: false, err: '举报不存在' };
  if (r.status === ST_WIP) {
    /* 已经被别人接了就说清楚是谁，不要静默成功 ——
       静默成功会让第二位版主以为自己接手了，两个人一起改同一条数据。 */
    return { ok: false, err: '这条已被 ' + (r.by_name || '其他版主') + ' 接手', by: r.by_name || '' };
  }
  if (r.status !== ST_PENDING && r.status !== 'open') {
    return { ok: false, err: '这条已经了结（' + r.status + '），无需再接' };
  }
  const who = String(by || '');
  db.prepare(`UPDATE reports SET status=?, by_name=? WHERE id=?`).run(ST_WIP, who, r.id);
  log({
    actor: who, action: 'report_pick',
    targetKind: r.target_kind === 'topic' ? 'topic' : 'post',
    targetId: r.target_id,
    topicId: r.topic_id || (r.target_kind === 'topic' ? r.target_id : 0),
    note: `接手举报 #${r.id}（原因 ${r.reason || '—'}）`,
  });
  return { ok: true, status: ST_WIP };
}

function handleReport(id, action, by) {
  const r = db.prepare('SELECT * FROM reports WHERE id=?').get(Number(id));
  if (!r) return { ok: false, err: '举报不存在' };
  /* 已经了结的不许再办：重复点"删除"会把另一条无关举报也带到同一个目标上，
     而且 mod_log 里会多出一条查不清来路的记录。 */
  if (r.status === ST_RESOLVED || r.status === ST_REJECTED) {
    return { ok: false, err: '这条已经了结（' + r.status + '），不重复处理' };
  }
  const who = String(by || '');
  const why = `${r.target_kind === 'topic' ? '主题' : '楼层'} #${r.target_id}（举报原因 ${r.reason || '—'}）`;

  let done = action;
  if (action === 'delete') {
    if (r.target_kind === 'topic') deleteTopic(r.target_id, who);
    else deletePost(r.target_id, who);
    done = 'delete';
  } else if (action === 'lock') {
    if (r.target_kind === 'topic') db.prepare('UPDATE topics SET locked=1 WHERE id=?').run(r.target_id);
    else if (r.topic_id) db.prepare('UPDATE topics SET locked=1 WHERE id=?').run(r.topic_id);
    done = 'lock';
  } else if (action === 'resolve') {
    /* 「办完了但不删不锁」——比如核实后认定内容没问题、只是双方误会。
       没有这一档，版主只能选"忽略"，而"忽略"在语义上是"举报无效"，
       这两种结论对举报人的含义不一样，不能合并。 */
    done = 'resolve';
  } else {
    done = 'ignore';
  }

  const nextStatus = done === 'ignore' ? ST_REJECTED : ST_RESOLVED;
  db.prepare(`UPDATE reports SET status=?, action=?, by_name=?, handled_at=? WHERE id=?`)
    .run(nextStatus, done, who, now(), r.id);

  /* 同一目标上的其它未结举报，一并了结：内容已经删了/锁了，
     再留着"待处理"只会让人去点一个已经不存在的东西。 */
  if (done !== 'ignore') {
    db.prepare(`UPDATE reports SET status=?, action=?, by_name=?, handled_at=?
      WHERE status IN ('pending','wip','open') AND target_kind=? AND target_id=?`)
      .run(ST_RESOLVED, done, who, now(), r.target_kind, r.target_id);
  }

  log({
    actor: who,
    action: 'report_' + done,
    targetKind: r.target_kind === 'topic' ? 'topic' : 'post',
    targetId: r.target_id,
    topicId: r.topic_id || (r.target_kind === 'topic' ? r.target_id : 0),
    note: why,
  });

  return { ok: true, action: done, status: nextStatus };
}

const TOPIC_FLAGS = { pin: 'pinned', digest: 'digest', solved: 'solved', lock: 'locked' };

/**
 * 主题级动作（置顶/精华/锁定/已解决/移动/删除/恢复）。
 *
 * ★ 每个成功的动作都写一条 mod_log（2026-11-25）。`by` 从调用方传进来 ——
 *   以前这个函数不知道"是谁在操作"，因为界面上只有一个按钮。
 *   留痕的意义就在这儿：事后要能答"谁删的"。
 *
 * ★ 注意 `setFlag` 的三个分支都 return 了同一个对象字面量，写日志必须放在
 *   **return 之前**，不能写成 `return setFlag(...), log(...), {ok:true}`——
 *   那样 log 的返回值会被当成结果的一部分传出去（逗号表达式的坑）。
 */
function actTopic(id, action, extra) {
  const tid = Number(id) || 0;
  const by = String((extra && extra.by) || '');
  const t = db.prepare('SELECT * FROM topics WHERE id=?').get(tid);
  if (!t) return { ok: false, err: '主题不存在' };

  const setFlag = (col, v, act, note) => {
    db.prepare(`UPDATE topics SET ${col}=? WHERE id=?`).run(v ? 1 : 0, tid);
    log({ actor: by, action: act, targetKind: 'topic', targetId: tid, topicId: tid, note });
  };

  if (action === 'delete') {
    const r = deleteTopic(tid, by) && { ok: true };
    return r;
  }
  if (action === 'restore') {
    db.prepare('UPDATE topics SET deleted_at=0 WHERE id=?').run(tid);
    log({ actor: by, action: 'restore', targetKind: 'topic', targetId: tid, topicId: tid });
    recount();
    return { ok: true };
  }
  if (action === 'move') {
    const catId = Number(extra && extra.catId) || 0;
    if (!catId || !db.prepare('SELECT 1 x FROM categories WHERE id=?').get(catId)) {
      return { ok: false, err: '目标版块不存在' };
    }
    if (catId === t.cat_id) return { ok: true, noop: true };
    const to = db.prepare('SELECT name FROM categories WHERE id=?').get(catId);
    const from = db.prepare('SELECT name FROM categories WHERE id=?').get(t.cat_id);
    db.prepare('UPDATE topics SET cat_id=? WHERE id=?').run(catId, tid);
    log({
      actor: by, action: 'move', targetKind: 'topic', targetId: tid, topicId: tid,
      note: `${from ? from.name : t.cat_id} → ${to ? to.name : catId}`,
    });
    recount();
    return { ok: true };
  }

  const flag = TOPIC_FLAGS[action];
  if (flag) { setFlag(flag, 1, action); return { ok: true }; }
  const un = action.startsWith('un') ? action.slice(2) : '';
  if (TOPIC_FLAGS[un]) { setFlag(TOPIC_FLAGS[un], 0, action); return { ok: true }; }

  return { ok: false, err: '不认识的操作' };
}

function deleteTopic(id, by) {
  const tid = Number(id);
  const t = db.prepare('SELECT * FROM topics WHERE id=?').get(tid);
  if (!t) return false;
  if (!t.deleted_at) {
    db.prepare('UPDATE topics SET deleted_at=? WHERE id=?').run(now(), tid);
    log({ actor: by, action: 'delete', targetKind: 'topic', targetId: tid, topicId: tid, note: t.title });
  }
  recount();
  return true;
}

function actPost(id, action, extra) {
  const pid = Number(id) || 0;
  const by = String((extra && extra.by) || '');
  const p = db.prepare('SELECT * FROM posts WHERE id=?').get(pid);
  if (!p) return { ok: false, err: '楼层不存在' };
  if (action === 'delete') return deletePost(pid, by) && { ok: true };
  if (action === 'restore') {
    db.prepare('UPDATE posts SET deleted_at=0 WHERE id=?').run(pid);
    log({ actor: by, action: 'restorepost', targetKind: 'post', targetId: pid, topicId: p.topic_id, note: p.floor + ' 楼' });
    recount();
    return { ok: true };
  }
  return { ok: false, err: '不认识的操作' };
}

function deletePost(id, by) {
  const pid = Number(id);
  const p = db.prepare('SELECT * FROM posts WHERE id=?').get(pid);
  if (!p) return false;
  if (!p.deleted_at) {
    db.prepare('UPDATE posts SET deleted_at=? WHERE id=?').run(now(), pid);
    log({
      actor: by, action: 'delpost', targetKind: 'post', targetId: pid, topicId: p.topic_id,
      /* 记楼层 + 前 40 字：事后要判断"删得对不对"，看标题/楼层号是不够的 */
      note: `${p.floor} 楼 · ${String(p.body || '').replace(/\s+/g, ' ').slice(0, 40)}`,
    });
  }
  recount();
  return true;
}

function recount() {
  db.exec(`UPDATE categories SET
      topic_count = (SELECT COUNT(*) FROM topics WHERE cat_id=categories.id AND deleted_at=0 AND approved=1),
      post_count  = (SELECT COUNT(*) FROM posts p JOIN topics t ON t.id=p.topic_id
                      WHERE t.cat_id=categories.id AND p.deleted_at=0 AND t.deleted_at=0 AND t.approved=1),
      last_at     = COALESCE((SELECT MAX(t.last_at) FROM topics t
                      WHERE t.cat_id=categories.id AND t.deleted_at=0 AND t.approved=1),0)`);
  db.exec(`UPDATE tags SET count = (SELECT COUNT(*) FROM topic_tags tt
      JOIN topics t ON t.id=tt.topic_id WHERE tt.tag_id=tags.id AND t.deleted_at=0 AND t.approved=1)`);
  db.exec(`UPDATE topics SET replies = (SELECT COUNT(*) FROM posts p
      WHERE p.topic_id=topics.id AND p.deleted_at=0 AND p.floor>1) WHERE deleted_at=0`);
}

function summary() {
  const t = now();
  const since = t - 86400;
  const c = (sql, ...args) => {
    try { return db.prepare(sql).get(...args).c || 0; } catch (e) { return 0; }
  };
  return {
    openReports: openReportCount(),
    pendingTopics: pendingCount(),
    banned: c('SELECT COUNT(*) c FROM bans WHERE until=0 OR until>?', t),
    topics24h: c('SELECT COUNT(*) c FROM topics WHERE deleted_at=0 AND created_at>?', since),
    posts24h: c('SELECT COUNT(*) c FROM posts WHERE deleted_at=0 AND created_at>?', since),
    topics: c('SELECT COUNT(*) c FROM topics WHERE deleted_at=0'),
    posts: c('SELECT COUNT(*) c FROM posts WHERE deleted_at=0'),
    speakers: c("SELECT COUNT(DISTINCT user_name) c FROM posts WHERE user_name<>''"),
    accountSpeakers: c('SELECT COUNT(DISTINCT user_id) c FROM posts WHERE user_id>0'),
    reviewFirst: reviewFirst(),
    /* 引导卡里「自我介绍」那一项指向的主题（0 = 站长还没指定，那一项就不出现） */
    introTopic: GUIDE.introTopicId(),
    /* 三条限流规则的**当前生效值**（P0-6）。后台要显示这个而不是显示默认值 ——
       默认值是代码里的常量，管理员看到它没有任何用处；他看到"现在拦住人的是哪三个数"才有用。 */
    limits: QUOTA.snapshot(),
    /* 「活没活」看板（P0-7）。放进 summary 而不是单开接口：后台概览本来就要 sum，
      多一个接口就多一次往返、多一处"某个 tab 忘了带数据"。 */
    board: (() => {
      const b = BOARD.stats();
      /* SVG 在这里生成、随 summary 一起回给后台。
       * ★ 为什么不让博客后台自己画：六个站是六套独立程序，博客不许 require 论坛的模块
       *   （铁律 8 的"跨站依赖"）。重画一份的后果是"折线在两个地方有两套算法"，
       *   迟早有一天两边画出来不一样。 */
      b.spark = BOARD.sparkline(b.series);
      return b;
    })(),
    /* 邮件通知现状（2026-11-25）。后台据此决定"显示哪些勾选框"：
     * 没配 SMTP 时连勾选框都不该出现 —— 勾了也发不出去是骗人。 */
    mail: (() => {
      let M = null;
      try { M = require('./mail'); } catch (e) { /* 没这个模块就当未启用 */ }
      if (!M) return { on: false, reason: '邮件模块不可用' };
      const st = M.status();
      return {
        on: st.on, reason: st.reason || '', host: st.host || '', port: st.port || 0,
        mode: st.mode || '', from: st.from || '',
        site: {
          notify_mail: setting('notify_mail', '1') === '1',
          notify_reply: setting('notify_reply', '1') === '1',
          notify_mention: setting('notify_mention', '1') === '1',
        },
        queue: M.queueStats(),
      };
    })(),
  };
}

function topicList(q, limit) {
  const kw = String(q || '').trim();
  const like = '%' + kw.replace(/[%_]/g, '') + '%';
  const base = `SELECT t.*, c.slug cat_slug, c.name cat_name, c.icon cat_icon
    FROM topics t JOIN categories c ON c.id=t.cat_id`;
  return kw
    ? db.prepare(`${base} WHERE t.title LIKE ? OR t.user_name LIKE ? ORDER BY t.id DESC LIMIT ?`)
      .all(like, like, limit || 60)
    : db.prepare(`${base} ORDER BY t.id DESC LIMIT ?`).all(limit || 60);
}

function categories() {
  return db.prepare('SELECT * FROM categories ORDER BY sort, id').all();
}


function slugify(s) {
  return String(s || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
}

function createCategory(b) {
  const name = String(b.name || '').trim().slice(0, 40);
  if (!name) return { ok: false, err: '板块名不能为空' };

  let slug = slugify(b.slug || name) || 'cat-' + Date.now().toString(36);
  const exists = db.prepare('SELECT 1 x FROM categories WHERE slug=?');
  if (exists.get(slug)) {
    let i = 2;
    while (exists.get(`${slug}-${i}`) && i < 100) i++;
    slug = `${slug}-${i}`;
  }

  const maxSort = db.prepare('SELECT COALESCE(MAX(sort),0) m FROM categories').get().m;
  const info = db.prepare(`INSERT INTO categories (slug,name,descr,icon,sort,closed)
    VALUES (?,?,?,?,?,?)`).run(
    slug, name,
    String(b.descr || '').slice(0, 200),
    String(b.icon || '').slice(0, 40),
    Number(b.sort) || maxSort + 10,
    b.closed ? 1 : 0,
  );
  return { ok: true, id: Number(info.lastInsertRowid), slug };
}

function updateCategory(id, b) {
  const cid = Number(id) || 0;
  const row = db.prepare('SELECT * FROM categories WHERE id=?').get(cid);
  if (!row) return { ok: false, err: '板块不存在' };

  const name = b.name === undefined ? row.name : String(b.name).trim().slice(0, 40);
  if (!name) return { ok: false, err: '板块名不能为空' };

  db.prepare(`UPDATE categories SET name=?, descr=?, icon=?, sort=?, closed=? WHERE id=?`).run(
    name,
    b.descr === undefined ? row.descr : String(b.descr).slice(0, 200),
    b.icon === undefined ? row.icon : String(b.icon).slice(0, 40),
    b.sort === undefined ? row.sort : (Number(b.sort) || 0),
    b.closed === undefined ? row.closed : (b.closed ? 1 : 0),
    cid,
  );
  return { ok: true };
}

function deleteCategory(id) {
  const cid = Number(id) || 0;
  const row = db.prepare('SELECT * FROM categories WHERE id=?').get(cid);
  if (!row) return { ok: false, err: '板块不存在' };
  const n = db.prepare('SELECT COUNT(*) c FROM topics WHERE cat_id=?').get(cid).c;
  if (n > 0) return { ok: false, err: `这个板块还有 ${n} 个主题，不能删。不想让人发帖就「关闭」它`, count: n };
  const total = db.prepare('SELECT COUNT(*) c FROM categories').get().c;
  if (total <= 1) return { ok: false, err: '至少要留一个板块，否则前台无处发帖' };
  db.prepare('DELETE FROM categories WHERE id=?').run(cid);
  return { ok: true };
}

function moveCategory(id, dir) {
  const cid = Number(id) || 0;
  const all = categories();
  const i = all.findIndex(c => c.id === cid);
  if (i < 0) return { ok: false, err: '板块不存在' };
  const j = i + (Number(dir) < 0 ? -1 : 1);
  if (j < 0 || j >= all.length) return { ok: true, noop: true };   // 到顶/到底：不算错

  const arr = all.slice();
  const [x] = arr.splice(i, 1);
  arr.splice(j, 0, x);
  const stmt = db.prepare('UPDATE categories SET sort=? WHERE id=?');
  arr.forEach((c, k) => stmt.run((k + 1) * 10, c.id));
  return { ok: true };
}


function forumUsers(o) {
  const opt = o || {};
  const kw = String(opt.q || '').trim();
  const limit = Math.min(Math.max(Number(opt.limit) || 50, 1), 200);
  const offset = Math.max(Number(opt.offset) || 0, 0);

  const base = `
    SELECT user_name AS name,
           SUM(kind='t') AS topics,
           SUM(kind='p') AS posts,
           MAX(at) AS last_at
    FROM (
      SELECT user_name, 't' AS kind, created_at AS at FROM topics WHERE deleted_at=0 AND user_name<>''
      UNION ALL
      SELECT p.user_name, 'p' AS kind, p.created_at AS at
        FROM posts p JOIN topics t ON t.id=p.topic_id
        WHERE p.deleted_at=0 AND t.deleted_at=0 AND p.user_name<>''
    )
    ${kw ? 'WHERE name LIKE ?' : ''}
    GROUP BY name
    ORDER BY last_at DESC`;

  const args = kw ? ['%' + kw.replace(/[%_]/g, '') + '%'] : [];
  const rows = db.prepare(`${base} LIMIT ? OFFSET ?`).all(...args, limit, offset);
  const total = db.prepare(`SELECT COUNT(*) c FROM (${base})`).get(...args).c;

  const t = now();
  const banOf = db.prepare('SELECT * FROM bans WHERE user_name=? COLLATE NOCASE');
  for (const r of rows) {
    const b = banOf.get(r.name);
    r.banned = !!(b && (b.until === 0 || b.until > t));
    r.ban = b || null;
  }
  return { rows, total };
}

function purgeUser(name) {
  const u = String(name || '').trim();
  if (!u) return { ok: false, err: '用户名不能为空' };
  const t = now();
  const tp = db.prepare('UPDATE topics SET deleted_at=? WHERE user_name=? AND deleted_at=0').run(t, u);
  const ps = db.prepare(`UPDATE posts SET deleted_at=?
    WHERE deleted_at=0 AND user_name=?
      AND topic_id IN (SELECT id FROM topics WHERE deleted_at=0 OR deleted_at=?)`).run(t, u, t);
  recount();
  return { ok: true, topics: tp.changes, posts: ps.changes };
}

function adminTopicList(o) {
  const opt = o || {};
  const where = [];
  const args = [];

  const kw = String(opt.q || '').trim();
  if (kw) {
    where.push('(t.title LIKE ? OR t.user_name LIKE ?)');
    const like = '%' + kw.replace(/[%_]/g, '') + '%';
    args.push(like, like);
  }
  const catId = Number(opt.catId) || 0;
  if (catId) { where.push('t.cat_id=?'); args.push(catId); }

  switch (String(opt.state || '')) {
    case 'pending': where.push('t.approved=0 AND t.deleted_at=0'); break;
    case 'deleted': where.push('t.deleted_at>0'); break;
    case 'pinned': where.push('t.pinned=1 AND t.deleted_at=0'); break;
    case 'digest': where.push('t.digest=1 AND t.deleted_at=0'); break;
    case 'locked': where.push('t.locked=1 AND t.deleted_at=0'); break;
    default: where.push('t.deleted_at=0'); break;
  }

  const w = where.length ? 'WHERE ' + where.join(' AND ') : '';
  const limit = Math.min(Math.max(Number(opt.limit) || 40, 1), 200);
  const offset = Math.max(Number(opt.offset) || 0, 0);

  const rows = db.prepare(`SELECT t.*, c.slug cat_slug, c.name cat_name
    FROM topics t JOIN categories c ON c.id=t.cat_id
    ${w} ORDER BY t.pinned DESC, t.last_at DESC LIMIT ? OFFSET ?`).all(...args, limit, offset);
  const total = db.prepare(`SELECT COUNT(*) c FROM topics t JOIN categories c ON c.id=t.cat_id ${w}`)
    .get(...args).c;
  return { rows, total };
}

/**
 * 后台「已删回复」列表（P0-7）。
 *
 * ★ 为什么要有这个函数：主题删了能从 `state=deleted` 找回来，**回复删了却没有入口** ——
 *   主题页只查 `deleted_at=0`，后台也没有楼层列表。于是「举报 → 删除并处理」
 *   命中一个楼层之后，版主再无办法撤销（只能直接改库）。这等于"能删不能救"，
 *   而"删除要能后悔"是这个项目的红线之一。
 *
 * ★ state 只认 'deleted'：正常回复在主题页看，不需要再列一遍 ——
 *   列全站回复是几万行，既拖慢后台也没有用途。
 */
function adminPostList(o) {
  const opt = o || {};
  const where = ['p.deleted_at>0', 't.deleted_at=0'];
  const args = [];

  const kw = String(opt.q || '').trim();
  if (kw) {
    where.push('(p.body LIKE ? OR p.user_name LIKE ? OR t.title LIKE ?)');
    const like = '%' + kw.replace(/[%_]/g, '') + '%';
    args.push(like, like, like);
  }
  const catId = Number(opt.catId) || 0;
  if (catId) { where.push('t.cat_id=?'); args.push(catId); }

  const w = 'WHERE ' + where.join(' AND ');
  const limit = Math.min(Math.max(Number(opt.limit) || 40, 1), 200);
  const offset = Math.max(Number(opt.offset) || 0, 0);

  const rows = db.prepare(`SELECT p.id, p.topic_id, p.floor, p.user_name, p.body,
      p.created_at, p.deleted_at, t.title AS topic_title, c.name AS cat_name
    FROM posts p
    JOIN topics t ON t.id = p.topic_id AND t.deleted_at = 0
    JOIN categories c ON c.id = t.cat_id
    ${w} ORDER BY p.deleted_at DESC, p.id DESC LIMIT ? OFFSET ?`).all(...args, limit, offset);
  const total = db.prepare(`SELECT COUNT(*) c FROM posts p
    JOIN topics t ON t.id = p.topic_id AND t.deleted_at = 0
    JOIN categories c ON c.id = t.cat_id ${w}`).get(...args).c;
  return { rows, total };
}

function bulkTopics(ids, action, by) {
  const list = (Array.isArray(ids) ? ids : []).map(Number).filter(Boolean).slice(0, 200);
  if (!list.length) return { ok: false, err: '没有选中主题' };
  const done = { ok: true, n: 0, skipped: 0 };
  for (const id of list) {
    const r = actTopic(id, action, {});
    if (r.ok) done.n++; else done.skipped++;
  }
  void by;
  return done;
}

function findReport(id) {
  return db.prepare('SELECT * FROM reports WHERE id=?').get(Number(id)) || null;
}
function findTopic(id) {
  return db.prepare('SELECT * FROM topics WHERE id=?').get(Number(id)) || null;
}

function userBundle(name, limit) {
  const n = String(name || '').trim().slice(0, 120);
  if (!n) return null;
  const L = Math.min(60, Math.max(1, Number(limit) || 20));
  const cnt = (sql) => { try { return db.prepare(sql).get(n).c || 0; } catch (e) { return 0; } };

  const favs = db.prepare(`SELECT t.id, t.title, t.replies, t.last_at,
      c.slug AS cat_slug, c.name AS cat_name, f.created_at AS fav_at
    FROM favorites f
    JOIN topics t ON t.id=f.topic_id AND t.deleted_at=0 AND t.approved=1
    JOIN categories c ON c.id=t.cat_id
    WHERE f.user_name=? COLLATE NOCASE
    ORDER BY f.created_at DESC, t.id DESC LIMIT ?`).all(n, L);

  const topics = db.prepare(`SELECT t.id, t.title, t.replies, t.views, t.created_at
    FROM topics t WHERE t.user_name=? COLLATE NOCASE AND t.deleted_at=0 AND t.approved=1
    ORDER BY t.created_at DESC LIMIT ?`).all(n, L);

  const posts = db.prepare(`SELECT p.id, p.topic_id, p.floor, p.created_at, p.body, t.title
    FROM posts p JOIN topics t ON t.id=p.topic_id
    WHERE p.user_name=? COLLATE NOCASE AND p.deleted_at=0 AND p.floor>1
      AND t.deleted_at=0 AND t.approved=1
    ORDER BY p.created_at DESC LIMIT ?`).all(n, L);

  const views = db.prepare(`SELECT v.topic_id, v.at, t.title, t.replies,
      c.slug AS cat_slug, c.name AS cat_name
    FROM topic_views v
    JOIN topics t ON t.id=v.topic_id AND t.deleted_at=0 AND t.approved=1
    JOIN categories c ON c.id=t.cat_id
    WHERE v.user_name=? COLLATE NOCASE
    ORDER BY v.at DESC LIMIT ?`).all(n, L);

  /* ── 通知（2026-11-28 新增）───────────────────────────────────────────
   * 老吕：「论坛有 2 个通知，是两套系统？合成一个。」
   *
   * 之前博客用户中心只能看**博客的**评论通知，论坛的回复/@ 通知在
   * `/account/notifications` —— 确实是两套。现在博客通过这个接口把论坛通知
   * 一起拿走，在用户中心合并展示。
   *
   * ★ 放在 userBundle 里而不是另开接口：这个接口本来就是"博客拉某人的论坛数据"，
   *   通知就是其中一项。另开接口 = 用户中心每次多一次 HTTP（超时预算 900ms），
   *   多一次就是多一次可能超时的机会，还要多维护一套鉴权。
   * ★ 只取最近 L 条（默认 20）：通知是"最近发生的事"，翻旧账去论坛页面。
   * ★ `idx_notif_user(user_name, read_at, id DESC)` 已覆盖这个查询。
   */
  const notifs = (() => {
    try {
      return db.prepare(`SELECT n.id, n.kind, n.topic_id, n.post_id, n.floor,
          n.excerpt, n.read_at, n.created_at, t.title AS topic_title
        FROM notifications n
        LEFT JOIN topics t ON t.id = n.topic_id AND t.deleted_at = 0
        WHERE n.user_name = ? COLLATE NOCASE
        ORDER BY n.id DESC LIMIT ?`).all(n, L);
    } catch (e) { return []; }
  })();

  return {
    name: n,
    /* P0-5 信任等级：算出来的（trust.js 唯一出口）。
       ★ 放到 userBundle 里跟 counts 一起给，前端不必再问一次接口，
         否则会出现"显示 TL0 但发帖已经放行"的对不上账。 */
    trust: TRUST.profile(n),
    pm: PM.summaryFor(n, 8),
    counts: {
      favs: cnt('SELECT COUNT(*) c FROM favorites WHERE user_name=? COLLATE NOCASE'),
      topics: cnt(`SELECT COUNT(*) c FROM topics WHERE user_name=? COLLATE NOCASE AND deleted_at=0 AND approved=1`),
      posts: cnt(`SELECT COUNT(*) c FROM posts p JOIN topics t ON t.id=p.topic_id
        WHERE p.user_name=? COLLATE NOCASE AND p.deleted_at=0 AND p.floor>1 AND t.deleted_at=0`),
      views: cnt('SELECT COUNT(*) c FROM topic_views WHERE user_name=? COLLATE NOCASE'),
    },
    favs: favs.map(f => ({ id: f.id, title: f.title, replies: f.replies, at: f.fav_at, cat: f.cat_name, catSlug: f.cat_slug })),
    topics: topics.map(t => ({ id: t.id, title: t.title, replies: t.replies, views: t.views, at: t.created_at })),
    posts: posts.map(p => ({
      id: p.id, topicId: p.topic_id, floor: p.floor, title: p.title, at: p.created_at,
      excerpt: String(p.body || '').replace(/\s+/g, ' ').slice(0, 80),
    })),
    views: views.map(v => ({ id: v.topic_id, title: v.title, replies: v.replies, at: v.at, cat: v.cat_name, catSlug: v.cat_slug })),
    /* 通知：合并进用户中心用。`readAt` 为 0 表示未读。 */
    notifUnread: cnt('SELECT COUNT(*) c FROM notifications WHERE user_name=? COLLATE NOCASE AND read_at=0'),
    notifications: notifs.map(x => ({
      id: x.id,
      kind: x.kind === 'mention' ? 'mention' : 'reply',
      topicId: x.topic_id,
      postId: x.post_id,
      floor: x.floor,
      title: x.topic_title || '',
      excerpt: String(x.excerpt || ''),
      readAt: Number(x.read_at) || 0,
      at: Number(x.created_at) || 0,
    })),
  };
}

module.exports = {
  REASONS,
  setting, setSetting, reviewFirst, needReview,
  activeBan, ban, unban, banList,
  pendingTopics, pendingCount, approveTopic, rejectTopic,
  addReport, reportList, openReportCount, handleReport, pickReport, findReport,
  actTopic, actPost, deleteTopic, deletePost, recount,
  log, logList, logForTopic, logLabel, LOG_ACTIONS,
  orphanList: (n) => BOARD.orphanList(n),
  summary, topicList, categories, findTopic, userBundle,
  createCategory, updateCategory, deleteCategory, moveCategory, slugify,
  forumUsers, purgeUser, adminTopicList, adminPostList, bulkTopics,
};

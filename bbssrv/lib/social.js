'use strict';

const { db } = require('./db');

/* 邮件（2026-11-25）。
 * ★ 为什么在这里 require 而不是让 server.js 自己发：
 *   "站内通知"和"发信"是同一件事的两条通路。分开放一定会出现
 *   "通知进了列表、信没发"或者反过来 —— 而这两种不一致都要用户来投诉才会发现。
 *
 * ★ 为什么用懒加载：mail.js 也 require ./db，两个模块互相引用时
 *   顶层 require 容易拿到半初始化的 exports（拿到的是 {} 而不是函数）。
 *   第一次真要发信时再 require，那时 db 早就就绪了。 */
let _mail = null;
function mail() {
  if (_mail === null) {
    try { _mail = require('./mail'); } catch (e) { _mail = false; }
  }
  return _mail || null;
}

const MENTION_RE = /(^|[\s,，。！？!?、；;：:（）()\[\]【】"'])@([A-Za-z0-9_\u4e00-\u9fa5]{1,40})/g;

function extractMentions(text) {
  const s = String(text || '');
  const out = [];
  const seen = new Set();
  MENTION_RE.lastIndex = 0;
  let m;
  while ((m = MENTION_RE.exec(s))) {
    const name = m[2];
    const k = name.toLowerCase();
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(name);
  }
  return out;
}

function excerptOf(text, n) {
  return String(text || '')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/[*_`>#~]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, n || 90);
}

function notify(o) {
  const to = String(o.to || '').trim();
  const actor = String(o.actor || '').trim();
  if (!to || !actor) return 0;
  if (to.toLowerCase() === actor.toLowerCase()) return 0;
  const kind = o.kind === 'mention' ? 'mention' : 'reply';
  const now = Math.floor(Date.now() / 1000);
  try {
    const info = db.prepare(`INSERT OR IGNORE INTO notifications
      (user_name,actor_name,kind,topic_id,post_id,floor,excerpt,read_at,created_at)
      VALUES (?,?,?,?,?,?,?,0,?)`).run(
      to, actor, kind,
      Number(o.topicId) || 0, Number(o.postId) || 0, Number(o.floor) || 0,
      excerptOf(o.text), now
    );
    /* ★ 只在"真的新写了一条通知"时才入队（INSERT OR IGNORE 的 changes=0 说明重复了）。
     *   否则同一楼层被编辑两次会发两封信 —— 用户会觉得论坛在刷他。 */
    if (info.changes) {
      const M = mail();
      if (M) {
        const nm = excerptOf(o.text, 60);
        M.enqueue({
          to, kind, topicId: o.topicId, postId: o.postId,
          toName: to,
          title: kind === 'mention'
            ? `${actor} 在帖子里 @ 了你`
            : `${actor} 回复了你的主题`,
          line1: kind === 'mention'
            ? `${actor} 在「${o.topicTitle || '一条主题'}」里提到了你：`
            : `${actor} 回复了你发起的「${o.topicTitle || '主题'}」：`,
          line2: nm ? '「' + nm + '」' : '',
          path: '/topic/' + (Number(o.topicId) || 0) + (o.postId ? '#p' + (Number(o.floor) || 0) : ''),
        });
      }
    }
    return info.changes || 0;
  } catch (e) {
    console.error('[bbs] notify failed', e && e.message);
    return 0;
  }
}

function fanout(o) {
  const actor = o.actor;
  const names = new Set();
  let sent = 0;
  if (o.topicOwner && String(o.topicOwner).toLowerCase() !== String(actor).toLowerCase()) {
    sent += notify({
      to: o.topicOwner, actor, kind: 'reply',
      topicId: o.topicId, postId: o.postId, floor: o.floor, text: o.text,
      topicTitle: o.topicTitle,
    });
    names.add(String(o.topicOwner).toLowerCase());
  }
  for (const name of extractMentions(o.text)) {
    if (names.has(name.toLowerCase())) continue;
    sent += notify({
      to: name, actor, kind: 'mention',
      topicId: o.topicId, postId: o.postId, floor: o.floor, text: o.text,
      topicTitle: o.topicTitle,
    });
  }
  return sent;
}

function unread(name) {
  if (!name) return 0;
  try {
    return db.prepare(
      'SELECT COUNT(*) c FROM notifications WHERE user_name=? COLLATE NOCASE AND read_at=0'
    ).get(name).c || 0;
  } catch (e) { return 0; }
}

/**
 * 未读通知的 id 集合（2026-11-28）
 *
 * ★ 替代原来"拉 200 条再 filter"的写法 —— 那个写法要把 200 行的
 *   excerpt/topic_title 一起读出来，只为了知道哪些是未读。
 *   这里只 SELECT id，`idx_notif_user(user_name, read_at, id DESC)` 直接命中。
 * ★ 上限 500：未读超过 500 条时页面上的"未读高亮"不再精确，
 *   但总数由 `unread()` 那个 COUNT 给，所以**数字仍然准**，只是高亮少了。
 *   真到 500 条未读，用户该做的是"全部已读"而不是逐条找。
 */
function unreadIds(name) {
  const n = String(name || '').trim();
  if (!n) return new Set();
  try {
    const rows = db.prepare(
      'SELECT id FROM notifications WHERE user_name=? COLLATE NOCASE AND read_at=0 ORDER BY id DESC LIMIT 500'
    ).all(n);
    return new Set(rows.map(r => r.id));
  } catch (e) { return new Set(); }
}

function list(name, limit, offset) {
  if (!name) return [];
  return db.prepare(`
    SELECT n.*, t.title AS topic_title
    FROM notifications n
    LEFT JOIN topics t ON t.id = n.topic_id
    WHERE n.user_name = ? COLLATE NOCASE
    ORDER BY n.id DESC
    LIMIT ? OFFSET ?`).all(name, limit || 30, offset || 0);
}

function total(name) {
  if (!name) return 0;
  return db.prepare('SELECT COUNT(*) c FROM notifications WHERE user_name=? COLLATE NOCASE').get(name).c || 0;
}

function markAllRead(name) {
  if (!name) return 0;
  return db.prepare(
    'UPDATE notifications SET read_at=? WHERE user_name=? COLLATE NOCASE AND read_at=0'
  ).run(Math.floor(Date.now() / 1000), name).changes || 0;
}

/**
 * 把"指向某个楼层"的通知标为已读（2026-11-28）
 *
 * ★ 为什么需要它：用户中心 `/user/notifications` 合并了论坛通知，
 *   论坛条目直接链到 `/topic/12?p=3#p3`。用户看完那一楼，这条通知就该清净了 ——
 *   否则用户中心的未读数会一直挂着，用户以为系统没记住。
 *   `?p=` 是服务端能收到的（hash 收不到），所以用楼层数当判据。
 *
 * ★ 只标 floor 匹配的那条：点第 3 楼不该把"有人回复第 7 楼"也标掉。
 *   参数不全时一条都不清 —— 宁可多留一条未读，也不能误清。
 */
function markReadAtFloor(name, topicId, floor) {
  const n = String(name || '').trim();
  const tid = Number(topicId) || 0;
  const fl = Number(floor) || 0;
  if (!n || !tid || !fl) return 0;
  try {
    return db.prepare(`UPDATE notifications SET read_at=?
      WHERE user_name=? COLLATE NOCASE AND topic_id=? AND floor=? AND read_at=0`)
      .run(Math.floor(Date.now() / 1000), n, tid, fl).changes || 0;
  } catch (e) { return 0; }
}


function isFav(name, topicId) {
  if (!name) return false;
  const r = db.prepare('SELECT 1 x FROM favorites WHERE user_name=? COLLATE NOCASE AND topic_id=?')
    .get(name, topicId);
  return !!r;
}

function toggleFav(name, topicId) {
  if (!name) return false;
  const now = Math.floor(Date.now() / 1000);
  if (isFav(name, topicId)) {
    db.prepare('DELETE FROM favorites WHERE user_name=? COLLATE NOCASE AND topic_id=?').run(name, topicId);
    return false;
  }
  db.prepare('INSERT OR IGNORE INTO favorites (user_name,topic_id,created_at) VALUES (?,?,?)')
    .run(name, topicId, now);
  return true;
}

function favCount(name) {
  if (!name) return 0;
  return db.prepare('SELECT COUNT(*) c FROM favorites WHERE user_name=? COLLATE NOCASE').get(name).c || 0;
}

function favList(name, limit, offset) {
  if (!name) return [];
  return db.prepare(`
    SELECT t.*, c.slug AS cat_slug, c.name AS cat_name, f.created_at AS fav_at
    FROM favorites f
    JOIN topics t ON t.id = f.topic_id AND t.deleted_at = 0
    JOIN categories c ON c.id = t.cat_id
    WHERE f.user_name = ? COLLATE NOCASE
    ORDER BY f.created_at DESC, t.id DESC
    LIMIT ? OFFSET ?`).all(name, limit || 30, offset || 0);
}

/* ═══════════════════════════════════════════════════════════════════════════
   未读（2026-11-25）
   ───────────────────────────────────────────────────────────────────────────
   ★ 从 server.js 搬到这一层，唯一原因是**它必须能单测**。
     侧栏、列表、分类页三处都在用，而"未读点没消失"这种问题
     只有靠正反例断言才防得住（页面看起来完全正常）。
   ═══════════════════════════════════════════════════════════════════════════ */

/**
 * 这一页主题里，哪些对当前用户是「有新回复未读」。
 *
 * 判据三条，缺一条都会误报：
 *   ① 主题的最后回复时间 > 我上次读的时间（没有阅读记录 = 从没读过 = 未读）
 *   ② 最后回复的人不是我（自己回完不用提醒自己）
 *   ③ 只对登录用户成立 —— 游客没有"我读过"这回事，传空名字直接返回空集
 *
 * ★ 一次查完这一页（`IN (…)`），不要在列表循环里逐条查 —— 20 条主题 20 次往返，
 *   而 SQLite 是**同步**的，慢查询会把整个进程停住（见 docs/实操-数据性能与安全.md）。
 *
 * @param {string} name 用户名（空 = 游客，返回空集）
 * @param {Array<{id:number}>} topics 当前这一页的主题
 * @returns {Set<number>} 未读的 topic id
 */
function unreadSet(name, topics) {
  const u = String(name || '').trim();
  const ids = (topics || []).map(x => Number(x.id)).filter(Boolean);
  if (!u || !ids.length) return new Set();
  try {
    const rows = db.prepare(`
      SELECT t.id, t.last_at, t.last_user, v.at AS seen_at
      FROM topics t
      LEFT JOIN topic_views v ON v.topic_id = t.id AND v.user_name = ? COLLATE NOCASE
      WHERE t.id IN (${ids.map(() => '?').join(',')})`).all(u, ...ids);
    const out = new Set();
    for (const r of rows) {
      const mine = String(r.last_user || '').toLowerCase() === u.toLowerCase();
      if (mine) continue;                       // ② 最后是我回的
      if (!r.seen_at || Number(r.last_at) > Number(r.seen_at)) out.add(Number(r.id));
    }
    return out;
  } catch (e) {
    return new Set();                           // 查不到就不显示标记：宁可少一个点，不能整页 500
  }
}

/* ═══════════════════════════════════════════════════════════════════════════
   点赞（楼层级）—— 2026-11-25
   ───────────────────────────────────────────────────────────────────────────
   ★★ 一条规矩：`topics.likes` 是**缓存列**，只许这两个函数改。
      别的地方需要"这条帖子有多少赞"就去数 likes 表。
      两处各算一次必然对不上，而"对不上"在页面上表现为"点赞了数字没变/变了又回去"，
      用户会当成 bug 反复点 —— 比没有这个功能更糟。

   ★ 计数用「事务里 +1/-1」而不是「每次 COUNT(*) 覆盖」：
      覆盖要扫全表的这个 post，而点赞是高频动作。代价是必须保证
      likes 表的插入/删除与计数在**同一个事务**里，所以这里包了 BEGIN/COMMIT。
      自测里有一条恒等式断言（per-post 缓存 == COUNT(*)）专门盯这件事。

   ★ toggle 语义：再点一次取消。这是所有人对"赞"的预期，
      做成"只能赞不能撤"会让人不敢点。
   ═══════════════════════════════════════════════════════════════════════════ */

function likedSet(name, postIds) {
  const u = String(name || '').trim();
  const ids = (postIds || []).map(Number).filter(Boolean);
  if (!u || !ids.length) return new Set();
  try {
    const rows = db.prepare(
      `SELECT post_id FROM likes WHERE user_name=? COLLATE NOCASE
       AND post_id IN (${ids.map(() => '?').join(',')})`
    ).all(u, ...ids);
    return new Set(rows.map(r => Number(r.post_id)));
  } catch (e) { return new Set(); }
}

function likeCounts(postIds) {
  const ids = (postIds || []).map(Number).filter(Boolean);
  if (!ids.length) return new Map();
  try {
    const rows = db.prepare(
      `SELECT post_id, COUNT(*) c FROM likes
       WHERE post_id IN (${ids.map(() => '?').join(',')}) GROUP BY post_id`
    ).all(...ids);
    return new Map(rows.map(r => [Number(r.post_id), Number(r.c)]));
  } catch (e) { return new Map(); }
}

/**
 * 点赞 / 取消。返回 { ok, on, count }。
 *
 * @param {string} name
 * @param {number} postId
 */
function toggleLike(name, postId) {
  const u = String(name || '').trim();
  const pid = Number(postId) || 0;
  if (!u || !pid) return { ok: false, err: '参数不对' };
  const p = db.prepare('SELECT id, topic_id, user_name FROM posts WHERE id=? AND deleted_at=0').get(pid);
  if (!p) return { ok: false, err: '楼层不存在' };
  /* ★ 不能给自己点赞。
   *   不是为了防刷（一个人只能点一次，刷不动），是为了**让这个数字有意义**：
   *   允许自赞的话，每帖的起点都是 1，"有人觉得有用"就分不出来了。 */
  if (String(p.user_name || '').toLowerCase() === u.toLowerCase()) {
    return { ok: false, err: 'self' };
  }

  const now = Math.floor(Date.now() / 1000);
  const tid = Number(p.topic_id) || 0;
  let on = false;
  try {
    db.exec('BEGIN IMMEDIATE');
    const had = db.prepare('SELECT 1 x FROM likes WHERE user_name=? COLLATE NOCASE AND post_id=?').get(u, pid);
    if (had) {
      db.prepare('DELETE FROM likes WHERE user_name=? COLLATE NOCASE AND post_id=?').run(u, pid);
      db.prepare('UPDATE topics SET likes=MAX(0, likes-1) WHERE id=?').run(tid);
      on = false;
    } else {
      db.prepare('INSERT INTO likes (user_name,post_id,topic_id,created_at) VALUES (?,?,?,?)')
        .run(u, pid, tid, now);
      db.prepare('UPDATE topics SET likes=likes+1 WHERE id=?').run(tid);
      on = true;
    }
    db.exec('COMMIT');
  } catch (e) {
    try { db.exec('ROLLBACK'); } catch (e2) { /* 已回滚 */ }
    return { ok: false, err: '没存上，稍后再试' };
  }

  const count = db.prepare('SELECT COUNT(*) c FROM likes WHERE post_id=?').get(pid).c || 0;
  return { ok: true, on, count };
}

/* ═══════════════════════════════════════════════════════════════════════════
   采纳楼层 / 标记已解决 —— 2026-11-25
   ★ 权限只有两方：**楼主自己**，或管理员。文档 §P0-4 明确写了
     "非楼主看不到按钮" —— 所以判断要在服务端做，不能只靠模板不输出。
   ═══════════════════════════════════════════════════════════════════════════ */

/**
 * 采纳某一楼作为答案，同时把主题标成已解决。
 *
 * @param {number} topicId
 * @param {number} postId   0 = 只标已解决、不指定楼层
 * @param {string} by       操作人
 * @param {boolean} isAdmin
 */
function acceptAnswer(topicId, postId, by, isAdmin) {
  const tid = Number(topicId) || 0;
  const t = db.prepare('SELECT * FROM topics WHERE id=? AND deleted_at=0').get(tid);
  if (!t) return { ok: false, err: '主题不存在' };
  const mine = String(t.user_name || '').toLowerCase() === String(by || '').toLowerCase();
  if (!mine && !isAdmin) return { ok: false, err: '只有楼主或管理员能标记' };

  const pid = Number(postId) || 0;
  if (pid) {
    const p = db.prepare('SELECT * FROM posts WHERE id=? AND topic_id=? AND deleted_at=0').get(pid, tid);
    if (!p) return { ok: false, err: '楼层不在这条主题里' };
    /* 采纳 1 楼 = 采纳自己的提问，没有意义，且会把"答案在第 1 楼"写进页面 */
    if (Number(p.floor) === 1) return { ok: false, err: '不能采纳楼主自己的提问' };
  }
  db.prepare('UPDATE topics SET solved=1, solved_post_id=? WHERE id=?').run(pid, tid);
  return { ok: true, postId: pid };
}

function unacceptAnswer(topicId, by, isAdmin) {
  const tid = Number(topicId) || 0;
  const t = db.prepare('SELECT * FROM topics WHERE id=? AND deleted_at=0').get(tid);
  if (!t) return { ok: false, err: '主题不存在' };
  const mine = String(t.user_name || '').toLowerCase() === String(by || '').toLowerCase();
  if (!mine && !isAdmin) return { ok: false, err: '只有楼主或管理员能标记' };
  db.prepare('UPDATE topics SET solved=0, solved_post_id=0 WHERE id=?').run(tid);
  return { ok: true };
}

module.exports = {
  extractMentions, excerptOf, notify, fanout,
  unread, unreadIds, unreadSet, list, total, markAllRead, markReadAtFloor,
  isFav, toggleFav, favCount, favList,
  likedSet, likeCounts, toggleLike,
  acceptAnswer, unacceptAnswer,
};

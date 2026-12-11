'use strict';
/* ── P0-8 敏感词三级（2026-12-11）──────────────────────────────────────────
   为什么分三级而不是"一刀切拦"：一个词要么全拦要么全放，都会把人赶走 ——
     · 只警告：广告词照样发出去（等于没管）
     · 只拦截：正常讨论里出现"发票""办证"这种词就被拒，用户以为站坏了
     · 所以三级：**提示 / 拦截 / 待审**，各管一类
       - warn   命中不拦，内容照发，只留痕（后台能看到"谁常踩线"）
       - block  命中直接拒，把人挡在门外（真正不能出现的词）
       - review 内容不进正文，进待审队列，人工看一眼再放（拿不准的那一类）

   ★ 三个决定：
   1. 词表落库（word_filters），不写死在代码里 —— 写死的词表要改一次代码发一次版。
   2. **待审的回复进独立的 review_queue，不动 posts 表。**
      posts 表在全项目有 50 多处查询，加一个 approved 列就得改 50 处过滤，
      漏一处就等于"未审内容从搜索/统计里漏出去"。改一张新表，零风险。
      主题的待审复用已有机制（topics.approved=0，本来就有审核队列）。
   3. 命中判定只有一个出口（scan），发帖/回帖/后台自查都调它。
   ──────────────────────────────────────────────────────────────────────── */

const { db } = require('./db');

const LEVELS = ['warn', 'block', 'review'];
const LEVEL_NAME = { warn: '提示', block: '拦截', review: '待审' };
/* 严重程度：一条内容命中多个词时按最重的那个处理 */
const WEIGHT = { warn: 1, block: 3, review: 2 };

let _inited = false;
function ensure() {
  if (_inited) return;
  db.exec(`
CREATE TABLE IF NOT EXISTS word_filters (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  word       TEXT NOT NULL COLLATE NOCASE,
  level      TEXT NOT NULL DEFAULT 'warn',
  note       TEXT NOT NULL DEFAULT '',
  hits       INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL DEFAULT 0
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_word ON word_filters(word COLLATE NOCASE);

CREATE TABLE IF NOT EXISTS review_queue (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  topic_id   INTEGER NOT NULL DEFAULT 0,
  cat_id     INTEGER NOT NULL DEFAULT 0,
  user_id    INTEGER NOT NULL DEFAULT 0,
  user_name  TEXT NOT NULL DEFAULT '',
  body       TEXT NOT NULL DEFAULT '',
  hits       TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_reviewq ON review_queue(id DESC);
`);
  /* 默认词表只放"一眼假"的垃圾广告，不放任何正常讨论里会出现的词。
     ★ 这里有意保持极短：默认词表越长，误伤的站就越多。 */
  const seed = [
    ['代开发票', 'block', '发票广告'],
    ['办证', 'block', '办证广告'],
    ['加微信', 'warn', '引流常用语，先提示不拦'],
  ];
  const ins = db.prepare('INSERT OR IGNORE INTO word_filters(word,level,note,created_at) VALUES (?,?,?,?)');
  const t = Math.floor(Date.now() / 1000);
  for (const [w, lv, note] of seed) ins.run(w, lv, note, t);
  _inited = true;
}
ensure();

function list() {
  return db.prepare('SELECT * FROM word_filters ORDER BY level DESC, id DESC').all();
}

function add(word, level, note) {
  const w = String(word || '').trim();
  if (!w) return { ok: false, err: '词不能为空' };
  if (w.length > 40) return { ok: false, err: '词太长（最多 40 字）' };
  const lv = LEVELS.includes(level) ? level : 'warn';
  try {
    db.prepare('INSERT INTO word_filters(word,level,note,created_at) VALUES (?,?,?,?)')
      .run(w, lv, String(note || '').slice(0, 80), Math.floor(Date.now() / 1000));
  } catch (e) {
    /* 唯一索引挡住重复词：这不是错误，是"已经有了"，当成改等级更符合直觉 */
    const ex = db.prepare('SELECT id FROM word_filters WHERE word=? COLLATE NOCASE').get(w);
    if (!ex) return { ok: false, err: '存不上：' + (e && e.message) };
    db.prepare('UPDATE word_filters SET level=?, note=? WHERE id=?').run(lv, String(note || '').slice(0, 80), ex.id);
    return { ok: true, id: ex.id, updated: true, level: lv };
  }
  const r = db.prepare('SELECT id FROM word_filters WHERE word=? COLLATE NOCASE').get(w);
  return { ok: true, id: r ? r.id : 0, level: lv };
}

function del(id) {
  const r = db.prepare('DELETE FROM word_filters WHERE id=?').run(Number(id) || 0);
  return { ok: true, removed: Number(r.changes || 0) };
}

/* 命中判定：唯一出口。
   返回 { level:'ok'|'warn'|'review'|'block', words:[], hits:{id:count} } */
function scan(text) {
  const s = String(text || '');
  if (!s) return { level: 'ok', words: [], ids: [] };
  const rows = db.prepare('SELECT id, word, level FROM word_filters').all();
  const words = [], ids = [];
  let top = 'ok';
  for (const r of rows) {
    const w = String(r.word || '');
    if (!w) continue;
    if (s.toLowerCase().indexOf(w.toLowerCase()) >= 0) {
      words.push({ id: r.id, word: w, level: r.level });
      ids.push(r.id);
      if ((WEIGHT[r.level] || 0) > (WEIGHT[top] || 0)) top = r.level;
    }
  }
  return { level: top, words, ids };
}

/* 命中计数：用来在后台按"最常被踩的词"排序，也是"这个词要不要改成拦截"的依据 */
function bump(ids) {
  if (!ids || !ids.length) return;
  const st = db.prepare('UPDATE word_filters SET hits=hits+1 WHERE id=?');
  for (const id of ids) { try { st.run(id); } catch (e) { /* 计数失败不影响发帖 */ } }
}

/* 回复待审入库 */
function queuePost(o) {
  const a = o || {};
  const info = db.prepare(`INSERT INTO review_queue(topic_id,cat_id,user_id,user_name,body,hits,created_at)
      VALUES (?,?,?,?,?,?,?)`).run(
    Number(a.topicId) || 0, Number(a.catId) || 0, Number(a.userId) || 0,
    String(a.userName || '').slice(0, 120), String(a.body || ''),
    (a.words || []).map(x => x.word).join('、').slice(0, 200),
    Math.floor(Date.now() / 1000));
  return Number(info.lastInsertRowid) || 0;
}

function queueList(limit) {
  return db.prepare(`SELECT q.*, t.title AS topic_title
      FROM review_queue q LEFT JOIN topics t ON t.id=q.topic_id
      ORDER BY q.id DESC LIMIT ?`).all(Number(limit) || 50);
}

function queueCount() {
  return Number(db.prepare('SELECT COUNT(*) c FROM review_queue').get().c) || 0;
}

function queueGet(id) {
  return db.prepare('SELECT * FROM review_queue WHERE id=?').get(Number(id) || 0);
}

function queueDel(id) {
  const r = db.prepare('DELETE FROM review_queue WHERE id=?').run(Number(id) || 0);
  return Number(r.changes || 0);
}

module.exports = {
  LEVELS, LEVEL_NAME, list, add, del, scan, bump,
  queuePost, queueList, queueCount, queueGet, queueDel,
};

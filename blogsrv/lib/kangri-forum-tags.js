'use strict';
/**
 * 论坛标签模块（2026-11-30）
 * ---------------------------------------------------------------------------
 * 老吕：「论坛标签模块做好」。
 *
 * 现状：kangri 的帖子**没有标签体系** —— 库里 3407 个标签全是文章的（metas.type='tag'），
 * 论坛侧栏那块 `tags: []` 一直是空数组，所以永远不渲染。
 *
 * 做法（不造假，也不改动发帖界面）：
 *   ① 建两张本地的论坛标签表（与 bbssrv 的 tags / topic_tags 同构，加 kangri_ 前缀）
 *   ② **从帖子自身内容里提取**：拿文章那 3407 个标签名当词典，扫标题 + 正文，
 *      命中即建关系。这是"帖子真的提到了某个词"，不是猜的。
 *   ③ 排除板块名（帖子正文常提「史料考证与讨论」，那是板块不是标签）
 *   ④ 只留命中 ≥2 篇的（单篇标签对读者没有导航价值）
 *   ⑤ 侧栏「热门标签」→ 点击进 /forum.html?tag=<slug> 过滤
 *
 * ★ 表名带 kangri_ 前缀：本站 content.db 里还有文章的 metas/relationships，
 *   不能叫 tags 免得以后混。
 * ★ 重建入口：tools/rebuild-forum-tags.js（帖子多了以后重跑一次）
 */

const { DatabaseSync } = require('node:sqlite');
const path = require('node:path');

const DB_FILE = process.env.CONTENT_DB || path.join(__dirname, '..', 'data', 'content.db');
const MIN_TOPICS = 2;      // 至少被 2 篇帖子提到才算标签
const TITLE_WEIGHT = 3;    // 标题里命中的权重（排序用）

let wdb = null;
function db() {
  if (wdb) return wdb;
  wdb = new DatabaseSync(DB_FILE);
  wdb.exec('PRAGMA busy_timeout = 4000');
  return wdb;
}

let ready = false;
function ensure() {
  const d = db();
  if (ready) return d;
  d.exec(`
    CREATE TABLE IF NOT EXISTS kangri_forum_tags (
      slug  TEXT PRIMARY KEY,
      name  TEXT NOT NULL,
      count INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS kangri_forum_topic_tags (
      topic_id INTEGER NOT NULL,
      slug     TEXT NOT NULL,
      PRIMARY KEY (topic_id, slug)
    );
    CREATE INDEX IF NOT EXISTS ix_kftt_slug ON kangri_forum_topic_tags(slug);
  `);
  ready = true;
  return d;
}

/** 板块名不能当标签 —— 帖子正文经常提「史料考证与讨论」，那是"在哪发"，不是"讲什么" */
function boardNames(d) {
  const out = new Set();
  try {
    for (const b of d.prepare('SELECT name, slug FROM kangri_forum_boards').all()) {
      if (b.name) out.add(String(b.name));
      if (b.slug) out.add(String(b.slug));
    }
  } catch (e) { /* 表可能不存在 */ }
  /* 通用词：出现频率高但没有任何导航价值 */
  for (const w of ['论坛', '板块', '帖子', '主题', '回复', '楼主', '本站', '社区']) out.add(w);
  return out;
}

/**
 * 全量重建。返回 { topics, tags, pairs } 供脚本打印。
 * ★ 幂等：先清空再写，重复跑结果一致。
 */
function rebuild() {
  const d = ensure();
  const skip = boardNames(d);

  const dict = d.prepare("SELECT name FROM metas WHERE type='tag' AND length(name)>=2").all()
    .map(x => String(x.name)).filter(n => !skip.has(n));

  const topics = d.prepare("SELECT id, title, content FROM kangri_forum_threads WHERE status='normal'").all();

  const count = new Map();     // name -> {slug, n, score}
  let pairs = 0;
  const rel = [];

  for (const t of topics) {
    const title = String(t.title || '');
    const body = String(t.content || '');
    const txt = title + ' ' + body;
    const seen = new Set();
    for (const name of dict) {
      if (!txt.includes(name)) continue;
      if (seen.has(name)) continue;
      seen.add(name);
      const cur = count.get(name) || { n: 0, score: 0 };
      cur.n += 1;
      cur.score += title.includes(name) ? TITLE_WEIGHT : 1;
      count.set(name, cur);
    }
    for (const name of seen) rel.push([Number(t.id), name]);
  }

  /* 只留够格的 */
  const keep = new Map();
  for (const [name, v] of count) {
    if (v.n >= MIN_TOPICS) keep.set(name, v);
  }

  d.exec('BEGIN');
  try {
    d.exec('DELETE FROM kangri_forum_topic_tags');
    d.exec('DELETE FROM kangri_forum_tags');
    const insT = d.prepare('INSERT INTO kangri_forum_tags(slug,name,count) VALUES(?,?,?)');
    const seenSlug = new Set();
    for (const [name, v] of keep) {
      let slug = name.toLowerCase().replace(/\s+/g, '-');
      if (seenSlug.has(slug)) slug = slug + '-' + seenSlug.size;
      seenSlug.add(slug);
      insT.run(slug, name, v.n);
      v.slug = slug;
    }
    const insR = d.prepare('INSERT OR IGNORE INTO kangri_forum_topic_tags(topic_id,slug) VALUES(?,?)');
    for (const [tid, name] of rel) {
      const v = keep.get(name);
      if (!v) continue;
      insR.run(tid, v.slug);
      pairs++;
    }
    d.exec('COMMIT');
  } catch (e) {
    try { d.exec('ROLLBACK'); } catch (e2) { /* ignore */ }
    throw e;
  }

  return { topics: topics.length, tags: keep.size, pairs };
}

/** 侧栏用：按"标题命中优先 + 篇数"排的前 N 个标签 */
function topTags(n) {
  try {
    const d = ensure();
    return d.prepare('SELECT slug,name,count FROM kangri_forum_tags WHERE count>0 ORDER BY count DESC, name ASC LIMIT ?')
      .all(Number(n) || 16);
  } catch (e) { return []; }
}

/** 单个标签下的主题 id 列表（列表页过滤用） */
function topicIdsOf(slug) {
  try {
    const d = ensure();
    return d.prepare('SELECT topic_id FROM kangri_forum_topic_tags WHERE slug=?').all(String(slug || ''))
      .map(x => Number(x.topic_id));
  } catch (e) { return []; }
}

/** 某个主题的标签（主题页显示"本文标签"用） */
function tagsOfTopic(tid) {
  try {
    const d = ensure();
    return d.prepare('SELECT t.slug,t.name,t.count FROM kangri_forum_topic_tags x'
      + ' JOIN kangri_forum_tags t ON t.slug=x.slug WHERE x.topic_id=? ORDER BY t.count DESC LIMIT 12')
      .all(Number(tid));
  } catch (e) { return []; }
}

/** 标签总数（给 /forum-tags.html 用） */
function allTags() {
  try {
    const d = ensure();
    return d.prepare('SELECT slug,name,count FROM kangri_forum_tags WHERE count>0 ORDER BY count DESC, name ASC').all();
  } catch (e) { return []; }
}

module.exports = { ensure, rebuild, topTags, topicIdsOf, tagsOfTopic, allTags, MIN_TOPICS };

'use strict';
/* ============================================================================
   茶小二 —— 站内 RAG 回复插件（2026-12-04）
   ----------------------------------------------------------------------------
   ★ 做成插件而不是写进 server.js：老吕定「和 laolvforum 对齐，它升级我们跟着升级」。
     写进核心的话，每次跟着升级都要 merge，漏一次就静默消失。

   ★ 它做什么：有人在帖子/回复里叫「茶小二」，2 秒后回一条**摘录版**——
     把站内真实写过的段落摘出来，带可点链接；不自己编内容。
   ★ 它不做什么：**不判断茶好不好喝**（那是主观），不报价、不推荐买谁家的茶。

   ★ 为什么先检索、不上大模型：
     ① 延迟：老吕要求 2 秒，LLM 首字就要几秒；
     ② 幻觉：这个账号顶着站长的名字，编一句"老班章今年减产"比不说话坏得多；
     ③ 可查：每条参考都是站内真链接，读者点进去能看到原文。
     将来要加"一句自己的话"，从这里接 LLM 即可，检索这层不用重写。

   配置（env）：
     CX_BOT_NAME    机器人显示名，默认「茶小二」
     CX_BLOG_DB     博客库路径，默认 /opt/chake-blog/data/content.db（不存在就只搜论坛）
     CX_BLOG_DOMAIN 博客主域，默认 chake.org
     CX_DAILY       每人每天可叫次数，默认 5
     CX_ENABLED     设 0 可临时关掉
   ========================================================================== */

const fs = require('fs');
const path = require('path');

const BOT = String(process.env.CX_BOT_NAME || '茶小二');
const BLOG_DB = String(process.env.CX_BLOG_DB || '/opt/chake-blog/data/content.db');
const BLOG_DOMAIN = String(process.env.CX_BLOG_DOMAIN || 'chake.org');
const DAILY = Math.max(1, Number(process.env.CX_DAILY) || 5);
const DELAY_MS = 2000;

/* 触发词。★ 只认「@茶小二」和「茶小二」，不认"小二"——
   论坛里"店小二""小二上茶"这种说法太多，认宽了会到处乱回。 */
const TRIGGER = /@?茶小二/;

function enabled() {
  return String(process.env.CX_ENABLED || '1') !== '0';
}

/* ── 库：论坛库从 ctx 拿（同一个连接），博客库自己开只读 ────────────────── */

let blogDb = null;
let blogDbTried = false;

function openBlog() {
  if (blogDbTried) return blogDb;
  blogDbTried = true;
  try {
    if (!fs.existsSync(BLOG_DB)) { console.log('  茶小二：博客库不在（' + BLOG_DB + '），只搜论坛'); return null; }
    const { DatabaseSync } = require('node:sqlite');
    blogDb = new DatabaseSync(BLOG_DB, { readOnly: true });
    blogDb.exec('PRAGMA busy_timeout = 4000');
    console.log('  茶小二：博客库已连 ' + BLOG_DB);
  } catch (e) {
    console.log('  茶小二：博客库打开失败（' + e.message + '），只搜论坛');
    blogDb = null;
  }
  return blogDb;
}

/* ── 限额：一人一天 N 次 ─────────────────────────────────────────────────── */

function ensureQuota(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS cx_usage (
    user_name TEXT NOT NULL COLLATE NOCASE,
    day       TEXT NOT NULL,
    n         INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (user_name, day)
  )`);
}

function today() {
  /* 北京时间，与库里的时间口径一致（服务端 TZ 已是 Asia/Shanghai，但仍显式加 8 小时，
     免得将来容器换成 UTC 就错一天） */
  const d = new Date(Date.now() + 8 * 3600 * 1000);
  return d.toISOString().slice(0, 10);
}

function takeQuota(db, who) {
  ensureQuota(db);
  const day = today();
  const cur = db.prepare('SELECT n FROM cx_usage WHERE user_name=? AND day=?').get(who, day);
  const n = cur ? cur.n : 0;
  if (n >= DAILY) return { ok: false, n, left: 0 };
  if (cur) db.prepare('UPDATE cx_usage SET n=n+1 WHERE user_name=? AND day=?').run(who, day);
  else db.prepare('INSERT INTO cx_usage (user_name, day, n) VALUES (?,?,1)').run(who, day);
  return { ok: true, n: n + 1, left: DAILY - n - 1 };
}

/* ── 检索 ────────────────────────────────────────────────────────────────── */

/** 把问句切成搜索词。中文没有空格，按标点/空白切开后取长度 ≥2 的片段，
    再从长片段里切 2 字窗口当补充词 —— 只在长句时用，够用就好。 */
function terms(text) {
  const s = String(text || '').replace(TRIGGER, ' ').replace(/[。！？、，,.;；:：!?"'“”‘’（）()\[\]【】<>《》\s]+/g, ' ')
    .trim();
  const out = [];
  const push = (w) => { if (w && !out.includes(w)) out.push(w); };
  for (const tok of s.split(/\s+/)) {
    const t = tok.trim();
    if (!t) continue;
    if (/^[\x00-\x7F]+$/.test(t)) { if (t.length >= 3) push(t); continue; }
    const cjk = t.replace(/[^\u4e00-\u9fa5]/g, '');
    if (cjk.length >= 2) push(cjk.length > 8 ? cjk.slice(0, 8) : cjk);
    /* 长句补 2 字窗口（最多 4 个），用来命中"存茶""醒茶"这类短词 */
    if (cjk.length >= 5) {
      let added = 0;
      for (let i = 0; i + 2 <= cjk.length && added < 4; i += 2) { push(cjk.slice(i, i + 2)); added++; }
    }
  }
  return out.slice(0, 6);
}

function searchBbs(db, ws, limit) {
  if (!ws.length) return [];
  /* ★ topics 表**没有正文列**（2026-12-04 踩到的）：正文在 posts 的 1 楼。
     第一版对 topics.body 做 LIKE，报的是 `no such column: body`——
     这种错在插件里如果只 console.log 一句，表现就是"茶小二永远说没搜到"。 */
  const where = ws.map(() => '(t.title LIKE ? OR p.body LIKE ?)').join(' OR ');
  const args = [];
  for (const w of ws) { args.push('%' + w + '%', '%' + w + '%'); }
  const rows = db.prepare(`SELECT t.id, t.title, t.replies, p.body FROM topics t
    LEFT JOIN posts p ON p.topic_id=t.id AND p.floor=1
    WHERE t.deleted_at=0 AND t.approved=1 AND (${where})
    ORDER BY t.replies DESC, t.id DESC LIMIT 30`).all(...args);
  const scored = rows.map(r => {
    let sc = 0;
    for (const w of ws) {
      if (String(r.title).includes(w)) sc += 3;
      if (String(r.body || '').includes(w)) sc += 1;
    }
    return { sc, title: r.title, snip: snipOf(r.body, ws), url: '/topic/' + r.id, kind: '话题', replies: r.replies };
  });
  return scored.sort((a, b) => b.sc - a.sc).slice(0, limit);
}

function searchBlog(ws, limit) {
  const d = openBlog();
  if (!d || !ws.length) return [];
  const where = ws.map(() => '(c.title LIKE ? OR c.content LIKE ?)').join(' OR ');
  const args = [];
  for (const w of ws) { args.push('%' + w + '%', '%' + w + '%'); }
  let rows = [];
  try {
    rows = d.prepare(`SELECT c.id, c.title, c.slug, c.content, b.subdomain
      FROM contents c LEFT JOIN blogs b ON b.id=c.blog_id
      WHERE c.status='publish' AND c.deleted_at IS NULL AND (${where})
      ORDER BY c.id DESC LIMIT 30`).all(...args);
  } catch (e) { return []; }
  const scored = rows.map(r => {
    let sc = 0;
    for (const w of ws) {
      if (String(r.title).includes(w)) sc += 3;
      if (String(r.content || '').includes(w)) sc += 1;
    }
    const host = r.subdomain ? 'https://' + r.subdomain + '.' + BLOG_DOMAIN : 'https://' + BLOG_DOMAIN;
    return { sc, title: r.title, snip: snipOf(r.content, ws), url: host + '/' + r.slug + '.html', kind: '博客' };
  });
  return scored.sort((a, b) => b.sc - a.sc).slice(0, limit);
}

/** 从正文里挑出包含搜索词的那一段，去掉 Markdown 记号，截到 80 字。 */
function snipOf(body, ws) {
  let s = String(body || '')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/^#{1,6}\s*/gm, '')
    .replace(/[>*_`~|]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!s) return '';
  let at = -1;
  for (const w of ws) { const i = s.indexOf(w); if (i >= 0 && (at < 0 || i < at)) at = i; }
  if (at < 0) at = 0;
  const start = Math.max(0, at - 20);
  return (start > 0 ? '…' : '') + s.slice(start, start + 90) + (s.length > start + 90 ? '…' : '');
}

/* ── 组装回复 ────────────────────────────────────────────────────────────── */

function buildReply(hits, left, origin) {
  const abs = (u) => (/^https?:\/\//.test(u) ? u : String(origin || '').replace(/\/$/, '') + u);
  const lines = [];
  lines.push('站内找到 ' + hits.length + ' 处相关的，摘出来给你看（不加工、不下结论）：');
  lines.push('');
  hits.forEach((h, i) => {
    lines.push('**' + (i + 1) + '. 《' + h.title + '》**　_' + h.kind + '_');
    if (h.snip) lines.push('> ' + h.snip);
    lines.push('参考：' + abs(h.url));
    lines.push('');
  });
  lines.push('---');
  lines.push('_（我是 AI 整理的，只负责找"站内有没有人写过这件事"，不判断茶好不好喝。以原文为准。'
    + '今天还能叫 ' + left + ' 次）_');
  return lines.join('\n');
}

function noHitReply(left) {
  return ['站内没搜到相关的内容 —— 是真没有，不是我没找。',
    '',
    '换个说法、或者用站内搜索再试一次：' + '/search',
    '',
    '_（我是 AI 整理的，' + '今天还能叫 ' + left + ' 次）_'].join('\n');
}

/* ── 落库：以机器人身份回一楼 ────────────────────────────────────────────── */

function postReply(ctx, tid, body) {
  const db = ctx.db();
  const now = Math.floor(Date.now() / 1000);
  const maxFloor = db.prepare('SELECT COALESCE(MAX(floor),0) m FROM posts WHERE topic_id=?').get(tid).m;
  const floor = maxFloor + 1;
  db.prepare('INSERT INTO posts (topic_id,user_id,user_name,floor,body,body_html,created_at) VALUES (?,?,?,?,?,?,?)')
    .run(tid, 0, BOT, floor, body, ctx.MD.render(body), now);
  db.prepare('UPDATE topics SET replies=replies+1, last_at=?, last_user=? WHERE id=?').run(now, BOT, tid);
  const t = db.prepare('SELECT cat_id FROM topics WHERE id=?').get(tid);
  if (t) db.prepare('UPDATE categories SET post_count=post_count+1, last_at=? WHERE id=?').run(now, t.cat_id);
  return floor;
}

/* ── 钩子 ────────────────────────────────────────────────────────────────── */

function afterPost(ev, ctx) {
  try {
    if (!ev || !ev.topicId || !ev.body) return;
    /* 自己说的话不再触发自己 —— 否则它引用一次"茶小二"就能自己跟自己聊起来 */
    if (String(ev.userName || '') === BOT) return;
    if (!TRIGGER.test(String(ev.body))) return;

    const db = ctx.db();
    const who = String(ev.userName || 'guest');
    const q = takeQuota(db, who);
    if (!q.ok) {
      console.log('  茶小二：' + who + ' 今天的 ' + DAILY + ' 次用完了，不回');
      return;
    }
    const ws = terms(ev.body);
    const tid = Number(ev.topicId);
    /* ★ 延迟 2 秒：别抢真人速度，也别让它一叫就冒出来像客服机器人 */
    setTimeout(() => {
      try {
        const hits = searchBbs(db, ws, 3).concat(searchBlog(ws, 3))
          .sort((a, b) => b.sc - a.sc).slice(0, 3)
          .filter(h => h.sc > 0);
        const body = hits.length ? buildReply(hits, q.left, ctx.ORIGIN) : noHitReply(q.left);
        const floor = postReply(ctx, tid, body);
        console.log('  茶小二：回在 topic#' + tid + ' ' + floor + ' 楼（' + hits.length + ' 条参考）');
      } catch (e) {
        console.log('  茶小二：回复失败 ' + (e && e.stack || e));
      }
    }, DELAY_MS);
  } catch (e) {
    console.log('  茶小二：afterPost 出错 ' + (e && e.stack || e));
  }
}

/* 这个插件没有自己的页面/API，mount 留空是**故意的**：
   它只在别人的帖子后面接话，不需要一个"茶小二主页"。 */
module.exports = { name: 'chaxiaoer', enabled, afterPost };

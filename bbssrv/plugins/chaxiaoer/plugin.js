'use strict';


const fs = require('fs');
const path = require('path');

const BOT = String(process.env.CX_BOT_NAME || '茶小二');
const BLOG_DB = String(process.env.CX_BLOG_DB || '/opt/chake-blog/data/content.db');
const BLOG_DOMAIN = String(process.env.CX_BLOG_DOMAIN || 'chake.org');
const DAILY = Math.max(1, Number(process.env.CX_DAILY) || 5);
const DELAY_MS = 2000;


const TRIGGER = /@?茶小二/;

function enabled() {
  return String(process.env.CX_ENABLED || '1') !== '0';
}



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



function ensureQuota(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS cx_usage (
    user_name TEXT NOT NULL COLLATE NOCASE,
    day       TEXT NOT NULL,
    n         INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (user_name, day)
  )`);
}

function today() {
  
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
    
    if (cjk.length >= 5) {
      let added = 0;
      for (let i = 0; i + 2 <= cjk.length && added < 4; i += 2) { push(cjk.slice(i, i + 2)); added++; }
    }
  }
  return out.slice(0, 6);
}

function searchBbs(db, ws, limit) {
  if (!ws.length) return [];
  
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



function afterPost(ev, ctx) {
  try {
    if (!ev || !ev.topicId || !ev.body) return;
    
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


module.exports = { name: 'chaxiaoer', enabled, afterPost };

'use strict';



const { db } = require('./db');
const T = require('./time');

const DAY = 86400;

function one(sql, ...args) {
  try { return Number(db.prepare(sql).get(...args).c) || 0; } catch (e) { return 0; }
}


const NO_REPLY_SQL = `SELECT COUNT(*) c FROM topics t
  WHERE t.deleted_at=0 AND t.approved=1 AND t.created_at < ?
    AND NOT EXISTS (SELECT 1 FROM posts p
      WHERE p.topic_id=t.id AND p.floor>1 AND p.deleted_at=0)`;


function stats(nowTs) {
  const now = Number(nowTs) || Math.floor(Date.now() / 1000);
  const d0 = T.dayStart(now);          
  const d0idx = T.dayIndex(now);

  const todayTopics = one('SELECT COUNT(*) c FROM topics WHERE deleted_at=0 AND approved=1 AND created_at>=?', d0);
  const todayPosts = one('SELECT COUNT(*) c FROM posts WHERE deleted_at=0 AND created_at>=?', d0);
  const todayLikes = one('SELECT COUNT(*) c FROM likes WHERE created_at>=?', d0);
  const todayActive = one(`SELECT COUNT(*) c FROM (
      SELECT user_name FROM topics WHERE deleted_at=0 AND created_at>=?
      UNION SELECT user_name FROM posts WHERE deleted_at=0 AND created_at>=?
      UNION SELECT user_name FROM likes WHERE created_at>=?
    )`, d0, d0, d0);

  
  const d7 = d0 - 6 * DAY;
  let rows = [];
  try {
    rows = db.prepare(`SELECT d, COUNT(*) c FROM (
        SELECT CAST((created_at + ${T.OFF}) / ${DAY} AS INTEGER) d, user_name
          FROM topics WHERE deleted_at=0 AND approved=1 AND created_at>=?
        UNION ALL
        SELECT CAST((created_at + ${T.OFF}) / ${DAY} AS INTEGER), user_name
          FROM posts WHERE deleted_at=0 AND created_at>=?
        UNION ALL
        SELECT CAST((created_at + ${T.OFF}) / ${DAY} AS INTEGER), user_name
          FROM likes WHERE created_at>=?
      ) GROUP BY d`).all(d7, d7, d7);
  } catch (e) { rows = []; }
  const byIdx = new Map(rows.map(r => [Number(r.d), Number(r.c)]));

  const series = [];
  for (let i = 6; i >= 0; i--) {
    const start = d0 - i * DAY;
    const idx = d0idx - i;
    series.push({
      start,
      
      label: T.day(start).slice(5),
      active: byIdx.get(idx) || 0,
      isToday: i === 0,
    });
  }
  const maxActive = series.reduce((m, s) => Math.max(m, s.active), 0);

  return {
    now, dayStart: d0,
    todayTopics, todayPosts, todayLikes, todayActive,
    zeroReply: one(NO_REPLY_SQL, now - DAY),
    series, maxActive,
    
    weekActive: series.reduce((s, x) => s + x.active, 0),
  };
}


function orphanList(limit, nowTs) {
  const n = Math.max(1, Math.min(200, Number(limit) || 50));
  const now = Number(nowTs) || Math.floor(Date.now() / 1000);
  try {
    return db.prepare(`SELECT t.id, t.title, t.user_name, t.created_at, t.views,
        c.slug cat_slug, c.name cat_name
      FROM topics t JOIN categories c ON c.id=t.cat_id
      WHERE t.deleted_at=0 AND t.approved=1 AND t.created_at < ?
        AND NOT EXISTS (SELECT 1 FROM posts p
          WHERE p.topic_id=t.id AND p.floor>1 AND p.deleted_at=0)
      ORDER BY t.created_at ASC
      LIMIT ${n}`).all(now - DAY);
  } catch (e) {
    return [];
  }
}


function sparkline(series, opt) {
  const o = opt || {};
  const W = Number(o.width) || 420;
  const H = Number(o.height) || 68;
  const pad = 4;
  const list = Array.isArray(series) ? series : [];
  if (!list.length) return '';
  const max = list.reduce((m, s) => Math.max(m, Number(s.active) || 0), 0);
  if (!max) {
    return `<p class="amuted asmall" style="margin:0">这 7 天没有人发帖或回帖。</p>`;
  }
  const stepX = (W - pad * 2) / Math.max(1, list.length - 1);
  const yOf = (v) => H - pad - (Number(v) || 0) / max * (H - pad * 2);
  const pts = list.map((s, i) => [pad + i * stepX, yOf(s.active)]);
  const d = pts.map((p, i) => (i ? 'L' : 'M') + p[0].toFixed(1) + ' ' + p[1].toFixed(1)).join(' ');
  
  const area = d + ` L${(pad + (list.length - 1) * stepX).toFixed(1)} ${H - pad} L${pad} ${H - pad} Z`;
  const dots = pts.map((p, i) =>
    `<circle cx="${p[0].toFixed(1)}" cy="${p[1].toFixed(1)}" r="${list[i].isToday ? 3 : 2}" fill="var(--brand,#3f81f0)"/>`).join('');
  const labels = list.map((s, i) =>
    `<text x="${(pad + i * stepX).toFixed(1)}" y="${H - 0.5}" font-size="9" fill="var(--ink-3,#8a94a6)" text-anchor="middle">${s.label.replace('-', '/')}</text>`).join('');
  return `<svg class="board-spark" viewBox="0 0 ${W} ${H + 12}" width="100%" height="${H + 12}" role="img"
    aria-label="近 7 天每天活跃人数：${list.map(s => s.label + ' ' + s.active).join('，')}">
    <path d="${area}" fill="var(--brand,#3f81f0)" opacity="0.10"/>
    <path d="${d}" fill="none" stroke="var(--brand,#3f81f0)" stroke-width="1.6" stroke-linejoin="round" stroke-linecap="round"/>
    ${dots}${labels}
  </svg>`;
}

module.exports = { stats, orphanList, sparkline, NO_REPLY_SQL };

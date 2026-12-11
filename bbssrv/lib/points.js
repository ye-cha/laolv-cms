'use strict';


const { db } = require('./db');


function setting(k, dflt) {
  try {
    const r = db.prepare('SELECT v FROM settings WHERE k=?').get(k);
    return r ? String(r.v) : dflt;
  } catch (e) { return dflt; }
}


const ACTIONS = [
  { key: 'topic',    field: 'topics',   name: '发主题', dflt: 5,  max: 100, note: '公开一篇新主题' },
  { key: 'reply',    field: 'replies',  name: '回帖',   dflt: 2,  max: 50,  note: '同一主题里最多计 N 条' },
  { key: 'liked',    field: 'liked',    name: '被赞',   dflt: 3,  max: 50,  note: '别人点了「有用」' },
  { key: 'accepted', field: 'accepted', name: '被采纳', dflt: 10, max: 200, note: '楼主把你的回复标为答案' },
  { key: 'digest',   field: 'digest',   name: '入选精华', dflt: 20, max: 200, note: '版主加了精华' },
];
const ACTION_BY_KEY = ACTIONS.reduce((m, x) => (m[x.key] = x, m), {});
const ACTION_KEYS = ACTIONS.map(x => x.key);


const LADDER = [
  { lv: 0, key: 'seed',   name: '新叶', min: 0,    note: '刚来' },
  { lv: 1, key: 'sprout', name: '初芽', min: 30,   note: '' },
  { lv: 2, key: 'leaf',   name: '展叶', min: 120,  note: '' },
  { lv: 3, key: 'branch', name: '分枝', min: 400,  note: '' },
  { lv: 4, key: 'tree',   name: '成树', min: 1200, note: '' },
  { lv: 5, key: 'grove',  name: '成林', min: 3000, note: '社区里说得上话的人' },
];
const LADDER_BY_LV = LADDER.reduce((m, x) => (m[x.lv] = x, m), {});


const ACHIEVEMENTS = [
  { key: 'first_topic', name: '开口',   icon: '🌱', need: c => c.topics >= 1,        hint: '发出第一篇主题' },
  { key: 'prolific',    name: '笔耕',   icon: '✍️', need: c => c.topics >= 30,       hint: '发满 30 篇主题' },
  { key: 'liked10',     name: '称善',   icon: '👍', need: c => c.liked >= 10,        hint: '被赞 10 次' },
  { key: 'accepted1',   name: '有问必答', icon: '✅', need: c => c.accepted >= 1,      hint: '有一条回复被采纳' },
  { key: 'accepted5',   name: '解铃人', icon: '🔑', need: c => c.accepted >= 5,      hint: '被采纳 5 次' },
  { key: 'digest1',     name: '入选精华', icon: '⭐', need: c => c.digest >= 1,       hint: '有主题被加精华' },
];


function intOf(raw, dflt, min, max) {
  if (raw === '' || raw === null || raw === undefined) return dflt;
  const v = Number(raw);
  if (!isFinite(v)) return dflt;
  return Math.max(min, Math.min(max, Math.floor(v)));
}

function rules() {
  const out = {};
  for (const a of ACTIONS) {
    out[a.key] = intOf(setting('pt_' + a.key, ''), a.dflt, 0, a.max);
  }
  out.replyCapPerTopic = intOf(setting('pt_reply_cap', ''), 3, 1, 100);
  return out;
}

function thresholds() {
  const out = { 0: 0 };
  for (let i = 1; i < LADDER.length; i++) {
    out[i] = intOf(setting('pt_lv' + i, ''), LADDER[i].min, 1, 1000000);
  }
  return out;
}


function statsOfMany(names) {
  const list = [...new Set((names || []).map(n => String(n || '').trim()).filter(Boolean))];
  const empty = { topics: 0, replies: 0, liked: 0, accepted: 0, digest: 0, points: 0 };
  const map = new Map();
  for (const n of list) map.set(n.toLowerCase(), Object.assign({}, empty));
  if (!list.length) return map;

  const ph = list.map(() => '?').join(',');
  const R = rules();
  const cap = R.replyCapPerTopic;

  const bump = (name, field, n) => {
    const k = String(name || '').toLowerCase();
    const row = map.get(k);
    if (row) row[field] += Number(n) || 0;
  };

  
  for (const r of db.prepare(`SELECT user_name u, COUNT(*) c FROM topics
      WHERE user_name COLLATE NOCASE IN (${ph})
        AND deleted_at=0 AND approved=1
      GROUP BY user_name COLLATE NOCASE`).all(...list)) bump(r.u, 'topics', r.c);

  
  const repRows = db.prepare(`SELECT p.user_name u, p.topic_id tid, COUNT(*) c
      FROM posts p JOIN topics t ON t.id = p.topic_id
      WHERE p.user_name COLLATE NOCASE IN (${ph})
        AND p.floor > 1 AND p.deleted_at = 0
        AND t.deleted_at = 0 AND t.approved = 1
      GROUP BY p.user_name COLLATE NOCASE, p.topic_id`).all(...list);
  for (const r of repRows) bump(r.u, 'replies', Math.min(Number(r.c) || 0, cap));

  
  for (const r of db.prepare(`SELECT p.user_name u, COUNT(*) c
      FROM likes l
      JOIN posts p ON p.id = l.post_id
      JOIN topics t ON t.id = p.topic_id
      WHERE p.user_name COLLATE NOCASE IN (${ph})
        AND l.user_name <> p.user_name COLLATE NOCASE
        AND p.deleted_at = 0 AND t.deleted_at = 0 AND t.approved = 1
      GROUP BY p.user_name COLLATE NOCASE`).all(...list)) bump(r.u, 'liked', r.c);

  
  for (const r of db.prepare(`SELECT p.user_name u, COUNT(*) c
      FROM topics t JOIN posts p ON p.id = t.solved_post_id
      WHERE p.user_name COLLATE NOCASE IN (${ph})
        AND t.solved = 1 AND t.solved_post_id > 0
        AND p.floor > 1
        AND t.user_name <> p.user_name COLLATE NOCASE
        AND t.deleted_at = 0 AND t.approved = 1
        AND p.deleted_at = 0
      GROUP BY p.user_name COLLATE NOCASE`).all(...list)) bump(r.u, 'accepted', r.c);

  
  for (const r of db.prepare(`SELECT user_name u, COUNT(*) c FROM topics
      WHERE user_name COLLATE NOCASE IN (${ph})
        AND digest = 1 AND deleted_at = 0 AND approved = 1
      GROUP BY user_name COLLATE NOCASE`).all(...list)) bump(r.u, 'digest', r.c);

  for (const row of map.values()) row.points = scoreOfCounts(row, R);
  return map;
}


function scoreOfCounts(c, R) {
  const r = R || rules();
  return (Number(c.topics) || 0) * r.topic
    + (Number(c.replies) || 0) * r.reply
    + (Number(c.liked) || 0) * r.liked
    + (Number(c.accepted) || 0) * r.accepted
    + (Number(c.digest) || 0) * r.digest;
}

function statsOf(name) {
  const m = statsOfMany([name]);
  const k = String(name || '').trim().toLowerCase();
  return m.get(k) || { topics: 0, replies: 0, liked: 0, accepted: 0, digest: 0, points: 0 };
}

function levelOf(points) {
  const t = thresholds();
  let lv = 0;
  for (let i = 1; i < LADDER.length; i++) if (points >= t[i]) lv = i;
  return lv;
}

function badgesOf(c) {
  return ACHIEVEMENTS.filter(a => {
    try { return !!a.need(c); } catch (e) { return false; }
  }).map(a => ({ key: a.key, name: a.name, icon: a.icon, hint: a.hint }));
}


function profileOf(name) {
  const c = statsOf(name);
  const R = rules();
  const t = thresholds();
  const lv = levelOf(c.points);
  const cur = LADDER_BY_LV[lv] || LADDER[0];
  const next = LADDER_BY_LV[lv + 1] || null;
  const items = ACTIONS.map(a => ({
    key: a.key, name: a.name, count: c[a.field] || 0,
    unit: R[a.key], sub: (c[a.field] || 0) * R[a.key],
  })).filter(x => x.count > 0);
  return {
    name: String(name || ''),
    points: c.points,
    level: lv,
    levelName: cur.name,
    levelNote: cur.note,
    nextLevel: next ? next.lv : null,
    nextName: next ? next.name : '',
    need: next ? Math.max(0, (t[next.lv] || next.min) - c.points) : 0,
    counts: c,
    items,
    badges: badgesOf(c),
    maxLevel: LADDER.length - 1,
  };
}


function badgesOfMany(names) {
  const m = statsOfMany(names);
  const out = new Map();
  for (const [k, c] of m) {
    const lv = levelOf(c.points);
    const cur = LADDER_BY_LV[lv] || LADDER[0];
    out.set(k, { points: c.points, level: lv, name: cur.name });
  }
  return out;
}


function distribution() {
  const rows = db.prepare(`SELECT user_name u FROM (
      SELECT user_name FROM topics WHERE deleted_at=0 AND approved=1
      UNION SELECT user_name FROM posts WHERE deleted_at=0
    ) WHERE user_name <> '' GROUP BY user_name COLLATE NOCASE`).all();
  const names = rows.map(r => r.u);
  const m = statsOfMany(names);
  const buckets = LADDER.map(() => 0);
  const th = thresholds();
  for (const c of m.values()) {
    let lv = 0;
    for (let i = 1; i < LADDER.length; i++) if (c.points >= th[i]) lv = i;
    buckets[lv] += 1;
  }
  return LADDER.map((x, i) => ({ level: x.lv, name: x.name, users: buckets[i] }));
}


function topUsers(limit) {
  const n = Math.max(1, Math.min(50, Number(limit) || 20));
  const rows = db.prepare(`SELECT user_name u FROM (
      SELECT user_name FROM topics WHERE deleted_at=0 AND approved=1
      UNION SELECT user_name FROM posts WHERE deleted_at=0
    ) WHERE user_name <> '' GROUP BY user_name COLLATE NOCASE`).all();
  const m = statsOfMany(rows.map(r => r.u));
  const all = [...m.entries()].map(([k, c]) => ({
    name: k, points: c.points, topics: c.topics, replies: c.replies,
    liked: c.liked, accepted: c.accepted, digest: c.digest,
  })).filter(x => x.points > 0).sort((a, b) => b.points - a.points);
  return all.slice(0, n);
}


function saveRules(obj) {
  const b = obj || {};
  const clampTo = (v, a) => intOf(v, a.dflt, 0, a.max);
  const applied = {};
  for (const a of ACTIONS) {
    if (b[a.key] === undefined) continue;
    const v = clampTo(b[a.key], a);
    db.prepare('INSERT INTO settings (k,v) VALUES (?,?) ON CONFLICT(k) DO UPDATE SET v=excluded.v')
      .run('pt_' + a.key, String(v));
    applied[a.key] = v;
  }
  if (b.replyCapPerTopic !== undefined) {
    const v = intOf(b.replyCapPerTopic, 3, 1, 100);
    db.prepare('INSERT INTO settings (k,v) VALUES (?,?) ON CONFLICT(k) DO UPDATE SET v=excluded.v')
      .run('pt_reply_cap', String(v));
    applied.replyCapPerTopic = v;
  }
  for (let i = 1; i < LADDER.length; i++) {
    if (b['lv' + i] === undefined) continue;
    const v = intOf(b['lv' + i], LADDER[i].min, 1, 1000000);
    db.prepare('INSERT INTO settings (k,v) VALUES (?,?) ON CONFLICT(k) DO UPDATE SET v=excluded.v')
      .run('pt_lv' + i, String(v));
    applied['lv' + i] = v;
  }
  return applied;
}


function ladder() {
  const th = thresholds();
  return LADDER.map(x => ({
    level: x.lv, key: x.key, name: x.name, note: x.note,
    min: th[x.lv] || 0,
  }));
}

module.exports = {
  ACTIONS, ACTION_KEYS, ACTION_BY_KEY, LADDER, LADDER_BY_LV, ACHIEVEMENTS,
  rules, thresholds, ladder, statsOf, statsOfMany, scoreOfCounts,
  levelOf, badgesOf, badgesOfMany, profileOf, distribution, topUsers, saveRules,
};

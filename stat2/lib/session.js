'use strict';

const crypto = require('crypto');

const SESSION_GAP = 1800; 
const CACHE_MAX = 20000;

const cur = new Map();

function newId() { return crypto.randomBytes(9).toString('hex'); }

function cacheSet(k, v) {
  if (cur.size >= CACHE_MAX) cur.clear(); 
  cur.set(k, v);
}

function findRecent(db, siteId, vid) {
  return db.prepare(
    'SELECT id, start_ts, end_ts FROM sessions WHERE site_id=? AND vid=? ORDER BY end_ts DESC LIMIT 1'
  ).get(siteId, vid);
}

function touchSession(db, v) {
  const key = `${v.site_id}|${v.vid}`;
  let s = cur.get(key) || null;

  if (s && (v.ts - s.end_ts > SESSION_GAP || v.ts < s.end_ts - SESSION_GAP)) s = null;

  if (!s) {
    const row = findRecent(db, v.site_id, v.vid);
    if (row && v.ts >= row.end_ts - SESSION_GAP && v.ts - row.end_ts <= SESSION_GAP) s = row;
  }

  if (s) {
    const end = Math.max(s.end_ts, v.ts);
    
    db.prepare(`UPDATE sessions SET end_ts=?, pv=pv+1, exit_path=?, dur=?,
        host=CASE WHEN COALESCE(host,'')='' THEN ? ELSE host END WHERE id=?`)
      .run(end, v.path, Math.max(0, end - s.start_ts), v.host || '', s.id);
    cacheSet(key, { id: s.id, start_ts: s.start_ts, end_ts: end });
    return { session_id: s.id, is_new: false };
  }

  const id = newId();
  const ever = db.prepare('SELECT 1 FROM sessions WHERE site_id=? AND vid=? LIMIT 1').get(v.site_id, v.vid);
  const isNew = ever ? 0 : 1;
  
  db.prepare(`INSERT INTO sessions (
      id, site_id, vid, start_ts, end_ts, pv, dur, entry_path, exit_path,
      src_category, src_name, src_term, device, os, browser, lang, tz,
      geo_country, geo_region, geo_city, geo_isp, ip, ip_prefix, ip_hash, is_new, bounce, host)
    VALUES (?,?,?,?,?,1,0,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,0,?)`)
    .run(id, v.site_id, v.vid, v.ts, v.ts, v.path, v.path,
      v.src_category, v.src_name, v.src_term, v.device, v.os, v.browser, v.lang || '', v.tz || '',
      v.geo_country || '', v.geo_region || '', v.geo_city || '', v.geo_isp || '',
      v.ip || '', v.ip_prefix || '', v.ip_hash || '', isNew, v.host || '');
  cacheSet(key, { id, start_ts: v.ts, end_ts: v.ts });
  return { session_id: id, is_new: isNew === 1 };
}

function finalizeSessions(db, ids) {
  const st = db.prepare(
    'UPDATE sessions SET dur = MAX(0, end_ts - start_ts), bounce = CASE WHEN pv=1 THEN 1 ELSE 0 END WHERE id=?'
  );
  for (const id of new Set(ids)) st.run(id);
}

function applyLeave(db, v) {
  if (v.scroll_max == null) return;
  let s = cur.get(`${v.site_id}|${v.vid}`);
  if (!s) {
    const row = findRecent(db, v.site_id, v.vid);
    if (!row || Math.abs(v.ts - row.end_ts) > SESSION_GAP) return;
    s = row;
  }
  db.prepare(`UPDATE sessions SET scroll_avg = CASE
      WHEN scroll_avg IS NULL THEN ?
      ELSE CAST((scroll_avg + ?) / 2 AS INTEGER) END
    WHERE id=?`).run(v.scroll_max, v.scroll_max, s.id);
}

function clearSessionCache() { cur.clear(); }

module.exports = { SESSION_GAP, touchSession, finalizeSessions, applyLeave, clearSessionCache };

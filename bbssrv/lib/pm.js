'use strict';

const { db } = require('./db');

const MAX_LEN = 2000;
const NAME_RE = /^[\w.@\-\u4e00-\u9fa5]{1,40}$/u;

function norm(s) { return String(s || '').trim(); }

function validName(s) { return NAME_RE.test(norm(s)); }

function unread(name) {
  const n = norm(name);
  if (!n) return 0;
  try {
    return db.prepare('SELECT COUNT(*) c FROM messages WHERE to_name=? AND read_at=0 AND to_deleted=0')
      .get(n).c || 0;
  } catch (e) { return 0; }
}

function unreadByPeer(name) {
  const n = norm(name);
  if (!n) return {};
  const rows = db.prepare(`SELECT from_name AS peer, COUNT(*) c FROM messages
    WHERE to_name=? AND read_at=0 AND to_deleted=0 GROUP BY from_name`).all(n);
  const out = {};
  for (const r of rows) out[String(r.peer).toLowerCase()] = r.c;
  return out;
}

function threads(name, limit) {
  const n = norm(name);
  if (!n) return [];
  const rows = db.prepare(`
    SELECT CASE WHEN from_name = ? THEN to_name ELSE from_name END AS peer,
           MAX(id) AS last_id
    FROM messages
    WHERE (from_name = ? OR to_name = ?)
      AND (CASE WHEN from_name = ? THEN from_deleted ELSE to_deleted END) = 0
    GROUP BY peer
    ORDER BY last_id DESC
    LIMIT ?`).all(n, n, n, n, Math.min(60, Math.max(1, Number(limit) || 30)));

  if (!rows.length) return [];
  const un = unreadByPeer(n);
  const get = db.prepare('SELECT * FROM messages WHERE id=?');
  return rows.map(r => {
    const m = get.get(r.last_id) || {};
    const mine = sameUser(m.from_name, n);
    return {
      peer: r.peer,
      at: Number(m.created_at) || 0,
      body: String(m.body || ''),
      mine,
      unread: un[String(r.peer).toLowerCase()] || 0,
    };
  });
}

function thread(name, peer, limit) {
  const me = norm(name);
  const you = norm(peer);
  if (!me || !you) return [];
  const rows = db.prepare(`
    SELECT * FROM messages
    WHERE ((from_name=? AND to_name=?) OR (from_name=? AND to_name=?))
      AND ((from_name=? AND from_deleted=0) OR (to_name=? AND to_deleted=0))
    ORDER BY id DESC
    LIMIT ?`).all(me, you, you, me, me, me, Math.min(200, Math.max(1, Number(limit) || 200)));
  return rows.reverse();
}

function markRead(name, peer) {
  const me = norm(name);
  const you = norm(peer);
  if (!me || !you) return 0;
  return db.prepare(`UPDATE messages SET read_at=?
    WHERE to_name=? AND from_name=? AND read_at=0 AND to_deleted=0`)
    .run(Math.floor(Date.now() / 1000), me, you).changes || 0;
}

function send(o) {
  const from = norm(o && o.from);
  const to = norm(o && o.to);
  const body = String((o && o.body) || '').replace(/\r\n/g, '\n').trim();

  if (!from) return { ok: false, err: 'login' };
  if (!to || !validName(to)) return { ok: false, err: 'name' };
  if (sameUser(from, to)) return { ok: false, err: 'self' };
  if (!body) return { ok: false, err: 'body' };
  if (body.length > MAX_LEN) return { ok: false, err: 'long' };

  try {
    const info = db.prepare(`INSERT INTO messages (from_name,to_name,body,read_at,from_deleted,to_deleted,created_at)
      VALUES (?,?,?,0,0,0,?)`).run(from, to, body, Math.floor(Date.now() / 1000));
    return { ok: true, id: Number(info.lastInsertRowid) };
  } catch (e) {
    console.error('[bbs] pm send failed', e && e.message);
    return { ok: false, err: 'fail' };
  }
}

function hide(name, peer) {
  const me = norm(name);
  const you = norm(peer);
  if (!me || !you) return 0;
  return db.prepare(`UPDATE messages SET
      from_deleted = CASE WHEN from_name = ? THEN 1 ELSE from_deleted END,
      to_deleted   = CASE WHEN to_name   = ? THEN 1 ELSE to_deleted END
    WHERE (from_name=? AND to_name=?) OR (from_name=? AND to_name=?)`)
    .run(me, me, me, you, you, me).changes || 0;
}

function summaryFor(name, limit) {
  const n = norm(name);
  if (!n) return { unread: 0, threads: [] };
  const list = threads(n, Math.min(20, Number(limit) || 8));
  return {
    unread: unread(n),
    threads: list.map(t => ({ peer: t.peer, at: t.at, mine: !!t.mine, unread: t.unread })),
  };
}

function sameUser(a, b) {
  return !!a && !!b && String(a).toLowerCase() === String(b).toLowerCase();
}

module.exports = {
  MAX_LEN, validName, sameUser,
  unread, unreadByPeer, threads, thread, markRead, send, hide, summaryFor,
};

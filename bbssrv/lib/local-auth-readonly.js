'use strict';


const crypto = require('node:crypto');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');

const DB_FILE = process.env.CONTENT_DB
  || path.join(__dirname, '..', '..', 'kangri-prod', 'data', 'content.db');

let db = null;
function open() {
  if (db) return db;
  db = new DatabaseSync(DB_FILE, { readOnly: true });
  db.exec('PRAGMA busy_timeout = 3000');
  return db;
}

const sha256 = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');

function shape(u) {
  if (!u) return null;
  return {
    id: Number(u.id) || 0,
    username: String(u.username || ''),
    nickname: String(u.display_name || u.username || ''),
    avatar: String(u.avatar || ''),
    bio: String(u.bio || ''),
    role: String(u.role || 'subscriber'),
    createdAt: u.created_at ? Math.floor(new Date(String(u.created_at).replace(' ', 'T')).getTime() / 1000) : 0,
  };
}

function userOf(token) {
  if (!token) return null;
  try {
    const d = open();
    const row = d.prepare('SELECT user_id, expires_at FROM sessions WHERE token_hash=? LIMIT 1').get(sha256(token));
    if (!row) return null;
    if (Number(row.expires_at) < Date.now()) return null;
    const u = d.prepare('SELECT * FROM users WHERE id=? LIMIT 1').get(Number(row.user_id));
    return shape(u);
  } catch (e) { return null; }
}

function byId(id) {
  const n = Number(id) || 0;
  if (!n) return null;
  try { return shape(open().prepare('SELECT * FROM users WHERE id=? LIMIT 1').get(n)); }
  catch (e) { return null; }
}

module.exports = { userOf, byId, DB_FILE };

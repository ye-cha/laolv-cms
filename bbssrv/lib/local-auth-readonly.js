'use strict';
/**
 * 本地账号只读适配（2026-11-30）
 * ---------------------------------------------------------------------------
 * bbssrv 在独立站上要读"本站的账号"（content.db 的 users + sessions），
 * 但**不能把 blogsrv 的 local-auth.js 整个 require 进来** —— 那是博客侧的模块，
 * 里面带着 bcrypt 和注册/改密逻辑，论坛一份都不需要，多引一次就多一个耦合点。
 *
 * 所以这里只做两件最小的事：
 *   · userOf(token)  —— 由 lvlsess 的 token 换用户（查 sessions → users）
 *   · byId(id)       —— 头像/昵称等资料
 *
 * ★ token 在 sessions 表里存的是 sha256，这个库不存明文。
 * ★ 库路径由 CONTENT_DB 指定（kangri 是 /opt/kangri-prod/data/content.db）。
 *   一定要**只读**打开：论坛不该写博客的库。
 */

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

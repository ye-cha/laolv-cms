'use strict';
/**
 * 本地账号系统（2026-11-30）
 * ---------------------------------------------------------------------------
 * 老吕：「kangri.org 是独立站点，不需要和 laolv.org 有任何关系」。
 *
 * 原来这篇的登录/会话/退出**全部转发**到 `https://laolv.org/account-api`
 * （accountd 容器）。那是个七频道共用的账号中心 —— 独立站挂着它，
 * 等于把自己的钥匙串放在别人家里：
 *   · kangri.org 想换密码，得去 laolv.org
 *   · laolv.org 挂了，kangri.org 谁也登不进来
 *   · 每次请求都要跨一次网（首尔 ←→ laolv 那台机器）
 *
 * 所以这里实现一份**最小但完整**的本地账号：
 *   · 校验：users 表的 bcrypt hash（与 accountd 同算法，历史密码不用重置）
 *   · 会话：`lvlsess` cookie → `sessions` 表（token 只存 sha256，不存明文）
 *   · 注册：新用户写本库 users 表
 *   · 退出：删自己那一行
 *
 * ★ 只在 `AUTH_LOCAL=1` 时启用。laolv.org / xuecha.org 仍然走 accountd，
 *   一行不受影响（这是站点级开关，不是全局替换）。
 *
 * ★ 占位账号：库里 41 个用户中，40 个的密码是 `$2y$10$KGARCHIVEPLACEHOLDER…`
 *   —— 那是导入论坛作者时造的假 hash，本意就是"永远登不进来"。
 *   compareSync 对它们一律返回 false，行为正确。只有真正设过密码的账号能登录。
 */

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const bcrypt = require('./vendor/bcrypt.min.js');

/* ★ 必须自己开一个**可写**连接（2026-11-30）。
   `D.open()` 是 `readOnly: true` 打开的（博客内容库本该只读）——
   直接拿它建会话就是 `attempt to write a readonly database`，登录 500。
   user-db.js 早就是这么做的（它有自己的 wdb），这里照同一个模式来。 */
const DB_FILE = process.env.CONTENT_DB
  || path.join(__dirname, '..', 'data', 'content.db');

let wdb = null;
function db() {
  if (wdb) return wdb;
  wdb = new DatabaseSync(DB_FILE);
  wdb.exec('PRAGMA busy_timeout = 4000');
  /* ★ 拿到可写连接的这一刻就把 P0-12 的列补上。
     原来只在 ensure() 里补（那是登录/建会话时调的），而**建第一个管理员**
     发生在安装向导里、比登录更早 —— 于是 INSERT 直接抛
     "table users has no column named must_change_pw"，装站 500。
     列迁移要跟着"可写连接"走，不能跟着某一条业务路径走。 */
  try {
    const cols = wdb.prepare('SELECT name FROM pragma_table_info(?)').all('users').map(c => c.name);
    if (cols.length && !cols.includes('must_change_pw')) {
      wdb.exec('ALTER TABLE users ADD COLUMN must_change_pw INTEGER NOT NULL DEFAULT 0');
    }
  } catch (e) { /* 没有 users 表就跳过（新库由建表语句负责） */ }
  return wdb;
}

const COOKIE = 'lvlsess';
const TTL_MS = 30 * 24 * 3600 * 1000;   // 30 天（与平台其他站一致）

/* ── 表：惰性创建 ──────────────────────────────────────────────────────────
   不写迁移脚本：这张表只有本模块用，第一次用到时建出来即可。
   ★ token 存 sha256：库被拖走也拿不到能直接用的 cookie 值。 */
let inited = null;
function ensure(db) {
  if (inited === db) return;
  db.exec(`
    CREATE TABLE IF NOT EXISTS sessions (
      id         INTEGER PRIMARY KEY AUTOINCREMENT,
      token_hash TEXT NOT NULL UNIQUE,
      user_id    INTEGER NOT NULL,
      ua         TEXT,
      ip         TEXT,
      created_at TEXT NOT NULL,
      expires_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS ix_sessions_user ON sessions(user_id);
    CREATE INDEX IF NOT EXISTS ix_sessions_exp  ON sessions(expires_at);
  `);
  /* P0-12：users 补一列 must_change_pw（老库没有）。
     ★ 包在 try 里：content.db 有时是以"能登录但不该改表"的身份打开的，
       这里失败不该让整站起不来 —— 只是"一次性口令"这条功能降级。 */
  try {
    const cols = db.prepare('SELECT name FROM pragma_table_info(?)').all('users').map(c => c.name);
    if (!cols.includes('must_change_pw')) {
      db.exec('ALTER TABLE users ADD COLUMN must_change_pw INTEGER NOT NULL DEFAULT 0');
    }
  } catch (e) { /* 只读连接或没有 users 表：跳过 */ }
  inited = db;
}

const nowIso = () => new Date().toISOString();
const sha256 = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');

/** 从 cookie 头里取 token */
function tokenOf(cookieHeader) {
  const m = String(cookieHeader || '').match(/(?:^|;\s*)lvlsess=([0-9a-f]{64})/);
  return m ? m[1] : '';
}

/** 校验密码。返回用户行或 null。 */
function verify(db, username, password) {
  ensure(db);
  const u = db.prepare('SELECT * FROM users WHERE username=? OR email=? LIMIT 1')
    .get(String(username || '').trim(), String(username || '').trim().toLowerCase());
  if (!u) {
    /* ★ 防用户枚举：账号不存在也跑一次 bcrypt，让耗时与"密码错"一致。
       不这么做，攻击者用响应时间就能列出哪些账号真实存在。 */
    try { bcrypt.compareSync(String(password || ''), bcrypt.hashSync('x', 10)); } catch (e) { /* ignore */ }
    return null;
  }
  if (String(u.status || '') !== 'active' && String(u.status || '') !== '') return null;
  const hash = String(u.password || '');
  /* 占位 hash（长度不足或不是 bcrypt 格式）直接判失败，不浪费 100ms */
  if (!/^\$2[aby]\$\d{2}\$/.test(hash) || hash.length < 55) return null;
  let ok = false;
  try { ok = bcrypt.compareSync(String(password || ''), hash); } catch (e) { ok = false; }
  return ok ? u : null;
}

/** 建会话，返回 token（明文只出现这一次）。 */
function createSession(db, user, ua, ip) {
  ensure(db);
  const token = crypto.randomBytes(32).toString('hex');
  const exp = Date.now() + TTL_MS;
  db.prepare('INSERT INTO sessions(token_hash,user_id,ua,ip,created_at,expires_at) VALUES(?,?,?,?,?,?)')
    .run(sha256(token), Number(user.id), String(ua || '').slice(0, 200), String(ip || '').slice(0, 60), nowIso(), exp);
  /* 顺手清过期行：一天清一次就够，放在这里因为登录不是高频操作 */
  try { db.prepare('DELETE FROM sessions WHERE expires_at<?').run(Date.now()); } catch (e) { /* ignore */ }
  return token;
}

/** 用 cookie 取用户。过期/不存在返回 null。 */
function userOf(db, cookieHeader) {
  const token = tokenOf(cookieHeader);
  if (!token) return null;
  ensure(db);
  const row = db.prepare('SELECT user_id, expires_at FROM sessions WHERE token_hash=? LIMIT 1').get(sha256(token));
  if (!row) return null;
  if (Number(row.expires_at) < Date.now()) {
    try { db.prepare('DELETE FROM sessions WHERE token_hash=?').run(sha256(token)); } catch (e) { /* ignore */ }
    return null;
  }
  const u = db.prepare('SELECT * FROM users WHERE id=? LIMIT 1').get(Number(row.user_id));
  if (!u) return null;
  return {
    id: Number(u.id),
    username: String(u.username || ''),
    nickname: String(u.display_name || u.username || ''),
    email: String(u.email || ''),
    role: String(u.role || 'subscriber'),
    avatar: String(u.avatar || ''),
    /* P0-12：一次性口令没换掉就进不了后台（门禁在 server.js 的 /admin 分支）。
       ★ 老库没有这一列时给 false —— 不要因为缺列把所有人挡在后台外面。 */
    mustChangePw: !!u.must_change_pw,
  };
}

/** 注册。重名/重邮箱返回 { err }。 */
function register(db, username, password, email, nickname) {
  ensure(db);
  const un = String(username || '').trim();
  const pw = String(password || '');
  if (un.length < 2 || un.length > 20) return { err: '账号要 2–20 个字符。' };
  if (!/^[\w\u4e00-\u9fa5.-]+$/.test(un)) return { err: '账号只能用中英文、数字、下划线、点和短横线。' };
  if (pw.length < 6) return { err: '密码至少 6 位。' };
  if (pw.length > 72) return { err: '密码太长了（bcrypt 上限 72 字节）。' };

  const dup = db.prepare('SELECT id FROM users WHERE username=? LIMIT 1').get(un);
  if (dup) return { err: '这个账号已经被用了。' };
  const em = String(email || '').trim().toLowerCase();
  if (em) {
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(em)) return { err: '邮箱格式不对。' };
    const d2 = db.prepare('SELECT id FROM users WHERE lower(email)=? LIMIT 1').get(em);
    if (d2) return { err: '这个邮箱已经注册过了。' };
  }

  const hash = bcrypt.hashSync(pw, 10);
  const t = nowIso();
  /* ★ 必须补全所有 NOT NULL 列（2026-11-30）：
     users 表的 bio / avatar / website / last_login_ip 都是 NOT NULL 且无默认值 ——
     少给一列就是 `NOT NULL constraint failed: users.bio`，注册直接 500。 */
  const r = db.prepare(
    'INSERT INTO users(username,email,password,role,display_name,bio,avatar,website,last_login_ip,status,created_at,updated_at)'
    + ' VALUES(?,?,?,?,?,?,?,?,?,?,?,?)'
  ).run(un, em, hash, 'subscriber', String(nickname || un).slice(0, 20),
    '', '', '', '', 'active', t, t);
  return { id: Number(r.lastInsertRowid) };
}

/** 改密码（用户中心用）。返回 { err } 或 {}。 */
function changePassword(db, userId, oldPw, newPw) {
  ensure(db);
  const u = db.prepare('SELECT password FROM users WHERE id=? LIMIT 1').get(Number(userId));
  if (!u) return { err: '账号不存在。' };
  const hash = String(u.password || '');
  if (!/^\$2[aby]\$\d{2}\$/.test(hash)) return { err: '这个账号没有本地密码，无法在此修改。' };
  let ok = false;
  try { ok = bcrypt.compareSync(String(oldPw || ''), hash); } catch (e) { ok = false; }
  if (!ok) return { err: '原密码不对。' };
  if (String(newPw || '').length < 6) return { err: '新密码至少 6 位。' };
  /* ★ P0-12：改密必须同时清掉 must_change_pw，否则「必须改密码」变成一个死循环 ——
     改完了标记还在，永远进不了后台。这一条不写，第一个装站的人就被锁死。 */
  db.prepare('UPDATE users SET password=?, must_change_pw=0, updated_at=? WHERE id=?')
    .run(bcrypt.hashSync(String(newPw), 10), nowIso(), Number(userId));
  /* 改密后把这个用户其它会话踢掉（安全惯例）；当前这条也一并清，让前端重新登录 */
  try { db.prepare('DELETE FROM sessions WHERE user_id=?').run(Number(userId)); } catch (e) { /* ignore */ }
  return {};
}

/** 退出：删当前 token。 */
function logout(db, cookieHeader) {
  const token = tokenOf(cookieHeader);
  if (!token) return;
  ensure(db);
  try { db.prepare('DELETE FROM sessions WHERE token_hash=?').run(sha256(token)); } catch (e) { /* ignore */ }
}

/** Set-Cookie 头（Secure + HttpOnly + SameSite=Lax，与平台一致） */
function cookieHeader(token, domain) {
  if (!token) {
    /* 退出：清 cookie。Domain 要带上，否则清不掉同域下的旧值 */
    return `${COOKIE}=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax; Secure` + (domain ? `; Domain=${domain}` : '');
  }
  return `${COOKIE}=${token}; Path=/; Max-Age=${Math.floor(TTL_MS / 1000)}; HttpOnly; SameSite=Lax; Secure`
    + (domain ? `; Domain=${domain}` : '');
}

module.exports = { COOKIE, db, tokenOf, verify, createSession, userOf, register, changePassword, logout, cookieHeader, sha256 };

'use strict';

const http = require('http');
const https = require('https');
const crypto = require('crypto');

const BASE = (process.env.ACCOUNTD || 'http://accountd:3200').replace(/\/$/, '');
const TIMEOUT_MS = Number(process.env.ACCOUNTD_TIMEOUT_MS || 2500);
const COOKIE = process.env.ACCOUNTD_COOKIE || 'lvsess';

const TTL_OK = 15000;       // 正常缓存
const TTL_STALE = 600000;   // accountd 不可达时，已登录者继续可用多久

const ACCOUNTD_PW = '!accountd';

/**
 * ★ 本地账号（2026-12-01）
 * ---------------------------------------------------------------------------
 * 设计要求（老吕）：「每个模块可以单独 + 用户中心使用」。
 * 原来统计后台的身份**只能**问 ACCOUNTD —— 单独部署一个统计站就得先起账号中心。
 * `AUTH_LOCAL=1` 时改为读本站 content.db 的 users + sessions（只读），
 * 再照常走 shape()/ensureLocal()，让统计自己的 users 表里也有一份。
 */
const AUTH_LOCAL = String(process.env.AUTH_LOCAL || '') === '1';
let _la = null;
function localAuth() {
  if (_la !== null) return _la;
  try { _la = require('./local-auth-readonly'); } catch (e) { _la = false; }
  return _la;
}

const cache = new Map();    // token → { acct, at, down:boolean }
let seq = 0;

function tokenOf(req) {
  const raw = String((req && req.headers && req.headers.cookie) || '');
  const m = new RegExp('(?:^|;\\s*)' + COOKIE + '=([^;]+)').exec(raw);
  return m ? decodeURIComponent(m[1]) : '';
}

function askAccountd(token) {
  return new Promise(resolve => {
    let u;
    try { u = new URL(BASE + '/api/session'); } catch (e) { return resolve({ down: true }); }
    const mod = u.protocol === 'https:' ? https : http;
    const r = mod.request({
      method: 'GET',
      hostname: u.hostname,
      port: u.port || (u.protocol === 'https:' ? 443 : 80),
      path: u.pathname,
      timeout: TIMEOUT_MS,
      headers: { cookie: COOKIE + '=' + encodeURIComponent(token), accept: 'application/json' },
    }, res => {
      let d = '';
      res.on('data', c => { d += c; });
      res.on('end', () => {
        let j = null;
        try { j = JSON.parse(d); } catch (e) { /* 非 JSON */ }
        if (res.statusCode === 200 && j) {
          return resolve(j.loggedIn && j.user ? { acct: j.user } : { none: true });
        }
        if (res.statusCode >= 500) return resolve({ down: true });
        resolve({ none: true });
      });
    });
    r.on('timeout', () => { r.destroy(); resolve({ down: true }); });
    r.on('error', () => resolve({ down: true }));
    r.end();
  });
}

function ensureLocal(db, acct) {
  const uname = String((acct && acct.username) || '').trim();
  const mail = String((acct && acct.email) || '').trim().toLowerCase();
  let row = null;
  if (uname) row = db.prepare('SELECT * FROM users WHERE email=?').get(uname);
  if (!row && mail) row = db.prepare('SELECT * FROM users WHERE email=?').get(mail);

  if (row) {
    if (row.pw_hash !== ACCOUNTD_PW) {
      try { db.prepare('UPDATE users SET pw_hash=? WHERE id=?').run(ACCOUNTD_PW, row.id); } catch (e) {}
      row.pw_hash = ACCOUNTD_PW;
    }
    const nick = String(acct.nickname || '').trim().slice(0, 20);
    if (nick && nick !== row.nickname) {
      try { db.prepare('UPDATE users SET nickname=? WHERE id=?').run(nick, row.id); } catch (e) {}
      row.nickname = nick;
    }
    return row;
  }

  const now = Math.floor(Date.now() / 1000);
  const hasAdmin = !!db.prepare("SELECT 1 FROM users WHERE role='admin' LIMIT 1").get();
  const role = (!hasAdmin && acct.role === 'admin') ? 'admin' : 'user';
  let approved = (acct.approved || role === 'admin') ? 1 : 0;
  if (role !== 'admin') approved = 0;

  const name = uname || mail;
  const info = db.prepare(`INSERT INTO users
    (email,pw_hash,created_at,nickname,role,pw_changed_at,approved,approved_at,audit_note,tier)
    VALUES (?,?,?,?,?,?,?,?,?,?)`)
    .run(name, ACCOUNTD_PW, now, String(acct.nickname || name).slice(0, 20), role, now,
      approved, approved ? now : 0,
      approved ? '来自统一账号中心' : '来自统一账号中心，待开通统计权限',
      acct.tier === 'vip' ? 'vip' : 'free');
  return db.prepare('SELECT * FROM users WHERE id=?').get(Number(info.lastInsertRowid));
}

async function resolve(req, db) {
  const token = tokenOf(req);
  if (!token) return null;
  const id = crypto.createHash('sha256').update(token).digest('hex').slice(0, 24);

  const hit = cache.get(id);
  const now = Date.now();
  if (hit && now - hit.at < TTL_OK) return hit.acct ? shape(db, hit.acct) : null;

  /* 本地账号：不发 HTTP，直接查本库 */
  if (AUTH_LOCAL) {
    const LA = localAuth();
    const u = LA ? LA.userOf(token) : null;
    if (!u) { cache.delete(id); return null; }
    /* 映射成 accountd 的形状，下游 shape()/ensureLocal() 一行都不用改 */
    const acct = {
      id: Number(u.id) || 0,
      username: String(u.username || ''),
      nickname: String(u.nickname || ''),
      email: String(u.username || ''),      // stat2 的 users.email 是账号名
      role: String(u.role || 'subscriber'),
    };
    cache.set(id, { acct, at: now, down: false });
    return shape(db, acct);
  }

  const r = await askAccountd(token);
  if (r.acct) {
    cache.set(id, { acct: r.acct, at: now, down: false });
    return shape(db, r.acct);
  }
  if (r.down) {
    if (hit && hit.acct && now - hit.at < TTL_STALE) return shape(db, hit.acct);
    return null;
  }
  cache.delete(id);
  return null;
}

function shape(db, acct) {
  let u = null;
  try { u = ensureLocal(db, acct); } catch (e) { return null; }
  if (!u) return null;
  if (u.status !== 'active') return null;      // 本地停用 → 立刻失效（不依赖账号中心）
  return {
    userId: u.id,
    email: u.email,
    nickname: u.nickname || '',
    display: String(acct.nickname || u.nickname || String(u.email).split('@')[0]).slice(0, 40),
    accountdId: acct.id,
    accountdUsername: String(acct.username || ''),
    role: u.role,
    isAdmin: u.role === 'admin',
    approved: u.approved === 1 || u.role === 'admin',
    tier: u.tier === 'vip' ? 'vip' : 'free',
    isVip: u.tier === 'vip' || u.role === 'admin',
    auditNote: u.audit_note || '',
    applySiteName: u.apply_site_name || '',
    applySiteUrl: u.apply_site_url || '',
  };
}

function forget(token) {
  if (!token) return;
  cache.delete(crypto.createHash('sha256').update(token).digest('hex').slice(0, 24));
}

function forgetUser(userId, db) {
  cache.clear();
}

function stats() {
  return { entries: cache.size, hits: seq };
}

module.exports = { resolve, forget, forgetUser, tokenOf, ensureLocal, shape, stats, ACCOUNTD_PW, COOKIE, BASE, AUTH_LOCAL };

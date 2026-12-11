'use strict';

const http = require('http');
const https = require('https');

const ACCOUNTD = (process.env.ACCOUNTD || 'http://127.0.0.1:3200').replace(/\/$/, '');

/**
 * ★ 本地账号（2026-11-30）
 * ---------------------------------------------------------------------------
 * 七频道的论坛把"我是谁"问 `ACCOUNTD/api/session`（laolv 的账号中心）。
 * 独立站（kangri.org）用本地账号：`content.db` 的 `users` + `sessions` 表，
 * cookie 同样是 `lvsess`。同一个 cookie 名、同一套语义，只是查的地方不同。
 *
 * 所以这里只做一件事：`AUTH_LOCAL=1` 时，直接查本库，不发 HTTP。
 * ★ 表结构与哈希算法由 `blogsrv/lib/local-auth.js` 定义，这里只读会话 → 用户，
 *   不重复实现密码校验（论坛不校验密码，登录发生在博客侧）。
 */
const AUTH_LOCAL = String(process.env.AUTH_LOCAL || '') === '1';
let _la = null;
function localAuth() {
  if (_la !== null) return _la;
  try { _la = require('./local-auth-readonly'); } catch (e) {
    _la = false;
    /* ★ 这里原来是静默的：加载失败 → 所有登录态变 null → 页头永远是"注册"，
       而日志里一个字都没有，看起来像"cookie 没带过来"。
       AUTH_LOCAL=1 的站一旦走到这里，等于全站退化成匿名 —— 必须留痕。 */
    console.error('[auth] local-auth-readonly 加载失败（本站登录态将全部为空）：'
      + (e && e.message));
  }
  return _la;
}
const TIMEOUT = Number(process.env.AUTH_TIMEOUT_MS || 800);
const TTL = 15000;

const cache = new Map();   // token → { at, user }

function cookieOf(req, name) {
  const raw = req.headers.cookie || '';
  const m = raw.match(new RegExp('(?:^|;\\s*)' + name + '=([^;]+)'));
  return m ? decodeURIComponent(m[1]) : '';
}

/**
 * ★ 取会话 token（2026-11-30）
 * ---------------------------------------------------------------------------
 * 浏览器里可能同时存在**两个 lvsess**：一个是早年 accountd 留下的 32 位，
 * 一个是本地账号签发的 64 位（32 字节 hex）。`cookieOf()` 按出现顺序取第一个，
 * 于是拿到老值 → 查会话失败 → 在论坛里永远是「访客」。
 * （博客侧没这个病：它的正则要求 `[0-9a-f]{64}`，老值不匹配会自动往后找。）
 *
 * 这里用同一条规则：**只认 64 位 hex**，没有就说明确实没登录。
 */
function sessionToken(req) {
  const raw = String(req.headers.cookie || '');
  const m = raw.match(/(?:^|;\s*)lvsess=([0-9a-f]{64})/);
  return m ? m[1] : '';
}

function getJson(url, cookie) {
  return new Promise(resolve => {
    const u = new URL(url);
    const mod = u.protocol === 'https:' ? https : http;
    const r = mod.request({
      method: 'GET', hostname: u.hostname, port: u.port,
      path: u.pathname + u.search, timeout: TIMEOUT,
      headers: { accept: 'application/json', cookie: cookie || '' },
    }, res => {
      let b = '';
      res.setEncoding('utf8');
      res.on('data', d => { b += d; if (b.length > 64 * 1024) r.destroy(); });
      res.on('end', () => {
        try { resolve(JSON.parse(b)); } catch (e) { resolve(null); }
      });
    });
    r.on('timeout', () => { r.destroy(); resolve(null); });
    r.on('error', () => resolve(null));
    r.end();
  });
}

async function whoami(req) {
  const token = sessionToken(req);

  if (!token) {
    if (process.env.NODE_ENV !== 'production' && process.env.BBS_DEV_USER) {
      const n = process.env.BBS_DEV_USER;
      const role = process.env.BBS_DEV_ROLE === 'admin' ? 'admin' : 'user';
      return { id: 1, username: n, nickname: n, avatar: '', role, tier: 'vip' };
    }
    return null;
  }

  const hit = cache.get(token);
  const now = Date.now();
  if (hit && now - hit.at < TTL) return hit.user;

  /* ★ 本地账号：直接查本库，不跨网问账号中心。 */
  if (AUTH_LOCAL) {
    const LA = localAuth();
    const u = LA ? LA.userOf(token) : null;
    if (!u) return null;
    const user = {
      id: Number(u.id) || 0,
      username: String(u.username || ''),
      nickname: String(u.nickname || u.username || ''),
      avatar: String(u.avatar || ''),
      role: String(u.role === 'admin' ? 'admin' : 'user'),
      tier: String(u.tier || 'vip'),
    };
    cache.set(token, { at: now, user });
    if (cache.size > 5000) cache.clear();
    return user;
  }

  let j = await getJson(ACCOUNTD + '/api/session', 'lvsess=' + encodeURIComponent(token));
  if (!j || (j.ok !== true && !j.user)) {
    j = await getJson(ACCOUNTD + '/account-api/session', 'lvsess=' + encodeURIComponent(token));
  }
  const u = j && (j.user || (j.data && j.data.user)) || null;
  const user = u && (u.id || u.username) ? {
    id: Number(u.id) || 0,
    username: String(u.username || u.name || ''),
    nickname: String(u.nickname || u.username || ''),
    avatar: String(u.avatar || ''),
    role: String(u.role || 'user'),
    tier: String(u.tier || 'free'),
  } : null;

  if (u !== null) cache.set(token, { at: now, user });
  if (cache.size > 5000) cache.clear();
  return user;
}

const profCache = new Map();   // id → { at, user }
const PROF_TTL = 5 * 60 * 1000;

async function profile(id) {
  const n = Number(id) || 0;
  if (!n) return null;
  const hit = profCache.get(n);
  const now = Date.now();
  if (hit && now - hit.at < PROF_TTL) return hit.user;

  let j = await getJson(ACCOUNTD + '/api/users/' + n, '');
  if (!j || j.ok !== true) {
    j = await getJson(ACCOUNTD + '/account-api/users/' + n, '');
  }
  /* 本地账号：用户资料也读本库 */
  if (AUTH_LOCAL) {
    const LA = localAuth();
    const me = LA ? LA.byId(n) : null;
    if (!me) return null;
    profCache.set(n, { at: now, user: me });
    return me;
  }

  const u = j && j.ok ? (j.user || null) : null;
  if (u) {
    profCache.set(n, { at: now, user: u });
    if (profCache.size > 2000) profCache.clear();
  }
  return u ? {
    id: Number(u.id) || n,
    username: String(u.username || ''),
    nickname: String(u.nickname || u.username || ''),
    avatar: String(u.avatar || ''),
    bio: String(u.bio || ''),
    createdAt: Number(u.createdAt) || 0,
  } : null;
}

module.exports = { whoami, cookieOf, profile, ACCOUNTD };

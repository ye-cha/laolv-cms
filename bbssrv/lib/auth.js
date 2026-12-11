'use strict';

const http = require('http');
const https = require('https');

const ACCOUNTD = (process.env.ACCOUNTD || 'http://127.0.0.1:3200').replace(/\/$/, '');


const AUTH_LOCAL = String(process.env.AUTH_LOCAL || '') === '1';
let _la = null;
function localAuth() {
  if (_la !== null) return _la;
  try { _la = require('./local-auth-readonly'); } catch (e) {
    _la = false;
    
    console.error('[auth] local-auth-readonly 加载失败（本站登录态将全部为空）：'
      + (e && e.message));
  }
  return _la;
}
const TIMEOUT = Number(process.env.AUTH_TIMEOUT_MS || 800);
const TTL = 15000;

const cache = new Map();   

function cookieOf(req, name) {
  const raw = req.headers.cookie || '';
  const m = raw.match(new RegExp('(?:^|;\\s*)' + name + '=([^;]+)'));
  return m ? decodeURIComponent(m[1]) : '';
}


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

const profCache = new Map();   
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

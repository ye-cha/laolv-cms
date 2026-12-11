'use strict';

const http = require('http');
const https = require('https');

const BASE = (process.env.ACCOUNTD || 'http://accountd:3200').replace(/\/$/, '');
const TIMEOUT_MS = Number(process.env.ACCOUNTD_TIMEOUT_MS || 3000);

const ok = new Map();

function request(method, path, body, cookie, extraHeaders) {
  return new Promise(resolve => {
    let u;
    try { u = new URL(BASE + path); } catch (e) { return resolve({ status: 0, err: 'bad base' }); }
    const mod = u.protocol === 'https:' ? https : http;
    const payload = body == null ? null : JSON.stringify(body);
    const r = mod.request({
      method,
      hostname: u.hostname,
      port: u.port || (u.protocol === 'https:' ? 443 : 80),
      path: u.pathname + u.search,
      timeout: TIMEOUT_MS,
      headers: {
        accept: 'application/json',
        ...(payload ? { 'content-type': 'application/json', 'content-length': Buffer.byteLength(payload) } : {}),
        ...(cookie ? { cookie } : {}),
        ...(extraHeaders || {}),
      },
    }, res => {
      let d = '';
      res.on('data', c => { d += c; });
      res.on('end', () => {
        let json = null;
        try { json = JSON.parse(d); } catch (e) { /* 非 JSON */ }
        resolve({ status: res.statusCode, headers: res.headers, json, raw: d });
      });
    });
    r.on('timeout', () => { r.destroy(); resolve({ status: 0, json: null, raw: 'timeout' }); });
    r.on('error', e => resolve({ status: 0, json: null, raw: e.code || e.message }));
    if (payload) r.write(payload);
    r.end();
  });
}

async function call(method, action, candidates, body, cookie, extraHeaders) {
  const known = ok.get(action);
  const list = known ? [known] : candidates;
  let last = null;
  for (const p of list) {
    const r = await request(method, p, body, cookie, extraHeaders);
    if (r.status !== 404) {
      if (r.status !== 0) ok.set(action, p);   // 0 = 连不上，别记错路径
      return r;
    }
    last = r;
  }
  return last || { status: 0, json: null, raw: 'no candidate' };
}

async function alive() {
  const r = await request('GET', '/api/session', null, '');
  return r.status > 0 && r.status < 500;
}

async function verify(login, pw) {
  const r = await call('POST', 'login', ['/api/login', '/login'], { login, pw });
  if (r.status === 0) return { ok: false, down: true, err: '账号服务暂时不可用' };
  if (r.status === 200 && r.json && r.json.ok !== false && r.json.user) {
    const sc = r.headers['set-cookie'];
    return { ok: true, user: r.json.user, setCookie: Array.isArray(sc) ? sc : (sc ? [sc] : []) };
  }
  return { ok: false, err: (r.json && r.json.err) || '账号或密码不对', status: r.status };
}

async function register(fields) {
  const r = await call('POST', 'register', ['/api/register', '/register'], fields);
  if (r.status === 0) return { ok: false, down: true, err: '账号服务暂时不可用' };
  const j = r.json || {};
  return { ok: r.status >= 200 && r.status < 300 && j.ok !== false, user: j.user, err: j.err || '', status: r.status };
}

async function logout(cookie) {
  const r = await call('POST', 'logout', ['/api/logout', '/logout'], {}, cookie);
  return { ok: r.status >= 200 && r.status < 300, down: r.status === 0 };
}

async function changePassword(oldPw, pw, cookie) {
  const r = await call('POST', 'password', ['/api/password', '/password'], { old: oldPw, pw }, cookie);
  if (r.status === 0) return { ok: false, down: true, err: '账号服务暂时不可用' };
  const j = r.json || {};
  return { ok: r.status >= 200 && r.status < 300 && j.ok !== false, err: j.err || '', status: r.status };
}

async function adminResetPassword(username, newPw, cookie) {
  const list = await call('GET', 'admin_users', ['/api/admin/users'], null, cookie);
  if (list.status === 0) return { ok: false, down: true, err: '账号服务暂时不可用' };
  if (list.status === 401 || list.status === 403) {
    return { ok: false, err: '需要你在 laolv.org 也是管理员才能重置别人的密码（统一账号中心的权限）' };
  }
  const rows = (list.json && (list.json.users || list.json.list || list.json.rows)) || [];
  const hit = rows.find(u => String(u.username || '').toLowerCase() === String(username).toLowerCase());
  if (!hit) return { ok: false, err: '账号中心里没有这个账号（对方还没在 laolv.org 登录过）' };

  const r = await call('PATCH', 'admin_patch:' + hit.id, ['/api/admin/users/' + hit.id], { pw: newPw }, cookie);
  if (r.status === 0) return { ok: false, down: true, err: '账号服务暂时不可用' };
  const j = r.json || {};
  return { ok: r.status >= 200 && r.status < 300 && j.ok !== false, err: j.err || '', status: r.status };
}

function diag() {
  return { base: BASE, timeoutMs: TIMEOUT_MS, paths: Object.fromEntries(ok) };
}

module.exports = { verify, register, changePassword, adminResetPassword, logout, alive, diag, BASE };

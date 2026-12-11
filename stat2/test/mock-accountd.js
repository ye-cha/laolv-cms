'use strict';


const http = require('http');



const PORT = Number(process.env.MOCK_ACCOUNTD_PORT || 3299);
const KEY = 'test-internal-key';

const users = new Map();   
const sessions = new Map(); 
let nextId = 1;

function addUser(u) {
  const name = String(u.username || '').toLowerCase();
  if (!name) return null;
  const row = {
    id: u.id || nextId++,
    username: u.username,
    email: u.email || '',
    nickname: u.nickname || u.username,
    pw: String(u.pw || ''),
    role: u.role || 'user',
    tier: u.tier || 'free',
    approved: u.approved === undefined ? 1 : (u.approved ? 1 : 0),
    status: u.status || 'active',
  };
  if (row.id >= nextId) nextId = row.id + 1;
  users.set(name, row);
  return row;
}

function find(login) {
  const k = String(login || '').trim().toLowerCase();
  if (!k) return null;
  if (users.has(k)) return users.get(k);
  for (const u of users.values()) if (u.email && u.email.toLowerCase() === k) return u;
  return null;
}

function self(u) {
  return {
    id: u.id, username: u.username, nickname: u.nickname, email: u.email,
    role: u.role, tier: u.tier, approved: !!u.approved, status: u.status,
    avatar: '', bio: '', website: '', social: null, createdAt: 1795000000,
    approvedAt: u.approved ? 1795000000 : 0, auditNote: '',
    siteName: '', siteUrl: '', applyReason: '', lastLoginAt: 0,
  };
}

let server = null;
let readyResolve = null;
const readyPromise = new Promise(r => { readyResolve = r; });

function cookieOf(req) {
  const raw = String(req.headers.cookie || '');
  const m = /(?:^|;\s*)lvsess=([^;]+)/.exec(raw);
  return m ? decodeURIComponent(m[1]) : '';
}

function body(req) {
  return new Promise(resolve => {
    let d = '';
    req.on('data', c => { d += c; });
    req.on('end', () => { try { resolve(JSON.parse(d || '{}')); } catch (e) { resolve(null); } });
  });
}

function send(res, code, obj, headers) {
  const b = JSON.stringify(obj);
  res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'content-length': Buffer.byteLength(b), ...(headers || {}) });
  res.end(b);
}

function start() {
  if (server) return readyPromise;
  server = http.createServer(async (req, res) => {
    const path = String(req.url || '/').split('?')[0].replace(/\/+$/, '') || '/';

    if (path === '/api/health') return send(res, 200, { ok: true, mock: true });

    
    if (path === '/api/internal/seed' && req.method === 'POST') {
      if (req.headers['x-internal-key'] !== KEY) return send(res, 403, { ok: false });
      const b = await body(req);
      const list = (b && b.users) || [];
      for (const u of list) addUser(u);
      return send(res, 200, { ok: true, count: users.size });
    }

    if (path === '/api/internal/reset-password' && req.method === 'POST') {
      if (req.headers['x-internal-key'] !== KEY) return send(res, 403, { ok: false, err: 'forbidden' });
      const b = await body(req);
      const u = find(b && b.username);
      if (!u) return send(res, 404, { ok: false, err: '账号不存在' });
      u.pw = String(b.pw || '');
      for (const [t, name] of [...sessions]) if (name === u.username.toLowerCase()) sessions.delete(t);
      return send(res, 200, { ok: true });
    }

    if (path === '/api/login' && req.method === 'POST') {
      const b = await body(req);
      const login = String((b && (b.login || b.username || b.email)) || '').trim();
      const pw = String((b && (b.pw || b.password)) || '');
      const u = find(login);
      if (!u || u.pw !== pw) return send(res, 401, { ok: false, err: '账号或密码不对' });
      if (u.status !== 'active') return send(res, 403, { ok: false, err: '账号已停用，请联系管理员' });
      const token = 'tk' + Math.random().toString(16).slice(2) + Date.now().toString(16);
      sessions.set(token, u.username.toLowerCase());
      return send(res, 200, { ok: true, user: self(u) },
        { 'set-cookie': `lvsess=${token}; Path=/; HttpOnly; SameSite=Lax` });
    }

    if (path === '/api/register' && req.method === 'POST') {
      const b = await body(req);
      const username = String((b && b.username) || '').trim();
      const pw = String((b && b.pw) || '');
      if (!username || !pw) return send(res, 400, { ok: false, err: '缺少账号或密码' });
      if (find(username)) return send(res, 409, { ok: false, err: '这个账号已经被用了' });
      if (String(b.email || '') && find(b.email)) return send(res, 409, { ok: false, err: '这个邮箱已经注册过了' });
      
      
      
      const first = users.size === 0;
      const u = addUser({
        username, pw, email: b.email || '', nickname: b.nickname || username,
        role: first ? 'admin' : 'user', tier: first ? 'vip' : 'free',
        approved: first ? 1 : 0, status: 'active',
      });
      const token = 'tk' + Math.random().toString(16).slice(2) + Date.now().toString(16);
      sessions.set(token, u.username.toLowerCase());
      return send(res, 200, { ok: true, user: self(u) },
        { 'set-cookie': `lvsess=${token}; Path=/; HttpOnly; SameSite=Lax` });
    }

    if (path === '/api/password' && req.method === 'POST') {
      const b = await body(req);
      const name = sessions.get(cookieOf(req));
      const u = name ? users.get(name) : null;
      if (!u) return send(res, 401, { ok: false, err: '请先登录' });
      if (u.pw !== String((b && b.old) || '')) return send(res, 401, { ok: false, err: '当前密码不对' });
      const pw = String((b && b.pw) || '');
      if (pw.length < 8) return send(res, 400, { ok: false, err: '密码至少 8 位' });
      u.pw = pw;
      return send(res, 200, { ok: true });
    }

    
    
    
    if (path === '/api/admin/users' && req.method === 'GET') {
      const me = users.get(sessions.get(cookieOf(req)) || '');
      if (!me) return send(res, 401, { ok: false, err: '请先登录' });
      if (me.role !== 'admin') return send(res, 403, { ok: false, err: 'forbidden' });
      return send(res, 200, { ok: true, users: [...users.values()].map(u => ({
        id: u.id, username: u.username, email: u.email, nickname: u.nickname,
        role: u.role, status: u.status, approved: u.approved,
      })) });
    }

    const am = /^\/api\/admin\/users\/(\d+)$/.exec(path);
    if (am && req.method === 'PATCH') {
      const me = users.get(sessions.get(cookieOf(req)) || '');
      if (!me) return send(res, 401, { ok: false, err: '请先登录' });
      if (me.role !== 'admin') return send(res, 403, { ok: false, err: 'forbidden' });
      const id = Number(am[1]);
      const target = [...users.values()].find(u => u.id === id);
      if (!target) return send(res, 404, { ok: false, err: '账号不存在' });
      const b = await body(req);
      if (b && b.pw) {
        if (String(b.pw).length < 8) return send(res, 400, { ok: false, err: '密码至少 8 位' });
        target.pw = String(b.pw);
        
        for (const [t, name] of [...sessions]) if (name === target.username.toLowerCase()) sessions.delete(t);
      }
      if (b && b.status) target.status = b.status === 'disabled' ? 'disabled' : 'active';
      return send(res, 200, { ok: true, user: { id: target.id, username: target.username } });
    }

    if (path === '/api/logout' && req.method === 'POST') {
      const t = cookieOf(req);
      sessions.delete(t || '');
      return send(res, 200, { ok: true }, { 'set-cookie': 'lvsess=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0' });
    }

    if (path === '/api/session' && req.method === 'GET') {
      const name = sessions.get(cookieOf(req));
      const u = name ? users.get(name) : null;
      return send(res, 200, { ok: true, loggedIn: !!u, user: u ? self(u) : null });
    }

    return send(res, 404, { ok: false, err: '接口不存在' });
  });
  server.listen(PORT, '127.0.0.1', () => readyResolve());
  return readyPromise;
}


function api(path, body, cookie) {
  return new Promise(resolve => {
    const payload = body == null ? null : JSON.stringify(body);
    const r = http.request({
      method: payload ? 'POST' : 'GET',
      host: '127.0.0.1', port: PORT, path,
      headers: {
        accept: 'application/json',
        ...(payload ? { 'content-type': 'application/json', 'content-length': Buffer.byteLength(payload) } : {}),
        ...(cookie ? { cookie } : {}),
      },
    }, res => {
      let d = '';
      res.on('data', c => { d += c; });
      res.on('end', () => {
        let j = null;
        try { j = JSON.parse(d); } catch (e) {}
        const sc = res.headers['set-cookie'] || [];
        resolve({ status: res.statusCode, json: j, cookie: sc.map(x => x.split(';')[0]).join('; ') });
      });
    });
    r.on('error', e => resolve({ status: 0, json: null, cookie: '', err: e.code }));
    if (payload) r.write(payload);
    r.end();
  });
}


async function signUp(username, pw, extra) {
  const r = await api('/api/register', { username, pw, siteName: '测试站', siteUrl: 'demo.example.com', ...(extra || {}) });
  return { status: r.status, json: r.json, cookie: r.cookie, ok: r.status === 200 };
}


async function signIn(username, pw) {
  const r = await api('/api/login', { login: username, pw });
  return { status: r.status, json: r.json, cookie: r.cookie, ok: r.status === 200 };
}

module.exports = {
  start,
  api,
  signUp,
  signIn,
  ready: () => readyPromise,
  url: () => 'http://127.0.0.1:' + PORT,
  KEY,
  
  seed: list => { for (const u of list) addUser(u); },
  reset: () => { users.clear(); sessions.clear(); nextId = 1; },
  stop: () => new Promise(r => { if (!server) return r(); server.close(() => { server = null; r(); }); }),
};

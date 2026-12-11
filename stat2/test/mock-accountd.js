'use strict';
/**
 * 测试用的假账号中心（mock accountd）
 *
 * ★ 为什么测试里必须有它（2026-11-23）
 *   统计登录/注册/改密码改为走后，本地跑测试时账号服务根本不存在 ——
 *   不 mock 的话注册直接 503，141 条断言会全红，而且红得没有信息量
 *   （"账号服务不可用"这一条会盖掉所有真正的回归）。
 *
 * ★ 为什么不去掉"连不上就回退本地"来让测试通过
 *   那等于为了测试在生产行为上开一个口子。生产里本地已经没有密码了
 *   （pw_hash 是 '!accountd' 占位），回退本地只会让人登不进去，
 *   还会把"账号服务挂了"伪装成"密码错"。宁可测试里多一个 mock。
 *
 * 行为对齐真实 accountd（/opt/accountd）：
 *   POST /api/login            { login, pw }    → { ok, user } + Set-Cookie lvsess
 *   POST /api/register         { username, pw, nickname, siteName, siteUrl }
 *   POST /api/password         { old, pw }      需要 cookie
 *   GET  /api/session                           需要 cookie
 *   POST /api/internal/reset-password          需要 x-internal-key
 *   POST /api/internal/seed    （仅 mock 有）测试里要造"库里已有的人"时用
 *
 * 用法：
 *   const mock = require('./mock-accountd');
 *   mock.start();                                  // 异步，端口固定
 *   process.env.ACCOUNTD = mock.url();             // 必须在 require('./server') 之前
 *   process.env.ACCOUNTD_INTERNAL_KEY = mock.KEY;
 *   await main();                                  // main 里先 await mock.ready()
 */

const http = require('http');

// 端口可配：本地联调（tmp/dev-with-mock.js）会占着 3299，
// 那时跑测试要换一个，否则 EADDRINUSE 会把整轮测试打断。
const PORT = Number(process.env.MOCK_ACCOUNTD_PORT || 3299);
const KEY = 'test-internal-key';

const users = new Map();   // username(lower) → { id, username, email, nickname, pw, role, tier, approved, status }
const sessions = new Map(); // token → username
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

    // 测试专用的造号入口：模拟"这个人早就在账号中心里"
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
      // 与真实 accountd 一致：**第一个注册的用户自动是超管 + 已通过 + VIP**。
      // 这条很重要 —— 统计那边"本地还没有超管时，账号中心的超管直接成为统计超管"，
      // 如果 mock 不给 admin，测试里第一个账号就进不了统计管理，全链路验不了。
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

    // ── 管理接口（对齐真实 accountd 的 /api/admin/users）──
    // 统计超管点「重置密码」时会用**自己的会话**调这两个接口，
    // 所以这里必须按会话判断"你是不是管理员"，否则测不出真正的权限边界。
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
        // 密码变了 → 该用户所有会话作废（与真实实现一致）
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

/** 打一次 mock 服务的接口（测试用） */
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

/**
 * 注册一个账号并返回它的 lvsess cookie
 *
 * 测试里必须**真的走一遍账号中心**，不能自己捏一个 cookie ——
 * 否则验的是"我伪造的会话能不能用"，而不是"laolv.org 登录后统计认不认"。
 */
async function signUp(username, pw, extra) {
  const r = await api('/api/register', { username, pw, siteName: '测试站', siteUrl: 'demo.example.com', ...(extra || {}) });
  return { status: r.status, json: r.json, cookie: r.cookie, ok: r.status === 200 };
}

/** 登录已有账号，返回 lvsess cookie */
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
  // 测试里要造"账号中心里已有的人"，用这个（不是 http，省一层）
  seed: list => { for (const u of list) addUser(u); },
  reset: () => { users.clear(); sessions.clear(); nextId = 1; },
  stop: () => new Promise(r => { if (!server) return r(); server.close(() => { server = null; r(); }); }),
};

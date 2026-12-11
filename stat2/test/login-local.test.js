'use strict';

const assert = require('assert');
const http = require('http');
const fs = require('fs');
const path = require('path');

const PORT = 3212;


const mockAcc = require('./mock-accountd');
mockAcc.start();
process.env.ACCOUNTD = mockAcc.url();
process.env.ACCOUNTD_INTERNAL_KEY = mockAcc.KEY;
delete process.env.PUBLIC_ORIGIN_BLOG;
delete process.env.PUBLIC_ORIGIN_LOGIN;

const ROOT = path.join(__dirname, '..');
const DB = path.join(ROOT, 'data', 'login-local.test.db');
for (const f of [DB, DB + '-wal', DB + '-shm']) { try { fs.rmSync(f, { force: true }); } catch (e) {} }
process.env.DB_FILE = DB;
process.env.SALT = 'login-local-salt';
process.env.REPORT_OFFLOAD = '0';

const { server } = require('../server');

const OUT = [];
const ok = m => OUT.push('  ✔ ' + m);

function req(method, p, body, headers = {}) {
  return new Promise((resolve, reject) => {
    const h = { ...headers };
    let data = null;
    if (body !== undefined && body !== null) {
      data = typeof body === 'string' ? body : JSON.stringify(body);
      h['content-type'] = h['content-type'] || 'application/x-www-form-urlencoded';
      h['content-length'] = Buffer.byteLength(data);
      h.origin = `http://127.0.0.1:${PORT}`;
    }
    const r = http.request({ host: '127.0.0.1', port: PORT, path: p, method, headers: h }, res => {
      const c = [];
      res.on('data', x => c.push(x));
      res.on('end', () => resolve({
        code: res.statusCode, headers: res.headers, raw: Buffer.concat(c).toString('utf8'),
      }));
    });
    r.on('error', reject);
    if (data) r.write(data);
    r.end();
  });
}

const cook = r => {
  const sc = r.headers['set-cookie'] || [];
  const m = (sc.find(x => /lvsess=/.test(x)) || '').match(/lvsess=([^;]+)/);
  return m ? decodeURIComponent(m[1]) : '';
};

(async () => {
  await new Promise(r => server.listen(PORT, r));

  const U = 'owner@local.test', PW = 'local-owner-123';
  mockAcc.seed([{ username: U, pw: PW, approved: 1 }]);

  
  const pg = await req('GET', '/login');
  assert.strictEqual(pg.code, 200, `单站模式 /login 必须 200，实际 ${pg.code}`);
  assert.ok(/<form[^>]+method="post"[^>]+action="\/login/.test(pg.raw), '必须有一个真的 POST 表单（不靠 JS）');
  assert.ok(/name="login"/.test(pg.raw) && /name="pw"/.test(pg.raw), '表单要有账号与密码两个字段');
  assert.ok(!/__NEXT_DATA__|id="app"><\/div>/.test(pg.raw), '不许返回空壳等前端渲染');
  ok('T1 单站模式登录页在本站渲染（200 + 真实表单，不依赖 JS）');

  
  const post = await req('POST', '/login', new URLSearchParams({ login: U, pw: PW }).toString());
  assert.strictEqual(post.code, 302, `登录成功应 302，实际 ${post.code}`);
  const tok = cook(post);
  assert.ok(tok, '登录成功必须种下 lvsess');
  const sc = (post.headers['set-cookie'] || []).find(x => /lvsess=/.test(x)) || '';
  assert.ok(!/Domain=\.?laolv\.org/i.test(sc), 'cookie 不许种到别人的域上（这正是本轮修掉的缺陷）');
  assert.ok(/HttpOnly/i.test(sc), '会话 cookie 必须 HttpOnly');
  assert.ok(String(post.headers.location || '').startsWith('/'), '登录后应回到站内路径');
  ok('T2 表单登录成功：302 + lvsess 种在本站域（HttpOnly，无外域 Domain）');

  
  const me = await req('GET', '/api/me', null, { cookie: 'lvsess=' + tok });
  assert.strictEqual(me.code, 200, `/api/me 应 200，实际 ${me.code}`);
  const j = JSON.parse(me.raw);
  assert.strictEqual(j.ok, true);
  assert.strictEqual(j.email, U, '认出来的应该是刚登录这个号');
  ok('T3 会话被认可：/api/me 200 且邮箱是刚登录的账号');

  
  const bad = await req('POST', '/login', new URLSearchParams({ login: U, pw: 'wrong-' + Date.now() }).toString());
  assert.ok([200, 401].includes(bad.code), `错密码应 200（回渲染）或 401，实际 ${bad.code}`);
  assert.ok(!cook(bad), '错密码**绝对不许**种下会话 —— 种了就等于谁都能进');
  ok('T4 错密码被拒：回渲染错误页且不发会话 cookie');

  
  const api = await req('POST', '/api/login', { login: U, pw: PW },
    { 'content-type': 'application/json' });
  assert.strictEqual(api.code, 200, `/api/login 单站模式应 200，实际 ${api.code}`);
  const aj = JSON.parse(api.raw);
  assert.strictEqual(aj.ok, true);
  assert.ok(cook(api), '/api/login 也必须下发会话');
  ok('T5 JSON 接口与表单走同一套登录逻辑（都发会话，都转发给账号中心校验）');

  console.log('\n单站模式登录契约');
  console.log(OUT.join('\n'));
  console.log('\n全部通过：5 项');
  try { server.close(); } catch (e) {}
  process.exit(0);
})().catch((e) => {
  console.log(OUT.join('\n'));
  console.log('  ✘ ' + (e && e.message));
  process.exit(1);
});

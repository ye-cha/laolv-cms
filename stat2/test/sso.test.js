'use strict';


const assert = require('assert');
const http = require('http');
const fs = require('fs');
const path = require('path');

const DB = path.join(__dirname, '..', 'data', 'sso.test.db');
for (const f of [DB, DB + '-wal', DB + '-shm']) fs.rmSync(f, { force: true });
process.env.DB_FILE = DB;
process.env.SALT = 'sso-test-salt';
process.env.REPORT_OFFLOAD = '0';

const mockAcc = require('./mock-accountd');
mockAcc.start();
process.env.ACCOUNTD = mockAcc.url();

process.env.PUBLIC_ORIGIN_BLOG = 'https://laolv.org';
process.env.ACCOUNTD_INTERNAL_KEY = mockAcc.KEY;

const { server, db } = require('../server');

const OUT = [];
const ok = m => OUT.push('  ✔ ' + m);
const fail = m => OUT.push('  ✘ ' + m);

const PORT = 3219;

function req(method, p, body, cookie) {
  return new Promise((resolve, reject) => {
    const data = body === undefined || body === null ? null
      : (typeof body === 'string' ? body : JSON.stringify(body));
    const h = { accept: '*/*' };
    if (data) { h['content-type'] = 'application/json'; h['content-length'] = Buffer.byteLength(data); }
    if (cookie) { h.cookie = cookie; h.origin = 'http://127.0.0.1:' + PORT; }
    const r = http.request({ host: '127.0.0.1', port: PORT, path: p, method, headers: h }, x => {
      let raw = '';
      x.on('data', d => { raw += d; });
      x.on('end', () => {
        let json = null;
        try { json = JSON.parse(raw); } catch (e) {  }
        resolve({ code: x.statusCode, raw, json, headers: x.headers });
      });
    });
    r.on('error', reject);
    if (data) r.write(data);
    r.end();
  });
}

const hostOf = res => {
  try { return new URL(res.headers.location).hostname; } catch (e) { return ''; }
};

(async () => {
  await mockAcc.ready();
  await new Promise(r => server.listen(PORT, r));

  
  {
    
    
    
    const dead = ['/api/register', '/api/login', '/api/me/password'];
    for (const p of dead) {
      const r = await req('POST', p, { email: 'a@b.com', pw: 'password123' });
      assert.strictEqual(r.code, 410, `${p} 必须已下线（410），实际 ${r.code}`);
      assert.ok(r.json && r.json.err, `${p} 要给出可读原因，不能只回状态码`);
    }

    
    for (const [from, to] of [['/login', '/login'], ['/register', '/register'],
      ['/forgot', '/forgot'], ['/account', '/account']]) {
      const r = await req('GET', from);
      assert.strictEqual(r.code, 302, `${from} 应 302，实际 ${r.code}`);
      assert.strictEqual(hostOf(r), 'laolv.org', `${from} 必须去 laolv.org，实际 ${r.headers.location}`);
      assert.ok(new URL(r.headers.location).pathname.startsWith(to), `${from} 应去 ${to}`);
    }
    ok('统计零入口: /api/{register,login,me/password} 全部 410；/login /register /forgot /account 全部 302 → laolv.org');
  }

  
  {
    
    
    
    const acc = await mockAcc.signUp('sso@x.com', 'password123');
    assert.ok(acc.ok, '账号中心注册应成功');
    assert.ok(acc.cookie.startsWith('lvsess='), '会话 cookie 必须叫 lvsess（全站同名才能共用）');

    
    const me = await req('GET', '/api/me', null, acc.cookie);
    assert.strictEqual(me.code, 200, '带着别处登录的 cookie 过来，统计必须直接认');
    assert.strictEqual(me.json.email, 'sso@x.com', '认出来的必须是同一个人');

    const admin = await req('GET', '/admin', null, acc.cookie);
    assert.strictEqual(admin.code, 200, '直接能进后台，不该再跳一次登录页');

    
    const anon = await req('GET', '/admin');
    assert.strictEqual(anon.code, 302, '没登录必须跳登录页');
    assert.strictEqual(hostOf(anon), 'laolv.org', '跳的必须是 laolv.org 那个登录页');
    ok('SSO: laolv.org 登录得到的 lvsess 直接可用于统计（无需二次登录）；无 cookie 仍被拦');
  }

  
  {
    
    
    const a = await mockAcc.signIn('sso@x.com', 'password123');
    const b = await mockAcc.signIn('sso@x.com', 'password123');
    assert.notStrictEqual(a.cookie, b.cookie, '两次登录应是两个独立会话');
    assert.strictEqual((await req('GET', '/api/me', null, a.cookie)).code, 200, '会话 A 可用');
    assert.strictEqual((await req('GET', '/api/me', null, b.cookie)).code, 200, '会话 B 可用');

    
    const lo = await req('POST', '/api/logout', {}, a.cookie);
    assert.strictEqual(lo.code, 200, '退出应成功');
    assert.strictEqual((await req('GET', '/api/me', null, a.cookie)).code, 401, '退出后 A 必须失效');
    assert.strictEqual((await req('GET', '/api/me', null, b.cookie)).code, 200,
      '退出只退 A 这一台，另一台不能被牵连（不然手机上一点就把电脑踢下线）');
    ok('多会话: 两次登录各自独立；退出只退当前这一台，其它设备不受影响');
  }

  
  {
    const rows = db.prepare('SELECT email,pw_hash FROM users').all();
    assert.ok(rows.length > 0, '应已有权限行');
    for (const r of rows) {
      assert.strictEqual(r.pw_hash, '!accountd',
        `${r.email} 的本地 pw_hash 必须是占位值，不能存真密码`);
      assert.ok(!/^[0-9a-f]{16,}:[0-9a-f]{32,}$/.test(r.pw_hash), '库里不许出现可校验的哈希');
    }
    ok(`本地不存密码: ${rows.length} 行全部是占位值（库泄露 ≠ 密码泄露）`);
  }

  
  {
    
    
    
    
    const acc = await mockAcc.signIn('sso@x.com', 'password123');
    assert.strictEqual((await req('GET', '/api/me', null, acc.cookie)).code, 200, '先确认在线可用');

    
    const ghost = await req('GET', '/api/me', null, 'lvsess=' + 'f'.repeat(48));
    assert.strictEqual(ghost.code, 401, '陌生 token 必须 401（绝不静默放行）');
    
    const legacy = await req('GET', '/api/me', null, 'msid=' + 'a'.repeat(48));
    assert.strictEqual(legacy.code, 401, '旧 msid 会话已作废（统一账号之后只认 lvsess）');
    ok('鉴权边界: 陌生 token 401、旧 msid 会话作废 —— 账号中心问不到时也绝不静默放行');
  }

  
  {
    const home = await req('GET', '/');
    assert.strictEqual(home.code, 200);
    assert.ok(home.raw.includes('https://laolv.org/login'), '首页的「登录」要直接指 laolv.org');
    assert.ok(home.raw.includes('https://laolv.org/register'), '首页的「免费申请」要直接指 laolv.org');
    assert.ok(!/href="\/login"/.test(home.raw), '首页不该再出现指向统计自己的登录链接');
    assert.ok(!/href="\/register"/.test(home.raw), '首页不该再出现指向统计自己的注册链接');
    
    const acc = await mockAcc.signIn('sso@x.com', 'password123');
    const homeIn = await req('GET', '/', null, acc.cookie);
    assert.strictEqual(homeIn.code, 200);
    
    assert.ok(!homeIn.raw.includes('laolv.org/login'),
      '已登录的首页不该再出现「登录」按钮');
    assert.ok(homeIn.raw.includes('/admin'), '已登录的首页应有「进入后台」');
    ok('入口收口: 未登录时登录/注册指 laolv.org；已登录时换成「进入后台」（首页也记住登录态）');
  }

  console.log(OUT.join('\n'));
  const bad = OUT.filter(l => l.startsWith('  ✘')).length;
  console.log(`\n${bad ? '✗ 失败 ' + bad + ' 组' : '✓ SSO 单点登录回归全部通过'}（${OUT.length} 组）`);

  server.close();
  db.close();
  for (const f of [DB, DB + '-wal', DB + '-shm']) { try { fs.rmSync(f, { force: true }); } catch (e) {} }
  process.exit(bad ? 1 : 0);
})().catch(e => { console.error('ERR', e); process.exit(1); });

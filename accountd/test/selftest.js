#!/usr/bin/env node
'use strict';


const http = require('http');
const https = require('https');
const crypto = require('crypto');

const BASE = (process.argv[2] || process.env.ACCOUNTD || 'http://127.0.0.1:3200').replace(/\/$/, '');
const STAMP = Date.now().toString(36).slice(-6);

let pass = 0, fail = 0;
const OUT = [];

function ok(msg) { pass++; OUT.push('  ✓ ' + msg); }
function bad(msg) { fail++; OUT.push('  ✗ ' + msg); }
function is(cond, msg, extra) { cond ? ok(msg) : bad(msg + (extra === undefined ? '' : '  → ' + JSON.stringify(extra))); }
function eq(a, b, msg) { a === b ? ok(msg) : bad(msg + `  → 期望 ${JSON.stringify(b)}，实际 ${JSON.stringify(a)}`); }


function request(method, path, body, cookie) {
  return new Promise((resolve, reject) => {
    const u = new URL(BASE + path);
    const mod = u.protocol === 'https:' ? https : http;
    const data = body == null ? null : Buffer.from(JSON.stringify(body));
    const headers = { 'user-agent': 'accountd-selftest/1.0' };
    if (data) { headers['content-type'] = 'application/json'; headers['content-length'] = data.length; }
    if (cookie) headers.cookie = cookie;
    const req = mod.request({
      method, hostname: u.hostname,
      port: u.port || (u.protocol === 'https:' ? 443 : 80),
      path: u.pathname + u.search, headers, timeout: 20000,
    }, res => {
      const chunks = [];
      res.on('data', c => chunks.push(c));
      res.on('end', () => {
        const raw = Buffer.concat(chunks).toString('utf8');
        let j = null;
        try { j = JSON.parse(raw); } catch (e) {  }
        const setCookie = res.headers['set-cookie'] || [];
        const lvsess = setCookie.map(c => /(?:^|;\s*)lvsess=([^;]*)/.exec(c)).filter(Boolean)
          .map(m => m[1]).filter(v => v && v !== '')[0] || '';
        resolve({ code: res.statusCode, body: j, raw, cookie: lvsess ? 'lvsess=' + lvsess : '' });
      });
    });
    req.on('timeout', () => { req.destroy(); reject(new Error('timeout')); });
    req.on('error', reject);
    if (data) req.write(data);
    req.end();
  });
}

const MAIL = `test_${STAMP}@example.invalid`;
const NAME = `test_${STAMP}`;
const PW = 'selftest-9Xa7';
const PW2 = 'selftest-9Xa8';
let uid = 0;
let userCookie = '';
let adminCookie = '';
let adminName = '';

(async () => {
  console.log(`账号中心自测  ${BASE}\n`);

  
  {
    const r = await request('GET', '/health');
    is(r.code === 200 && r.body && r.body.ok === true, '健康检查 200 且 ok=true', r.body);
    if (r.body) {
      OUT.push(`    账号 ${r.body.users} 个 · PHP 校验 ${r.body.php ? '可用' : '不可用'}`);
    }
  }

  
  {
    const noSite = await request('POST', '/api/register', { username: NAME, pw: PW });
    eq(noSite.code, 400, '注册缺网站名称被拦下（人工审核要看这个）');

    const weak = await request('POST', '/api/register', { username: NAME, pw: '123', siteName: 'x', siteUrl: 'x.com' });
    eq(weak.code, 400, '弱密码被拦下');

    const badUrl = await request('POST', '/api/register', { username: NAME, pw: PW, siteName: 'x', siteUrl: '不是域名' });
    eq(badUrl.code, 400, '非法网址被拦下');

    const r = await request('POST', '/api/register', {
      username: NAME, email: MAIL, pw: PW, nickname: '自测号',
      siteName: '自测站', siteUrl: 'https://www.test-' + STAMP + '.com/a/b', reason: '自测',
    });
    is(r.code === 200 && r.body.ok, '正常注册成功', r.body);
    if (r.body && r.body.user) {
      uid = r.body.user.id;
      eq(r.body.user.siteUrl, `test-${STAMP}.com`, '网址被归一化成裸域名（去协议/去 www/去路径）');
      is(r.body.user.approved === false || r.body.user.approved === 0, '非首个注册的账号处于待审核');
    }
    userCookie = r.cookie;

    const dupName = await request('POST', '/api/register', { username: NAME.toUpperCase(), pw: PW, siteName: 'x', siteUrl: 'a.com' });
    eq(dupName.code, 409, '重复账号被拦下（大小写不敏感）');
  }

  
  {
    const s = await request('GET', '/api/session', null, userCookie);
    is(s.body && s.body.loggedIn === true, '注册后立刻是登录态（Cookie 已下发）', s.body);

    const anon = await request('GET', '/api/session');
    is(anon.body && anon.body.loggedIn === false, '无 Cookie 时是未登录');
  }

  
  {
    const byName = await request('POST', '/api/login', { login: NAME, pw: PW });
    eq(byName.code, 200, '用账号名登录成功');

    const byMail = await request('POST', '/api/login', { login: MAIL, pw: PW });
    eq(byMail.code, 200, '用邮箱登录成功');

    const wrong = await request('POST', '/api/login', { login: NAME, pw: 'wrong-password' });
    eq(wrong.code, 401, '密码错返回 401');
    is(wrong.body && wrong.body.err === '账号或密码不对', '密码错时不区分"账号不存在"（防枚举）', wrong.body);

    const ghost = await request('POST', '/api/login', { login: 'no_such_user_' + STAMP, pw: PW });
    is(ghost.body && ghost.body.err === '账号或密码不对', '账号不存在时文案与密码错完全一致（防枚举）', ghost.body);
  }

  
  {
    const target = 'bruteforce_' + STAMP;
    let locked = false;
    for (let i = 0; i < 10; i++) {
      const r = await request('POST', '/api/login', { login: target, pw: 'x'.repeat(10) });
      if (r.code === 429) { locked = true; break; }
    }
    is(locked, '连错多次后被锁定（返回 429）');
  }

  
  {
    const anon = await request('GET', '/api/admin/users');
    eq(anon.code, 401, '未登录访问管理接口被拒');

    const normal = await request('GET', '/api/admin/users', null, userCookie);
    eq(normal.code, 403, '普通用户访问管理接口被拒');
  }

  
  
  {
    const { execFileSync } = require('child_process');
    adminName = 'testadm_' + STAMP;
    try {
      execFileSync(process.execPath, [require('path').join(__dirname, '..', 'tools', 'create-user.js'),
        '--new', adminName, '--pw', 'adm-' + PW, '--role', 'admin'],
        { stdio: 'ignore', env: { ...process.env, DB_FILE: process.env.DB_FILE || '' }, timeout: 30000 });
      const r = await request('POST', '/api/login', { login: adminName, pw: 'adm-' + PW });
      if (r.code === 200) { adminCookie = r.cookie; ok('命令行创建的超管能登录'); }
      else bad('命令行创建的超管登录失败：' + r.code);
    } catch (e) {
      OUT.push('  · 跳过超管用例（无法在服务所在机器上执行 CLI，远程测试属正常）');
    }
  }

  if (adminCookie) {
    
    {
      const list = await request('GET', '/api/admin/users?status=pending', null, adminCookie);
      is(list.body && list.body.users.some(u => u.id === uid), '待审核列表里能看到刚注册的申请', list.body && list.body.pending);

      const ap = await request('PATCH', '/api/admin/users/' + uid, { approved: 1, note: '自测通过' }, adminCookie);
      is(ap.body && ap.body.ok && ap.body.user.approved, '审核通过生效');
    }

    
    {
      const me = (await request('GET', '/api/session', null, adminCookie)).body.user;
      const r1 = await request('PATCH', '/api/admin/users/' + me.id, { status: 'disabled' }, adminCookie);
      eq(r1.code, 400, '不能停用自己');
      const r2 = await request('PATCH', '/api/admin/users/' + me.id, { role: 'user' }, adminCookie);
      eq(r2.code, 400, '不能撤销自己的超管权限');
      const r3 = await request('DELETE', '/api/admin/users/' + me.id, null, adminCookie);
      eq(r3.code, 400, '不能删除自己');
      const still = (await request('GET', '/api/session', null, adminCookie)).body;
      is(still && still.loggedIn, '上述三次拒绝之后自己仍然在线（没被误踢）');
    }

    
    {
      const r = await request('POST', '/api/admin/users', {
        username: 'made_' + STAMP, nickname: '被管理员建的', tier: 'vip',
      }, adminCookie);
      is(r.body && r.body.ok && typeof r.body.password === 'string' && r.body.password.length >= 8,
        '管理员建号：密码留空时自动生成并返回一次', r.body && r.body.password ? '(长度 ' + r.body.password.length + ')' : r.body);
      if (r.body && r.body.id) {
        const login = await request('POST', '/api/login', { login: 'made_' + STAMP, pw: r.body.password });
        eq(login.code, 200, '自动生成的密码能登录');
        
        await request('DELETE', '/api/admin/users/' + r.body.id, null, adminCookie);
      }
    }
  }

  
  {
    const c1 = (await request('POST', '/api/login', { login: NAME, pw: PW })).cookie;
    const c2 = (await request('POST', '/api/login', { login: NAME, pw: PW })).cookie;
    const ch = await request('POST', '/api/password', { old: PW, pw: PW2 }, c1);
    is(ch.body && ch.body.ok, '改密码成功');
    const other = await request('GET', '/api/session', null, c2);
    is(other.body && other.body.loggedIn === false, '改密码后其它设备被踢下线');
    const self = await request('GET', '/api/session', null, c1);
    is(self.body && self.body.loggedIn === true, '改密码的这台设备保持登录（不能把自己也踢了）');
    const relogin = await request('POST', '/api/login', { login: NAME, pw: PW2 });
    eq(relogin.code, 200, '新密码能登录');
    const oldpw = await request('POST', '/api/login', { login: NAME, pw: PW });
    eq(oldpw.code, 401, '旧密码失效');
  }

  
  if (adminCookie) {
    const live = (await request('POST', '/api/login', { login: NAME, pw: PW2 })).cookie;
    const dis = await request('PATCH', '/api/admin/users/' + uid, { status: 'disabled' }, adminCookie);
    is(dis.body && dis.body.ok, '超管停用账号成功');
    const after = await request('GET', '/api/session', null, live);
    is(after.body && after.body.loggedIn === false, '停用后原有会话立刻失效（不是等它自己过期）');
    const blocked = await request('POST', '/api/login', { login: NAME, pw: PW2 });
    eq(blocked.code, 403, '停用账号无法重新登录');
  }

  
  {
    const { execFileSync } = require('child_process');
    const cli = require('path').join(__dirname, '..', 'tools', 'create-user.js');
    for (const n of [NAME, adminName, 'made_' + STAMP]) {
      if (!n) continue;
      try {
        execFileSync(process.execPath, [cli, '--delete', n], { stdio: 'ignore', timeout: 20000 });
      } catch (e) {  }
    }
    OUT.push('  · 已清理本次自测造的账号');
  }

  console.log(OUT.join('\n'));
  console.log(`\n${fail === 0 ? '✅' : '❌'} 通过 ${pass} 条，失败 ${fail} 条`);
  process.exit(fail === 0 ? 0 : 1);
})().catch(e => {
  console.error('自测异常中断:', e.message);
  console.log(OUT.join('\n'));
  process.exit(1);
});

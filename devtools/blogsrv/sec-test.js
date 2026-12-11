#!/usr/bin/env node
'use strict';


const http = require('http');
const https = require('https');

const BASE = (process.argv[2] || 'http://127.0.0.1:3500').replace(/\/+$/, '');
const IS_TLS = BASE.startsWith('https:');
const UA = 'Mozilla/5.0 (compatible; sec-test)';
const ADMIN_USER = process.env.ADMIN_USER || 'laolv';
const ADMIN_PW = process.env.ADMIN_PW || 'test12345';

let pass = 0, fail = 0;
const failures = [];

function ok(name, cond, detail) {
  if (cond) { pass++; return true; }
  fail++;
  failures.push(name + (detail ? ' → ' + detail : ''));
  return false;
}

function request(path, opt = {}) {
  const { method = 'GET', form, json, cookie, headers = {}, raw } = opt;
  return new Promise((resolve) => {
    const data = raw !== undefined ? raw
      : form ? new URLSearchParams(form).toString()
      : json ? JSON.stringify(json) : null;
    const h = { 'user-agent': UA, ...headers };
    if (form) h['content-type'] = 'application/x-www-form-urlencoded';
    if (json) h['content-type'] = 'application/json';
    if (data) h['content-length'] = Buffer.byteLength(data);
    if (cookie) h.cookie = cookie;
    const u = new URL(BASE + path);
    const mod = IS_TLS ? https : http;
    const r = mod.request({
      method, hostname: u.hostname, port: u.port || (IS_TLS ? 443 : 80),
      path: u.pathname + u.search, headers: h, timeout: 20000,
      rejectUnauthorized: false,
    }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve({
        s: res.statusCode,
        h: res.headers,
        b: Buffer.concat(chunks).toString('utf8'),
        loc: res.headers.location,
      }));
    });
    r.on('timeout', () => { r.destroy(); resolve({ s: 0, h: {}, b: '', loc: null }); });
    r.on('error', (e) => resolve({ s: 0, h: {}, b: '', loc: null, err: e.message }));
    if (data) r.write(data);
    r.end();
  });
}

const ORIGIN = BASE;
const sameOriginHeaders = { origin: ORIGIN };

async function login(user, pw) {
  const r = await request('/login', { method: 'POST', form: { username: user, password: pw } });
  const ck = (r.h['set-cookie'] || []).map((s) => s.split(';')[0]).join('; ');
  return { ok: r.s === 302 && !!ck, cookie: ck, status: r.s };
}

(async () => {
  console.log('目标:', BASE);
  console.log('');

  
  for (const p of ['/admin', '/admin/posts', '/admin/settings', '/user']) {
    const r = await request(p);
    ok('① 未登录 ' + p + ' 应拦下', r.s === 302 || r.s === 401 || r.s === 403, 'code=' + r.s);
  }
  {
    const r = await request('/admin-api/post/save', { method: 'POST', json: { id: 1, title: 'x' }, headers: sameOriginHeaders });
    ok('① 未登录写接口应 401', r.s === 401 || r.s === 403, 'code=' + r.s);
  }

  
  for (const fake of ['lvsess=deadbeef', 'lvsess=' + 'a'.repeat(64), 'lvsess=1; uid=1', 'lvsess=" OR 1=1--']) {
    const r = await request('/admin', { cookie: fake });
    ok('③ 伪造会话 ' + fake.slice(0, 18), r.s === 302 || r.s === 401 || r.s === 403, 'code=' + r.s);
  }

  
  {
    const r = await request('/search?q=%3Cscript%3Ealert(1)%3C%2Fscript%3E');
    const raw = /<script>alert\(1\)<\/script>/i.test(r.b);
    ok('⑤ 搜索反射 XSS 应转义', !raw, raw ? '出现未转义脚本' : '');
    const title = (/<title>([\s\S]*?)<\/title>/i.exec(r.b) || [])[1] || '';
    ok('⑤ title 内 XSS 应转义', !/<script/i.test(title), title.slice(0, 40));
  }
  {
    const r = await request('/%3Cscript%3Ealert(1)%3C/script%3E.html');
    ok('⑤ 404 页 URL 反射应转义', !/<script>alert\(1\)<\/script>/i.test(r.b));
  }

  
  const injPayloads = [
    "/search?q=%27%20OR%201%3D1--",
    "/search?q=%27%3B%20DROP%20TABLE%20contents%3B--",
    "/category/zawen%27%20OR%20%271%27%3D%271/",
    "/tag/%27%20UNION%20SELECT%201--/",
    "/td-tea-forum-notes%27.html",
    "/archives/2026%27/",
  ];
  const sqlLeak = /SQLITE_|syntax error|no such (column|table)|unrecognized token|SQL logic error/i;
  for (const p of injPayloads) {
    const r = await request(p);
    ok('⑥ 注入不泄漏 SQL 错误 ' + p.slice(0, 28), !sqlLeak.test(r.b), (sqlLeak.exec(r.b) || [''])[0]);
  }
  {
    
    const r = await request('/search?q=zzzqqqxxyyzz');
    const n = (r.b.match(/class="post"/g) || []).length;
    ok('⑥ 无匹配词应 0 结果', n === 0, '条数=' + n);
  }

  
  const traversals = [
    '/uploads/../../../etc/passwd',
    '/uploads/..%2f..%2f..%2fetc%2fpasswd',
    '/uploads/%2e%2e%2f%2e%2e%2f%2e%2e%2fetc%2fpasswd',
    '/theme/..%2f..%2f..%2fetc%2fpasswd',
    '/theme/laolv/../../../../etc/passwd',
    '/uploads/....//....//etc/passwd',
  ];
  for (const p of traversals) {
    const r = await request(p);
    const leaked = /root:x:0:0|SQLite format 3/.test(r.b);
    ok('⑦ 穿越应拦 ' + p.slice(0, 30), !leaked, 'code=' + r.s);
  }

  
  {
    const r = await request('/');
    ok('⑨ X-Content-Type-Options', /nosniff/i.test(r.h['x-content-type-options'] || ''));
    ok('⑨ Referrer-Policy', !!r.h['referrer-policy']);
    ok('⑨ X-Frame-Options（防点击劫持）', /sameorigin/i.test(r.h['x-frame-options'] || ''));
    const csp = r.h['content-security-policy'] || '';
    ok('⑨ CSP frame-ancestors', /frame-ancestors/.test(csp), csp.slice(0, 60));
    ok('⑨ CSP object-src', /object-src/.test(csp));
    ok('⑨ Permissions-Policy', !!r.h['permissions-policy']);
    
    ok('⑨ CSP 不含 script-src（避免拦内联）', !/script-src/.test(csp));
  }
  {
    
    for (const p of ['/admin-api/nonexistent', '/data/content.db', '/.git/config']) {
      const r = await request(p);
      const leak = /at Object\.|node:internal|\/app\/lib|ENOENT|SQLITE_/.test(r.b);
      ok('⑨ 错误页不泄漏 ' + p, !leak, (/(at Object\.|node:internal|\/app\/lib|ENOENT|SQLITE_)/.exec(r.b) || [''])[0]);
    }
  }

  
  const adm = await login(ADMIN_USER, ADMIN_PW);
  if (!adm.ok) {
    console.log('\n⚠ 管理员登录失败（' + adm.status + '），跳过 ②④⑧ 三组。');
    console.log('  线上请用 ADMIN_USER/ADMIN_PW 传真实账号。');
  } else {
    console.log('\n（管理员已登录，测试越权 / CSRF / SSRF）');

    
    const csrfCases = [
      ['/admin-api/meta/save', { type: 'tag', name: 'SEC-CSRF' }, '建标签'],
      ['/admin-api/comment/bulk', { ids: [1], act: 'it' }, '批量操作'],
      ['/comment-vote', { cid: '23', v: '1', back: '/' }, '投票'],
    ];
    for (const [p, body, desc] of csrfCases) {
      const isJson = p.startsWith('/admin-api/');
      const send = (headers) => request(p, { method: 'POST', [isJson ? 'json' : 'form']: body, cookie: adm.cookie, headers });
      const evilO = await send({ origin: 'https://evil.example.com' });
      const evilR = await send({ referer: 'https://evil.example.com/x.html' });
      const none = await send({});
      const rejected = (r) => r.s === 403 || r.s === 401;
      ok('④ CSRF ' + desc + '（跨站 Origin）', rejected(evilO), 'code=' + evilO.s);
      ok('④ CSRF ' + desc + '（跨站 Referer）', rejected(evilR), 'code=' + evilR.s);
      ok('④ CSRF ' + desc + '（无来源头）', rejected(none), 'code=' + none.s);
    }

    
    const ssrfTargets = [
      'http://127.0.0.1:3200/api/session',
      'http://localhost:3300/healthz',
      'http://169.254.169.254/latest/meta-data/',
      'http://[::1]:3300/',
      'http://10.0.0.1/a.png',
      'http://192.168.1.1/a.png',
    ];
    for (const u of ssrfTargets) {
      const r = await request('/admin-api/proxy-image', {
        method: 'POST', json: { url: u }, cookie: adm.cookie, headers: sameOriginHeaders,
      });
      
      
      
      
      ok('⑧ SSRF 拦 ' + u.slice(0, 34), r.s === 502, 'code=' + r.s + ' ' + r.b.slice(0, 40));
      
      const leak = /ECONNREFUSED|ENETUNREACH|ETIMEDOUT|::1|127\.0\.0\.1|10\.\d+\.\d+\.\d+/.test(r.b);
      ok('⑧ SSRF 错误不泄漏拓扑 ' + u.slice(0, 22), !leak, r.b.slice(0, 50));
    }

    
    
    const bad = await login('__sec_probe__', 'x');
    ok('② 错误账号无法登录', !bad.ok, 'code=' + bad.status);
  }

  console.log('');
  console.log('════════ 汇总 ════════');
  console.log('通过 ' + pass + ' 项，失败 ' + fail + ' 项');
  if (failures.length) {
    console.log('\n失败明细:');
    for (const f of failures) console.log('  ✗ ' + f);
  }
  process.exit(fail ? 1 : 0);
})().catch((e) => {
  console.error('测试异常:', e && e.message);
  process.exit(2);
});

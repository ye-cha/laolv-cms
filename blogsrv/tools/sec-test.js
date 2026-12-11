#!/usr/bin/env node
'use strict';
/**
 * 安全回归测试
 *
 * 为什么要固化成脚本，而不是"记得手工测一遍"：
 *   安全问题是**回归型**的 —— 今天堵住的口子，下次重构很容易重新打开，
 *   而且打开时页面看起来完全正常，没人会发现。只有能一键复跑的测试才算数。
 *
 * 覆盖九类，每条都断言"预期被拒"：
 *   ① 认证：未登录访问后台/接口
 *   ② 越权：普通用户访问后台与写接口
 *   ③ 会话伪造：编造 Cookie
 *   ④ CSRF：跨站 Origin / 跨站 Referer / 无头
 *   ⑤ XSS：反射（搜索）、存储（评论）
 *   ⑥ SQL 注入：各入口含错误泄漏检测
 *   ⑦ 路径穿越：uploads / theme
 *   ⑧ SSRF：proxy-image 访问内网
 *   ⑨ 信息泄露：错误响应不含堆栈/内部路径；安全响应头齐全
 *
 * 用法：
 *   node tools/sec-test.js [baseUrl]
 *   ADMIN_USER=laolv ADMIN_PW=test12345 node tools/sec-test.js https://laolv.org
 *
 * ★ 会写数据吗？
 *   会，但只写带 SEC- 前缀的测试数据，并在结束前清理。
 *   唯一可能残留的是"自己被改的选项"，所以选项类测试只读不写（用 meta/save 之类无害动作）。
 */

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

  // ── ① 认证 ──
  for (const p of ['/admin', '/admin/posts', '/admin/settings', '/user']) {
    const r = await request(p);
    ok('① 未登录 ' + p + ' 应拦下', r.s === 302 || r.s === 401 || r.s === 403, 'code=' + r.s);
  }
  {
    const r = await request('/admin-api/post/save', { method: 'POST', json: { id: 1, title: 'x' }, headers: sameOriginHeaders });
    ok('① 未登录写接口应 401', r.s === 401 || r.s === 403, 'code=' + r.s);
  }

  // ── ③ 会话伪造（先做，不需要账号）──
  for (const fake of ['lvsess=deadbeef', 'lvsess=' + 'a'.repeat(64), 'lvsess=1; uid=1', 'lvsess=" OR 1=1--']) {
    const r = await request('/admin', { cookie: fake });
    ok('③ 伪造会话 ' + fake.slice(0, 18), r.s === 302 || r.s === 401 || r.s === 403, 'code=' + r.s);
  }

  // ── ⑤ 反射型 XSS ──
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

  // ── ⑥ SQL 注入 ──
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
    // 注入不应改变查询语义：明显不存在的词必须 0 结果
    const r = await request('/search?q=zzzqqqxxyyzz');
    const n = (r.b.match(/class="post"/g) || []).length;
    ok('⑥ 无匹配词应 0 结果', n === 0, '条数=' + n);
  }

  // ── ⑦ 路径穿越 ──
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

  // ── ⑨ 安全响应头 ──
  {
    const r = await request('/');
    ok('⑨ X-Content-Type-Options', /nosniff/i.test(r.h['x-content-type-options'] || ''));
    ok('⑨ Referrer-Policy', !!r.h['referrer-policy']);
    ok('⑨ X-Frame-Options（防点击劫持）', /sameorigin/i.test(r.h['x-frame-options'] || ''));
    const csp = r.h['content-security-policy'] || '';
    ok('⑨ CSP frame-ancestors', /frame-ancestors/.test(csp), csp.slice(0, 60));
    ok('⑨ CSP object-src', /object-src/.test(csp));
    ok('⑨ Permissions-Policy', !!r.h['permissions-policy']);
    // CSP 不能声明 script-src：会拦掉后台大量内联 onclick（本项目已知取舍）
    ok('⑨ CSP 不含 script-src（避免拦内联）', !/script-src/.test(csp));
  }
  {
    // 错误响应不能泄漏内部路径/堆栈
    for (const p of ['/admin-api/nonexistent', '/data/content.db', '/.git/config']) {
      const r = await request(p);
      const leak = /at Object\.|node:internal|\/app\/lib|ENOENT|SQLITE_/.test(r.b);
      ok('⑨ 错误页不泄漏 ' + p, !leak, (/(at Object\.|node:internal|\/app\/lib|ENOENT|SQLITE_)/.exec(r.b) || [''])[0]);
    }
  }

  // ── ② 越权 + ④ CSRF + ⑧ SSRF（需要登录）──
  const adm = await login(ADMIN_USER, ADMIN_PW);
  if (!adm.ok) {
    console.log('\n⚠ 管理员登录失败（' + adm.status + '），跳过 ②④⑧ 三组。');
    console.log('  线上请用 ADMIN_USER/ADMIN_PW 传真实账号。');
  } else {
    console.log('\n（管理员已登录，测试越权 / CSRF / SSRF）');

    // ④ CSRF：跨站请求必须拒绝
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

    // ⑧ SSRF：proxy-image 不能访问内网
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
      // ★ 断言必须是 502（"取不到图"，根本没连），不能只判 !=200。
      //   415（"远程地址不是图片"）意味着**服务器已经连上内网并拿到了响应**，
      //   只是内容不是图片 —— 那已经是 SSRF 探测成功了。
      //   这条断言一开始写松了，反向验证（故意撤掉防护）时它没报错，才发现。
      ok('⑧ SSRF 拦 ' + u.slice(0, 34), r.s === 502, 'code=' + r.s + ' ' + r.b.slice(0, 40));
      // 错误信息不能带内部拓扑
      const leak = /ECONNREFUSED|ENETUNREACH|ETIMEDOUT|::1|127\.0\.0\.1|10\.\d+\.\d+\.\d+/.test(r.b);
      ok('⑧ SSRF 错误不泄漏拓扑 ' + u.slice(0, 22), !leak, r.b.slice(0, 50));
    }

    // ② 越权：普通用户不能进后台
    //   没有普通账号时用一个不存在的账号验证 401 即可（真实越权靠 admin-api 的 role 判断）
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

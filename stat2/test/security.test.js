'use strict';


const assert = require('assert');
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const PORT = 3213;



const mockAcc = require('./mock-accountd');
mockAcc.start();
process.env.ACCOUNTD = mockAcc.url();

process.env.PUBLIC_ORIGIN_BLOG = 'https://laolv.org';
process.env.ACCOUNTD_INTERNAL_KEY = mockAcc.KEY;


const DB = path.join(__dirname, '..', 'data', 'security.test.db');
for (const f of [DB, DB + '-wal', DB + '-shm']) fs.rmSync(f, { force: true });
process.env.DB_FILE = DB;
process.env.SALT = 'sec-test-salt';
process.env.REPORT_OFFLOAD = '0';

const { server, db } = require('../server');

const OUT = [];
const ok = m => OUT.push('  ✔ ' + m);
const fail = m => OUT.push('  ✘ ' + m);

function req(method, p, body, headers = {}) {
  return new Promise((resolve, reject) => {
    const h = { ...headers };
    let data = null;
    if (body !== undefined && body !== null) {
      data = typeof body === 'string' ? body : JSON.stringify(body);
      h['content-type'] = h['content-type'] || 'application/json';
      h['content-length'] = Buffer.byteLength(data);
    }
    const r = http.request({ host: '127.0.0.1', port: PORT, path: p, method, headers: h }, res => {
      const chunks = [];
      res.on('data', c => chunks.push(c));
      res.on('end', () => {
        const raw = Buffer.concat(chunks).toString('utf8');
        let json = null;
        try { json = JSON.parse(raw); } catch {}
        resolve({ code: res.statusCode, raw, json, headers: res.headers });
      });
    });
    r.on('error', reject);
    r.end(data);
  });
}
const cookieOf = res => {
  const sc = res.headers['set-cookie'];
  if (!sc) return '';
  
  
  
  return sc.map(x => x.split(';')[0]).join('; ');
};

(async () => {
  await mockAcc.ready();   
  await new Promise(r => server.listen(PORT, '127.0.0.1', r));
  const base = `http://127.0.0.1:${PORT}`;
  void base;

  
  
  const accA = await mockAcc.signUp('a@sec.test', 'password123');
  assert.ok(accA.ok, 'A 账号中心注册应成功：' + JSON.stringify(accA.json).slice(0, 80));
  const ckA = accA.cookie;
  
  
  
  const addA = await req('POST', '/api/sites', { domain: 'a.example.com', name: 'A站' },
    { cookie: ckA, origin: `http://127.0.0.1:${PORT}` });
  assert.strictEqual(addA.code, 200, 'A 建站应成功：' + addA.raw.slice(0, 120));
  const siteA = addA.json.id;

  
  
  
  
  const ah = require('../lib/auth');
  const nowSec = Math.floor(Date.now() / 1000);
  const bid = db.prepare(`INSERT INTO users (email,pw_hash,created_at,role,status,approved,tier)
    VALUES (?,?,?,'user','active',1,'free')`).run('b@sec.test', ah.hashPassword('password123'), nowSec).lastInsertRowid;
  
  mockAcc.seed([{ username: 'b@sec.test', pw: 'password123', approved: 1 }]);
  const siteB = 'bbbbbbbb';
  db.prepare(`INSERT INTO sites (id,name,domain,tz_offset,retention_days,store_ip,features,record_rate,enabled,vip,created_at)
    VALUES (?,'B站','b.example.com',480,90,0,'depth',0,1,0,?)`).run(siteB, nowSec);
  db.prepare('INSERT INTO members (site_id,user_id,role,created_at) VALUES (?,?,?,?)').run(siteB, bid, 'owner', nowSec);
  const bAcc = await mockAcc.signIn('b@sec.test', 'password123');
  const ckB = bAcc.cookie;
  assert.ok(ckB, 'B 应能登录');

  
  const cid = db.prepare(`INSERT INTO users (email,pw_hash,created_at,role,status,approved,tier)
    VALUES (?,?,?,'user','active',1,'free')`).run('c@sec.test', ah.hashPassword('password123'), nowSec).lastInsertRowid;
  mockAcc.seed([{ username: 'c@sec.test', pw: 'password123', approved: 1 }]);
  const cAcc = await mockAcc.signIn('c@sec.test', 'password123');
  const ckC = cAcc.cookie;
  assert.ok(ckC, 'C 应能登录');
  void cid;

  
  {
    const r1 = await req('GET', '/admin');
    assert.strictEqual(r1.code, 302, '未登录访问 /admin 应 302');
    assert.strictEqual(new URL(r1.headers.location).hostname, 'laolv.org', '应跳 laolv.org 的登录页（唯一用户中心）');

    const r2 = await req('GET', '/api/sites');
    assert.strictEqual(r2.code, 401, '未登录读站点列表应 401');

    
    for (const bad of ['lvsess=deadbeef', 'lvsess=' + crypto.randomBytes(32).toString('hex'), 'lvsess=']) {
      const r = await req('GET', '/api/sites', null, { cookie: bad });
      assert.strictEqual(r.code, 401, `伪造会话 ${bad.slice(0, 20)} 必须 401`);
    }

    
    const r3 = await req('GET', '/api/sites', null, { cookie: "msid=' OR '1'='1" });
    assert.strictEqual(r3.code, 401, '注入式 token 必须 401');
    ok('认证: 未登录 302 / 未授权接口 401 / 伪造与注入式 token 全部拒绝');
  }

  
  
  {
    const r1 = await req('GET', `/panel?p=overview&site=${siteB}&r=30`, null, { cookie: ckC });
    assert.strictEqual(r1.code, 403, `C（无授权）看 B 的站应 403，实际 ${r1.code}`);

    const r2 = await req('GET', `/api/sites/${siteB}`, null, { cookie: ckC });
    assert.ok([403, 404].includes(r2.code), `C 读 B 的站配置应 403/404，实际 ${r2.code}`);

    const r3 = await req('POST', `/api/sites/${siteB}`, { name: '被改名' }, { cookie: ckC });
    assert.ok([403, 404].includes(r3.code), `C 改 B 的站应 403/404，实际 ${r3.code}`);
    const stillB = db.prepare('SELECT name FROM sites WHERE id=?').get(siteB).name;
    assert.strictEqual(stillB, 'B站', 'B 的站名不能被 C 改掉');

    
    const r4 = await req('GET', '/panel?p=overview&site=00000000&r=30', null, { cookie: ckC });
    assert.ok(r4.code >= 400 && !/B站|A站/.test(r4.raw || ''), '不存在的站不该泄露任何站名');
    ok('越权(横向): 看/读/改别人的站全部被拒，且不泄露站点存在性');
  }

  
  
  
  {
    const r1 = await req('GET', `/panel?p=overview&site=${siteB}&r=30`, null, { cookie: ckA });
    assert.strictEqual(r1.code, 200, `超管看任意站的片段应 200，实际 ${r1.code}`);
    const r2 = await req('GET', `/api/sites/${siteB}`, null, { cookie: ckA });
    assert.strictEqual(r2.code, 200, `超管读任意站配置应 200，实际 ${r2.code}`);
    const r3 = await req('GET', `/admin?p=overview&site=${siteB}&r=today`, null, { cookie: ckA });
    assert.strictEqual(r3.code, 200, `超管打开后台页应 200，实际 ${r3.code}`);
    ok('超管视角: 能看任意站的页面/片段/配置（不因没有 membership 行被拒）');
  }

  
  
  {
    const r1 = await req('POST', '/api/admin/users', { email: 'evil@x.com' }, { cookie: ckB, origin: `http://127.0.0.1:${PORT}` });
    assert.strictEqual(r1.code, 403, `普通用户调建号接口应 403，实际 ${r1.code}`);
    assert.ok(!db.prepare('SELECT id FROM users WHERE email=?').get('evil@x.com'), '普通用户不能真的建出账号');

    
    
    const r2 = await req('GET', '/platform', null, { cookie: ckB });
    assert.strictEqual(r2.code, 403, '普通用户访问统计管理页应 403');

    
    const r3 = await req('POST', '/api/admin/users', { email: 'y@x.com' });
    assert.strictEqual(r3.code, 401, '未登录调平台接口应 401');
    ok('越权(纵向): 普通用户建号 403、平台页 403；未登录走 401（认证与授权分开）');
  }

  
  
  
  {
    const evil = { cookie: ckA, origin: 'https://evil.example.com' };
    const r1 = await req('POST', '/api/sites', { domain: 'evil.example.com' }, evil);
    assert.strictEqual(r1.code, 403, `跨站 Origin 的建站请求应 403，实际 ${r1.code}`);
    assert.ok(!db.prepare('SELECT id FROM sites WHERE domain=?').get('evil.example.com'), '跨站请求不能真的建出站来');

    
    const r2 = await req('POST', '/api/sites', { domain: 'evil2.example.com' },
      { cookie: ckA, referer: 'https://evil.example.com/x.html' });
    assert.strictEqual(r2.code, 403, '跨站 Referer 也要拒');

    
    const r3 = await req('POST', '/api/sites', { domain: 'ok.example.com', name: '正常站' },
      { cookie: ckA, origin: `http://127.0.0.1:${PORT}` });
    assert.strictEqual(r3.code, 200, `同源请求应放行，实际 ${r3.code} ${r3.raw.slice(0, 120)}`);

    
    const r4 = await req('POST', '/api/sites', { domain: 'noorg.example.com' }, { cookie: ckA });
    assert.strictEqual(r4.code, 403, '带会话但既无 Origin 又无 Referer 的写请求应拒');

    
    const r5 = await req('POST', '/api/sites', { domain: 'anon.example.com' });
    assert.strictEqual(r5.code, 401, '无会话应 401');
    ok('CSRF: 跨站 Origin/Referer 拒、同源放行、无来源但有会话拒（403）、无会话走 401（logout 豁免）');
  }

  
  {
    const xss = '<script>alert(1)</script><img src=x onerror=alert(2)>';
    const r1 = await req('POST', '/collect', {
      site: siteA, sid: 'xssvid0001', t: 'pv', p: '/xss/' + xss,
      ti: xss, u: 'https://a.example.com/xss?q=' + encodeURIComponent(xss), r: xss,
    }, { origin: 'https://a.example.com', 'user-agent': 'Mozilla/5.0 ' + xss });
    assert.strictEqual(r1.code, 200, '上报应被接受（数据要能存进去才能测渲染）');

    
    db.prepare('UPDATE sites SET name=? WHERE id=?').run(xss, siteA);

    for (const panel of ['visits', 'src-detail', 'overview']) {
      const p = await req('GET', `/panel?p=${panel}&site=${siteA}&r=30`, null, { cookie: ckA });
      assert.strictEqual(p.code, 200);
      assert.ok(!/<script>alert\(1\)<\/script>/.test(p.raw), `${panel} 输出了未转义的 script`);
      assert.ok(!/<img src=x onerror=/.test(p.raw), `${panel} 输出了未转义的事件属性`);
    }

    const pg = await req('GET', '/admin?site=' + siteA, null, { cookie: ckA });
    assert.ok(!/<script>alert\(1\)<\/script>/.test(pg.raw), '整页不能输出未转义 script');
    assert.ok(!/<img src=x onerror=/.test(pg.raw), '整页不能输出未转义 img');
    
    assert.ok(/&lt;script&gt;/.test(pg.raw), '页面里应能看到被转义后的内容');
    ok('XSS(存储型): 上报的 path/title/ref/UA 与站点名含 script/img 事件，面板与整页全部转义输出');
  }

  
  {
    const payloads = [
      "' OR 1=1--", "'; DROP TABLE visits_202611;--", "' UNION SELECT 1,2,3--",
      "1' AND (SELECT COUNT(*) FROM users)>0--",
    ];
    for (const v of payloads) {
      const qs = new URLSearchParams({ p: 'visits', site: siteA, r: '30', path: v, ip: v, term: v, vid: v });
      const p = await req('GET', `/panel?${qs}`, null, { cookie: ckA });
      assert.strictEqual(p.code, 200, `注入 payload 不该让接口报错：${v} → ${p.code}`);
      assert.ok(!/SQLITE_ERROR|syntax error/i.test(p.raw || ''), '报错信息里泄露了 SQL 错误');
    }
    
    
    for (const tbl of ['users', 'sites', 'sessions', 'members']) {
      assert.ok(db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(tbl),
        `${tbl} 表被删了（注入成功）`);
    }
    assert.strictEqual(db.prepare('SELECT COUNT(*) c FROM users').get().c >= 2, true, '用户数据不该被清空');
    ok('SQL 注入: 4 种 payload 打 path/ip/term/vid，接口不报错、表还在、数据量未被放大');
  }

  
  {
    const attacks = [
      '/admin.css/../../server.js', '/%2e%2e/server.js', '/admin.js%00.css',
      '/server.js', '/lib/db.js', '/data/security.test.db', '/public/../server.js',
      '/api/sites/../../etc/passwd',
    ];
    for (const a of attacks) {
      const r = await req('GET', a, null, { cookie: ckA });
      assert.ok(r.code >= 400, `${a} 不该返回 ${r.code}`);
      assert.ok(!/DatabaseSync|require\(|SALT\s*=/.test(r.raw || ''), `${a} 泄露了源码或密钥`);
    }
    ok('路径穿越: 8 种写法全部 4xx，未泄露源码 / 密钥 / 数据库文件');
  }

  
  {
    
    const r1 = await req('POST', '/collect',
      { site: siteA, sid: 'forged1', t: 'pv', p: '/', r: 'https://a.example.com' },
      { origin: 'https://evil.example.com' });
    assert.strictEqual(r1.code, 403, 'Origin 不符必须 403（不能靠 body.r 蒙）');

    
    const r2 = await req('POST', '/collect', { site: siteA, sid: 'forged2', t: 'pv', p: '/' });
    assert.strictEqual(r2.code, 403, '没有 Origin/Referer 必须 403');

    
    const r3 = await req('POST', '/collect', { site: 'ffffffff', t: 'pv', p: '/' },
      { origin: 'https://a.example.com' });
    assert.strictEqual(r3.code, 403, '未知站点必须 403');

    
    
    
    const huge = JSON.stringify({ site: siteA, sid: 'big', t: 'pv', p: '/', r: 'x'.repeat(3 * 1024 * 1024) });
    let r4;
    try { r4 = await req('POST', '/collect', huge, { origin: 'https://a.example.com' }); }
    catch (e) { r4 = { code: 'reset' }; }
    assert.ok(r4.code === 'reset' || [413, 400].includes(r4.code),
      `3MB 上报必须被拒，实际 ${r4.code}`);

    
    const r5 = await req('POST', '/collect', {
      site: siteA, sid: { a: 1 }, t: 'pv', p: ['/x'], ti: { b: 2 }, u: 'not-a-url', d: 'abc',
    }, { origin: 'https://a.example.com' });
    assert.strictEqual(r5.code, 200, '类型混淆不该 500');
    ok('上报: 伪造 Origin 403、无来源 403、未知站点 403、3MB 包被拒、字段类型混淆不 500');
  }

  
  
  
  
  {
    for (const [p, expect] of [['/api/login', 410], ['/api/register', 410], ['/api/me/password', 410]]) {
      const r = await req('POST', p, { email: 'a@sec.test', pw: 'wrongpw' }, { cookie: ckA, origin: `http://127.0.0.1:${PORT}` });
      assert.strictEqual(r.code, expect, `${p} 应已下线（${expect}），实际 ${r.code}`);
    }
    
    const bad = await mockAcc.signIn('a@sec.test', 'definitely-wrong');
    assert.strictEqual(bad.status, 401, '错密码要被账号中心拒绝');
    
    const r2 = await req('GET', '/api/sites', null, { cookie: bad.cookie });
    assert.strictEqual(r2.code, 401, '没有有效会话必须 401');
    ok('登录入口: 统计自己的登录/注册/改密接口全部 410；错密码在账号中心被拒；无会话 401');
  }

  
  {
    const r = await req('GET', '/login');
    const h = r.headers;
    assert.ok(/frame-ancestors 'self'/.test(h['content-security-policy'] || ''), 'CSP 要禁被外站嵌框');
    assert.strictEqual(h['x-content-type-options'], 'nosniff', '要 nosniff');
    assert.strictEqual(h['x-frame-options'], 'SAMEORIGIN', '要 X-Frame-Options');
    assert.ok(/strict-origin-when-cross-origin/.test(h['referrer-policy'] || ''), '要 Referrer-Policy');
    assert.ok(/camera=\(\)/.test(h['permissions-policy'] || ''), '要关掉摄像头/麦克风/定位');
    assert.strictEqual(h['strict-transport-security'], undefined, 'http 下不该发 HSTS');

    const h2 = await req('GET', '/login', null, { 'x-forwarded-proto': 'https' });
    assert.ok(/max-age=\d+/.test(h2.headers['strict-transport-security'] || ''), 'https 下要发 HSTS');
    ok('安全头: CSP/X-Frame/nosniff/Referrer/Permissions 全站生效，HSTS 仅 https 下发');
  }

  
  {
    const r1 = await req('GET', '/api/health');
    assert.ok(!/SALT|pw_hash|SECRET/i.test(r1.raw || ''), '/api/health 不能吐密钥');
    const r2 = await req('GET', '/no-such-page');
    assert.ok(!/at Object\.|node:internal|\.js:\d+:\d+/.test(r2.raw || ''), '404 页不能吐堆栈');
    
    const r3 = await req('POST', '/api/login', '{bad json', { 'content-type': 'application/json' });
    assert.ok(r3.code >= 400 && !/at Object\.|node:internal/.test(r3.raw || ''), '坏 JSON 不能吐堆栈');
    ok('信息泄露: 健康检查无密钥、404 与坏请求均无堆栈');
  }

  
  {
    
    const s1 = await mockAcc.signIn('b@sec.test', 'password123');
    const s2 = await mockAcc.signIn('b@sec.test', 'password123');
    assert.ok(s1.cookie && s2.cookie, '两次登录都应拿到会话');
    assert.notStrictEqual(s1.cookie, s2.cookie, '两次登录应是两个不同会话');
    assert.strictEqual((await req('GET', '/api/sites', null, { cookie: s1.cookie })).code, 200, '会话 1 应可用');

    
    await req('POST', '/api/logout', null, { cookie: s1.cookie });
    assert.strictEqual((await req('GET', '/api/sites', null, { cookie: s1.cookie })).code, 401,
      '退出后该会话必须立即失效');
    
    assert.strictEqual((await req('GET', '/api/sites', null, { cookie: s2.cookie })).code, 200,
      '另一台设备的会话应仍然可用');

    
    const bRow = db.prepare("SELECT id FROM users WHERE email='b@sec.test'").get();
    db.prepare("UPDATE users SET status='disabled' WHERE id=?").run(bRow.id);
    assert.strictEqual((await req('GET', '/api/sites', null, { cookie: s2.cookie })).code, 401,
      '本地停用后必须立刻拒绝（否则禁用形同虚设）');
    db.prepare("UPDATE users SET status='active' WHERE id=?").run(bRow.id);
    ok('会话: 退出只退当前这一台、另一台仍可用；本地停用立刻失效；会话来源是统一账号中心');
  }

  console.log(OUT.join('\n'));
  const bad = OUT.filter(l => l.startsWith('  ✘')).length;
  console.log(`\n${bad ? '✗ 失败 ' + bad + ' 组' : '✓ 安全回归全部通过'}（${OUT.length} 组）`);

  server.close();
  db.close();
  for (const f of [DB, DB + '-wal', DB + '-shm']) { try { fs.rmSync(f, { force: true }); } catch {} }
  process.exit(bad ? 1 : 0);
})().catch(e => {
  console.error('\nFAIL:', e.message);
  console.error((e.stack || '').split('\n').slice(0, 6).join('\n'));
  try { server.close(); } catch {}
  process.exit(1);
});

'use strict';
/**
 * 统计系统安全回归（10 类 × 若干断言）
 *
 * 用法: node test/security.test.js        # 起独立服务 + 临时库，跑完自动清理
 *       （已并入 npm test：文件名以 .test.js 结尾就会被 test/all.js 带上）
 *
 * 为什么要有这个文件
 *   `npm test` 里的 http.test.js 是**功能**验收：能采、能查、能审核。
 *   它不回答"别人能不能越权看我的站""能不能通过筛选框注入 SQL""能不能伪造 Origin 上报"。
 *   这些是安全问题，得单独一套断言，而且要能随时重跑 —— 安全不是"上线前查一次"。
 *
 * ★ 断言必须表达"被拦住的机制"
 *   例：SSRF 的判据不能写 `code != 200`。踩过一次：撤掉防护后接口返回 415
 *   （意味着已经连上了内网），仍然 != 200，测试反而"通过"。
 *
 * ★ 反向验证
 *   每类断言都应当在"撤掉防护"时失败。写完必须故意去掉某道闸跑一遍确认它会红，
 *   否则不知道测试到底在测什么。
 */

const assert = require('assert');
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const PORT = 3213;
// 测试用的假账号中心：统计的登录/注册/改密码都走统一账号中心（accountd），
// 本地跑测试时它不存在 —— 不 mock 的话注册会 503，所有断言都变成"服务不可用"。
// 必须在 require('../server') **之前**设好 env：lib/accountd.js 在加载时读一次地址。
const mockAcc = require('./mock-accountd');
mockAcc.start();
process.env.ACCOUNTD = mockAcc.url();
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
  // ★ 不能只挑 msid。登录会同时下发 lvsess（统一账号中心的会话，Domain=.laolv.org），
  //   改密码/退出这类操作要靠它，浏览器也是全都带上的。
  //   2026-11-23 踩过：只留 msid → 改密码时账号中心认不出人 → 报"请先登录"。
  return sc.map(x => x.split(';')[0]).join('; ');
};

(async () => {
  await mockAcc.ready();   // 假账号中心就绪后再开始跑（登录/注册要靠它）
  await new Promise(r => server.listen(PORT, '127.0.0.1', r));
  const base = `http://127.0.0.1:${PORT}`;
  void base;

  // ── 准备：两个用户，各自一个站 ──
  // 账号统一到 laolv.org：先走假账号中心注册/登录拿 lvsess，再用它访问统计。
  const accA = await mockAcc.signUp('a@sec.test', 'password123');
  assert.ok(accA.ok, 'A 账号中心注册应成功：' + JSON.stringify(accA.json).slice(0, 80));
  const ckA = accA.cookie;
  // ★ 注册只建账号、不建站（站点在"审核通过"那一步才建）。第一个用户是超管、已通过审核，
  //   所以这里可以自己建站。必须断言 200 并拿到 id —— 否则 siteA 变 undefined，
  //   后面所有请求都打到 site=undefined，测试会变成"全绿但什么也没测"。
  const addA = await req('POST', '/api/sites', { domain: 'a.example.com', name: 'A站' },
    { cookie: ckA, origin: `http://127.0.0.1:${PORT}` });
  assert.strictEqual(addA.code, 200, 'A 建站应成功：' + addA.raw.slice(0, 120));
  const siteA = addA.json.id;

  // ★ B 用户必须能用。
  //   第一个注册的人是超管、自动通过；第二个开始要人工审核才能建站。
  //   所以这里直接把 B 建在库里（密码用同一套 hash），再用 API 登录拿会话 ——
  //   这样测的是"越权"，不是"审核流程"（审核流程由 account.test.js 覆盖）。
  const ah = require('../lib/auth');
  const nowSec = Math.floor(Date.now() / 1000);
  const bid = db.prepare(`INSERT INTO users (email,pw_hash,created_at,role,status,approved,tier)
    VALUES (?,?,?,'user','active',1,'free')`).run('b@sec.test', ah.hashPassword('password123'), nowSec).lastInsertRowid;
  // 密码在统一账号中心，本地这份 hash 登录时用不到 —— 要能在账号中心里也"有这个人"
  mockAcc.seed([{ username: 'b@sec.test', pw: 'password123', approved: 1 }]);
  const siteB = 'bbbbbbbb';
  db.prepare(`INSERT INTO sites (id,name,domain,tz_offset,retention_days,store_ip,features,record_rate,enabled,vip,created_at)
    VALUES (?,'B站','b.example.com',480,90,0,'depth',0,1,0,?)`).run(siteB, nowSec);
  db.prepare('INSERT INTO members (site_id,user_id,role,created_at) VALUES (?,?,?,?)').run(siteB, bid, 'owner', nowSec);
  const bAcc = await mockAcc.signIn('b@sec.test', 'password123');
  const ckB = bAcc.cookie;
  assert.ok(ckB, 'B 应能登录');

  /* ★ 再加一个「普通用户 C」，它**不属于任何站**（members 里没有行）。
     为什么必须有它（2026-12-03）：
       原来这段越权断言用的是 A，而 A 是第一个注册的人 = **超管**。
       超管本来就应该能看所有站，可当时的 /panel 用 roleOf() 查 members 表，
       超管没 membership 行 → 403。测试把这个 403 当成了「正确」写死在断言里，
       于是这个 P0 bug 被测试保护着，永远修不掉：
       超管能打开 /admin（站点列表走 isAdmin），但一点日期就 403 → 整页重载
       → 用户看到「点了今天还是回到昨天」。
     ⇒ 横向越权的正确主角是「普通且无授权」的用户，不是超管。 */
  const cid = db.prepare(`INSERT INTO users (email,pw_hash,created_at,role,status,approved,tier)
    VALUES (?,?,?,'user','active',1,'free')`).run('c@sec.test', ah.hashPassword('password123'), nowSec).lastInsertRowid;
  mockAcc.seed([{ username: 'c@sec.test', pw: 'password123', approved: 1 }]);
  const cAcc = await mockAcc.signIn('c@sec.test', 'password123');
  const ckC = cAcc.cookie;
  assert.ok(ckC, 'C 应能登录');
  void cid;

  // ═══ 1. 认证 ═══
  {
    const r1 = await req('GET', '/admin');
    assert.strictEqual(r1.code, 302, '未登录访问 /admin 应 302');
    assert.strictEqual(new URL(r1.headers.location).hostname, 'laolv.org', '应跳 laolv.org 的登录页（唯一用户中心）');

    const r2 = await req('GET', '/api/sites');
    assert.strictEqual(r2.code, 401, '未登录读站点列表应 401');

    // 伪造 / 篡改 token（唯一可信的会话是 lvsess）
    for (const bad of ['lvsess=deadbeef', 'lvsess=' + crypto.randomBytes(32).toString('hex'), 'lvsess=']) {
      const r = await req('GET', '/api/sites', null, { cookie: bad });
      assert.strictEqual(r.code, 401, `伪造会话 ${bad.slice(0, 20)} 必须 401`);
    }

    // SQL 注入式 token
    const r3 = await req('GET', '/api/sites', null, { cookie: "msid=' OR '1'='1" });
    assert.strictEqual(r3.code, 401, '注入式 token 必须 401');
    ok('认证: 未登录 302 / 未授权接口 401 / 伪造与注入式 token 全部拒绝');
  }

  // ═══ 2. 越权（横向：别人的站）═══
  // 主角是 C（普通用户、无任何站点授权）。超管不在此列 —— 他本来就该能看所有站。
  {
    const r1 = await req('GET', `/panel?p=overview&site=${siteB}&r=30`, null, { cookie: ckC });
    assert.strictEqual(r1.code, 403, `C（无授权）看 B 的站应 403，实际 ${r1.code}`);

    const r2 = await req('GET', `/api/sites/${siteB}`, null, { cookie: ckC });
    assert.ok([403, 404].includes(r2.code), `C 读 B 的站配置应 403/404，实际 ${r2.code}`);

    const r3 = await req('POST', `/api/sites/${siteB}`, { name: '被改名' }, { cookie: ckC });
    assert.ok([403, 404].includes(r3.code), `C 改 B 的站应 403/404，实际 ${r3.code}`);
    const stillB = db.prepare('SELECT name FROM sites WHERE id=?').get(siteB).name;
    assert.strictEqual(stillB, 'B站', 'B 的站名不能被 C 改掉');

    // 不存在的站：不能通过"存在/不存在"的差异探测（都应 404 或不泄露）
    const r4 = await req('GET', '/panel?p=overview&site=00000000&r=30', null, { cookie: ckC });
    assert.ok(r4.code >= 400 && !/B站|A站/.test(r4.raw || ''), '不存在的站不该泄露任何站名');
    ok('越权(横向): 看/读/改别人的站全部被拒，且不泄露站点存在性');
  }

  // ═══ 2b. 超管视角：必须能看**任意**站（2026-12-03 新增，防回归）
  //   这一条正是「点日期又回到昨天」的根因：超管能打开 /admin，但 /panel 判他无权限，
  //   前端拿到 403 就 location.reload()，看起来像日期切换坏了。
  {
    const r1 = await req('GET', `/panel?p=overview&site=${siteB}&r=30`, null, { cookie: ckA });
    assert.strictEqual(r1.code, 200, `超管看任意站的片段应 200，实际 ${r1.code}`);
    const r2 = await req('GET', `/api/sites/${siteB}`, null, { cookie: ckA });
    assert.strictEqual(r2.code, 200, `超管读任意站配置应 200，实际 ${r2.code}`);
    const r3 = await req('GET', `/admin?p=overview&site=${siteB}&r=today`, null, { cookie: ckA });
    assert.strictEqual(r3.code, 200, `超管打开后台页应 200，实际 ${r3.code}`);
    ok('超管视角: 能看任意站的页面/片段/配置（不因没有 membership 行被拒）');
  }

  // ═══ 3. 越权（纵向：普通用户 → 统计管理）═══
  // 用 B（普通用户）去碰超管的能力。A 是第一个注册的人，是超管。
  {
    const r1 = await req('POST', '/api/admin/users', { email: 'evil@x.com' }, { cookie: ckB, origin: `http://127.0.0.1:${PORT}` });
    assert.strictEqual(r1.code, 403, `普通用户调建号接口应 403，实际 ${r1.code}`);
    assert.ok(!db.prepare('SELECT id FROM users WHERE email=?').get('evil@x.com'), '普通用户不能真的建出账号');

    // 统计管理现在是独立页 /platform（2026-11-23）。老地址 /admin?p=platform 只 302，
    // 越权要打在**真正渲染的页面**上，否则测的是一条已经不存在渲染路径的地址。
    const r2 = await req('GET', '/platform', null, { cookie: ckB });
    assert.strictEqual(r2.code, 403, '普通用户访问统计管理页应 403');

    // 未登录：401 而不是 403（先认证再授权，别把"你没登录"和"你没权限"混成一句）
    const r3 = await req('POST', '/api/admin/users', { email: 'y@x.com' });
    assert.strictEqual(r3.code, 401, '未登录调平台接口应 401');
    ok('越权(纵向): 普通用户建号 403、平台页 403；未登录走 401（认证与授权分开）');
  }

  // ═══ 4. CSRF ═══
  // 双保险：SameSite=Lax（浏览器层面）+ 同源校验（服务端层面）。
  // 这里测服务端那道：带会话的写请求，来源不是本站就必须拒。
  {
    const evil = { cookie: ckA, origin: 'https://evil.example.com' };
    const r1 = await req('POST', '/api/sites', { domain: 'evil.example.com' }, evil);
    assert.strictEqual(r1.code, 403, `跨站 Origin 的建站请求应 403，实际 ${r1.code}`);
    assert.ok(!db.prepare('SELECT id FROM sites WHERE domain=?').get('evil.example.com'), '跨站请求不能真的建出站来');

    // 有 Referer 但也是外站
    const r2 = await req('POST', '/api/sites', { domain: 'evil2.example.com' },
      { cookie: ckA, referer: 'https://evil.example.com/x.html' });
    assert.strictEqual(r2.code, 403, '跨站 Referer 也要拒');

    // 同源（Origin 与 Host 一致）必须放行 —— 否则正常用户点保存就失败
    const r3 = await req('POST', '/api/sites', { domain: 'ok.example.com', name: '正常站' },
      { cookie: ckA, origin: `http://127.0.0.1:${PORT}` });
    assert.strictEqual(r3.code, 200, `同源请求应放行，实际 ${r3.code} ${r3.raw.slice(0, 120)}`);

    // 没有 Origin/Referer 但有会话：宁可拒（浏览器不会这样发；能这样发的是脚本）
    const r4 = await req('POST', '/api/sites', { domain: 'noorg.example.com' }, { cookie: ckA });
    assert.strictEqual(r4.code, 403, '带会话但既无 Origin 又无 Referer 的写请求应拒');

    // 不带会话的写请求：走正常 401，不该被 CSRF 检查"抢答"成 403（不然前端不好处理）
    const r5 = await req('POST', '/api/sites', { domain: 'anon.example.com' });
    assert.strictEqual(r5.code, 401, '无会话应 401');
    ok('CSRF: 跨站 Origin/Referer 拒、同源放行、无来源但有会话拒（403）、无会话走 401（logout 豁免）');
  }

  // ═══ 5. XSS（存储型：上报字段 → 面板输出）═══
  {
    const xss = '<script>alert(1)</script><img src=x onerror=alert(2)>';
    const r1 = await req('POST', '/collect', {
      site: siteA, sid: 'xssvid0001', t: 'pv', p: '/xss/' + xss,
      ti: xss, u: 'https://a.example.com/xss?q=' + encodeURIComponent(xss), r: xss,
    }, { origin: 'https://a.example.com', 'user-agent': 'Mozilla/5.0 ' + xss });
    assert.strictEqual(r1.code, 200, '上报应被接受（数据要能存进去才能测渲染）');

    // 站点名也注入一遍（后台列表、顶栏都渲染它）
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
    // 转义后的形态必须真的存在（说明是"转过"而不是"没渲染"）
    assert.ok(/&lt;script&gt;/.test(pg.raw), '页面里应能看到被转义后的内容');
    ok('XSS(存储型): 上报的 path/title/ref/UA 与站点名含 script/img 事件，面板与整页全部转义输出');
  }

  // ═══ 6. SQL 注入（筛选参数）═══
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
    // 表结构还在（DROP 没执行）。注意不能只查 visits_*：月表是**写入时才建**的，
    // 空库上本来就没有，那样断言会假失败。真正要确认的是核心表没被删掉。
    for (const tbl of ['users', 'sites', 'sessions', 'members']) {
      assert.ok(db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(tbl),
        `${tbl} 表被删了（注入成功）`);
    }
    assert.strictEqual(db.prepare('SELECT COUNT(*) c FROM users').get().c >= 2, true, '用户数据不该被清空');
    ok('SQL 注入: 4 种 payload 打 path/ip/term/vid，接口不报错、表还在、数据量未被放大');
  }

  // ═══ 7. 路径穿越 / 任意文件读 ═══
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

  // ═══ 8. 上报接口（伪造归属 / 超大包 / 类型混淆）═══
  {
    // 伪造 Origin：上报必须认 Origin/Referer，不能认 body 里的 r
    const r1 = await req('POST', '/collect',
      { site: siteA, sid: 'forged1', t: 'pv', p: '/', r: 'https://a.example.com' },
      { origin: 'https://evil.example.com' });
    assert.strictEqual(r1.code, 403, 'Origin 不符必须 403（不能靠 body.r 蒙）');

    // 完全不给 Origin/Referer：也不许写
    const r2 = await req('POST', '/collect', { site: siteA, sid: 'forged2', t: 'pv', p: '/' });
    assert.strictEqual(r2.code, 403, '没有 Origin/Referer 必须 403');

    // 不存在的站点
    const r3 = await req('POST', '/collect', { site: 'ffffffff', t: 'pv', p: '/' },
      { origin: 'https://a.example.com' });
    assert.strictEqual(r3.code, 403, '未知站点必须 403');

    // 超大包：必须被拒，不能让内存被堆满。
    // 两种都算"拒住了"：① 回 413 ② 服务端读够上限直接断连接（ECONNRESET）。
    // 第二种在测试里表现为请求抛错 —— 那是**保护生效**，不是 bug，所以单独放行。
    const huge = JSON.stringify({ site: siteA, sid: 'big', t: 'pv', p: '/', r: 'x'.repeat(3 * 1024 * 1024) });
    let r4;
    try { r4 = await req('POST', '/collect', huge, { origin: 'https://a.example.com' }); }
    catch (e) { r4 = { code: 'reset' }; }
    assert.ok(r4.code === 'reset' || [413, 400].includes(r4.code),
      `3MB 上报必须被拒，实际 ${r4.code}`);

    // 类型混淆：数组/对象塞进字符串字段不能把入库搞崩
    const r5 = await req('POST', '/collect', {
      site: siteA, sid: { a: 1 }, t: 'pv', p: ['/x'], ti: { b: 2 }, u: 'not-a-url', d: 'abc',
    }, { origin: 'https://a.example.com' });
    assert.strictEqual(r5.code, 200, '类型混淆不该 500');
    ok('上报: 伪造 Origin 403、无来源 403、未知站点 403、3MB 包被拒、字段类型混淆不 500');
  }

  // ═══ 9. 登录入口已收口到统一账号中心 ═══
  // ★ 2026-11-23：全站只有一套用户中心。统计再有自己的登录接口，
  //   就等于留了第二个可以试密码的地方（限速策略还各管一套）。
  //   这里断言"它真的没了"，而不是去测它的限速 —— 那套逻辑在 accountd 里。
  {
    for (const [p, expect] of [['/api/login', 410], ['/api/register', 410], ['/api/me/password', 410]]) {
      const r = await req('POST', p, { email: 'a@sec.test', pw: 'wrongpw' }, { cookie: ckA, origin: `http://127.0.0.1:${PORT}` });
      assert.strictEqual(r.code, expect, `${p} 应已下线（${expect}），实际 ${r.code}`);
    }
    // 密码错时账号中心那条路依然拒绝（证明"关掉自己的入口"没有把校验一起关掉）
    const bad = await mockAcc.signIn('a@sec.test', 'definitely-wrong');
    assert.strictEqual(bad.status, 401, '错密码要被账号中心拒绝');
    // 用错密码拿到的 cookie（空）不能访问统计
    const r2 = await req('GET', '/api/sites', null, { cookie: bad.cookie });
    assert.strictEqual(r2.code, 401, '没有有效会话必须 401');
    ok('登录入口: 统计自己的登录/注册/改密接口全部 410；错密码在账号中心被拒；无会话 401');
  }

  // ═══ 10. 安全响应头 ═══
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

  // ═══ 11. 信息泄露 ═══
  {
    const r1 = await req('GET', '/api/health');
    assert.ok(!/SALT|pw_hash|SECRET/i.test(r1.raw || ''), '/api/health 不能吐密钥');
    const r2 = await req('GET', '/no-such-page');
    assert.ok(!/at Object\.|node:internal|\.js:\d+:\d+/.test(r2.raw || ''), '404 页不能吐堆栈');
    // 服务端异常：非法 JSON 不能返回堆栈
    const r3 = await req('POST', '/api/login', '{bad json', { 'content-type': 'application/json' });
    assert.ok(r3.code >= 400 && !/at Object\.|node:internal/.test(r3.raw || ''), '坏 JSON 不能吐堆栈');
    ok('信息泄露: 健康检查无密钥、404 与坏请求均无堆栈');
  }

  // ═══ 12. 会话生命周期（会话在统一账号中心，这里验"统计跟不跟着变"） ═══
  {
    // 两次登录拿到两个独立会话（两台设备）
    const s1 = await mockAcc.signIn('b@sec.test', 'password123');
    const s2 = await mockAcc.signIn('b@sec.test', 'password123');
    assert.ok(s1.cookie && s2.cookie, '两次登录都应拿到会话');
    assert.notStrictEqual(s1.cookie, s2.cookie, '两次登录应是两个不同会话');
    assert.strictEqual((await req('GET', '/api/sites', null, { cookie: s1.cookie })).code, 200, '会话 1 应可用');

    // 退出登录（统计的 /api/logout 会去销毁账号中心那个会话）
    await req('POST', '/api/logout', null, { cookie: s1.cookie });
    assert.strictEqual((await req('GET', '/api/sites', null, { cookie: s1.cookie })).code, 401,
      '退出后该会话必须立即失效');
    // ★ 另一台设备的会话不该被牵连（退出是"退这一台"，不是"全端下线"）
    assert.strictEqual((await req('GET', '/api/sites', null, { cookie: s2.cookie })).code, 200,
      '另一台设备的会话应仍然可用');

    // 本地停用 → 立刻失效，不用等账号中心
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

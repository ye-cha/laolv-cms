'use strict';
// 端到端：loader / agent / collect / 归属校验 / 停采 / 限流前置
const assert = require('assert');
const http = require('http');
const fs = require('fs');
const path = require('path');

const PORT = 3210;
// 测试用的假账号中心：统计的登录/注册/改密码都走统一账号中心（accountd），
// 本地跑测试时它不存在 —— 不 mock 的话注册会 503，所有断言都变成"服务不可用"。
// 必须在 require('../server') **之前**设好 env：lib/accountd.js 在加载时读一次地址。
const mockAcc = require('./mock-accountd');
mockAcc.start();
process.env.ACCOUNTD = mockAcc.url();
process.env.ACCOUNTD_INTERNAL_KEY = mockAcc.KEY;


const DB = path.join(__dirname, '..', 'data', 'http.test.db');
for (const f of [DB, DB + '-wal', DB + '-shm']) fs.rmSync(f, { force: true });
process.env.DB_FILE = DB;
process.env.SALT = 'test-salt';
// 功能测试走"本地直跑"路径：不需要 worker，跑得快，
// 也不会出现"worker 持有连接导致测试库删不掉"。分离本身由 offload.test.js 专门测。
process.env.REPORT_OFFLOAD = '0';

const { server, db, flush, dropSiteCache } = require('../server');

const OUT = [];
const ok = m => OUT.push('  ✔ ' + m);

function req(method, p, body, headers = {}) {
  return new Promise((resolve, reject) => {
    const h = { ...headers };
    // 浏览器对同源 POST 一定会带 Origin；服务端有同源闸（CSRF 第二道），
    // 所以测试也必须像浏览器那样带上，否则会 403 —— 那是测试不像真实请求，不是代码错。
    if (h.cookie && !h.origin && !h.referer) h.origin = 'http://127.0.0.1:3210';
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

function cookieOf(res) {
  const sc = res.headers['set-cookie'];
  return sc ? sc[0].split(';')[0] : '';
}

(async () => {
  await mockAcc.ready();   // 假账号中心就绪后再开始跑（登录/注册要靠它）
  await new Promise(r => server.listen(PORT, r));

  // ── 1. loader ──
  {
    const a = await req('GET', '/s.js');
    const b = await req('GET', '/s.v1.js');
    const c = await req('GET', '/s.v3.js');
    assert.strictEqual(a.code, 200);
    assert.strictEqual(a.raw, b.raw, '所有版本 URL 返回同一份 loader');
    assert.strictEqual(a.raw, c.raw);
    assert.ok(a.headers['cache-control'].includes('immutable'), 'loader 必须长期 immutable');
    assert.ok(a.raw.includes('data-site'), 'loader 应读取 data-site');
    assert.ok(a.raw.length <= 400, `loader ${a.raw.length}B 超 400B`);
    // ETag 304
    const e = await req('GET', '/s.js', null, { 'if-none-match': a.headers.etag });
    assert.strictEqual(e.code, 304, 'ETag 应命中 304');
    ok(`loader: ${a.raw.length}B, /s.js 与 /s.v1.js /s.v3.js 内容一致, ETag 304`);
  }

  // ── 2. 账号 + 建站 ──
  // ★ 账号现在只在 laolv.org 注册（统计的 /api/register 已下线，返回 410）。
  //   所以这里先走一遍假账号中心拿 lvsess，再用它访问统计 —— 这才是真实链路。
  const acc = await mockAcc.signUp('e2e@x.com', 'password123');
  assert.ok(acc.ok, '账号中心注册应成功：' + JSON.stringify(acc.json).slice(0, 80));
  const ck = acc.cookie;
  assert.ok(ck.startsWith('lvsess='), '应拿到统一账号中心的会话 cookie');

  // 统计的注册/登录接口必须已下线（否则就是两套用户中心）
  const deadReg = await req('POST', '/api/register', { email: 'x@x.com', pw: 'password123' });
  assert.strictEqual(deadReg.code, 410, '统计自己的注册接口必须已下线');

  const add = await req('POST', '/api/sites', { domain: 'example.com', name: '测试站' }, { cookie: ck });
  assert.strictEqual(add.code, 200, add.raw);
  const siteId = add.json.id;
  assert.ok(/^[a-f0-9]{8}$/.test(siteId), 'site_id 应为 8 位 hex');
  assert.ok(add.json.snippet.includes(`data-site="${siteId}"`));
  assert.ok(add.json.snippet.includes('https://stat.laolv.org/s.js'), '代码必须给完整绝对地址');
  ok(`建站: ${siteId}, 代码 = ${add.json.snippet}`);

  // ── 3. agent 按站点生成 ──
  {
    const a = await req('GET', `/a.js?s=${siteId}&o=https%3A%2F%2Fstat.laolv.org`);
    assert.strictEqual(a.code, 200);
    assert.ok(a.raw.includes(siteId), 'agent 应硬编码 site');
    assert.ok(a.raw.includes('https://stat.laolv.org/collect'), '上报地址必须是绝对 URL');
    assert.ok(!a.raw.includes("addEventListener('click'"), '默认只开 depth，不该有 click');
    assert.ok(a.raw.includes("addEventListener('scroll'"), '默认 features=depth，应有滚动监听');
    // ★ 录屏必须默认关闭，且下发的 agent 里不能出现 rrweb
    //   录屏是唯一"体积大、增长快"的采集项，默认打开等于给用户埋存储炸弹。
    //   这条断言是硬闸门：谁把默认值改成开录屏，测试立刻红。
    assert.ok(!/rrweb/i.test(a.raw), '默认绝不能下发 rrweb（录屏默认关闭）');
    assert.ok(!/Math\.random\(\)\*100/.test(a.raw), '默认不该有录屏采样 roll');
    const siteRow = db.prepare('SELECT features, record_rate FROM sites WHERE id=?').get(siteId);
    assert.strictEqual(siteRow.record_rate, 0, '新建站点采样率必须是 0');
    assert.ok(!siteRow.features.split(',').includes('rec'), '新建站点功能位默认不含 rec');
    assert.ok(a.headers['cache-control'].includes('max-age=60'), 'agent 缓存 60 秒');
    assert.ok(a.headers['cache-control'].includes('stale-while-revalidate'), '应带 SWR');
    // ETag 304
    const b = await req('GET', `/a.js?s=${siteId}&o=https%3A%2F%2Fstat.laolv.org`, null, { 'if-none-match': a.headers.etag });
    assert.strictEqual(b.code, 304, 'agent ETag 应命中 304');
    // 未知站点
    const nf = await req('GET', '/a.js?s=deadbeef&o=https%3A%2F%2Fstat.laolv.org');
    assert.strictEqual(nf.code, 404);
    ok('agent: 按站点生成、绝对 URL、60 秒缓存 + SWR、ETag 304、未知站点 404');
  }

  // ── 4. 上报（正常） ──
  const ORIGIN = { origin: 'https://example.com', 'user-agent': 'Mozilla/5.0 (Windows NT 10.0) Chrome/145.0 Safari/537.36' };
  {
    const r = await req('POST', '/collect',
      { site: siteId, sid: 'vid-e2e-1', t: 'pv', p: '/hello', u: 'https://example.com/hello?utm_source=newsletter', ti: '标题', r: 'https://www.google.com/search?q=测试', sr: '1920x1080' },
      ORIGIN);
    assert.strictEqual(r.code, 200);
    assert.deepStrictEqual(r.json, { ok: true });
    ok('上报: 200 {ok:true}');
  }

  // ── 5. 归属校验 ──
  {
    const bad = await req('POST', '/collect', { site: siteId, sid: 'x', t: 'pv', p: '/' }, { origin: 'https://evil.com' });
    assert.strictEqual(bad.code, 403);
    assert.strictEqual(bad.json.err, 'domain mismatch');
    const noOrigin = await req('POST', '/collect', { site: siteId, sid: 'x', t: 'pv', p: '/' });
    assert.strictEqual(noOrigin.code, 403, '无 Origin/Referer 必须拒绝');
    const sub = await req('POST', '/collect', { site: siteId, sid: 'x', t: 'pv', p: '/' }, { origin: 'https://blog.example.com' });
    assert.strictEqual(sub.code, 200, '子域名应放行');
    ok('归属校验: 异域 403 / 无头 403 / 子域放行');
  }

  // ── 6. 去重 ──
  {
    const a = await req('POST', '/collect', { site: siteId, sid: 'dup', t: 'pv', p: '/same' }, ORIGIN);
    const b = await req('POST', '/collect', { site: siteId, sid: 'dup', t: 'pv', p: '/same' }, ORIGIN);
    assert.strictEqual(a.code, 200);
    assert.strictEqual(b.json.dedup, 1, '1 秒内重复应去重');
    ok('去重: 同 vid+path+event 1 秒内第二次 dedup=1');
  }

  // ── 7. 落库正确性 ──
  flush();
  {
    const T = require('../lib/time');
    const now = Math.floor(Date.now() / 1000);
    const tables = T.monthsInRange(db, now - 86400, now + 60, 480);
    assert.ok(tables.length >= 1);
    const rows = db.prepare(`SELECT * FROM ${tables[0]} WHERE site_id=? ORDER BY id`).all(siteId);
    const pv = rows.filter(r => r.event === 'pv');
    assert.ok(pv.length >= 3, `应有 >=3 条 pv, 实际 ${pv.length}`);
    const first = pv[0];
    assert.strictEqual(first.path, '/hello');
    assert.strictEqual(first.src_category, 'search', 'google referer 应归为 search');
    assert.strictEqual(first.src_name, 'google');
    assert.strictEqual(first.src_term, '测试', '应提取关键词');
    assert.strictEqual(first.device, 'desktop');
    assert.strictEqual(first.os, 'Windows 10/11');
    assert.strictEqual(first.browser, 'Chrome 145');
    assert.strictEqual(first.ip, '', 'store_ip=0 时不许存明文 IP');
    assert.ok(first.ip_hash && first.ip_hash.length === 16, '有 ip_hash');
    assert.ok(first.session_id, 'pv 必须带 session_id');
    ok(`落库: search/google/测试, Windows 10/11 + Chrome 145, 无明文 IP, 有 session_id`);
  }

  // ── 8. 会话与聚合一致 ──
  {
    const s = db.prepare('SELECT count(*) n, sum(pv) p FROM sessions WHERE site_id=?').get(siteId);
    const a = db.prepare("SELECT COALESCE(sum(pv),0) p FROM agg_day WHERE site_id=? AND dim='category'").get(siteId);
    assert.strictEqual(s.p, a.p, `会话 pv 求和(${s.p}) 必须等于聚合 pv(${a.p})`);
    ok(`一致性: 会话 ${s.n} 个 / ${s.p} 页 = 聚合 ${a.p}`);
  }

  // ── 9. 停采：服务端拒绝，且与客户端版本无关 ──
  {
    await req('PATCH', `/api/sites/${siteId}`, { enabled: false }, { cookie: ck });
    const before = db.prepare('SELECT count(*) c FROM sessions WHERE site_id=?').get(siteId).c;
    const r = await req('POST', '/collect', { site: siteId, sid: 'off1', t: 'pv', p: '/off' }, ORIGIN);
    assert.strictEqual(r.code, 200);
    assert.strictEqual(r.json.off, 1, '停采应返回 off=1');
    flush();
    const after = db.prepare('SELECT count(*) c FROM sessions WHERE site_id=?').get(siteId).c;
    assert.strictEqual(after, before, '停采期间不许写入任何数据');
    // agent 也应变成空壳
    const ag = await req('GET', `/a.js?s=${siteId}&o=https%3A%2F%2Fstat.laolv.org`);
    assert.ok(ag.raw.includes('disabled'), '停采时 agent 应为空壳');
    await req('PATCH', `/api/sites/${siteId}`, { enabled: true }, { cookie: ck });
    ok('停采: /collect 200{off:1} 但零写入, agent 变空壳, 恢复后正常');
  }

  // ── 10. 功能位改配置后 agent 立刻变化 ──
  {
    const before = await req('GET', `/a.js?s=${siteId}&o=https%3A%2F%2Fstat.laolv.org`);
    assert.ok(!before.raw.includes("addEventListener('click'"));
    await req('PATCH', `/api/sites/${siteId}`, { features: ['ev', 'heat', 'depth'] }, { cookie: ck });
    const after = await req('GET', `/a.js?s=${siteId}&o=https%3A%2F%2Fstat.laolv.org`);
    assert.ok(after.raw.includes("addEventListener('click'"), '开 heat 后 agent 应有 click');
    assert.ok(after.raw.includes('__ms'), '开 ev 后应有命名空间');
    assert.notStrictEqual(after.headers.etag, before.headers.etag, '配置变化必须换 ETag');
    ok('配置生效: 后台开 ev+heat → agent 立即含对应代码, ETag 变化（客户代码不动）');
  }

  // ── 11. 权限隔离 ──
  {
    // 另一个账号也从账号中心来（统计不再能自己注册）
    const acc2 = await mockAcc.signUp('other@x.com', 'password123');
    const ck2 = acc2.cookie;
    assert.strictEqual((await req('GET', `/api/sites/${siteId}`, null, { cookie: ck2 })).code, 404, '他人站点应 404');
    assert.strictEqual((await req('PATCH', `/api/sites/${siteId}`, { name: 'hack' }, { cookie: ck2 })).code, 404);
    assert.strictEqual((await req('GET', '/api/sites')).code, 401, '未登录 401');
    ok('权限: 他人站点 404（不泄露存在性）, 未登录 401');
  }

  // ── 12. 健康检查 ──
  {
    const h = await req('GET', '/api/health');
    assert.strictEqual(h.code, 200);
    assert.strictEqual(h.json.ok, true);
    assert.ok(typeof h.json.queue === 'number');
    ok(`健康检查: queue=${h.json.queue} lastFlushAgo=${h.json.lastFlushAgo}s`);
  }

  // ── 13. 安全响应头 ──
  // 这些头一旦被某次重构弄丢，是"看起来一切正常、实际少了一层防护"的典型。
  {
    for (const p of ['/', '/login', '/admin.css', '/api/health']) {
      const r = await req('GET', p);
      const h = r.headers;
      assert.ok(/frame-ancestors 'self'/.test(h['content-security-policy'] || ''),
        `${p} 缺 CSP frame-ancestors（防点击劫持）`);
      assert.strictEqual(h['x-content-type-options'], 'nosniff', `${p} 缺 nosniff`);
      assert.strictEqual(h['x-frame-options'], 'SAMEORIGIN', `${p} 缺 X-Frame-Options`);
      assert.ok(/strict-origin/.test(h['referrer-policy'] || ''), `${p} 缺 Referrer-Policy`);
      assert.ok(/camera=\(\)/.test(h['permissions-policy'] || ''), `${p} 缺 Permissions-Policy`);
    }

    // HSTS 只能在 https 下发：本地 http 也发的话会把自己锁死在 https 上
    const plain = await req('GET', '/login');
    assert.strictEqual(plain.headers['strict-transport-security'], undefined, 'http 下不该发 HSTS');
    const https = await req('GET', '/login', null, { 'x-forwarded-proto': 'https' });
    assert.ok(/max-age=\d+/.test(https.headers['strict-transport-security'] || ''),
      '走 https 时必须发 HSTS');
    ok('安全头: CSP/nosniff/X-Frame/Referrer/Permissions 全站生效；HSTS 仅 https 下发');
  }

  // ── 14. 静态资源不可穿越 ──
  // 路径拼接一律走白名单正则。这里用几种典型穿越写法验证拿不到代码文件。
  {
    const attacks = [
      '/admin.css/../../server.js',
      '/%2e%2e/server.js',
      '/admin.js%00.css',
      '/lib/db.js',
      '/server.js',
      '/data/stats.db',
    ];
    for (const a of attacks) {
      const r = await req('GET', a);
      assert.ok(r.code === 404 || r.code === 400, `${a} 不该返回 ${r.code}`);
      assert.ok(!/DatabaseSync|require\(/.test(r.raw || ''), `${a} 泄露了源码`);
    }
    ok('静态资源: 6 种路径穿越写法全部 404，未泄露源码与数据文件');
  }

  // ── 15. 传输层提速：ETag/304 + 首屏内联样式（2026-11-23）──
  // 这两条不是"最好有"，而是"改回去就白干"的性能契约：
  //   · 面板来回切是最高频操作，没 ETag 就要每次重传 4~33KB
  //   · 样式表外链会让首屏多一个阻塞渲染的往返（国内 ≈1.2s）
  {
    // 面板：第一次 200 带 ETag，带 If-None-Match 再来一次必须 304 且零字节
    const p1 = await req('GET', `/panel?p=trend&site=${siteId}&r=30`, null, { cookie: ck });
    assert.strictEqual(p1.code, 200);
    assert.ok(p1.headers.etag, '面板响应要带 ETag');
    // 可存 + 每次回源确认。`no-cache` 与 `max-age=0, must-revalidate` 等价，两者都接受；
    // 关键是不能是 no-store —— 那样浏览器手里没副本，永远不会带 If-None-Match。
    assert.ok(/no-cache|max-age=0/.test(p1.headers['cache-control'] || ''),
      '要"可存但必须回源确认"（no-cache 或 max-age=0），不能 no-store');
    assert.ok(/private/.test(p1.headers['cache-control'] || ''), '按登录态生成的页面必须 private');
    const p2 = await req('GET', `/panel?p=trend&site=${siteId}&r=30`, null,
      { cookie: ck, 'if-none-match': p1.headers.etag });
    assert.strictEqual(p2.code, 304, `内容没变应回 304，实际 ${p2.code}`);
    assert.strictEqual((p2.raw || '').length, 0, '304 不许带 body');

    // 实时面板例外：数字每 5 秒变，加 ETag 只是白算一遍
    const rt = await req('GET', `/panel?p=realtime&site=${siteId}&r=today`, null, { cookie: ck });
    assert.ok(!rt.headers.etag, '实时面板不该有 ETag（内容一直在变）');

    // 整页：内联样式，且不再有外链 stylesheet
    const pg = await req('GET', '/admin?site=' + siteId, null, { cookie: ck });
    assert.ok(pg.raw.includes('<style>'), '后台整页要内联样式');
    assert.ok(!pg.raw.includes('rel="stylesheet"'), '不该再外链 CSS（那是一次阻塞渲染的往返）');

    // ★ 登录/注册/找回密码/用户中心：统计**不再自己渲染**，只 302 到 laolv.org
    //   （唯一用户中心）。所以这里断言的是跳转目标，而不是"页面长什么样"。
    for (const [from, to] of [['/login', '/login'], ['/register', '/register'],
      ['/forgot', '/forgot'], ['/account', '/account']]) {
      const r = await req('GET', from);
      assert.strictEqual(r.code, 302, `${from} 应 302 到 laolv.org`);
      const loc = String(r.headers.location || '');
      assert.ok(loc.startsWith('https://laolv.org' + to), `${from} 应跳 https://laolv.org${to}，实际 ${loc}`);
      // 登录后要能回到统计（back 指回 stat.laolv.org），但**目的地主机**必须是 laolv.org：
      // 判断"跳哪儿"看的是 host，不是整条 URL 里出现过什么字符串。
      assert.strictEqual(new URL(loc).hostname, 'laolv.org', `${from} 的目的地必须是 laolv.org`);
    }

    // 内联的 CSS 里不能有注释（注释是给改代码的人看的，不该让访客下载）
    assert.ok(!/\/\*\s*[=—]/.test(pg.raw.split('</style>')[0] || ''),
      '内联样式里不该还有注释块');

    // ★ 压缩必须由应用自己做，不能指望反代（2026-11-23 线上踩到）
    //   第一版让 Caddy 的 encode 压，结果 ETag 与 Content-Length 都被丢掉（压缩后字节变了），
    //   线上 304 完全失效，而本地没 Caddy 所以测不出来。这里把三件事一起断言：
    const br = await req('GET', `/panel?p=trend&site=${siteId}&r=30`, null,
      { cookie: ck, 'accept-encoding': 'br, gzip' });
    assert.strictEqual(br.code, 200);
    assert.strictEqual(br.headers['content-encoding'], 'br', '带 br 的请求应回 br（应用自己压）');
    assert.ok(Number(br.headers['content-length']) > 0, '必须给 Content-Length（不然反代会改成 chunked 并丢 ETag）');
    assert.ok(/accept-encoding/i.test(br.headers['vary'] || ''), 'Vary 要含 Accept-Encoding');
    assert.ok(/-(br|gzip)"$/.test(br.headers.etag || ''), 'ETag 必须区分编码（不同编码是不同实体）');
    // 用 br 的 ETag 去要 gzip：不能回 304，否则浏览器会拿 br 的校验值配 gzip 的内容
    const cross = await req('GET', `/panel?p=trend&site=${siteId}&r=30`, null,
      { cookie: ck, 'accept-encoding': 'gzip', 'if-none-match': br.headers.etag });
    assert.strictEqual(cross.code, 200, '跨编码的 ETag 不能命中 304');
    // 同编码重取 → 304 零字节
    const again = await req('GET', `/panel?p=trend&site=${siteId}&r=30`, null,
      { cookie: ck, 'accept-encoding': 'br, gzip', 'if-none-match': br.headers.etag });
    assert.strictEqual(again.code, 304, '同编码重取应 304');
    assert.strictEqual((again.raw || '').length, 0, '304 不许带 body');

    ok('传输提速: 应用内 br 压缩 + 强 ETag（按编码区分）+ Content-Length，同编码重取 304 零字节、跨编码不命中；后台内联样式无外链无注释、登录/注册/用户中心 302 到 laolv.org');
  }

  console.log(OUT.join('\n'));
  console.log(`\n全部通过: ${OUT.length} 组 HTTP 端到端断言`);

  server.close();
  db.close();
  for (const f of [DB, DB + '-wal', DB + '-shm']) { try { fs.rmSync(f, { force: true }); } catch {} }
  process.exit(0);
})().catch(e => {
  console.error('\nFAIL:', e.message);
  console.error((e.stack || '').split('\n').slice(0, 4).join('\n'));
  try { server.close(); } catch {}
  process.exit(1);
});

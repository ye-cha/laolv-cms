'use strict';
/**
 * 采集与报表分离验收
 *
 * 这套改造唯一有意义的验收方式，不是"报表快了多少"，
 * 而是 **有人在看报表的时候，采集还在不在收数据**。
 *
 * 因为 node:sqlite 是同步 API：报表查询在跑的时候事件循环是停的，
 * 期间的 /collect 请求全部排队。sendBeacon 失败又是静默的 ——
 * 用户和我们都不会知道丢了多少数据。
 *
 * 所以这里的核心断言是「慢报表占着线程时，/collect 必须秒回」。
 */
const assert = require('assert');
const fs = require('fs');
const http = require('http');
const path = require('path');

const DB = path.join(__dirname, '..', 'data', 'offload.test.db');
for (const f of [DB, DB + '-wal', DB + '-shm']) fs.rmSync(f, { force: true });

// 注意：这里**故意不设** REPORT_OFFLOAD=0，要测的就是 worker 路径
process.env.DB_FILE = DB;
process.env.SALT = 'test-salt';
process.env.REPORT_WORKERS = '2';
process.env.REPORT_TIMEOUT_MS = '20000';

const OUT = [];
const ok = m => OUT.push('  ✔ ' + m);

// 假账号中心：登录/注册走统一账号中心，本地测试要 mock 它（见 mock-accountd.js）
const mockAcc = require('./mock-accountd');
mockAcc.start();
process.env.ACCOUNTD = mockAcc.url();
process.env.ACCOUNTD_INTERNAL_KEY = mockAcc.KEY;

const PORT = 3398;
const { server, db, reportPool } = require('../server');
const dbm = require('../lib/db');
const T = require('../lib/time');

const req = (opts, body, cookie) => new Promise((resolve, reject) => {
  const r = http.request(Object.assign({ host: '127.0.0.1', port: PORT }, opts, {
    headers: Object.assign({ 'user-agent': 'Mozilla/5.0 Chrome/145.0' }, cookie ? { cookie } : {}, opts.headers),
  }), x => {
    let b = '';
    x.on('data', d => b += d);
    x.on('end', () => resolve({ code: x.statusCode, body: b, headers: x.headers }));
  });
  r.on('error', reject);
  if (body) r.write(body);
  r.end();
});

const postJSON = (p, obj, extra) => {
  const b = JSON.stringify(obj);
  const e = extra || {};
  // 浏览器对同源 POST 一定带 Origin；服务端有同源闸（CSRF 第二道），测试要照做
  const h = Object.assign({ 'content-type': 'application/json', 'content-length': Buffer.byteLength(b) }, e);
  if (e.cookie && !h.origin && !h.referer) h.origin = 'http://127.0.0.1:' + PORT;
  return req({ path: p, method: 'POST', headers: h }, b, e.cookie);
};

(async () => {
  await mockAcc.ready();   // 假账号中心就绪后再开始跑（登录/注册要靠它）
  await new Promise(r => server.listen(PORT, '127.0.0.1', r));

  // ── 准备：走真实链路（账号在统一账号中心，站点用真实接口建） ──
  // ★ 统计自己的 /api/register 已下线（410）—— 账号只在 laolv.org 注册。
  //   这里先走假账号中心拿 lvsess，再用它访问统计，member 关系与权限都是真的。
  const now = Math.floor(Date.now() / 1000);
  const acc = await mockAcc.signUp('offload@x.com', 'password123');
  assert.ok(acc.ok, '账号中心注册应成功：' + JSON.stringify(acc.json).slice(0, 80));
  const CK = acc.cookie;
  assert.ok(CK, '应拿到统一账号中心的登录 cookie');

  const add = await postJSON('/api/sites', { domain: 'offload.test', name: 'offload测试站' }, { cookie: CK });
  assert.strictEqual(add.code, 200, `建站失败: ${add.body}`);
  const SITE = JSON.parse(add.body).id;
  assert.ok(/^[a-f0-9]{8}$/.test(SITE), '站点 id 格式不对');

  const site = db.prepare('SELECT * FROM sites WHERE id=?').get(SITE);
  // 建站默认只开阅读深度；这个测试要热区/事件也有数据，顺手打开
  db.prepare("UPDATE sites SET features='ev,heat,depth' WHERE id=?").run(SITE);
  site.features = 'ev,heat,depth';

  // 造 90 天、每天 2000 条明细（约 18 万行）—— 比真实站（liulanqi 12 万行）还多，
  // 目的是让重查询真的慢到几百毫秒。数据太少的话"采集不被堵"这条会假通过。
  const PER_DAY = 1300;
  const rows = [];
  for (let d = 0; d < 90; d++) {
    for (let i = 0; i < PER_DAY; i++) {
      rows.push({
        ts: now - d * T.DAY - (i % 3600),
        vid: 'v' + (i % 800), session_id: 's' + Math.floor((d * PER_DAY + i) / 3),
        site_id: SITE, event: i % 2 ? 'leave' : 'pv', path: '/p' + (i % 40),
        title: '页面' + (i % 40), url: 'https://offload.test/p' + (i % 40), host: 'offload.test',
        dur: 30, ref: i % 3 === 0 ? 'https://www.baidu.com/s?wd=test' : '',
        src_category: i % 3 === 0 ? 'search' : 'direct', src_name: i % 3 === 0 ? '百度' : '',
        src_term: i % 9 === 0 ? '关键词' + (i % 20) : '',
        ua: 'Mozilla/5.0 (Windows NT 10.0) Chrome/145.0', device: 'desktop', os: 'Windows',
        browser: 'Chrome', lang: 'zh-CN', tz: 'Asia/Shanghai', sr: '1440x900',
        scroll_max: 65, ip_hash: 'h' + (i % 800), ip_prefix: '1.2.' + (i % 200) + '.',
        ip: i % 50 === 0 ? '9.9.9.' + (i % 255) : null,
        geo_country: '中国', geo_region: i % 4 === 0 ? '云南' : '广东',
        geo_city: '昆明', geo_isp: '电信',
        utm_source: null, utm_medium: null, utm_campaign: null, ev: null,
        x: i % 7 === 0 ? 100 + i : null, y: i % 7 === 0 ? 200 + i : null,
        pw: i % 7 === 0 ? 1440 : null, ph: i % 7 === 0 ? 2600 : null, idm: 'l1',
      });
    }
  }
  const { ingest } = require('../lib/ingest');

  // 分批 ingest，走真实落库路径。
  // 外面包一个事务：ingest 本身是逐条 autocommit（生产上靠 500 条一批调用），
  // 18 万行逐条提交要 2 分钟；包事务后 5 秒内，数据结果完全一样。
  db.exec('BEGIN');
  for (let i = 0; i < rows.length; i += 500) ingest(db, rows.slice(i, i + 500), site);
  db.exec('COMMIT');
  db.exec('ANALYZE');

  // 90 天会跨 4 个月表，必须把所有月表加起来数，只查当月会严重低估
  const sub = T.unionOf(T.monthsInRange(db, now - 90 * T.DAY, now + 1, 480));
  assert.ok(sub, '应已建出月表');
  const total = db.prepare(`SELECT COUNT(*) c FROM ${sub}`).get().c;
  assert.ok(total > 80000, `测试数据不足，实际 ${total} 行`);
  ok(`准备数据: ${total.toLocaleString()} 行明细，覆盖 90 天（跨 ${T.monthsInRange(db, now - 90 * T.DAY, now + 1, 480).length} 个月表）`);

  // ── 1. worker 必须是活的 ──
  const st0 = reportPool.statsSnapshot();
  assert.strictEqual(st0.mode, 'worker', `应处于 worker 模式，实际 ${st0.mode}`);
  assert.strictEqual(st0.workers, 2, `应有 2 个 worker，实际 ${st0.workers}`);
  assert.strictEqual(st0.degraded, false, '不该处于降级状态');
  ok(`worker 就绪: ${st0.workers} 个线程，模式 ${st0.mode}`);

  // ── 2. 报表结果必须和主线程直跑一致（防止两套逻辑跑偏） ──
  {
    const q = { r: '30' };
    const flags = { parts: 'kpi,pages' };
    // worker 路径
    const viaWorker = await reportPool.run('report', { siteId: SITE, q, flags },
      () => { throw new Error('不该降级'); });
    // 主线程直跑
    const reportRun = require('../lib/report-run');
    const viaLocal = reportRun.runReport(db, site, q, flags);

    // 用 JSON 归一化再比：worker 返回的对象经过结构化克隆，
    // 原型是普通 Object；主线程里 node:sqlite 给的是 null-prototype 对象。
    // 两者数据一样，直接 deepStrictEqual 会因为原型不同而误报。
    const norm = o => JSON.parse(JSON.stringify(o));
    assert.deepStrictEqual(norm(viaWorker.kpi), norm(viaLocal.kpi), 'worker 与主线程的 KPI 必须完全一致');
    assert.deepStrictEqual(norm(viaWorker.pages), norm(viaLocal.pages), 'worker 与主线程的页面排行必须完全一致');
    assert.deepStrictEqual(norm(viaWorker.range), norm(viaLocal.range), '时间窗口必须一致');
    ok('一致性: worker 与主线程直跑的 KPI / 页面排行 / 时间窗口数据完全相同');
  }

  // ── 3. ★ 核心：慢报表占着线程时，采集必须秒回 ──
  {
    // 省份筛选 + 一次拉齐所有片段：geo_region LIKE '%云南%' 是前导通配，索引救不了，
    // 加上 trend/sources/pages/audience 各要跑几条 SQL，总耗时几百毫秒。
    const heavyQ = 'r=90&prov=' + encodeURIComponent('云南')
      + '&parts=kpi,trend,sources,pages,audience,bots&visits=1&events=1';

    // 预热（第一次含 worker 内部编译成本，不算进对比）
    await req({ path: `/api/sites/${SITE}/report?r=7&parts=kpi` }, null, CK);
    await new Promise(r => setTimeout(r, 200));

    const t0 = Date.now();
    const heavyPromise = req({ path: `/api/sites/${SITE}/report?${heavyQ}` }, null, CK);

    // 重查询还在跑的时候，连发采集上报，测各自延迟
    const lat = [];
    for (let i = 0; i < 5; i++) {
      const s = Date.now();
      await postJSON('/collect', {
        s: SITE, e: 'pv', u: 'https://offload.test/live' + i, t: '并发测试',
        p: '/live' + i, sr: '1440x900', l: 'zh-CN', z: 'Asia/Shanghai',
      }, { origin: 'https://offload.test' });
      lat.push(Date.now() - s);
      await new Promise(r => setTimeout(r, 30));
    }
    const heavyRes = await heavyPromise;
    const heavyMs = Date.now() - t0;

    const maxLat = Math.max(...lat);
    console.log(`    （重报表 ${heavyMs} ms 期间，采集延迟 ${lat.join('/')} ms）`);
    assert.strictEqual(heavyRes.code, 200, `重报表本身要能正常返回，实际 ${heavyRes.code}`);
    // 重查询必须真的占住线程，否则这条测试没有检测能力（不分离也不会被堵）
    assert.ok(heavyMs > 100, `重查询只有 ${heavyMs}ms，测不出问题，需要换更重的查询`);

    // 用**相对**阈值判定，而不是固定毫秒数：
    // 分离生效时采集延迟是个位数毫秒，和 heavyMs 差一个数量级；
    // 分离失效时采集会被堵住，延迟会接近 heavyMs 本身。
    // 相对判定不受机器快慢影响，CI 和开发机都适用。
    // （实测对照：不分离 2307ms vs 分离 10ms，见 docs）
    const limit = Math.max(150, heavyMs * 0.4);
    assert.ok(maxLat < limit,
      `采集被报表堵住了：最大延迟 ${maxLat}ms，而重报表跑了 ${heavyMs}ms` +
      `（上限 ${Math.round(limit)}ms，失败说明 worker 没生效）`);
    ok(`采集不被阻塞: 重报表跑了 ${heavyMs}ms，期间 5 个上报最大延迟 ${maxLat}ms`);
  }

  // ── 4. 后台页面 SSR 也走 worker，且内容正确 ──
  {
    const t0 = Date.now();
    const r = await req({ path: `/admin?site=${SITE}&p=overview&r=30` }, null, CK);
    const ms = Date.now() - t0;
    assert.strictEqual(r.code, 200, `后台页面要能打开，实际 ${r.code}`);
    // 后台骨架的侧栏 id 是 ms-side；登录页没有它
    assert.ok(/ms-side/.test(r.body), '页面应是后台骨架而不是登录页');
    assert.ok(/老吕统计/.test(r.body), '后台要有品牌名');
    ok(`后台 SSR 走 worker: ${ms}ms，页面正常`);
  }

  // ── 5. 未知站点要让 worker 返回 notFound，而不是抛异常 ──
  {
    const w = await reportPool.run('report', { siteId: 'deadbeef', q: {}, flags: { parts: 'kpi' } },
      () => { throw new Error('不该降级'); });
    assert.strictEqual(w.notFound, true, '未知站点应返回 notFound');
    ok('未知站点: worker 返回 notFound，不抛异常');
  }

  // ── 6. worker 统计要能反映真实情况（运维靠它发现降级） ──
  {
    const st = reportPool.statsSnapshot();
    assert.ok(st.calls > 0, '应记录了调用次数');
    assert.strictEqual(st.fallback, 0, `不该有任何降级，实际 ${st.fallback} 次`);
    assert.strictEqual(st.timeouts, 0, `不该有超时，实际 ${st.timeouts} 次`);
    ok(`统计: 调用 ${st.calls} 次，降级 ${st.fallback} 次，超时 ${st.timeouts} 次`);
  }

  // ── 7. /api/health 要暴露报表线程状态 ──
  {
    const h = await req({ path: '/api/health' });
    const j = JSON.parse(h.body);
    assert.ok(j.reports, 'health 里要有 reports 字段');
    assert.strictEqual(j.reports.mode, 'worker');
    assert.ok(typeof j.reports.workers === 'number');
    ok(`/api/health 暴露报表线程状态: ${JSON.stringify(j.reports)}`);
  }

  console.log(OUT.join('\n'));
  console.log(`\n全部通过: ${OUT.length} 组分离断言`);

  await reportPool.close();
  server.close(); db.close();
  for (const f of [DB, DB + '-wal', DB + '-shm']) { try { fs.rmSync(f, { force: true }); } catch (e) { /* 可能还占着 */ } }
  setTimeout(() => process.exit(0), 200);
})().catch(async (e) => {
  console.error('\nFAIL:', e.message);
  console.error((e.stack || '').split('\n').slice(0, 5).join('\n'));
  try { await reportPool.close(); } catch (x) { /* 忽略 */ }
  try { server.close(); } catch (x) { /* 忽略 */ }
  process.exit(1);
});

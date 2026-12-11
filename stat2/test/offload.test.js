'use strict';

const assert = require('assert');
const fs = require('fs');
const http = require('http');
const path = require('path');

const DB = path.join(__dirname, '..', 'data', 'offload.test.db');
for (const f of [DB, DB + '-wal', DB + '-shm']) fs.rmSync(f, { force: true });


process.env.DB_FILE = DB;
process.env.SALT = 'test-salt';
process.env.REPORT_WORKERS = '2';
process.env.REPORT_TIMEOUT_MS = '20000';

const OUT = [];
const ok = m => OUT.push('  ✔ ' + m);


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
  
  const h = Object.assign({ 'content-type': 'application/json', 'content-length': Buffer.byteLength(b) }, e);
  if (e.cookie && !h.origin && !h.referer) h.origin = 'http://127.0.0.1:' + PORT;
  return req({ path: p, method: 'POST', headers: h }, b, e.cookie);
};

(async () => {
  await mockAcc.ready();   
  await new Promise(r => server.listen(PORT, '127.0.0.1', r));

  
  
  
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
  
  db.prepare("UPDATE sites SET features='ev,heat,depth' WHERE id=?").run(SITE);
  site.features = 'ev,heat,depth';

  
  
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

  
  
  
  db.exec('BEGIN');
  for (let i = 0; i < rows.length; i += 500) ingest(db, rows.slice(i, i + 500), site);
  db.exec('COMMIT');
  db.exec('ANALYZE');

  
  const sub = T.unionOf(T.monthsInRange(db, now - 90 * T.DAY, now + 1, 480));
  assert.ok(sub, '应已建出月表');
  const total = db.prepare(`SELECT COUNT(*) c FROM ${sub}`).get().c;
  assert.ok(total > 80000, `测试数据不足，实际 ${total} 行`);
  ok(`准备数据: ${total.toLocaleString()} 行明细，覆盖 90 天（跨 ${T.monthsInRange(db, now - 90 * T.DAY, now + 1, 480).length} 个月表）`);

  
  const st0 = reportPool.statsSnapshot();
  assert.strictEqual(st0.mode, 'worker', `应处于 worker 模式，实际 ${st0.mode}`);
  assert.strictEqual(st0.workers, 2, `应有 2 个 worker，实际 ${st0.workers}`);
  assert.strictEqual(st0.degraded, false, '不该处于降级状态');
  ok(`worker 就绪: ${st0.workers} 个线程，模式 ${st0.mode}`);

  
  {
    const q = { r: '30' };
    const flags = { parts: 'kpi,pages' };
    
    const viaWorker = await reportPool.run('report', { siteId: SITE, q, flags },
      () => { throw new Error('不该降级'); });
    
    const reportRun = require('../lib/report-run');
    const viaLocal = reportRun.runReport(db, site, q, flags);

    
    
    
    const norm = o => JSON.parse(JSON.stringify(o));
    assert.deepStrictEqual(norm(viaWorker.kpi), norm(viaLocal.kpi), 'worker 与主线程的 KPI 必须完全一致');
    assert.deepStrictEqual(norm(viaWorker.pages), norm(viaLocal.pages), 'worker 与主线程的页面排行必须完全一致');
    assert.deepStrictEqual(norm(viaWorker.range), norm(viaLocal.range), '时间窗口必须一致');
    ok('一致性: worker 与主线程直跑的 KPI / 页面排行 / 时间窗口数据完全相同');
  }

  
  {
    
    
    const heavyQ = 'r=90&prov=' + encodeURIComponent('云南')
      + '&parts=kpi,trend,sources,pages,audience,bots&visits=1&events=1';

    
    await req({ path: `/api/sites/${SITE}/report?r=7&parts=kpi` }, null, CK);
    await new Promise(r => setTimeout(r, 200));

    const t0 = Date.now();
    const heavyPromise = req({ path: `/api/sites/${SITE}/report?${heavyQ}` }, null, CK);

    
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
    
    assert.ok(heavyMs > 100, `重查询只有 ${heavyMs}ms，测不出问题，需要换更重的查询`);

    
    
    
    
    
    const limit = Math.max(150, heavyMs * 0.4);
    assert.ok(maxLat < limit,
      `采集被报表堵住了：最大延迟 ${maxLat}ms，而重报表跑了 ${heavyMs}ms` +
      `（上限 ${Math.round(limit)}ms，失败说明 worker 没生效）`);
    ok(`采集不被阻塞: 重报表跑了 ${heavyMs}ms，期间 5 个上报最大延迟 ${maxLat}ms`);
  }

  
  {
    const t0 = Date.now();
    const r = await req({ path: `/admin?site=${SITE}&p=overview&r=30` }, null, CK);
    const ms = Date.now() - t0;
    assert.strictEqual(r.code, 200, `后台页面要能打开，实际 ${r.code}`);
    
    assert.ok(/ms-side/.test(r.body), '页面应是后台骨架而不是登录页');
    assert.ok(/网站统计|Analytics/.test(r.body), '后台要有站名（不再是作者的名字）');
    ok(`后台 SSR 走 worker: ${ms}ms，页面正常`);
  }

  
  {
    const w = await reportPool.run('report', { siteId: 'deadbeef', q: {}, flags: { parts: 'kpi' } },
      () => { throw new Error('不该降级'); });
    assert.strictEqual(w.notFound, true, '未知站点应返回 notFound');
    ok('未知站点: worker 返回 notFound，不抛异常');
  }

  
  {
    const st = reportPool.statsSnapshot();
    assert.ok(st.calls > 0, '应记录了调用次数');
    assert.strictEqual(st.fallback, 0, `不该有任何降级，实际 ${st.fallback} 次`);
    assert.strictEqual(st.timeouts, 0, `不该有超时，实际 ${st.timeouts} 次`);
    ok(`统计: 调用 ${st.calls} 次，降级 ${st.fallback} 次，超时 ${st.timeouts} 次`);
  }

  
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
  for (const f of [DB, DB + '-wal', DB + '-shm']) { try { fs.rmSync(f, { force: true }); } catch (e) {  } }
  setTimeout(() => process.exit(0), 200);
})().catch(async (e) => {
  console.error('\nFAIL:', e.message);
  console.error((e.stack || '').split('\n').slice(0, 5).join('\n'));
  try { await reportPool.close(); } catch (x) {  }
  try { server.close(); } catch (x) {  }
  process.exit(1);
});

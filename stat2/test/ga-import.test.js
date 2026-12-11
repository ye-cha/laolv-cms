'use strict';


const assert = require('assert');
const fs = require('fs');
const path = require('path');

const DB = path.join(__dirname, '..', 'data', 'ga-import.test.db');
for (const f of [DB, DB + '-wal', DB + '-shm']) { try { fs.rmSync(f, { force: true }); } catch {} }


const mockAcc = require('./mock-accountd');
mockAcc.start();
process.env.ACCOUNTD = mockAcc.url();
process.env.ACCOUNTD_INTERNAL_KEY = mockAcc.KEY;
process.env.DB_FILE = DB;
process.env.SALT = 'ga-test-salt';
process.env.REPORT_OFFLOAD = '0';
process.env.PUBLIC_ORIGIN = 'http://127.0.0.1:3231';

const T = require('../lib/time');
const dbm = require('../lib/db');
const GA = require('../lib/ga-import');
const db = dbm.openDb(DB);

const lines = [];
let n = 0;
function ok(msg) { n++; lines.push(`  ✓ ${msg}`); }

const TZ = 480;
const SITE = { id: 'gatest', name: 'GA 导入测试站', domain: 'ga.test', tz_offset: TZ };
db.prepare('INSERT INTO users (id,email,pw_hash,created_at) VALUES (1,?,?,?)').run('g@t.com', 'x', 1);
db.prepare('INSERT INTO sites (id,name,domain,tz_offset,created_at) VALUES (?,?,?,?,?)')
  .run(SITE.id, SITE.name, SITE.domain, TZ, 1);
GA.ensureTable(db);

const rowsOf = (d1, d2) => db.prepare('SELECT * FROM ga_day WHERE site_id=? AND day>=? AND day<=? ORDER BY day')
  .all(SITE.id, d1, d2);


{
  const csv = [
    '"报告名称","流量获取概览"',
    '"日期范围","20240101-20240331"',
    '',
    '"日期","活跃用户","浏览次数","会话数"',
    '"2024-01-01","1,204","3,456","1,500"',
    '"2024-01-02","980","2,100","1,100"',
    '"总计","2,184","5,556","2,600"',
  ].join('\n');
  const r = GA.importCsv(db, { siteId: SITE.id, text: csv, fileName: 'ga4-zh.csv' });
  assert.ok(r.ok, 'GA4 中文导出应该能导进来：' + r.err);
  assert.strictEqual(r.days, 2, '两天有效数据');
  const rows = rowsOf('2024-01-01', '2024-01-02');
  assert.strictEqual(rows.length, 2);
  assert.deepStrictEqual(
    { pv: rows[0].pv, uv: rows[0].uv, s: rows[0].sessions },
    { pv: 3456, uv: 1204, s: 1500 },
    '千分位要解析成整数');
  assert.strictEqual(r.skipped.length, 1, '「总计」行不是某一天，必须跳过而不是当成日期');
  ok('GA4 中文导出：报告头跳过、千分位 3,456 → 3456、总计行不当数据');
}


{
  const csv = '\uFEFFDate\tUsers\tPageviews\tSessions\tNew Users\n'
    + '20240110\t100\t300\t120\t40\n'
    + '20240111\t90\t280\t110\t30\n';
  const r = GA.importCsv(db, { siteId: SITE.id, text: csv, fileName: 'ua.tsv' });
  assert.ok(r.ok, 'UA 导出应该能导进来：' + r.err);
  assert.strictEqual(r.delim, '\t', '要认出 tab 分隔');
  const rows = rowsOf('2024-01-10', '2024-01-11');
  assert.strictEqual(rows.length, 2, 'BOM 后面的日期也要认出来');
  assert.strictEqual(rows[0].day, '2024-01-10');
  assert.strictEqual(rows[0].new_sessions, 40);
  ok('UA 导出：tab 分隔 + BOM 削掉 + 20240110 → 2024-01-10');
}


{
  const csv = 'Date,Users,Pageviews\n'
    + '01/02/2024,50,150\n'      
    + '25/01/2024,60,180\n';     
  const r = GA.importCsv(db, { siteId: SITE.id, text: csv });
  assert.ok(r.ok, '斜杠日期应该能导进来：' + r.err);
  const rows = rowsOf('2024-01-01', '2024-01-31');
  const days = rows.map(x => x.day);
  assert.ok(days.includes('2024-01-02'), '01/02/2024 应解析为 1 月 2 日');
  assert.ok(days.includes('2024-01-25'), '25/01/2024 应解析为 1 月 25 日');

  
  const bad = GA.parse('Date,Users\n2024-02-30,10\n2024-02-29,20\n');
  assert.ok(bad.ok, '文件本身可解析');
  assert.strictEqual(bad.rows.length, 1, '2024-02-30 必须被丢掉');
  assert.strictEqual(bad.rows[0].day, '2024-02-29');
  assert.strictEqual(bad.skipped[0].reason, '日期认不出来');
  ok('日期：M/D/Y 与 D/M/Y 按"有没有大于 12"消歧；2024-02-30 这种不存在的日期被丢并说明原因');
}


{
  const csv = '"日期","网页","浏览次数","活跃用户"\n'
    + '2024-03-01,"/a",10,3\n'
    + '2024-03-01,"/b",20,5\n';
  const r = GA.importCsv(db, { siteId: SITE.id, text: csv });
  assert.strictEqual(r.ok, false, '带页面维度必须拒收');
  assert.ok(/额外维度|页面/.test(r.err), '要说清为什么拒：' + r.err);
  assert.strictEqual(rowsOf('2024-03-01', '2024-03-31').length, 0, '拒收就一行都不许落库');
  ok('带「网页」维度 → 整份拒收，并告诉他"只选日期一个维度再导出"（没有落库）');
}


{
  const csv = 'Date,Whatever Label,Views\n2024-04-01,"/a",10\n2024-04-01,"/b",20\n';
  const r = GA.importCsv(db, { siteId: SITE.id, text: csv });
  assert.strictEqual(r.ok, false, '同一天多行必须拒收');
  assert.ok(/同一天出现多行/.test(r.err), '要说清是同一天多行：' + r.err);
  assert.strictEqual(rowsOf('2024-04-01', '2024-04-30').length, 0);
  ok('同一天出现两行（列名认不出来也算）→ 拒收，而不是把明细加起来当汇总');
}


{
  const csv = 'Date,Users,Pageviews\n2024-05-01,100,400\n2024-05-02,200,800\n';
  const a = GA.importCsv(db, { siteId: SITE.id, text: csv, fileName: 'twice.csv' });
  const before = rowsOf('2024-05-01', '2024-05-02');
  const b = GA.importCsv(db, { siteId: SITE.id, text: csv, fileName: 'twice.csv' });
  const after = rowsOf('2024-05-01', '2024-05-02');
  assert.ok(a.ok && b.ok);
  assert.strictEqual(before.length, after.length, '导第二次不该多出行');
  assert.deepStrictEqual(
    after.map(x => [x.day, x.pv, x.uv]),
    before.map(x => [x.day, x.pv, x.uv]),
    '数字必须一模一样 —— 覆盖语义，不是累加');
  assert.strictEqual(after[0].pv, 400);
  assert.strictEqual(b.duplicate, true, '第二次要认出来"这文件导过"');
  const runs = db.prepare('SELECT COUNT(*) c FROM ga_imports WHERE site_id=?').get(SITE.id).c;
  
  assert.strictEqual(runs, 5, '成功导入 5 次就记 5 条；被拒收的不进台账');
  ok(`同一份文件导两次：行数与数字都不变（PV 仍是 400），仍认得出是同一份文件；台账 ${runs} 条如实记账`);
}


{
  
  const day = '2024-06-10';
  const ts = T.dayStartUtc(day, TZ) + 3600;
  const U = 'u' + Date.now();
  db.prepare(`INSERT INTO sessions (id, site_id, vid, start_ts, end_ts, pv, dur, entry_path, is_new, bounce, device)
    VALUES (?,?,?,?,?,?,?,?,?,?,?)`)
    .run('ses' + Date.now(), SITE.id, U, ts, ts + 60, 3, 60, '/x', 1, 0, 'desktop');

  const csv = 'Date,Users,Pageviews\n2024-06-10,5000,99999\n2024-06-11,700,2100\n';
  const r = GA.importCsv(db, { siteId: SITE.id, text: csv });
  assert.ok(r.ok, '有实测那天被跳过，其余照导：' + r.err);
  assert.strictEqual(r.days, 1, '只导了 06-11 一天');
  assert.strictEqual(r.skipped.length, 1);
  assert.ok(/实测/.test(r.skipped[0].reason), '要说明为什么跳过：' + r.skipped[0].reason);
  assert.strictEqual(rowsOf('2024-06-10', '2024-06-10').length, 0, '那天不许有 GA 数据');
  assert.strictEqual(db.prepare('SELECT COUNT(*) c FROM sessions WHERE site_id=?').get(SITE.id).c, 1,
    '我们自己的会话一条都不能动');

  
  const r2 = GA.importCsv(db, { siteId: SITE.id, text: csv, force: true });
  const forced = rowsOf('2024-06-10', '2024-06-10');
  assert.ok(r2.ok && r2.days === 2, '--force 时两天都导');
  assert.strictEqual(forced[0].pv, 99999, 'force 才允许覆盖');
  ok('实测优先：已有真实会话的日期默认跳过（写明原因），--force 才覆盖；我们的 sessions 一条未动');
}


{
  const R = require('../lib/report');
  const panels = require('../views/panels');
  const from = T.dayStartUtc('2024-05-01', TZ);
  const to = T.dayStartUtc('2024-05-03', TZ);
  const w = R.makeWindow(db, SITE, { from: String(from), to: String(to) }, Math.floor(Date.now() / 1000));

  const tr = R.trend(db, SITE, w);
  const d1 = tr.series.find(x => x.k === '2024-05-01');
  assert.ok(d1, '05-01 这一天要在序列里');
  assert.strictEqual(d1.gaPv, 400, 'GA 的 400 走 gaPv');
  assert.strictEqual(d1.pv, 0, '★ 实测 pv 仍是 0 —— GA 的数不许并进来');
  assert.strictEqual(d1.sessions, 0, '实测会话仍是 0');
  assert.strictEqual(tr.gaDays, 2, '这段区间有 2 天是导入的');

  
  const k = R.kpi(db, SITE, w);
  assert.strictEqual(k.pv, 0, '区间 KPI 的 PV 必须不含 GA 导入（两套口径不能相加）');

  
  const html = panels.render('ga-import', db, SITE, w, { site: SITE.id }, { role: 'owner' });
  assert.ok(/GA/.test(html) && /form/.test(html), '导入页要有表单');
  assert.ok(/没有页面|只有每日/.test(html), '必须明说只有汇总、没有明细');
  assert.ok(/不能相加|不含/.test(html), '必须明说不能和实测相加');
  assert.ok(html.indexOf('undefined') < 0, '页面里不许出现 undefined');
  assert.ok(html.indexOf('[object') < 0, '页面里不许出现 [object Object]');

  
  const th = panels.render('trend', db, SITE, w, {}, { role: 'owner' });
  assert.ok(/GA 导入/.test(th), '趋势面板要出现「GA 导入」这条线/说明');
  assert.ok(/没有页面、来源、地域、会话明细/.test(th), '趋势面板要写明缺哪些明细');
  ok('趋势/面板：GA 走独立的 gaPv（实测 pv 仍 0、KPI 仍 0），页面明写"只有汇总、没有明细、不能相加"');
}


(async () => {
  await mockAcc.ready();
  const { server, db: sdb } = require('../server');
  const https = require('http');
  const PORT = 3231;

  const req = (method, p, body, headers = {}) => new Promise((resolve, reject) => {
    const h = { ...headers };
    let data = null;
    if (body !== undefined && body !== null) {
      data = typeof body === 'string' ? body : JSON.stringify(body);
      h['content-type'] = h['content-type'] || 'application/json';
      h['content-length'] = Buffer.byteLength(data);
    }
    const r = https.request({ host: '127.0.0.1', port: PORT, path: p, method, headers: h }, res => {
      const cs = [];
      res.on('data', c => cs.push(c));
      res.on('end', () => resolve({ code: res.statusCode, raw: Buffer.concat(cs).toString('utf8'), headers: res.headers }));
    });
    r.on('error', reject);
    r.end(data);
  });

  await new Promise(r => server.listen(PORT, r));
  try {
    
    const acc = await mockAcc.signUp('ga-owner@x.com', 'password123');
    assert.ok(acc.ok, '假账号中心注册应成功');
    const ck = acc.cookie;
    const uid = acc.json && acc.json.user ? acc.json.user.id : 0;
    assert.ok(uid, '要拿到账号 id');
    sdb.prepare('INSERT INTO members (site_id,user_id,role,created_at) VALUES (?,?,?,?)')
      .run(SITE.id, uid, 'owner', 1);

    const csv = 'Date,Users,Pageviews\n2024-07-01,300,900\n2024-07-02,310,930\n';

    
    const form = await req('POST', '/api/ga/import',
      'site=' + SITE.id + '&text=' + encodeURIComponent(csv),
      { cookie: ck, origin: 'http://127.0.0.1:' + PORT, 'content-type': 'application/x-www-form-urlencoded' });
    assert.strictEqual(form.code, 303, '表单提交应 303：' + form.raw.slice(0, 120));
    const loc = String(form.headers.location || '');
    assert.ok(/^\/panel\?p=ga-import&site=/.test(loc), '应跳回导入页：' + loc);
    assert.ok(/m=/.test(loc), '结果要带回页面显示（不是丢在 JSON 里）');

    
    const page = await req('GET', loc, null, { cookie: ck });
    assert.strictEqual(page.code, 200, '跳回的页面应 200');
    
    assert.ok(/导入成功/.test(page.raw), '页面要显示导入成功');
    assert.ok(/2024-07-01/.test(page.raw), '页面要显示导入的区间');
    assert.strictEqual(rowsOf('2024-07-01', '2024-07-02').length, 2, '数据要真的进库');

    
    const csrf = await req('POST', '/api/ga/import',
      'site=' + SITE.id + '&text=' + encodeURIComponent('Date,Users\n2024-08-01,1\n'),
      { cookie: ck, origin: 'https://evil.example', 'content-type': 'application/x-www-form-urlencoded' });
    assert.strictEqual(csrf.code, 403, '外站 Origin 的表单提交必须 403');
    assert.strictEqual(rowsOf('2024-08-01', '2024-08-01').length, 0, '被拒的请求一条都不许落库');

    
    const anon = await req('POST', '/api/ga/import', { site: SITE.id, text: csv });
    assert.strictEqual(anon.code, 401, '未登录必须 401');

    
    const noSite = await req('POST', '/api/ga/import', { site: 'nope0000', text: csv },
      { cookie: ck, origin: 'http://127.0.0.1:' + PORT });
    assert.strictEqual(noSite.code, 404, '站点不存在应 404：' + noSite.raw.slice(0, 120));

    ok('真 HTTP：表单提交 303 跳回并在页面上说结果（数据真进库）；外站 Origin 403 不落库；未登录 401；站点不存在 404');
  } finally {
    await new Promise(r => server.close(r));
    db.close();
    await mockAcc.stop();
    for (const f of [DB, DB + '-wal', DB + '-shm']) { try { fs.rmSync(f, { force: true }); } catch {} }
  }

  console.log(lines.join('\n'));
  console.log(`\n全部通过: ${n} 组 GA 导入断言`);
})().catch((e) => {
  console.error(e && e.stack || e);
  process.exit(1);
});

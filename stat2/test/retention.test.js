'use strict';
// 数据保留回归：只进不出是定时炸弹，这里锁死"该删的必须删、不该删的一个不动"
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');

const dbm = require('../lib/db');
const T = require('../lib/time');
const R = require('../lib/retention');

const OUT = [];
const ok = m => OUT.push('  ✔ ' + m);

const DB = path.join(os.tmpdir(), 'mini-stats-retention-' + process.pid + '.db');
for (const f of [DB, DB + '-wal', DB + '-shm']) fs.rmSync(f, { force: true });

const db = dbm.openDb(DB);
const nowSec = Math.floor(Date.now() / 1000);
const DAY = 86400;

// 站点
db.prepare(`INSERT INTO sites (id,name,domain,tz_offset,retention_days,store_ip,features,record_rate,enabled,created_at)
  VALUES ('aaaaaaa1','保留测试','a.example.com',480,90,0,'depth',0,1,?)`).run(nowSec);
db.prepare(`INSERT INTO sites (id,name,domain,tz_offset,retention_days,store_ip,features,record_rate,enabled,created_at)
  VALUES ('aaaaaaa2','短保留站','b.example.com',480,7,0,'depth',0,1,?)`).run(nowSec);

// ── 1. 录屏：按天数清理 ──
function addRec(site, ts, kb) {
  // 必须用**不可压缩**的随机内容：用 'x'.repeat() 造的数据 gzip 后只剩几十字节，
  // 「按大小兜底」那条根本触发不了，测试会假通过。
  const pad = require('crypto').randomBytes(Math.max(1, Math.round(kb * 1024 * 0.75))).toString('base64');
  const ev = [{ type: 4, data: { href: 'https://x', width: 1440, height: 900 }, timestamp: ts * 1000 },
    { type: 2, timestamp: ts * 1000 + 1, data: { node: { type: 0, childNodes: [] } } }];
  ev.push({ type: 3, data: { source: 2, type: 2, pad }, timestamp: ts * 1000 + 2 });
  db.prepare('INSERT INTO recordings (site_id,session_id,ts,path,ua,data) VALUES (?,?,?,?,?,?)')
    .run(site, 's', ts, '/p', 'UA', zlib.gzipSync(Buffer.from(JSON.stringify(ev))));
}
addRec('aaaaaaa1', nowSec - 100 * DAY, 2);   // 太老，该删
addRec('aaaaaaa1', nowSec - 40 * DAY, 2);    // 也超过默认 30 天，该删
addRec('aaaaaaa1', nowSec - 5 * DAY, 2);     // 保留
addRec('aaaaaaa1', nowSec - 1 * DAY, 2);     // 保留

const before = db.prepare('SELECT COUNT(*) c FROM recordings').get().c;
assert.strictEqual(before, 4, '准备 4 段录屏');

// dry-run 必须先什么都不动
const dry = R.runRetention(db, nowSec, { dryRun: true });
assert.strictEqual(db.prepare('SELECT COUNT(*) c FROM recordings').get().c, 4, 'dry-run 不许删数据');
assert.strictEqual(dry.recordings, 2, `dry-run 应报告 2 段待删，实际 ${dry.recordings}`);
ok(`dry-run 只统计不动手（报告 ${dry.recordings} 段待清）`);

const r1 = R.runRetention(db, nowSec);
const after = db.prepare('SELECT COUNT(*) c FROM recordings').get().c;
assert.strictEqual(after, 2, `按 30 天清理后应剩 2 段，实际 ${after}`);
const left = db.prepare('SELECT ts FROM recordings ORDER BY ts').all();
assert.ok(left.every(x => x.ts > nowSec - 30 * DAY), '留下的必须都在保留期内');
ok('录屏按天数清理：100 天前 / 40 天前的被清掉，5 天前 / 1 天前的保留');

// ── 2. 录屏：总大小兜底（即使天数没到也要限制） ──
for (let i = 0; i < 6; i++) addRec('aaaaaaa1', nowSec - (i + 1) * 3600, 300);  // 6 段 × 约 300KB
const totalBefore = db.prepare('SELECT SUM(LENGTH(data)) b FROM recordings').get().b;
process.env.REC_MAX_MB = '1';     // 上限压到 1 MB，逼它按大小删
const r2 = R.runRetention(db, nowSec);
const totalAfter = db.prepare('SELECT SUM(LENGTH(data)) b FROM recordings').get().b;
assert.ok(r2.recordings > 0, '超上限时必须删掉最旧的');
assert.ok(totalAfter <= 1.2 * 1024 * 1024, `清理后应接近 1MB 上限，实际 ${(totalAfter / 1024 / 1024).toFixed(2)} MB`);
// 留的必须是最新的那几段
const newest = db.prepare('SELECT MAX(ts) t FROM recordings').get().t;
assert.strictEqual(newest, nowSec - 3600, '最新那段不能被删（必须从最旧的删起）');
ok(`录屏按总大小兜底: ${(totalBefore / 1024 / 1024).toFixed(1)} MB → ${(totalAfter / 1024 / 1024).toFixed(2)} MB，从最旧的删`);
delete process.env.REC_MAX_MB;

// ── 3. 会话表按 end_ts 清理 ──
const insSess = db.prepare(`INSERT INTO sessions (id,site_id,vid,start_ts,end_ts,pv,dur,is_new,bounce)
  VALUES (?,?,?,?,?,?,?,?,?)`);
insSess.run('old-1', 'aaaaaaa1', 'v1', nowSec - 400 * DAY, nowSec - 400 * DAY, 1, 10, 1, 0);
insSess.run('new-1', 'aaaaaaa1', 'v2', nowSec - 10 * DAY, nowSec - 10 * DAY, 1, 10, 1, 0);
process.env.SESS_KEEP_DAYS = '365';
const r3 = R.runRetention(db, nowSec);
assert.strictEqual(r3.sessions, 1, `应清掉 1 条 400 天前的会话，实际 ${r3.sessions}`);
assert.strictEqual(db.prepare("SELECT COUNT(*) c FROM sessions WHERE id='new-1'").get().c, 1, '10 天前的会话要留');
delete process.env.SESS_KEEP_DAYS;
ok('会话表按 end_ts 清理：400 天前删、10 天前留');

// ── 4. 访问明细：整月表过期要 DROP，边界月按站点 retention_days 删行 ──
// 造一个 200 天前的月表（必然整月过期）
const oldYm = T.localYm(nowSec - 200 * DAY, 480);
const oldTable = T.tableName(oldYm);
dbm.ensureMonth(db, oldYm);
db.prepare(`INSERT INTO ${oldTable} (ts,vid,site_id,event,path) VALUES (?,?,?,?,?)`)
  .run(nowSec - 200 * DAY, 'v', 'aaaaaaa1', 'pv', '/');
assert.ok(T.existingTables(db).includes(oldTable), '月表应已建好');

// 边界月：短保留站 aaaaaaa2 是 7 天，把本月的旧数据造出来
const curYm = T.localYm(nowSec, 480);
const curTable = T.tableName(curYm);
dbm.ensureMonth(db, curYm);
db.prepare(`INSERT INTO ${curTable} (ts,vid,site_id,event,path) VALUES (?,?,?,?,?)`)
  .run(nowSec - 20 * DAY, 'v', 'aaaaaaa2', 'pv', '/old');
db.prepare(`INSERT INTO ${curTable} (ts,vid,site_id,event,path) VALUES (?,?,?,?,?)`)
  .run(nowSec - 1000, 'v', 'aaaaaaa2', 'pv', '/new');

const r4 = R.runRetention(db, nowSec);
assert.ok(!T.existingTables(db).includes(oldTable), `整月过期的 ${oldTable} 必须 DROP`);
const kept = db.prepare(`SELECT path FROM ${curTable} WHERE site_id='aaaaaaa2'`).all().map(r => r.path);
assert.deepStrictEqual(kept, ['/new'], `保留 7 天的站应只剩 /new，实际 ${JSON.stringify(kept)}`);
ok(`访问明细: 整月过期的 ${oldTable} 被 DROP，短保留站的旧行按 retention_days 删掉`);

// ── 5. RETENTION_OFF=1 必须整体不动手 ──
addRec('aaaaaaa1', nowSec - 100 * DAY, 1);
const c5 = db.prepare('SELECT COUNT(*) c FROM recordings').get().c;
process.env.RETENTION_OFF = '1';
const r5 = R.runRetention(db, nowSec);
assert.strictEqual(db.prepare('SELECT COUNT(*) c FROM recordings').get().c, c5, 'RETENTION_OFF=1 时不许删任何东西');
assert.strictEqual(r5.dryRun, true, 'RETENTION_OFF=1 应标记为 dryRun');
delete process.env.RETENTION_OFF;
ok('RETENTION_OFF=1 全局开关有效（只盘点不删除）');

// ── 6. 存储概况要能算出现状 ──
const st = R.storageStats(db);
assert.ok(st.recordings.count > 0, '应能统计录屏段数');
assert.ok(st.dbBytes > 0, '应能算出库大小');
// 录屏默认保留一个月（30 天），这是产品口径，不能被悄悄改
assert.strictEqual(st.keep.recDays, 30, `录屏默认保留期必须是 30 天，实际 ${st.keep.recDays}`);
assert.ok(st.keep.recMaxMb > 0, '应有录屏总大小上限兜底');
ok(`存储概况: 库 ${(st.dbBytes / 1024 / 1024).toFixed(1)} MB, 录屏 ${st.recordings.count} 段, 默认保留 ${st.keep.recDays} 天`);

console.log(OUT.join('\n'));
console.log(`\n全部通过: ${OUT.length} 组保留策略断言`);

db.close();
for (const f of [DB, DB + '-wal', DB + '-shm']) { try { fs.rmSync(f, { force: true }); } catch {} }

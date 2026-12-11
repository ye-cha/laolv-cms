'use strict';
/* 会话入口域名一次性回填（2026-12-10）

背景：老吕要「统计里分 www 和不带 www，要区分开」。
「访问明细」查的是 sessions（会话一条一行），而 sessions 表原来**没有 host 列**，
所以 www.houyue.com 与 houyue.com 的访问只能混在同一张表里，页面上分不出来。
（「受访域名」页查的是明细表 visits_*，那里本来就有 host，所以那边一直是分开的。）

本脚本把历史会话的入口域名从明细表补回来。

★ 为什么不在 lib/db.js 的启动流程里做：
  实测一次性回填要 7.6 秒（window function 按会话分区排序，76 万行明细），
  而这里是同步 sqlite —— 启动卡住的那 7.6 秒里采集全部失败。
  本脚本按 (site_id, session_id, ts) 复合索引分批查，39k 会话只要一两秒，
  而且是独立进程，跑的时候服务照常工作。

★ 可以反复跑：只补 host='' 的会话，已回填过的不会重算。

用法：
  node tools/backfill-session-host.js
  DB_FILE=/path/to/stats.db node tools/backfill-session-host.js
*/

const path = require('path');
const dbm = require('../lib/db');
const T = require('../lib/time');

const DB_FILE = process.env.DB_FILE || path.join(__dirname, '..', 'data', 'stats.db');
const BATCH = 300;

const db = dbm.openDb(DB_FILE);   // openDb 里会顺手把 host 列补上
try { db.exec('PRAGMA busy_timeout = 10000'); } catch (e) { /* 老版本可忽略 */ }

/* 新的表先查，命中了就不必再翻旧的（跨月会话通常入口在上个月） */
const tables = T.existingTables(db).slice().reverse();
console.log('数据库:', DB_FILE);
console.log('明细表（新→旧）:', tables.join(', ') || '(无)');

if (!tables.length) {
  console.log('没有任何明细表 —— 无从回填，退出。');
  process.exit(0);
}

const todo = db.prepare("SELECT id, site_id FROM sessions WHERE host='' ORDER BY start_ts DESC").all();
console.log('待回填会话:', todo.length, '条');
if (!todo.length) {
  console.log('没有需要回填的会话，退出。');
  process.exit(0);
}

/* ★ 必须按 site_id 分桶再 IN：明细表的复合索引是 (site_id, session_id, ts)，
   只用 session_id 做 IN 会退化成全表扫描（76 万行 × 每批一次）。 */
const bySite = new Map();
for (const r of todo) {
  if (!bySite.has(r.site_id)) bySite.set(r.site_id, []);
  bySite.get(r.site_id).push(r.id);
}

const up = db.prepare('UPDATE sessions SET host=? WHERE id=?');
let filled = 0, seen = 0;
const t0 = Date.now();

for (const [siteId, ids] of bySite) {
  for (let k = 0; k < ids.length; k += BATCH) {
    const chunk = ids.slice(k, k + BATCH);
    const ph = chunk.map(() => '?').join(',');
    /* 每个会话取「最早一条带 host 的明细」= 这个访客是从哪个域名进来的 */
    const got = new Map();
    for (const t of tables) {
      if (got.size >= chunk.length) break;
      const rows = db.prepare(`SELECT session_id, host, ts FROM ${t}
          WHERE site_id=? AND session_id IN (${ph}) AND host<>''
          ORDER BY ts`).all(siteId, ...chunk);
      for (const r of rows) {
        const cur = got.get(r.session_id);
        if (!cur || r.ts < cur.ts) got.set(r.session_id, r);
      }
    }
    if (got.size) {
      db.exec('BEGIN');
      try {
        for (const [sid, r] of got) { up.run(r.host, sid); filled++; }
        db.exec('COMMIT');
      } catch (e) {
        try { db.exec('ROLLBACK'); } catch (e2) { /* 忽略 */ }
        throw e;
      }
    }
    seen += chunk.length;
    if (seen % 3000 < BATCH) console.log(`  ${seen}/${todo.length} ...`);
  }
}

console.log(`\n回填完成：${filled} 条会话拿到入口域名，耗时 ${Date.now() - t0}ms`);

const dist = db.prepare(`SELECT host, COUNT(*) c FROM sessions
    WHERE host<>'' GROUP BY 1 ORDER BY c DESC LIMIT 30`).all();
console.log('回填后全库域名分布：');
for (const r of dist) console.log('  ' + r.host + '  ' + r.c);
const left = db.prepare("SELECT COUNT(*) c FROM sessions WHERE host=''").get().c;
console.log('仍为空（明细已过期 / 上报时没带页面地址）:', left, '条');

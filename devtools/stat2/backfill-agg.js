'use strict';



const dbm = require('../../stat2/lib/db');
const agg = require('../../stat2/lib/agg');
const T = require('../../stat2/lib/time');

const args = process.argv.slice(2);
const APPLY = args.includes('--apply');
const daysArg = (args.find(a => a.startsWith('--days=')) || '').split('=')[1];
const MAXDAYS = daysArg ? Math.max(1, parseInt(daysArg, 10) || 0) : 400;

const db = dbm.openDb(process.env.DB_FILE || 'data/stats.db');
const now = Math.floor(Date.now() / 1000);

const sites = db.prepare('SELECT id, name, tz_offset FROM sites').all();
console.log(`站点 ${sites.length} 个 · ${APPLY ? '写入' : '演练'}\n`);


const botAgg = db.prepare(`SELECT day, site_id, SUM(pv_bot) bot FROM agg_day
  WHERE dim='category' GROUP BY day, site_id`).all();
console.log(`待补 pv_bot 的 (日,站) 组合：${botAgg.length}`);

const upBot = db.prepare(`INSERT INTO agg_day (day, site_id, dim, key, pv, pv_bot, uv)
  VALUES (?,?,'all','all',0,?,0)
  ON CONFLICT(day, site_id, dim, key) DO UPDATE SET pv_bot=excluded.pv_bot`);

if (APPLY) {
  db.exec('BEGIN');
  for (const r of botAgg) upBot.run(r.day, r.site_id, r.bot);
  db.exec('COMMIT');
}


let done = 0, changed = 0;
const t0 = Date.now();
const env = db.prepare(`SELECT site_id, MIN(start_ts) mn, MAX(start_ts) mx, COUNT(*) n
  FROM sessions GROUP BY site_id`).all();

for (const e of env) {
  const site = sites.find(s => s.id === e.site_id);
  if (!site) { console.log(`  跳过 ${e.site_id}（sites 表里没有）`); continue; }
  const tz = site.tz_offset | 0;
  const first = T.localDay(e.mn, tz);
  const last = T.localDay(e.mx, tz);
  const all = T.lastDays(MAXDAYS, now, tz);
  const from = all[0] > first ? all[0] : first;

  let d = from;
  while (d <= last) {
    if (APPLY) agg.refreshDayTotal(db, site.id, d, tz, true);
    done++;
    d = T.localDay(T.dayStartUtc(d, tz) + T.DAY + 3600, tz);
  }
  console.log(`  ${site.name || site.id}: ${first} → ${last}，会话 ${e.n}`);
  changed++;
}


const chk = db.prepare(`SELECT
    (SELECT COUNT(*) FROM agg_day WHERE dim='all') allrows,
    (SELECT COUNT(*) FROM sessions) ses,
    (SELECT COALESCE(SUM(sessions),0) FROM agg_day WHERE dim='all') aggSes`).get();

console.log(`\n${APPLY ? '已重算' : '将重算'} ${done} 个 (站,日) · ${changed} 个站 · ${Date.now() - t0} ms`);
console.log(`核对：all 行 ${chk.allrows} · 会话表 ${chk.ses} 行 · 汇总里会话合计 ${chk.aggSes}`);
if (chk.aggSes !== chk.ses) {
  console.log('  ↑ 不一致是正常的：会话表保留 365 天，汇总只覆盖有会话的那些天；');
  console.log('     但如果差得很多，说明有天的会话没被统计进 all 行，要看上面的日期范围。');
}
if (!APPLY) console.log('\n加 --apply 执行');

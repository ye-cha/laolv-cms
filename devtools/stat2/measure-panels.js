'use strict';

const path = require('path');
const ROOT = path.join(__dirname, '..');
process.env.STATS_DB = process.argv[2] || path.join(ROOT, 'data', 'stats.db');
const siteId = process.argv[3] || '1435e740';

const dbm = require(path.join(ROOT, 'lib', 'db'));
const panels = require(path.join(ROOT, 'views', 'panels'));
const report = require(path.join(ROOT, 'lib', 'report'));


const db = dbm.openDb(process.env.STATS_DB, { readOnly: true });


let qCount = 0, qMs = 0;
const realPrepare = db.prepare;
db.prepare = function (sql) {
  qCount++;
  const st = realPrepare.call(db, sql);
  const wrap = (fn) => function (...a) {
    const t0 = process.hrtime.bigint();
    try { return fn.apply(st, a); }
    finally { qMs += Number(process.hrtime.bigint() - t0) / 1e6; }
  };
  for (const m of ['get', 'all', 'run']) if (typeof st[m] === 'function') st[m] = wrap(st[m]);
  return st;
};

const site = db.prepare('SELECT * FROM sites WHERE id=?').get(siteId);
if (!site) { console.error('没有这个站点:', siteId); process.exit(1); }

const PANELS = ['overview', 'realtime', 'visits', 'trend', 'weekmonth',
  'src-overview', 'src-detail', 'src-search', 'src-external', 'src-keywords', 'src-ai',
  'content-pages', 'content-entry', 'content-dir', 'content-hosts',
  'aud-vtype', 'aud-engage', 'aud-sys', 'aud-env', 'aud-geo', 'aud-isp', 'aud-ip',
  'bots', 'events'];




for (const p of PANELS) {
  const win = report.makeWindow(db, site, { r: '30' });
  panels.render(p, db, site, win, { r: '30' }, { role: 'owner', origin: 'http://x' });
}



const rows = [];
for (const p of PANELS) {
  const times = [];
  let size = 0, qLast = 0, qMsLast = 0;
  for (let i = 0; i < 5; i++) {
    const win = report.makeWindow(db, site, { r: '30' });
    qCount = 0; qMs = 0;
    const t0 = process.hrtime.bigint();
    const html = panels.render(p, db, site, win, { r: '30' }, { role: 'owner', origin: 'http://x' });
    times.push(Number(process.hrtime.bigint() - t0) / 1e6);
    size = html ? html.length : 0; qLast = qCount; qMsLast = qMs;
  }
  times.sort((a, b) => a - b);
  rows.push({ p, total: times[2], min: times[0], qCount: qLast, qMs: qMsLast / 5, size });
}

rows.sort((a, b) => b.total - a.total);
console.log(`库 ${process.env.STATS_DB}\n站点 ${site.name} ${siteId}\n`);
console.log('面板'.padEnd(16) + '中位数'.padStart(10) + 'SQL 条数'.padStart(10) + 'SQL 耗时'.padStart(11) + 'HTML'.padStart(9));
for (const r of rows) {
  console.log(r.p.padEnd(16) + (r.total.toFixed(1) + 'ms').padStart(10)
    + String(r.qCount).padStart(10) + (r.qMs.toFixed(1) + 'ms').padStart(11)
    + (Math.round(r.size / 1024) + 'KB').padStart(9));
}
const sum = rows.reduce((a, r) => ({ t: a.t + r.total, q: a.q + r.qCount }), { t: 0, q: 0 });
console.log('\n合计 ' + sum.t.toFixed(1) + 'ms / ' + sum.q + ' 条 SQL / 平均 '
  + (sum.t / rows.length).toFixed(1) + 'ms / ' + (sum.q / rows.length).toFixed(1) + ' 条');

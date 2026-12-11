'use strict';
/**
 * 面板成本剖析：每个面板「几条 SQL / 多少毫秒 / 多少字节」
 *
 * 用法: node tools/measure-panels.js [库路径] [siteId]
 *
 * 为什么要这个脚本：
 *   光看"接口 11ms"不知道该改哪儿 —— 可能是 SQL 慢、可能是 SQL 太多（N+1）、
 *   可能是模板拼了 33KB 字符串。把三项拆开量，才知道该动哪个。
 *   ★ 查询条数是关键：单条 SQL 再快，一个面板跑 30 条也是浪费；
 *     而"每行查一次"（N+1）在小库上看不出来，数据一涨就是灾难。
 */
const path = require('path');
const ROOT = path.join(__dirname, '..');
process.env.STATS_DB = process.argv[2] || path.join(ROOT, 'data', 'stats.db');
const siteId = process.argv[3] || '1435e740';

const dbm = require(path.join(ROOT, 'lib', 'db'));
const panels = require(path.join(ROOT, 'views', 'panels'));
const report = require(path.join(ROOT, 'lib', 'report'));

// 只读连接打开（绝不写线上库）：剖析只看 SELECT
const db = dbm.openDb(process.env.STATS_DB, { readOnly: true });

// 统计 prepare 次数与耗时：包一层，不改业务代码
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

// 先热身跑一遍：第一次调用含模块懒加载、语句缓存建立、图表组件初始化，
// 直接计入会把"启动成本"算成"每次都要付的成本"（第一版 overview 显示 38.8ms，
// 而 SQL 只占 1.5ms —— 那 37ms 全在第一次的初始化上，不是稳态成本）
for (const p of PANELS) {
  const win = report.makeWindow(db, site, { r: '30' });
  panels.render(p, db, site, win, { r: '30' }, { role: 'owner', origin: 'http://x' });
}

// 每个面板跑 5 次取中位数：单次测量在这台机器上抖动可达 ±3ms，
// 拿单次数字做"优化了多少"的结论是不可靠的（踩过）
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

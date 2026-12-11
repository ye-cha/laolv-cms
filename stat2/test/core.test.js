'use strict';
// M1 核心口径验收：跨月 / 时区 / 会话切分 / 新老访客 / 聚合一致性
// 这四条是全系统的地基，这里错了后面全是错的
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const DB = path.join(__dirname, '..', 'data', 'core.test.db');
for (const f of [DB, DB + '-wal', DB + '-shm']) fs.rmSync(f, { force: true });

const T = require('../lib/time');
const dbm = require('../lib/db');
const { ingest } = require('../lib/ingest');
const sess = require('../lib/session');

const db = dbm.openDb(DB);

const TZ = 480; // 东八区
const SITE = { id: 'sitea', tz_offset: TZ, domain: 'example.com' };
db.prepare('INSERT INTO users (id,email,pw_hash,created_at) VALUES (1,?,?,?)').run('t@x.com', 'x', 1);
db.prepare('INSERT INTO sites (id,name,domain,tz_offset,created_at) VALUES (?,?,?,?,?)')
  .run(SITE.id, '测试站', SITE.domain, TZ, 1);

// 造一条 pv 记录
let seq = 0;
function pv(ts, opt = {}) {
  return {
    ts, vid: opt.vid || ('v' + (++seq)), event: 'pv',
    path: opt.path || '/p' + (seq % 5), title: 'T', url: 'https://example.com' + (opt.path || '/'),
    host: 'example.com', dur: null, ref: opt.ref || '',
    src_category: opt.cat || 'direct', src_name: opt.name || 'direct', src_term: opt.term || '',
    ua: opt.ua || 'Mozilla/5.0 Chrome/120', device: opt.device || 'desktop',
    os: 'Windows 10/11', browser: 'Chrome 120', lang: 'zh-CN', tz: 'Asia/Shanghai', sr: '1920x1080',
    scroll_max: null, ip_hash: 'h', ip_prefix: '1.2.3.', ip: '',
    geo_country: '中国', geo_region: '云南', geo_city: '勐海', geo_isp: '电信',
    utm_source: '', utm_medium: '', utm_campaign: '',
    ev: null, x: null, y: null, pw: null, ph: null,
    isBot: opt.isBot || /bot/i.test(opt.ua || ''),
  };
}

// 东八区某时刻 -> UTC 秒
const L = (s) => Date.parse(s + '+08:00') / 1000;

const lines = [];
const ok = (m) => lines.push('  ✔ ' + m);

// ─────────────────────────────────────────────
// 1. 跨月：9/10/11 三个月的表都要被枚举到（旧实现只取首尾）
// ─────────────────────────────────────────────
{
  dbm.clearStmtCache();
  const months = [
    ['2026-09-15 12:00', 100],
    ['2026-10-15 12:00', 100],
    ['2026-11-15 12:00', 100],
  ];
  for (const [d, n] of months) {
    for (let i = 0; i < n; i++) ingest(db, [pv(L(d) + i)], SITE);
  }
  const from = L('2026-08-24 00:00'), to = L('2026-11-21 00:00');
  const tables = T.monthsInRange(db, from, to, TZ);
  assert.deepStrictEqual(tables, ['visits_202609', 'visits_202610', 'visits_202611'],
    '逐月枚举结果不符: ' + JSON.stringify(tables));

  const sub = T.unionOf(tables);
  const got = db.prepare(`SELECT count(*) c FROM ${sub} v WHERE v.event='pv' AND v.site_id=? AND v.ts>=? AND v.ts<?`)
    .get(SITE.id, from, to).c;
  assert.strictEqual(got, 300, `跨 90 天应 300 条, 实际 ${got}`);
  ok(`跨月枚举: ${tables.length} 张表, 90 天共 ${got} 条 (旧实现会漏 202609/202610)`);
}

// ─────────────────────────────────────────────
// 2. 时区：东八区 23:30 与 00:30 必须分属两天（旧实现按 UTC 会算成同一天）
// ─────────────────────────────────────────────
{
  dbm.clearStmtCache();
  db.prepare('DELETE FROM agg_day').run();
  sess.clearSessionCache();
  const a = L('2026-11-20 23:30');
  const b = L('2026-11-21 00:30');
  assert.notStrictEqual(T.localDay(a, TZ), T.localDay(b, TZ), 'localDay 未按站点时区分天');
  assert.strictEqual(T.localDay(a, TZ), '2026-11-20');
  assert.strictEqual(T.localDay(b, TZ), '2026-11-21');
  // 对照组：按 UTC 算是同一天，证明这个测试真能抓出 bug
  assert.strictEqual(new Date(a * 1000).toISOString().slice(0, 10), '2026-11-20');
  assert.strictEqual(new Date(b * 1000).toISOString().slice(0, 10), '2026-11-20', 'UTC 下确实同天');

  ingest(db, [pv(a, { vid: 'tz1' })], SITE);
  ingest(db, [pv(b, { vid: 'tz2' })], SITE);
  const days = db.prepare(`SELECT day, pv FROM agg_day WHERE site_id=? AND dim='category' ORDER BY day`).all(SITE.id);
  assert.deepStrictEqual(days.map(d => d.day), ['2026-11-20', '2026-11-21']);
  assert.deepStrictEqual(days.map(d => d.pv), [1, 1]);
  ok(`时区分桶: 23:30 -> 11-20, 00:30 -> 11-21 (UTC 下同为 11-20，已对照证明)`);
}

// ─────────────────────────────────────────────
// 3. 会话切分：<=30 分钟同会话，>30 分钟新会话
// ─────────────────────────────────────────────
{
  sess.clearSessionCache();
  const t0 = L('2026-11-18 09:00');
  const vid = 'sv1';
  ingest(db, [pv(t0, { vid, path: '/a' })], SITE);
  ingest(db, [pv(t0 + 1799, { vid, path: '/b' })], SITE);          // +29:59 -> 同会话
  ingest(db, [pv(t0 + 3599, { vid, path: '/c' })], SITE);          // 距上一条 1800 -> 同会话（边界）
  ingest(db, [pv(t0 + 5400, { vid, path: '/d' })], SITE);          // 距上一条 1801 -> 新会话
  const rows = db.prepare('SELECT * FROM sessions WHERE site_id=? AND vid=? ORDER BY start_ts').all(SITE.id, vid);
  assert.strictEqual(rows.length, 2, `应 2 个会话, 实际 ${rows.length}`);
  assert.strictEqual(rows[0].pv, 3, `会话1 应 3 页, 实际 ${rows[0].pv}`);
  assert.strictEqual(rows[0].entry_path, '/a');
  assert.strictEqual(rows[0].exit_path, '/c', '出口页应为最后一页');
  assert.strictEqual(rows[0].dur, 3599, `会话1 时长 3599, 实际 ${rows[0].dur}`);
  assert.strictEqual(rows[1].pv, 1);
  assert.strictEqual(rows[1].start_ts, t0 + 5400);
  ok(`会话切分: 1799s/1800s 同会话(3 页/3599s), 1801s 新会话 (边界值精确)`);
}

// ─────────────────────────────────────────────
// 4. 新老访客 + 会话首触归因不被站内跳转覆盖
// ─────────────────────────────────────────────
{
  sess.clearSessionCache();
  const t0 = L('2026-11-17 10:00');
  const vid = 'nv1';
  ingest(db, [pv(t0, { vid, cat: 'ai', name: 'chatgpt' })], SITE);
  ingest(db, [pv(t0 + 60, { vid, cat: 'internal', name: 'internal', path: '/next' })], SITE);
  ingest(db, [pv(t0 + 7200, { vid, cat: 'search', name: 'baidu', term: '统计' })], SITE); // 新会话
  const rows = db.prepare('SELECT * FROM sessions WHERE site_id=? AND vid=? ORDER BY start_ts').all(SITE.id, vid);
  assert.strictEqual(rows.length, 2);
  assert.strictEqual(rows[0].is_new, 1, '首个会话应标新访客');
  assert.strictEqual(rows[0].src_name, 'chatgpt', '首触归因应为 chatgpt');
  assert.strictEqual(rows[0].pv, 2);
  assert.strictEqual(rows[1].is_new, 0, '第二个会话应为老访客');
  assert.strictEqual(rows[1].src_name, 'baidu', '新会话按新来路归因');
  ok('新老访客 + 首触归因: 同会话 2 页仍算 chatgpt，第二条会话标老访客且来路为 baidu');
}

// ─────────────────────────────────────────────
// 5. 聚合与明细必须严格相等；bot 分开计
// ─────────────────────────────────────────────
{
  dbm.clearStmtCache();
  sess.clearSessionCache();
  db.prepare('DELETE FROM agg_day').run();
  db.prepare('DELETE FROM sessions').run();
  const t = L('2026-11-19 12:00');
  // 5 条真人 + 2 条爬虫
  for (let i = 0; i < 5; i++) ingest(db, [pv(t + i, { vid: 'agg' + i })], SITE);
  ingest(db, [pv(t + 10, { vid: 'bot1', ua: 'GPTBot/1.0', cat: 'bot_ai', name: 'GPTBot' })], SITE);
  ingest(db, [pv(t + 11, { vid: 'bot2', ua: 'Googlebot/2.1', cat: 'bot_search', name: 'Googlebot' })], SITE);

  const lo = t - 86400, hi = t + 86400;
  const tables = T.monthsInRange(db, lo, hi, TZ);
  const detail = db.prepare(`SELECT count(*) c FROM ${T.unionOf(tables)} v
    WHERE v.event='pv' AND v.site_id=? AND v.ts>=? AND v.ts<?`).get(SITE.id, lo, hi).c;
  // 聚合/会话是累计表，需按同窗口过滤
  const aggAll = db.prepare(`SELECT COALESCE(sum(pv),0) a, COALESCE(sum(pv_bot),0) b FROM agg_day
    WHERE site_id=? AND dim='category'`).get(SITE.id);
  const sesSum = db.prepare(`SELECT COALESCE(sum(pv),0) s, count(*) n FROM sessions
    WHERE site_id=? AND start_ts>=? AND start_ts<?`).get(SITE.id, lo, hi);
  assert.strictEqual(detail, 7, `明细应 7 条(含 2 爬虫), 实际 ${detail}`);
  assert.strictEqual(aggAll.a, 5, `聚合真人 pv 应 5, 实际 ${aggAll.a}`);
  assert.strictEqual(aggAll.b, 2, `聚合爬虫 pv 应 2, 实际 ${aggAll.b}`);
  assert.strictEqual(sesSum.s, 5, `会话 pv 求和应 5, 实际 ${sesSum.s}`);
  assert.strictEqual(sesSum.n, 5, `会话数应 5 (爬虫不建会话), 实际 ${sesSum.n}`);
  ok(`三方一致: 明细 7(含爬虫) = 聚合 5 真人 + 2 爬虫 = 会话 5 页 / 5 会话`);
}

// ─────────────────────────────────────────────
// 6. 空区间不崩、跨年边界正确
// ─────────────────────────────────────────────
{
  assert.deepStrictEqual(T.monthsInRange(db, 0, 0, TZ), [], '空区间应返回空数组');
  assert.strictEqual(T.unionOf([]), null, '空表列表应返回 null');
  assert.strictEqual(T.nextYm('202612'), '202701', '跨年 +1 月');
  assert.strictEqual(T.prevYm('202601'), '202512', '跨年 -1 月');
  assert.strictEqual(T.localYm(L('2026-12-31 23:30'), TZ), '202612');
  assert.strictEqual(T.localYm(L('2027-01-01 00:30'), TZ), '202701');
  ok('边界: 空区间/空表列表/跨年月份/年末月初分属不同月表');
}

// ─────────────────────────────────────────────
// 7. 时区字段缺失必须报错（不能静默按 UTC 分桶）
//    踩过的坑：调用方传 { tz: 480 } 而 ingest 读 site.tz_offset，
//    undefined | 0 = 0，整库按 UTC 分桶，界面上完全看不出异常。
// ─────────────────────────────────────────────
{
  const before = db.prepare('SELECT COUNT(*) c FROM agg_hour').get().c;
  let threw = null;
  try {
    ingest(db, [pv(L('2026-11-16 10:00'), { vid: 'tzmiss' })], { id: SITE.id, domain: SITE.domain });
  } catch (e) { threw = e; }
  assert.ok(threw, 'tz_offset 缺失时必须抛错，而不是静默按 UTC 算');
  assert.ok(/tz_offset/.test(threw.message), `错误信息应点明 tz_offset, 实际: ${threw.message}`);
  const after = db.prepare('SELECT COUNT(*) c FROM agg_hour').get().c;
  assert.strictEqual(after, before, '抛错时不许写入半条数据');

  // 传错字段名(tz)也不行
  let threw2 = null;
  try {
    ingest(db, [pv(L('2026-11-16 10:00'), { vid: 'tzmiss2' })], { id: SITE.id, domain: SITE.domain, tz: TZ });
  } catch (e) { threw2 = e; }
  assert.ok(threw2, '只传 tz（非 tz_offset）也必须报错，避免静默降级成 UTC');
  ok('时区缺失防护: tz_offset 缺失/写错字段名都立即报错，不静默按 UTC 分桶');
}

console.log(lines.join('\n'));
console.log(`\n全部通过: 7 组核心口径断言`);

// 清理
db.close();
for (const f of [DB, DB + '-wal', DB + '-shm']) { try { fs.rmSync(f, { force: true }); } catch {} }

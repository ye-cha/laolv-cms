#!/usr/bin/env node
/**
 * P0-11 时区迁移：把「北京时间当 UTC 写进来的」历史数据改回真正的 UTC 时刻
 * ===========================================================================
 * 背景（2026-12-11 实测 laolv 生产库，结论和计划文档里写的略有出入，以实测为准）：
 *
 *   · 写入路径**是对的**：`lib/admin-db.js` 的 `now()` =
 *     `new Date().toISOString().replace('T',' ').slice(0,19)` → 存 UTC。
 *   · 显示路径**也是对的**：`lib/time.js` 的 `bj()` = `parseUtc(s) + 8h`；
 *     实测 `/privacy-policy.html`（库里 `2026-09-03 20:17:21`）显示「2026年9月4日」，
 *     正好是 +8 小时跨天 —— 说明展示层真的在加。
 *   · 坏的是**历史数据**：早期从老站导入时，把 Beijing 墙上时间直接当 UTC 存了。
 *
 * 病征长这样（`probe-tz2.js` 实测）：
 *
 *   substr(published_at,12,8) = '09:00:00'  × 196 条，id 278–473，2017-09-12 → 2021-11-23
 *   substr(published_at,12,8) = '01:00:00'  × 136 条，id  21–156，2019-06-25 → 2026-08-24
 *
 * 两批**秒都是 00**，说明是导入脚本塞的占位时刻，不是人手点出来的：
 *   · 09:00:00 那批 = 脚本把「上午 9 点」当 UTC 写 → 按契约应存 01:00:00
 *   · 01:00:00 那批 = 上一批的**正确版本**（09:00 北京 = 01:00 UTC），已经对了，不动
 *
 * ★ 为什么值得改：P0-3 的 `export-all.js` 按「库里是 UTC」算 RFC3339（+08:00）。
 *   库里若不是 UTC，导出的时间就整体偏 8 小时，Hugo 站和原站的时间对不上。
 *   日期层面多数不跨天，所以肉眼看不出来 —— 这正是"静默错"的典型。
 *
 * 跑法：
 *   node tools/migrate-tz.js                    # 只报告（默认，不写库）
 *   node tools/migrate-tz.js --apply            # 真的改
 *   node tools/migrate-tz.js --apply --db /path/to/content.db
 *   node tools/migrate-tz.js --review           # 额外列出"可疑但不自动改"的行
 *
 * ★ 幂等：改完 09:00:00 那批就变成 01:00:00，再跑一遍命中 0 行。
 * ★ 可逆：改动前把原始值写进同目录 `tz-migrate-<时间戳>.csv`，回滚照它 UPDATE 即可。
 * ★ 只动 `contents.published_at` 与配套的 `pub_y` / `pub_m`（归档按年月分组的两个列，
 *   不改就会出现「2021 年 12 月的文章因为 −8h 掉到 11 月」这种归档错位）。
 */
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');

function arg(name, dflt) {
  const i = process.argv.indexOf('--' + name);
  if (i < 0) return dflt;
  const v = process.argv[i + 1];
  return (v && !v.startsWith('--')) ? v : true;
}
const has = (n) => process.argv.includes('--' + n);

const DB = String(arg('db', process.env.CONTENT_DB || path.join(__dirname, '..', 'data', 'content.db')));
const APPLY = !!has('apply');
const REVIEW = !!has('review');

if (!fs.existsSync(DB)) {
  console.error('✗ 找不到库：' + DB);
  process.exit(1);
}

const OFFSET_MS = 8 * 3600 * 1000;

/** 库里存的 'YYYY-MM-DD HH:MM:SS' 按 UTC 解释 → 减 8 小时得到"北京 9 点对应的 UTC" */
function minus8(s) {
  const m = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2}):(\d{2})$/.exec(String(s || '').trim());
  if (!m) return null;
  const ms = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]) - OFFSET_MS;
  return new Date(ms).toISOString().replace('T', ' ').slice(0, 19);
}

const db = new DatabaseSync(DB);
db.exec('PRAGMA busy_timeout = 8000');

console.log('库：' + DB);
console.log('模式：' + (APPLY ? '【APPLY 真的改】' : '【dry-run 只报告】'));

/* ── 一、固定时刻块：09:00:00 是导入占位，按契约应存 01:00:00 ───────────── */
const block = db.prepare(`SELECT id, published_at, title FROM contents
    WHERE published_at IS NOT NULL AND published_at <> ''
      AND substr(published_at, 12, 8) = '09:00:00'
    ORDER BY id`).all() || [];

console.log('\n[块] 09:00:00 共 ' + block.length + ' 行');
if (block.length) {
  console.log('     id 区间 ' + block[0].id + '–' + block[block.length - 1].id
    + '，日期跨度 ' + block[0].published_at.slice(0, 10) + ' → '
    + block[block.length - 1].published_at.slice(0, 10));
}

/* ── 二、不自动改：会跨天的行（UTC 小时 ≥16）─────────────────────────────
   +8 之后日期会变成次日，是唯一"肉眼能看出偏置"的一类。
   它们有两种解释：① 本来就是 UTC（那是对的时间）② 旧种子脚本写的北京墙上时间。
   机器分不清，**绝不自动 UPDATE** —— 只列给人看。
   ★ 阈值是 16 不是 22：16:00 UTC 之后 +8 就跨天了，22 点起才会漏掉 16–21 点这一大片。 */
const suspect = db.prepare(`SELECT id, published_at, title FROM contents
    WHERE published_at IS NOT NULL AND published_at <> ''
      AND substr(published_at, 18, 2) <> '00'          -- 有真实秒数 = 很可能来自 Date
      AND CAST(substr(published_at, 12, 2) AS INTEGER) >= 16   -- +8 后跨天
    ORDER BY published_at`).all() || [];

console.log('\n[需人工看] UTC 16–23 点且秒非零（+8 后跨天）：' + suspect.length + ' 行'
  + '  —— 本来就是 UTC 就对；若是北京墙上时间，前台会显示成次日。不自动改。');
if (REVIEW && suspect.length) {
  for (const r of suspect.slice(0, 40)) {
    console.log('    #' + r.id + '  ' + r.published_at + '  ' + String(r.title || '').slice(0, 24));
  }
  if (suspect.length > 40) console.log('    …… 其余 ' + (suspect.length - 40) + ' 行略');
}

/* ── 三、落盘：先写回滚 CSV，再改 ───────────────────────────────────────── */
if (!APPLY) {
  console.log('\n（dry-run 结束。确认无误后加 --apply）');
  process.exit(0);
}
if (!block.length) {
  console.log('\n没有需要改的行，退出。');
  process.exit(0);
}

const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14);
const rb = path.join(path.dirname(DB), 'tz-migrate-' + stamp + '.csv');
const cell = v => {
  const s = (v === null || v === undefined) ? '' : String(v);
  return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
};
fs.writeFileSync(rb, '\ufeffid,old_published_at,title\r\n'
  + block.map(r => [r.id, r.published_at, r.title].map(cell).join(',')).join('\r\n') + '\r\n', 'utf8');
console.log('\n回滚清单：' + rb + '（' + block.length + ' 行）');

const upd = db.prepare('UPDATE contents SET published_at=?, pub_y=?, pub_m=? WHERE id=? AND published_at=?');
let n = 0, bad = 0;
db.exec('BEGIN');
try {
  for (const r of block) {
    const nu = minus8(r.published_at);
    if (!nu) { bad++; continue; }
    const res = upd.run(nu, Number(nu.slice(0, 4)), Number(nu.slice(5, 7)), r.id, r.published_at);
    n += Number(res.changes || 0);
  }
  db.exec('COMMIT');
} catch (e) {
  db.exec('ROLLBACK');
  console.error('✗ 失败已回滚：' + e.message);
  process.exit(2);
}
console.log('✓ 已改 ' + n + ' 行' + (bad ? '，格式不认跳过 ' + bad + ' 行' : ''));
console.log('  验证：再跑一次不带 --apply，应命中 0 行。');

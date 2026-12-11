#!/usr/bin/env node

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

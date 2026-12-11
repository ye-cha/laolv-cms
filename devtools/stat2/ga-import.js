#!/usr/bin/env node
'use strict';


const fs = require('fs');
const path = require('path');

function arg(name, def) {
  const p = process.argv.find(x => x === '--' + name || x.startsWith('--' + name + '='));
  if (!p) return def;
  const i = p.indexOf('=');
  return i < 0 ? true : p.slice(i + 1);
}

const DBFILE = arg('db', path.join(__dirname, '..', 'data', 'stat.db'));
const want = arg('site', '');
const dry = !!arg('dry', false);
const force = !!arg('force', false);
const clear = !!arg('clear', false);

const file = process.argv.slice(2).find(x => !x.startsWith('--'));
if (!want || (!file && !clear)) {
  console.log('用法：node tools/ga-import.js --site=<站点id或域名> [--db=…] [--force] [--dry] <文件.csv>');
  console.log('     node tools/ga-import.js --site=<站点id或域名> --clear');
  process.exit(2);
}

const dbm = require('../../stat2/lib/db');
const GA = require('../../stat2/lib/ga-import');


const db = dbm.openDb(DBFILE);
GA.ensureTable(db);

const site = db.prepare('SELECT id, name, domain, tz_offset FROM sites WHERE id=? OR domain=?')
  .get(String(want), String(want).replace(/^https?:\/\//, '').replace(/\/+$/, ''));
if (!site) {
  console.error('没有这个站点：' + want + '（可以填站点 id，也可以填域名）');
  process.exit(1);
}

if (clear) {
  const r = GA.clear(db, site.id);
  console.log(`已清空 ${site.name}（${site.domain}）的 GA 导入数据：${r.removed} 天`);
  db.close();
  process.exit(0);
}

if (!fs.existsSync(file)) {
  console.error('文件不存在：' + file);
  process.exit(1);
}
const text = fs.readFileSync(file, 'utf8');

if (dry) {
  const p = GA.parse(text);
  if (!p.ok) {
    console.error('解析失败：' + p.err);
    process.exit(1);
  }
  console.log(`—— 只解析，不入库 ——`);
  console.log(`站点：${site.name}（${site.domain}），时区 ${site.tz_offset} 分`);
  console.log(`分隔符：${p.delim === '\t' ? 'tab' : '逗号'}；日期格式：${p.fmts.join(',')}`);
  console.log(`列映射：${JSON.stringify(p.cols)}`);
  console.log(`有效天数：${p.rows.length}（${p.rows[0].day} ~ ${p.rows[p.rows.length - 1].day}）`);
  console.log(`合计：PV ${p.rows.reduce((a, r) => a + r.pv, 0)}，UV ${p.rows.reduce((a, r) => a + r.uv, 0)}`);
  if (p.skipped.length) console.log(`跳过 ${p.skipped.length} 行：` + JSON.stringify(p.skipped.slice(0, 5)));
  db.close();
  process.exit(0);
}

const r = GA.importCsv(db, { siteId: site.id, text, fileName: path.basename(file), force });
if (!r.ok) {
  console.error('导入失败：' + r.err);
  db.close();
  process.exit(1);
}
console.log(`导入完成：${site.name}（${site.domain}）`);
console.log(`  天数 ${r.days}（${r.from} ~ ${r.to}）  PV ${r.pv}  UV ${r.uv}`);
console.log(`  日期格式 ${r.fmt}；分隔符 ${r.delim === '\t' ? 'tab' : '逗号'}`);
if (r.duplicate) console.log(`  ★ 这份文件之前导过（${
  new Date(r.prevImportedAt * 1000).toISOString().slice(0, 19).replace('T', ' ')}），本次是覆盖，不会翻倍`);
if (r.skipped.length) {
  console.log(`  跳过 ${r.skipped.length} 条：`);
  for (const s of r.skipped.slice(0, 10)) console.log(`    · ${s.day || ('第 ' + s.line + ' 行')} —— ${s.reason}`);
}
db.close();

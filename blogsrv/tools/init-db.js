#!/usr/bin/env node
'use strict';


const fs = require('fs');
const path = require('path');
const { DatabaseSync } = require('node:sqlite');

function arg(n, d) {
  const i = process.argv.indexOf('--' + n);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : d;
}
const CHECK_ONLY = process.argv.includes('--check');
const DBF = arg('db', process.env.CONTENT_DB || path.join(__dirname, '..', 'data', 'content.db'));
const SCHEMA = path.join(__dirname, '..', 'db', 'schema.sql');

function tables(db) {
  return db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name")
    .all().map(r => r.name);
}


if (CHECK_ONLY) {
  if (!fs.existsSync(DBF)) {
    console.log(`库不存在：${DBF}（没初始化过）`);
    process.exit(1);
  }
  const db = new DatabaseSync(DBF, { readOnly: true });
  const t = tables(db);
  const opts = (() => { try { return db.prepare('SELECT COUNT(*) c FROM options').get().c; } catch (e) { return -1; } })();
  console.log(`库：${DBF}`);
  console.log(`表 ${t.length} 张；options ${opts} 行`);
  process.exit(t.length >= 40 ? 0 : 1);
}


if (!fs.existsSync(SCHEMA)) {
  console.error(`找不到 schema 文件：${SCHEMA}`);
  console.error('这个文件是从真实库导出的 DDL，必须跟程序一起发布 —— 缺了它就不是"能装起来的发行版"。');
  process.exit(2);
}

fs.mkdirSync(path.dirname(DBF), { recursive: true });

const existed = fs.existsSync(DBF);
const db = new DatabaseSync(DBF);      
db.exec('PRAGMA journal_mode = WAL');
db.exec('PRAGMA busy_timeout = 5000');
db.exec('PRAGMA foreign_keys = ON');

const before = tables(db).length;
db.exec(fs.readFileSync(SCHEMA, 'utf8'));
const after = tables(db).length;


const nowSec = Math.floor(Date.now() / 1000);

const nowIso = new Date().toISOString();
const optSet = db.prepare('INSERT INTO options (name, value, autoload, updated_at) VALUES (?, ?, 1, ?) ON CONFLICT(name) DO NOTHING');
const seeds = [
  ['site.name', '我的站点'],
  ['site.subtitle', ''],
  ['site.lang', 'zh'],
  ['site.timezone', 'Asia/Shanghai'],
  ['blog.layout', 'default'],
  ['admin.modules', ''],          
];
let seeded = 0;
for (const [k, v] of seeds) {
  const r = optSet.run(k, v, nowIso);
  if (r.changes) seeded++;
}


let blogSeeded = false;
try {
  const n = db.prepare('SELECT COUNT(*) c FROM blogs').get().c;
  if (n === 0) {
    db.prepare(`INSERT INTO blogs (id, user_id, subdomain, title, desc, status, created_at)
        VALUES (1, 0, 'main', ?, '', 'open', ?)`).run('我的站点', nowSec);
    blogSeeded = true;
  }
} catch (e) {
  
  console.log('提示：写主站记录失败（' + (e && e.message) + '），请核对 db/schema.sql 与 lib/blog-host.js');
}

console.log('── 内容库初始化 ──');
console.log(`  路径：${DBF}${existed ? '（已存在，只补缺失）' : '（新建）'}`);
console.log(`  表：${before} → ${after} 张`);
console.log(`  options 种子：补 ${seeded} 行 / 共 ${seeds.length} 项`);
console.log(`  主站记录：${blogSeeded ? '已建（id=1）' : '已存在，未动'}`);
console.log(`  结论：${after >= 40 ? '可用' : '异常（表数不足 40，核对 db/schema.sql）'}`);
process.exit(after >= 40 ? 0 : 1);

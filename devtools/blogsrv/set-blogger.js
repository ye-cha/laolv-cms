#!/usr/bin/env node
'use strict';


const path = require('path');
const { DatabaseSync } = require('node:sqlite');


const DB_FILE = process.env.CONTENT_DB || path.join(__dirname, '..', 'data', 'content.db');
let _d = null;
function db() {
  if (!_d) {
    _d = new DatabaseSync(DB_FILE);
    _d.exec('PRAGMA busy_timeout = 3000');
    _d.exec('PRAGMA journal_mode = delete');   
  }
  return _d;
}

const KEYS = ['nick', 'role', 'bio', 'avatar', 'cover', 'email', 'wechat', 'weibo', 'github', 'bilibili', 'qr'];
const LANGS = ['', '_tw', '_en', '_ja', '_ko', '_fr', '_es', '_ru', '_ar'];

function show() {
  const d = db();
  const rows = d.prepare("SELECT name, value FROM options WHERE name LIKE 'blogger.%' ORDER BY name").all();
  if (!rows.length) { console.log('（还没有任何 blogger.* 配置）'); return; }
  const map = new Map(rows.map(r => [r.name, r.value]));
  console.log('当前博主卡配置：\n');
  for (const k of KEYS) {
    const base = map.get('blogger.' + k);
    const locals = LANGS.slice(1).filter(l => map.has(`blogger.${k}${l}`));
    const mark = base ? '●' : '○';
    console.log(`  ${mark} ${('blogger.' + k).padEnd(22)} ${base ? JSON.stringify(String(base).slice(0, 70)) : '(未设置)'}`);
    if (locals.length) {
      for (const l of locals) {
        console.log(`      ${('  ' + l).padEnd(20)} ${JSON.stringify(String(map.get(`blogger.${k}${l}`)).slice(0, 60))}`);
      }
    }
  }
  
  const extra = rows.filter(r => !KEYS.some(k => r.name === 'blogger.' + k || LANGS.slice(1).some(l => r.name === `blogger.${k}${l}`)));
  if (extra.length) {
    console.log('\n额外键：');
    for (const r of extra) console.log('  ·', r.name, '=', String(r.value).slice(0, 60));
  }
}

function setOne(name, value) {
  const d = db();
  const exists = d.prepare('SELECT 1 FROM options WHERE name=?').get(name);
  if (value === null) {
    if (exists) { d.prepare('DELETE FROM options WHERE name=?').run(name); console.log('  已删除', name); }
    else console.log('  本来就没有', name);
    return;
  }
  
  const now = new Date().toISOString().replace('T', ' ').slice(0, 19);
  if (exists) {
    d.prepare('UPDATE options SET value=?, updated_at=? WHERE name=?').run(value, now, name);
  } else {
    d.prepare('INSERT INTO options (name, value, autoload, updated_at) VALUES (?, ?, ?, ?)')
      .run(name, value, 1, now);
  }
  console.log('  ✓', name, '=', JSON.stringify(value).slice(0, 70));
}


const args = process.argv.slice(2);
if (!args.length || args[0] === '--list' || args[0] === '-l') { show(); process.exit(0); }

let del = false;
const pairs = [];
for (const a of args) {
  if (a === '--del' || a === '--delete') { del = true; continue; }
  const i = a.indexOf('=');
  if (i < 0) { console.error('看不懂这个参数：', a); process.exit(1); }
  pairs.push([a.slice(0, i), a.slice(i + 1)]);
}

console.log(del ? '删除：' : '写入：');
for (const [k, v] of pairs) {
  const base = k.replace(/_(tw|en|ja|ko|fr|es|ru|ar)$/, '');
  if (!KEYS.includes(base)) {
    console.error(`  跳过 ${k}：不认识的键（可用：${KEYS.join(', ')}）`);
    continue;
  }
  const name = k.startsWith('blogger.') ? k : 'blogger.' + k;
  setOne(name, del ? null : v);
}

console.log('\n现在：');
show();

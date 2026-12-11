#!/usr/bin/env node
'use strict';


const path = require('path');
const fs = require('fs');
const { DatabaseSync } = require('node:sqlite');

const DB_FILE = process.env.CONTENT_DB || path.join(__dirname, '..', 'data', 'content.db');
const LANGS = ['zh', 'tw', 'en', 'ja', 'ko', 'fr', 'es', 'ru', 'ar'];
const BASE = 'zh';

let _d = null;
function db() {
  if (!_d) {
    _d = new DatabaseSync(DB_FILE);
    _d.exec('PRAGMA busy_timeout = 3000');
    _d.exec('PRAGMA journal_mode = delete');
  }
  return _d;
}
const now = () => new Date().toISOString().replace('T', ' ').slice(0, 19);

function read(key) {
  const d = db();
  const out = {};
  for (const l of LANGS) {
    const name = l === BASE ? key : `${key}_${l}`;
    const r = d.prepare('SELECT value FROM options WHERE name=?').get(name);
    out[l] = r ? String(r.value) : null;
  }
  return out;
}

function write(key, lang, value) {
  const d = db();
  const name = lang === BASE ? key : `${key}_${lang}`;
  const t = now();
  const has = d.prepare('SELECT 1 FROM options WHERE name=?').get(name);
  if (has) d.prepare('UPDATE options SET value=?, updated_at=? WHERE name=?').run(value, t, name);
  else d.prepare('INSERT INTO options (name, value, autoload, updated_at) VALUES (?,?,?,?)').run(name, value, 1, t);
}

const CJK = /[\u4e00-\u9fff]/;
const KANA = /[\u3040-\u309f\u30a0-\u30ff]/;   

function looksChinese(text, lang, zhBase) {
  if (!text) return false;
  if (lang === 'zh' || lang === 'tw') return false;
  if (!CJK.test(text)) return false;
  if (lang === 'ja' && KANA.test(text)) return false;   
  
  if (zhBase && text === zhBase) return true;
  return true;
}

function report(key) {
  const cur = read(key);
  console.log(`\n${key}`);
  for (const l of LANGS) {
    const v = cur[l];
    let flag = '  ';
    if (!v) flag = '缺';
    else if (looksChinese(v, l, cur.zh)) flag = '✗';   
    console.log(`  ${flag} ${l.padEnd(3)} ${v ? JSON.stringify(v.slice(0, 70)) : '(未设置)'}`);
  }
  return cur;
}

const argv = process.argv.slice(2);
if (!argv.length || argv[0] === '--list') {
  
  for (const k of ['site.subtitle', 'site.description']) report(k);
  process.exit(0);
}

const key = argv[0];
const mode = argv[1];

if (!mode) { report(key); process.exit(0); }

if (mode === '--set') {
  
  for (const a of argv.slice(2)) {
    const i = a.indexOf('=');
    if (i < 0) { console.error('看不懂:', a); continue; }
    const lang = a.slice(0, i);
    const val = a.slice(i + 1);
    if (!LANGS.includes(lang)) { console.error('未知语言:', lang); continue; }
    write(key, lang, val);
    console.log('  ✓', key + (lang === BASE ? '' : '_' + lang), '=', JSON.stringify(val.slice(0, 60)));
  }
  report(key);
  process.exit(0);
}

if (mode === '--from-file') {
  
  const spec = argv[2] || '';
  for (const part of spec.split(',')) {
    const [a, b] = part.includes('=') ? part.split('=') : [null, part];
    if (!fs.existsSync(b)) { console.error('找不到文件:', b); continue; }
    const val = fs.readFileSync(b, 'utf8').trim();
    if (a) { write(key, a, val); console.log('  ✓', a, '←', b); }
    else console.error('请写成 lang=file 的形式:', part);
  }
  report(key);
  process.exit(0);
}

console.error('用法: --list | <key> | <key> --set en="…" ja="…" | <key> --from-file lang=file');
process.exit(1);

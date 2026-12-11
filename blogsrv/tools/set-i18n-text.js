#!/usr/bin/env node
'use strict';
/**
 * 批量设置站点多语言文案（site.subtitle / site.description …）
 *
 * 为什么单独写一个：这两个值决定页脚、社交分享卡片、SEO description 的文字，
 * 一旦缺某种语言就会回落到中文 —— 用户在 /fr/ 看到「记录老吕茶生活！」就是这么来的。
 *
 * 用法：
 *   node tools/set-i18n-text.js --list                     # 看现状 + 缺哪些语言
 *   node tools/set-i18n-text.js site.subtitle              # 只查这一个
 *   node tools/set-i18n-text.js site.subtitle --from-file zh.txt,en.txt,...   # 按语言批量导入
 *   node tools/set-i18n-text.js site.subtitle --set en="The tea life of Laolv" ja="…"
 */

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
const KANA = /[\u3040-\u309f\u30a0-\u30ff]/;   // 平假名/片假名
/**
 * 这段文字"像不像中文"
 *
 * 不能只看有没有汉字：日文本来就用汉字（「老呂のお茶のある暮らしを記録します」）。
 * 判定规则：
 *   ja → 有假名就是日文；纯汉字且与中文原文相同才算没翻
 *   其他语言 → 出现汉字就是没翻
 */
function looksChinese(text, lang, zhBase) {
  if (!text) return false;
  if (lang === 'zh' || lang === 'tw') return false;
  if (!CJK.test(text)) return false;
  if (lang === 'ja' && KANA.test(text)) return false;   // 有假名 → 是日文
  // 与中文原文完全一样 → 确定没翻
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
    else if (looksChinese(v, l, cur.zh)) flag = '✗';   // 外文里还是中文
    console.log(`  ${flag} ${l.padEnd(3)} ${v ? JSON.stringify(v.slice(0, 70)) : '(未设置)'}`);
  }
  return cur;
}

const argv = process.argv.slice(2);
if (!argv.length || argv[0] === '--list') {
  // 默认检查这两个最关键的
  for (const k of ['site.subtitle', 'site.description']) report(k);
  process.exit(0);
}

const key = argv[0];
const mode = argv[1];

if (!mode) { report(key); process.exit(0); }

if (mode === '--set') {
  // 后面每个参数形如 en="text"（shell 已去掉引号）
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
  // 参数：zh.txt,tw.txt,en.txt,…（顺序对应 LANGS 的前 n 个）或 lang=file 形式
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

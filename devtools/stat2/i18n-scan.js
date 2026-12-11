#!/usr/bin/env node
'use strict';


const fs = require('fs');
const path = require('path');

const ARGV = process.argv.slice(2);
const ri = ARGV.indexOf('--root');
const ROOT = ri >= 0 ? path.resolve(ARGV[ri + 1] || '.') : path.join(__dirname, '..');
const LOCALE_DIR = path.join(ROOT, 'locales');
const TARGET = 'en';


const DIRS = ['views', 'public', 'lib'];




const EXTRA_FILES = ['server.js'];

const SKIP = [/rrweb/i, /\.min\.js$/, /node_modules/, /locales\//, /i18n-scan/];

const CJK = /[\u4e00-\u9fa5]/;

function walk(dir, out) {
  for (const name of fs.readdirSync(dir)) {
    const p = path.join(dir, name);
    const rel = path.relative(ROOT, p).replace(/\\/g, '/');
    if (SKIP.some(re => re.test(rel))) continue;
    const st = fs.statSync(p);
    if (st.isDirectory()) walk(p, out);
    else if (/\.(js|html)$/.test(name)) out.push(p);
  }
  return out;
}



function stripComments(src) {
  const n = src.length;
  let out = '';
  let i = 0;
  const REGEX_PREV = '(,=:[!&|?{};+-*%<>~^\n';
  while (i < n) {
    const c = src[i];
    const c2 = src[i + 1];

    
    if (c === "'" || c === '"' || c === '`') {
      const q = c;
      out += c; i++;
      while (i < n) {
        if (src[i] === '\\') { out += src[i] + (src[i + 1] || ''); i += 2; continue; }
        if (src[i] === q) { out += q; i++; break; }
        out += src[i]; i++;
      }
      continue;
    }

    
    if (c === '/' && c2 === '*') {
      const end = src.indexOf('*/', i + 2);
      const stop = end === -1 ? n : end + 2;
      out += src.slice(i, stop).replace(/[^\n]/g, ' ');
      i = stop;
      continue;
    }

    
    if (c === '/' && c2 === '/') {
      const end = src.indexOf('\n', i);
      const stop = end === -1 ? n : end;
      out += ' '.repeat(stop - i);
      i = stop;
      continue;
    }

    
    if (c === '/') {
      let k = out.length - 1;
      while (k >= 0 && /\s/.test(out[k])) k--;
      const prev = k >= 0 ? out[k] : '\n';
      if (REGEX_PREV.includes(prev)) {
        out += c; i++;
        while (i < n) {
          if (src[i] === '\\') { out += src[i] + (src[i + 1] || ''); i += 2; continue; }
          if (src[i] === '\n') break;                       
          if (src[i] === '/') { out += '/'; i++; break; }
          if (src[i] === '[') {                             
            while (i < n && src[i] !== ']') { out += src[i]; i++; }
          }
          out += src[i]; i++;
        }
        continue;
      }
    }

    out += c; i++;
  }

  
  return out.split('\n').map(line =>
    (/^\s*--/.test(line) ? line.replace(/[^\n]/g, ' ') : line)).join('\n');
}


const CODE_HINTS = /(\$\{)|(=>)|(===)|(\bfunction\b)|(\bconst\b)|(\breturn\b)|(\bSELECT\b)|(\bFROM\b)|(\bWHERE\b)|(require\()|(\.replace\()|(style=)|(class=)/;
const PURE_UNIT = /^[\d.,:：\-–\s]*(px|em|rem|vh|vw|%|rgba?|hsl)?[\d.,:：\-–\s]*$/i;

function looksLikeCopy(txt) {
  if (!CJK.test(txt)) return false;
  if (txt.length > 300) return false;
  if (CODE_HINTS.test(txt)) return false;
  if (PURE_UNIT.test(txt)) return false;
  
  if (!/[\u4e00-\u9fa5]/.test(txt.replace(/[\s\p{P}]/gu, ''))) return false;
  return true;
}

function extractFromFile(file) {
  const src = stripComments(fs.readFileSync(file, 'utf8'));
  const found = new Set();

  const re = /'([^'\\]*(?:\\.[^'\\]*)*)'|"([^"\\]*(?:\\.[^"\\]*)*)"|`([^`\\]*(?:\\.[^`\\]*)*)`/g;
  let m;
  while ((m = re.exec(src))) {
    const s = m[1] !== undefined ? m[1] : (m[2] !== undefined ? m[2] : m[3]);
    if (!s || !CJK.test(s)) continue;

    for (const piece of s.split('\n')) {
      const txt = piece
        .replace(/\$\{[^}]*\}/g, ' ')
        .replace(/<[^>]*>/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
      if (looksLikeCopy(txt)) found.add(txt);
    }
  }
  return found;
}


function scanFiles() {
  const files = [];
  for (const d of DIRS) {
    const p = path.join(ROOT, d);
    if (fs.existsSync(p)) walk(p, files);
  }
  for (const f of EXTRA_FILES) {
    const p = path.join(ROOT, f);
    if (fs.existsSync(p)) files.push(p);
  }
  return files;
}

function allKeys() {
  const files = scanFiles();
  const keys = new Map();  
  for (const f of files) {
    for (const k of extractFromFile(f)) {
      const rel = path.relative(ROOT, f).replace(/\\/g, '/');
      if (!keys.has(k)) keys.set(k, new Set());
      keys.get(k).add(rel);
    }
  }
  return keys;
}

function loadTarget() {
  const f = path.join(LOCALE_DIR, TARGET + '.json');
  if (!fs.existsSync(f)) return {};
  try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch (e) {
    console.error('语言文件解析失败：', e.message);
    return {};
  }
}


const args = process.argv.slice(2);
const keys = allKeys();
const tr = loadTarget();


function usedKeys() {
  const files = scanFiles();
  const out = new Map();
  
  
  
  const reOne = /(?:^|[^\w.$]|i18n\.)(?:t|T|__)\(\s*'([^'\\]*(?:\\.[^'\\]*)*)'/g;
  
  
  const reTwo = /(?:^|[^\w.$]|i18n\.)tn\(\s*'([^'\\]*(?:\\.[^'\\]*)*)'\s*,\s*'([^'\\]*(?:\\.[^'\\]*)*)'/g;
  for (const f of files) {
    const src = stripComments(fs.readFileSync(f, 'utf8'));
    const rel = path.relative(ROOT, f).replace(/\\/g, '/');
    for (const re of [reOne, reTwo]) {
      re.lastIndex = 0;
      let m;
      while ((m = re.exec(src))) {
        for (const k of m.slice(1)) {
          if (!k || !CJK.test(k)) continue;
          if (!out.has(k)) out.set(k, new Set());
          out.get(k).add(rel);
        }
      }
    }
  }
  return out;
}


if (args.includes('--keys-json')) {
  console.log(JSON.stringify([...usedKeys().keys()]));
  process.exit(0);
}

if (args.includes('--keys')) {
  const used = usedKeys();
  const missing = [];
  for (const [k, files] of used) {
    if (!Object.prototype.hasOwnProperty.call(tr, k)) missing.push({ key: k, files: [...files] });
  }
  const pct = used.size ? ((used.size - missing.length) / used.size * 100).toFixed(1) : '0';
  console.log(`代码里调用 t() 的 key：${used.size} 条`);
  console.log(`已有 ${TARGET} 翻译：${used.size - missing.length} 条（${pct}%）`);
  console.log(`缺：${missing.length} 条`);
  if (missing.length) {
    console.log('');
    for (const m of missing.sort((a, b) => a.key.localeCompare(b.key))) {
      console.log(`  ${JSON.stringify(m.key)}`);
    }
  }
  process.exit(0);
}


const missing = [];
for (const [k, files] of keys) {
  if (!Object.prototype.hasOwnProperty.call(tr, k)) missing.push({ key: k, files: [...files] });
}

if (args.includes('--extract')) {
  fs.mkdirSync(LOCALE_DIR, { recursive: true });
  const out = {};
  for (const k of [...keys.keys()].sort()) out[k] = tr[k] || '';
  const f = path.join(LOCALE_DIR, '_extracted.json');
  fs.writeFileSync(f, JSON.stringify(out, null, 2) + '\n', 'utf8');
  console.log(`已提取 ${keys.size} 条中文文案 → locales/_extracted.json`);
  console.log(`其中 ${keys.size - missing.length} 条已有英文翻译`);
  process.exit(0);
}

if (args.includes('--missing')) {
  const out = {};
  for (const m of missing.sort((a, b) => a.key.localeCompare(b.key))) out[m.key] = '';
  const f = path.join(LOCALE_DIR, '_missing.json');
  fs.writeFileSync(f, JSON.stringify(out, null, 2) + '\n', 'utf8');
  console.log(`缺 ${missing.length} 条 → locales/_missing.json`);
  process.exit(0);
}

if (args.includes('--stats')) {
  const pct = keys.size ? ((keys.size - missing.length) / keys.size * 100).toFixed(1) : '0';
  console.log(`源码中文文案：${keys.size} 条`);
  console.log(`${TARGET} 已翻译：${keys.size - missing.length} 条（${pct}%）`);
  console.log(`缺翻译：${missing.length} 条`);
  
  const byFile = new Map();
  for (const m of missing) for (const f of m.files) byFile.set(f, (byFile.get(f) || 0) + 1);
  if (byFile.size) {
    console.log('\n按文件：');
    for (const [f, n] of [...byFile].sort((a, b) => b[1] - a[1])) {
      console.log(`  ${String(n).padStart(4)}  ${f}`);
    }
  }
  process.exit(0);
}


if (!missing.length) {
  console.log(`✓ 全部 ${keys.size} 条已有 ${TARGET} 翻译`);
} else {
  console.log(`缺 ${missing.length} / ${keys.size} 条 ${TARGET} 翻译：\n`);
  for (const m of missing.slice(0, 200)) console.log(`  ${m.key}`);
  if (missing.length > 200) console.log(`  ... 还有 ${missing.length - 200} 条`);
  console.log('\n提示：node tools/i18n-scan.js --missing  导出成 JSON 后填翻译');
}

'use strict';

const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const DICT = JSON.parse(fs.readFileSync(path.join(ROOT, 'lib', 'locales', 'ui.json'), 'utf8'));
const LANGS = Object.keys(DICT);
const ZH = DICT.zh || {};

let bad = 0;
const fail = msg => { console.log('  ❌ ' + msg); bad++; };


const files = fs.readdirSync(path.join(ROOT, 'lib'))
  .filter(f => f.endsWith('.js'))
  .map(f => 'lib/' + f)
  .concat(['server.js']);


function callArgs(src, start) {
  
  let depth = 1, i = start;
  while (i < src.length && depth > 0) {
    const c = src[i];
    if (c === '(' || c === '[' || c === '{') depth++;
    else if (c === ')' || c === ']' || c === '}') depth--;
    else if (c === "'" || c === '"' || c === '`') {
      
      const q = c; i++;
      while (i < src.length && src[i] !== q) { if (src[i] === '\\') i++; i++; }
    }
    i++;
  }
  return { text: src.slice(start, i - 1), end: i };
}


function stripComments(src) {
  const out = src.split('');
  let i = 0, q = '';
  while (i < src.length) {
    const c = src[i];
    if (q) {
      if (c === '\\') { i += 2; continue; }
      if (c === q) q = '';
      i++; continue;
    }
    if (c === "'" || c === '"' || c === '`') { q = c; i++; continue; }
    if (c === '/' && src[i + 1] === '/') {
      while (i < src.length && src[i] !== '\n') { out[i] = ' '; i++; }
      continue;
    }
    if (c === '/' && src[i + 1] === '*') {
      out[i] = ' '; out[i + 1] = ' '; i += 2;
      while (i < src.length && !(src[i] === '*' && src[i + 1] === '/')) {
        if (src[i] !== '\n') out[i] = ' ';
        i++;
      }
      if (i < src.length) { out[i] = ' '; out[i + 1] = ' '; i += 2; }
      continue;
    }
    i++;
  }
  return out.join('');
}

const used = new Map();      
const dynamic = [];          
for (const f of files) {
  const src = stripComments(fs.readFileSync(path.join(ROOT, f), 'utf8'));
  const lineAt = idx => src.slice(0, idx).split('\n').length;
  const re = /\bt[n]?\s*\(/g;
  let m;
  while ((m = re.exec(src))) {
    
    const before = src[m.index - 1] || '';
    if (/[\w$.]/.test(before)) continue;
    
    if (/function\s+$/.test(src.slice(Math.max(0, m.index - 12), m.index))) continue;
    const { text } = callArgs(src, m.index + m[0].length);
    const at = `${f}:${lineAt(m.index)}`;
    
    const lits = [];
    const lre = /'([^'\\]*)'|"([^"\\]*)"/g;
    let lm;
    while ((lm = lre.exec(text))) lits.push(lm[1] !== undefined ? lm[1] : lm[2]);
    
    const keys = lits.filter(s => /^[a-z][a-z0-9]{1,7}\.[a-z0-9_]{2,}$/i.test(s));
    if (!keys.length) {
      
      if (/^\s*(lang|code|l\b|DEFAULT|['"][a-z]{2}['"])/.test(text)) {
        dynamic.push({ at, snippet: text.replace(/\s+/g, ' ').slice(0, 60) });
      }
      continue;
    }
    for (const k of keys) {
      if (!used.has(k)) used.set(k, []);
      used.get(k).push(at);
    }
  }
}

console.log(`\n【键引用】扫 ${files.length} 个文件，静态识别 ${used.size} 个不同的键`);
const miss = [...used.entries()].filter(([k]) => ZH[k] === undefined);
if (miss.length) for (const [k, at] of miss) fail(`字典里没有键 "${k}"（${at.join(', ')}）→ 页面上会直接印出这个字符串`);
else console.log('  ✅ 识别出的键全部存在');
if (dynamic.length) {
  console.log(`  ⚠ ${dynamic.length} 处动态键（变量/映射表）无法静态校验，需人眼过一遍：`);
  for (const d of dynamic.slice(0, 8)) console.log(`      ${d.at}  t(lang, ${d.snippet})`);
  if (dynamic.length > 8) console.log(`      …另有 ${dynamic.length - 8} 处`);
}


const base = Object.keys(ZH).sort();
console.log(`\n【语言一致性】${LANGS.length} 种语言 × ${base.length} 个键`);
for (const l of LANGS) {
  if (l === 'zh') continue;
  const own = Object.keys(DICT[l] || {});
  const lack = base.filter(k => DICT[l][k] === undefined);
  const extra = own.filter(k => ZH[k] === undefined);
  if (lack.length) fail(`${l} 缺 ${lack.length} 个键：${lack.slice(0, 6).join(', ')}${lack.length > 6 ? ' …' : ''}`);
  if (extra.length) fail(`${l} 多出 ${extra.length} 个键（zh 里没有，别处会回落）：${extra.slice(0, 6).join(', ')}`);
}
if (!bad) console.log('  ✅ 9 种语言键集合完全一致');




console.log('\n【占位符】');
const PH_BRACE = /\{(\w+)\}/g;
const PH_PCT = /%\d*\$?[ds]/g;
let phBad = 0;
for (const k of base) {
  const shapes = new Set();
  for (const l of LANGS) {
    const v = String(DICT[l][k] == null ? '' : DICT[l][k]);
    const b = (v.match(PH_BRACE) || []).sort().join(',');
    const p = (v.match(PH_PCT) || []).sort().join(',');
    shapes.add(`brace[${b}] pct[${p}]`);
  }
  if (shapes.size > 1) {
    phBad++;
    fail(`"${k}" 各语言占位符不一致：${[...shapes].join(' vs ')}`);
  }
}
if (!phBad) console.log('  ✅ 每个键在各语言的占位符一致');

console.log(bad ? `\n✗ ${bad} 个问题` : '\n✓ 全部通过');
process.exit(bad ? 1 : 0);

'use strict';


const fs = require('fs');
const path = require('path');
const I = require('../lib/i18n');

const ROOT = path.join(__dirname, '..');
const FILES = ['server.js', 'views/layout.js', 'views/list.js', 'views/topic.js'];
const DICT = I.DICT;


function scan(src) {
  const out = [];
  const re = /\b(t|tn)\(\s*(?:lang|'zh'|'en')\s*,\s*'([^']+)'\s*[,)]/g;
  let m;
  while ((m = re.exec(src))) out.push({ fn: m[1], key: m[2] });
  return out;
}

function exists(lang, fn, key) {
  if (fn === 't') return Object.prototype.hasOwnProperty.call(DICT[lang], key);
  return Object.prototype.hasOwnProperty.call(DICT[lang], key + '_n')
    && Object.prototype.hasOwnProperty.call(DICT[lang], key + '_one');
}

const issues = [];
const seen = new Set();
for (const f of FILES) {
  const src = fs.readFileSync(path.join(ROOT, f), 'utf8');
  for (const { fn, key } of scan(src)) {
    const id = fn + ':' + key;
    if (seen.has(id)) continue;
    seen.add(id);
    for (const lang of ['zh', 'en']) {
      if (!exists(lang, fn, key)) {
        issues.push(`${f}: ${lang} 缺键 ${key}${fn === 'tn' ? '（_n/_one）' : ''}`);
      }
    }
  }
}


const fake = ['bbs.this_key_does_not_exist', 'bbs.preview'];
if (exists('zh', 't', fake[0])) issues.push('自检失败：假键被判定为存在');
if (exists('zh', 'tn', fake[1])) issues.push('自检失败：tn 的基名不该直接命中（会拼成 _n_n）');

const total = [...seen].length;
if (issues.length) {
  console.log('✗ i18n 引用检查失败：');
  issues.forEach(i => console.log('  · ' + i));
  process.exit(1);
}
console.log(`✓ i18n 引用检查：${total} 个调用点的键全部存在（含 tn 的 _n/_one）`);

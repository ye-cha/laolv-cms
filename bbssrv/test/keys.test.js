'use strict';
/**
 * i18n 体检（2026-11-23 加）
 *
 * 起因：三栏重做时把 `tn(lang,'bbs.replies_n',n)` 写成了带 `_n` 的基名，
 * tn 内部会再拼一次后缀 → 查 `bbs.replies_n_n` → **键名直接印在页面上**
 * （截图里一行 7 条都在，像调试页面没删干净）。
 *
 * i18n.check() 只比 zh/en 两边的键集是否一致，它查不出"代码里引用了不存在的键"。
 * 这个文件补上那一半：扫描源码里所有 t()/tn() 的字面量键，逐个核对字典。
 *
 * ★ 反向自检：末尾故意塞两个假键，必须被检出 —— 校验器自身失效时要能发现
 *   （记忆里的老账：新增校验要"塞假键反向验证"，有过假通过）。
 */

const fs = require('fs');
const path = require('path');
const I = require('../lib/i18n');

const ROOT = path.join(__dirname, '..');
const FILES = ['server.js', 'views/layout.js', 'views/list.js', 'views/topic.js'];
const DICT = I.DICT;

/** 从源码里抓 t(lang,'k') / tn(lang,'k') 的键（只认**完整字面量**）
 *
 * ★ 引号后面必须是 `,` 或 `)` —— `t(lang, 'bbs.sort_' + sort)` 这种拼出来的键
 *   只抓得到 `bbs.sort_` 半个，会被当缺键报出来（第一版就这么误报的）。 */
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

// 反向自检：假键必须被判不存在；tn 拿一个只有 t 键的词当基名，也必须报错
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

'use strict';
/**
 * 语言键体检 —— 静态扫源码，不需要起服务、不需要浏览器
 *
 * ★ 为什么必须有这个脚本（2026-11-23，一天踩了两次）
 *   lib/i18n.js 的 t() 约定「查不到就回落中文，再查不到返回 key 本身，永不返回 undefined」。
 *   这个约定救了模板（不会印出 undefined），但也埋了一个静默坑：
 *   **键写错或没加，页面上就直接出现 "pg.page_of" 这样的字面量**，而且不报错。
 *   实际踩到的两次：
 *     ① `t(lang,'pg.page_of',{p}) || '第 N 页'` —— 兜底永远走不到（t 返回键名是真值），
 *        首页第 2 页的头部一直印着 "pg.page_of"
 *     ② 页脚把标题键 ui.articles（"全部文章"）当计数单位用 → 「© 2026 · 139 全部文章」
 *   两处都是"看着不报错、上线才被人看见"，所以做成闸门。
 *
 * 检查三件事：
 *   1. 源码里 t(lang,'xxx') / tn(lang,'xxx') 用到的键，中文包里必须存在
 *   2. 9 种语言的键集合必须完全一致（少一个就回落中文 → 该语言页面上出现中文）
 *   3. 值的占位符必须自洽：用了 {n}/{p} 的，别在别的语言里写成 %d（不会被替换）
 *
 * 用法: node tools/check-keys.js        # 有问题退出码 1
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const DICT = JSON.parse(fs.readFileSync(path.join(ROOT, 'lib', 'locales', 'ui.json'), 'utf8'));
const LANGS = Object.keys(DICT);
const ZH = DICT.zh || {};

let bad = 0;
const fail = msg => { console.log('  ❌ ' + msg); bad++; };

// ── 1. 源码引用的键必须在中文包里 ──
const files = fs.readdirSync(path.join(ROOT, 'lib'))
  .filter(f => f.endsWith('.js'))
  .map(f => 'lib/' + f)
  .concat(['server.js']);

/**
 * 取 t( / tn( 的实参文本 —— 要按括号配对切，不能只匹配 "t(xxx, 'key')" 这种最规整的写法
 *
 * ★ 第一版就是那么写的（正则只认"语言参数是裸标识符"），反向验证时**没抓住我故意塞的
 *   假键**：因为探针写成 t('zh','zz.nope')，语言参数是字面量，整条被跳过了。
 *   同时 `t(lang, isTag ? 'a' : 'b')`、`t(lang, key)`（key 在上一行定义）这两种真实存在的
 *   写法也全被漏掉 —— 检查器漏检 = 比没有更危险（会给人"已经查过了"的错觉）。
 *   现在改成：切出整个实参文本，把里面所有带点的字符串字面量都当候选键；
 *   一个字面量都没有的（纯变量）单独归为"动态键"，只报告不判失败。
 */
function callArgs(src, start) {
  // start 指向 "(" 之后
  let depth = 1, i = start;
  while (i < src.length && depth > 0) {
    const c = src[i];
    if (c === '(' || c === '[' || c === '{') depth++;
    else if (c === ')' || c === ']' || c === '}') depth--;
    else if (c === "'" || c === '"' || c === '`') {
      // 跳过字符串（含模板串），里面可能就有括号
      const q = c; i++;
      while (i < src.length && src[i] !== q) { if (src[i] === '\\') i++; i++; }
    }
    i++;
  }
  return { text: src.slice(start, i - 1), end: i };
}

/**
 * 把注释抹成等长空格（保留换行，行号才对得上）
 *
 * ★ 为什么必须做：注释里写 `t()` 是在讲事情（这次修的就是注释里解释 pg.page_of 的来龙去脉），
 *   不抹掉的话那些纯文本会被当成调用扫进来，报两条 t(lang, ) 的空参噪音。
 *   抹成空格而不是删掉，是因为后面所有位置计算都基于原串下标。
 *   字符串里的 // 和 /* 不能当注释（URL、正则里到处都是），所以要带引号状态走。
 */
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

const used = new Map();      // key → [file:line]
const dynamic = [];          // {at, snippet} 纯变量的调用，无法静态校验
for (const f of files) {
  const src = stripComments(fs.readFileSync(path.join(ROOT, f), 'utf8'));
  const lineAt = idx => src.slice(0, idx).split('\n').length;
  const re = /\bt[n]?\s*\(/g;
  let m;
  while ((m = re.exec(src))) {
    // 排除 function t( / xxx.split( 之类：前面不能是标识符或点
    const before = src[m.index - 1] || '';
    if (/[\w$.]/.test(before)) continue;
    // 函数声明本身不是调用（`function t(lang, key, vars)`）
    if (/function\s+$/.test(src.slice(Math.max(0, m.index - 12), m.index))) continue;
    const { text } = callArgs(src, m.index + m[0].length);
    const at = `${f}:${lineAt(m.index)}`;
    // 实参里的字符串字面量全取出来
    const lits = [];
    const lre = /'([^'\\]*)'|"([^"\\]*)"/g;
    let lm;
    while ((lm = lre.exec(text))) lits.push(lm[1] !== undefined ? lm[1] : lm[2]);
    // 键形状：命名空间.名字。命名空间允许带数字（e404.msg 这种真实存在）
    const keys = lits.filter(s => /^[a-z][a-z0-9]{1,7}\.[a-z0-9_]{2,}$/i.test(s));
    if (!keys.length) {
      // 只报"看起来确实在取翻译"的（第一个参数像语言码），别把普通函数算进来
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

// ── 2. 各语言键集合一致 ──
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

// ── 3. 占位符自洽 ──
// {name} 由 i18n.t() 替换；%d/%s 只有 views.fmtN() 会换。
// 同一个键在各种语言里混用两种写法，必然有一种语言显示错误。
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

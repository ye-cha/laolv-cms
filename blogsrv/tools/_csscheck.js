'use strict';
/**
 * CSS 压缩等价性校验（2026-11-26 重写）
 *
 * 为什么重写：上一版用 `/规则\{/` 数规则块、用 `[a-z0-9%]\.[0-9]` 找"粘连"，
 * 两条都是**假红** ——
 *   · 规则块数差异来自 `@media a{x{}}` 压缩后与相邻规则合并，计数口径不同，
 *     而花括号本身是平衡的；
 *   · `line-height:1.7` / `clamp(20px,1.7vw,…)` 这些**正常的数字**被当成了粘连。
 * 假红比没有闸门更糟：跑几次都是红的，人就开始忽略它。
 *
 * 现在的四条判据都是机器可判、零误报的：
 *   ① 花括号平衡（压缩不能凭空多/少括号）
 *   ② `{` 数量不变（规则数不变）
 *   ③ 声明数不变（`prop:value;` 对的数量）
 *   ④ 幂等（minify(minify(x)) === minify(x)）—— 这条最能抓"压缩把语法弄错"：
 *      语法一旦坏了，第二次压缩看到的结构就不一样，必然不幂等。
 */
const fs = require('fs');
const path = require('path');
const { minifyCss } = require('../lib/theme-css');

const THEMES = ['laolv', 'teadoc', 'teabook'];
let fails = 0;

const strip = s => s.replace(/\/\*[\s\S]*?\*\//g, '')
  .replace(/"(?:[^"\\]|\\.)*"/g, '""')
  .replace(/'(?:[^'\\]|\\.)*'/g, "''");

function braceBalance(s) {
  let d = 0;
  for (const c of strip(s)) { if (c === '{') d++; else if (c === '}') d--; }
  return d;
}
const count = (s, re) => (s.match(re) || []).length;

for (const th of THEMES) {
  const file = path.join(__dirname, '..', 'themes', th, 'theme.css');
  if (!fs.existsSync(file)) continue;
  const src = fs.readFileSync(file, 'utf8');
  const min = minifyCss(src);
  const again = minifyCss(min);

  const bal = braceBalance(min);
  const openSrc = count(strip(src), /\{/g), openMin = count(strip(min), /\{/g);
  const declCount = s => count(strip(s), /:[^;{}]+;/g);
  const d0 = declCount(src), d1 = declCount(min);
  const idle = again === min;

  const ok = bal === 0 && openSrc === openMin && d0 === d1 && idle;
  if (!ok) fails++;
  console.log(`${ok ? '✓' : '✗'} ${th.padEnd(8)} ${String(src.length).padStart(6)} → ${String(min.length).padStart(6)} B` +
    `（省 ${String(Math.round((1 - min.length / src.length) * 100)).padStart(2)}%）` +
    `  括号差=${bal}  { 数 ${openSrc}→${openMin}  声明 ${d0}→${d1}  幂等=${idle ? 'Y' : 'N'}`);
}

/* 抽样：最常用的属性压缩前后各取一条，肉眼核一眼 */
const srcL = fs.readFileSync(path.join(__dirname, '..', 'themes', 'laolv', 'theme.css'), 'utf8');
const minL = minifyCss(srcL);
const norm = s => String(s || '').replace(/\s+/g, ' ').trim();
console.log('\n抽样（laolv，压缩前后应为同一值）：');
for (const prop of ['font-size', 'line-height', 'grid-template-columns', 'box-shadow', 'padding', 'max-width']) {
  const a = new RegExp(prop + '\\s*:\\s*([^;{}]+)', 'i').exec(srcL);
  const b = new RegExp(prop + ':([^;{}]+)', 'i').exec(minL);
  const same = norm(a && a[1]) === norm(b && b[1]);
  if (!same) fails++;
  console.log('  ' + prop.padEnd(24) + (same ? '一致 ' : '❌    ') + norm(b && b[1]).slice(0, 56));
}

console.log('\n' + (fails ? '✗ FAIL ' + fails + ' 项' : '✓ 全部通过'));
process.exit(fails ? 1 : 0);

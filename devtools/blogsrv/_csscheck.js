'use strict';

const fs = require('fs');
const path = require('path');
const { minifyCss } = require('../../blogsrv/lib/theme-css');

const THEMES = ['laolv', 'teadoc', 'teabook'];
let fails = 0;

const THEME_DIR = (() => {
  const a = path.join(__dirname, '..', 'themes');
  if (fs.existsSync(a)) return a;
  return path.join(__dirname, '..', '..', 'blogsrv', 'themes');
})();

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
  const file = path.join(THEME_DIR, th, 'theme.css');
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


const srcL = fs.readFileSync(path.join(THEME_DIR, 'laolv', 'theme.css'), 'utf8');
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

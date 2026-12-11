#!/usr/bin/env node
'use strict';


const fs = require('fs');
const path = require('path');
const md = require('../../blogsrv/lib/md');

const REF = path.join(__dirname, '..', '_ref', 'md-php.jsonl');
const showN = (() => {
  const i = process.argv.indexOf('--show');
  return i >= 0 ? Number(process.argv[i + 1]) || 3 : 0;
})();

if (!fs.existsSync(REF)) {
  console.error('找不到标准答案:', REF);
  console.error('先在服务器上跑 tools/dump-md.php，把 md-php.jsonl 放到 blogsrv/_ref/');
  process.exit(1);
}

const lines = fs.readFileSync(REF, 'utf8').split('\n').filter(l => l.trim() !== '');
let same = 0;
const diffs = [];

for (const line of lines) {
  let row;
  try { row = JSON.parse(line); } catch (e) { continue; }
  const js = md.render(row.src);
  if (js === row.html) { same++; continue; }
  
  let at = 0;
  const min = Math.min(js.length, row.html.length);
  while (at < min && js[at] === row.html[at]) at++;
  diffs.push({
    k: row.k,
    at,
    php: row.html.slice(Math.max(0, at - 60), at + 110),
    js: js.slice(Math.max(0, at - 60), at + 110),
    phpLen: row.html.length,
    jsLen: js.length,
  });
}

console.log(`比对 ${lines.length} 条正文`);
console.log(`  完全一致  ${same}`);
console.log(`  有差异    ${diffs.length}`);

if (diffs.length) {
  console.log('\n差异列表（前 20）:');
  for (const d of diffs.slice(0, 20)) {
    console.log(`  ${d.k}  位置 ${d.at}  PHP ${d.phpLen}B / JS ${d.jsLen}B`);
  }
  if (showN) {
    for (const d of diffs.slice(0, showN)) {
      console.log('\n──────── ' + d.k + ' ────────');
      console.log('PHP:');
      console.log('  ' + JSON.stringify(d.php));
      console.log('JS :');
      console.log('  ' + JSON.stringify(d.js));
    }
  }
  fs.writeFileSync(path.join(__dirname, '..', '_ref', 'md-diff.json'),
    JSON.stringify(diffs.slice(0, 200), null, 2));
  console.log('\n差异明细已写 _ref/md-diff.json');
  process.exit(1);
}

console.log('\n✅ 全部一致：JS 渲染与老站 PHP 逐字节相同');

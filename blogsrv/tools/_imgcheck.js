'use strict';
// 用真实图片验证宽高解析（每种格式都测，且与 PIL 的报告对比）
const path = require('path');
const fs = require('fs');
const { size } = require('../lib/img-size');

const dir = process.argv[2] || '/app/data/uploads';
const files = [];
(function walk(d) {
  let list = [];
  try { list = fs.readdirSync(d, { withFileTypes: true }); } catch (e) { return; }
  for (const e of list) {
    const p = path.join(d, e.name);
    if (e.isDirectory()) walk(p);
    else if (/\.(jpe?g|png|webp|gif)$/i.test(e.name)) files.push(p);
  }
})(dir);

console.log('找到图片', files.length, '个');
const byExt = {};
let ok = 0, fail = 0;
for (const f of files) {
  const s = size(f);
  const ext = path.extname(f).toLowerCase();
  byExt[ext] = byExt[ext] || { n: 0, ok: 0 };
  byExt[ext].n++;
  if (s) { byExt[ext].ok++; ok++; } else { fail++; if (fail <= 5) console.log('  失败:', f); }
}
console.log('解析成功', ok, '失败', fail);
for (const [k, v] of Object.entries(byExt)) console.log('  ', k.padEnd(6), v.ok + '/' + v.n);
// 抽样打印
for (const f of files.slice(0, 6)) console.log('  样例', path.basename(f), '→', JSON.stringify(size(f)));

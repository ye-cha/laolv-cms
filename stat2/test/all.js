'use strict';
// 顺序跑全部验收脚本（各脚本占独立端口，不能并发）
const { spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const dir = __dirname;
const files = fs.readdirSync(dir).filter(f => f.endsWith('.test.js')).sort();
const order = ['loader', 'core', 'agent', 'report', 'http', 'admin'];
files.sort((a, b) => {
  const ia = order.findIndex(o => a.startsWith(o));
  const ib = order.findIndex(o => b.startsWith(o));
  return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib);
});

let bad = 0, total = 0;
console.log(`mini-stats v2 · 共 ${files.length} 个测试文件\n`);
for (const f of files) {
  const t0 = Date.now();
  const r = spawnSync(process.execPath, [path.join(dir, f)], { encoding: 'utf8' });
  const ms = Date.now() - t0;
  const out = (r.stdout || '').trim();
  const last = out.split('\n').filter(l => /全部通过|项|组/.test(l)).pop() || '';
  const m = /(\d+)\s*(?:项|组)/.exec(last);
  if (m) total += parseInt(m[1], 10);

  if (r.status === 0) {
    console.log(`  ✓ ${f.replace('.test.js', '').padEnd(8)} ${ms}ms  ${last.replace('全部通过: ', '')}`);
  } else {
    bad++;
    console.log(`  ✗ ${f.replace('.test.js', '').padEnd(8)} ${ms}ms  失败`);
    const err = ((r.stderr || '') + out).split('\n').filter(l => /FAIL|Assertion|Error|!==/.test(l)).slice(0, 4);
    for (const l of err) console.log('      ' + l.trim());
  }
}

console.log(bad ? `\n✗ ${bad} 个测试文件失败` : `\n✓ 全部 ${files.length} 个文件通过，共 ${total} 条断言`);
process.exit(bad ? 1 : 0);

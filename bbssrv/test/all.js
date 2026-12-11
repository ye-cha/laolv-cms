'use strict';

const { spawnSync } = require('child_process');
const path = require('path');

const FILES = ['social.test.js', 'pm.test.js', 'mod.test.js', 'mail.test.js', 'quota.test.js', 'search.test.js', 'board.test.js', 'guide.test.js', 'admin-actions.test.js', 'md.test.js', 'keys.test.js', 'urls.test.js', 'stats-cache.test.js'];

let failed = 0;
const results = [];

for (const f of FILES) {
  const full = path.join(__dirname, f);
  console.log(`\n${'━'.repeat(56)}\n▶ ${f}\n`);
  const r = spawnSync(process.execPath, [full], { stdio: 'inherit' });
  const bad = r.status !== 0;
  if (bad) failed++;
  results.push({ f, ok: !bad });
}

console.log(`\n${'━'.repeat(56)}`);
for (const r of results) console.log(`${r.ok ? '✅' : '❌'} ${r.f}`);
console.log(failed ? `\n❌ ${failed} 个文件失败` : '\n✅ 全部通过');
process.exit(failed ? 1 : 0);

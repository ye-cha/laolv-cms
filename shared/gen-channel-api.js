'use strict';



const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ROOT = path.resolve(__dirname, '..');
const SRC = path.join(__dirname, 'channel-api.js');

const TARGETS = [
  'blogsrv/lib/channel-api.js',
  'bbssrv/lib/channel-api.js',
  'dirsrv/lib/channel-api.js',
  'codesrv/lib/channel-api.js',
  'stat2/lib/channel-api.js',
  'accountd/lib/channel-api.js',
];

const body = fs.readFileSync(SRC, 'utf8');
const hash = crypto.createHash('sha256').update(body).digest('hex').slice(0, 12);
const HEAD = `/* AUTO-GENERATED from shared/channel-api.js (${hash}) — 不要直接改这个文件，改 shared/channel-api.js 后跑 node shared/gen-channel-api.js */\n`;
const out = HEAD + body;

const check = process.argv.includes('--check');
let bad = 0, wrote = 0, skipped = 0;

for (const rel of TARGETS) {
  const file = path.join(ROOT, rel);
  const dir = path.dirname(file);
  if (!fs.existsSync(dir)) {
    if (!check) console.log(`  跳过 ${rel}（目录不存在）`);
    skipped++;
    continue;
  }
  if (check) {
    const cur = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
    if (cur !== out) {
      bad++;
      const h = (cur.split('\n')[0].match(/\(([0-9a-f]{12})\)/) || [])[1] || '缺失';
      console.log(`  ✗ ${rel} 与 shared/channel-api.js 不一致（${h} vs ${hash}）`);
    }
  } else {
    fs.writeFileSync(file, out);
    wrote++;
    console.log(`  ✓ ${rel}`);
  }
}

  if (check) {
    if (bad) {
      console.log(`\n跨频道管理接口未同步：${bad} 处。执行 node shared/gen-channel-api.js 修复。`);
      console.log('★ 如果某个站上手工改过这个文件，先看差异再覆盖 —— 手工改动应该合回 shared/。');
      process.exit(1);
    }
    console.log(`跨频道管理接口一致（${TARGETS.length} 处，哈希 ${hash}）`);
  } else {
  console.log(`\n已写入 ${wrote} 处（哈希 ${hash}）`);
}

'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ROOT = path.resolve(__dirname, '..');
const SRC = path.join(__dirname, 'modules.js');
const NAME = 'modules.js';
const TARGETS = ['blogsrv', 'bbssrv', 'stat2', 'codesrv', 'dirsrv'];

const check = process.argv.includes('--check');
let bad = 0, wrote = 0, skipped = 0;

const src = fs.readFileSync(SRC, 'utf8');
const hash = crypto.createHash('sha256').update(src).digest('hex').slice(0, 12);
const header = `/* AUTO-GENERATED from shared/modules.js (${hash}) — 不要直接改这个文件，改 shared/modules.js 后跑 node shared/gen-modules.js */\n`;
const out = header + src;

for (const site of TARGETS) {
  const base = path.join(ROOT, site);
  if (!fs.existsSync(base)) {
    if (!check) console.log(`  跳过 ${site}（目录不存在）`);
    skipped++;
    continue;
  }
  const dir = path.join(base, 'lib');
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  const dest = path.join(dir, NAME);

  if (check) {
    let cur = '';
    try { cur = fs.readFileSync(dest, 'utf8'); } catch (e) { /* 不存在 */ }
    if (cur !== out) {
      bad++;
      console.log(`  ✗ ${site}/lib/${NAME} 与 shared 不一致`);
    }
  } else {
    fs.writeFileSync(dest, out);
    wrote++;
  }
}

if (check) {
  if (bad) {
    console.log(`\n模块注册表未同步：${bad} 处。执行 node shared/gen-modules.js 修复。`);
    process.exit(1);
  }
  console.log(`模块注册表一致（${TARGETS.length} 个服务${skipped ? `，${skipped} 个目录未创建已跳过` : ''}）`);
} else {
  console.log(`已写入 ${wrote} 个文件（${TARGETS.length} 个服务${skipped ? `，跳过 ${skipped} 个未创建的目录` : ''}）`);
}

'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ROOT = path.join(__dirname, '..');
const SRC = path.join(__dirname, 'media-name.js');
const TARGETS = [
  'blogsrv/lib/media-name.js',
  'bbssrv/lib/media-name.js',
];

const body = fs.readFileSync(SRC, 'utf8');
const hash = crypto.createHash('sha256').update(body).digest('hex').slice(0, 12);
const banner = `/* ⚠ 本文件由 shared/gen-media.js 生成，改请改 shared/media-name.js（hash ${hash}） */\n`;

const check = process.argv.includes('--check');
let bad = 0;

for (const rel of TARGETS) {
  const abs = path.join(ROOT, rel);
  const want = banner + body;
  let cur = '';
  try { cur = fs.readFileSync(abs, 'utf8'); } catch (e) { /* 还没有 */ }

  if (cur === want) {
    if (!check) console.log(`  · ${rel} 已是最新`);
    continue;
  }
  if (check) {
    console.log(`  ✗ ${rel} 与 shared/media-name.js 不一致（跑 node shared/gen-media.js）`);
    bad += 1;
    continue;
  }
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, want);
  console.log(`  → ${rel} 已更新`);
}

if (check) {
  if (bad) { console.log(`\n${bad} 个文件不一致`); process.exit(1); }
  console.log('  ✓ media-name 各站一致');
}

'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ROOT = path.join(__dirname, '..');
const SRC = path.join(__dirname, 'tag-slug.js');
const TARGETS = [
  'blogsrv/lib/tag-slug.js',
  'bbssrv/lib/tag-slug.js',
  'dirsrv/lib/tag-slug.js',
  'codesrv/lib/tag-slug.js',
];

const body = fs.readFileSync(SRC, 'utf8');
const hash = crypto.createHash('sha256').update(body).digest('hex').slice(0, 12);

const banner = `/* ⚠ 本文件由 shared/gen-tags.js 生成，改请改 shared/tag-slug.js（hash ${hash}） */\n`;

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
    console.log(`  ✗ ${rel} 与 shared/tag-slug.js 不一致（跑 node shared/gen-tags.js）`);
    bad += 1;
    continue;
  }
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, want);
  console.log(`  ✓ ${rel}`);
}

if (check) {
  if (bad) { console.log(`\n${bad} 处不一致`); process.exit(1); }
  console.log(`标签规则一致（hash ${hash}）`);
} else {
  console.log(`\n已写入 ${TARGETS.length} 处（hash ${hash}）`);
}

'use strict';

/* 把 shared/webp.js 分发到需要"上传即转 webp"的服务。
   ----------------------------------------------------------------------------
   与 shared/gen-media.js 同一套形态：源文件 + 生成头（含源哈希），
   生成物不许直接改（下次生成会覆盖，闸门 check-webp 也会报红）。

   为什么不是"一处 require 到处用"：本站禁止跨服务 require
   （tools/check-no-cross-require.js 会把 `require('../../blogsrv/lib/x')` 判红），
   五个服务是各自独立的部署单元，只能靠生成副本共享代码。

   用法：
     node shared/gen-webp.js            写两份
     node shared/gen-webp.js --check    只比对（闸门用）
*/

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ROOT = path.join(__dirname, '..');
const SRC = path.join(__dirname, 'webp.js');
const TARGETS = [
  'blogsrv/lib/webp.js',
  'bbssrv/lib/webp.js',
];

const body = fs.readFileSync(SRC, 'utf8');
const hash = crypto.createHash('sha256').update(body).digest('hex').slice(0, 12);
const banner = `/* ⚠ 本文件由 shared/gen-webp.js 生成，改请改 shared/webp.js（hash ${hash}） */\n`;

const check = process.argv.includes('--check');
let bad = 0, wrote = 0;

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
    bad++;
    console.log(`  ✗ ${rel} 与 shared/webp.js 不同步（hash 应为 ${hash}）`);
    continue;
  }
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, want);
  wrote++;
  console.log(`  ✓ ${rel} 已写入（hash ${hash}）`);
}

if (check) {
  if (bad) {
    console.log(`\n✗ ${bad} 处不同步 —— 跑 node shared/gen-webp.js`);
    process.exit(1);
  }
  console.log(`webp 实现一致（hash ${hash}）`);
} else {
  console.log(wrote ? `\n写好 ${wrote} 处` : '\n无需改动');
}

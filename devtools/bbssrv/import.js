#!/usr/bin/env node

'use strict';

const path = require('path');
const fs = require('fs');

const argv = process.argv.slice(2);
function arg(n, d) {
  const i = argv.indexOf('--' + n);
  return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : d;
}
const has = n => argv.includes('--' + n);

const FILE = arg('file', '');
const FROM = arg('from', 'auto');
const DBN = arg('db', '');

if (!FILE) {
  console.log('用法：node tools/import.js --file <dump.sql|dump.json> [--from auto|flarum|phpbb|flarum-json] [--apply] [--db bbs.db]');
  process.exit(2);
}
if (!fs.existsSync(FILE)) {
  console.error('找不到文件：' + FILE);
  process.exit(2);
}

if (DBN) process.env.BBS_DB = path.resolve(DBN);

const IMPORT = require('../../bbssrv/lib/import');

const text = fs.readFileSync(FILE, 'utf8');
const opt = { from: FROM };

const p = IMPORT.plan(text, opt);
if (!p.ok) {
  console.error('✗ ' + p.err);
  process.exit(1);
}

const n = p.counts;
console.log('\n── 导入预览 ──────────────────────────────────────────────');
console.log(`  文件      ${FILE}（${(Buffer.byteLength(text) / 1024 / 1024).toFixed(2)} MB）`);
console.log(`  来源      ${p.from}`);
console.log(`  用户      ${n.users} 个（只记台账，不建登录凭证）`);
console.log(`  版块      ${n.cats} 个：${p.cats.slice(0, 12).join('、')}${p.cats.length > 12 ? ' …' : ''}`);
console.log(`  主题      ${n.topics} 条（新导入 ${n.newTopics}，之前导过跳过 ${n.skippedTopics}）`);
console.log(`  楼层      ${n.posts} 层`);
if (p.dupSlug.length) console.log(`  ⚠ 同名版块 ${p.dupSlug.length} 个，会自动加后缀：${p.dupSlug.slice(0, 5).join('、')}`);

if (p.samples.length) {
  console.log('\n  前几条长这样：');
  for (const s of p.samples) {
    console.log(`    · [${s.at || '无时间'}] ${s.title}  —— ${s.user}，${s.floors} 层`);
  }
}

console.log('\n  说明：');
for (const x of p.notes) console.log('    · ' + x);

if (!has('apply')) {
  console.log('\n（预览模式，库里没有任何改动。确认无误后加 --apply 真正导入）\n');
  process.exit(0);
}

const r = IMPORT.apply(text, opt);
if (!r.ok) {
  console.error('\n✗ ' + r.err);
  process.exit(1);
}
console.log('\n── 已导入 ────────────────────────────────────────────────');
console.log(`  版块 +${r.cats.size}  主题 +${r.topics}  楼层 +${r.posts}  用户台账 +${r.users}  跳转 +${r.redirects}`);
if (r.skipped) console.log(`  跳过 ${r.skipped} 条（之前导过）`);
console.log('\n老地址已经能跳了，例如：');
console.log(`  ${p.from === 'phpbb' ? '/viewtopic.php?t=…' : '/d/…'} → /topic/…`);
console.log('\n★ 用户不导入密码。账号中心建同名账号后，他以前的帖子自动归他。\n');

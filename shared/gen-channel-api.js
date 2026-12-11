'use strict';

/* ★ 2026-11-25 已收敛，这个生成器现在可以放心跑。
 *
 * 历史：bbssrv / dirsrv / stat2 / codesrv 的 `lib/channel-api.js` 里各自手工多了一段
 * `/api/channel/theme`（推送默认色系），shared 里没有。于是 `--check` 永远报 6 处不一致，
 * 而照着提示跑修复会**把那 40 行抹掉** —— 换色只剩博客生效，症状极难联想回"跑了个生成器"。
 *
 * 现在那段已合进 `shared/channel-api.js`（并加了 `opt.palette === false` 的出口，
 * 给 blogsrv 与 accountd 用：前者是色系源头不需要被推，后者没有 lib/theme.js）。
 * 六份副本由这个脚本整份覆盖，`--check` 应全绿。
 *
 * ★ 以后再加"只该有几个站有"的能力时，正确做法是**在 shared 里加开关**（像 palette 这样），
 *   而不是在某个站的副本上改 —— 副本上一改，下次生成就被覆盖，且没人会记得。 */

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

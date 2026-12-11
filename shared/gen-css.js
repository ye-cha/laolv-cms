'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ROOT = path.resolve(__dirname, '..');
const TOKENS = path.join(__dirname, 'tokens.css');
const BLOCKS = path.join(__dirname, 'blocks.css');

const MAPCSS = path.join(__dirname, 'map.css');

const TARGETS = [
  'blogsrv/public',
  'bbssrv/public',
  'stat2/public',
  'codesrv/public',
  'dirsrv/public',
];

const FILES = [
  { src: TOKENS, name: 'tokens.css' },
  { src: BLOCKS, name: 'blocks.css' },
  { src: MAPCSS, name: 'map.css' },
];


const PALETTES = () => ({
  name: 'palettes.css',
  text: require('./palettes-build').build('shared/gen-css.js').css,
});

function head(src, name) {
  const hash = crypto.createHash('sha256').update(src).digest('hex').slice(0, 12);
  return `/* AUTO-GENERATED from shared/${name} (${hash}) — 不要直接改这个文件，改 shared/${name} 后跑 node shared/gen-css.js */\n`;
}

const check = process.argv.includes('--check');
let bad = 0, wrote = 0, skipped = 0;

for (const dir of TARGETS) {
  const abs = path.join(ROOT, dir);
  if (!fs.existsSync(abs)) {
    if (!check) console.log(`  跳过 ${dir}（目录不存在）`);
    skipped++;
    continue;
  }
  const all = FILES.concat([PALETTES()]);
  for (const f of all) {
    let src;
    if (f.text != null) {
      src = f.text;
    } else {
      try { src = fs.readFileSync(f.src, 'utf8'); }
      catch (e) { console.error(`读不到 ${f.src}`); process.exit(1); }
    }
    const out = head(src, f.name) + src;
    const dest = path.join(abs, f.name);
    if (check) {
      let cur = '';
      try { cur = fs.readFileSync(dest, 'utf8'); } catch (e) {  }
      if (cur !== out) {
        bad++;
        console.log(`  ✗ ${dir}/${f.name} 与 shared 不一致`);
      }
    } else {
      fs.writeFileSync(dest, out);
      wrote++;
    }
  }
}

if (check) {
  if (bad) {
    console.log(`\nCSS 未同步：${bad} 处。执行 node shared/gen-css.js 修复。`);
    process.exit(1);
  }
  console.log(`CSS 一致（${TARGETS.length} 个服务 × ${FILES.length + 1} 份${skipped ? `，${skipped} 个目录未创建已跳过` : ''}）`);
} else {
  console.log(`已写入 ${wrote} 个文件（${TARGETS.length} 个服务${skipped ? `，跳过 ${skipped} 个未创建的目录` : ''}）`);
}

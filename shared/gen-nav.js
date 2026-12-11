'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ROOT = path.resolve(__dirname, '..');
const SRC_JSON = path.join(__dirname, 'nav.json');
const SRC_JS = path.join(__dirname, 'chrome.js');

const cfg = JSON.parse(fs.readFileSync(SRC_JSON, 'utf8'));
const data = JSON.stringify({ channels: cfg.channels }, null, 2) + '\n';
const jsBody = fs.readFileSync(SRC_JS, 'utf8');

const hash = crypto.createHash('sha256').update(data).digest('hex').slice(0, 12);
const jsHash = crypto.createHash('sha256').update(jsBody).digest('hex').slice(0, 12);
const HEAD = `/* AUTO-GENERATED from shared/nav.json (${hash}) + shared/chrome.js (${jsHash}) — 不要直接改这个文件，改 shared/nav.json / shared/chrome.js 后跑 node shared/gen-nav.js */\n`;
const outJs = HEAD + jsBody;

const check = process.argv.includes('--check');
let bad = 0, wrote = 0, skipped = 0;

for (const rel of cfg.targets) {
  const dir = path.join(ROOT, path.dirname(rel));
  const base = path.basename(rel);
  const dataName = 'nav.data.json';

  if (!fs.existsSync(dir)) {
    if (!check) console.log(`  跳过 ${rel}（目录还不存在：${dir}）`);
    skipped++;
    continue;
  }

  const jsFile = path.join(dir, base);
  const dataFile = path.join(dir, dataName);

  if (check) {
    const cur = readOr(jsFile, '');
    const curData = readOr(dataFile, '');
    const ok = cur === outJs && curData === data;
    if (!ok) {
      bad++;
      const curHash = (cur.split('\n')[0].match(/\(([0-9a-f]{12})\)/) || [])[1] || '无哈希';
      console.log(`  ✗ ${rel} 与 shared/nav.json + chrome.js 不一致（${curHash} vs ${hash}/${jsHash}）`);
    }
  } else {
    fs.writeFileSync(jsFile, outJs);
    fs.writeFileSync(dataFile, data);
    wrote++;
    console.log(`  ✓ ${rel}`);
  }
}

if (check) {
  if (bad) {
    console.log(`\n导航未同步：${bad} 处。执行 node shared/gen-nav.js 修复。`);
    process.exit(1);
  }
  console.log(`导航一致（${cfg.channels.length} 个频道，哈希 ${hash}${skipped ? `，${skipped} 个目标目录未创建已跳过` : ''}）`);
} else {
  console.log(`\n已写入 ${wrote} 处（哈希 ${hash}${skipped ? `，跳过 ${skipped} 个未创建的目录` : ''}）`);
}

function readOr(f, dflt) {
  try { return fs.readFileSync(f, 'utf8'); } catch (e) { return dflt; }
}

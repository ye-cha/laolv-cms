'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const HERE = __dirname;
const THEME = path.resolve(HERE, '..');
const ROOT = path.resolve(THEME, '..', '..');          
const OUT = path.join(HERE, 'assets');


const SRC = [
  [path.join(ROOT, 'public', 'tokens.css'), 'tokens.css'],
  [path.join(ROOT, 'public', 'blocks.css'), 'blocks.css'],
  [path.join(ROOT, 'public', 'shell.css'), 'shell.css'],
  [path.join(ROOT, 'public', 'palettes.css'), 'palettes.css'],
  [path.join(THEME, 'theme.css'), 'theme.css'],
];

const check = process.argv.includes('--check');
const sha = s => crypto.createHash('sha256').update(s).digest('hex').slice(0, 12);
let bad = 0;
const lines = [];


if (!check) fs.mkdirSync(OUT, { recursive: true });

for (const [src, name] of SRC) {
  let css;
  try { css = fs.readFileSync(src, 'utf8'); }
  catch (e) { console.error('读不到源文件：' + src); process.exit(1); }
  const h = sha(css);
  const banner = `/* SYNCED from ${path.relative(ROOT, src).replace(/\\/g, '/')} @${h} — `
    + `不要改这个文件，跑 node themes/teabook/preview/build.js */\n`;
  const body = banner + css;
  const dst = path.join(OUT, name);
  let cur = null;
  try { cur = fs.readFileSync(dst, 'utf8'); } catch (e) { cur = null; }
  const same = cur === body;
  lines.push(`  ${same ? 'OK  ' : (check ? 'STALE' : 'WROTE')}  ${name.padEnd(14)} @${h}`);
  if (!same) {
    if (check) bad++;
    else fs.writeFileSync(dst, body);
  }
}
console.log(lines.join('\n'));
if (check) {
  console.log(bad ? `\n${bad} 个文件与真源不一致 —— 跑一次 node themes/teabook/preview/build.js`
    : '\n与真源一致');
  process.exit(bad ? 1 : 0);
}
console.log('\n同步完成：preview/assets/ 现在自包含，双击或任意静态服务都能看。');

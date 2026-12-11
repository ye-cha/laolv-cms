'use strict';
/**
 * 把示例页需要的外部 CSS 同步到 preview/assets/（2026-11-26）
 * ============================================================================
 * ★ 为什么要有这一步：
 *   preview/*.html 原来引用 `../../../public/tokens.css` 和 `../theme.css`。
 *   双击（file://）能开，但**任何带根目录的静态服务都会 404** ——
 *   预览面板、`python -m http.server`、部署后的地址都一样。
 *   表现是「页面是乱的」，但文件其实没坏，坏的是引用方式。
 *
 * ★ 为什么不手工复制一份了事：
 *   复制之后 themes/teabook/theme.css 就有两份，改了真的那份、示例页看到旧的。
 *   所以由这个脚本单向同步，并在每个文件首行写源文件 hash；
 *   `--check` 能查出「真源改了但没重新同步」。
 *
 * 用法：
 *   node themes/teabook/preview/build.js           # 同步
 *   node themes/teabook/preview/build.js --check   # 只检查，不写
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const HERE = __dirname;
const THEME = path.resolve(HERE, '..');
const ROOT = path.resolve(THEME, '..', '..');          // blogsrv/
const OUT = path.join(HERE, 'assets');

/* 顺序不能改：tokens 定义变量 → blocks 定义积木 → shell 定义外壳 →
   palettes 覆盖色系（必须在本站样式之前，也不能被本站样式盖掉）→ 最后才是主题。 */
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

/* ★ mkdir 必须在写之前：反过来时第一次在干净目录里跑会 writeFileSync ENOENT */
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

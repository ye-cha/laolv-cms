'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ROOT = path.resolve(__dirname, '..');

const SRC = [
  { src: path.join(__dirname, 'shell.js'), name: 'shell.js', dest: 'lib', gen: true },
  { src: path.join(__dirname, 'skins.js'), name: 'skins.js', dest: 'lib', gen: true },
  { src: path.join(__dirname, 'theme.js'), name: 'theme.js', dest: 'lib', gen: true },
  /* shell.css 输出时把配色选择器拼上：七站与主题包共用同一份 .pl-* 规则。 */
  {
    src: null, name: 'shell.css', dest: 'public', gen: false,
    text: () => fs.readFileSync(path.join(__dirname, 'shell.css'), 'utf8')
      + '\n' + fs.readFileSync(path.join(__dirname, 'palette-picker.css'), 'utf8'),
  },
];

const TARGETS = ['blogsrv', 'bbssrv', 'stat2', 'codesrv', 'dirsrv'];

/* 色系索引必须**烘焙进生成物**。
 *
 * 第一版让 lib/theme.js 在运行时 require('./palettes-build')，
 * 而那个模块要读 blogsrv/themes/palettes/ —— 别的容器里没有这个目录，
 * 一启动就 require 失败。构建期能读到的东西，不该留到运行期读。
 *
 * 所以：这里把 {default, items[{key,name,swatch}]} 直接写成一个 JS 字面量文件，
 * 每站一份。改色系 → 重跑 gen-shell，不需要重建镜像。 */
function palettesIndexSrc() {
  const PB = require('./palettes-build');
  const idx = PB.index();
  const slim = {
    default: idx.default || 'laolv',
    items: (idx.items || []).map(it => ({
      key: it.key, name: it.name || it.key,
      /* name_zh / name_en（2026-11-27）：原来的 name 是「墨 Ink」中英混排，
         纯英文页面上读屏会念出中文那半截。没有这两个字段的旧配置照常工作。 */
      name_zh: it.name_zh || it.name || it.key,
      name_en: it.name_en || it.name || it.key,
      desc: it.desc || '', swatch: it.swatch || [], base: !!it.base,
    })),
  };
  const src = `'use strict';\n\nmodule.exports = ${JSON.stringify(slim, null, 2)};\n`;
  const hash = crypto.createHash('sha256').update(src).digest('hex').slice(0, 12);
  return `/* AUTO-GENERATED from shared/palettes-build.js (${hash}) — 不要直接改这个文件，改 blogsrv/themes/palettes/_index.json 后跑 node shared/gen-shell.js */\n` + src;
}

const check = process.argv.includes('--check');
let bad = 0, wrote = 0, skipped = 0;

for (const site of TARGETS) {
  const base = path.join(ROOT, site);
  if (!fs.existsSync(base)) {
    if (!check) console.log(`  跳过 ${site}（目录不存在）`);
    skipped++;
    continue;
  }
  for (const f of SRC) {
    const src = f.text ? f.text() : fs.readFileSync(f.src, 'utf8');
    const hash = crypto.createHash('sha256').update(src).digest('hex').slice(0, 12);
    const header = `/* AUTO-GENERATED from shared/${f.name} (${hash}) — 不要直接改这个文件，改 shared/${f.name} 后跑 node shared/gen-shell.js */\n`;
    const out = header + src;
    const dir = path.join(base, f.dest);
    if (!fs.existsSync(dir)) { fs.mkdirSync(dir, { recursive: true }); }
    const dest = path.join(dir, f.name);

    if (check) {
      let cur = '';
      try { cur = fs.readFileSync(dest, 'utf8'); } catch (e) { /* 不存在 */ }
      if (cur !== out) {
        bad++;
        console.log(`  ✗ ${site}/${f.dest}/${f.name} 与 shared 不一致`);
      }
    } else {
      fs.writeFileSync(dest, out);
      wrote++;
    }
  }

  // 色系索引（每站一份，构建期烘焙）
  {
    const out = palettesIndexSrc();
    const dest = path.join(base, 'lib', 'palettes-index.js');
    if (check) {
      let cur = '';
      try { cur = fs.readFileSync(dest, 'utf8'); } catch (e) { /* 不存在 */ }
      if (cur !== out) { bad++; console.log(`  ✗ ${site}/lib/palettes-index.js 与色系索引不一致`); }
    } else {
      fs.writeFileSync(dest, out);
      wrote++;
    }
  }
}

if (check) {
  if (bad) {
    console.log(`\n外壳未同步：${bad} 处。执行 node shared/gen-shell.js 修复。`);
    process.exit(1);
  }
  console.log(`外壳一致（${TARGETS.length} 个服务 × ${SRC.length} 份${skipped ? `，${skipped} 个目录未创建已跳过` : ''}）`);
} else {
  console.log(`已写入 ${wrote} 个文件（${TARGETS.length} 个服务${skipped ? `，跳过 ${skipped} 个未创建的目录` : ''}）`);
}

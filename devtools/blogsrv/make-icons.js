
'use strict';
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const SRC = process.env.LOGO_SRC || path.join(ROOT, '_logo-src');
const OUT = path.join(ROOT, 'public');

const EDGE = process.env.EDGE || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';


const COPY = [
  'icon-blue.svg', 'icon-black.svg',
  'mark-blue.svg', 'mark-white.svg',
  'lockup-horizontal-ink.svg', 'lockup-horizontal-blue.svg', 'lockup-stacked-ink.svg',
  'app-icon-512.svg',
];


const RASTER = [
  ['favicon-32.svg', 32, 32, 'favicon-32.png', ''],
  ['favicon-48.svg', 48, 48, 'favicon-48.png', ''],
  ['favicon-180.svg', 180, 180, 'apple-touch-icon.png', '#1690ff'],  
  ['favicon-192.svg', 192, 192, 'icon-192.png', ''],
  ['favicon-512.svg', 512, 512, 'icon-512.png', ''],
  ['lockup-horizontal-ink.svg', 900, 420, 'logo-lockup.png', '#ffffff'],  
];

(async () => {
  if (!fs.existsSync(SRC)) {
    console.error('找不到 logo 源目录:', SRC);
    console.error('把压缩包解到 blogsrv/_logo-src/ 再跑');
    process.exit(1);
  }
  fs.mkdirSync(OUT, { recursive: true });

  
  for (const f of COPY) {
    const from = path.join(SRC, f);
    if (!fs.existsSync(from)) { console.warn('  缺', f); continue; }
    fs.copyFileSync(from, path.join(OUT, f));
  }
  console.log('SVG 已复制', COPY.length, '个（小尺寸 favicon 由 make-favicon.js 生成）');

  
  
  
  let chromium;
  try {
    ({ chromium } = require('playwright-core'));
  } catch (e) {
    ({ chromium } = require(path.join(ROOT, '..', 'stat2', 'node_modules', 'playwright-core')));
  }
  const b = await chromium.launch({ executablePath: EDGE, headless: true });
  for (const [svg, w, h, out, bg] of RASTER) {
    
    const file = fs.existsSync(path.join(SRC, svg)) ? path.join(SRC, svg) : path.join(OUT, svg);
    if (!fs.existsSync(file)) { console.warn('  缺', svg); continue; }
    const b64 = fs.readFileSync(file).toString('base64');
    const p = await (await b.newContext({
      viewport: { width: Math.max(w, 100), height: Math.max(h, 100) },
      deviceScaleFactor: 1,
    })).newPage();
    await p.setContent(`<body style="margin:0;width:${w}px;height:${h}px;overflow:hidden;background:${bg || 'transparent'}">
      <img src="data:image/svg+xml;base64,${b64}" style="width:${w}px;height:${h}px;display:block"></body>`,
      { waitUntil: 'networkidle' });
    await p.waitForTimeout(120);
    await p.screenshot({ path: path.join(OUT, out), omitBackground: !bg, clip: { x: 0, y: 0, width: w, height: h } });
    await p.close();
    console.log(`  ${svg} → ${out} (${w}×${h}${bg ? ' 背景 ' + bg : ' 透明'})`);
  }
  await b.close();

  
  const icoScript = path.join(__dirname, '_mkico.py');
  fs.writeFileSync(icoScript, `
import sys
from PIL import Image
out = sys.argv[1]
srcs = sys.argv[2:]
im = Image.open(srcs[-1]).convert('RGBA')
im.save(out, format='ICO', sizes=[(16,16),(32,32),(48,48)])
print('ico ok')
`);
  const args = [icoScript, path.join(OUT, 'favicon.ico')];
  for (const f of ['favicon-32.png']) args.push(path.join(OUT, f));
  try {
    execFileSync('python', args, { stdio: 'inherit' });
  } catch (e) {
    console.warn('  ⚠ ICO 合成失败（缺 Python/PIL？）SVG favicon 仍可用:', e.message);
  }
  fs.unlinkSync(icoScript);

  console.log('\n输出目录:', OUT);
  for (const f of fs.readdirSync(OUT).filter(x => /\.(svg|png|ico)$/.test(x)).sort()) {
    console.log('  ', f, fs.statSync(path.join(OUT, f)).size + 'B');
  }
})();

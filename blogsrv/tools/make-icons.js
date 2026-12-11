/**
 * 从 logo 套件生成站点图标资源（SVG → PNG/ICO）
 *
 * 为什么 PNG 要在这里生成而不是手放：
 *   1. favicon.ico 必须是多尺寸（16/32/48），浏览器按需挑；
 *      单尺寸 ico 在高分屏上会糊。
 *   2. apple-touch-icon 必须 180×180 且**不能透明**（iOS 会把透明填黑）。
 *   3. og:image 需要 1200×630，微信/Twitter 分享卡才好看。
 *   这些都得从同一份 SVG 渲染出来，否则品牌色会出现几套近似值。
 *
 * 跑法：node tools/make-icons.js
 * 依赖：playwright-core（devDependencies，与本机 Edge）+ 系统 Python(PIL) 合成 ico
 */
'use strict';
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const SRC = process.env.LOGO_SRC || path.join(ROOT, '_logo-src');
const OUT = path.join(ROOT, 'public');

const EDGE = process.env.EDGE || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';

// 要复制的 SVG（站内直接引用的矢量版）
const COPY = [
  'icon-blue.svg', 'icon-black.svg',
  'mark-blue.svg', 'mark-white.svg',
  'lockup-horizontal-ink.svg', 'lockup-horizontal-blue.svg', 'lockup-stacked-ink.svg',
  'app-icon-512.svg',
];

// 要渲染的 PNG：[svg, 宽, 高, 输出名, 背景(空=透明)]
const RASTER = [
  ['favicon-32.svg', 32, 32, 'favicon-32.png', ''],
  ['favicon-48.svg', 48, 48, 'favicon-48.png', ''],
  ['favicon-180.svg', 180, 180, 'apple-touch-icon.png', '#1690ff'],  // iOS 不吃透明
  ['favicon-192.svg', 192, 192, 'icon-192.png', ''],
  ['favicon-512.svg', 512, 512, 'icon-512.png', ''],
  ['lockup-horizontal-ink.svg', 900, 420, 'logo-lockup.png', '#ffffff'],  // 邮件/分享用
];

(async () => {
  if (!fs.existsSync(SRC)) {
    console.error('找不到 logo 源目录:', SRC);
    console.error('把压缩包解到 blogsrv/_logo-src/ 再跑');
    process.exit(1);
  }
  fs.mkdirSync(OUT, { recursive: true });

  // 1) 复制 SVG
  for (const f of COPY) {
    const from = path.join(SRC, f);
    if (!fs.existsSync(from)) { console.warn('  缺', f); continue; }
    fs.copyFileSync(from, path.join(OUT, f));
  }
  console.log('SVG 已复制', COPY.length, '个（小尺寸 favicon 由 make-favicon.js 生成）');

  // 2) 渲染 PNG
  // playwright-core 装在兄弟项目 stat2 的 node_modules 里（那是唯一装了它的地方）
  // 找不到就直接指过去，避免为了生成几个图标再装一遍
  let chromium;
  try {
    ({ chromium } = require('playwright-core'));
  } catch (e) {
    ({ chromium } = require(path.join(ROOT, '..', 'stat2', 'node_modules', 'playwright-core')));
  }
  const b = await chromium.launch({ executablePath: EDGE, headless: true });
  for (const [svg, w, h, out, bg] of RASTER) {
    // favicon-*.svg 在 public/（由 make-favicon.js 生成），其余在 _logo-src/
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

  // 3) 合成多尺寸 favicon.ico（浏览器按需挑 16/32/48）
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

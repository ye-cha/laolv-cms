'use strict';
/**
 * 精细探测：把指定选择器的"视觉参数全集"打出来（含四边 padding/margin、各角圆角、颜色）
 * 只读。用于照着别的站点做设计时取真实参数，不靠目测。
 * 用法: node tools/probe2.js <url> <sel1,sel2> [width]
 */
const path = require('path');
const { chromium } = require(path.join(__dirname, '..', '..', 'stat2', 'node_modules', 'playwright-core'));
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';

(async () => {
  const url = process.argv[2];
  const sels = (process.argv[3] || 'body').split(',');
  const width = +(process.argv[4] || 1440);
  const browser = await chromium.launch({ executablePath: EDGE, headless: true });
  const ctx = await browser.newContext({ viewport: { width, height: 900 }, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 45000 });
  await page.waitForTimeout(1000);
  const out = await page.evaluate((sels) => {
    return sels.map(s => {
      const el = document.querySelector(s);
      if (!el) return { sel: s, missing: true };
      const cs = getComputedStyle(el);
      const b = el.getBoundingClientRect();
      return {
        sel: s,
        rect: [Math.round(b.x), Math.round(b.y), Math.round(b.width), Math.round(b.height)].join(','),
        font: `${cs.fontSize}/${cs.lineHeight} ${cs.fontWeight}`,
        color: cs.color,
        bg: cs.backgroundColor,
        bgImg: cs.backgroundImage === 'none' ? '' : cs.backgroundImage.slice(0, 120),
        pad: [cs.paddingTop, cs.paddingRight, cs.paddingBottom, cs.paddingLeft].map(v => parseFloat(v)).join(' '),
        mar: [cs.marginTop, cs.marginRight, cs.marginBottom, cs.marginLeft].map(v => parseFloat(v)).join(' '),
        radius: cs.borderRadius,
        border: cs.borderWidth + ' ' + cs.borderColor,
        shadow: cs.boxShadow === 'none' ? '' : cs.boxShadow.slice(0, 90),
        gap: cs.gap,
        ls: cs.letterSpacing,
      };
    });
  }, sels);
  for (const x of out) {
    if (x.missing) { console.log(x.sel.padEnd(28), 'MISSING'); continue; }
    console.log(x.sel.padEnd(28), 'rect=' + x.rect);
    console.log(' '.repeat(28), `font=${x.font} ls=${x.ls}`);
    console.log(' '.repeat(28), `color=${x.color} bg=${x.bg}`, x.bgImg ? `img=${x.bgImg}` : '');
    console.log(' '.repeat(28), `pad=${x.pad} mar=${x.mar} radius=${x.radius} gap=${x.gap}`);
    console.log(' '.repeat(28), `border=${x.border}`, x.shadow ? `shadow=${x.shadow}` : '');
    console.log();
  }
  await browser.close();
})().catch(e => { console.error(e.message); process.exit(1); });

'use strict';
/**
 * 计算样式探针：把指定选择器的关键几何/样式打出来。
 * 只读，不改任何东西。用于"照着别人的版式做"时取真实参数。
 * 用法: node tools/probe.js <url> <sel1,sel2,...> [width]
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
  await page.waitForTimeout(900);
  const out = await page.evaluate((sels) => {
    const keys = ['display', 'position', 'width', 'maxWidth', 'height', 'margin', 'padding',
      'borderRadius', 'backgroundColor', 'backdropFilter', 'border', 'gap',
      'fontSize', 'fontWeight', 'lineHeight', 'letterSpacing', 'color', 'overflowY', 'boxShadow', 'color'];
    return sels.map(s => {
      const el = document.querySelector(s);
      if (!el) return { sel: s, missing: true };
      const cs = getComputedStyle(el);
      const b = el.getBoundingClientRect();
      const o = { sel: s, rect: { x: Math.round(b.x), w: Math.round(b.width), h: Math.round(b.height) } };
      for (const k of keys) { const v = cs[k]; if (v && v !== 'none' && v !== 'normal' && v !== 'auto' && v !== '0px') o[k] = v; }
      return o;
    });
  }, sels);
  console.log(JSON.stringify(out, null, 1));
  await browser.close();
})().catch(e => { console.error(e.message); process.exit(1); });

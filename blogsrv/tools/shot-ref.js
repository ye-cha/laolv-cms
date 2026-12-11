'use strict';
/**
 * 参考站与本站的桌面/手机截图 + 关键布局度量
 *
 * 用途：改宽度/改区块表现前先量真实值，不靠目测。
 *   node tools/shot-ref.js <url> [tag] [width]
 * 度量输出：容器宽、主列宽、侧栏宽、左右留白、内容区实际 X 起止。
 */
const path = require('path');
const fs = require('fs');
const { chromium } = require(path.join(__dirname, '..', '..', 'stat2', 'node_modules', 'playwright-core'));

const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const OUT = path.join(__dirname, '..', '..', 'tmp', 'shots');

(async () => {
  const url = process.argv[2];
  const tag = process.argv[3] || 'ref';
  const widths = (process.argv[4] || '1440').split(',');
  if (!url) { console.error('用法: node tools/shot-ref.js <url> [tag] [width]'); process.exit(1); }
  fs.mkdirSync(OUT, { recursive: true });

  const browser = await chromium.launch({ executablePath: EDGE, headless: true });
  for (const w of widths) {
    const ctx = await browser.newContext({
      viewport: { width: +w, height: 900 },
      deviceScaleFactor: 1,
      userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
    });
    const page = await ctx.newPage();
    try {
      await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 45000 });
      await page.waitForTimeout(1200);
    } catch (e) {
      console.log(`[${tag}@${w}] 打开失败: ${e.message}`);
    }
    const m = await page.evaluate(() => {
      const r = (el) => { if (!el) return null; const b = el.getBoundingClientRect(); return { x: Math.round(b.x), w: Math.round(b.width), h: Math.round(b.height) }; };
      const cs = (el, p) => el ? getComputedStyle(el)[p] : null;
      // 找一个"内容主体"：宽度最大的直接子块
      const pick = (sels) => sels.map(s => document.querySelector(s)).filter(Boolean)[0];
      const mainEl = pick(['.article-wrap', '.content-area', '.container', '.wrap', 'main', '.shell']);
      return {
        docW: document.documentElement.clientWidth,
        scrollbar: window.innerWidth - document.documentElement.clientWidth,
        bodyBg: cs(document.body, 'backgroundColor'),
        main: mainEl ? { sel: mainEl.className || mainEl.tagName, ...r(mainEl), maxW: cs(mainEl, 'maxWidth'), pad: cs(mainEl, 'paddingLeft') } : null,
        probe: ['.article', '.article-content', '.post', 'article', '.main', '.sidebar', 'aside', '.toc', '.article-wrap', '.container > *'].map(s => {
          const el = document.querySelector(s);
          return el ? `${s} → x=${Math.round(el.getBoundingClientRect().x)} w=${Math.round(el.getBoundingClientRect().width)}` : `${s} → -`;
        }),
      };
    });
    console.log(`\n===== ${tag} @${w} =====`);
    console.log(JSON.stringify(m, null, 1));
    const file = path.join(OUT, `${tag}-${w}.png`);
    await page.screenshot({ path: file, fullPage: false });
    console.log('shot →', file);
    await ctx.close();
  }
  await browser.close();
})().catch(e => { console.error(e); process.exit(1); });

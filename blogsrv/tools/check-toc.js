'use strict';
/**
 * 目录高亮 + 滚动条的实测校验
 *
 * 查三件事（都是这轮改动直接相关的）：
 *   1. 左栏目录里是否真的出现了 .on（高亮是不是在"看得见的那一份"上）
 *   2. 滚动到文章中部后，当前项会不会跟着换
 *   3. 页面上还有没有可见的滚动条（内部容器 scrollbar-width 是否为 none）
 *
 * 用法: node tools/check-toc.js [baseUrl]
 */
const path = require('path');
const { chromium } = require(path.join(__dirname, '..', '..', 'stat2', 'node_modules', 'playwright-core'));
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';

(async () => {
  const base = process.argv[2] || 'http://127.0.0.1:3500';
  const browser = await chromium.launch({ executablePath: EDGE, headless: true });
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();

  // 找一篇有目录的文章（≥2 个 h2）
  await page.goto(base + '/', { waitUntil: 'domcontentloaded', timeout: 30000 });
  const hrefs = await page.evaluate(() =>
    [...document.querySelectorAll('.post h2 a')].slice(0, 8).map(a => a.getAttribute('href')));
  let url = '';
  for (const h of hrefs) {
    await page.goto(base + h, { waitUntil: 'domcontentloaded' });
    const n = await page.evaluate(() => document.querySelectorAll('.toc-list a').length);
    if (n >= 2) { url = base + h; break; }
  }
  if (!url) { console.log('没找到带目录的文章'); await browser.close(); process.exit(1); }
  console.log('文章:', url);

  await page.goto(url, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(600);

  // 1. 结构：左栏里有目录吗
  const struct = await page.evaluate(() => {
    const tocInLeft = !!document.querySelector('.side.side-l > .toc');
    const tocInRight = !!document.querySelector('.article-side > .toc');
    const items = document.querySelectorAll('.side.side-l .toc-list a').length;
    return { tocInLeft, tocInRight, items };
  });
  console.log('左栏有目录:', struct.tocInLeft, '| 右栏还有目录:', struct.tocInRight, '| 条目:', struct.items);

  // 2. 高亮：滚到中部，看左栏（可见那份）是否有 .on
  const mid = await page.evaluate(() => {
    const h2s = [...document.querySelectorAll('.article-content h2')];
    if (h2s.length < 2) return 0;
    const t = h2s[Math.min(2, h2s.length - 1)].getBoundingClientRect().top + window.scrollY;
    window.scrollTo(0, Math.max(0, t - 120));
    return h2s.length;
  });
  await page.waitForTimeout(700);

  const hi = await page.evaluate(() => {
    const leftOn = document.querySelectorAll('.side.side-l .toc-list a.on');
    const vis = leftOn.length ? getComputedStyle(leftOn[0]) : null;
    return {
      leftOnCount: leftOn.length,
      text: leftOn[0] ? leftOn[0].textContent.trim().slice(0, 20) : '',
      color: vis ? vis.color : '',
      weight: vis ? vis.fontWeight : '',
      bg: vis ? vis.backgroundColor : '',
      borderL: vis ? vis.borderLeftColor + ' ' + vis.borderLeftWidth : '',
      // 隐藏的折叠版也应有 .on（同步）
      mobileOn: document.querySelectorAll('.toc-m .toc-list a.on').length,
    };
  });
  console.log('滚动后左栏高亮条数:', hi.leftOnCount, '| 文字:', hi.text);
  console.log('  当前项样式: color=' + hi.color, 'weight=' + hi.weight, 'bg=' + hi.bg, 'border=' + hi.borderL);
  console.log('  折叠版同步高亮:', hi.mobileOn);

  // 3. 滚动条：内部容器是否已隐藏
  const sb = await page.evaluate(() => {
    const out = [];
    for (const sel of ['html', '.side', '.article-side', '.toc']) {
      const el = document.querySelector(sel);
      if (!el) { out.push([sel, '不存在']); continue; }
      const cs = getComputedStyle(el);
      out.push([sel, cs.scrollbarWidth, `${el.scrollHeight}>${el.clientHeight}`,
        cs.overflowY]);
    }
    return out;
  });
  console.log('\n滚动条设置（scrollbar-width / 内容高>可视高 / overflow-y）:');
  for (const r of sb) console.log('  ' + r[0].padEnd(14), r.slice(1).join('  '));

  // 4. 三栏宽度
  const geo = await page.evaluate(() => {
    const g = s => { const e = document.querySelector(s); if (!e) return null; const b = e.getBoundingClientRect(); return { x: Math.round(b.x), w: Math.round(b.width) }; };
    return { wrap: g('.article-wrap'), left: g('.article-wrap > .side-l'), art: g('.article'), inner: g('.article-inner'), right: g('.article-side') };
  });
  console.log('\n几何:', JSON.stringify(geo));

  await page.screenshot({ path: path.join(__dirname, '..', '..', 'tmp', 'shots', 'toc-check.png') });
  await browser.close();
})().catch(e => { console.error(e); process.exit(1); });

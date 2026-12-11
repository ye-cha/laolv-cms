'use strict';
/**
 * 对比度实测：拿浏览器算出来的**实际前景色 + 实际背景色**（逐层往上找不透明底）
 * 算 WCAG 对比度，不靠"白底"假设。
 *
 * 为什么会栽：改造前 --ink3 #737c87 按白底算 4.23 勉强过，
 * 但实际底色是 #f7f8fa，只有 3.98 —— 不达标。颜色必须按真实底色算。
 *
 * 用法: node tools/contrast.js [baseUrl]
 */
const path = require('path');
const { chromium } = require(path.join(__dirname, '..', '..', 'stat2', 'node_modules', 'playwright-core'));
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';

/** 找元素所在位置的"有效底色"：从自身往上，遇到 alpha=1 的背景就停 */
const FIND_BG = `
function parseRGB(s) {
  const m = /rgba?\\(([^)]+)\\)/.exec(s || '');
  if (!m) return null;
  const p = m[1].split(/[,/\\s]+/).filter(Boolean).map(Number);
  return { r: p[0], g: p[1], b: p[2], a: p.length > 3 ? p[3] : 1 };
}
function blend(top, bot) {
  if (top.a >= 1) return top;
  const a = top.a;
  return {
    r: top.r * a + bot.r * (1 - a),
    g: top.g * a + bot.g * (1 - a),
    b: top.b * a + bot.b * (1 - a),
    a: 1,
  };
}
function effBg(el) {
  let cur = el, acc = null;
  while (cur) {
    const cs = getComputedStyle(cur);
    const c = parseRGB(cs.backgroundColor);
    if (c && c.a > 0) acc = acc ? blend(c, acc) : c;
    if (acc && acc.a >= 1) return acc;
    cur = cur.parentElement;
  }
  return acc || { r: 255, g: 255, b: 255, a: 1 };
}
function lum(c) {
  const f = v => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); };
  return 0.2126 * f(c.r) + 0.7152 * f(c.g) + 0.0722 * f(c.b);
}
function ratio(fg, bg) {
  const a = lum(fg), b = lum(bg);
  const hi = Math.max(a, b), lo = Math.min(a, b);
  return (hi + 0.05) / (lo + 0.05);
}
`;

(async () => {
  const base = process.argv[2] || 'http://127.0.0.1:3500';
  const browser = await chromium.launch({ executablePath: EDGE, headless: true });
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();

  // 找到一篇文章
  await page.goto(base + '/', { waitUntil: 'domcontentloaded', timeout: 30000 });
  const post = await page.evaluate(() => {
    const a = document.querySelector('.post h2 a');
    return a ? a.getAttribute('href') : '';
  });

  const targets = [
    ['/', [
      'body', '.page-head h1', '.page-head p', '.post h2 a', '.post-excerpt', '.post-meta',
      '.chip', '.post-no', '.read-more', '.side-sec-t', '.side-list a', '.side-list .n',
      '.side-nav-i', '.tag', '.side-bio', '.brand-word', '.btn-login', '.pager a',
    ]],
    [post || '/lightvela.html', [
      'body', '.art-head h1', '.art-meta', '.article-content p', '.article-content h2',
      '.article-content h3', '.article-content strong', '.article-content a',
      '.toc-title', '.toc-list a', '.art-tags-k',
    ]],
  ];

  let fail = 0, warn = 0;
  for (const [p, sels] of targets) {
    await page.goto(base + p, { waitUntil: 'domcontentloaded', timeout: 30000 });
    await page.waitForTimeout(250);
    const rows = await page.evaluate(({ sels, helpers }) => {
      eval(helpers);
      const out = [];
      for (const s of sels) {
        const el = document.querySelector(s);
        if (!el) { out.push({ sel: s, miss: true }); continue; }
        const cs = getComputedStyle(el);
        const fg = parseRGB(cs.color);
        const bg = effBg(el);
        const size = parseFloat(cs.fontSize);
        const weight = Number(cs.fontWeight) || 400;
        // WCAG "大字号" = ≥24px，或 ≥18.66px 且 bold
        const large = size >= 24 || (size >= 18.66 && weight >= 700);
        const need = large ? 3 : 4.5;
        // 渐变底读不到 → 标记出来人工确认（不能默认合格）
        out.push({
          sel: s,
          r: Math.round(ratio(fg, bg) * 100) / 100,
          need,
          size: Math.round(size * 10) / 10,
          weight,
          fg: `rgb(${Math.round(fg.r)},${Math.round(fg.g)},${Math.round(fg.b)})`,
          bg: `rgb(${Math.round(bg.r)},${Math.round(bg.g)},${Math.round(bg.b)})`,
          grad: cs.backgroundImage !== 'none' && cs.backgroundImage.includes('gradient'),
        });
      }
      return out;
    }, { sels, helpers: FIND_BG });

    console.log(`\n===== ${p} =====`);
    for (const x of rows) {
      if (x.miss) { console.log(`  -    ${x.sel}（页面没有这个元素）`); continue; }
      const ok = x.r >= x.need;
      if (!ok) fail++; else if (x.r < x.need + 0.6) warn++;
      console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${x.sel.padEnd(26)} ${String(x.r).padStart(5)}:1 ` +
        `(需≥${x.need}) ${x.size}px/${x.weight} ${x.fg} on ${x.bg}${x.grad ? ' ←渐变底' : ''}`);
    }
  }

  await browser.close();
  console.log(`\nFAIL ${fail} · 临界 ${warn}`);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });

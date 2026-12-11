'use strict';
/**
 * 布局体检：改宽度/改分栏之后必跑
 *
 * 检查四件事（都是踩过的坑）：
 *   1. 容器是否按 --wrap 生效、左右留白是否对称
 *   2. 两栏是否重叠（rect 相交），正文是否被侧栏压住
 *   3. 是否横向溢出（320/390 最容易）
 *   4. 触摸目标（链接/按钮）是否 < 40px（手机上点不到）
 *
 * 用法: node tools/layout-check.js [baseUrl] [widths]
 */
const path = require('path');
const { chromium } = require(path.join(__dirname, '..', '..', 'stat2', 'node_modules', 'playwright-core'));
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';

const PAGES = ['/', '/tag/', '/category/', '/archives/'];

(async () => {
  const base = process.argv[2] || 'http://127.0.0.1:3500';
  const widths = (process.argv[3] || '1440,1280,1080,860,640,390,320').split(',').map(Number);

  const browser = await chromium.launch({ executablePath: EDGE, headless: true });

  // 自动取一篇真文章（不写死 slug，数据换了脚本还能用）
  let firstPost = '';
  {
    const c = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const p = await c.newPage();
    await p.goto(base + '/', { waitUntil: 'domcontentloaded', timeout: 30000 });
    firstPost = await p.evaluate(() => {
      const a = document.querySelector('.post h2 a') || document.querySelector('a[href$=".html"]');
      return a ? a.getAttribute('href') : '';
    });
    await c.close();
  }
  const pages = firstPost ? PAGES.concat([firstPost]) : PAGES;
  let fail = 0;

  for (const w of widths) {
    const ctx = await browser.newContext({ viewport: { width: w, height: 900 }, deviceScaleFactor: 1 });
    const page = await ctx.newPage();
    for (const p of pages) {
      const url = base + p;
      let r;
      try {
        await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 30000 });
        await page.waitForTimeout(300);
        r = await page.evaluate((vw) => {
          const R = (el) => { const b = el.getBoundingClientRect(); return { x: b.x, y: b.y, w: b.width, h: b.height }; };
          const q = s => document.querySelector(s);
          const wrap = q('.wrap'), main = q('.wrap > .main'), side = q('.wrap > .side');
          const out = { docW: document.documentElement.clientWidth, scrollW: document.documentElement.scrollWidth, hits: [] };
          if (wrap) {
            const b = R(wrap);
            out.wrap = { x: Math.round(b.x), w: Math.round(b.w), left: Math.round(b.x), right: Math.round(out.docW - b.x - b.w) };
          }
          if (main) out.main = Math.round(R(main).w);
          if (side) out.side = Math.round(R(side).w);
          const panel = q(".side-panel"); if (panel) out.panel = Math.round(R(panel).w);
          // 两栏是否重叠
          if (main && side) {
            const a = R(main), b = R(side);
            if (a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h) {
              out.hits.push('主列与侧栏重叠');
            }
            out.gap = Math.round(b.x - (a.x + a.w));
          }
          // 横向溢出
          if (out.scrollW > out.docW + 1) out.hits.push(`横向溢出 ${out.scrollW - out.docW}px`);
          // 触摸目标只在小屏检查（桌面 26px 的 chip 是正常的）
          if (vw <= 860) {
            const small = [];
            for (const el of document.querySelectorAll('.side-nav-i, .side-list a, .pager a, .btn-login, .icon-btn, .m-nav > summary')) {
              const b = el.getBoundingClientRect();
              if (b.width === 0) continue;
              if (b.height < 40) small.push(`${el.className.split(' ')[0]}:${Math.round(b.height)}`);
            }
            if (small.length) out.hits.push('矮目标 ' + [...new Set(small)].slice(0, 5).join(','));
          }
          const hd = q('.hd');
          if (hd) out.headH = Math.round(R(hd).h);
          // 文章页：正文与目录必须并排且不重叠（目录塞进正文里是踩过的坑）
          const art = q('.article'), toc = q('.toc');
          if (art && toc && getComputedStyle(toc).display !== 'none') {
            const a = R(art), t = R(toc);
            if (a.x < t.x + t.w && t.x < a.x + a.w && a.y < t.y + t.h && t.y < a.y + a.h) {
              out.hits.push('正文与目录重叠');
            }
            out.art = Math.round(a.w); out.toc = Math.round(t.w);
            out.artGap = Math.round(t.x - (a.x + a.w));
          }
          return out;
        }, w);
      } catch (e) {
        r = { hits: ['打开失败: ' + e.message.split('\n')[0]] };
      }
      const bad = r.hits && r.hits.length;
      if (bad) fail++;
      console.log(`${bad ? 'FAIL' : ' ok '} ${String(w).padStart(4)} ${p.padEnd(12)} ` +
        `wrap=${r.wrap ? r.wrap.w + '(L' + r.wrap.left + '/R' + r.wrap.right + ')' : '-'} ` +
        `main=${r.main || '-'} side=${r.side || '-'} gap=${r.gap ?? '-'}` +
        (r.art ? ` art=${r.art} toc=${r.toc} artGap=${r.artGap}` : '') +
        (bad ? '  ← ' + r.hits.join('; ') : ''));
    }
    await ctx.close();
  }
  await browser.close();
  console.log(fail ? `\n${fail} 项不合格` : '\n全部通过');
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });

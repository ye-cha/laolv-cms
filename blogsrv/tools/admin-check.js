/**
 * 后台布局体检
 *
 * 和 layout-check.js 分开：前台查的是"正文与目录间距"这类阅读体验，
 * 后台要查的是"菜单能不能点中、表单会不会溢出、对比度够不够"。
 *
 * 用法: node tools/admin-check.js [base] [宽度,逗号分隔]
 */
const path = require('path');
const { chromium } = require(path.join(__dirname, '..', '..', 'stat2', 'node_modules', 'playwright-core'));

const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const BASE = process.argv[2] || 'http://127.0.0.1:3500';
const WIDTHS = (process.argv[3] || '1440,1280,1180,900,760,390').split(',').map(Number);
const PAGES = ['/admin', '/admin/posts', '/admin/posts/new', '/admin/media', '/admin/settings'];

(async () => {
  const browser = await chromium.launch({ executablePath: EDGE, headless: true });
  let fail = 0, warn = 0;

  for (const w of WIDTHS) {
    const ctx = await browser.newContext({ viewport: { width: w, height: 900 } });
    // 走博客自己的登录页（与真人操作一致：表单 POST → 302 → Set-Cookie）
    const lr = await ctx.request.post(BASE + '/login', {
      form: { username: process.env.ADMIN_USER || 'laolv', password: process.env.ADMIN_PW || 'test12345' },
      maxRedirects: 0,
    });
    if (lr.status() !== 302) { console.log('登录失败 HTTP ' + lr.status() + '，跳过'); break; }
    const page = await ctx.newPage();

    for (const p of PAGES) {
      await page.goto(BASE + p, { waitUntil: 'domcontentloaded' });
      await page.waitForTimeout(260);

      const r = await page.evaluate(() => {
        const R = el => { const b = el.getBoundingClientRect(); return { x: b.x, y: b.y, w: b.width, h: b.height }; };
        const q = s => document.querySelector(s);
        const out = { hits: [], notes: [] };
        const dw = document.documentElement.clientWidth;

        const menu = q('.amenu'), bar = q('.abar'), main = q('.amain');
        if (bar) out.barH = Math.round(R(bar).h);
        if (menu && menu.offsetParent !== null) {
          out.menuW = Math.round(R(menu).w);
          out.menuSticky = getComputedStyle(menu).position;
        }
        if (main) {
          out.mainW = Math.round(R(main).w);
          out.mainPad = getComputedStyle(main).padding;
        }

        // 横向溢出
        const ovf = document.documentElement.scrollWidth - dw;
        if (ovf > 1) out.hits.push(`横向溢出 ${ovf}px`);

        // 菜单项触摸目标
        const small = [];
        for (const el of document.querySelectorAll('.am-i, .am-sub a, .abtn, .atab')) {
          const b = el.getBoundingClientRect();
          if (b.width === 0 || b.height === 0) continue;
          if (b.height < 26) small.push(`${el.className.split(' ')[0]}:${Math.round(b.height)}`);
        }
        if (small.length) out.hits.push('矮目标 ' + [...new Set(small)].slice(0, 4).join(','));

        // 表单元素是否超出所在卡片
        for (const card of document.querySelectorAll('.acard')) {
          const cb = card.getBoundingClientRect();
          for (const inp of card.querySelectorAll('input, select, textarea')) {
            const ib = inp.getBoundingClientRect();
            if (ib.width === 0) continue;
            if (ib.right > cb.right + 2) {
              out.hits.push(`表单溢出卡片 ${Math.round(ib.right - cb.right)}px`);
              break;
            }
          }
        }

        // 对比度：正文与次要文字（按实际底色算，不假设白底）
        function parse(s) {
          const m = /rgba?\(([^)]+)\)/.exec(s);
          if (!m) return null;
          const p = m[1].split(/[,\s/]+/).filter(Boolean).map(Number);
          return { r: p[0], g: p[1], b: p[2], a: p.length > 3 ? p[3] : 1 };
        }
        function bgOf(el) {
          let cur = el;
          while (cur && cur.nodeType === 1) {
            const c = parse(getComputedStyle(cur).backgroundColor);
            if (c && c.a > 0.9) return c;
            cur = cur.parentElement;
          }
          return { r: 255, g: 255, b: 255 };
        }
        function lum(c) {
          const f = v => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); };
          return 0.2126 * f(c.r) + 0.7152 * f(c.g) + 0.0722 * f(c.b);
        }
        const ratio = (a, b) => {
          const x = lum(a), y = lum(b);
          return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
        };
        const worst = [];
        for (const sel of ['.ah1', '.amuted', '.atable th', '.atab', '.am-i span', '.afield label', '.acard-h h2', '.ahint']) {
          for (const el of document.querySelectorAll(sel)) {
            const b = el.getBoundingClientRect();
            if (b.width === 0 || !el.textContent.trim()) continue;
            const fg = parse(getComputedStyle(el).color);
            if (!fg) continue;
            const rr = ratio(fg, bgOf(el));
            const fs = parseFloat(getComputedStyle(el).fontSize);
            const need = (fs >= 18.66 || (fs >= 14 && getComputedStyle(el).fontWeight >= 700)) ? 3 : 4.5;
            if (rr < need) worst.push(`${sel} ${rr.toFixed(2)}<${need}`);
            break;   // 每类只取第一个，避免同一个问题报几百遍
          }
        }
        if (worst.length) out.hits.push('对比度 ' + worst.join(' '));

        return out;
      });

      const bad = r.hits.length > 0;
      if (bad) fail++; else warn += 0;
      const tag = bad ? 'FAIL' : ' OK ';
      console.log(`${String(w).padStart(5)} ${p.padEnd(20)} ${tag}  bar=${r.barH || '-'} menu=${r.menuW || '-'} main=${r.mainW || '-'}` +
        (bad ? '  ← ' + r.hits.join('; ') : ''));
    }
    await ctx.close();
  }

  await browser.close();
  console.log('\n' + (fail ? `✗ ${fail} 项不合格` : '✓ 全部通过'));
  process.exit(fail ? 1 : 0);
})();

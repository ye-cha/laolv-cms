'use strict';
/**
 * 侧栏验收：在常见笔记本分辨率下打开后台，量三件事
 *   ① 菜单一屏能不能放下（scrollHeight vs clientHeight）
 *   ② 滚动条是否真的不显示（scrollbar 宽度）
 *   ③ 截图存一份，肉眼确认没有上下拖动条
 *
 * 用法：node tools/check-sidebar.js [账号] [密码]
 * 前置：本地后台在 3300 跑着（PORT=3300 node server.js）
 */
const { chromium } = require('playwright-core');
const path = require('path');

const EDGE = process.env.EDGE || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const BASE = process.env.BASE || 'http://127.0.0.1:3300';
const USER = process.argv[2] || 'laolv@local';
const PASS = process.argv[3] || 'password123';

async function main() {
  const browser = await chromium.launch({ executablePath: EDGE, headless: true });
  const page = await browser.newPage({ viewport: { width: 1366, height: 768 } });

  // 登录
  const r = await page.request.post(BASE + '/api/login', {
    data: { email: USER, pw: PASS },
  });
  if (!r.ok()) throw new Error('登录失败：' + r.status());

  const sizes = [
    [1366, 768, '笔记本 1366×768'],
    [1440, 900, 'MacBook 1440×900'],
    [1920, 1080, '台式 1920×1080'],
  ];
  const out = [];
  for (const [w, h, label] of sizes) {
    await page.setViewportSize({ width: w, height: h });
    await page.goto(BASE + '/admin?p=overview', { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(400);
    const m = await page.evaluate(() => {
      const el = document.querySelector('.ms-side');
      const cs = getComputedStyle(el);
      // offsetWidth - clientWidth 里含左右 border（1px），要减掉才是真正的滚动条占位
      const bl = parseFloat(cs.borderLeftWidth) || 0;
      const br = parseFloat(cs.borderRightWidth) || 0;
      const sbw = Math.round(el.offsetWidth - el.clientWidth - bl - br);
      // 数一下菜单总高，和可用高度比
      const nav = el.querySelector('.ms-nav');
      return {
        clientH: el.clientHeight,
        scrollH: el.scrollHeight,
        overflow: el.scrollHeight - el.clientHeight,
        scrollbarWidth: sbw,
        overflowY: cs.overflowY,
        scrollbarWidthCss: cs.scrollbarWidth || '',
        navH: nav ? nav.scrollHeight : 0,
        rows: el.querySelectorAll('.ms-nav a, .ms-nav-t').length,
      };
    });
    const fits = m.overflow <= 0;
    out.push(`  ${label}: 菜单 ${m.rows} 行 / 内容高 ${m.scrollH}px / 可视 ${m.clientH}px / ` +
      `溢出 ${m.overflow}px / 滚动条宽 ${m.scrollbarWidth}px${fits ? ' · 一屏放得下' : ' · 需要滚动（滚动条已隐藏）'}`);
    if (m.scrollbarWidth > 0) out.push('    ✗ 滚动条仍占位（应该为 0）');
    await page.screenshot({ path: path.join(__dirname, '..', `_sb-${w}.png`) });
  }

  // 打开一个分组，确认展开后仍然能滚到最底下（"能拖动"）
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.goto(BASE + '/admin?p=src-ai', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(300);
  const deep = await page.evaluate(() => {
    const el = document.querySelector('.ms-side');
    el.scrollTop = 99999;
    const bottom = el.scrollTop + el.clientHeight >= el.scrollHeight - 1;
    const lastItem = el.querySelector('.ms-side-foot');
    return { bottom, scrollTop: el.scrollTop, footVisible: lastItem ? lastItem.getBoundingClientRect().bottom <= window.innerHeight + 1 : false };
  });
  out.push(`  展开分组后滚到底: ${deep.bottom ? '可以滚到页脚' : '滚不到底'}`);

  await browser.close();
  console.log(out.join('\n'));
  if (out.some(l => l.includes('✗'))) process.exitCode = 1;
}

main().catch(e => { console.error('FAIL', e.message); process.exit(1); });

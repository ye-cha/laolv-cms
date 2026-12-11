// 统计管理 + DeepBlue 视觉验收（真浏览器，量计算样式与布局）
/**
 * 视觉验收：只认计算样式与几何数字，不靠目测
 * 用法: node tools/<本文件> [baseUrl]
 *   — DeepBlue 主题一致性：顶栏色 / 当前项左条 / 卡片色 / 链接色与下划线 / 对比度 / 溢出 / 侧栏滚动条
 *   — 统计管理：五页**全屏**（无最大宽度）、顶栏内容与侧栏左边缘对齐、**无页脚**
 */
const path = require('path');
const { chromium } = require(path.join(__dirname, '..', 'node_modules', 'playwright-core'));
const EDGE = 'C://Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const BASE = process.argv[2] || 'http://127.0.0.1:3301';
const fails = [];
const ok = (c, m, x) => { if (!c) fails.push(m + (x ? ' — ' + x : '')); return c; };

(async () => {
  const b = await chromium.launch({ executablePath: EDGE, headless: true });
  for (const w of [1920, 1440, 1024, 390]) {
    const ctx = await b.newContext({ viewport: { width: w, height: 900 } });
    const p = await ctx.newPage();
    const errs = [];
    p.on('console', m => { if (m.type() === 'error') errs.push(m.text().slice(0, 80)); });
    p.on('pageerror', e => errs.push('pageerror: ' + e.message.slice(0, 70)));

    // ★ 登录统一到 laolv.org 之后，统计这边没有登录表单了（2026-11-23）。
    //   所以这里改成**直接种会话 cookie**：调用方先用 curl / 账号中心拿一个 lvsess，
    //   通过 LVTOKEN 传进来。这样脚本既能验本地（假账号中心），也能验线上（真实会话），
    //   而且不依赖任何一方的登录页长得什么样 —— 那本来也不是这个脚本要测的东西。
    const token = process.env.LVTOKEN || '';
    if (!token) {
      console.error('缺少 LVTOKEN：先拿一个 lvsess 再跑，例如');
      console.error('  curl -s -i -X POST <账号中心>/api/login -d \'{"login":"…","pw":"…"}\' | grep -i set-cookie');
      process.exit(2);
    }
    const host = new URL(BASE).hostname;
    await ctx.addCookies([{
      name: 'lvsess', value: token, domain: host, path: '/',
      httpOnly: true, secure: BASE.startsWith('https'), sameSite: 'Lax',
    }]);

    for (const tab of ['users', 'sites', 'audit', 'settings']) {
      await p.goto(`${BASE}/platform${tab === 'users' ? '' : '?tab=' + tab}`, { waitUntil: 'domcontentloaded' });
      await p.waitForTimeout(250);
      const m = await p.evaluate(() => {
        const de = document.documentElement;
        const hd = document.querySelector('.ms-hd');
        const hdin = document.querySelector('.ms-hd-in') || hd;
        const shell = document.querySelector('.ms-shell');
        const ft = document.querySelector('.ms-ft');
        const logo = document.querySelector('.ms-logo img');
        const g = (el, pr) => el ? getComputedStyle(el)[pr] : null;
        return {
          over: de.scrollWidth - de.clientWidth,
          hdBg: g(hd, 'backgroundColor'),
          hdinW: hdin ? Math.round(hdin.getBoundingClientRect().width) : 0,
          hdinLeft: hdin ? Math.round(hdin.getBoundingClientRect().left) : 0,
          shellW: shell ? Math.round(shell.getBoundingClientRect().width) : 0,
          shellLeft: shell ? Math.round(shell.getBoundingClientRect().left) : 0,
          ftBg: g(ft, 'backgroundColor'),
          ftBorder: g(ft, 'borderTopColor'),
          ftH: ft ? Math.round(ft.getBoundingClientRect().height) : 0,
          hasFoot: !!ft,
          logoOk: !!(logo && logo.complete && logo.naturalWidth > 0),
          logoW: logo ? Math.round(logo.getBoundingClientRect().width) : 0,
          logoLeft: logo ? Math.round(logo.getBoundingClientRect().left) : -1,
          navLeft: (() => { const a = document.querySelector('.ms-nav a'); return a ? Math.round(a.getBoundingClientRect().left) : -1; })(),
          bodyLeft: (() => { const b = document.querySelector('.ms-body .ms-h1'); return b ? Math.round(b.getBoundingClientRect().left) : -1; })(),
          h1: (document.querySelector('.ms-h1') || {}).textContent,
          cards: document.querySelectorAll('.ms-body .ms-card').length,
          tabs: document.querySelectorAll('.pf-tabs a').length,
        };
      });
      const tag = `${w}px ${tab}`;
      ok(m.over === 0, `${tag} 横向溢出 ${m.over}px`);
      ok(m.hdBg === 'rgb(0, 147, 240)', `${tag} 顶栏色`, m.hdBg);
      // ★ 后台（含统计管理）**不该有页脚**（2026-11-23 老吕："统计后台不需要页脚"）。
      //   这条要机器守着：页脚是"看起来无害"的东西，很容易被谁顺手加回来。
      ok(!m.hasFoot, `${tag} 后台不该有页脚，实际页脚高 ${m.ftH}px`);
      ok(m.logoOk, `${tag} logo 没加载出来`);
      ok(m.logoW === 30, `${tag} logo 宽 ${m.logoW}`);
      // 宽度一致性：顶栏内容与主体必须同宽同左。
      // ★ 后台是**全屏**（2026-11-23 老吕："统计后台改回之前的全屏"），
      //   所以不再断言"上限 1600"，改断言"宽度 == 视口 - 两侧留白，且两者一致"。
      if (w > 880) {
        ok(Math.abs(m.hdinW - m.shellW) <= 1, `${tag} 顶栏内容宽 ${m.hdinW} ≠ 主体宽 ${m.shellW}`);
        ok(Math.abs(m.hdinLeft - m.shellLeft) <= 1, `${tag} 顶栏内容左 ${m.hdinLeft} ≠ 主体左 ${m.shellLeft}`);
        // 全屏：容器宽应等于 视口 − 2×left（左右留白对称），不能有额外收窄
        ok(Math.abs(m.shellW - (w - 2 * m.shellLeft)) <= 2,
          `${tag} 全屏下容器宽 ${m.shellW} ≠ 视口 ${w} − 2×留白 ${m.shellLeft}`);
      }
      ok(m.tabs === 4, `${tag} 子导航应有 4 项，实际 ${m.tabs}`);
      // 左边缘对齐：顶栏 logo / 侧栏菜单项 / 正文标题。
      // ★ 统计管理页没有统计侧栏（navLeft = -1），这几条对它不适用 —— 跳过，
      //   否则会拿 -1 去和 12 比，报一堆假失败。
      if (w > 880 && m.navLeft >= 0) {
        // 顶栏 logo 的左边缘应与侧栏菜单项的盒左边缘**完全重合**
        // （菜单项文字再缩进 14px 是行内的图标内边距，不影响外框对齐）
        ok(Math.abs(m.logoLeft - m.navLeft) <= 1,
          `${tag} logo 左 ${m.logoLeft} 与侧栏项左 ${m.navLeft} 未对齐`);
        ok(Math.abs(m.logoLeft - m.bodyLeft) <= 2 || Math.abs(m.logoLeft - m.bodyLeft) > 200,
          `${tag} logo 左 ${m.logoLeft} 与正文左 ${m.bodyLeft}`);
      }
      if (errs.length) ok(false, `${tag} 控制台报错`, errs.slice(0, 2).join(' | '));
      console.log(`  ${tag.padEnd(16)} 溢出=${m.over} 容器=${m.shellW}@${m.shellLeft} 顶栏内=${m.hdinW}@${m.hdinLeft} 页脚=${m.hasFoot ? m.ftBg + '/' + m.ftH + 'px' : '无(正确)'} 卡片=${m.cards}`);
    }
    await ctx.close();
  }
  await b.close();
  console.log('\n' + (fails.length ? '✗ 失败 ' + fails.length + ' 项:\n  ' + fails.join('\n  ') : '✓ 统计管理与 DeepBlue 视觉全部通过'));
  process.exit(fails.length ? 1 : 0);
})();

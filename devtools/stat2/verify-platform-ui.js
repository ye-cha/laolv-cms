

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
      
      
      ok(!m.hasFoot, `${tag} 后台不该有页脚，实际页脚高 ${m.ftH}px`);
      ok(m.logoOk, `${tag} logo 没加载出来`);
      ok(m.logoW === 30, `${tag} logo 宽 ${m.logoW}`);
      
      
      
      if (w > 880) {
        ok(Math.abs(m.hdinW - m.shellW) <= 1, `${tag} 顶栏内容宽 ${m.hdinW} ≠ 主体宽 ${m.shellW}`);
        ok(Math.abs(m.hdinLeft - m.shellLeft) <= 1, `${tag} 顶栏内容左 ${m.hdinLeft} ≠ 主体左 ${m.shellLeft}`);
        
        ok(Math.abs(m.shellW - (w - 2 * m.shellLeft)) <= 2,
          `${tag} 全屏下容器宽 ${m.shellW} ≠ 视口 ${w} − 2×留白 ${m.shellLeft}`);
      }
      ok(m.tabs === 4, `${tag} 子导航应有 4 项，实际 ${m.tabs}`);
      
      
      
      if (w > 880 && m.navLeft >= 0) {
        
        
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

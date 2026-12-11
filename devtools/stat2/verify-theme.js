

const path = require('path');
const { chromium } = require(path.join(__dirname, '..', 'node_modules', 'playwright-core'));
const EDGE = 'C://Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const BASE = 'http://127.0.0.1:3301';

const DEEPBLUE = {
  brand: 'rgb(0, 147, 240)',
  brandInk: 'rgb(33, 117, 155)',
  brandDim: 'rgb(234, 246, 254)',
  ink: 'rgb(31, 35, 40)',
  ink2: 'rgb(74, 83, 97)',
  ink3: 'rgb(98, 108, 122)',
  box: 'rgb(249, 249, 249)',
  boxLine: 'rgb(223, 223, 223)',
  line: 'rgb(221, 221, 221)',
};

(async () => {
  const b = await chromium.launch({ executablePath: EDGE, headless: true });
  const fails = [];
  const ok = (cond, msg, extra) => { if (!cond) fails.push(msg + (extra ? ' — ' + extra : '')); return cond; };

  for (const w of [1440, 1024, 768, 390]) {
    const ctx = await b.newContext({ viewport: { width: w, height: 900 } });
    const page = await ctx.newPage();
    await page.goto(BASE + '/login', { waitUntil: 'domcontentloaded' });
    await page.fill('#email', 'laolv@local');
    await page.fill('#pw', 'password123');
    await Promise.all([page.waitForNavigation({ waitUntil: 'domcontentloaded' }), page.click('.auth-submit')]);

    for (const url of ['/admin', '/admin?p=visits', '/admin?p=trend', '/account', '/account?p=sites', '/']) {
      const resp = await page.goto(BASE + url, { waitUntil: 'networkidle2', timeout: 30000 }).catch(() => null);
      await page.waitForTimeout(300);
      const m = await page.evaluate(() => {
        const g = (sel, prop) => { const el = document.querySelector(sel); return el ? getComputedStyle(el)[prop] : null; };
        const rgb = s => { const x = String(s).match(/\d+/g); return x ? x.slice(0, 3).map(Number) : null; };
        const lum = c => { const f = v => { v /= 255; return v <= .03928 ? v / 12.92 : Math.pow((v + .055) / 1.055, 2.4); };
          return .2126 * f(c[0]) + .7152 * f(c[1]) + .0722 * f(c[2]); };
        const ratio = (a, bb) => { const [l1, l2] = [lum(a), lum(bb)].sort((x, y) => y - x); return (l1 + .05) / (l2 + .05); };

        const de = document.documentElement;
        
        const wide = [];
        if (de.scrollWidth - de.clientWidth > 0) {
          for (const el of document.querySelectorAll('body *')) {
            const r = el.getBoundingClientRect();
            if (r.right > de.clientWidth + 0.5 && r.width > 0 && r.height > 0) {
              wide.push((el.className || el.tagName) + ' right=' + Math.round(r.right));
              if (wide.length > 4) break;
            }
          }
        }
        const bodyBg = g('body', 'backgroundColor');
        const bodyColor = g('body', 'color');
        const activeNav = document.querySelector('.ms-nav a.on, .acc-nav a.on');
        const card = document.querySelector('.ms-card, .acc-card, .acc-kpi');
        const link = document.querySelector('a.ms-link, .acc-t a, .ms-body a');
        return {
          over: de.scrollWidth - de.clientWidth, wide,
          hdBg: g('.ms-hd', 'backgroundColor'), hdH: document.querySelector('.ms-hd') ? Math.round(document.querySelector('.ms-hd').getBoundingClientRect().height) : null,
          sideBg: g('.ms-side, .acc-side', 'backgroundColor'),
          navActive: activeNav ? {
            bg: getComputedStyle(activeNav).backgroundColor,
            border: getComputedStyle(activeNav).borderLeftColor,
            borderB: getComputedStyle(activeNav).borderBottomColor,
            borderBW: getComputedStyle(activeNav).borderBottomWidth,
            color: getComputedStyle(activeNav).color,
          } : null,
          card: card ? { bg: getComputedStyle(card).backgroundColor, border: getComputedStyle(card).borderTopColor } : null,
          link: link ? { color: getComputedStyle(link).color, deco: getComputedStyle(link).textDecorationLine } : null,
          contrastBody: bodyBg && bodyColor ? +ratio(rgb(bodyColor), rgb(bodyBg)).toFixed(1) : null,
          fontSize: parseFloat(getComputedStyle(document.body).fontSize),
          
          sideOverflowY: (() => { const s = document.querySelector('.ms-side'); return s ? s.scrollHeight - s.clientHeight : 0; })(),
          
          
          sideBarW: (() => {
            const s = document.querySelector('.ms-side');
            if (!s) return 0;
            const cs = getComputedStyle(s);
            const borders = parseFloat(cs.borderLeftWidth) + parseFloat(cs.borderRightWidth);
            return Math.max(0, Math.round(s.offsetWidth - s.clientWidth - borders));
          })(),
        };
      });

      const tag = `${w}px ${url}`;
      ok(m.over === 0, `${tag} 横向溢出 ${m.over}px`, m.wide.join(' | '));
      if (m.hdBg) {
        ok(m.hdBg === DEEPBLUE.brand, `${tag} 顶栏不是品牌蓝`, m.hdBg);
        ok(m.hdH === 56 || (w <= 860 && m.hdH > 56), `${tag} 顶栏高 ${m.hdH}`);
      }
      if (m.navActive) {
        ok(m.navActive.bg === DEEPBLUE.brandDim, `${tag} 当前项底色`, m.navActive.bg);
        
        const markColor = w <= 860 ? m.navActive.borderB : m.navActive.border;
        ok(markColor === DEEPBLUE.brand, `${tag} 当前项标记不是品牌蓝`, markColor);
        ok(m.navActive.color === DEEPBLUE.brandInk, `${tag} 当前项文字色`, m.navActive.color);
      }
      if (m.card) ok(m.card.bg === DEEPBLUE.box, `${tag} 卡片底色`, m.card.bg);
      if (m.link) {
        ok(m.link.color === DEEPBLUE.brandInk, `${tag} 链接色`, m.link.color);
        ok(m.link.deco === 'underline', `${tag} 链接没有常驻下划线`, m.link.deco);
      }
      ok(m.contrastBody >= 7, `${tag} 正文对比度仅 ${m.contrastBody}:1`);
      ok(m.sideBarW === 0, `${tag} 侧栏出现了可见滚动条 ${m.sideBarW}px`);
      console.log(`  ${tag.padEnd(22)} 溢出=${m.over} 顶栏=${m.hdBg} ${m.hdH}px 卡=${m.card ? m.card.bg : '-'} 对比=${m.contrastBody}`);
    }
    await ctx.close();
  }
  await b.close();
  console.log('\n' + (fails.length ? '✗ 失败 ' + fails.length + ' 项:\n  ' + fails.join('\n  ') : '✓ DeepBlue 主题一致性全部通过'));
  process.exit(fails.length ? 1 : 0);
})();

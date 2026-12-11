
const fs = require('fs');
const path = require('path');

const puppeteer = require('C:/Users/netbe/.workbuddy/binaries/node/workspace/node_modules/puppeteer-core');

const EDGE = fs.existsSync('C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe')
  ? 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'
  : 'C:/Program Files/Microsoft/Edge/Application/msedge.exe';

const BASE = process.argv[2] || 'http://127.0.0.1:3500';
const WIDTHS = (process.argv[3] || '1440,1024,390').split(',').map(Number);
const SHOT_DIR = path.join(__dirname, '..', '..', 'tmp', 'shots');
const USER = process.env.ADMIN_USER || 'laolv';
const PW = process.env.ADMIN_PW || 'test12345';


const LAB_HOST = (() => { try { return new URL(BASE).host; } catch (e) { return ''; } })();
const IS_PROD = /bbs\.laolv\.org$/.test(LAB_HOST);
const expectStatReject = u => !IS_PROD && /stat\.laolv\.org\/collect/.test(u);


const FRONT = [
  { u: '/', desc: '首页', need: '.posts, .post, .empty' },
  { u: '/td-tea-forum-notes.html', desc: '文章页（带目录/标签/评论）', need: '.article-content' },
  { u: '/laolv-stat.html', desc: '文章页（标签）', need: '.article-content' },
  
  { u: '/comment-demo.html', desc: '示范评论页（42 层搭楼）', need: '.cm-item, .cm-acts' },
  { u: '/category/zawen/', desc: '分类页', need: '.posts, .empty' },
  { u: '/category/', desc: '分类索引（三栏）', need: '.cat-idx, .main, .wrap' },
  { u: '/archives/', desc: '归档总览', need: '.arch-wrap, .main' },
  { u: '/archives/2026/', desc: '归档月份', need: '.main' },
  { u: '/search?q=%E8%8C%B6', desc: '搜索结果', need: '.main' },
  { u: '/pages', desc: '独立页面列表', need: '.main' },
  { u: '/login', desc: '登录页', need: 'form, input' },
  { u: '/en/', desc: '英文首页', need: '.posts, .post, .empty' },
  { u: '/fr/', desc: '法文首页', need: '.posts, .post, .empty' },
  { u: '/ar/', desc: '阿语首页（RTL）', need: '.posts, .post, .empty' },
  
  
  
  
  { u: '/sitemap', desc: '网站地图（HTML）', need: 'h1, .sm-y, .sm-tags .tag' },
  { u: '/en/sitemap', desc: '网站地图（英文）', need: '.sm-top, .sm-y' },
  { u: '/sitemap.xml', desc: 'sitemap.xml（纯 XML，无 XSLT）', raw: '<urlset', type: 'xml', noXslt: true },
  { u: '/robots.txt', desc: 'robots.txt', need: 'body' },
  { u: '/no-such-page-xyz.html', desc: '404 页', need: 'body', allow404: true },
];

const ADMIN = [
  { u: '/admin', desc: '仪表盘', need: '.astats, .acols' },
  { u: '/admin/posts', desc: '文章列表', need: '.atable' },
  { u: '/admin/posts/new', desc: '写文章（新建）', need: '#editForm' },
  { u: '/admin/posts/109', desc: '编辑文章（带标签）', need: '#editForm' },
  { u: '/admin/comments', desc: '评论管理', need: '.acmlist, .aempty' },
  { u: '/admin/comments?status=spam', desc: '评论-垃圾页签', need: '.atabs' },
  { u: '/admin/media', desc: '媒体库', need: '.amedia-grid, .aempty' },
  { u: '/admin/cats', desc: '分类管理', need: '.atable' },
  { u: '/admin/tags', desc: '标签管理', need: '.atable' },
  { u: '/admin/i18n', desc: '多语言', need: '.amain' },
  { u: '/admin/appearance', desc: '外观（主题切换）', need: '#saveTheme' },
  { u: '/admin/settings', desc: '设置', need: '#saveSettings' },
];


const UC = [
  { u: '/user', desc: '用户中心-概览', need: '.uc-nav, .uc-form' },
  { u: '/user/favorites', desc: '用户中心-收藏', need: '.uc-main' },
  { u: '/user/notes', desc: '用户中心-笔记', need: '.uc-main' },
  { u: '/user/notifications', desc: '用户中心-通知', need: '.uc-main' },
  { u: '/user/comments', desc: '用户中心-我的评论', need: '.uc-main' },
  { u: '/en/user', desc: '用户中心-英文', need: '.uc-nav' },
];

const sleep = ms => new Promise(r => setTimeout(r, ms));


function audit(needSel) {
  const out = { over: 0, tall: [], missing: false, tiny: 0 };
  const de = document.documentElement;
  out.over = Math.max(0, de.scrollWidth - de.clientWidth);

  
  const walker = document.querySelectorAll('span, a, b, strong, em, time, button, label, li, td, th, h1, h2, h3, h4, p');
  for (const el of walker) {
    const txt = (el.textContent || '').trim();
    if (txt.length < 3 || txt.length > 40) continue;
    if (el.children.length > 2) continue;              
    const r = el.getBoundingClientRect();
    if (!r.width || !r.height) continue;
    const cs = getComputedStyle(el);
    if (cs.display === 'none' || cs.visibility === 'hidden') continue;
    const lh = parseFloat(cs.lineHeight) || parseFloat(cs.fontSize) * 1.6 || 16;
    
    const fs2 = parseFloat(cs.fontSize) || 14;
    if (r.height > lh * 1.9 && r.width < fs2 * 3.2 && !/[，。、；：！？,.;:!?]/.test(txt.slice(0, -1))) {
      out.tall.push(txt.slice(0, 16) + ' (' + Math.round(r.width) + '×' + Math.round(r.height) + ')');
    }
  }
  out.tall = out.tall.slice(0, 4);

  out.missing = !!needSel && !document.querySelector(needSel);

  
  for (const b of document.querySelectorAll('button, a')) {
    const r = b.getBoundingClientRect();
    if (!r.width || !r.height) continue;
    if (r.height < 16 && (b.textContent || '').trim()) out.tiny++;
  }

  
  out.notHidden = [];
  for (const el of document.querySelectorAll('[hidden]')) {
    const cs = getComputedStyle(el);
    if (cs.display !== 'none') {
      out.notHidden.push((el.id || el.className || el.tagName).toString().slice(0, 30)
        + '(' + cs.display + ')');
    }
  }
  out.notHidden = out.notHidden.slice(0, 4);

  return out;
}

(async () => {
  const browser = await puppeteer.launch({
    executablePath: EDGE, headless: 'new',
    args: ['--no-sandbox', '--disable-lcd-text'], protocolTimeout: 180000,
  });

  const rows = [];
  let fail = 0;
  let ignoredStat = 0;

  async function check(page, url, meta, label) {
    const errs = [], bad = [];
    const onC = m => { if (m.type() === 'error') errs.push(m.text().slice(0, 160)); };
    const onE = e => errs.push('pageerror: ' + String(e.message || e).slice(0, 160));
    const onR = r => { const s = r.status(); if (s >= 400) bad.push(s + ' ' + r.url().replace(BASE, '')); };
    page.on('console', onC); page.on('pageerror', onE); page.on('response', onR);

    let status = 0;
    try {
      const resp = await page.goto(BASE + url, { waitUntil: 'networkidle2', timeout: 25000 });
      status = resp ? resp.status() : 0;
    } catch (e) {
      status = -1; errs.push('nav: ' + String(e.message).slice(0, 100));
    }
    await sleep(400);      

    
    let raw = null;
    if (meta.raw) {
      raw = await page.evaluate(async u => {
        try {
          const x = await fetch(u, { cache: 'no-store' });
          const t = await x.text();
          return { ct: x.headers.get('content-type') || '', head: t.slice(0, 800), len: t.length };
        } catch (e) { return { ct: '', head: '', len: 0, err: String(e.message) }; }
      }, BASE + url);
    }
    
    
    
    
    let a = { over: 0, tall: [], missing: false };
    let evalErr = '';
    if (!raw) {
      try {
        a = await page.evaluate(audit, meta.need || '');
      } catch (e) {
        evalErr = '测量失败: ' + String(e.message || e).slice(0, 80);
      }
    }
    page.off('console', onC); page.off('pageerror', onE); page.off('response', onR);

    
    
    const expect404 = !!meta.allow404;
    const badList = (expect404 ? bad.filter(x => !x.endsWith(' ' + url)) : bad)
      .filter(x => !expectStatReject(x));
    const errList = (expect404 ? errs.filter(x => !/404/.test(x)) : errs)
      
      .filter(x => IS_PROD || !/status of 403/.test(x));
    if (badList.length !== (expect404 ? bad.filter(x => !x.endsWith(' ' + url)) : bad).length) {
      
      ignoredStat++;
    }

    const statusBad = status >= 400 && !(expect404 && status === 404);
    const issues = [];
    if (statusBad) issues.push('HTTP ' + status);
    if (evalErr) issues.push(evalErr);
    if (raw) {
      
      if (meta.type && !raw.ct.includes(meta.type)) issues.push('类型 ' + (raw.ct || '空'));
      if (!raw.head.includes(meta.raw)) issues.push('缺 ' + meta.raw);
      if (meta.noXslt && /xml-stylesheet/i.test(raw.head)) issues.push('含 XSLT 引用（浏览器会弹「此网站使用 XSLT」）');
    } else {
      if (a.missing) issues.push('缺 ' + meta.need);
      if (a.over > 1) issues.push('横向溢出 ' + a.over + 'px');
      if (a.tall.length) issues.push('竖排 ' + a.tall.join(' / '));
      if (a.notHidden && a.notHidden.length) issues.push('hidden 失效 ' + a.notHidden.join(' / '));
    }
    if (badList.length) issues.push('4xx ' + badList.slice(0, 2).join(', '));
    if (errList.length) issues.push('报错 ' + errList.slice(0, 2).join(' | '));

    const ok = issues.length === 0;
    if (!ok) fail++;
    rows.push({ label, url, w: page.viewport().width, status, ok, issues });
    console.log((ok ? '  ✅ ' : '  ❌ ') + label.padEnd(26) + String(page.viewport().width).padStart(5) + '  ' +
      (ok ? '' : issues.join(' ; ')));
    return ok;
  }

  
  console.log('\n【前台】');
  for (const w of WIDTHS) {
    const page = await browser.newPage();
    await page.setViewport({ width: w, height: 900, deviceScaleFactor: w > 600 ? 1 : 2 });
    for (const meta of FRONT) {
      await check(page, meta.u, meta, meta.desc);
    }
    
    for (const [u, name] of [['/', 'home'], ['/td-tea-forum-notes.html', 'post']]) {
      await page.goto(BASE + u, { waitUntil: 'networkidle2' });
      await sleep(300);
      await page.screenshot({ path: path.join(SHOT_DIR, `vf-${name}-${w}.png`), fullPage: false });
    }
    await page.close();
  }

  
  
  if (process.env.FRONT_ONLY) {
    await browser.close();
    const t0 = rows.length, f0 = rows.filter(x => !x.ok).length;
    console.log(`\n════════ 汇总（仅前台）════════\n检查 ${t0} 项，失败 ${f0} 项`);
    for (const r of rows.filter(x => !x.ok)) console.log(` · [${r.label} @${r.w}] ${r.issues.join(' ; ')}`);
    fs.writeFileSync(path.join(SHOT_DIR, 'ui-verify.json'), JSON.stringify(rows, null, 2));
    process.exit(f0 ? 1 : 0);
  }
  console.log('\n【后台】');
  const login = await browser.newPage();
  const lr = await login.goto(BASE + '/login', { waitUntil: 'domcontentloaded' });
  await login.type('input[name="username"]', USER);
  await login.type('input[name="password"]', PW);
  await Promise.all([
    login.waitForNavigation({ waitUntil: 'networkidle2' }).catch(() => null),
    login.evaluate(() => document.querySelector('form').submit()),
  ]);
  const cookies = await browser.cookies();
  const loggedIn = cookies.some(c => /sess/i.test(c.name));
  console.log('  登录：' + (loggedIn ? '成功' : '失败（后续后台检查会全部 302）'));
  await login.close();

  for (const w of WIDTHS) {
    const page = await browser.newPage();
    await page.setViewport({ width: w, height: 900, deviceScaleFactor: w > 600 ? 1 : 2 });
    for (const meta of ADMIN) await check(page, meta.u, meta, meta.desc);
    
    for (const meta of UC) await check(page, meta.u, meta, meta.desc);

    
    await page.goto(BASE + '/admin/posts/109', { waitUntil: 'networkidle2' });
    await sleep(300);
    const tagState = await page.evaluate(() => {
      const pick = document.getElementById('tagPick');
      const sel = document.getElementById('tagSel');
      const btn = document.getElementById('tagToggle');
      return {
        collapsed: !!pick && pick.hidden,
        selCount: sel ? sel.querySelectorAll('.atag-on').length : 0,
        hasBtn: !!btn,
      };
    });
    if (!tagState.collapsed) { fail++; console.log('  ❌ 标签区不是默认收起的'); }
    else console.log('  ✅ 标签区默认收起；已选 ' + tagState.selCount + ' 个可见');
    if (tagState.hasBtn) {
      await page.evaluate(() => document.getElementById('tagToggle').click());
      await sleep(320);
      const open = await page.evaluate(() => !document.getElementById('tagPick').hidden);
      console.log((open ? '  ✅ ' : '  ❌ ') + '点「选择标签」后展开');
      if (!open) fail++;
      await page.screenshot({ path: path.join(SHOT_DIR, `vt-tag-${w}.png`), clip: await page.evaluate(() => {
        const c = document.getElementById('tagCard').getBoundingClientRect();
        return { x: Math.max(0, c.x), y: Math.max(0, c.y), width: c.width, height: Math.min(c.height, 620) };
      }) });
    }

    
    await page.goto(BASE + '/admin/appearance', { waitUntil: 'networkidle2' });
    const ap = await page.evaluate(() => {
      const btn = document.getElementById('saveTheme');
      const on = document.querySelector('.atheme.on b');
      return { btn: !!btn, cur: on ? on.textContent.trim() : '', radios: document.querySelectorAll('input[name="theme"]').length };
    });
    console.log((ap.btn && ap.radios >= 2 ? '  ✅ ' : '  ❌ ') + `外观页：${ap.radios} 套主题，当前「${ap.cur}」`);
    if (!ap.btn || ap.radios < 2) fail++;

    await page.screenshot({ path: path.join(SHOT_DIR, `va-dash-${w}.png`), fullPage: false });
    await page.goto(BASE + '/admin/comments', { waitUntil: 'networkidle2' });
    await sleep(250);
    await page.screenshot({ path: path.join(SHOT_DIR, `va-cm-${w}.png`), fullPage: false });
    await page.close();
  }

  await browser.close();

  
  const total = rows.length;
  console.log('\n════════ 汇总 ════════');
  console.log(`检查 ${total} 项（页面 × 视口），失败 ${fail} 项`);
  if (ignoredStat) {
    console.log(`（另有 ${ignoredStat} 次统计上报 403 已忽略：本地域名与登记的站点域名不符，属预期）`);
  }
  if (fail) {
    console.log('\n失败明细：');
    for (const r of rows.filter(x => !x.ok)) console.log(` · [${r.label} @${r.w}] ${r.issues.join(' ; ')}`);
  }
  fs.writeFileSync(path.join(SHOT_DIR, 'ui-verify.json'), JSON.stringify(rows, null, 2));
  console.log('\n明细已写入 tmp/shots/ui-verify.json');
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error('脚本自身出错：', e); process.exit(2); });

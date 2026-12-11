/**
 * 全站真浏览器验收（按 react-tw-ui-verify 的口径）
 *
 * 为什么必须用真浏览器：curl 只能证明"服务端出了 HTML"，
 * 而排版问题（横向溢出、中文逐字竖排、元素重叠、隐藏元素零尺寸）
 * 全部产生在渲染之后，只有真引擎能看见。
 *
 * 检查项（每页每视口）：
 *   1. HTTP 状态（>=400 记为失败，4xx 单独标注）
 *   2. 控制台 error / pageerror
 *   3. 横向溢出：scrollWidth - clientWidth
 *   4. 中文逐字竖排：单行容器高度 > 行高 ×1.9
 *   5. 关键元素存在（每页自己的判据）
 *
 * 用法：
 *   node tools/ui-verify.js [base] [宽度,逗号分隔]
 *   node tools/ui-verify.js http://127.0.0.1:3500 1440,1024,390
 */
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

/**
 * 在本地跑时，统计上报**必然** 403：
 * 页面 Origin 是 127.0.0.1，而统计站点登记的是 bbs.laolv.org，
 * /collect 的归属校验本来就该拒绝。这不是 bug，是安全边界在正常工作。
 * 线上跑时绝不能忽略 —— 那才说明接入真的坏了。
 */
const LAB_HOST = (() => { try { return new URL(BASE).host; } catch (e) { return ''; } })();
const IS_PROD = /bbs\.laolv\.org$/.test(LAB_HOST);
const expectStatReject = u => !IS_PROD && /stat\.laolv\.org\/collect/.test(u);

// 前台页面：{ url, 判据(选择器或文本), 说明 }
const FRONT = [
  { u: '/', desc: '首页', need: '.posts, .post, .empty' },
  { u: '/td-tea-forum-notes.html', desc: '文章页（带目录/标签/评论）', need: '.article-content' },
  { u: '/laolv-stat.html', desc: '文章页（标签）', need: '.article-content' },
  // 示范评论页：42 层搭楼。缩进封顶、深楼不溢出、MOD 徽章、投票按钮都在这一页暴露问题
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
  // 网站地图：2026-11-23 拆成两个地址。
  //   /sitemap      —— 读者看的 HTML 版（服务端渲染，年份分块 + 全部标签）
  //   /sitemap.xml  —— 爬虫读的纯 XML（**不能**再挂 XSLT，否则 Chrome 弹
  //                    「此网站使用 XSLT」的安全警告，这里也就不能再断言 table）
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

// 用户中心（需登录；未登录会 302 到 /login，所以放在登录之后跑）
const UC = [
  { u: '/user', desc: '用户中心-概览', need: '.uc-nav, .uc-form' },
  { u: '/user/favorites', desc: '用户中心-收藏', need: '.uc-main' },
  { u: '/user/notes', desc: '用户中心-笔记', need: '.uc-main' },
  { u: '/user/notifications', desc: '用户中心-通知', need: '.uc-main' },
  { u: '/user/comments', desc: '用户中心-我的评论', need: '.uc-main' },
  { u: '/en/user', desc: '用户中心-英文', need: '.uc-nav' },
];

const sleep = ms => new Promise(r => setTimeout(r, ms));

/** 页内体检：溢出 / 竖排 / 关键元素 / 触控目标 */
function audit(needSel) {
  const out = { over: 0, tall: [], missing: false, tiny: 0 };
  const de = document.documentElement;
  out.over = Math.max(0, de.scrollWidth - de.clientWidth);

  // 中文逐字竖排：单行文本容器被压到只有一两个字宽，高度却是好几行
  const walker = document.querySelectorAll('span, a, b, strong, em, time, button, label, li, td, th, h1, h2, h3, h4, p');
  for (const el of walker) {
    const txt = (el.textContent || '').trim();
    if (txt.length < 3 || txt.length > 40) continue;
    if (el.children.length > 2) continue;              // 只看叶子
    const r = el.getBoundingClientRect();
    if (!r.width || !r.height) continue;
    const cs = getComputedStyle(el);
    if (cs.display === 'none' || cs.visibility === 'hidden') continue;
    const lh = parseFloat(cs.lineHeight) || parseFloat(cs.fontSize) * 1.6 || 16;
    // 高度明显超过单行，且宽度窄到每行装不下 3 个字 → 竖排了
    const fs2 = parseFloat(cs.fontSize) || 14;
    if (r.height > lh * 1.9 && r.width < fs2 * 3.2 && !/[，。、；：！？,.;:!?]/.test(txt.slice(0, -1))) {
      out.tall.push(txt.slice(0, 16) + ' (' + Math.round(r.width) + '×' + Math.round(r.height) + ')');
    }
  }
  out.tall = out.tall.slice(0, 4);

  out.missing = !!needSel && !document.querySelector(needSel);

  // 可点元素过小（<20px）—— 手机上点不中
  for (const b of document.querySelectorAll('button, a')) {
    const r = b.getBoundingClientRect();
    if (!r.width || !r.height) continue;
    if (r.height < 16 && (b.textContent || '').trim()) out.tiny++;
  }

  /**
   * 带 hidden 属性的元素必须真的不可见（2026-11-22 加）
   *
   * 用户报过：评论表单上方那条"正在回复…×"常显、点了 × 也关不掉。
   * 根因是作者写的 `display:flex` 盖掉了浏览器默认的 `[hidden]{display:none}`
   * （默认样式优先级最低）。**只看截图看不出来"它本该隐藏"**，
   * 所以这里做机器检查：凡是写了 hidden 的元素，算出来的 display 必须是 none。
   * 这条判据能一次性抓住整类"隐藏失效"的 bug，不只管这一个提示条。
   */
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
    await sleep(400);      // 让异步请求收尾，避免"被打断的请求"造成假 4xx

    /**
     * raw 模式：查"文档本身"，不查排版
     *
     * 为什么需要（2026-11-23）：Chromium 打开 XML 文档时用的是内置查看器，
     * `document.documentElement` 取不到节点，audit() 会直接抛错把整轮跑挂。
     * 而 /sitemap.xml 恰恰**只能**这样验 —— 它要证明的是"没有 XSLT 引用"
     * （挂了样式表 Chrome 就弹「此网站使用 XSLT」），这个断言必须落在原始字节上。
     */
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
    // ★ 单个页面的测量失败不能拖垮整轮（2026-11-23）
    //   踩过：/sitemap.xml 是 XML 文档，documentElement 取不到 → audit 抛错 →
    //   整个脚本停在中间，后面所有页面一条没跑，看着像"只验了 14 页"。
    //   现在把异常收成一条 issue 继续跑：出错要看得见，但不能因此少验页面。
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

    // 404 页是**故意**返回 404 的：那条响应和它自己的控制台记录不算问题，
    // 只查排版（溢出/竖排/关键元素）。不排除的话每次都是假失败。
    const expect404 = !!meta.allow404;
    const badList = (expect404 ? bad.filter(x => !x.endsWith(' ' + url)) : bad)
      .filter(x => !expectStatReject(x));
    const errList = (expect404 ? errs.filter(x => !/404/.test(x)) : errs)
      // 本地跑时统计上报的 403 是预期（见文件头 expectStatReject），控制台那句也一起放过
      .filter(x => IS_PROD || !/status of 403/.test(x));
    if (badList.length !== (expect404 ? bad.filter(x => !x.endsWith(' ' + url)) : bad).length) {
      // 记一行，别让"被忽略的 403"静默消失 —— 线上跑时这里不会触发
      ignoredStat++;
    }

    const statusBad = status >= 400 && !(expect404 && status === 404);
    const issues = [];
    if (statusBad) issues.push('HTTP ' + status);
    if (evalErr) issues.push(evalErr);
    if (raw) {
      // 类型不对话，浏览器/XSLT 行为都不可控；断言要表达"被证明的那个性质"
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

  // ── 前台 ──
  console.log('\n【前台】');
  for (const w of WIDTHS) {
    const page = await browser.newPage();
    await page.setViewport({ width: w, height: 900, deviceScaleFactor: w > 600 ? 1 : 2 });
    for (const meta of FRONT) {
      await check(page, meta.u, meta, meta.desc);
    }
    // 留证：首页 / 文章页 / 评论区的整页截图
    for (const [u, name] of [['/', 'home'], ['/td-tea-forum-notes.html', 'post']]) {
      await page.goto(BASE + u, { waitUntil: 'networkidle2' });
      await sleep(300);
      await page.screenshot({ path: path.join(SHOT_DIR, `vf-${name}-${w}.png`), fullPage: false });
    }
    await page.close();
  }

  // ── 后台（先登录）──
  // FRONT_ONLY=1 时跳过：线上没有管理员密码，前台照样能验（部署后常用）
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
    // 用户中心：同一个已登录 context，顺带查完
    for (const meta of UC) await check(page, meta.u, meta, meta.desc);

    // 交互：标签区默认收起 → 点开 → 已选可见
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

    // 交互：外观页主题切换按钮可点（不真的切走，只验证按钮与选中态）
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

  // ── 汇总 ──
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

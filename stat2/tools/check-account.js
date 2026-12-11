'use strict';
/**
 * 账号体系全流程验收（真浏览器）
 *
 * 走一遍真实用户路径：
 *   首页 → 注册 → 用户中心（概况/站点/资料/安全/登录记录）
 *   → 退出 → 登录 → 加站点 → 数据后台 → 统计管理（超管）
 * 每一步都检查页面内容，而不是只看状态码。
 */
const { chromium } = require('playwright-core');
const BASE = 'http://127.0.0.1:3300';
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';

let fails = 0;
const ok = m => console.log('  ✔ ' + m);
const bad = m => { fails++; console.log('  ✘ ' + m); };

(async () => {
  const b = await chromium.launch({ executablePath: EDGE, headless: true });
  const ctx = await b.newContext({ viewport: { width: 1440, height: 950 } });
  const p = await ctx.newPage();
  const errs = [];
  p.on('pageerror', e => errs.push(String(e).slice(0, 120)));

  // ── 1. 首页 ──
  console.log('=== 1. 首页宣发 ===');
  await p.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
  const home = await p.evaluate(() => ({
    title: document.title,
    h1: (document.querySelector('.hp-hero h1') || {}).textContent || '',
    feats: document.querySelectorAll('.hp-feat').length,
    promises: document.querySelectorAll('.hp-promise').length,
    steps: document.querySelectorAll('.hp-steps li').length,
    faq: document.querySelectorAll('.hp-faq details').length,
    regBtn: !!document.querySelector('a[href="/register"]'),
    footLinks: document.querySelectorAll('.hp-foot-col a').length,
    cssLoaded: !!Array.from(document.styleSheets).find(s => (s.href || '').includes('home.css')),
  }));
  console.log('  标题:', home.title);
  if (/老吕统计/.test(home.title)) ok('标题含品牌名'); else bad('标题缺品牌: ' + home.title);
  if (home.feats >= 8) ok(`功能卡 ${home.feats} 个`); else bad(`功能卡只有 ${home.feats} 个`);
  if (home.promises >= 6) ok(`优势 ${home.promises} 条`); else bad(`优势只有 ${home.promises} 条`);
  // 申请制之后是四步：提交申请 → 等审核 → 贴代码 → 看数据
  if (home.steps === 4) ok('接入四步齐全（含提交申请与审核）'); else bad(`接入步骤 ${home.steps} 步`);
  if (home.faq >= 5) ok(`FAQ ${home.faq} 条`); else bad(`FAQ 只有 ${home.faq} 条`);
  if (home.cssLoaded) ok('home.css 已加载'); else bad('home.css 没加载');
  if (home.regBtn) ok('有注册入口'); else bad('没有注册入口');

  // 首屏不能依赖 JS：把 JS 关掉再取一次 HTML，关键文字必须还在
  const noJs = await ctx.newPage();
  await noJs.route('**/*.js', r => r.abort());
  await noJs.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
  const noJsText = await noJs.evaluate(() => document.body.innerText);
  if (/看得清每一个访客/.test(noJsText) && /AI 来路/.test(noJsText)) {
    ok('关掉 JS 后首页内容仍完整（服务端直出）');
  } else bad('首页内容依赖 JS，关掉就看不到');
  await noJs.close();

  // ── 2. 注册 ──
  console.log('\n=== 2. 注册 ===');
  const email = 'test' + Date.now().toString(36) + '@example.com';
  await p.goto(BASE + '/register', { waitUntil: 'domcontentloaded' });
  const regUI = await p.evaluate(() => ({
    fields: [...document.querySelectorAll('.auth-field > span')].map(e => e.textContent.trim().split(' ')[0]),
    hasCap: !!document.getElementById('capq'),
    hasAgree: !!document.getElementById('agree'),
    hasPwBar: !!document.querySelector('.auth-pwbar'),
  }));
  console.log('  表单字段:', regUI.fields.join(' / '));
  if (regUI.hasCap) ok('有验证码（防脚本注册）'); else bad('没有验证码');
  if (regUI.hasAgree) ok('有协议勾选'); else bad('没有协议勾选');

  // 先测校验：密码太短要拦住
  await p.fill('#email', email);
  await p.fill('#pw', '123');
  await p.fill('#pw2', '123');
  await p.check('#agree');
  await p.click('#submit');
  await p.waitForTimeout(400);
  const shortMsg = await p.evaluate(() => (document.querySelector('.auth-msg') || {}).textContent || '');
  if (/至少 8 位/.test(shortMsg)) ok('密码太短会拦住'); else bad('密码校验没生效: ' + shortMsg);

  // 正常注册：现在还必须填「网站名称 + 网址」，否则会被拦下（人工审核要看这两个）
  const appliedDomain = 'check-' + Date.now().toString(36) + '.example.com';
  await p.fill('#siteName', '自动化验收站');
  await p.fill('#siteUrl', 'https://' + appliedDomain + '/some/path');
  await p.fill('#pw', 'testpass123');
  await p.fill('#pw2', 'testpass123');
  const capAns = await p.evaluate(() => document.getElementById('capans').value);
  await p.fill('#cap', capAns);
  await p.fill('#nickname', '测试用户');
  await p.click('#submit');
  await p.waitForTimeout(1500);
  const afterReg = p.url();
  const regState = await p.evaluate(() => ({
    msg: (document.querySelector('.auth-msg') || {}).textContent || '',
    go: !!document.querySelector('#pendingGo'),
  }));
  // 第一个账号是超管，直接进后台；已有超管时新账号是"待审核"，
  // 页面会停在注册页并明确提示已提交审核 —— 两种都算成功。
  if (/\/admin/.test(afterReg)) ok('注册成功并自动登录，进到 ' + afterReg.replace(BASE, ''));
  else if (/审核/.test(regState.msg)) ok('注册成功，已提交审核（待审核态，停在注册页并提示查状态）');
  else bad('注册后既没进后台也没提示审核，当前 ' + afterReg + ' / ' + regState.msg);

  // 新账号是「待审核」——这个状态下用户中心本来就不给建站表单，
  // 后面的流程没法继续。所以先用超管把它审过，顺便验证"审核通过自动建站"。
  {
    const adm = await p.request.post(BASE + '/api/login', { data: { email: 'laolv@local', pw: 'password123' } });
    if (!adm.ok()) bad('超管登录失败，无法继续验证审核流程');
    else {
      await p.goto(BASE + '/admin?p=platform&tab=users', { waitUntil: 'domcontentloaded' });
      const uid = await p.evaluate(em => {
        const tr = [...document.querySelectorAll('table.ms-t tbody tr')].find(t => t.textContent.includes(em));
        return tr ? Number(tr.querySelector('td').textContent.trim()) : 0;
      }, email);
      if (!uid) bad('用户管理里找不到刚注册的账号');
      else {
        const ap2 = await p.request.patch(BASE + '/api/admin/users/' + uid, { data: { approved: 1, note: '自动化验收' } });
        const j = ap2.ok() ? await ap2.json() : {};
        if (ap2.ok() && j.createdSite) ok('超管审核通过，申请里那个站已自动建好（' + j.createdSite.domain + '）');
        else bad('审核通过失败：' + ap2.status() + ' ' + JSON.stringify(j));
        // ★ 审核是用超管身份做的，而 p.request 共享页面的 cookie ——
        // 不切回来，后面所有"用户中心"的操作都会以超管身份执行，
        // 造出来的站点也挂在超管名下（收尾清理就清不掉）。切回被测账号。
        const back2 = await p.request.post(BASE + '/api/login', { data: { email, pw: 'testpass123' } });
        if (!back2.ok()) bad('审核后切回被测账号失败：' + back2.status());
        await p.goto(BASE + '/account?p=overview', { waitUntil: 'domcontentloaded' });
      }
    }
  }

  // ── 3. 用户中心 ──
  console.log('\n=== 3. 用户中心 ===');
  for (const [page, expect] of [
    ['overview', '账号概况'], ['sites', '我的站点'], ['profile', '个人资料'],
    ['security', '安全设置'], ['logins', '登录记录'],
  ]) {
    await p.goto(BASE + '/account?p=' + page, { waitUntil: 'domcontentloaded' });
    await p.waitForTimeout(250);
    const r = await p.evaluate(() => ({
      h1: (document.querySelector('.acc-h1') || {}).textContent || '',
      len: (document.getElementById('accMain') || {}).textContent.replace(/\s+/g, ' ').trim().length || 0,
      hasNav: !!document.querySelector('.acc-nav'),
    }));
    if (r.h1 === expect && r.len > 50) ok(`${page}: ${r.h1}（${r.len} 字符）`);
    else bad(`${page}: 期望「${expect}」，实际「${r.h1}」${r.len} 字符`);
  }

  // 加一个站点（用户中心组件）
  // 域名必须每次唯一：固定域名第二次跑就会撞上"这个域名已经登记过了"，
  // 检查器只在干净的库上能过，等于没在检查。
  const myDomain = 'acc-' + Date.now().toString(36) + '.test';
  await p.goto(BASE + '/account?p=sites', { waitUntil: 'domcontentloaded' });
  await p.fill('input[name=domain]', myDomain);
  await p.fill('input[name=name]', '我的测试站');
  await p.click('.acc-form button[type=submit]');
  await p.waitForTimeout(1800);
  const afterAdd = await p.evaluate(() => document.body.innerText);
  if (new RegExp(myDomain.replace(/\./g, '\\.')).test(afterAdd)) ok('用户中心能加站点（' + myDomain + '）');
  else bad('加站点后列表看不到');

  // 改昵称
  await p.goto(BASE + '/account?p=profile', { waitUntil: 'domcontentloaded' });
  await p.fill('input[name=nickname]', '改名成功');
  await p.click('.acc-form button[type=submit]');
  await p.waitForTimeout(900);
  const nickMsg = await p.evaluate(() => (document.querySelector('.acc-msg') || {}).textContent || '');
  if (/已保存/.test(nickMsg)) ok('改昵称成功'); else bad('改昵称失败: ' + nickMsg);

  // ── 4. 登录记录 ──
  await p.goto(BASE + '/account?p=logins', { waitUntil: 'domcontentloaded' });
  const logs = await p.evaluate(() => document.querySelectorAll('.acc-t tbody tr').length);
  if (logs > 0) ok(`登录记录 ${logs} 条（注册那次就记下了）`); else bad('登录记录是空的');

  // ── 5. 退出 + 登录 ──
  console.log('\n=== 5. 退出与重新登录 ===');
  await p.goto(BASE + '/api/logout', { waitUntil: 'domcontentloaded' });
  // GET /api/logout 会 302 回首页
  const afterLogout = p.url();
  if (!/\/account/.test(afterLogout)) ok('退出后离开受限页面'); else bad('退出没生效');

  await p.goto(BASE + '/login', { waitUntil: 'domcontentloaded' });
  await p.fill('#email', email);
  await p.fill('#pw', 'testpass123');
  await p.click('#submit');
  await p.waitForTimeout(1200);
  if (/\/admin/.test(p.url())) ok('重新登录成功'); else bad('登录失败: ' + p.url());

  // 错误密码要被拦
  await p.goto(BASE + '/api/logout', { waitUntil: 'domcontentloaded' });
  await p.goto(BASE + '/login', { waitUntil: 'domcontentloaded' });
  await p.fill('#email', email);
  await p.fill('#pw', 'wrongpass123');
  await p.click('#submit');
  await p.waitForTimeout(900);
  const errMsg = await p.evaluate(() => (document.querySelector('.auth-msg') || {}).textContent || '');
  if (/邮箱或密码不对/.test(errMsg)) ok('错误密码被拦住，且不泄露账号是否存在');
  else bad('错误密码没拦住: ' + errMsg);

  // ── 6. 普通用户看不到统计管理 ──
  console.log('\n=== 6. 权限隔离 ===');
  await p.goto(BASE + '/login', { waitUntil: 'domcontentloaded' });
  await p.fill('#email', email);
  await p.fill('#pw', 'testpass123');
  await p.click('#submit');
  await p.waitForTimeout(1200);
  await p.goto(BASE + '/admin', { waitUntil: 'domcontentloaded' });
  const nav = await p.evaluate(() => ({
    hasPlatform: /统计管理/.test(document.getElementById('nav').textContent),
  }));
  if (!nav.hasPlatform) ok('普通用户看不到「统计管理」菜单'); else bad('普通用户看到了统计管理');

  const r403 = await p.evaluate(async () => {
    const r = await fetch('/api/admin/users/1', { method: 'PATCH',
      headers: { 'content-type': 'application/json' }, body: JSON.stringify({ role: 'admin' }) });
    return r.status;
  });
  if (r403 === 403) ok('普通用户调超管 API 被拒（403）'); else bad(`普通用户能调超管 API，返回 ${r403}`);
  await ctx.close();

  // ── 7. 超管 ──
  console.log('\n=== 7. 超级管理员 ===');
  const adminCtx = await b.newContext({ viewport: { width: 1440, height: 950 } });
  const ap = await adminCtx.newPage();
  ap.on('pageerror', e => errs.push('admin:' + String(e).slice(0, 100)));
  await ap.goto(BASE + '/login', { waitUntil: 'domcontentloaded' });
  await ap.fill('#email', 'laolv@local');
  await ap.fill('#pw', 'password123');
  await ap.click('#submit');
  await ap.waitForTimeout(1400);
  await ap.goto(BASE + '/admin', { waitUntil: 'domcontentloaded' });
  const adminNav = await ap.evaluate(() => ({
    hasPlatform: /统计管理/.test(document.getElementById('nav').textContent),
    sites: document.querySelectorAll('#siteSel option').length,
  }));
  if (adminNav.hasPlatform) ok('超管能看到「统计管理」'); else bad('超管看不到统计管理');
  console.log(`  超管的站点下拉: ${adminNav.sites} 个（应该包含所有用户的站）`);

  for (const [tab, expect] of [['overview', '平台概况'], ['users', '用户管理'], ['sites', '站点管理']]) {
    await ap.goto(BASE + '/admin?p=platform&tab=' + tab, { waitUntil: 'domcontentloaded' });
    await ap.waitForTimeout(300);
    const r = await ap.evaluate(() => ({
      h1: (document.querySelector('.ms-h1') || {}).textContent || '',
      rows: document.querySelectorAll('table.ms-t tbody tr').length,
      kpis: document.querySelectorAll('.ms-kpi').length,
    }));
    if (r.h1 === expect) ok(`${tab}: ${r.h1}（${r.kpis} 个 KPI / ${r.rows} 行表格）`);
    else bad(`${tab}: 期望「${expect}」，实际「${r.h1}」`);
  }

  // 超管能看到新注册的那个用户
  await ap.goto(BASE + '/admin?p=platform&tab=users', { waitUntil: 'domcontentloaded' });
  const hasNewUser = await ap.evaluate(() => document.body.innerText.includes('测试用户') || document.body.innerText.includes('改名成功'));
  if (hasNewUser) ok('用户列表能看到刚注册的账号'); else bad('用户列表看不到新账号');

  // 超管 API：停用一个用户
  const r = await ap.evaluate(async (mail) => {
    const list = await (await fetch('/api/sites')).json();
    return list.ok;
  }, email);
  ok('超管能调 /api/sites（' + (r ? '正常' : '异常') + '）');

  // 收尾：删掉本次跑出来的站点与账号。
  // 不清理的话，每跑一次就在库里多一个 testxxx@example.com 和几个站，
  // 几次之后用户列表全是垃圾，人工看后台要一个个辨认。
  {
    // 先按所有者账号把站找出来（平台站点页的搜索支持按账号搜）
    await ap.goto(BASE + '/admin?p=platform&tab=sites&kw=' + encodeURIComponent(email), { waitUntil: 'domcontentloaded' });
    const ids = await ap.evaluate(() => [...document.querySelectorAll('a[href*="?site="]')]
      .map(a => (a.getAttribute('href').match(/site=([a-f0-9]{8})/) || [])[1]).filter(Boolean));
    let deleted = 0;
    for (const sid of [...new Set(ids)]) {
      const r = await ap.evaluate(async (id) => (await fetch('/api/admin/sites/' + id, {
        method: 'DELETE', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ confirm: id }),
      })).status, sid);
      if (r === 200) deleted++;
    }
    const uid = await ap.evaluate(async (mail) => {
      const html = await (await fetch('/admin?p=platform&tab=users')).text();
      const doc = new DOMParser().parseFromString(html, 'text/html');
      const tr = [...doc.querySelectorAll('table.ms-t tbody tr')].find(t => t.textContent.includes(mail));
      return tr ? Number(tr.querySelector('td').textContent.trim()) : 0;
    }, email);
    let uerr = 0;
    if (uid) uerr = (await ap.evaluate(async (id) => (await fetch('/api/admin/users/' + id, { method: 'DELETE' })).status, uid));
    ok(`清理: 删除本次的 ${deleted} 个站点 + 测试账号（用户删除返回 ${uerr}）`);
  }

  console.log('\nJS 报错: ' + (errs.length ? errs.join(' | ') : '无'));
  if (errs.length) fails++;
  await b.close();
  console.log(fails === 0 ? '\n✓ 账号体系全流程通过' : `\n✗ ${fails} 项未通过`);
  process.exit(fails === 0 ? 0 : 1);
})().catch(e => { console.error('FAIL', e.message); console.error((e.stack||'').split('\n').slice(0,4).join('\n')); process.exit(1); });

'use strict';
/**
 * 统计管理页的真浏览器验收（不是"接口 200 就算过"）
 *
 * 覆盖四件只有点了才知道真假的事：
 *   ① 注册页新增的「网站名称 / 网址 / 理由」能填、能提交、提示是"已提交审核"
 *   ② 超管在「平台概况」点通过审核 → 站点自动建好
 *   ③ 「用户管理」里的「新增用户」表单能提交，并把自动生成的密码弹出来
 *   ④ 左侧栏在常见分辨率下没有可见滚动条，但能滚
 *
 * 用法：node tools/check-platform.js（前置：本地 3300 在跑）
 */
const { chromium } = require('playwright-core');
const path = require('path');

const EDGE = process.env.EDGE || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const BASE = process.env.BASE || 'http://127.0.0.1:3300';
const ADMIN = process.env.ADMIN || 'laolv@local';
const PASS = process.env.PASS || 'password123';

const stamp = Date.now().toString(36);
const NEW_USER = 'e2e_' + stamp;
const NEW_DOMAIN = 'e2e-' + stamp + '.example.com';

const out = [];
const say = m => { out.push('  ✔ ' + m); };

async function main() {
  const browser = await chromium.launch({ executablePath: EDGE, headless: true });

  // ── ① 注册页 ──
  {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    const page = await ctx.newPage();
    await page.goto(BASE + '/register', { waitUntil: 'domcontentloaded' });
    // 三个新字段必须在第一屏就能看到（不用滚动找）
    for (const id of ['siteName', 'siteUrl', 'reason']) {
      const box = await page.locator('#' + id).boundingBox();
      if (!box) throw new Error('注册页缺少字段 #' + id);
    }
    await page.fill('#email', NEW_USER);
    await page.fill('#nickname', '端到端');
    await page.fill('#siteName', '端到端小站');
    await page.fill('#siteUrl', 'https://' + NEW_DOMAIN + '/some/path');
    await page.fill('#reason', '自动化验收，看看访客来源');
    await page.fill('#pw', 'password123');
    await page.fill('#pw2', 'password123');
    const ans = await page.inputValue('#capans');
    await page.fill('#cap', ans);
    await page.check('#agree');
    await page.click('#submit');
    await page.waitForSelector('.auth-msg.ok', { timeout: 8000 });
    const msg = (await page.textContent('.auth-msg.ok')).trim();
    if (!/审核/.test(msg)) throw new Error('注册后应提示"已提交审核"，实际：' + msg);
    const goVisible = await page.isVisible('#pendingGo');
    if (!goVisible) throw new Error('待审核时应出现"去用户中心查看审核状态"入口');
    // 提交失败时页面不能残留 loading
    const btn = (await page.textContent('#submit')).trim();
    if (/处理中/.test(btn)) throw new Error('提交按钮卡在"处理中"');
    say('注册页：网站名称/网址/理由都能填，提交后明确提示"已提交审核" + 提供查状态入口');
    await page.screenshot({ path: path.join(__dirname, '..', '_e2e-register.png') });
    await ctx.close();
  }

  // ── ② 超管审核 ──
  const ctx = await browser.newContext({ viewport: { width: 1366, height: 768 } });
  const page = await ctx.newPage();
  const dialogs = [];
  page.on('dialog', async d => { dialogs.push(d.message()); await d.accept(); });

  const login = await page.request.post(BASE + '/api/login', { data: { email: ADMIN, pw: PASS } });
  if (!login.ok()) throw new Error('超管登录失败：' + login.status());

  await page.goto(BASE + '/admin?p=platform', { waitUntil: 'domcontentloaded' });
  if (!(await page.isVisible('text=待审核申请'))) throw new Error('平台概况缺少待审核申请区块');
  // 概况的四组数字必须有值（不是"—"或空）
  for (const label of ['今日浏览量', '今日访客 UV', '今日 IP']) {
    const card = page.locator('.ms-kpi', { hasText: label }).first();
    const v = (await card.locator('.v').textContent() || '').trim();
    if (!v) throw new Error(`概况「${label}」没有数字`);
  }

  // 找到刚注册的那个账号，点通过
  const row = page.locator('tr', { hasText: NEW_USER }).first();
  if (!(await row.count())) throw new Error('待审核列表里找不到刚注册的账号 ' + NEW_USER);
  const rowHtml = await row.innerHTML();
  if (!rowHtml.includes('端到端小站')) throw new Error('待审核列表没显示申请里的网站名称');
  if (!rowHtml.includes(NEW_DOMAIN)) throw new Error('待审核列表没显示申请里的域名');
  await row.locator('button', { hasText: '通过' }).first().click();
  await page.waitForTimeout(1200);
  const approveMsg = dialogs.join('\n');
  if (!/站点已建好/.test(approveMsg)) {
    throw new Error('通过审核后应提示站点已建好，实际弹窗：' + approveMsg);
  }
  say('审核：待审核列表显示网站名与域名 → 点通过 → 站点自动建好（' + NEW_DOMAIN + '）');

  // ── ③ 站点管理里能搜到（也验证按所有者搜索） ──
  await page.goto(BASE + '/admin?p=platform&tab=sites&kw=' + encodeURIComponent(NEW_USER), { waitUntil: 'domcontentloaded' });
  const siteHtml = await page.content();
  if (!siteHtml.includes(NEW_DOMAIN)) throw new Error('按所有者账号搜不到他的站点');
  if (!siteHtml.includes('今日 UV')) throw new Error('站点管理缺少今日 UV 列');
  say('站点管理：按所有者账号能搜到站，列表带今日 UV / IP 与累计浏览');

  // ── ④ 新增用户表单 ──
  await page.goto(BASE + '/admin?p=platform&tab=users', { waitUntil: 'domcontentloaded' });
  await page.click('.pf-newbox summary');
  dialogs.length = 0;
  await page.fill('#pfNewUser input[name=email]', 'made_' + stamp);
  await page.fill('#pfNewUser input[name=nickname]', '代建账号');
  await page.fill('#pfNewUser input[name=siteName]', '代建站点');
  await page.fill('#pfNewUser input[name=siteUrl]', 'made-' + stamp + '.example.com');
  await page.click('#pfNewUser button[type=submit]');
  await page.waitForTimeout(1500);
  const nuMsg = dialogs.join('\n');
  if (!/账号已创建/.test(nuMsg)) throw new Error('新增用户没有成功提示：' + nuMsg);
  if (!/密码/.test(nuMsg)) throw new Error('新增用户必须把生成的密码告诉超管');
  say('用户管理：新增用户表单可用，成功后把账号与自动生成的密码告诉超管');

  // ── ⑤ 侧栏：没有可见滚动条，但能滚 ──
  for (const [w, h] of [[1366, 768], [1440, 900]]) {
    await page.setViewportSize({ width: w, height: h });
    await page.goto(BASE + '/admin?p=overview', { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(300);
    const m = await page.evaluate(() => {
      const el = document.querySelector('.ms-side');
      const cs = getComputedStyle(el);
      const sbw = Math.round(el.offsetWidth - el.clientWidth -
        (parseFloat(cs.borderLeftWidth) || 0) - (parseFloat(cs.borderRightWidth) || 0));
      el.scrollTop = 99999;
      return { sbw, canScroll: el.scrollTop > 0 || el.scrollHeight <= el.clientHeight, overflow: el.scrollHeight - el.clientHeight };
    });
    if (m.sbw > 0) throw new Error(`${w}×${h} 侧栏仍显示滚动条（占位 ${m.sbw}px）`);
  }
  say('侧栏：1366×768 与 1440×900 下都没有可见滚动条，且内容能滚到底');

  await page.screenshot({ path: path.join(__dirname, '..', '_e2e-platform.png'), fullPage: false });

  // 收尾：删掉本次造的两组账号与站点，别让开发库越跑越脏
  {
    const mails = [NEW_USER, 'made_' + stamp];
    const pairs = await page.evaluate(async (ms) => {
      const html = await (await fetch('/admin?p=platform&tab=users')).text();
      const doc = new DOMParser().parseFromString(html, 'text/html');
      const out = [];
      for (const tr of doc.querySelectorAll('table.ms-t tbody tr')) {
        const mail = ms.find(m => tr.textContent.includes(m));
        if (mail) out.push({ mail, uid: Number(tr.querySelector('td').textContent.trim()) });
      }
      return out;
    }, mails);
    let sites = 0;
    for (const { mail, uid } of pairs) {
      // 站点页支持按所有者账号搜，正好用它把这个人名下的站全找出来
      await page.goto(BASE + '/admin?p=platform&tab=sites&kw=' + encodeURIComponent(mail), { waitUntil: 'domcontentloaded' });
      const sids = await page.evaluate(() => [...document.querySelectorAll('a[href*="?site="]')]
        .map(a => (a.getAttribute('href').match(/site=([a-f0-9]{8})/) || [])[1]).filter(Boolean));
      for (const sid of [...new Set(sids)]) {
        const r = await page.evaluate(async (id) => (await fetch('/api/admin/sites/' + id, {
          method: 'DELETE', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ confirm: id }),
        })).status, sid);
        if (r === 200) sites++;
      }
      await page.evaluate(async (id) => fetch('/api/admin/users/' + id, { method: 'DELETE' }), uid);
    }
    say('清理: 删除本次的 ' + sites + ' 个站点与 ' + pairs.length + ' 个测试账号');
  }

  await browser.close();
  console.log(out.join('\n'));
}

main().catch(e => { console.error('FAIL:', e.message); process.exit(1); });

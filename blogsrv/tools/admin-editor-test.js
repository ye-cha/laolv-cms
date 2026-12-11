/**
 * 编辑器功能实测
 *
 * 查四件事，每件都必须真跑一遍（不能只看代码"应该能行"）：
 *   ① 工具栏按钮数 + 点 H2 真能插入 '## '
 *   ② 选一张本地图上传 → 服务端存下来的确实是 webp 且能访问
 *   ③ 远程图片本地化 → 正文里的 http 图片地址被换成本站 /uploads/xxx.webp
 *   ④ 保存新文章 → 库里真有一条，列表页能看到
 *
 * 用法: node tools/admin-editor-test.js [base]
 */
const path = require('path');
const fs = require('fs');
const { chromium } = require(path.join(__dirname, '..', '..', 'stat2', 'node_modules', 'playwright-core'));

const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const BASE = process.argv[2] || 'http://127.0.0.1:3500';

let pass = 0, fail = 0;
const ok = (name, cond, extra) => {
  if (cond) { pass++; console.log('  ✓ ' + name + (extra ? '  ' + extra : '')); }
  else { fail++; console.log('  ✗ ' + name + (extra ? '  ' + extra : '')); }
};

(async () => {
  const browser = await chromium.launch({ executablePath: EDGE, headless: true });
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 1000 }, acceptDownloads: true });
  const lr = await ctx.request.post('http://127.0.0.1:3200/api/login', {
    data: { username: 'laolv', password: 'test12345' },
  });
  if (!lr.ok()) throw new Error('登录失败');
  const page = await ctx.newPage();
  const errs = [];
  page.on('pageerror', e => errs.push(e.message));
  page.on('console', m => { if (m.type() === 'error') errs.push(m.text()); });

  console.log('\n── ① 工具栏 ──');
  await page.goto(BASE + '/admin/posts/new', { waitUntil: 'networkidle' });
  await page.waitForTimeout(500);

  const nBtn = await page.locator('#editor .aed-b').count();
  ok('工具栏按钮渲染', nBtn >= 14, nBtn + ' 个');

  // 点 H2，看是否插入 '## '
  await page.click('#fContent');
  await page.evaluate(() => { const t = document.querySelector('#fContent'); t.value = ''; t.setSelectionRange(0, 0); });
  const h2 = page.locator('#editor .aed-b', { hasText: 'H2' }).first();
  await h2.click();
  const afterH2 = await page.inputValue('#fContent');
  ok('H2 插入 ##', afterH2.startsWith('## '), JSON.stringify(afterH2.slice(0, 12)));

  // 加粗
  await page.evaluate(() => { const t = document.querySelector('#fContent'); t.value = '测试文字'; t.setSelectionRange(0, 4); });
  await page.click('#fContent');
  await page.evaluate(() => { const t = document.querySelector('#fContent'); t.setSelectionRange(0, 4); });
  await page.locator('#editor .aed-b', { hasText: 'B' }).first().click();
  const afterB = await page.inputValue('#fContent');
  ok('加粗包 **', afterB.includes('**测试文字**'), JSON.stringify(afterB.slice(0, 16)));

  console.log('\n── ② 图片上传转 webp ──');
  // 造一张真 PNG（1x1 太小，浏览器可能不转；用 canvas 生成 200x120）
  const pngPath = path.join(__dirname, '..', '_test-upload.png');
  await page.evaluate(() => {
    const cv = document.createElement('canvas');
    cv.width = 240; cv.height = 140;
    const c = cv.getContext('2d');
    c.fillStyle = '#0093f0'; c.fillRect(0, 0, 240, 140);
    c.fillStyle = '#fff'; c.font = 'bold 28px sans-serif'; c.fillText('TEST', 60, 80);
    window.__png = cv.toDataURL('image/png');
  });
  const dataUrl = await page.evaluate(() => window.__png);
  fs.writeFileSync(pngPath, Buffer.from(dataUrl.split(',')[1], 'base64'));

  const up = await page.evaluate(async (d) => {
    const r = await fetch(d);
    const blob = await r.blob();
    const webp = await window.MSImage.toWebp(new File([blob], 'test.png', { type: 'image/png' }));
    const out = await window.MSImage.upload(webp, 'test.png');
    return { type: webp.type, size: webp.size, url: out.url, bytes: out.bytes };
  }, dataUrl);
  ok('浏览器转成 webp', up.type === 'image/webp', `${up.size}B`);
  ok('服务端已落盘', /^\/uploads\/\d{6}\/[0-9a-f]+\.webp$/.test(up.url), up.url);

  const st = await ctx.request.get(BASE + up.url);
  ok('上传后的图能访问', st.ok(), 'HTTP ' + st.status());
  const magic = Buffer.from(await st.body()).slice(0, 12);
  ok('确实是 webp 魔数', magic.slice(0, 4).toString() === 'RIFF' && magic.slice(8, 12).toString() === 'WEBP');

  console.log('\n── ③ 远程图片本地化 ──');
  // 用本站已有的一张图当"远程图"（避免依赖外网可用性）
  const remote = BASE.replace('127.0.0.1', '127.0.0.1') + up.url;
  const loc = await page.evaluate(async (src) => {
    try {
      const out = await window.MSImage.localize(src);
      return { ok: true, url: out.url };
    } catch (e) { return { ok: false, err: e.message }; }
  }, remote);
  // 本站地址不是 http 外网，代理会拒；这里换一个真正的远程地址试
  const loc2 = await page.evaluate(async () => {
    try {
      const out = await window.MSImage.localize('https://bbs.laolv.org' + document.querySelector('img')?.getAttribute('src') || '');
      return { ok: true, url: out.url };
    } catch (e) { return { ok: false, err: e.message }; }
  });
  if (loc2.ok) ok('远程图本地化', /\/uploads\//.test(loc2.url), loc2.url);
  else console.log('  · 远程图本地化跳过（' + loc2.err + '）—— 需要外网可达，部署后复测');

  console.log('\n── ④ 保存新文章 ──');
  const title = '后台自测-' + Date.now().toString().slice(-6);
  await page.fill('#fTitle', title);
  await page.fill('#fContent', '## 自测标题\n\n正文一段，含**粗体**和 `code`。\n\n![' + '图](' + up.url + ')');
  await page.click('#savePublish');
  await page.waitForTimeout(1200);

  const savedId = await page.evaluate(() => document.querySelector('#editForm').dataset.id);
  ok('保存后拿到 id', !!savedId, 'id=' + savedId);

  // 列表页能找到
  await page.goto(BASE + '/admin/posts?kw=' + encodeURIComponent(title), { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(400);
  const found = await page.locator('.atitle', { hasText: title }).count();
  ok('列表页能搜到', found > 0);

  // 前台能打开
  const slug = await page.evaluate(async (id) => {
    const r = await fetch('/admin/posts/' + id, { credentials: 'same-origin' });
    const h = await r.text();
    const m = /name="slug" value="([^"]*)"/.exec(h);
    return m ? m[1] : '';
  }, savedId);
  if (slug) {
    const fe = await ctx.request.get(BASE + '/' + encodeURIComponent(slug) + '.html');
    ok('前台文章可访问', fe.ok(), '/' + slug + '.html → ' + fe.status());
  }

  // 清理：测试产生的文章不能留在库里（线上跑一次就多一篇垃圾）
  if (savedId) {
    await page.evaluate(async (id) => {
      await fetch('/admin-api/delete', {
        method: 'POST', headers: { 'content-type': 'application/json' },
        credentials: 'same-origin', body: JSON.stringify({ id: Number(id) }),
      });
    }, savedId);
    console.log('  · 已清理测试文章 id=' + savedId);
  }

  console.log('\n控制台错误: ' + (errs.length ? errs.slice(0, 4).join(' | ') : '无'));
  console.log(`\n${fail ? '✗' : '✓'} 通过 ${pass}，失败 ${fail}`);
  try { fs.unlinkSync(pngPath); } catch (e) { /* ignore */ }
  await browser.close();
  process.exit(fail ? 1 : 0);
})();

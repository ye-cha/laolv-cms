/**
 * 后台截图（带登录 cookie）
 * 用法: node tools/shot-admin.js <path> <tag> [width] 
 */
const path = require('path');
const fs = require('fs');
const { chromium } = require(path.join(__dirname, '..', '..', 'stat2', 'node_modules', 'playwright-core'));

const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const OUT = path.join(__dirname, '..', '..', 'tmp', 'shots');

/** 读 curl 的 cookie jar，转成 playwright 的 cookie */
function readJar(file) {
  const lines = fs.readFileSync(file, 'utf8').split('\n');
  const out = [];
  for (const l of lines) {
    if (!l || l.startsWith('#')) continue;
    const f = l.split('\t');
    if (f.length < 7) continue;
    out.push({
      name: f[5], value: f[6].trim(),
      domain: f[0].replace(/^\./, ''), path: f[2],
      httpOnly: f[1] === 'TRUE', secure: false,
    });
  }
  return out;
}

(async () => {
  const [p, tag, w] = process.argv.slice(2);
  const base = process.env.BASE || 'http://127.0.0.1:3500';
  const width = Number(w) || 1440;
  const browser = await chromium.launch({ executablePath: EDGE, headless: true });
  const ctx = await browser.newContext({ viewport: { width, height: 900 }, deviceScaleFactor: 2 });

  // 真登录一次，让浏览器自己持有 cookie。
  // 不要手动注入 curl 的 jar：session 是 accountd 发的 HttpOnly cookie，
  // 注入的 domain/path 稍有不符就变成"匿名"，报错还很难看出原因。
  const lr = await ctx.request.post(base + '/login', {
    form: { username: process.env.ADMIN_USER || 'laolv', password: process.env.ADMIN_PW || 'test12345' },
    maxRedirects: 0,
  });
  if (lr.status() !== 302) throw new Error('登录失败 HTTP ' + lr.status());

  const page = await ctx.newPage();
  const errs = [];
  page.on('console', m => { if (m.type() === 'error') errs.push(m.text()); });
  page.on('pageerror', e => errs.push('pageerror: ' + e.message));

  await page.goto(base + p, { waitUntil: 'networkidle', timeout: 30000 });
  await page.waitForTimeout(400);

  fs.mkdirSync(OUT, { recursive: true });
  const file = path.join(OUT, tag + '.png');
  await page.screenshot({ path: file, fullPage: false });

  const info = await page.evaluate(() => ({
    title: document.title,
    menu: [...document.querySelectorAll('.am-i span')].map(e => e.textContent),
    active: (document.querySelector('.am-i.on span') || {}).textContent || '',
    h1: (document.querySelector('.ah1') || {}).textContent || '',
    ovf: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    toolbar: document.querySelectorAll('.aed-b').length,
  }));
  console.log(JSON.stringify({ file, ...info, errs }, null, 1));
  await browser.close();
})();

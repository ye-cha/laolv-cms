#!/usr/bin/env node
'use strict';


const https = require('https');
const http = require('http');
const { URL } = require('url');


function arg(name, dflt) {
  const i = process.argv.indexOf('--' + name);
  if (i < 0) return dflt;
  const v = process.argv[i + 1];
  return v && !v.startsWith('--') ? v : true;
}
const BASE = String(arg('base', 'https://laolv.org')).replace(/\/+$/, '');
const RESOLVE = arg('resolve', false);
const CORP = String(arg('corp', 'https://company.laolv.org')).replace(/\/+$/, '');

const EXPECT_ORIGIN = String(arg('origin', '')).replace(/\/+$/, '')
  || (/^(https?:\/\/)?(127\.0\.0\.1|localhost|\[::1\])/i.test(BASE)
    ? 'https://laolv.org'            
    : new URL(BASE).origin);

const CORP_HOST = String(arg('corp-host', 'company.laolv.org'));
const LANG_ARG = arg('langs', '');
const LANGS = LANG_ARG
  ? String(LANG_ARG).split(',').map(s => s.trim()).filter(Boolean)
  : ['en', 'ja', 'tw', 'ko', 'fr', 'es', 'ru', 'ar'];


function get(url, opts) {
  return new Promise(resolve => {
    const u = new URL(url);
    const isHttps = u.protocol === 'https:';
    const host = RESOLVE ? String(RESOLVE) : u.hostname;
    
    const hostHeader = (opts && opts.hostHeader) || u.host;
    const o = {
      method: (opts && opts.method) || 'GET',
      host, port: u.port || (isHttps ? 443 : 80),
      path: u.pathname + u.search,
      
      headers: Object.assign({ Host: hostHeader, 'User-Agent': 'laolv-live-check/1.0', 'Accept-Encoding': 'identity' }, (opts && opts.headers) || {}),
      servername: u.hostname.split(':')[0],
      rejectUnauthorized: false,
      timeout: 25000,
    };
    const req = (isHttps ? https : http).request(o, res => {
      const chunks = [];
      let n = 0;
      res.on('data', c => { n += c.length; if (n <= 4 * 1024 * 1024) chunks.push(c); });
      res.on('end', () => {
        const body = Buffer.concat(chunks);
        resolve({ status: res.statusCode, headers: res.headers, body, size: Number(res.headers['content-length'] || body.length) });
      });
    });
    req.on('error', e => resolve({ status: 0, headers: {}, body: Buffer.alloc(0), size: 0, err: e.message }));
    req.on('timeout', () => { req.destroy(); resolve({ status: 0, headers: {}, body: Buffer.alloc(0), size: 0, err: 'timeout' }); });
    if (opts && opts.body) req.write(opts.body);
    req.end();
  });
}


let pass = 0, fail = 0, skip = 0;
const fails = [];
function ok(id, cond, msg) {
  if (cond) { pass++; console.log(`  PASS  ${id}  ${msg}`); }
  else { fail++; fails.push(id); console.log(`  FAIL  ${id}  ${msg}`); }
  return cond;
}
function sk(id, why) { skip++; console.log(`  SKIP  ${id}  ${why}`); }

(async () => {
  console.log(`\n=== laolv.org 线上闸门  base=${BASE}${RESOLVE ? '  resolve=' + RESOLVE : ''} ===\n`);

  
  const home = await get(BASE + '/');
  ok('L1.1', home.status === 200, `首页 200（实得 ${home.status} ${home.err || ''}）`);
  ok('L1.2', home.size > 30000, `首页体积 >30KB（实得 ${home.size}B）`);
  const homeHtml = home.body.toString('utf8');
  ok('L1.3', /<title>[^<]+<\/title>/.test(homeHtml), '首页有 title');
  
  ok('L1.4', homeHtml.includes('/theme.css'), '首页引用了 /theme.css');

  
  const css = await get(BASE + '/theme.css');
  const cssType = String(css.headers['content-type'] || '');
  const cssBody = css.body.toString('utf8');
  ok('L2.1', css.status === 200, `/theme.css 200（实得 ${css.status}${css.err ? ' ' + css.err : ''}）`);
  ok('L2.2', /text\/css/.test(cssType), `/theme.css 是 text/css（实得 "${cssType}"）`);
  ok('L2.3', css.size > 50000, `/theme.css >50KB（实得 ${css.size}B）`);
  ok('L2.4', cssBody.includes(':root{') || cssBody.includes(':root {'), '/theme.css 含 :root 变量块');
  
  ok('L2.5', !/^server error$/i.test(cssBody.trim()), '/theme.css 不是错误占位串');

  
  const i18nOn = css.status === 200; 
  let langOk = 0, langRedir = 0;
  for (const l of LANGS) {
    const r = await get(`${BASE}/${l}/`);
    if (r.status === 200) langOk++;
    else if (r.status === 301 || r.status === 302) langRedir++;
    else { ok(`L3.${l}`, false, `/${l}/ 异常状态 ${r.status} ${r.err || ''}`); }
  }
  if (langOk === LANGS.length) ok('L3', true, `${LANGS.length} 种语言页面全部 200`);
  else if (langRedir === LANGS.length) sk('L3', `全部语言路径 ${langRedir} 条 302 回根 —— I18N_ON 应为 false`);
  else ok('L3', false, `语言页面不齐：200×${langOk} / 302×${langRedir} / 共 ${LANGS.length}`);

  
  const sm = await get(BASE + '/sitemap.xml');
  ok('L4.1', sm.status === 200, `sitemap.xml 200（实得 ${sm.status}）`);
  ok('L4.2', sm.size > 100000, `sitemap 体积 >100KB（实得 ${sm.size}B）`);
  const smTxt = sm.body.toString('utf8');
  const locN = (smTxt.match(/<loc>/g) || []).length;
  ok('L4.3', locN > 300, `sitemap 含 >300 个 <loc>（实得 ${locN}）`);
  if (langOk === LANGS.length) {
    const hlN = (smTxt.match(/hreflang="/g) || []).length;
    ok('L4.4', hlN > 0, `sitemap 含 hreflang（实得 ${hlN} 个）`);
    ok('L4.5', hlN === locN || hlN > locN, `hreflang 覆盖不亚于 loc（${hlN} vs ${locN}）`);
  } else sk('L4.4', '多语未开启，不要求 hreflang');

  
  const canon = (homeHtml.match(/rel="canonical"\s+href="([^"]+)"/) || [])[1] || '';
  ok('L5.1', !!canon, `首页有 canonical（实得 "${canon}"）`);
  
  ok('L5.2', canon.startsWith(EXPECT_ORIGIN), `canonical 指向 ${EXPECT_ORIGIN}（实得 "${canon}"）`);

  
  const pick = (homeHtml.match(/\/uploads\/[A-Za-z0-9_\-./%]+\.(?:webp|png|jpe?g|gif|svg)/i) || [])[0];
  if (pick) {
    const img = await get(BASE + pick);
    const it = String(img.headers['content-type'] || '');
    ok('L6.1', img.status === 200, `首页出现的图片可访问（${pick} → ${img.status}）`);
    ok('L6.2', /^image\//.test(it), `图片 content-type 正确（实得 "${it}"）`);
    ok('L6.3', img.size > 500, `图片非空（实得 ${img.size}B）`);
  } else sk('L6', '首页没有 /uploads 图片引用，跳过（取一张附件表里的图另测）');

  
  const corp = await get(CORP + '/', { hostHeader: CORP_HOST });
  ok('L7.1', corp.status === 200, `企业站 200（实得 ${corp.status}）`);
  ok('L7.2', corp.size > 10000, `企业站体积 >10KB（实得 ${corp.size}B）`);
  const corpHtml = corp.body.toString('utf8');
  ok('L7.3', corpHtml.includes('theme.css') || corpHtml.includes('.css'), '企业站也引用了样式表');
  
  const corpTitle = (corpHtml.match(/<title>([^<]*)<\/title>/) || [])[1] || '';
  const homeTitle = (homeHtml.match(/<title>([^<]*)<\/title>/) || [])[1] || '';
  ok('L7.4', !!corpTitle && corpTitle !== homeTitle,
    `企业站与博客首页不是同一页（"${corpTitle}" vs "${homeTitle}"）`);

  
  const admin = await get(BASE + '/admin');
  ok('L8.1', admin.status === 302 || admin.status === 200, `/admin 可进入（实得 ${admin.status}）`);
  if (admin.status === 302) {
    const loc = String(admin.headers.location || '');
    ok('L8.2', /login/.test(loc), `/admin 未登录时跳登录（${loc}）`);
  } else sk('L8.2', '/admin 直接 200（可能已带 cookie）');
  const login = await get(BASE + '/login');
  ok('L8.3', login.status === 200, `/login 200（实得 ${login.status}）`);
  ok('L8.4', login.size > 5000, `/login 体积 >5KB（实得 ${login.size}B）`);

  
  for (const a of ['/admin.css', '/admin.js']) {
    const r = await get(BASE + a);
    ok(`L9${a}`, r.status === 200 && r.size > 10000, `${a} 200 且 >10KB（实得 ${r.status} / ${r.size}B）`);
  }

  
  const links = (homeHtml.match(/href="(\/[a-z0-9][a-z0-9\-/]*)"/gi) || [])
    .map(s => s.replace(/^href="/i, '').replace(/"$/, ''))
    .filter(p => !/^\/(admin|login|logout|account-api)/.test(p));
  const uniq = [...new Set(links)].slice(0, 12);
  let c5xx = 0, c200 = 0;
  for (const p of uniq) {
    const r = await get(BASE + p);
    if (r.status >= 500) { c5xx++; ok('L10.' + p, false, `${p} 返回 ${r.status}`); }
    else if (r.status === 200) c200++;
  }
  
  if (uniq.length === 0) {
    ok('L10.1', false, '首页解析出 0 个内链 —— 抽检根本没发生，不能算通过');
  } else {
    ok('L10.1', c5xx === 0, `抽样 ${uniq.length} 个内链，0 个 5xx（实得 ${c5xx}）`);
    ok('L10.2', c200 > 0 && c200 >= Math.min(6, uniq.length),
      `抽样内链多数 200（${c200}/${uniq.length}）`);
  }

  
  const total = pass + fail;
  console.log(`\n================ laolv.org 线上：${pass}/${total} 通过，${skip} 跳过 ================`);
  if (fail) {
    console.log('失败项：' + fails.join(', '));
    
    process.exit(1);
  }
  if (pass === 0) { console.log('★ 0 项通过不是通过'); process.exit(1); }
  process.exit(0);
})();

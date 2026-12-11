'use strict';

const path = require('path');
const fs = require('fs');

const ROOT = path.resolve(__dirname, '..', '..');
const SITE = path.join(ROOT, 'blogsrv');
const BASE = (process.env.BASE || 'https://test.xuecha.org').replace(/\/$/, '');


function smokeLangs() {
  try {
    const D = require('../../blogsrv/lib/db');
    const list = (D.languages ? D.languages() : ['zh']) || ['zh'];
    const def = (D.DEFAULT_LANG || 'zh');
    
    return list.slice(0, 4).map(l => (l === def ? '' : l));
  } catch (e) {
    return [''];
  }
}
const LANGS = smokeLangs();


const BASE_ROUTES = [
  ['/', '首页'],
  ['/archives/', '归档总览'],
  ['/tag/', '标签索引'],
  ['/category/', '分类索引'],
  ['/search?q=tea', '搜索（有结果）'],
  ['/search?q=zzzzqqq', '搜索（空结果）'],
  ['/feed', 'RSS'],
  ['/sitemap.xml', 'sitemap'],
  ['/nope-404-test.html', '404'],
];


async function discover(lang) {
  const pre = BASE + (lang ? '/' + lang : '');
  const out = [];
  const pick = async (url, re, label) => {
    try {
      const r = await fetch(url, { signal: AbortSignal.timeout(15000) });
      if (!r.ok) return;
      const html = await r.text();
      const m = html.match(re);
      if (m) out.push([m[1], label]);
    } catch (e) {  }
  };
  
  await pick(pre + '/tag/', /href="([^"]*\/tag\/[^"\/]+\/)"[^>]*class="[^"]*(?:tag|meta-chip)/, '单个标签的文章列表');
  
  await pick(pre + '/category/', /href="([^"]*\/category\/[^"\/]+\/)"/, '单个分类的文章列表');
  
  await pick(pre + '/', /href="([^"]+\.html)"/, '内容详情页');
  if (!out.some(x => x[1] === '内容详情页')) {
    await pick(pre + '/', /href="(\/(?!tag\/|category\/|archives|search|feed|sitemap)[a-z0-9-]{6,}\/)"/, '内容详情页');
  }
  return out;
}

let fail = 0, pass = 0;
const ok = (n, c, e) => {
  if (c) { pass++; console.log('  OK   ' + n + (e === undefined ? '' : ' → ' + e)); }
  else { fail++; console.log('  FAIL ' + n + (e === undefined ? '' : ' → ' + JSON.stringify(e))); }
};

(async () => {
  console.log('\n【1】模块加载（查模块级引用错误）');
  const files = [];
  for (const d of ['lib']) {
    const dir = path.join(SITE, d);
    if (fs.existsSync(dir)) {
      for (const f of fs.readdirSync(dir)) if (f.endsWith('.js')) files.push(path.join(dir, f));
    }
  }
  for (const t of ['laolv', 'teadoc']) {
    const f = path.join(SITE, 'themes', t, 'views.js');
    if (fs.existsSync(f)) files.push(f);
  }
  for (const f of files) {
    const label = path.relative(SITE, f).replace(/\\/g, '/');
    try {
      require(f);
      ok(`${label} 可加载`, true);
    } catch (e) {
      ok(`${label} 可加载`, false, String(e.message).split('\n')[0]);
    }
  }

  console.log('\n【2】全页面冒烟（查函数内运行时错误）');
  
  const expect = (u) => (/nope-404/.test(u) ? 404 : 200);
  
  const discovered = await discover('');
  const ROUTES = BASE_ROUTES.concat(discovered);
  console.log('     本站实际测的详情路由：' + (discovered.map(x => x[0]).join(' ') || '（未抓到）'));
  for (const lang of LANGS) {
    let badNow = 0;
    for (const [u, name] of ROUTES) {
      
      const url = /^https?:/.test(u) || (lang && u.startsWith('/' + lang + '/')) ? u : (BASE + (lang ? '/' + lang : '') + u);
      let code = 0;
      
      for (let attempt = 0; attempt < 2; attempt++) {
        try {
          const r = await fetch(url, { redirect: 'manual', signal: AbortSignal.timeout(20000) });
          code = r.status;
          break;
        } catch (e) {
          code = 0;
          if (attempt === 0) await new Promise(r2 => setTimeout(r2, 800));
        }
      }
      const want = expect(u);
      if (code !== want) {
        badNow++; fail++;
        console.log(`  FAIL [${lang || 'zh'}] ${name.padEnd(18)} ${url} 期望 ${want}，实际 ${code}`);
      } else { pass++; }
    }
    ok(`[${lang || 'zh'}] ${ROUTES.length} 条路由全部符合预期`, badNow === 0,
      badNow === 0 ? ROUTES.length + ' 条' : badNow + ' 条失败');
  }

  console.log(`\n${fail ? 'FAIL ' + fail : '全部通过'}（${pass}/${pass + fail}）`);
  if (fail) {
    console.log('\n提示：500 时先看容器日志 ——');
    console.log('  docker logs --tail 30 <容器名> 2>&1 | grep render');
  }
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });

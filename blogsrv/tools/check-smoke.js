'use strict';
/**
 * 渲染冒烟闸门（2026-11-27 新增）
 * ----------------------------------------------------------------------------
 * 为什么需要它：
 *   2026-11-27 我改 `views.js` 把 `HOME_ALIAS` 的定义弄丢了，只留下使用点。
 *   `node --check` 只查**语法**，查不出"运行时访问了未定义的标识符" ——
 *   于是改动上线，**所有语言的首页 500**，日志只有一行
 *   `render / HOME_ALIAS is not defined`。
 *   而我当时的验证只跑了"改动的页面"（tag/archives），没跑首页 ——
 *   两个漏洞叠在一起就把故障放到线上了。
 *
 * 这个闸门补两件事：
 *   ① **模块加载**：每个 lib/*.js、themes/ * /views.js 都 require 一遍
 *      —— 能加载至少说明模块级代码没有引用错误
 *   ② **全页面冒烟**：每个路由类型 × 关键语言，实际请求一次，非 200 就报
 *      —— 覆盖"某个函数内部的运行时错误"，这是 require 查不出来的
 *
 * 用法：
 *   BASE=https://test.xuecha.org node blogsrv/tools/check-smoke.js
 *   BASE=http://127.0.0.1:3300 node blogsrv/tools/check-smoke.js
 *
 * ★ 为什么"每个页面类型都要跑"而不是"抽查两个"：
 *   今天的 500 只在首页复现，tag/archives 全好。
 *   一个页面能开，不代表另一个也能开 —— 它们走的是不同分支。
 */
const path = require('path');
const fs = require('fs');

const ROOT = path.resolve(__dirname, '..', '..');
const SITE = path.join(ROOT, 'blogsrv');
const BASE = (process.env.BASE || 'https://test.xuecha.org').replace(/\/$/, '');

/* 语言：默认语言走根路径，其余带前缀。抽样即可（8 种全跑太慢）。
 *
 * ★★ 2026-12-11：原来写死 ['', 'en', 'ja', 'ar']。但老吕在 2026-12-08 明确
 *    「博客、茶企等所有的翻译功能先都不要」，`lib/db.js` 的 I18N_ON 改成 false，
 *    全站只剩中文 —— 于是这条闸门拿 /en/ /ja/ /ar/ 去测，每个语言段都 404，
 *    33 项判据一起红。**产品决定变了，闸门不改就是一条永远红的闸门**，
 *    而永远红的闸门等于没有闸门（没人再看它）。
 *    现在按「当前站真的声明了哪些语言」来测：只有一个语言时，就只测那一个。
 *    I18N_ON 重新打开后，这条闸门会自动跟着恢复多语言覆盖。 */
function smokeLangs() {
  try {
    const D = require('../lib/db');
    const list = (D.languages ? D.languages() : ['zh']) || ['zh'];
    const def = (D.DEFAULT_LANG || 'zh');
    /* 默认语言不带前缀，其余带前缀。最多取 4 个，避免站点语言一多就跑很久 */
    return list.slice(0, 4).map(l => (l === def ? '' : l));
  } catch (e) {
    return [''];
  }
}
const LANGS = smokeLangs();

/**
 * 每种路由类型各一页 —— 这是"分支覆盖"，不是"URL 覆盖"。
 *
 * ★★ 单篇/单标签/单分类的具体 slug **不能写死**（2026-11-27）：
 *   第一次写给学茶网的 `/tag/学茶/`、`/category/beginner/`，
 *   拿到 laolv.org 上一跑全是 404 —— 那不是站点坏了，是**测试假设不成立**。
 *   多博客多主题，闸门本身也不能绑死某一个站的内容。
 *   → 改成运行时从各自站点抓一个真实链接出来。
 */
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

/** 从站点自己的索引页里抓真实链接，避免写死某个站的内容 */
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
    } catch (e) { /* 抓不到就不测这一项 */ }
  };
  /* 单个标签：标签索引页里第一个 /tag/xxx/ */
  await pick(pre + '/tag/', /href="([^"]*\/tag\/[^"\/]+\/)"[^>]*class="[^"]*(?:tag|meta-chip)/, '单个标签的文章列表');
  /* 单个分类：分类索引页里第一个 /category/xxx/ */
  await pick(pre + '/category/', /href="([^"]*\/category\/[^"\/]+\/)"/, '单个分类的文章列表');
  /* 一篇内容：首页或归档里的详情链接（支持 .html 与 /slug/ 两种形式） */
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
  /* 404 那条期望 404，其它期望 200 */
  const expect = (u) => (/nope-404/.test(u) ? 404 : 200);
  /* 先发现本站的真实 slug（各站内容不同，不能写死） */
  const discovered = await discover('');
  const ROUTES = BASE_ROUTES.concat(discovered);
  console.log('     本站实际测的详情路由：' + (discovered.map(x => x[0]).join(' ') || '（未抓到）'));
  for (const lang of LANGS) {
    let badNow = 0;
    for (const [u, name] of ROUTES) {
      /* 发现的路径已经带完整前缀（含可能已有的语言段），不再叠加 */
      const url = /^https?:/.test(u) || (lang && u.startsWith('/' + lang + '/')) ? u : (BASE + (lang ? '/' + lang : '') + u);
      let code = 0;
      /**
       * ★ 一次 0（超时/断连）不等于页面坏了（2026-11-26）：
       *   源站在容器内渲染只要 1~13ms，但从我这台机器出去要过公网＋边缘节点，
       *   实测同一条 URL 会在 1.4s ~ 4.3s 之间抖。跑闸门时抖超了 20s 就报 FAIL，
       *   而单测该 URL 三次都是 200 —— 那是**网络的抖动**，不是 500。
       *   所以：只有「非 0 且不等于期望」才判失败；0 的情况重试一次，
       *   两次都 0 才判失败（这样真的挂掉依然抓得住）。
       */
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

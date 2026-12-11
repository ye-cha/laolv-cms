'use strict';
/* ============================================================================
   企业站 · 主题总览与演示（2026-12-04）
   ----------------------------------------------------------------------------
   老吕：「参考 chinacss，做企业的主页，各个主题进入演示界面」

   chinacss 的做法值得学的只有版式：Hero（一句话+两个按钮）→ 模板库（卡片网格，
   每张卡是"图标 + 名字 + 适用场景 + 预览入口"）→ 特性区。它的视觉是通用 SaaS 白，
   那是它没有品牌；后月有 —— 所以版式照抄结构，颜色用后月自己的米纸/墨/朱砂。

   ★ 为什么单独一个文件，不塞进 corp-views.js：
     corp-views 是**所有企业主题共用的渲染层**，它输出的每个字节都会进入五套主题的
     页面。这个总览页不属于任何一套主题（它正是用来选主题的），
     放进去会让五个主题都背一份用不上的代码。

   ★ 为什么用 `dm-` 前缀而不是 `c-`：
     五套主题各占一个类名前缀（c- / sj- / hj- / ys- / zs-），一条规则匹配不到别人的 DOM。
     总览页用第六个前缀，保证它既不吃主题的规则，也不被主题的规则吃到。
     只借用主题的**颜色变量**（--ink / --brand / --line 那一套），那是共用契约。

   ★ 演示怎么做到"真的在跑这台站"：
     不另做静态快照。`/demo/<key>/` 走的是**同一条渲染链**（corp-views），
     `ctx.layout` 换成那套主题，所以演示页里的内容、导航、询盘表单全是真的。
     代价是"演示"与"正式"共用同一批数据 —— 这恰好是要的效果：
     客户看到的就是换成这套主题后、他自己的站会变成什么样子。
   ========================================================================== */

const CT = require('./corp-theme');

/* ── 每套主题补两条元数据 ────────────────────────────────────────────────
 * THEMES 里已有 name / en / desc / swatch（后台主题页在用，是唯一真源）。
 * 这里只补**总览页才需要**的两项：一个图标、一句"什么时候选它"。
 * ★ 不写进 THEMES：后台主题卡片用不着图标，而且两边都写必然不一致。
 * ★ 键必须与 THEMES 的 key 完全一致，缺了用兜底，不会白屏。
 */
const EXTRA = {
  corp: {
    icon: '🍃',
    pick: '想知道"我们是谁、做什么茶、凭什么"——信息最全的一套。',
  },
  'corp-sujian': {
    icon: '📖',
    pick: '品牌故事比产品清单更重要的时候。',
  },
  'corp-huojia': {
    icon: '🛒',
    pick: '茶品多，要让人快速找到、直接比价下单。',
  },
  'corp-yeshan': {
    icon: '🌙',
    pick: '高端线、限量茶，愿意用视觉换注意力。',
  },
  'corp-zhusha': {
    icon: '🏮',
    pick: '招商、展会、投屏演示，要一眼被记住。',
  },
};

function metaOf(t) {
  const e = EXTRA[t.key] || {};
  return {
    key: t.key,
    name: t.name,
    en: t.en || '',
    desc: t.desc || '',
    swatch: Array.isArray(t.swatch) ? t.swatch : ['#888', '#666', '#eee'],
    icon: e.icon || '◻',
    pick: e.pick || '',
  };
}

/* 演示路径。唯一实现 —— 链接、提示条、卡片按钮全走这里，
 * 免得"某个地方少写一个斜杠"导致 301 再跳一次（实测过一次，很难看出差别）。 */
const demoUrl = (key) => '/demo/' + encodeURIComponent(key) + '/';

/* ── 总览页样式 ──────────────────────────────────────────────────────────
 * 全部 `dm-` 前缀。取色一律走 CSS 变量（corp 主题已经定义好那套），
 * 不写死十六进制 —— 否则老板换色板时这个页面不跟着变。
 */
const CSS_TEXT = `
.dm-wrap{max-width:1180px;margin:0 auto;padding:0 20px}
/* ── 首屏 ── */
.dm-hero{padding:72px 0 44px;border-bottom:1px solid var(--line)}
.dm-kicker{display:inline-block;font-size:13px;letter-spacing:.14em;color:var(--brand);border:1px solid var(--brand-line);border-radius:999px;padding:5px 14px;margin-bottom:20px}
.dm-h1{font-size:clamp(30px,4.6vw,52px);line-height:1.18;letter-spacing:-.02em;margin:0 0 18px;color:var(--ink)}
.dm-h1 em{font-style:normal;color:var(--brand)}
.dm-sub{font-size:17px;line-height:1.75;color:var(--ink2);max-width:660px;margin:0 0 30px}
.dm-acts{display:flex;flex-wrap:wrap;gap:12px;align-items:center}
.dm-btn{display:inline-block;padding:13px 26px;border-radius:8px;font-size:15px;text-decoration:none;transition:.18s}
.dm-btn-main{background:var(--brand);color:#fff;border:1px solid var(--brand)}
.dm-btn-main:hover{background:var(--brand-deep);border-color:var(--brand-deep);color:#fff}
.dm-btn-ghost{color:var(--ink);border:1px solid var(--line);background:var(--panel)}
.dm-btn-ghost:hover{border-color:var(--brand);color:var(--brand)}
.dm-note{margin-top:16px;font-size:13px;color:var(--ink3)}

/* ── 主题网格 ── */
.dm-sec{padding:56px 0}
.dm-sec-hd{margin-bottom:30px}
.dm-h2{font-size:clamp(21px,2.4vw,28px);margin:0 0 8px;color:var(--ink)}
.dm-sec-sub{font-size:14.5px;color:var(--ink2);margin:0}
.dm-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(300px,1fr));gap:20px}
.dm-card{display:flex;flex-direction:column;background:var(--card);border:1px solid var(--line);border-radius:12px;padding:24px;transition:.2s}
.dm-card:hover{border-color:var(--brand);transform:translateY(-2px)}
.dm-card-top{display:flex;align-items:center;gap:12px;margin-bottom:14px}
.dm-ico{width:44px;height:44px;border-radius:10px;display:grid;place-items:center;font-size:21px;background:var(--box);border:1px solid var(--line2);flex:0 0 auto}
.dm-cname{font-size:19px;color:var(--ink);margin:0;line-height:1.3}
.dm-cen{font-size:11.5px;letter-spacing:.1em;color:var(--ink3);text-transform:uppercase}
.dm-cdesc{font-size:14.3px;line-height:1.72;color:var(--ink2);margin:0 0 14px;flex:1}
.dm-pick{font-size:13.2px;line-height:1.65;color:var(--ink3);border-left:2px solid var(--line);padding-left:11px;margin:0 0 18px}
.dm-swatch{display:flex;gap:6px;margin-bottom:18px}
.dm-sw{width:26px;height:14px;border-radius:3px;border:1px solid rgba(0,0,0,.08)}
.dm-go{display:inline-flex;align-items:center;gap:6px;font-size:14.5px;color:var(--brand);text-decoration:none;border-top:1px dashed var(--line);padding-top:14px}
.dm-go:hover{color:var(--brand-ink2);border-top-color:var(--brand-line)}
.dm-go span{transition:transform .18s}
.dm-go:hover span{transform:translateX(3px)}

/* ── 特性 ── */
.dm-feat{display:grid;grid-template-columns:repeat(auto-fit,minmax(230px,1fr));gap:18px}
.dm-f{background:var(--box);border:1px solid var(--line2);border-radius:10px;padding:20px}
.dm-f b{display:block;font-size:15px;color:var(--ink);margin-bottom:7px}
.dm-f p{margin:0;font-size:13.6px;line-height:1.7;color:var(--ink2)}

/* ── 移动端 ── */
@media(max-width:640px){
  .dm-hero{padding:44px 0 32px}
  .dm-sec{padding:38px 0}
  .dm-grid{grid-template-columns:1fr;gap:16px}
  .dm-card{padding:20px}
}
`;

/* ── 演示页里的站内链接要带上主题前缀 ────────────────────────────────────
 * 主题的 views.js 输出的是正式站路径（`/product/xx.html`）。演示页原样输出的话，
 * 访客点"产品"就悄悄跳回**库里那套主题**了 —— 看着像"点一下就走样"。
 * 这里把站内页面链接改写成 `/demo/<key>/...`，内页于是也留在演示主题里。
 *
 * ★ 只改 href，**不改 action**：表单提交走的是另一条路（见下面的拦截脚本），
 *   把 action 也改掉等于让它打到 `/demo/<key>/inquiry`，
 *   那仍然会进真实收件箱 —— 改了个假地址反而更难查。
 * ★ 白名单式排除：资源、接口、已经是 demo 的、锚点，一律不动。
 *   漏排除主题 CSS 会让整页没样式；漏排除 uploads 会让图片全挂。
 */
const SKIP_PREFIX = ['/theme', '/uploads/', '/static/', '/prod/', '/favicon',
  '/apple-touch', '/site.webmanifest', '/robots.txt', '/sitemap', '/account-api', '/admin'];

function rebase(html, key) {
  const base = '/demo/' + encodeURIComponent(key);
  return String(html || '').replace(/href="(\/[^"]*)"/g, (m, p) => {
    /* ★ `/demo` 与 `/demo/` 都要排除。只写 '/demo/' 时，裸的 `/demo`
     *   会因为 startsWith('/demo/') 为假而被改写成 `/demo/<key>/demo`
     *   —— 一条点出去 404 的链接（实测过，很容易漏）。 */
    if (p === '/demo' || p.startsWith('/demo/')) return m;
    if (p === '/') return `href="${base}/"`;
    for (const s of SKIP_PREFIX) if (p === s || p.startsWith(s)) return m;
    /* 带协议的、锚点、mailto/tel 都不以 / 开头，进不来；这里只剩站内绝对路径 */
    return `href="${base}${p}"`;
  });
}

/* ── 拦掉演示页的表单提交 ────────────────────────────────────────────────
 * ★ 这是必须的，不是"顺手加一下"：演示页用的就是正式站的询盘表单，
 *   不拦，任何人点进来填一遍就会在后台收件箱里留一条假线索，
 *   而老板会当成真实客户去回访 —— 比页面难看严重得多。
 * 用捕获阶段拦截，比给每个 form 挂 onsubmit 稳（表单可能是主题动态渲染的）。
 */
const GUARD = `<script>(function(){
document.addEventListener('submit',function(e){
  var f=e.target;
  if(!f||!f.tagName||f.tagName!=='FORM')return;
  e.preventDefault();e.stopPropagation();
  alert('这是演示模式，不接收提交。\\n想测询盘请在正式站操作。');
},true);
})();</script>`;

/* ── 演示提示条 ──────────────────────────────────────────────────────────
 * ★ 必须有：否则访客点进演示页后不知道自己在看"样板间"，
 *   会以为自己把正式站弄坏了；也回不到主题列表。
 * ★ 用 fixed 悬浮而不是插进页面顶部：演示页的骨架来自主题本身
 *   （bare:true，各主题自己的 header），插进去会把某个主题的排版顶歪。
 *   悬浮层不影响任何主题的布局计算。
 */
function bar(activeKey) {
  const items = CT.THEMES.map(t => {
    const m = metaOf(t);
    const on = m.key === activeKey;
    return `<a class="dm-bar-t${on ? ' on' : ''}" href="${demoUrl(m.key)}">${esc(m.name)}</a>`;
  }).join('');

  return `<style>
.dm-bar{position:fixed;left:0;right:0;bottom:0;z-index:9999;background:rgba(28,26,22,.94);color:#fff;
  font:14px/1.5 -apple-system,BlinkMacSystemFont,"PingFang SC","Microsoft YaHei",sans-serif;
  display:flex;align-items:center;gap:14px;padding:10px 16px;flex-wrap:wrap;
  box-shadow:0 -2px 14px rgba(0,0,0,.16);backdrop-filter:blur(6px)}
.dm-bar-l{display:flex;align-items:center;gap:8px;font-weight:600;white-space:nowrap}
.dm-bar-dot{width:7px;height:7px;border-radius:50%;background:#5ad48f;box-shadow:0 0 0 3px rgba(90,212,143,.22)}
.dm-bar-ts{display:flex;gap:6px;flex-wrap:wrap;flex:1}
.dm-bar-t{color:rgba(255,255,255,.72);text-decoration:none;padding:4px 11px;border-radius:6px;border:1px solid rgba(255,255,255,.16)}
.dm-bar-t:hover{color:#fff;border-color:rgba(255,255,255,.45)}
.dm-bar-t.on{background:#fff;color:#1c1a16;border-color:#fff;font-weight:600}
.dm-bar-back{color:#fff;text-decoration:none;border:1px solid rgba(255,255,255,.3);padding:5px 13px;border-radius:6px;white-space:nowrap}
.dm-bar-back:hover{background:rgba(255,255,255,.14)}
/* 给提示条留出高度，别压住页面最后的页脚 */
body{padding-bottom:58px}
@media(max-width:640px){
  .dm-bar{padding:8px 10px;gap:8px}
  .dm-bar-l{font-size:12.5px}
  .dm-bar-t{padding:3px 8px;font-size:12.5px}
  body{padding-bottom:88px}
}
</style>
<div class="dm-bar">
  <div class="dm-bar-l"><i class="dm-bar-dot"></i>演示模式</div>
  <div class="dm-bar-ts">${items}</div>
  <a class="dm-bar-back" href="/demo">← 全部主题</a>
</div>`;
}

/* ── 总览页 ──────────────────────────────────────────────────────────────
 * 返回结构与其它 corp 页面一致（body/bare/pageType/...），由 server.js 用
 * L.page 包壳。bare:true 表示"我自己给完整骨架"，与 defHome 的做法一致。
 * ★ 不调用 head/foot：那两件是主题的页头页脚，本页不属于任何主题，
 *   借用它们会把某一套主题的导航带到"选主题"的页面上（自我指涉）。
 */
function indexPage(ctx) {
  const themes = CT.THEMES.map(metaOf);
  const cur = CT.current();

  const cards = themes.map(m => `<article class="dm-card">
  <div class="dm-card-top">
    <div class="dm-ico" aria-hidden="true">${m.icon}</div>
    <div>
      <h3 class="dm-cname">${esc(m.name)}</h3>
      <div class="dm-cen">${esc(m.en)}</div>
    </div>
  </div>
  <p class="dm-cdesc">${esc(m.desc)}</p>
  ${m.pick ? `<p class="dm-pick">${esc(m.pick)}</p>` : ''}
  <div class="dm-swatch" aria-label="主色">${m.swatch.map(c =>
    `<i class="dm-sw" style="background:${esc(c)}" title="${esc(c)}"></i>`).join('')}</div>
  <a class="dm-go" href="${demoUrl(m.key)}">进入演示 <span>→</span></a>
</article>`).join('\n');

  const curMeta = themes.find(m => m.key === cur) || themes[0];

  const body = `<style>${CSS_TEXT}</style>
<div class="dm-page">
  <header class="dm-hero">
    <div class="dm-wrap">
      <div class="dm-kicker">企业站 · 五套主题</div>
      <h1 class="dm-h1">同一个后台，<em>五张脸</em>。</h1>
      <p class="dm-sub">内容、产品、询盘表单全在同一个后台维护。换主题只是换一张脸 ——
        文章不会丢、链接不会断、后台不用重学。下面每一套都可以点进去，用真实内容看效果。</p>
      <div class="dm-acts">
        <a class="dm-btn dm-btn-main" href="${demoUrl(cur)}">看当前主题（${esc(curMeta.name)}）</a>
        <a class="dm-btn dm-btn-ghost" href="/">回到博客站</a>
      </div>
      <p class="dm-note">演示页与正式站共用同一批内容，改的是外观，不是数据。</p>
    </div>
  </header>

  <section class="dm-sec">
    <div class="dm-wrap">
      <div class="dm-sec-hd">
        <h2 class="dm-h2">选择一套主题</h2>
        <p class="dm-sec-sub">每套都是独立的样式与版式，互不影响。点进任意一套即可在线浏览。</p>
      </div>
      <div class="dm-grid">
${cards}
      </div>
    </div>
  </section>

  <section class="dm-sec" style="border-top:1px solid var(--line)">
    <div class="dm-wrap">
      <div class="dm-sec-hd">
        <h2 class="dm-h2">为什么能随便换</h2>
      </div>
      <div class="dm-feat">
        <div class="dm-f"><b>内容与外观分离</b><p>文章、产品、案例存在库里；主题只决定怎么排。换主题不搬数据，也不生成新链接。</p></div>
        <div class="dm-f"><b>五套互相隔离</b><p>每套有自己的样式文件和类名前缀，改一套不会波及另外四套 —— 这是可验证的，不是承诺。</p></div>
        <div class="dm-f"><b>一个后台管全部</b><p>发布、询盘、表单、SEO 都在 <code>/admin</code>。企业站没有第二套后台要学。</p></div>
        <div class="dm-f"><b>手机端同步适配</b><p>五套都做了窄屏档，不是"电脑能看、手机凑合"。</p></div>
      </div>
    </div>
  </section>
</div>`;

  return {
    body,
    bare: true,
    noSide: true,
    title: '企业站主题 · 五套可选',
    /* ★ 演示页的 SEO 描述也不带品牌（2026-12-07 老吕第 3 条）：
       这是**主题演示**，不是某家公司的宣传页。 */
    desc: '企业站提供五套独立主题：森林茶、素笺、货架、夜山、朱砂。同一后台维护内容，换主题只换外观。',
    pageType: 'corp-demo-index',
    canonical: (ctx && ctx.origin ? ctx.origin : '') + '/demo',
    noindex: false,
    layout: 'corp',
  };
}

function esc(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

module.exports = { indexPage, bar, rebase, GUARD, demoUrl, metaOf, EXTRA };

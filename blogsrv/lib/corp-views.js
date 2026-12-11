'use strict';
/* ============================================================================
   企业站功能包 · 视图层
   ----------------------------------------------------------------------------
   ★ 与博客视图的关系：
     · 本文件**不被 lib/views.js require**，只由 server.js 的 corp 分支调用
     · 输出 `{ body, title, bare:true, pageType:'corp-*' }` —— body 自带
       完整骨架（header/main/footer），因为企业站的页头页脚与 shell 是两种东西
     · head（SEO/OG/统计/CSS）仍由 lib/layout.js 统一出，这里不复制第二份

   ★ 内容全部来自 options 的 `corp.*` 键，默认值就是示例页那套后月文案。
     后台改一个键，页面就变 —— 没有第二个真源。
   ========================================================================== */

const D = require('./db');
const C = require('./corp');
const L = require('./layout');
const R = require('./route');
const { esc } = require('./md');
const CSS = require('./theme-css');
const SEO = require('./corp-seo');
/* 多主题（2026-12-02）：themes/<key>/views.js 整函数覆盖页面。
   ★ 这里只做"有没有"的判断，具体实现全在主题目录里 —— 本文件不该长出
     if (theme === 'xxx') 这种分支，那会让四个主题互相纠缠。 */
const CT = require('./corp-theme');
/* 可配置字段真源（2026-12-02）：后台按它生成表单，这里按它解析"一行一条"的数据。
   ★ 视图不要再自己 JSON.parse(corp.xxx)：客户在后台填的是纯文本，
     JSON 只有我们自己在写，出一点格式错整段就没了。 */
const F = require('./corp-fields');

/**
 * 多个实体合成一个 `@graph`。
 * ★ 为什么不用多个 <script>：每个 <script type=application/ld+json> 都是独立文档，
 *   浏览器和爬虫都要各解析一次；而 @graph 是 schema.org 官方的"多实体容器"，
 *   一次解析、互相还能用 @id 引用。多花一行代码，少一堆标签。
 * null / undefined 会被过滤（某页没有产品实体时不输出 `"@type":null`）。
 */
function graph(list) {
  const items = (list || []).filter(Boolean);
  if (!items.length) return '';
  if (items.length === 1) {
    const one = { ...items[0] };
    delete one['@context'];
    return JSON.stringify({ '@context': 'https://schema.org', ...one });
  }
  return JSON.stringify({
    '@context': 'https://schema.org',
    '@graph': items.map(x => { const c = { ...x }; delete c['@context']; return c; }),
  });
}

/**
 * 详情页地址：`/<类型>/<slug>.html`
 * ★★★ 这是一个必须集中到一处的拼接（2026-12-02 踩过）。
 *   原来各处写 `${p}${R.postUrl(lang, slug)}` —— 那是**博客**的地址格式 `/<slug>.html`，
 *   企业站的真实地址带类型段 `/product/<slug>.html`。
 *   后果比 404 更麻烦：`/<slug>.html` **也返回 200**（被通用路由当博客文章渲染），
 *   于是产品卡点进去看到的是博客文章模板 —— 没有参数表、没有询价按钮，
 *   而页面一切正常、控制台没有报错。只有量 `<body class>` 或看内容才发现。
 *   同一个地址被拼在 6 个地方（产品卡/案例卡/岗位卡/下载卡/资讯/详情页面包屑），
 *   漏一个就是一个入口坏掉，所以统一到这里。
 */
function detailPath(lang, type, slug) {
  /* ★ 段名从 corp.js 的 SEG 来（唯一真源）。以前这里是一串三元表达式，
     加 doc 类型时漏改就是「链接返回 200 但渲染成博客模板」。 */
  return R.prefix(lang) + '/' + C.segOf(type) + '/' + encodeURIComponent(slug) + '.html';
}

/**
 * 主题视图派发。
 * 主题目录里 exports 了同名函数就用它的，没有就落回下面 def* 的默认实现。
 * ★ 出错只影响这一个主题的这一个页面：捕获后打日志并回落默认，
 *   不能让某个主题写错一行就把企业站首页变成 500。
 */
function tv(ctx) { return CT.views((ctx && ctx.layout) || CT.current()); }
function pick(ctx, name, ctxArg) {
  const m = tv(ctx);
  if (typeof m[name] !== 'function') return null;
  try {
    const r = m[name](ctxArg || ctx, api(ctxArg || ctx));
    return (r === undefined || r === null) ? null : r;
  } catch (e) {
    console.error('[corp-views] 主题 ' + ((ctx && ctx.layout) || '?') + ' 的 ' + name + ' 失败：' + (e && e.message));
    return null;
  }
}

/**
 * 给主题视图用的公共能力。
 * ★ 只放"每个主题都可能用到"的东西：取配置、取数据、拼链接、渲染正文。
 *   主题自己的排版逻辑一律留在主题目录，不进这里 —— 否则四个主题会共享一堆
 *   条件分支，改一处四个都变，就又回到"互相影响"了。
 */
function api(ctx) {
  return {
    ctx, esc, R, D, C, CT,
    o, oj, BRAND, BRAND_EN, TEL, SLOGAN,
    detailPath, formHtml, formEntries, formPathOf, serviceFab, goodCard, jobCard, dlCard, mapBtn,
    /* 插件插槽（2026-12-03）：主题在某处写 ${A.pluginSlot('corp:contact','after-form')} 就能
       把客户启用的插件渲染出来。位置名必须在 lib/plugins.js 的 SLOTS 白名单里。
       ★ 返回空串时主题不要补任何 fallback —— 空就是没有这个插件，不留空框。 */
    pluginSlot: (slot, pos, over) => pluginSlot(ctx, slot, pos, over),
    /* 导航项（2026-12-03）：主题自己的页头要调它，才能吃到客户增删的栏目 */
    nav: (c) => navHtml(c || ctx, (c || ctx).prefix || R.prefix((c || ctx).lang)),
    /* ★ 库里有导航才返回 HTML，否则空串 —— 主题写 `A.navList(p) || 主题默认` */
    navList: (p2) => navList(p2 || R.prefix(ctx.lang)),
    /* 地图卡片（公用模块 lib/map.js）：企业站与博客共用同一份实现。
       ★ 默认读 corp.lat/corp.lng（后台「企业信息」里那两项），传 over 可临时覆盖。 */
    /* ★ 固定 ns:'corp' —— 企业站读「企业站 → 企业信息」里的 corp.*，
       不去碰博客的 map.*（同一个库两个站，混用会串地址）。 */
    map: over => require('./map').card(Object.assign({ ns: 'corp' }, over || {})),
    form: (c, k, preset, pfx) => formHtml(c, k, preset, pfx),
    labelOf: t => C.labelOf(t),
    /* 「品牌 · 口号」，口号空就只给品牌（2026-12-07）：主题的 <title> 与页头副标题要它。
       直接写 BRAND() + ' · ' + SLOGAN() 在口号没填时会留一个孤零零的分隔点。 */
    BRANDLINE: () => brandLine(),
    /* 栏目名：后台「网站设置 → 栏目与导航」优先，主题给默认。
       ★ 导航里的「茶品」「合作」原来是一串字面量，客户改了 label_product
         前台纹丝不动 —— 这是"所有内容都可以设置"最直接的反例。 */
    label: (t, fb) => String(D.opt('corp.label_' + t, '') || '').trim() || fb || C.labelOf(t),
    segOf: t => C.segOf(t),
    head: c => head(c || ctx),
    foot: c => foot(c || ctx),
    items: (type, q) => C.list(type, q || {}),
    bySlug: (slug, type) => C.bySlug(slug, type),
    cats: () => C.productCats(),
    blocks: () => C.blocks(),
    md: src => require('./md').render(src || ''),
    /* 后台可配的"一行一条"数据（数据条/优势/工艺/关于数据）。主题直接用，
       不要各自 JSON.parse —— 客户填的是纯文本。 */
    data: (k, fb, cols) => F.lines(k, fb, cols),
    stats: fb => F.stats('', fb),
    /* 结构化数据：主题自己拼（每个主题的 Schema 重点不同，比如货架要 Product、
       素笺要 Article），但公共的 org/breadcrumb 走同一个实现。 */
    SEO, graph,
    homeHref: () => R.prefix((ctx && ctx.lang) || 'zh') + '/',
  };
}

/* ── 取配置（默认值不得带任何品牌，2026-12-07 老吕第 3 条） ──────────────────
 * 老吕：「所有企业主题，网站名称、产品、宣传口号这些都要进入设置，
 *        不能带任何已有的品牌。企业主题要做到完全自定义。」
 *
 * ★★★ 原来这里的默认值是**后月的真实资料**：
 *   BRAND='后月'、BRAND_EN='HOUYUE'、TEL='0691-215 8088'、
 *   SLOGAN='山头直采，做熟做透'，正文里还有「扎根勐海」「十六年」
 *   「自有初制所六座」「412 吨」——这些不是"示例"，是另一家公司的资产。
 *   后果：客户（比如「无色」）刚开站，后台一个字没填，
 *   前台全屏都是后月：品牌名、西文名、电话、口号、产量数字。
 *   他不可能知道这些字段存在，只会觉得"你们是不是把别人的站给我了"。
 *   现在默认值分三类处理，而不是一律清空：
 *     ① 品牌名 → 回退到**这个站自己的名字**（blogs.title / site.name），
 *        因为这才是访客眼里"你是谁"，且客户一定填过（注册时就填了）；
 *     ② 可选信息（电话、地址、西文名、口号、数字条）→ 空则**整块不渲染**，
 *        不留空壳（空 <li> / "© –2026" 这种比不显示更难看）；
 *     ③ 段落正文 → 空则整段不渲染，客户在后台填了才出现。
 * ★ 后月自己的站（company.laolv.org）68 个 corp.* 键都是齐的，不受影响 ——
 *   这条改造动的是"没填的站"，不是"填过的站"。
 */
const o = (k, d) => String(D.opt('corp.' + k, '') || d || '');
const oj = (k, d, cols) => F.lines(k, d, cols || ['t', 'd']);

/** 这个站自己的名字：租户用库里的标题，单站部署用 site.name。
 *  ★ 为什么不直接用 D.opt('site.name')：多租户站它返回的是**平台**的名字
 *    （茶客），拿它当客户品牌，等于把平台名贴到客户官网上。 */
function siteOwn() {
  try {
    const b = require('./blog-host').current();
    if (b && b.title) return String(b.title).trim();
  } catch (e) { /* 单站部署没有作用域 */ }
  try { return String(D.opt('site.name', '') || '').trim(); } catch (e) { return ''; }
}

const BRAND = () => o('brand', '') || siteOwn();
const BRAND_EN = () => o('brand_en', '');
/* 电话：空就是没留 —— 不许再拿别人的号码顶上去（客户会被打到自己头上） */
const TEL = () => o('tel', '');
/* 列表页标题上那行英文小字。只放显示用，不进数据。 */
const EN_LABEL = { product: 'Tea', case: 'Terroir', job: 'Join us', download: 'Download', doc: 'About' };
const SLOGAN = () => o('slogan', '');
/** 「品牌 · 口号」/「品牌」—— 口号没填时不留一个孤零零的点 */
function brandLine(sep) {
  const b = BRAND();
  const s = SLOGAN();
  return s ? b + (sep || ' · ') + s : b;
}

/** 页头 logo 右边那行西文名：没填就整块不出现（留个空 <em> 会撑出多余间距） */
function logoEm() {
  const e = BRAND_EN();
  return e ? '<em>' + esc(e) + '</em>' : '';
}

/* ── 页头 ──────────────────────────────────────────────────────────────── */
/**
 * @param {object} ctx  { lang, active }
 *   active: goods | why | craft | case | about | news
 */
/**
 * 导航项（2026-12-03 · B4）
 * ★ 库里有 nav_items 就按库渲染（客户能增删排序）；
 *   库里一条都没有就**完全走主题默认那七项** —— 老站升级上来不受影响。
 *   判断放在这里，渲染循环只有一份，不会出现"改了一边忘另一边"。
 * ★ 外部链接必须带 rel="noopener"：不加的话 window.opener 能让外站改我们这一页
 *   （老式浏览器漏洞，但成本只是一行属性）。
 */
function navHtml(ctx, p) {
  const A = ctx.active || '';
  /* 老默认项到 active 的映射：库里没有这一项时才用默认，active 才准 */
  const on = k => (A === k ? ' class="c-on"' : '');
  let items = null;
  try { items = require('./nav').navFor('corp:main'); } catch (e) { items = null; }

  if (items && items.length) {
    return items.map(x => {
      const ext = x.external
        ? ' target="_blank" rel="noopener"'
        : '';
      /* 站内链接补语言前缀；锚点与外链不补 */
      const href = (!x.external && x.href.startsWith('/') && !x.href.startsWith('/#'))
        ? p + x.href : x.href;
      return `<a href="${esc(href)}"${ext}>${esc(x.label)}</a>`;
    }).join('\n      ');
  }

  /* 默认七项（库里没配过） */
  return `<a href="${p}/product/"${on('goods')}>${esc(o('label_product', '茶品'))}</a>
      <a href="${p}/#why"${on('why')}>源头</a>
      <a href="${p}/#craft"${on('craft')}>工艺</a>
      <a href="${p}/#case"${on('case')}>合作</a>
      <a href="${p}/#about"${on('about')}>关于</a>
      <a href="${p}/#news"${on('news')}>茶事</a>
      ${o('show_job', '0') === '1' ? `<a href="${p}/job/"${on('job')}>${esc(o('label_job', '招聘'))}</a>` : ''}
      ${o('show_download', '0') === '1' ? `<a href="${p}/download/"${on('download')}>${esc(o('label_download', '下载'))}</a>` : ''}`;
}

/**
 * 主题专用：库里配过导航才返回 HTML，否则返回空串。
 *
 * ★★ 为什么不是 navHtml()：四个主题的导航**各有设计**
 *   （素笺/夜山/朱砂是 茶品·案例·健康茶·关于·联系，货架又是另一套），
 *   统一成库里的那七项会把四套观感变成一套 —— 那是削弱主题，不是增强。
 *   所以主题里写 `${A.navList(p) || `…主题自己的五项…`}`：
 *   客户配过导航就接管，没配过就完全保留主题原样。
 */
function navList(p) {
  let items = null;
  try { items = require('./nav').navFor('corp:main'); } catch (e) { items = null; }
  if (!items || !items.length) return '';
  return items.map(x => {
    const ext = x.external ? ' target="_blank" rel="noopener"' : '';
    const href = (!x.external && x.href.startsWith('/') && !x.href.startsWith('/#')) ? p + x.href : x.href;
    return `<a href="${esc(href)}"${ext}>${esc(x.label)}</a>`;
  }).join('\n      ');
}

function defHead(ctx) {
  const p = R.prefix(ctx.lang);
  const A = ctx.active || '';
  const on = k => (A === k ? ' class="c-on"' : '');
  return `<header class="c-hd">
  <div class="c-hd-in">
    <a class="c-logo" href="${p}/"><i></i>${esc(BRAND())}${logoEm()}</a>
    <nav class="c-nav">
      ${navHtml(ctx, p)}
    </nav>
    <div class="c-hd-tel">
      <svg viewBox="0 0 24 24"><path d="M22 16.9v3a2 2 0 01-2.2 2 19.8 19.8 0 01-8.6-3.1 19.5 19.5 0 01-6-6A19.8 19.8 0 012.1 4.2 2 2 0 014.1 2h3a2 2 0 012 1.7c.1 1 .4 1.9.7 2.8a2 2 0 01-.5 2.1L8.1 9.9a16 16 0 006 6l1.3-1.2a2 2 0 012.1-.5c.9.3 1.8.6 2.8.7a2 2 0 011.7 2z"/></svg>
      ${esc(TEL())}
    </div>
    <a class="c-btn c-btn-p" href="${p}/#cta">索取样品</a>
  </div>
</header>`;
}

/* ── 客服浮窗（2026-12-02）──────────────────────────────────────────────
   ★ 铁律：不能挡内容。所以：
     ① 只在右下角，尺寸压到 44px 的圆钮，不展开成一个大面板；
     ② 点开才浮出小卡，带明显的关闭；
     ③ 滚动时不跟随抖动（position:fixed 但不做 transform 动画）；
     ④ 手机上同样位置，尺寸 40px，不占正文宽度。
   ★ 没配任何联系方式（电话/微信/二维码）就不输出 —— 别放一个点了没用的按钮。 */
function serviceFab(ctx) {
  const tel = TEL();
  const wx = o('wechat', '');
  const qr = o('qrcode', '');
  if (!tel && !wx && !qr) return '';
  return `<div class="c-fab" id="cFab">
  <button type="button" class="c-fab-btn" id="cFabBtn" aria-expanded="false" aria-controls="cFabCard" aria-label="联系客服">
    <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M21 11.5a8.4 8.4 0 01-9 8.4 9 9 0 01-4-.9L3 20.5l1.4-4.2A8.3 8.3 0 013 11.5C3 6.8 7 3 12 3s9 3.8 9 8.5z"/></svg>
  </button>
  <div class="c-fab-card" id="cFabCard" hidden>
    <button type="button" class="c-fab-x" id="cFabX" aria-label="关闭">×</button>
    ${tel ? `<a class="c-fab-row" href="tel:${esc(tel.replace(/[\s-]/g, ''))}">
      <b>电话</b><span>${esc(tel)}</span></a>` : ''}
    ${wx ? `<div class="c-fab-row"><b>微信</b><span>${esc(wx)}</span></div>` : ''}
    ${qr ? `<img class="c-fab-qr" src="${esc(qr)}" alt="微信二维码" loading="lazy">` : ''}
    <a class="c-fab-row c-fab-go" href="${R.prefix(ctx.lang)}/contact"><b>留言</b><span>留下电话我们回你 →</span></a>
    <p class="c-fab-note">工作时间 ${esc(o('hours', '周一至周六'))} ${esc(o('hours2', ''))}</p>
  </div>
</div>
<script>(function(){var b=document.getElementById('cFabBtn'),c=document.getElementById('cFabCard'),x=document.getElementById('cFabX');
if(!b||!c)return;function set(o){c.hidden=!o;b.setAttribute('aria-expanded',o?'true':'false');}
b.addEventListener('click',function(){set(c.hidden);});
if(x)x.addEventListener('click',function(){set(false);b.focus();});
document.addEventListener('keydown',function(e){if(e.key==='Escape'&&!c.hidden)set(false);});
})();</script>`;
}

/* ── 页脚 ──────────────────────────────────────────────────────────────── */
function defFoot(ctx) {
  const p = R.prefix(ctx.lang);
  return `<footer class="c-ft">
  <div class="c-wrap">
    <div class="c-ft-g">
      <div>
        <a class="c-logo" href="${p}/"><i></i>${esc(BRAND())}${logoEm()}</a>
        <p class="c-ft-about">${esc(o('about_short', ''))}</p>
      </div>
      <div>
        <h4>茶品</h4>
        <ul>
          ${(C.productCats().slice(0, 5).map(c =>
            `<li><a href="${p}/product/${esc(c.slug)}/">${esc(c.name)}</a></li>`).join('')) ||
            `<li><a href="${p}/product/">全部茶品</a></li>`}
        </ul>
      </div>
      <div>
        <h4>合作</h4>
        <ul>
          <li><a href="${p}/#cta">批发进货</a></li>
          <li><a href="${p}/#cta">企业定制</a></li>
          <li><a href="${p}/#cta">贴牌代工</a></li>
          <li><a href="${p}/#cta">索取样品</a></li>
        </ul>
      </div>
      <div>
        <h4>联系</h4>
        <ul>
          ${TEL() ? `<li>${esc(TEL())}</li>` : ''}
          ${o('addr', '') ? `<li>${esc(o('addr', ''))}</li>` : ''}
          <li><a href="${p}/contact">在线留言</a></li>
          <li><a href="${p}/sitemap.xml">网站地图</a></li>
        </ul>
      </div>
    </div>
    <div class="c-ft-bot">
      <span>${(() => {
        /* 版权行三段都可空：起始年没了就只写 © 2026，公司名没了就用品牌名。
           ★ 原来默认 'since=2009' + 'company=BRAND()+"茶业"' ——
             后月之外的站会凭空长出"© 2009–2026 后月茶业"。 */
        const since = String(o('since', '') || '').trim();
        const now = new Date().getFullYear();
        const ys = since ? (String(now) === since ? since : since + '–' + now) : String(now);
        const who = o('company', '') || BRAND();
        return '© ' + esc(ys) + (who ? ' ' + esc(who) : '') + (o('icp', '') ? ' · ' + esc(o('icp')) : '');
      })()}</span>
      <span><a href="${p}/contact">联系我们</a></span>
    </div>
  </div>
</footer>`;
}

/* ── 区块：首屏 ────────────────────────────────────────────────────────── */
function blkHero(ctx) {
  const p = R.prefix(ctx.lang);
  /* ★ 数字条默认是空的（2026-12-07 老吕第 3 条）：
     原来这里是后月的真实账（16 年 / 22 款 / 6 座 / 412 吨）——
     换个客户开站，他的官网上就写着自己有六座初制所、出库过 412 吨毛茶。
     现在没填就整块不渲染，填了才出现（配置键 corp.stats，一行一条）。 */
  const stats = F.stats('', []);
  const showStats = C.blocks().some(b => b.k === 'stats' && b.on);
  return `<section class="c-hero">
  <div class="c-hero-in">
    <div>
      ${(() => {
        /* 首屏那行小标：三段都可空，全空就整行不出（原来默认是"云南勐海 · 始于 2009 ·
           自有初制所六座"—— 别家客户的官网会凭空多出六座初制所）。 */
        const a = o('hero_tag_l', ''), b2 = o('hero_tag_b', ''), c2 = o('hero_tag_r', '');
        const parts = [a, b2 ? '<b>' + esc(b2) + '</b>' : '', c2].filter(Boolean);
        return parts.length ? '<span class="c-hero-tag">' + parts.join(' · ') + '</span>' : '';
      })()}
      <h1>${o('hero_title', '') || esc(BRAND())}</h1>
      ${o('hero_desc', '') ? `<p class="c-hero-sub">${esc(o('hero_desc', ''))}</p>` : ''}
      <div class="c-hero-act">
        <a class="c-btn c-btn-p c-btn-lg" href="${p}/product/">看茶品</a>
        <a class="c-btn c-btn-g c-btn-lg" href="#cta">批发与定制</a>
      </div>
    </div>
    <aside class="c-hero-side">
      <div class="cake"></div>
      ${(() => {
        /* 右侧这四行 + 一行小字是这一饼的身份证。
           原来默认写的是后月的「易武酸韵 / 2026 春 / 易武正山 / 生饼」——
           客户站上会挂着一款他根本没做过的茶。逐行判空，全空就整块不出。 */
        const ROWS = [
          ['品名', o('hero_p_name', '')],
          ['年份', o('hero_p_year', '')],
          ['产区', o('hero_p_area', '')],
          ['工艺', o('hero_p_craft', '')],
        ].filter(r => String(r[1] || '').trim());
        const note = o('hero_p_note', '');
        if (!ROWS.length && !note) return '';
        const dl = ROWS.length
          ? '<dl>' + ROWS.map(r => '<div><dt>' + r[0] + '</dt><dd>' + esc(r[1]) + '</dd></div>').join('') + '</dl>'
          : '';
        return dl + (note ? '<p class="scan">' + esc(note) + '</p>' : '');
      })()}
    </aside>
  </div>
  ${showStats && stats.length ? `<div class="c-stats">${stats.slice(0, 4).map(s =>
    `<div><b>${esc(s.n)}<i>${esc(s.u || '')}</i></b><span>${esc(s.t || '')}</span></div>`).join('')}</div>` : ''}
</section>`;
}

/* ── 区块：产品 ────────────────────────────────────────────────────────── */
function blkProducts(ctx) {
  const p = R.prefix(ctx.lang);
  const n = Number(o('block_products_n', '4')) || 4;
  const d = C.list('product', { per: n });
  const cats = C.productCats();
  if (!d.rows.length) return '';
  return `<section class="c-sec" id="goods">
  <div class="c-wrap">
    <div class="c-sec-t">
      <h2><small>Tea</small>当季茶品</h2>
      <p>${esc(o('block_products_desc', '按山头分，按年份排。每一款都标清楚是哪片林子、哪一天采的。'))}</p>
      <a class="c-more" href="${p}/product/">全部产品 →</a>
    </div>
    ${cats.length ? `<div class="c-tabs">
      <a href="${p}/product/" class="c-on">全部</a>
      ${cats.slice(0, 6).map(c => `<a href="${p}/product/${esc(c.slug)}/">${esc(c.name)}</a>`).join('')}
    </div>` : ''}
    <div class="c-goods">${d.rows.map(it => goodCard(ctx, it)).join('')}</div>
  </div>
</section>`;
}

function goodCard(ctx, it) {
  const p = R.prefix(ctx.lang);
  const price = String(it.description || '');
  const specs = it.specs.slice(0, 3).map(s => `<span>${esc(s.v || s.k)}</span>`).join('');
  const cover = it.cover
    ? `<img src="${esc(it.cover)}" alt="${esc(it.title)}" loading="lazy">`
    : `<div class="cake"></div>`;
  return `<article class="c-good">
  <a class="c-good-pic" href="${detailPath(ctx.lang, 'product', it.slug)}">${it.featured ? '<span class="c-badge">推荐</span>' : ''}${cover}</a>
  <div class="c-good-b">
    <h3><a href="${detailPath(ctx.lang, 'product', it.slug)}">${esc(it.title)}</a></h3>
    <p class="c-good-meta">${esc(it.excerpt || '')}</p>
    ${specs ? `<div class="c-good-spec">${specs}</div>` : ''}
    <div class="c-good-foot">
      ${price ? `<span class="c-price">${esc(price)}</span>` : '<span></span>'}
      <a class="c-ask" href="${p}/contact?p=${encodeURIComponent(it.title)}">询价</a>
    </div>
  </div>
</article>`;
}

/** 下载卡：文件名 + 大小 + 一句说明，直接是 <a download> */
function dlCard(ctx, it) {
  const url = it.fileUrl || '';
  const size = it.fileSize ? `<span class="c-dl-size">${esc(it.fileSize)}</span>` : '';
  const inner = `<div class="c-dl-ico" aria-hidden="true">
      <svg viewBox="0 0 24 24"><path d="M12 3v12"/><path d="M7.5 10.5 12 15l4.5-4.5"/><path d="M4 19h16"/></svg>
    </div>
    <div class="c-dl-b">
      <h3>${esc(it.title)}</h3>
      ${it.excerpt ? `<p>${esc(it.excerpt)}</p>` : ''}
      <div class="c-dl-meta">${size}${url ? '<span class="c-dl-go">下载</span>' : '<span class="c-dl-na">文件未上传</span>'}</div>
    </div>`;
  /* ★ 没有文件地址时渲染成 div 而不是 <a href="">：
     空 href 会让浏览器把当前页再打开一次，用户以为是"下载坏了"。 */
  return url
    ? `<a class="c-dl" href="${esc(url)}" download rel="noopener">${inner}</a>`
    : `<div class="c-dl c-dl-off">${inner}</div>`;
}

/** 招聘岗位卡：薪资在右上，地点/人数做标签 */
function jobCard(ctx, it) {
  const p = R.prefix(ctx.lang);
  const tags = it.specs.slice(0, 3).map(s => `<span>${esc(s.v)}</span>`).join('');
  return `<article class="c-job">
  <div class="c-job-h">
    <h3><a href="${detailPath(ctx.lang, 'job', it.slug)}">${esc(it.title)}</a></h3>
    ${it.description ? `<b class="c-job-pay">${esc(it.description)}</b>` : ''}
  </div>
  ${it.excerpt ? `<p class="c-job-lead">${esc(it.excerpt)}</p>` : ''}
  ${tags ? `<div class="c-good-spec">${tags}</div>` : ''}
  <a class="c-job-go" href="${detailPath(ctx.lang, 'job', it.slug)}">看岗位详情 →</a>
</article>`;
}

/* ── 区块：优势 ────────────────────────────────────────────────────────── */
function blkAdvantage() {
  /* ★ 默认空（2026-12-07 老吕第 3 条）：这四条是后月的卖点 ——
     「六座初制所」「一饼一码」「新茶放够时间」，客户照抄会被指着说是假话。
     没填就整块不出，填了才出现（corp.advantage，一行一条：图标|标题|说明）。 */
  const items = F.lines('advantage', [], ['i', 't', 'd']);
  if (!items.length) return '';
  const ICO = {
    pin: '<path d="M12 21s7-6.4 7-11a7 7 0 10-14 0c0 4.6 7 11 7 11z"/><circle cx="12" cy="10" r="2.6"/>',
    factory: '<path d="M3 21h18M5 21V9l7-5 7 5v12"/><path d="M9 21v-6h6v6"/>',
    clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3.5 2"/>',
    code: '<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><path d="M14 14h3v3h-3zM18 18h3v3h-3z"/>',
  };
  return `<section class="c-sec c-why" id="why">
  <div class="c-wrap">
    <div class="c-sec-t"><h2><small>Source</small>${esc(o('advantage_title', '为什么选我们'))}</h2></div>
    <div class="c-why-g">${items.slice(0, 4).map(x => `<div>
      <div class="c-why-ico"><svg viewBox="0 0 24 24">${ICO[x.i] || ICO.pin}</svg></div>
      <h3>${esc(x.t || '')}</h3>
      <p>${esc(x.d || '')}</p>
    </div>`).join('')}</div>
  </div>
</section>`;
}

/* ── 区块：工艺 ────────────────────────────────────────────────────────── */
function blkCraft() {
  const steps = F.lines('craft', [
    { t: '采：只采春秋两季', d: '春茶在清明前后，秋茶在白露之后。夏茶不采——雨水多，叶薄味淡。宁可少做，不做凑数的。' },
    { t: '炒：锅温看得见', d: '铁锅烧到约 200 度下叶，一锅四到五斤，抖闷结合。杀青不透会红梗，过头会焦边，全在手上。' },
    { t: '晒：靠太阳，不靠机器', d: '摊在竹席上，厚薄一致，日光萎凋四到六小时。阴天就等，烘干机出来的茶少了那层日头气。' },
    { t: '压：石磨，357 克', d: '传统石磨压制，饼形松紧适中，撬得开、醒得快。压完静置定型，再阴干七天。' },
  ], ['t', 'd']);
  const pic = String(o('craft_pic', '') || '').trim();

  /* ★★★ 没有配图时不能留一个空框（2026-12-02 老吕：「工艺图片没有」）
     ------------------------------------------------------------------
     原来的写法是 `<div class="c-craft-pic" ${有图 ? 塞 background-image : 什么都不塞}>`，
     没图时那一格是**有底色、无内容**的空块 —— 版面上一块空白，看着像图片加载失败。
     现在分两条路：
       · 后台配了图  → 用真图（客户自己拍的工序照最可信）
       · 没配图      → 画一个工序示意：四个编号圆环 + 连成的竖线 + 一句话
         它读起来是"四道工序"的图示，不是"缺图"，零图片依赖，永远不会坏。
     ★ 不拿商品图冒充工艺照：图注写"采/炒/晒/压"而图上是白底茶饼，那是造谣。 */
  const picBlk = pic
    ? `<div class="c-craft-pic" style="background-image:url('${esc(pic)}');background-size:cover"></div>`
    : `<div class="c-craft-pic is-diagram" aria-hidden="true">
        <div class="c-craft-steps">
          ${['采', '炒', '晒', '压'].map((n, i) => `<span class="c-craft-dot"><b>${i + 1}</b><i>${n}</i></span>`).join('')}
        </div>
        <p class="c-craft-note">四道工序，一道不减</p>
      </div>`;

  return `<section class="c-sec" id="craft">
  <div class="c-wrap">
    <div class="c-craft">
      <div>
        <div class="c-sec-t" style="margin-bottom:26px"><h2><small>Process</small>${esc(o('craft_title', '一片叶子到一饼茶'))}</h2></div>
        <div class="c-steps">${steps.slice(0, 6).map(s => `<div class="c-step">
          <div class="c-step-n"></div>
          <div><h3>${esc(s.t || '')}</h3><p>${esc(s.d || '')}</p></div>
        </div>`).join('')}</div>
      </div>
      ${picBlk}
    </div>
  </div>
</section>`;
}

/* ── 区块：案例 ────────────────────────────────────────────────────────── */
function blkCases(ctx) {
  const p = R.prefix(ctx.lang);
  const d = C.list('case', { per: 3 });
  if (!d.rows.length) return '';
  return `<section class="c-sec c-why" id="case">
  <div class="c-wrap">
    <div class="c-sec-t">
      <h2><small>Clients</small>${esc(o('case_title', '他们怎么用我们的茶'))}</h2>
      <p>${esc(o('case_desc', '茶空间、企业礼、连锁茶饮。同样的毛茶，三种用法。'))}</p>
    </div>
    <div class="c-cases">${d.rows.map(it => `<article class="c-case">
      ${it.cats.length ? `<span class="c-case-tag">${esc(it.cats[0].name)}</span>` : ''}
      <h3><a href="${detailPath(ctx.lang, 'case', it.slug)}">${esc(it.title)}</a></h3>
      <p>${esc(it.excerpt || '')}</p>
      ${it.specs.length ? `<div class="c-case-kpi">${it.specs.slice(0, 3).map(s =>
        `<div><b>${esc(s.v)}</b><span>${esc(s.k)}</span></div>`).join('')}</div>` : ''}
    </article>`).join('')}</div>
  </div>
</section>`;
}

/* ── 区块：关于 ────────────────────────────────────────────────────────── */
function blkAbout() {
  /* ★ 默认空（2026-12-07 老吕第 3 条）：这四条是后月的真实规模，
     换成别家就是"虚报产能"。填了才出现（corp.facts，一行一条：大数字|说明）。 */
  const facts = F.lines('facts', [], ['b', 's']);
  return `<section class="c-sec c-about" id="about">
  <div class="c-wrap">
    <div>
      <h2>${o('about_title', '') || esc(BRAND())}</h2>
      <div class="c-prose" style="margin-top:22px">
        ${o('about_p1', '') ? `<p>${esc(o('about_p1', ''))}</p>` : ''}
        ${o('about_p2', '') ? `<p>${esc(o('about_p2', ''))}</p>` : ''}
      </div>
      ${o('about_quote', '') ? `<blockquote class="quote">${esc(o('about_quote', ''))}</blockquote>` : ''}
    </div>
    ${facts.length ? `<div class="c-about-facts">${facts.slice(0, 4).map(f =>
      `<div><b>${esc(f.b || '')}</b><span>${esc(f.s || '')}</span></div>`).join('')}</div>` : ''}
  </div>
</section>`;
}

/* ── 区块：资讯 ────────────────────────────────────────────────────────── */
function blkNews(ctx) {
  const p = R.prefix(ctx.lang);
  const d = D.latest(ctx.lang, 4);
  if (!d || !d.length) return '';
  const main = d[0];
  const rest = d.slice(1, 4);
  const pic = (() => {
    try { return D.firstImage ? D.firstImage(main.content) : ''; } catch (e) { return ''; }
  })();
  return `<section class="c-sec" id="news">
  <div class="c-wrap">
    <div class="c-sec-t">
      <h2><small>Journal</small>${esc(o('news_title', '茶事'))}</h2>
      <p>${esc(o('news_desc', '山头的变化、工艺的争论、还有我们自己没想明白的问题。'))}</p>
      <a class="c-more" href="${p}/archives/">全部文章 →</a>
    </div>
    <div class="c-news">
      <article class="c-news-main">
        <div class="c-news-pic"${pic ? ` style="background-image:url('${esc(pic)}');background-size:cover"` : ''}></div>
        <div class="bd">
          <h3><a href="${p}${R.postUrl(ctx.lang, main.slug)}">${esc(main.title)}</a></h3>
          <p>${esc(main.excerpt || '')}</p>
        </div>
      </article>
      <div class="c-news-list">${rest.map(it => `<article class="c-news-item">
        <time>${esc(String(it.published_at || '').slice(0, 10))}</time>
        <h4><a href="${p}${R.postUrl(ctx.lang, it.slug)}">${esc(it.title)}</a></h4>
      </article>`).join('')}</div>
    </div>
  </div>
</section>`;
}

/* ── 区块：留言 ────────────────────────────────────────────────────────── */
function blkCta(ctx) {
  const p = R.prefix(ctx.lang);
  return `<section class="c-sec c-cta" id="cta">
  <div class="c-wrap">
    <div class="c-cta-in">
      <div>
        <h2>${esc(o('cta_title', ''))}</h2>
        ${o('cta_desc', '') ? `<div class="c-prose"><p>${esc(o('cta_desc', ''))}</p></div>` : ''}
        ${(() => {
          /* 电话与营业时间都可空：没留电话就别摆一块空号码区，
             营业时间也别硬塞「周一至周六 9:00–18:00」这种通用话。 */
          const tel = TEL();
          const h1 = o('hours', ''), h2 = o('hours2', '');
          if (!tel && !h1 && !h2) return '';
          return '<div class="c-cta-tel">' + (tel ? '<b>' + esc(tel) + '</b>' : '')
            + ((h1 || h2) ? '<span>' + esc(h1) + (h2 ? '<br>' + esc(h2) : '') + '</span>' : '')
            + '</div>';
        })()}
        <p style="margin-top:22px;font-size:14px;color:var(--ink-3);line-height:1.8">
          ${o('addr_full', '') ? '地址：' + esc(o('addr_full', '')) : ''}${o('addr2', '') ? '<br>办事处：' + esc(o('addr2')) : ''}
        </p>
      </div>
      ${formHtml(ctx, 'inquiry')}
    </div>
  </div>
</section>`;
}

/** 表单：字段从 corp_forms 读，加蜜罐与时间戳（防机器人） */
/**
 * 表单 HTML。
 * @param {string} [pfx] 类名前缀，默认 'c'（森林茶）。
 *   ★ 2026-12-02 加：另外三个主题的 CSS 里没有 `.c-fld`，直接复用会得到一堆
 *     裸 input。给个前缀让每个主题自己写样式，这才是"主题互不影响"。
 *     `c` 保持不变 → 森林茶与之前逐字节一致。
 */
function formHtml(ctx, key, preset, pfx) {
  const X = pfx || 'c';
  const f = C.form(key);
  if (!f || !f.enabled) return '';
  const p = R.prefix(ctx.lang);
  const fields = f.fields || [];
  /* ★ 有文件字段才用 multipart（2026-12-02）：enctype 一律写 multipart 会让
     纯文字表单多一层解析，没必要；只在真收附件时才换。 */
  const hasFile = fields.some(fd => fd.type === 'file');

  const rowOf = (fd) => {
    const req = fd.required ? ' required' : '';
    const reqMark = fd.required ? ' <i>*</i>' : '';
    const ph = fd.ph ? ` placeholder="${esc(fd.ph)}"` : '';
    const hint = fd.hint
      ? `<p class="${X}-fld-hint">${esc(fd.hint)}</p>` : '';

    /* ★ 文件字段（2026-12-02）：简历 / 近照。
       只收 pdf 与图片 —— 前台提交口连着公网，放开 doc/docx 就等于开了个网盘，
       而真正需要的（简历、照片）用 pdf + 图片完全够。
       `accept` 只是浏览器过滤，真正的判据在服务端（sniffDoc/sniffImage）。 */
    if (fd.type === 'file') {
      return `<div class="${X}-fld ${X}-fld-file">
        <label for="f_${esc(fd.k)}">${esc(fd.label)}${reqMark}</label>
        <input id="f_${esc(fd.k)}" name="${esc(fd.k)}" type="file"
          accept=".pdf,image/jpeg,image/png,image/webp"${req}>
        <span class="${X}-fld-pick" aria-hidden="true">选择文件</span>
        ${hint}</div>`;
    }
    /* 多选（不常用，但表单要能表达"都想要"） */
    if (fd.type === 'check') {
      const boxes = (fd.opts || []).map((x, i) => `<label class="${X}-chk">
        <input type="checkbox" name="${esc(fd.k)}" value="${esc(x)}" id="f_${esc(fd.k)}_${i}"><span>${esc(x)}</span></label>`).join('');
      return `<div class="${X}-fld ${X}-fld-check"><span class="${X}-fld-lab">${esc(fd.label)}${reqMark}</span>
        <div class="${X}-chks">${boxes}</div>${hint}</div>`;
    }
    if (fd.type === 'textarea') {
      return `<div class="${X}-fld"><label for="f_${esc(fd.k)}">${esc(fd.label)}${reqMark}</label>
        <textarea id="f_${esc(fd.k)}" name="${esc(fd.k)}"${ph}${req}></textarea>${hint}</div>`;
    }
    if (fd.type === 'select') {
      const opts = (fd.opts || []).map(x => `<option>${esc(x)}</option>`).join('');
      return `<div class="${X}-fld"><label for="f_${esc(fd.k)}">${esc(fd.label)}${reqMark}</label>
        <select id="f_${esc(fd.k)}" name="${esc(fd.k)}"${req}>${opts}</select>${hint}</div>`;
    }
    return `<div class="${X}-fld"><label for="f_${esc(fd.k)}">${esc(fd.label)}${reqMark}</label>
      <input id="f_${esc(fd.k)}" name="${esc(fd.k)}" type="${esc(fd.type || 'text')}"${ph}${req}>${hint}</div>`;
  };

  /* 两两一行：短的放一起，长的单独一行。
     ★ file / check / textarea 一律独占一行（2026-12-02）：
       文件框和复选框挤进半栏会很窄，手机上更难按。 */
  const solo = fields.filter(fd => ['textarea', 'file', 'check'].includes(fd.type));
  const short = fields.filter(fd => !['textarea', 'file', 'check'].includes(fd.type));
  let body = '';
  for (let i = 0; i < short.length; i += 2) {
    const pair = short.slice(i, i + 2);
    body += pair.length === 2
      ? `<div class="${X}-row2">${pair.map(rowOf).join('')}</div>`
      : rowOf(pair[0]);
  }
  /* 独行的按原顺序接在后面（文本域之前是文件还是多选，由字段表决定） */
  body += solo.map(rowOf).join('');

  /* 按钮文案按表单语义给（2026-12-02）：招聘页上是"投递简历"，样品页是"申请样品"，
     通用页才是"提交"。一句话的差别，但它是"这张表是干什么的"最直接的信号。 */
  const BTN = { apply: '投递简历', sample: '申请样品', inquiry: '发询价单', contact: '发送' };
  const btnLabel = BTN[key] || '提交';

  return `<form class="f" method="post" action="${p}/inquiry" id="corpForm"${hasFile ? ' enctype="multipart/form-data"' : ''}>
  <input type="hidden" name="form" value="${esc(key)}">
  <input type="hidden" name="_t" value="${Date.now()}">
  ${preset ? `<input type="hidden" name="page" value="${esc(preset)}">` : ''}
  <input type="text" name="_hp" value="" tabindex="-1" autocomplete="off" aria-hidden="true" class="${X}-hp">
  ${body}
  <button class="${X}-btn ${X}-btn-p" type="submit">${esc(btnLabel)}</button>
  <p class="${X}-f-hint">${esc(o('form_hint', '提交后进入后台收件箱，不会漏在某个邮箱里。我们不会把你的号码给别人。'))}</p>
</form>`;
}

/* ══════════════════════════════════════════════════════════════════════════
   页面
   ═══════════════════════════════════════════════════════════════════════ */

/** 首页：按区块配置顺序渲染 */
function defHome(ctx) {
  const blocks = C.blocks().filter(b => b.on);
  const map = {
    hero: () => blkHero(ctx),
    stats: () => '',            // 数据条已并入 hero
    products: () => blkProducts(ctx),
    advantage: () => blkAdvantage(ctx),
    craft: () => blkCraft(ctx),
    cases: () => blkCases(ctx),
    about: () => blkAbout(ctx),
    news: () => blkNews(ctx),
    cta: () => blkCta(ctx),
  };
  /* ★ 首页区块流里插一个插件槽（2026-12-03 · B8）：
     图集、客户墙、资质墙这类"展示型"插件默认放在 corp:home，
     不接这个槽它们就永远不显示 —— 而 manifest 里写着默认位置是首页。
     ★ 位置放在最后一个区块（cta）之前：先把话说完再放图，不要让图打断叙事。 */
  const parts = blocks.map(b => (map[b.k] ? map[b.k]() : '')).filter(Boolean);
  const homePlugins = pluginSlot(ctx, 'corp:home');
  const tail = (blocks.length && blocks[blocks.length - 1].k === 'cta') ? parts.pop() : '';
  const body = parts.join('\n') + (homePlugins ? '\n' + homePlugins : '') + (tail ? '\n' + tail : '');

  return {
    title: o('seo_title', '') || brandLine(),
    desc: o('seo_desc', '') || o('about_short', ''),
    body: head({ ...ctx, active: '' }) + '<main>' + body + '</main>'
      + pluginSlot(ctx, 'corp:footer') + pluginSlot(ctx, 'corp:float')
      + foot(ctx) + serviceFab(ctx),
    bare: true,
    noSide: true,
    pageType: 'corp-home',
    canonical: ctx.origin + R.prefix(ctx.lang) + '/',
    /* 分享缩略图（2026-12-02）：后台「搜索与分享 → 分享缩略图」，
       没配就用首屏大图 —— 微信转发时不能是一张空白卡片。 */
    ogImage: o('og_image', '') || o('hero_img', ''),
    /* ★ 首页给 Organization + LocalBusiness：搜「后月茶业」时应出公司卡片 */
    jsonld: graph([SEO.org(ctx.origin, ctx.lang)]),
  };
}

/** 列表：/product/  /product/<分类>/  /case/  /job/ */
function defListPage(ctx) {
  const type = ctx.corpType || 'product';
  const p = R.prefix(ctx.lang);
  const d = C.list(type, { cat: ctx.catId, page: ctx.page || 1, per: 12 });
  const cats = type === 'product' ? C.productCats() : [];
  /* 栏目名可配置：后月把「案例」改成了「茶山基地」，不是写死的四个词 */
  const title = type === 'product' ? (o('label_product', '茶品') || '茶品') : C.labelOf(type);

  const cards = d.rows.map(it => {
    if (type === 'product') return goodCard(ctx, it);
    if (type === 'job') return jobCard(ctx, it);
    if (type === 'download') return dlCard(ctx, it);
    if (type === 'doc') return `<article class="c-case">
      <h3><a href="${detailPath(ctx.lang, 'doc', it.slug)}">${esc(it.title)}</a></h3>
      <p>${esc(it.excerpt || '')}</p>
    </article>`;
    return `<article class="c-case">
      ${it.cats.length ? `<span class="c-case-tag">${esc(it.cats[0].name)}</span>` : ''}
      <h3><a href="${detailPath(ctx.lang, type, it.slug)}">${esc(it.title)}</a></h3>
      <p>${esc(it.excerpt || '')}</p>
    </article>`;
  }).join('');

  const pager = d.pages > 1 ? `<nav class="c-pager">${Array.from({ length: d.pages }, (_, i) => i + 1)
    .map(n => n === d.page ? `<b>${n}</b>` : `<a href="?page=${n}">${n}</a>`).join('')}</nav>` : '';

  const body = `<section class="c-sec" style="padding-top:48px">
  <div class="c-wrap">
    <div class="c-sec-t">
      <h1><small>${EN_LABEL[type] || ''}</small>${esc(title)}</h1>
      <p>${esc(o('list_desc_' + type, type === 'product' ? '按山头分，按年份排。每一款都标清楚是哪片林子、哪一天采的。' : ''))}</p>
    </div>
    ${cats.length ? `<div class="c-tabs">
      <a href="${p}/product/"${!ctx.catId ? ' class="c-on"' : ''}>全部</a>
      ${cats.map(c => `<a href="${p}/product/${esc(c.slug)}/"${ctx.catId === c.id ? ' class="c-on"' : ''}>${esc(c.name)}</a>`).join('')}
    </div>` : ''}
    ${d.rows.length
      ? `<div class="${type === 'product' ? 'c-goods' : type === 'job' ? 'c-jobs' : 'c-cases'}">${cards}</div>${pager}`
      : `<p class="c-empty">还没有内容。</p>`}
  </div>
</section>`;

  return {
    title: title + ' · ' + BRAND(),
    desc: o('seo_desc', '') || o('about_short', ''),
    body: head({ ...ctx, active: 'goods' }) + '<main>' + body + '</main>' + foot(ctx) + serviceFab(ctx),
    bare: true, noSide: true, pageType: 'corp-list',
    jsonld: graph([
      SEO.org(ctx.origin, ctx.lang),
      SEO.breadcrumb(ctx.origin, ctx.lang, [
        { name: '首页', path: '/' },
        { name: title, path: '/' + C.segOf(type) + '/' },
      ]),
    ]),
  };
}

/** 详情：/product/<slug>.html 等 */
function defSinglePage(ctx) {
  const it = ctx.item;
  const p = R.prefix(ctx.lang);
  const type = it.type;
  const title = C.labelOf(type);

  /* ★ 企业专页（doc）：品牌故事 / 健康茶 / 资质这类长文。
     它们没有价格、没有参数表、没有询盘表单，用产品那套两栏会显得空。
     所以单独一支：单栏 760px、正文开头一段大字导语、底部回到询盘的入口。
     正文渲染复用 md.render（与博客同一套 Markdown），不另造一个编辑器。 */
  if (type === 'doc') return defDocPage(ctx, it, title, p);

  const specs = it.specs.length ? `<div class="c-d-spec">${it.specs.map(s =>
    `<div><dt>${esc(s.k)}</dt><dd>${esc(s.v)}</dd></div>`).join('')}</div>` : '';

  const gallery = it.gallery.length ? `<div class="c-d-gal">${it.gallery.map(g =>
    `<img src="${esc(g)}" alt="${esc(it.title)}" loading="lazy">`).join('')}</div>` : '';

  const body = `<section class="c-sec" style="padding-top:44px">
  <div class="c-wrap">
    <nav class="c-crumb"><a href="${p}/">首页</a> <span>/</span>
      <a href="${p}/${C.segOf(type)}/">${esc(title)}</a>
      <span>/</span> <b>${esc(it.title)}</b></nav>

    <div class="c-d-wrap">
      <div class="c-d-pic">${it.cover ? `<img src="${esc(it.cover)}" alt="${esc(it.title)}">` : '<div class="cake"></div>'}</div>
      <div class="c-d-b">
        <h1>${esc(it.title)}</h1>
        ${it.excerpt ? `<p class="c-d-lead">${esc(it.excerpt)}</p>` : ''}
        ${specs}
        ${type === 'product' ? `<div class="c-d-act">
          <a class="c-btn c-btn-p c-btn-lg" href="${p}/contact?p=${encodeURIComponent(it.title)}">索取样品 / 询价</a>
          <a class="c-btn c-btn-g c-btn-lg" href="${p}/product/">看其他茶品</a>
        </div>` : ''}
      </div>
    </div>

    ${gallery}
    ${(() => {
      /* ★ 商品「文字化」版式（2026-12-03）：有 product-data/<slug>.json 就用新版式，
         没有就**原样回落** md.render —— 23 款做完之前，没做的页面一个字节都不变。
         ★ 为什么放在 c-d-body 里：外层 .c-d-body 是既有的正文容器（字体、间距都由它给），
           新版式只接管"里面怎么排"。这样五个主题的字号口径不用各写一遍。 */
      const PT = require('./product-text');
      const html = PT.render(it.slug);
      if (!html) return `<div class="article-content c-d-body">${require('./md').render(it.content || '')}</div>`;
      return `<div class="article-content c-d-body has-pt">${html}</div>` + PT.script();
    })()}
    ${type === 'product' ? `<div class="c-d-form"><h2>就这款，聊聊</h2>${formHtml(ctx, 'inquiry', it.title)}</div>` : ''}
    ${type === 'download' && it.fileUrl ? `<p style="margin-top:24px">
      <a class="btn btn-p btn-lg" href="${esc(it.fileUrl)}" download rel="noopener">下载这个文件${it.fileSize ? '（' + esc(it.fileSize) + '）' : ''}</a></p>` : ''}
    ${type === 'job' ? `<div class="c-d-form"><h2>投递这个岗位</h2>
      <p class="c-muted">${esc(o('job_how', '把简历发到下面的地址，或直接在下方留言。我们看完了会回你，不管成不成。'))}</p>
      ${o('mail', '') ? `<p><b>邮箱：</b>${esc(o('mail'))}</p>` : ''}
      ${formHtml(ctx, 'contact', '应聘：' + it.title)}</div>` : ''}
  </div>
</section>`;

  return {
    title: it.title + ' · ' + BRAND(),
    desc: it.excerpt || o('seo_desc', '') || o('about_short', ''),
    ogImage: it.cover,
    body: head({ ...ctx, active: 'goods' }) + '<main>' + body + '</main>' + foot(ctx) + serviceFab(ctx),
    bare: true, noSide: true, pageType: 'corp-single',
    jsonld: graph([
      SEO.org(ctx.origin, ctx.lang),
      SEO.breadcrumb(ctx.origin, ctx.lang, [
        { name: '首页', path: '/' },
        { name: title, path: '/' + C.segOf(type) + '/' },
        /* ★ 面包屑的末级也必须是 /product/<slug>.html（带类型前缀）。
           写成 /<slug>.html 在页面上看不出来，但爬虫拿到的是 404 地址 ——
           搜索结果里那一行面包屑会缺失。用 SEO.detailUrl 拼，与 Product 同一个函数。 */
        { name: it.title, path: SEO.detailUrl('', ctx.lang, type, it.slug) },
      ]),
      type === 'product' ? SEO.product(it, ctx.origin, ctx.lang) : null,
      type === 'job' ? SEO.jobPosting(it, ctx.origin, ctx.lang) : null,
    ]),
  };
}

/**
 * 企业专页（品牌故事 / 健康茶 / 资质）。
 * ★ 与产品详情共用 head/foot/面包屑，但主体是"文章"而不是"商品卡"：
 *   单栏、首段放大、正文用 article-content 的中文排版口径（17px/1.78）。
 */
function defDocPage(ctx, it, title, p) {
  const body = `<section class="c-sec" style="padding-top:44px">
  <div class="c-wrap">
    <nav class="c-crumb"><a href="${p}/">首页</a> <span>/</span>
      <a href="${p}/${C.segOf('doc')}/">${esc(title)}</a>
      <span>/</span> <b>${esc(it.title)}</b></nav>
    <div class="c-doc">
      <h1>${esc(it.title)}</h1>
      ${it.excerpt ? `<p class="c-doc-lead">${esc(it.excerpt)}</p>` : ''}
      ${it.cover ? `<figure class="c-doc-fig"><img src="${esc(it.cover)}" alt="${esc(it.title)}"></figure>` : ''}
      <div class="article-content c-doc-body">${require('./md').render(it.content || '')}</div>
      <div class="c-doc-foot">
        <p>${esc(o('doc_foot', '还有别的想问？直接留言，我们看完了就回。'))}</p>
        <a class="c-btn c-btn-p" href="${p}/contact?p=${encodeURIComponent(it.title)}">联系我们</a>
      </div>
    </div>
  </div>
</section>`;

  return {
    title: it.title + ' · ' + BRAND(),
    desc: it.excerpt || o('seo_desc', '') || o('about_short', ''),
    ogImage: it.cover,
    body: head({ ...ctx, active: '' }) + '<main>' + body + '</main>' + foot(ctx) + serviceFab(ctx),
    bare: true, noSide: true, pageType: 'corp-doc',
    jsonld: graph([
      SEO.org(ctx.origin, ctx.lang),
      SEO.breadcrumb(ctx.origin, ctx.lang, [
        { name: '首页', path: '/' },
        { name: title, path: '/' + C.segOf('doc') + '/' },
        { name: it.title, path: SEO.detailUrl('', ctx.lang, 'doc', it.slug) },
      ]),
    ]),
  };
}

/**
 * 「查看地图」按钮。
 * ★ 用坐标拼 URI，不嵌 iframe 地图 —— iframe 会拖慢首屏（第三方脚本 300KB+）、
 *   还把一条外链埋进页面（CDN 挂了页面就破相）。点开跳系统地图，手机上能直接导航。
 * ★ 没填坐标就不出按钮：出一个点了跳不到地方的按钮，比没有更糟。
 * ★ 高德 URI 的 `q` 用「坐标,名称」格式，`uri.amap.com/marker` 是三端通用的，
 *   不做坐标系转换（后台提示里写清"填高德/腾讯上的坐标"）。
 */
function mapBtn() {
  const lat = o('lat', '');
  const lng = o('lng', '');
  if (!/^-?\d+(\.\d+)?$/.test(lat) || !/^-?\d+(\.\d+)?$/.test(lng)) return '';
  /* 地图搜索词：公司全称 → 品牌名 → 详细地址，取第一个有的。
     ★ 原来兜底是「品牌 + 茶业」，客户没填全称时地图会去搜一个不存在的公司。 */
  const name = encodeURIComponent(o('company', '') || BRAND() || o('addr_full', ''));
  const href = `https://uri.amap.com/marker?position=${lng},${lat}&name=${name}&src=corp&coordinate=gaode&callnative=1`;
  return `<p style="margin-top:16px">
    <a class="btn btn-g" href="${href}" target="_blank" rel="noopener">
      <svg viewBox="0 0 24 24" style="width:16px;height:16px;stroke:currentColor;fill:none;stroke-width:1.7" aria-hidden="true">
        <path d="M12 21s7-6.4 7-11a7 7 0 10-14 0c0 4.6 7 11 7 11z"/><circle cx="12" cy="10" r="2.6"/></svg>
      在地图上查看</a>
  </p>`;
}

/* ══════════════════════════════════════════════════════════════════════════
   每个表单的独立投递页（2026-12-02）
   ----------------------------------------------------------------------------
   ★ 老吕：「每个表单都做专门的投递页面，分析每一个表单的个性，都做更适合的独立页面。」
   ★ 为什么不能共用一页
     四个表单面对的是四种人，办的是四件事：
       采购来问价 —— 他要看量、价、发货，怕的是"报了价没下文"
       想试的来要样品 —— 他要填地址，关心"多久到、要不要运费"
       求职者来投简历 —— 他要上传附件，关心"这个岗位还招不招、我该准备什么"
       其他一切 —— 可能只是问一句"你们在哪"
     共用一页就只能取交集，字段删到只剩姓名电话，四种人都觉得"这表不是给我填的"。
   ★ 怎么做到"个性"而不是"四张一样的表"
     左栏（aside）承载**这张表专属的信息**，右栏是表单本身：
       询价：报价三问（起订 / 发货 / 账期）+ 一张"我们不做的事"清单
       样品：像一张寄件单（20 克 / 运费我们出 / 三天到）+ 四步说明
       投递：正在招的岗位（从 job 内容实时取）+ 我们怎么看你这份简历
       留言：地址、电话、营业时间、地图
     数据全来自后台（岗位来自 job 类型、联系方式来自设置），不写死。
   ══════════════════════════════════════════════════════════════════════════ */

/**
 * 表单 key → 前台页面路径（唯一实现，2026-12-02）
 * ★ 与 lib/corp-route.js 的 formPath 必须一致：那边管回跳，这边管链接。
 *   两处都存在的理由是"视图层不该依赖路由层"，但值只有一份定义在这里 ——
 *   route 里那份是同一个字符串，闸门会断言两边一致（check-corp-admin）。
 */
function formPathOf(key) {
  const k = String(key || '');
  if (!k) return '/contact';
  return '/contact/' + (k === 'contact' ? 'message' : k);
}

/** 营业时间第二行：与 hours 重复时不显示（配置里两格常写同一个时间） */
function hours2Line() {
  const H1 = String(o('hours', '') || '').trim();
  const H2 = String(o('hours2', '') || '').trim();
  const n = s => String(s || '').replace(/[^\d]/g, '');
  return H2 && n(H1) !== n(H2) ? H2 : '';
}

/**
 * 插件插槽（唯一入口，2026-12-03）
 *
 * 主题与默认视图都调这一个函数，不直接 require('./plugins')：
 * ① 统一兜异常（插件坏了不能把整页拖下水）
 * ② 统一补 ctx（插件要用 pathname 判断"是不是首页"这类信息）
 * ③ 将来加"按语言过滤"之类的规则，只改这里
 */
function pluginSlot(ctx, slot, pos, over) {
  try {
    const P = require('./plugins');
    const c2 = { ...ctx, pathname: (ctx && ctx.pathname) || '' };
    return P.render(c2, slot, { pos: pos || '', ...(over || {}) });
  } catch (e) {
    /* ★ 插件系统整体不可用（表没建、manifest 坏）时，页面必须照常出。
       这里吞掉异常是**故意的**，但要留日志，否则永远不知道插件为什么没出现。 */
    console.error('[corp-views] pluginSlot 失败 slot=' + slot + '：' + (e && e.message));
    return '';
  }
}

/** 四张投递页的入口卡片（公用片段，2026-12-02）
 *  ★ 为什么要公用：五个主题各自实现了 contactPage，如果每个主题各写一遍入口，
 *    改文案就要改五处，漏一处就有个主题少了"投递简历"的入口。
 *    结构只有一份（cf-entries / cf-entry），样式各主题自己写（和各主题的 cf-* 一起）。
 *  ★ 只列启用且有字段的表单：后台关掉哪个，这里就不出现哪个。 */
function formEntries(ctx) {
  const p = R.prefix(ctx.lang);
  const CARDS = {
    inquiry: { t: '询价与批发', d: '报个量，按量给价。散客买一饼也在这一页。' },
    sample: { t: '申请样品', d: '20 克一份，运费我们出。' },
    apply: { t: '投递简历', d: '在招岗位与要求，简历可以直接传。' },
    contact: { t: '其他留言', d: '想聊什么都行，我们都会看。' },
  };
  /* 顺序按业务重要性：先谈生意（询价、样品），再谈人（投递），最后才是其他 */
  const ORDER = ['inquiry', 'sample', 'apply', 'contact'];
  const rank = k => { const i = ORDER.indexOf(k); return i < 0 ? 99 : i; };
  let forms = [];
  try { forms = C.forms(true) || []; } catch (e) { forms = []; }
  const items = forms
    .filter(f => f.key && !String(f.key).startsWith('_'))
    .filter(f => Array.isArray(f.fields) && f.fields.length)
    .sort((a, b) => rank(a.key) - rank(b.key))
    .map(f => {
      const c = CARDS[f.key] || { t: f.name, d: '' };
      return `<a class="cf-entry" href="${p}${formPathOf(f.key)}">
      <b>${esc(c.t)}</b><span>${esc(c.d)}</span><i>→</i></a>`;
    }).join('');
  return items ? `<div class="cf-entries">${items}</div>` : '';
}

/**
 * 四张表各自的"个性"。只放版式与文案，字段本身仍由 corp_forms 决定。
 * `need` = 这一页左侧要拉什么数据。
 */
function formProfile(key) {
  const P = {
    inquiry: {
      kicker: 'Wholesale',
      h1: '询价与批发',
      sub: '报个量，我们按量给价。散客买一饼也在这一页，不用换地方。',
      points: [
        { b: '起订量', t: '批发 5 饼起，散客 1 饼也发。' },
        { b: '发货', t: o('faq_ship', '') },
        { b: '账期', t: '首次合作款到发货；老客户可谈月结。' },
      ],
      note: '我们不做的：不压价换量、不换料充数、不接"照着某款做便宜版"。',
      kind: 'list',
    },
    sample: {
      kicker: 'Sample',
      h1: '申请样品',
      sub: '20 克一份，一份够泡三次。运费我们出，不用你付邮费。',
      steps: [
        { t: '填这张单', d: '收件信息填全，地址写清省市区。' },
        { t: '我们挑茶', d: '按你说的方向配 2–3 款，当天装袋。' },
        { t: '顺丰发出', d: '一般 48 小时内发出。' },
        { t: '喝完给句反馈', d: '好喝不好喝都说，比订单有用。' },
      ],
      kind: 'steps',
    },
    apply: {
      kicker: 'Careers',
      h1: '投递简历',
      sub: '简历可以没有，但得让我们知道你会干什么、想干什么。',
      jobsTitle: '现在在招',
      jobsFallback: '暂时没有公开岗位，也欢迎投——我们常年缺懂茶的人。',
      /* ★ 为什么不只放岗位列表（2026-12-02）：在招岗位常常只有一两条，
         左边一栏只有两行字，整页上半部分会空掉一大块。
         求职者最想知道的其实是"你们会怎么看我这份简历"，
         把这句话拆成三条，既填住版面，也真的回答了问题。 */
      points: [
        { b: '做过什么茶', t: '采过、炒过、压过、卖过，说得出季节和山头，比年限有用。' },
        { b: '能不能待住', t: '制茶是慢活。上一份工作干了多久，我们会看。' },
        { b: '愿不愿意下茶山', t: '办公室的岗位也要在春茶季上过一次山，不然写不出好东西。' },
      ],
      note: '投完五天内没回音，就是这次不合适；简历我们只留在这个收件箱里，不外传。',
      kind: 'jobs',
    },
    contact: {
      kicker: 'Contact',
      h1: '联系我们',
      sub: '电话最快。不着急的事写在下面，我们都会看。',
      kind: 'contact',
    },
  };
  return P[key] || P.contact;
}

/** 左栏：按个性渲染 */
function formAside(ctx, key, prof) {
  const p = R.prefix(ctx.lang);

  if (prof.kind === 'jobs') {
    /* 在招岗位：直接从 job 类型取，后台改了这里就变 —— 不写死 */
    const jobs = (() => { try { return C.list('job', { per: 5 }).rows || []; } catch (e) { return []; } })();
    const list = jobs.length
      ? `<ul class="cf-jobs">${jobs.map(j => `<li>
          <a href="${esc(detailPath(ctx.lang, 'job', j.slug))}">${esc(j.title)}</a>
          ${j.description ? `<i>${esc(j.description)}</i>` : ''}</li>`).join('')}</ul>`
      : `<p class="cf-note">${esc(prof.jobsFallback || '')}</p>`;
    return `<aside class="cf-aside">
      <h2 class="cf-h2">${esc(prof.jobsTitle || '现在在招')}</h2>
      ${list}
      ${prof.points ? `<dl class="cf-points">${prof.points.map(x => `<div>
        <dt>${esc(x.b)}</dt><dd>${esc(x.t)}</dd></div>`).join('')}</dl>` : ''}
      <p class="cf-note">${esc(prof.note || '')}</p>
    </aside>`;
  }

  if (prof.kind === 'steps') {
    return `<aside class="cf-aside">
      <ol class="cf-steps">${(prof.steps || []).map((s, i) => `<li>
        <b>${i + 1}</b><div><h3>${esc(s.t)}</h3><p>${esc(s.d)}</p></div></li>`).join('')}</ol>
    </aside>`;
  }

  if (prof.kind === 'list') {
    return `<aside class="cf-aside">
      <dl class="cf-points">${(prof.points || []).map(x => `<div>
        <dt>${esc(x.b)}</dt><dd>${esc(x.t)}</dd></div>`).join('')}</dl>
      ${prof.note ? `<p class="cf-note">${esc(prof.note)}</p>` : ''}
    </aside>`;
  }

  /* contact：地址电话 + 地图 */
  const addr = o('addr_full', '');
  /* ★ 营业时间两格去重（2026-12-02）：hours / hours2 是给"上午 X、下午 Y"这类
     分时段用的，实际配置里两格写的是同一个时间 ±（"09:00–20:00" 与 "9:00 – 18:00"），
     直接拼出来就是"09:00–20:00 9:00 – 18:00"两串时间挨着，读者以为有两个营业时间。
     判据：去掉所有非数字后如果一致，就只显示第一格。 */
  const normT = s => String(s || '').replace(/[^\d]/g, '');
  const H1 = String(o('hours', '') || '').trim();
  const H2 = String(o('hours2', '') || '').trim();
  const hoursLine = H2 && normT(H1) !== normT(H2) ? H1 + '　' + H2 : H1;
  return `<aside class="cf-aside">
    <div class="cf-tel"><b>${esc(TEL())}</b>
      <span>${esc(hoursLine)}</span></div>
    <p class="cf-note">${esc(addr)}${o('addr2', '') ? '<br>办事处：' + esc(o('addr2')) : ''}
      ${o('mail', '') ? '<br>' + esc(o('mail')) : ''}</p>
    ${require('./map').card({ ns: 'corp', zoom: 16, cls: 'mp-form' })}
  </aside>`;
}

/**
 * 某个表单的独立投递页。
 * 路由：/contact/inquiry｜/contact/sample｜/contact/apply｜/contact/message
 * ★ 表单不存在或已关闭 → 返回 null，调用方按 404 处理（不让客户点进空页面）。
 */
function defFormPage(ctx, key) {
  const f = C.form(key);
  if (!f || !f.enabled) return null;
  const prof = formProfile(key);
  const p = R.prefix(ctx.lang);
  const sent = String((ctx.url && ctx.url.searchParams.get('sent')) || '') === '1';
  const err = String((ctx.url && ctx.url.searchParams.get('err')) || '');

  /* 提交成功后就地显示"收到了"，而不是跳走 —— 客户刚填完，最想确认的是"送到了吗"。
     ★ 同时把表单保留在下面（不隐藏）：想再投一份（比如帮同事投）不用重新进页面。 */
  const banner = sent
    ? `<div class="cf-ok"><b>收到了</b><p>${esc(f.success_msg || '已收到。')}</p></div>`
    : (err ? `<div class="cf-err"><b>没发出去</b><p>${esc(err)}</p></div>` : '');

  const body = `<section class="cf-sec">
  <div class="cf-wrap">
    <div class="cf-hd">
      <p class="cf-kicker">${esc(prof.kicker || '')}</p>
      <h1>${esc(prof.h1)}</h1>
      <p class="cf-lead">${esc(prof.sub || '')}</p>
    </div>
    ${banner}
    <div class="cf-form-wrap">
      ${formAside(ctx, key, prof)}
      <div class="cf-main">
        ${pluginSlot(ctx, 'corp:contact', 'before-form')}
        ${formHtml(ctx, key, ctx.preset || '', 'cf')}
        ${pluginSlot(ctx, 'corp:contact', 'after-form')}
      </div>
    </div>
    <p class="cf-back"><a href="${p}/contact">← 所有联系方式</a></p>
  </div>
</section>`;

  return {
    title: prof.h1 + ' · ' + BRAND(),
    desc: prof.sub || '',
    body: head({ ...ctx, active: '' }) + '<main>' + body + '</main>' + foot(ctx) + serviceFab(ctx),
    bare: true, noSide: true, pageType: 'corp-form',
    jsonld: graph([
      SEO.org(ctx.origin, ctx.lang),
      SEO.breadcrumb(ctx.origin, ctx.lang, [
        { name: '首页', path: '/' }, { name: '联系我们', path: '/contact' }, { name: prof.h1, path: '/contact/' + key },
      ]),
    ]),
  };
}

/** 联系我们 = 总台（2026-12-02 改）
 *  ★ 为什么不再把表单直接嵌在这一页
 *    四张表各有独立页面之后，这一页的角色变了：它是"你要办哪件事"的岔路口，
 *    不是"随便填点什么"的兜底。所以先给四个入口（各自一句"点这里会发生什么"），
 *    再放电话/地址/地图；通用留言表单留在页面底部，方便只想问一句话的人。
 *  ★ 入口只列**启用且有字段**的表单：客户在后台关掉哪个，这里就不出现哪个。 */
function defContactPage(ctx) {
  const p = R.prefix(ctx.lang);
  const addr = o('addr_full', '');
  /* 入口卡片统一走 formEntries()：五个主题共用同一份结构，改文案只改一处 */
  const body = `<section class="c-sec" style="padding-top:48px">
  <div class="c-wrap">
    <div class="cf-sec-t"><h1><small>Contact</small>联系我们</h1></div>
    <p class="cf-lead" style="max-width:40em">要报价、要样品、要投简历、只想问一句——分开走，填的东西不一样，回得也快。</p>
    ${formEntries(ctx)}
    ${pluginSlot(ctx, 'corp:contact', 'after-form')}
    <div class="c-cta-in" style="margin-top:clamp(30px,4vw,48px)">
      <div>
        ${(() => {
          /* 与首页 CTA 同一条口径：没有电话就不摆号码块（原来是 `<b></b>` 空着） */
          const tel = TEL(), h1 = o('hours', ''), h2 = hours2Line();
          if (!tel && !h1 && !h2) return '';
          return '<div class="c-cta-tel">' + (tel ? '<b>' + esc(tel) + '</b>' : '')
            + ((h1 || h2) ? '<span>' + esc(h1) + (h2 ? '<br>' + esc(h2) : '') + '</span>' : '')
            + '</div>';
        })()}
        <p style="margin-top:22px;font-size:15px;color:var(--ink-2);line-height:1.85">
          ${addr ? '地址：' + esc(addr) : ''}
          ${o('addr2', '') ? '<br>办事处：' + esc(o('addr2')) : ''}
          ${o('mail', '') ? '<br>邮箱：' + esc(o('mail')) : ''}
          ${o('wechat', '') ? '<br>微信：' + esc(o('wechat')) : ''}
        </p>
        ${require('./map').card({ ns: 'corp', zoom: 16, cls: 'mp-contact' })}
      </div>
      ${formHtml(ctx, 'contact', ctx.preset || '')}
    </div>
  </div>
</section>`;
  return {
    title: '联系我们 · ' + BRAND(),
    /* 分享描述：只拼真有值的那几段，不留「电话 · 」这种断头 ——
       原来这里默认硬写后月的地址，客户分享出去就是别人的地址。 */
    desc: [TEL() ? '电话 ' + TEL() : '', o('addr_full', '')].filter(Boolean).join(' · ') || ('联系我们 · ' + BRAND()),
    body: head({ ...ctx, active: '' }) + '<main>' + body + '</main>' + foot(ctx) + serviceFab(ctx),
    bare: true, noSide: true, pageType: 'corp-contact',
    jsonld: graph([
      SEO.org(ctx.origin, ctx.lang),
      SEO.breadcrumb(ctx.origin, ctx.lang, [
        { name: '首页', path: '/' }, { name: '联系我们', path: '/contact' },
      ]),
    ]),
  };
}

/* ── 对外入口：先问主题，主题没有就用下面的默认实现 ──────────────────────
   ★ 这几个 wrapper 是新加的（2026-12-02）。四个主题各自实现自己的 home/
     listPage/singlePage/contactPage/head/foot，互不引用；本文件只负责"派发"。
     调用点（server.js / corp-route）一个字都不用改。 */
function home(ctx) { return pick(ctx, 'home') || defHome(ctx); }
function listPage(ctx) { return pick(ctx, 'listPage') || defListPage(ctx); }
function singlePage(ctx) { return pick(ctx, 'singlePage') || defSinglePage(ctx); }
/** 独立投递页：主题可覆盖（themes/<n>/views.js 里写 formPage(ctx) 就整函数换掉）
 *  ★ key 通过 ctx.formKey 传给主题（pick 的第三个参数是"当 ctx 用"，不能直接塞字符串）。 */
function formPage(ctx, key) {
  const c2 = { ...ctx, formKey: key };
  return pick(c2, 'formPage') || defFormPage(c2, key);
}
function contactPage(ctx) { return pick(ctx, 'contactPage') || defContactPage(ctx); }
function head(ctx) { return pick(ctx, 'head') || defHead(ctx); }
function foot(ctx) { return pick(ctx, 'foot') || defFoot(ctx); }

module.exports = { home, listPage, singlePage, contactPage, formPage, formHtml, head, foot, serviceFab, api };

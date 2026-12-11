'use strict';
/* ============================================================================
   企业站主题 · 朱砂（corp-zhusha）
   ----------------------------------------------------------------------------
   定位：品牌红满版。红用的就是后月官网自己的 --accent（#C0392B，抓自
   www.houyue.com 的 `<style>:root{--accent:#C0392B}`），不是另配一个红。
   这一版给"演示与招商"用：色带交替（米纸 / 深红 / 白），一眼能记住。

   ★ 独立性（与另外四套并列的第三层保证）：
     · 类名 zs- 前缀，与 c- / sj- / hj- / ys- 没有一条规则相交；
     · 本文件整函数实现六个页面，不 require corp-views；
     · 只用 A 传进来的公共能力（取数、拼链接、渲染 markdown、SEO、表单）。

   ★ 红底上只放白字：`#c0392b` 上白字 5.44:1 过 AA，墨字只有 3.2:1 不能用。
     金色（#c8a45c）在红底上 2.3:1，只能做细线/描边，不能承载文字。
   ========================================================================== */

/* 本地转义：本文件不 require 任何 lib（独立性第 3 条），所以自带一份。
   ★ 与 md.js 的 esc 等价：& < > " 四个字符全覆盖，属性与文本都能用。 */
function esc(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

/** 印章式小标：一块红色实心方块 + 白字，用来替代"英文字母小字" */
function seal(txt) {
  /* 导航（2026-12-03 · B4）：库里配过就接管，没配过保留朱砂原样。 */
  const _navDefault = `<a href="${p}/product/">${A.esc(A.label('product', '茶品'))}</a>
    <a href="${p}/case/">${A.esc(A.labelOf('case'))}</a>
    <a href="${p}/doc/${A.esc(A.o('doc_health', 'health-tea'))}.html">健康茶</a>
    <a href="${p}/doc/${A.esc(A.o('doc_about', 'about'))}.html">关于</a>
    <a href="${p}/contact">联系</a>`;
  const navLinks = A.navList(p) || _navDefault;

  return `<i class="zs-seal">${esc(txt)}</i>`;
}

/**
 * 页面小标题：红印章 + 中文标题 + 一句说明。
 * ★ `tag` 决定用 h1 还是 h2 —— 每页**必须恰好一个 h1**：
 *   首页的 h1 是首屏大标题，所以下面的章节都是 h2；
 *   列表页 / 联系页没有别的大标题，标题本身就是 h1。
 *   第一版这里一律出 h2，结果四个页面"没有 h1"（闸门逮到的），
 *   SEO 上也等于告诉搜索引擎"这一页没有主题"。
 */
function secHead(txt, title, note, more, tag) {
  const T = tag === 'h1' ? 'h1' : 'h2';
  return `<div class="zs-sh">
    <div class="zs-sh-l">${seal(txt)}<${T}>${esc(title)}</${T}></div>
    ${note ? `<p>${esc(note)}</p>` : ''}
    ${more || ''}
  </div>`;
}

function head(ctx, A) {
  const p = A.R.prefix(ctx.lang);
  const nav = [
    /* 「读懂后月」→ 读配置（2026-12-07 老吕第 3 条）：这一项是"关于"，标题该由客户定，
       默认给中性的「关于我们」。A.label('doc', fb) 优先读 corp.label_doc。 */
    ['product', A.label('product', '茶品')], ['case', A.labelOf('case')], ['doc', A.label('doc', '关于我们')], ['contact', '联系'],
  ];
  return `<div class="zs-top"><div class="zs-in">
  <span>${A.esc(A.o('topbar', '原产地直发 · 满 99 元包邮 · 15 天退换'))}</span>
  <span class="zs-top-r">${A.esc(A.o('hours', '09:00–20:00'))}　<a href="tel:${A.esc(String(A.TEL()).replace(/[^\d+]/g, ''))}">${A.esc(A.TEL())}</a></span>
</div></div>
<header class="zs-hd"><div class="zs-in zs-hd-in">
  <a class="zs-logo" href="${p}/"><b>${A.esc(A.BRAND())}</b>${A.BRAND_EN() ? '<i>' + A.esc(A.BRAND_EN()) + '</i>' : ''}</a>
  <nav class="zs-nav">
    ${navLinks}
  </nav>
  <a class="zs-buy" href="${p}/contact">索取样品</a>
</div></header>`;
}

function foot(ctx, A) {
  const p = A.R.prefix(ctx.lang);
  return `<footer class="zs-ft">
  <div class="zs-in">
    <div class="zs-ft-g">
      <div>
        <b class="zs-ft-logo">${A.esc(A.BRAND())}${A.SLOGAN() ? `<i>${A.esc(A.SLOGAN())}</i>` : ''}</b>
        <p>${A.esc(A.o('about_short', ''))}</p>
      </div>
      <div><h4>买茶</h4><p>
        <a href="${p}/product/">全部茶品</a><a href="${p}/product/lan/">兰系列</a>
        <a href="${p}/contact">批量与定制</a></p></div>
      <div><h4>读懂</h4><p>
        <a href="${p}/doc/${A.esc(A.o('doc_health', 'health-tea'))}.html">森林茶与健康茶</a>
        <a href="${p}/doc/${A.esc(A.o('doc_honor', 'honor'))}.html">资质与检测</a>
        <a href="${p}/doc/${A.esc(A.o('doc_about', 'about'))}.html">关于${A.esc(A.BRAND())}</a></p></div>
      <div><h4>联系</h4><p class="zs-ft-c">
        <span>${A.esc(A.TEL())}</span><span>${A.esc(A.o('hours', ''))}</span>
        <span>${A.esc(A.o('addr', ''))}</span></p></div>
    </div>
    <p class="zs-ft-bot">© ${A.esc(A.o('since', '2015'))}–${new Date().getFullYear()} ${A.esc(A.o('company', A.BRAND()))}
      ${A.o('icp', '') ? '　' + A.esc(A.o('icp')) : ''}</p>
  </div>
</footer>`;
}

/* 商品卡：白卡 + 红角标 + 红价。角标是这一版的特征（印章在右上） */
function card(ctx, A, it) {
  const href = A.detailPath(ctx.lang, 'product', it.slug);
  const specs = (it.specs || []).slice(0, 2).map(s => A.esc(s.v)).join(' · ');
  return `<article class="zs-card">
  <a class="zs-pic" href="${href}">${it.cover
    ? `<img src="${A.esc(it.cover)}" alt="${A.esc(it.title)}" loading="lazy">` : '<span class="zs-noimg"></span>'}
    ${it.featured ? '<b class="zs-corner">荐</b>' : ''}</a>
  <div class="zs-card-b">
    <h3><a href="${href}">${A.esc(it.title)}</a></h3>
    <p class="zs-card-sub">${specs || A.esc(it.excerpt || '')}</p>
    <p class="zs-card-foot"><b>${A.esc(it.description) || '询价'}</b><a href="${href}">详情 →</a></p>
  </div>
</article>`;
}

function home(ctx, A) {
  const p = A.R.prefix(ctx.lang);
  const on = new Set(A.blocks().filter(b => b.on).map(b => b.k));
  const prods = A.items('product', { per: 4 }).rows;
  const all = A.items('product', { per: 1 });
  const bases = A.items('case', { per: 6 }).rows;
  const hero = prods[0] || null;
  /* 首屏产品图：优先后台「网站设置 → 首屏产品图（去背景）」。
     ★ 2026-12-02：原来直接用第一个产品的封面，而那是**白底商品图** ——
       冷白 (250,252,254) 压在暖米纸 (250,247,241) 上，蓝通道差 13，
       视觉上就是"一张白方块贴在版面上"，跟 hero 融不到一起。
       后台换上透明底的图之后，产品才真的浮在版面上。
       注意这里**不能**用 mix-blend-mode 去凑：hero 图片下面是那枚红色错位块，
       乘法混合会把红块整片透出来（白×红=红），设计就毁了。必须真透明。 */
  /* ★★★ 首屏产品图：只认「透明底图」，不再拿商品封面顶（2026-12-02 定稿）
     ------------------------------------------------------------------
     走过的弯路（老吕两次否掉）：
       ① 直接用第一个产品的封面 → 那是**白底商品图**，冷白压在暖米纸上，
          就是"一块白方块贴在版面上"。
       ② 我用 GrabCut 自己抠 → 三版都不干净：边缘发灰、左侧竖条残影、
          底部投影、产品轮廓缺角。老吕原话：「你抠不出来，就不要放，放其他的。」
     ⇒ 结论：**首屏不放商品照片**。
       · 后台传了透明底图（hero_pic）→ 用它，浮在米纸上（能力保留，客户自己传干净的图）
       · 没传 → 输出一枚**纯 CSS 画的茶饼 + 朱砂印章**，零图片依赖，永远不会脏。
         背后那枚错位块改用圆形遮罩，变成"圆饼的红色影子"，与印章语言一致。
     ★ 绝不能再回落到 heroPick.cover：那是这次问题的源头，不是备选方案。 */
  const heroPic = String(A.o('hero_pic', '') || '').trim();
  const usePhoto = !!heroPic;
  /* 首屏对应的产品：后台可指定别名；没指定就用第一个。
     ★ 图（有的话）与链接必须指向同一个产品，否则"看到的是 A、点进去是 B"。 */
  const heroSlug = String(A.o('hero_pic_slug', '') || '').trim();
  const heroPick = (heroSlug && A.bySlug(heroSlug, 'product')) || hero;

  /* ① 首屏：米纸底，标题右侧一枚茶饼（有透明图用图，没图用 CSS 画的） */
  const heroBlk = `<section class="zs-hero">
  <div class="zs-in zs-hero-in">
    <div class="zs-hero-b">
      ${(() => {
        const a = A.o('hero_tag_l', ''), b = A.o('hero_tag_b', '');
        return (a || b) ? '<p class="zs-kicker">' + A.esc(a) + (a && b ? '　·　' : '') + A.esc(b) + '</p>' : '';
      })()}
      <h1>${A.o('hero_title', '') || A.esc(A.BRAND())}</h1>
      <p class="zs-hero-d">${A.esc(A.o('hero_desc', ''))}</p>
      <p class="zs-hero-act">
        <a class="zs-btn" href="${p}/product/">看茶品</a>
        <a class="zs-btn zs-btn-line" href="${p}/doc/${A.esc(A.o('doc_health', 'health-tea'))}.html">什么是健康茶</a>
      </p>
    </div>
    <a class="zs-hero-pic${usePhoto ? '' : ' is-cake'}" href="${heroPick ? A.detailPath(ctx.lang, 'product', heroPick.slug) : p + '/product/'}">
      ${usePhoto
        ? `<span class="zs-hero-block" style="--zs-mask:url('${A.esc(heroPic)}')"></span>
      <img src="${A.esc(heroPic)}" alt="${A.esc(heroPick ? heroPick.title : A.BRAND())}">`
        : `<span class="zs-hero-block"></span>
      <span class="zs-cake" aria-hidden="true"><i>${A.esc(A.BRAND())}</i></span>`}
      ${heroPick ? `<span class="zs-hero-tag"><b>${A.esc(heroPick.title)}</b><i>${A.esc(heroPick.description || '')}</i></span>` : ''}
    </a>
  </div>
</section>`;

  /* ② 红带：品牌口号，整条深红。演示时这一条最抓眼。 */
  const ribbon = `<div class="zs-ribbon"><div class="zs-in">
    <span>知后味</span><i>·</i><span>岁月香</span><i>·</i><span>森林茶</span><i>·</i><span>健康茶</span>
  </div></div>`;

  /* ③ 数据：白底红数字 */
  const nums = (() => {
    /* ★ 走 A.stats()，不自己 JSON.parse：后台给客户填的是「数字 | 说明」纯文本，
       JSON 只有我们自己在写，客户动一下格式整条数据条就空了。 */
    const s = A.stats([
      { n: '2015', t: '第一款众筹古树普洱' }, { n: '15', t: '款众筹茶' },
      { n: '4', t: '大茶类：生熟红白' }, { n: '50+', t: '众筹股东' }]);
    return `<section class="zs-sec zs-nums"><div class="zs-in">${s.slice(0, 4).map(x =>
      `<div><b>${A.esc(x.n)}</b><span>${A.esc(x.t || '')}</span></div>`).join('')}</div></section>`;
  })();

  /* ④ 茶品：白段 */
  const goods = (on.has('products') && prods.length) ? `<section class="zs-sec">
  <div class="zs-in">
    ${secHead('茶品', '当季', A.o('block_products_desc', ''),
      `<a class="zs-more" href="${p}/product/">全部 ${all.total} 款 →</a>`)}
    <div class="zs-grid">${prods.map(it => card(ctx, A, it)).join('')}</div>
  </div>
</section>` : '';

  /* ⑤ 三条理念：整块红底白字 —— 这一版最强的一块，也是"红色版"的意义所在 */
  const idea = (on.has('advantage') || on.has('craft')) ? `<section class="zs-idea">
  <div class="zs-in">
    ${secHead('标准', '我们认为的好茶', '不是概念，是能拿去验证的三条。')}
    <div class="zs-idea-g">
      <div><b>一</b><h3>生态是唯一的好茶标准</h3>
        <p>${A.esc(A.o('adv_1', ''))}</p></div>
      <div><b>二</b><h3>做熟做透</h3>
        <p>${A.esc(A.o('adv_2', ''))}</p></div>
      <div><b>三</b><h3>守采</h3>
        <p>${A.esc(A.o('adv_3', ''))}</p></div>
    </div>
  </div>
</section>` : '';

  /* ⑥ 茶山：米纸段，朱红编号 */
  const terroir = (on.has('cases') && bases.length) ? `<section class="zs-sec zs-terroir">
  <div class="zs-in">
    ${secHead('茶山', A.labelOf('case'), A.o('case_lead', ''),
      `<a class="zs-more" href="${p}/case/">看全部 →</a>`)}
    <ol class="zs-bases">${bases.map((it, i) => `<li>
      <a href="${A.detailPath(ctx.lang, 'case', it.slug)}">
        <span class="zs-base-no">${String(i + 1).padStart(2, '0')}</span>
        <b>${A.esc(it.title)}</b>
        <em>${A.esc(it.excerpt || '')}</em>
      </a></li>`).join('')}</ol>
  </div>
</section>` : '';

  /* ⑦ 关于：白底，左红竖线引文 */
  const about = on.has('about') ? `<section class="zs-sec">
  <div class="zs-in zs-about">
    <div>
      ${secHead('品牌', '关于' + A.BRAND(), '')}
      <blockquote class="zs-quote">${A.esc(A.o('quote_text', ''))}</blockquote>
      <p class="zs-about-txt">${A.esc(A.o('about_short', ''))}</p>
      <a class="zs-more" href="${p}/doc/${A.esc(A.o('doc_about', 'about'))}.html">读完整的品牌故事 →</a>
    </div>
    <div class="zs-about-pic">${(prods[1] || hero || {}).cover
      ? `<img src="${A.esc((prods[1] || hero).cover)}" alt="${A.esc(A.BRAND())}">` : ''}</div>
  </div>
</section>` : '';

  /* ⑧ CTA：深红段 */
  const cta = on.has('cta') ? `<section class="zs-cta">
  <div class="zs-in">
    <h2>${A.esc(A.o('cta_title', '先寄一泡，喝过再说。'))}</h2>
    <p>${A.esc(A.o('cta_desc', ''))}</p>
    <p class="zs-cta-act"><a class="zs-btn zs-btn-inv" href="${p}/contact">留下地址与口味</a>
      <span>${A.esc(A.TEL())}</span></p>
  </div>
</section>` : '';

  return {
    title: A.esc(A.o('seo_title', '')) || A.BRANDLINE(),
    desc: A.o('seo_desc', '') || A.o('about_short', ''),
    body: head({ ...ctx, active: '' }, A)
      + '<main>' + heroBlk + ribbon + nums + goods + idea + terroir + about + cta + '</main>'
      + A.pluginSlot('corp:footer') + foot(ctx, A),
    bare: true, noSide: true, pageType: 'corp-home',
    canonical: ctx.origin + p + '/',
    jsonld: A.graph([A.SEO.org(ctx.origin, ctx.lang)]),
  };
}

function listPage(ctx, A) {
  const type = ctx.corpType || 'product';
  const p = A.R.prefix(ctx.lang);
  const d = A.items(type, { cat: ctx.catId, page: ctx.page || 1, per: 12 });
  const cats = type === 'product' ? A.cats() : [];
  const title = type === 'product' ? A.o('label_product', '茶品') : A.labelOf(type);

  const cards = d.rows.map(it => type === 'product' ? card(ctx, A, it) : `<article class="zs-card zs-card-txt">
  <div class="zs-card-b">
    <h3><a href="${A.detailPath(ctx.lang, type, it.slug)}">${A.esc(it.title)}</a></h3>
    <p class="zs-card-sub">${A.esc(it.excerpt || '')}</p>
    <p class="zs-card-foot"><span class="zs-dim">${(it.specs || []).slice(0, 2).map(s => A.esc(s.v)).join(' · ')}</span></p>
  </div></article>`).join('');

  const tabs = cats.length ? `<nav class="zs-tabs">
    <a href="${p}/product/"${!ctx.catId ? ' class="on"' : ''}>全部</a>
    ${cats.map(c => `<a href="${p}/product/${A.esc(c.slug)}/"${ctx.catId === c.id ? ' class="on"' : ''}>${A.esc(c.name)}</a>`).join('')}
  </nav>` : '';

  const pager = d.pages > 1 ? `<nav class="zs-pager">${Array.from({ length: d.pages }, (_, i) => i + 1)
    .map(n => n === d.page ? `<b>${n}</b>` : `<a href="?page=${n}">${n}</a>`).join('')}</nav>` : '';

  const body = `<section class="zs-list">
  <div class="zs-in">
    <p class="zs-crumb"><a href="${p}/">首页</a> / ${A.esc(title)}</p>
    ${secHead(type === 'product' ? '茶品' : '栏目', title, A.o('list_desc_' + type, ''), '', 'h1')}
    ${tabs}
    ${d.rows.length ? `<div class="zs-grid">${cards}</div>${pager}` : '<p class="zs-dim">这个栏目还没有内容。</p>'}
  </div>
</section>`;

  return {
    title: title + ' · ' + A.BRAND(),
    desc: A.o('seo_desc', '') || A.o('about_short', ''),
    body: head({ ...ctx, active: 'goods' }, A) + '<main>' + body + '</main>' + foot(ctx, A),
    bare: true, noSide: true, pageType: 'corp-list',
    jsonld: A.graph([
      A.SEO.org(ctx.origin, ctx.lang),
      A.SEO.breadcrumb(ctx.origin, ctx.lang, [{ name: '首页', path: '/' }, { name: title, path: '/' + A.segOf(type) + '/' }]),
    ]),
  };
}

function singlePage(ctx, A) {
  const it = ctx.item;
  const type = it.type;
  const p = A.R.prefix(ctx.lang);
  const back = A.labelOf(type);
  const isDoc = type === 'doc';

  const specs = (it.specs || []).length ? `<dl class="zs-spec">${it.specs.map(s =>
    `<div><dt>${A.esc(s.k)}</dt><dd>${A.esc(s.v)}</dd></div>`).join('')}</dl>` : '';

  /* 专页：单栏长文，红印章小标 + 红竖线引文 */
  const docBody = `<section class="zs-doc">
  <div class="zs-in zs-in-narrow">
    <p class="zs-crumb"><a href="${p}/">首页</a> / <a href="${p}/${A.segOf('doc')}/">${A.esc(A.labelOf('doc'))}</a></p>
    <h1>${A.esc(it.title)}</h1>
    ${it.excerpt ? `<p class="zs-lead">${A.esc(it.excerpt)}</p>` : ''}
    ${it.cover ? `<figure class="zs-doc-fig"><img src="${A.esc(it.cover)}" alt="${A.esc(it.title)}"></figure>` : ''}
    <div class="zs-prose">${A.md(it.content || '')}</div>
    <div class="zs-doc-foot"><p>${A.esc(A.o('doc_foot', ''))}</p>
      <a class="zs-btn" href="${p}/contact">联系我们</a></div>
  </div>
</section>`;

  const prodBody = `<section class="zs-d">
  <div class="zs-in">
    <p class="zs-crumb"><a href="${p}/">首页</a> / <a href="${p}/${A.segOf(type)}/">${A.esc(back)}</a> / ${A.esc(it.title)}</p>
    <div class="zs-d-in">
      <div class="zs-d-pic">${it.cover ? `<img src="${A.esc(it.cover)}" alt="${A.esc(it.title)}">` : '<span class="zs-noimg"></span>'}</div>
      <div class="zs-d-b">
        <h1>${A.esc(it.title)}</h1>
        ${it.excerpt ? `<p class="zs-lead">${A.esc(it.excerpt)}</p>` : ''}
        ${it.description ? `<p class="zs-price">${A.esc(it.description)}</p>` : ''}
        ${specs}
        ${type === 'product' ? `<div class="zs-d-act">
          <a class="zs-btn" href="${p}/contact?p=${encodeURIComponent(it.title)}">询价 / 要样品</a>
          <a class="zs-btn zs-btn-line" href="${p}/product/">看其他款</a></div>` : ''}
        <ul class="zs-serv"><li>原产地直发</li><li>SGS 检测可查</li><li>15 天退换</li></ul>
      </div>
    </div>
    <div class="zs-prose zs-d-body">${A.md(it.content || '')}</div>
    ${(it.gallery || []).length ? `<div class="zs-gal">${it.gallery.map(g =>
      `<img src="${A.esc(g)}" alt="${A.esc(it.title)}" loading="lazy">`).join('')}</div>` : ''}
    ${type === 'product' ? `<div class="zs-ask"><h2>就这款，聊聊</h2>${A.form(ctx, 'inquiry', it.title, 'zs')}</div>` : ''}
  </div>
</section>`;

  return {
    title: it.title + ' · ' + A.BRAND(),
    desc: it.excerpt || A.o('seo_desc', '') || A.o('about_short', ''),
    ogImage: it.cover,
    body: head({ ...ctx, active: 'goods' }, A) + '<main>' + (isDoc ? docBody : prodBody) + '</main>' + foot(ctx, A),
    bare: true, noSide: true, pageType: isDoc ? 'corp-doc' : 'corp-single',
    jsonld: A.graph([
      A.SEO.org(ctx.origin, ctx.lang),
      A.SEO.breadcrumb(ctx.origin, ctx.lang, [
        { name: '首页', path: '/' }, { name: back, path: '/' + A.segOf(type) + '/' },
        { name: it.title, path: A.SEO.detailUrl('', ctx.lang, type, it.slug) },
      ]),
      type === 'product' ? A.SEO.product(it, ctx.origin, ctx.lang) : null,
      type === 'job' ? A.SEO.jobPosting(it, ctx.origin, ctx.lang) : null,
    ]),
  };
}

function contactPage(ctx, A) {
  const p = A.R.prefix(ctx.lang);
  const body = `<section class="zs-ct">
  <div class="zs-in zs-ct-in">
    <div class="zs-ct-l">
      ${secHead('联系', '来喝茶', A.o('contact_lead', ''), '', 'h1')}
      <dl class="zs-info">
        <div><dt>电话</dt><dd><a href="tel:${A.esc(String(A.TEL()).replace(/[^\d+]/g, ''))}">${A.esc(A.TEL())}</a></dd></div>
        ${A.o('hours', '') ? `<div><dt>时间</dt><dd>${A.esc(A.o('hours'))} ${A.esc(A.o('hours2', ''))}</dd></div>` : ''}
        <div><dt>地址</dt><dd>${A.esc(A.o('addr_full', A.o('addr', '')))}${A.o('addr2', '') ? '<br>' + A.esc(A.o('addr2')) : ''}</dd></div>
        ${A.o('wechat', '') ? `<div><dt>微信</dt><dd>${A.esc(A.o('wechat'))}</dd></div>` : ''}
      </dl>
      ${A.map({ zoom: 16, compact: true })}
      <div class="zs-ct-band"><b>${A.esc(A.o('cta_title', '先寄一泡，喝过再说。'))}</b>
        <span>${A.esc(A.o('cta_desc', ''))}</span></div>
    </div>
    ${A.formEntries(ctx)}
    <div class="zs-ct-form"><h2>留个需求</h2>${A.form(ctx, 'contact', ctx.preset || '', 'zs')}</div>
    ${A.pluginSlot('corp:contact', 'after-form')}
  </div>
</section>`;

  return {
    title: '联系我们 · ' + A.BRAND(),
    desc: '电话 ' + A.TEL() + ' · ' + A.o('addr_full', ''),
    body: head({ ...ctx, active: '' }, A) + '<main>' + body + '</main>' + foot(ctx, A),
    bare: true, noSide: true, pageType: 'corp-contact',
    jsonld: A.graph([
      A.SEO.org(ctx.origin, ctx.lang),
      A.SEO.breadcrumb(ctx.origin, ctx.lang, [{ name: '首页', path: '/' }, { name: '联系我们', path: '/contact' }]),
    ]),
  };
}

module.exports = { head, foot, home, listPage, singlePage, contactPage };

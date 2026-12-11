'use strict';
/* ============================================================================
   企业站主题 · 夜山（corp-yeshan）
   ----------------------------------------------------------------------------
   定位：深色影像。少量文字、大图、金字。适合高端线 / 限量款 / 品牌形象站。
   ★ 代价要写在明处：这一版能承载的文字最少，正文页会把长文交给单栏段落，
     但产品参数、资质这类"要查"的信息不如另外两版好扫。
   ★ 独立性：类名 ys- 前缀，不 require corp-views。
   ========================================================================== */

function head(ctx, A) {
  const p = A.R.prefix(ctx.lang);
  /* 导航（2026-12-03 · B4）：库里配过就接管，没配过保留夜山原样。
     ★ 不能写成 ${A.navList(p) || `…`} —— 模板字符串里嵌反引号会语法错。 */
  const _navDefault = `<a href="${p}/product/">${A.esc(A.label('product', '茶品'))}</a>
      <a href="${p}/case/">${A.esc(A.labelOf('case'))}</a>
      <a href="${p}/doc/${A.esc(A.o('doc_health', 'health-tea'))}.html">健康茶</a>
      <a href="${p}/contact">联系</a>`;
  const navLinks = A.navList(p) || _navDefault;

  return `<header class="ys-hd">
  <div class="ys-in ys-hd-in">
    <a class="ys-logo" href="${p}/">${A.esc(A.BRAND())}</a>
    <nav class="ys-nav">
      ${navLinks}
    </nav>
  </div>
</header>`;
}

function foot(ctx, A) {
  const p = A.R.prefix(ctx.lang);
  return `<footer class="ys-ft">
  <div class="ys-in">
    <p class="ys-ft-b">${A.esc(A.BRAND())}${A.SLOGAN() ? `　<i>${A.esc(A.SLOGAN())}</i>` : ''}</p>
    <p>${A.esc(A.o('company', A.BRAND()))}　${A.esc(A.o('addr', ''))}</p>
    <p><a href="tel:${A.esc(String(A.TEL()).replace(/[^\d+]/g, ''))}">${A.esc(A.TEL())}</a>
      <em>·</em><a href="${p}/contact">留言</a>
      <em>·</em>© ${A.esc(A.o('since', '2015'))}–${new Date().getFullYear()}
      ${A.o('icp', '') ? '<em>·</em>' + A.esc(A.o('icp')) : ''}</p>
  </div>
</footer>`;
}

function card(ctx, A, it) {
  const href = A.detailPath(ctx.lang, 'product', it.slug);
  return `<article class="ys-card">
  <a class="ys-card-pic" href="${href}">${it.cover
    ? `<img src="${A.esc(it.cover)}" alt="${A.esc(it.title)}" loading="lazy">` : '<span class="ys-noimg"></span>'}
  </a>
  <div class="ys-card-b">
    <h3><a href="${href}">${A.esc(it.title)}</a></h3>
    <p>${A.esc(it.description || (it.specs || []).slice(0, 2).map(s => s.v).join(' · '))}</p>
  </div>
</article>`;
}

function home(ctx, A) {
  const p = A.R.prefix(ctx.lang);
  const on = new Set(A.blocks().filter(b => b.on).map(b => b.k));
  const prods = A.items('product', { per: 6 }).rows;
  const bases = A.items('case', { per: 6 }).rows;
  /* ★ 默认图必须去掉（2026-12-07 老吕第 3 条）：原来兜底指向后月官网的场景图，
     客户没传图时首屏就是后月的茶山 —— 而且换库之后这个文件根本不存在，
     结果是"一张和后月有关的破图"。空 = 走 CSS 背景，不加载别人的照片。 */
  const heroImg = A.o('hero_img', '');

  const hero = `<section class="ys-hero"${heroImg ? ` style="--ys-hero:url('${A.esc(heroImg)}')"` : ''}>
  <div class="ys-hero-in">
    ${(() => {
      const a = A.o('hero_tag_l', ''), b = A.o('hero_tag_b', '');
      return (a || b) ? '<p class="ys-kicker">' + A.esc(a) + (a && b ? '　' : '') + A.esc(b) + '</p>' : '';
    })()}
    <h1>${A.o('hero_title_plain', '森林茶，健康茶')}</h1>
    <p class="ys-hero-d">${A.esc(A.o('hero_desc', ''))}</p>
    <p class="ys-hero-act">
      <a class="ys-btn" href="${p}/product/">看茶品</a>
      <a class="ys-btn ys-btn-ghost" href="${p}/doc/${A.esc(A.o('doc_about', 'about'))}.html">关于${A.esc(A.BRAND())}</a>
    </p>
  </div>
</section>`;

  const manifesto = `<section class="ys-manifest">
  <div class="ys-in">
    <p>${A.esc(A.o('manifesto', '源自森林的大树茶，做熟做透，做可以多喝、不让身体湿寒的茶。'))}</p>
  </div>
</section>`;

  const goods = (on.has('products') && prods.length) ? `<section class="ys-sec">
  <div class="ys-in">
    <div class="ys-sec-h"><h2>茶品</h2><a href="${p}/product/">全部 →</a></div>
    <div class="ys-grid">${prods.map(it => card(ctx, A, it)).join('')}</div>
  </div>
</section>` : '';

  const terroir = (on.has('cases') && bases.length) ? `<section class="ys-terroir">
  <div class="ys-in ys-terroir-in">
    <div>
      <h2>${A.esc(A.labelOf('case'))}</h2>
      <p class="ys-dim">${A.esc(A.o('case_lead', '森林状态不只看表象，要实地去看、沉下心深耕。'))}</p>
    </div>
    <ol class="ys-bases">${bases.map(it => `<li>
      <a href="${A.detailPath(ctx.lang, 'case', it.slug)}">${A.esc(it.title)}</a>
      <span>${A.esc(it.excerpt || '')}</span></li>`).join('')}</ol>
  </div>
</section>` : '';

  const nums = (() => {
    /* ★ 走 A.stats()：后台给客户填的是「数字 | 说明」纯文本 */
    const s = A.stats([
      { n: '2015', t: '第一款众筹古树普洱' }, { n: '15', t: '款众筹茶' },
      { n: '4', t: '大茶类' }, { n: '50+', t: '众筹股东' }]);
    return `<section class="ys-nums"><div class="ys-in">${s.slice(0, 4).map(x =>
      `<div><b>${A.esc(x.n)}</b><span>${A.esc(x.t || '')}</span></div>`).join('')}</div></section>`;
  })();

  const cta = on.has('cta') ? `<section class="ys-cta"><div class="ys-in">
    <h2>${A.esc(A.o('cta_title', '先寄一泡，喝过再说。'))}</h2>
    <p>${A.esc(A.o('cta_desc', ''))}</p>
    <a class="ys-btn" href="${p}/contact">留下地址</a>
  </div></section>` : '';

  return {
    title: A.esc(A.o('seo_title', '')) || A.BRANDLINE(),
    desc: A.o('seo_desc', '') || A.o('about_short', ''),
    body: head({ ...ctx, active: '' }, A) + '<main>' + hero + manifesto + goods + terroir + nums + cta + '</main>' + A.pluginSlot('corp:footer') + foot(ctx, A),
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

  const cards = d.rows.map(it => type === 'product' ? card(ctx, A, it) : `<article class="ys-card ys-card-txt">
  <div class="ys-card-b"><h3><a href="${A.detailPath(ctx.lang, type, it.slug)}">${A.esc(it.title)}</a></h3>
  <p>${A.esc(it.excerpt || '')}</p></div></article>`).join('');

  const pager = d.pages > 1 ? `<nav class="ys-pager">${Array.from({ length: d.pages }, (_, i) => i + 1)
    .map(n => n === d.page ? `<b>${n}</b>` : `<a href="?page=${n}">${n}</a>`).join('')}</nav>` : '';

  const body = `<section class="ys-list">
  <div class="ys-in">
    <h1 class="ys-h1">${A.esc(title)}</h1>
    ${cats.length ? `<nav class="ys-tabs"><a href="${p}/product/"${!ctx.catId ? ' class="on"' : ''}>全部</a>
      ${cats.map(c => `<a href="${p}/product/${A.esc(c.slug)}/"${ctx.catId === c.id ? ' class="on"' : ''}>${A.esc(c.name)}</a>`).join('')}</nav>` : ''}
    ${d.rows.length ? `<div class="ys-grid">${cards}</div>${pager}` : '<p class="ys-dim">还没有内容。</p>'}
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
  const specs = (it.specs || []).length ? `<dl class="ys-spec">${it.specs.map(s =>
    `<div><dt>${A.esc(s.k)}</dt><dd>${A.esc(s.v)}</dd></div>`).join('')}</dl>` : '';

  const body = `<section class="ys-d">
  ${it.cover ? `<div class="ys-d-cover"><img src="${A.esc(it.cover)}" alt="${A.esc(it.title)}"></div>` : ''}
  <div class="ys-in">
    <p class="ys-crumb"><a href="${p}/">首页</a> / <a href="${p}/${A.segOf(type)}/">${A.esc(back)}</a></p>
    <h1 class="ys-h1">${A.esc(it.title)}</h1>
    ${it.excerpt ? `<p class="ys-lead">${A.esc(it.excerpt)}</p>` : ''}
    ${it.description ? `<p class="ys-d-price">${A.esc(it.description)}</p>` : ''}
    ${specs}
    <div class="ys-prose">${A.md(it.content || '')}</div>
    ${(it.gallery || []).length ? `<div class="ys-gal">${it.gallery.map(g =>
      `<img src="${A.esc(g)}" alt="${A.esc(it.title)}" loading="lazy">`).join('')}</div>` : ''}
    ${type === 'product' ? `<p class="ys-d-ask"><a class="ys-btn" href="${p}/contact?p=${encodeURIComponent(it.title)}">询价 / 要样品</a></p>` : ''}
  </div>
</section>`;

  return {
    title: it.title + ' · ' + A.BRAND(),
    desc: it.excerpt || A.o('seo_desc', '') || A.o('about_short', ''),
    ogImage: it.cover,
    body: head({ ...ctx, active: 'goods' }, A) + '<main>' + body + '</main>' + foot(ctx, A),
    bare: true, noSide: true, pageType: 'corp-single',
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
  const body = `<section class="ys-ct">
  <div class="ys-in ys-ct-in">
    <div>
      <h1 class="ys-h1">来喝茶</h1>
      <p class="ys-lead">${A.esc(A.o('contact_lead', '茶怎么选、货到哪了、想做经销或定制，都可以直接找我们。'))}</p>
      <dl class="ys-spec ys-spec-loose">
        <div><dt>电话</dt><dd><a href="tel:${A.esc(String(A.TEL()).replace(/[^\d+]/g, ''))}">${A.esc(A.TEL())}</a></dd></div>
        <div><dt>时间</dt><dd>${A.esc(A.o('hours', ''))} ${A.esc(A.o('hours2', ''))}</dd></div>
        <div><dt>地址</dt><dd>${A.esc(A.o('addr_full', A.o('addr', '')))}${A.o('addr2', '') ? '<br>' + A.esc(A.o('addr2')) : ''}</dd></div>
      </dl>
      ${A.map({ zoom: 16, compact: true })}
    </div>
    ${A.formEntries(ctx)}
    <div class="ys-form">${A.form(ctx, 'contact', ctx.preset || '', 'ys')}</div>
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

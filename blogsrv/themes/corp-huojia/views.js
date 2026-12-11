'use strict';
/* ============================================================================
   企业站主题 · 货架（corp-huojia）
   ----------------------------------------------------------------------------
   定位：电商促购。茶品数量多（生熟红白 60+ 款）时，靠"卡片墙 + 价格前置"
   让人快速比价；左侧分类常驻，减少来回翻页。

   ★ 独立性：类名 `hj-` 前缀；本文件不 require corp-views；只用 A 的公共能力。
   ★ 与另外两套的差别在结构，不在颜色：
     · 首屏不放大标题，直接把"推荐款 + 价格"摆出来；
     · 列表页有左侧筛选栏（1100px 以下折成横向胶囊）；
     · 详情页是"左图右购买区"，参数表在下方。
   ========================================================================== */

const money = s => String(s || '');

function head(ctx, A) {
  const p = A.R.prefix(ctx.lang);
  /* 导航（2026-12-03 · B4）：库里配过就接管，没配过保留货架原样
     （货架的导航带分类子项，是它的特色，不能被一套通用导航抹掉）。 */
  const _navDefault = `<a href="${p}/product/">全部${A.esc(A.label('product', '茶品'))}</a>
      ${A.cats().map(c => `<a href="${p}/product/${A.esc(c.slug)}/">${A.esc(c.name)}</a>`).join('')}
      <a href="${p}/case/">${A.esc(A.labelOf('case'))}</a>
      ${A.o('doc_health', '') ? `<a href="${p}/doc/${A.esc(A.o('doc_health', ''))}.html">${A.esc(A.label('doc_health_l', '健康茶'))}</a>` : ''}
      <a href="${p}/contact">联系</a>`;
  const navLinks = A.navList(p) || _navDefault;
  return `<div class="hj-top">
  <div class="hj-in">
    ${/* ★ 顶栏这两段原来默认写死了后月的承诺（满 99 包邮、15 天退换）和营业时间 ——
          客户没答应过的事不该替他写在页面上。空就整段不出。 */ ''}
    ${A.o('topbar', '') ? `<span>${A.esc(A.o('topbar', ''))}</span>` : ''}
    <span class="hj-top-r">${A.TEL() ? `<a href="tel:${A.esc(String(A.TEL()).replace(/[^\d+]/g, ''))}">${A.esc(A.TEL())}</a>` : ''}${A.o('hours', '') ? '　' + A.esc(A.o('hours', '')) : ''}</span>
  </div>
</div>
<header class="hj-hd">
  <div class="hj-in hj-hd-in">
    <a class="hj-logo" href="${p}/">${A.esc(A.BRAND())}${A.SLOGAN() ? `<i>${A.esc(A.SLOGAN())}</i>` : ''}</a>
    <form class="hj-search" action="${p}/product/" method="get">
      <input type="search" name="q" placeholder="搜茶名 / 山头 / 年份" value="${A.esc(ctx.q || '')}">
      <button type="submit" aria-label="搜索">搜索</button>
    </form>
    <a class="hj-cart" href="${p}/contact">询价<span>／定制</span></a>
  </div>
  <nav class="hj-nav">
    <div class="hj-in">
      ${navLinks}
    </div>
  </nav>
</header>`;
}

function foot(ctx, A) {
  const p = A.R.prefix(ctx.lang);
  return `<footer class="hj-ft">
  <div class="hj-in">
    <div class="hj-ft-g">
      <div>
        <b class="hj-ft-b">${A.esc(A.BRAND())}</b>
        <p>${A.esc(A.o('about_short', ''))}</p>
      </div>
      <div>
        <h4>买茶</h4>
        <p><a href="${p}/product/">全部茶品</a><br><a href="${p}/product/">按分类看</a><br><a href="${p}/contact">批量与定制</a></p>
      </div>
      <div>
        <h4>知道</h4>
        <p>${[
          A.o('doc_health', '') ? `<a href="${p}/doc/${A.esc(A.o('doc_health', ''))}.html">${A.esc(A.label('doc_health_l', '健康茶'))}</a>` : '',
          A.o('doc_honor', '') ? `<a href="${p}/doc/${A.esc(A.o('doc_honor', ''))}.html">资质与检测</a>` : '',
          `<a href="${p}/case/">${A.esc(A.labelOf('case'))}</a>`,
        ].filter(Boolean).join('<br>')}</p>
      </div>
      <div>
        <h4>联系</h4>
        <p>${A.esc(A.TEL())}<br>${A.esc(A.o('hours', '09:00–20:00'))}<br>${A.esc(A.o('addr', ''))}</p>
      </div>
    </div>
    <p class="hj-ft-bot">© ${A.esc(A.o('since', '2015'))}–${new Date().getFullYear()} ${A.esc(A.o('company', A.BRAND()))}
      ${A.o('icp', '') ? '　' + A.esc(A.o('icp')) : ''}</p>
  </div>
</footer>`;
}

/* 商品卡：图 / 名 / 副题 / 价格 / 询价。价格用暖色，是这一版唯一的高饱和色。 */
function card(ctx, A, it) {
  const href = A.detailPath(ctx.lang, 'product', it.slug);
  const specs = (it.specs || []).slice(0, 2).map(s => A.esc(s.v)).join(' · ');
  return `<article class="hj-card">
  <a class="hj-card-pic" href="${href}">${it.featured ? '<b class="hj-tag">推荐</b>' : ''}${it.cover
    ? `<img src="${A.esc(it.cover)}" alt="${A.esc(it.title)}" loading="lazy">` : '<span class="hj-noimg"></span>'}</a>
  <div class="hj-card-b">
    <h3><a href="${href}">${A.esc(it.title)}</a></h3>
    <p class="hj-card-sub">${specs || A.esc(it.excerpt || '')}</p>
    <p class="hj-card-foot"><b class="hj-price">${A.esc(money(it.description)) || '询价'}</b>
      <a class="hj-mini" href="${href}">看详情</a></p>
  </div>
</article>`;
}

function home(ctx, A) {
  const p = A.R.prefix(ctx.lang);
  const on = new Set(A.blocks().filter(b => b.on).map(b => b.k));
  const all = A.items('product', { per: 8 });
  const cats = A.cats();
  const top = A.items('product', { per: 1, featured: 1 }).rows[0] || all.rows[0];

  const bar = `<div class="hj-promise"><div class="hj-in">
    <span>原产地直发</span><span>SGS 检测可查</span><span>15 天退换</span><span>满 99 元包邮</span></div></div>`;

  const hero = top ? `<section class="hj-hero">
  <div class="hj-in hj-hero-in">
    <div class="hj-hero-b">
      ${(() => {
        /* 首屏小标可空（2026-12-07 老吕第 3 条）：原来默认"云南勐海 / 始于 2015"，
           客户站上会凭空长出产地和成立年份。两段都空就整行不出。 */
        const a = A.o('hero_tag_l', ''), b = A.o('hero_tag_b', '');
        return (a || b) ? '<p class="hj-kicker">' + A.esc(a) + (a && b ? '　' : '') + A.esc(b) + '</p>' : '';
      })()}
      <h1>${A.esc(A.o('hero_title_plain', '') || A.BRAND())}</h1>
      <p class="hj-hero-d">${A.esc(A.o('hero_desc', ''))}</p>
      <p class="hj-hero-p"><b>${A.esc(top.title)}</b><i>${A.esc(money(top.description))}</i></p>
      <a class="hj-btn" href="${A.detailPath(ctx.lang, 'product', top.slug)}">先看这一款</a>
    </div>
    <a class="hj-hero-pic" href="${A.detailPath(ctx.lang, 'product', top.slug)}">${top.cover
      ? `<img src="${A.esc(top.cover)}" alt="${A.esc(top.title)}">` : ''}</a>
  </div>
</section>` : '';

  const catBox = cats.length ? `<section class="hj-sec">
  <div class="hj-in">
    <div class="hj-cats">${cats.map(c => `<a class="hj-cat" href="${p}/product/${A.esc(c.slug)}/">
      <b>${A.esc(c.name)}</b><i>${A.esc(c.cnt ? c.cnt + ' 款' : '进店看')}</i></a>`).join('')}</div>
  </div>
</section>` : '';

  const grid = (on.has('products') && all.rows.length) ? `<section class="hj-sec">
  <div class="hj-in">
    <div class="hj-sec-h"><h2>当季茶品</h2><a href="${p}/product/">全部 ${all.total} 款 →</a></div>
    <div class="hj-grid">${all.rows.map(it => card(ctx, A, it)).join('')}</div>
  </div>
</section>` : '';

  const bases = on.has('cases') ? (() => {
    const d = A.items('case', { per: 7 });
    if (!d.rows.length) return '';
    return `<section class="hj-sec hj-sec-alt">
  <div class="hj-in">
    <div class="hj-sec-h"><h2>${A.esc(A.labelOf('case'))}</h2><a href="${p}/case/">看全部 →</a></div>
    <div class="hj-bases">${d.rows.map(it => `<a href="${A.detailPath(ctx.lang, 'case', it.slug)}">
      <b>${A.esc(it.title)}</b><span>${A.esc(it.excerpt || '')}</span></a>`).join('')}</div>
  </div>
</section>`;
  })() : '';

  const brand = on.has('about') ? `<section class="hj-sec">
  <div class="hj-in hj-about">
    <div><h2>${A.esc(A.o('about_title', '') || A.BRAND())}</h2></div>
    <div><p>${A.esc(A.o('about_short', ''))}</p>
      <p><a href="${p}/doc/${A.esc(A.o('doc_about', 'about'))}.html">关于${A.esc(A.BRAND())} →</a></p></div>
  </div>
</section>` : '';

  const cta = on.has('cta') ? `<section class="hj-cta"><div class="hj-in">
    <h2>${A.esc(A.o('cta_title', '量大、要定制、要发票？'))}</h2>
    <p>${A.esc(A.o('cta_desc', '批量采购、专柜合作、定制茶品与包装，直接说需求，我们给方案。'))}</p>
    <a class="hj-btn hj-btn-inv" href="${p}/contact">留个联系方式</a>
  </div></section>` : '';

  return {
    title: A.esc(A.o('seo_title', '')) || A.BRANDLINE(),
    desc: A.o('seo_desc', '') || A.o('about_short', ''),
    body: head({ ...ctx, active: '' }, A) + '<main>' + bar + hero + catBox + grid + bases + brand + cta + '</main>' + A.pluginSlot('corp:footer') + foot(ctx, A),
    bare: true, noSide: true, pageType: 'corp-home',
    canonical: ctx.origin + p + '/',
    jsonld: A.graph([A.SEO.org(ctx.origin, ctx.lang)]),
  };
}

function listPage(ctx, A) {
  const type = ctx.corpType || 'product';
  const p = A.R.prefix(ctx.lang);
  const d = A.items(type, { cat: ctx.catId, page: ctx.page || 1, per: 24 });
  const cats = A.cats();
  const isP = type === 'product';
  const title = type === 'product' ? A.o('label_product', '茶品') : A.labelOf(type);

  const cards = d.rows.map(it => isP ? card(ctx, A, it) : `<article class="hj-card hj-card-txt">
  <div class="hj-card-b">
    <h3><a href="${A.detailPath(ctx.lang, type, it.slug)}">${A.esc(it.title)}</a></h3>
    <p class="hj-card-sub">${A.esc(it.excerpt || '')}</p>
    <p class="hj-card-foot"><span class="hj-muted">${(it.specs || []).slice(0, 2).map(s => A.esc(s.v)).join(' · ')}</span></p>
  </div></article>`).join('');

  const side = isP && cats.length ? `<aside class="hj-side">
    <h2>分类</h2>
    <a href="${p}/product/"${!ctx.catId ? ' class="on"' : ''}>全部</a>
    ${cats.map(c => `<a href="${p}/product/${A.esc(c.slug)}/"${ctx.catId === c.id ? ' class="on"' : ''}>${A.esc(c.name)}</a>`).join('')}
    <h2>其他</h2>
    <a href="${p}/case/">${A.esc(A.labelOf('case'))}</a>
    <a href="${p}/contact">批发与定制</a>
  </aside>` : '';

  const pager = d.pages > 1 ? `<nav class="hj-pager">${Array.from({ length: d.pages }, (_, i) => i + 1)
    .map(n => n === d.page ? `<b>${n}</b>` : `<a href="?page=${n}">${n}</a>`).join('')}</nav>` : '';

  const body = `<section class="hj-list">
  <div class="hj-in hj-list-in">
    ${side}
    <div class="hj-main">
      <div class="hj-crumb"><a href="${p}/">首页</a> / ${A.esc(title)}${ctx.catId ? ' / ' + A.esc(((cats.find(c => c.id === ctx.catId) || {}).name || '')) : ''}</div>
      <div class="hj-sec-h"><h1>${A.esc(title)}</h1><span class="hj-muted">共 ${d.total} 款</span></div>
      ${d.rows.length ? `<div class="hj-grid">${cards}</div>${pager}` : '<p class="hj-empty">这个分类还没有内容。</p>'}
    </div>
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

  const specs = (it.specs || []).length ? `<table class="hj-spec"><tbody>${it.specs.map(s =>
    `<tr><th>${A.esc(s.k)}</th><td>${A.esc(s.v)}</td></tr>`).join('')}</tbody></table>` : '';

  const rel = A.items('product', { per: 4 }).rows.filter(x => x.id !== it.id).slice(0, 3);

  const body = type === 'doc'
    ? `<section class="hj-doc"><div class="hj-in hj-in-narrow">
        <div class="hj-crumb"><a href="${p}/">首页</a> / <a href="${p}/${A.segOf('doc')}/">${A.esc(back)}</a></div>
        <h1>${A.esc(it.title)}</h1>
        ${it.excerpt ? `<p class="hj-lead">${A.esc(it.excerpt)}</p>` : ''}
        <div class="hj-prose">${A.md(it.content || '')}</div>
      </div></section>`
    : `<section class="hj-d"><div class="hj-in">
    <div class="hj-crumb"><a href="${p}/">首页</a> / <a href="${p}/${A.segOf(type)}/">${A.esc(back)}</a> / ${A.esc(it.title)}</div>
    <div class="hj-d-in">
      <div class="hj-d-pic">${it.cover ? `<img src="${A.esc(it.cover)}" alt="${A.esc(it.title)}">` : '<span class="hj-noimg"></span>'}</div>
      <div class="hj-d-b">
        <h1>${A.esc(it.title)}</h1>
        ${it.excerpt ? `<p class="hj-lead">${A.esc(it.excerpt)}</p>` : ''}
        <p class="hj-d-price">${A.esc(money(it.description)) || '价格请询'}</p>
        ${specs}
        <div class="hj-d-act">
          <a class="hj-btn" href="${p}/contact?p=${encodeURIComponent(it.title)}">询价 / 要样品</a>
          <a class="hj-btn hj-btn-line" href="${p}/product/">看其他款</a>
        </div>
        <ul class="hj-serv"><li>原产地直发</li><li>SGS 检测可查</li><li>15 天退换</li></ul>
      </div>
    </div>
    <div class="hj-prose hj-d-body">${A.md(it.content || '')}</div>
    ${rel.length ? `<div class="hj-rel"><h2>同店其他茶</h2><div class="hj-grid hj-grid-3">${rel.map(x => card(ctx, A, x)).join('')}</div></div>` : ''}
    ${type === 'product' ? `<div class="hj-ask"><h2>就这款，聊聊</h2>${A.form(ctx, 'inquiry', it.title, 'hj')}</div>` : ''}
  </div></section>`;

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
  const body = `<section class="hj-ct"><div class="hj-in hj-ct-in">
  <div>
    <h1>批量、定制、售后</h1>
    <p class="hj-lead">${A.esc(A.o('contact_lead', '茶怎么选、货到哪了、想做经销或定制，都可以直接找我们。'))}</p>
    <table class="hj-spec hj-spec-loose"><tbody>
      <tr><th>电话</th><td><a href="tel:${A.esc(String(A.TEL()).replace(/[^\d+]/g, ''))}">${A.esc(A.TEL())}</a></td></tr>
      <tr><th>时间</th><td>${A.esc(A.o('hours', ''))} ${A.esc(A.o('hours2', ''))}</td></tr>
      <tr><th>地址</th><td>${A.esc(A.o('addr_full', A.o('addr', '')))}${A.o('addr2', '') ? '<br>' + A.esc(A.o('addr2')) : ''}</td></tr>
      ${A.o('wechat', '') ? `<tr><th>微信</th><td>${A.esc(A.o('wechat'))}</td></tr>` : ''}
    </tbody></table>
    ${A.map({ zoom: 16, compact: true })}
  </div>
  ${A.formEntries(ctx)}
  <div class="hj-ct-form"><h2>留个需求</h2>${A.form(ctx, 'contact', ctx.preset || '', 'hj')}</div>
  ${A.pluginSlot('corp:contact', 'after-form')}
</div></section>`;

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

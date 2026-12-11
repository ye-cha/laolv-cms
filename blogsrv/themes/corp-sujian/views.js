'use strict';


const F = {
  num: n => String(n).padStart(2, '0'),
};


function head(ctx, A) {
  const p = A.R.prefix(ctx.lang);
  
  const doc = (k, d) => String(A.o('doc_' + k, d || '') || '');
  const docA = (k, label) => {
    const sl = doc(k);
    return sl ? '<a href="' + p + '/doc/' + A.esc(sl) + '.html">' + A.esc(label) + '</a>' : '';
  };
  
  const _navDefault = `<a href="${p}/product/">${A.esc(A.label('product', '茶品'))}</a>
      <a href="${p}/case/">${A.esc(A.labelOf('case'))}</a>
      ${docA('health', A.label('doc_health_l', '健康茶'))}
      ${docA('about', '关于')}
      <a href="${p}/contact">联系</a>`;
  const navLinks = A.navList(p) || _navDefault;

  return `<header class="sj-hd">
  <div class="sj-hd-in">
    <a class="sj-logo" href="${p}/">${A.esc(A.BRAND())}<i>${A.esc(A.BRAND_EN ? A.BRAND_EN() : '')}</i></a>
    <nav class="sj-nav">
      ${navLinks}
    </nav>
  </div>
</header>`;
}


function foot(ctx, A) {
  const p = A.R.prefix(ctx.lang);
  return `<footer class="sj-ft">
  <div class="sj-ft-in">
    <p class="sj-ft-brand">${A.BRANDLINE()}</p>
    <p>${A.esc(A.o('company', A.BRAND()))}${A.o('addr', '') ? '　' + A.esc(A.o('addr')) : ''}</p>
    <p><a href="tel:${A.esc(String(A.TEL()).replace(/[^\d+]/g, ''))}">${A.esc(A.TEL())}</a>
      <span>·</span><a href="${p}/contact">留言</a>
      <span>·</span>© ${A.esc(A.o('since', '2015'))}–${new Date().getFullYear()}
      ${A.o('icp', '') ? '<span>·</span>' + A.esc(A.o('icp')) : ''}</p>
  </div>
</footer>`;
}


function row(ctx, A, it, i) {
  const href = A.detailPath(ctx.lang, 'product', it.slug);
  const specs = (it.specs || []).slice(0, 3).map(s => A.esc(s.v || s.k)).join(' · ');
  return `<article class="sj-row">
  <a class="sj-row-pic" href="${href}">${it.cover
    ? `<img src="${A.esc(it.cover)}" alt="${A.esc(it.title)}" loading="lazy">`
    : '<span class="sj-ph"></span>'}</a>
  <div class="sj-row-b">
    <span class="sj-row-no">${F.num(i + 1)}</span>
    <h3><a href="${href}">${A.esc(it.title)}</a></h3>
    ${it.excerpt ? `<p class="sj-row-lead">${A.esc(it.excerpt)}</p>` : ''}
    <p class="sj-row-meta">${specs ? specs + '　' : ''}${it.description ? `<b>${A.esc(it.description)}</b>` : ''}</p>
    <a class="sj-row-go" href="${href}">看这一款</a>
  </div>
</article>`;
}

function home(ctx, A) {
  const p = A.R.prefix(ctx.lang);
  const on = new Set(A.blocks().filter(b => b.on).map(b => b.k));
  const prods = A.items('product', { per: 4 }).rows;
  const bases = A.items('case', { per: 6 }).rows;

  const hero = `<section class="sj-hero">
  <div class="sj-wrap">
    ${(() => {
      const p3 = [A.o('hero_tag_l', ''), A.o('hero_tag_b', ''), A.o('hero_tag_r', '')].filter(Boolean);
      return p3.length ? '<p class="sj-eyebrow">' + p3.map(A.esc).join('　·　') + '</p>' : '';
    })()}
    <h1 class="sj-h1">${A.o('hero_title', '') || A.esc(A.BRAND())}</h1>
    <p class="sj-lead">${A.esc(A.o('hero_desc', ''))}</p>
    <p class="sj-hero-meta">
      <a href="${p}/product/">看茶品</a>${doc('health') ? '<span>／</span>' + docA('health', A.label('doc_health_l', '健康茶')) : ''}
    </p>
  </div>
</section>`;

  
  const quote = `<section class="sj-quote">
  <div class="sj-wrap">
    <blockquote>
      <p>${A.esc(A.o('quote_text', '兰，密林深谷之花也。其香呈凉，其韵亦凉；香韵咸凉，乃幽兰之性也。'))}</p>
      <cite>${A.esc(A.o('quote_by', '《兰系列 · 序》'))}</cite>
    </blockquote>
  </div>
</section>`;

  const goods = (on.has('products') && prods.length) ? `<section class="sj-sec" id="goods">
  <div class="sj-wrap">
    <div class="sj-sec-h">
      <h2>茶品</h2>
      <a href="${p}/product/">全部 ${A.items('product', { per: 1 }).total} 款 →</a>
    </div>
    <div class="sj-rows">${prods.map((it, i) => row(ctx, A, it, i)).join('')}</div>
  </div>
</section>` : '';

  const terroir = (on.has('cases') && bases.length) ? `<section class="sj-sec sj-sec-line" id="case">
  <div class="sj-wrap">
    <div class="sj-sec-h">
      <h2>${A.esc(A.labelOf('case'))}</h2>
      <p>${A.esc(A.o('case_lead', '森林状态不只看表象，要实地去看、沉下心深耕。'))}</p>
    </div>
    <ol class="sj-bases">${bases.map((it, i) => `<li>
      <span class="sj-base-no">${F.num(i + 1)}</span>
      <a href="${A.detailPath(ctx.lang, 'case', it.slug)}">${A.esc(it.title)}</a>
      <em>${A.esc(it.excerpt || '')}</em>
    </li>`).join('')}</ol>
  </div>
</section>` : '';

  
  const three = (on.has('advantage') || on.has('craft')) ? `<section class="sj-sec sj-sec-line">
  <div class="sj-wrap">
    <div class="sj-three">
      ${(() => {
        const rows = [1, 2, 3].map(n => ({
          t: A.o('adv_' + n + '_t', ''),
          d: A.o('adv_' + n, ''),
        })).filter(x => x.t || x.d);
        if (!rows.length) return '';
        return rows.map(x => '<div>' + (x.t ? '<h3>' + A.esc(x.t) + '</h3>' : '')
          + (x.d ? '<p>' + A.esc(x.d) + '</p>' : '') + '</div>').join('');
      })()}
    </div>
  </div>
</section>` : '';

  const about = on.has('about') ? `<section class="sj-sec sj-sec-line" id="about">
  <div class="sj-wrap sj-about">
    <div class="sj-about-t"><h2>关于${A.esc(A.BRAND())}</h2></div>
    <div class="sj-about-b">
      <p class="sj-about-lead">${A.esc(A.o('about_short', ''))}</p>
      <p>${A.esc(A.o('about_long', ''))}</p>
      <p><a href="${p}/doc/${A.esc(A.o('doc_about', 'about'))}.html">读完整的品牌故事 →</a></p>
    </div>
  </div>
</section>` : '';

  const cta = on.has('cta') ? `<section class="sj-cta">
  <div class="sj-wrap">
    <h2>${A.esc(A.o('cta_title', '先寄一泡，喝过再说。'))}</h2>
    <p>${A.esc(A.o('cta_desc', '告诉我们你平时喝什么口味、什么价位，我们按你的口味配一泡寄过去。'))}</p>
    <p class="sj-cta-act"><a class="sj-btn" href="${p}/contact">留下地址与口味</a>
      <span>${A.esc(A.TEL())}　${A.esc(A.o('hours', '09:00–20:00'))}</span></p>
  </div>
</section>` : '';

  return {
    title: A.esc(A.o('seo_title', '')) || A.BRANDLINE(),
    desc: A.o('seo_desc', '') || A.o('about_short', ''),
    body: head({ ...ctx, active: '' }, A) + '<main>' + hero + quote + goods + terroir + three + about + cta + '</main>'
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
  const title = type === 'product' ? A.esc(A.o('label_product', '茶品')) : A.esc(A.labelOf(type));
  const cats = type === 'product' ? A.cats() : [];

  const rows = d.rows.map((it, i) => type === 'product' ? row(ctx, A, it, i) : `<article class="sj-row sj-row-txt">
  <div class="sj-row-b">
    <span class="sj-row-no">${F.num(i + 1)}</span>
    <h3><a href="${A.detailPath(ctx.lang, type, it.slug)}">${A.esc(it.title)}</a></h3>
    ${it.excerpt ? `<p class="sj-row-lead">${A.esc(it.excerpt)}</p>` : ''}
    <p class="sj-row-meta">${(it.specs || []).slice(0, 3).map(s => A.esc(s.v)).join('　')}</p>
  </div>
</article>`).join('');

  const tabs = cats.length ? `<nav class="sj-tabs">
    <a href="${p}/product/"${!ctx.catId ? ' class="on"' : ''}>全部</a>
    ${cats.map(c => `<a href="${p}/product/${A.esc(c.slug)}/"${ctx.catId === c.id ? ' class="on"' : ''}>${A.esc(c.name)}</a>`).join('')}
  </nav>` : '';

  const pager = d.pages > 1 ? `<nav class="sj-pager">${Array.from({ length: d.pages }, (_, i) => i + 1)
    .map(n => n === d.page ? `<b>${n}</b>` : `<a href="?page=${n}">${n}</a>`).join('')}</nav>` : '';

  const body = `<section class="sj-list">
  <div class="sj-wrap">
    <h1 class="sj-h1 sj-h1-sm">${title}</h1>
    <p class="sj-lead">${A.esc(A.o('list_desc_' + type, ''))}</p>
    ${tabs}
    ${d.rows.length ? `<div class="sj-rows">${rows}</div>${pager}` : '<p class="sj-empty">还没有内容。</p>'}
  </div>
</section>`;

  return {
    title: (type === 'product' ? A.o('label_product', '茶品') : A.labelOf(type)) + ' · ' + A.BRAND(),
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
  const back = type === 'doc' ? A.labelOf('doc') : A.labelOf(type);

  const specs = (it.specs || []).length ? `<dl class="sj-spec">${it.specs.map(s =>
    `<div><dt>${A.esc(s.k)}</dt><dd>${A.esc(s.v)}</dd></div>`).join('')}</dl>` : '';

  const headBlock = `<section class="sj-d-head">
  <div class="sj-wrap">
    <p class="sj-crumb"><a href="${p}/">首页</a> ／ <a href="${p}/${A.segOf(type)}/">${A.esc(back)}</a></p>
    <h1 class="sj-h1 sj-h1-sm">${A.esc(it.title)}</h1>
    ${it.excerpt ? `<p class="sj-lead">${A.esc(it.excerpt)}</p>` : ''}
    ${it.description ? `<p class="sj-price">${A.esc(it.description)}</p>` : ''}
  </div>
</section>`;

  const pic = it.cover ? `<figure class="sj-d-fig"><img src="${A.esc(it.cover)}" alt="${A.esc(it.title)}"></figure>` : '';

  const body = type === 'doc'
    
    ? `<section class="sj-doc"><div class="sj-wrap"><div class="sj-doc-txt">${A.md(it.content || '')}</div></div></section>`
    : `<section class="sj-d-b"><div class="sj-wrap sj-wrap-mid">${specs}
        <div class="sj-d-txt">${A.md(it.content || '')}</div>
        ${(it.gallery || []).length ? `<div class="sj-gal">${it.gallery.map(g =>
          `<img src="${A.esc(g)}" alt="${A.esc(it.title)}" loading="lazy">`).join('')}</div>` : ''}
        ${type === 'product' ? `<div class="sj-d-ask">
          <p>想知道这款适合不适合你？说说平时喝什么，我们给个说法。</p>
          <a class="sj-btn" href="${p}/contact?p=${encodeURIComponent(it.title)}">询价 / 要样品</a></div>` : ''}
      </div></section>`;

  return {
    title: it.title + ' · ' + A.BRAND(),
    desc: it.excerpt || A.o('seo_desc', '') || A.o('about_short', ''),
    ogImage: it.cover,
    body: head({ ...ctx, active: 'goods' }, A) + '<main>' + headBlock + pic + body + '</main>'
      + foot(ctx, A),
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
  const body = `<section class="sj-contact">
  <div class="sj-wrap">
    <h1 class="sj-h1 sj-h1-sm">来喝茶</h1>
    <p class="sj-lead">${A.esc(A.o('contact_lead', '茶怎么选、货到哪了、想做经销或定制，都可以直接找我们。'))}</p>
    <dl class="sj-info">
      <div><dt>电话</dt><dd><a href="tel:${A.esc(String(A.TEL()).replace(/[^\d+]/g, ''))}">${A.esc(A.TEL())}</a></dd></div>
      ${A.o('hours', '') ? `<div><dt>时间</dt><dd>${A.esc(A.o('hours'))} ${A.esc(A.o('hours2', ''))}</dd></div>` : ''}
      <div><dt>地址</dt><dd>${A.esc(A.o('addr_full', A.o('addr', '')))}${A.o('addr2', '') ? '<br>' + A.esc(A.o('addr2')) : ''}</dd></div>
      ${A.o('wechat', '') ? `<div><dt>微信</dt><dd>${A.esc(A.o('wechat'))}</dd></div>` : ''}
    </dl>
    ${A.map({ zoom: 16, compact: true })}
    ${A.formEntries(ctx)}
    <div class="sj-form">${A.form(ctx, 'contact', ctx.preset || '', 'sj')}</div>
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

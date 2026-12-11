'use strict';
/* ============================================================================
   企业站功能包 · 结构化数据（JSON-LD）
   ----------------------------------------------------------------------------
   ★ 为什么必须有：企业站被搜到的入口是「公司名 + 电话/地址」这类查询，
     富媒体结果（面包屑、公司卡片、产品卡）全靠 Schema 喂给搜索引擎。
     只写 meta description 是不够的 —— 那是给「描述」用的，不是给「实体」用的。

   ★ 注入点在 lib/shell.js:47 —— 它收 `opt.jsonld` 就输出
     `<script type="application/ld+json">`。也就是说管道早就有了，
     **全站从来没有一个页面生成过它**。这里补上生产者。

   ★ 只输出 JSON 本体，不要 <script> 标签：shell.js 负责包。
   ★ 全部用 JSON.stringify 拼，不手写字符串 —— 地址里一个引号就能把整段弄坏，
     而那种坏法在浏览器里是静默忽略（结构化数据失效但页面正常），最难发现。
   ========================================================================== */

const D = require('./db');

const o = (k, d) => String(D.opt('corp.' + k, '') || d || '');

function j(v) { return JSON.stringify(v); }

/**
 * 详情页的绝对地址。
 * ★★ 踩过的坑：第一版写成 `origin + '/' + slug + '.html'`，**漏了类型前缀** ——
 *   产品真实地址是 /product/<slug>.html，Schema 里却给 /<slug>.html。
 *   爬虫拿到会 404，富媒体结果直接不出现，而页面上看不出任何异常。
 *   这里按 type 显式拼，只认三个已知类型。
 */
function detailUrl(origin, lang, type, slug) {
  const p = (lang && lang !== 'zh') ? '/' + lang : '';
  /* 段名唯一真源在 corp.js 的 SEG（加类型时漏改这里 = Schema 指向 404） */
  let seg = 'product';
  try { seg = require('./corp').segOf(type); } catch (e) { seg = 'product'; }
  return origin + p + '/' + seg + '/' + encodeURIComponent(slug) + '.html';
}

/**
 * 站点级实体：Organization + LocalBusiness（两个都要）。
 * Organization 描述「这家公司是什么」，LocalBusiness 描述「这家店在哪、怎么找」。
 * 企业站有实体门店/厂区，两个都填才对得上搜索结果里的公司卡片。
 */
function org(originArg, lang) {
  /* ★ 必须用调用方传进来的 origin（= 这个站的真实域名），
     不能读 process.env.ORIGIN —— 容器里那个变量可能没设，
     于是 Schema 里就没有 url，搜索引擎认不出"哪家公司"。
     第一版踩过：输出里 url 整条消失，而页面上看不出来。 */
  const origin = String(originArg || process.env.ORIGIN || '').replace(/\/+$/, '');
  /* ★ 公司名兜底不许再造名字（2026-12-07 老吕第 3 条）：
     原来兜底是「品牌 + 茶业」—— 客户没填全称时，结构化数据里就出现
     一个他工商注册里根本不存在的公司，搜索引擎照着建公司卡片。
     现在只用真实填过的值：全称 → 品牌 → 域名。 */
  const name = o('company', '') || o('brand', '') || String(origin || '').replace(/^https?:\/\//, '');
  const addr = o('addr_full', '') || o('addr', '');
  const hours = [o('hours', ''), o('hours2', '')].filter(Boolean).join(' ');

  const data = {
    '@context': 'https://schema.org',
    '@type': ['Organization', 'LocalBusiness'],
    name,
    /* ★ 空串一律转 undefined —— `JSON.stringify` 会把 undefined 丢掉，
       输出里就不会出现 `"description":""` 这种空值。
       空值在 Google 的结构化数据测试工具里会报 "字段为空"，
       而 schema.org 的语义是「没有这个字段」而不是「这个字段是空的」。 */
    alternateName: o('brand_en', '') || undefined,
    description: (o('seo_desc', '') || o('about_short', '')) || undefined,
    telephone: o('tel', '') || undefined,
    email: o('mail', '') || undefined,
    url: origin ? origin + ((lang && lang !== 'zh') ? '/' + lang + '/' : '/') : undefined,
    address: addr ? {
      '@type': 'PostalAddress',
      streetAddress: addr,
      /* 行政区不再写死勐海（2026-12-07 老吕第 3 条）：客户在哪儿就填哪儿。
         corp.addr_region / corp.addr_city 都可空，空则该字段不输出。 */
      addressLocality: o('addr_city', '') || undefined,
      addressRegion: o('addr_region', '') || undefined,
      addressCountry: 'CN',
    } : undefined,
    openingHours: hours || undefined,
    sameAs: o('wechat', '') ? undefined : undefined,   // 微信个人号不是公开主页，不作为 sameAs
  };
  return data;
}

/** 面包屑。三级以内，与企业站的信息层级一致（首页 → 类型 → 详情） */
function breadcrumb(origin, lang, trail) {
  const p = (lang && lang !== 'zh') ? '/' + lang : '';
  return {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: trail.map((x, i) => ({
      '@type': 'ListItem',
      position: i + 1,
      name: x.name,
      item: origin + p + x.path,
    })),
  };
}

/** 产品。★ offers 必须给，否则 Google 不给产品富媒体结果。 */
function product(it, origin, lang) {
  const url = detailUrl(origin, lang, 'product', it.slug);
  const price = String(it.description || '').match(/[\d,]+(\.\d+)?/);
  const imgs = [it.cover, ...(it.gallery || [])].filter(Boolean);
  return {
    '@context': 'https://schema.org',
    '@type': 'Product',
    name: it.title,
    description: it.excerpt || String(it.content || '').slice(0, 120),
    image: imgs.length ? imgs.map(x => (/^https?:/.test(x) ? x : origin + x)) : undefined,
    url,
    brand: { '@type': 'Brand', name: o('brand', '') || undefined },
    offers: price ? {
      '@type': 'Offer',
      price: String(price[0]).replace(/,/g, ''),
      priceCurrency: 'CNY',
      availability: 'https://schema.org/InStock',
      url,
    } : undefined,
    additionalProperty: (it.specs || []).length
      ? it.specs.map(s => ({ '@type': 'PropertyValue', name: s.k, value: s.v }))
      : undefined,
  };
}

/** 招聘岗位。JobPosting 有三个必填：title / description / datePosted */
function jobPosting(it, origin, lang) {
  const url = detailUrl(origin, lang, 'job', it.slug);
  const spec = {};
  for (const s of (it.specs || [])) spec[s.k] = s.v;
  return {
    '@context': 'https://schema.org',
    '@type': 'JobPosting',
    title: it.title,
    description: it.content || it.excerpt || '',
    datePosted: String(it.published_at || '').slice(0, 10) || undefined,
    employmentType: 'FULL_TIME',
    hiringOrganization: {
      '@type': 'Organization',
      name: o('company', o('brand', '') + '茶业'),
      sameAs: origin || undefined,
    },
    jobLocation: spec['地点'] ? {
      '@type': 'Place',
      address: { '@type': 'PostalAddress', addressLocality: spec['地点'], addressCountry: 'CN' },
    } : undefined,
    baseSalary: it.description ? {
      '@type': 'MonetaryAmount',
      currency: 'CNY',
      value: { '@type': 'QuantitativeValue', value: it.description },
    } : undefined,
    url,
  };
}

module.exports = { org, breadcrumb, product, jobPosting, detailUrl, j };

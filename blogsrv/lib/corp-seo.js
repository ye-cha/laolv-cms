'use strict';


const D = require('./db');

const o = (k, d) => String(D.opt('corp.' + k, '') || d || '');

function j(v) { return JSON.stringify(v); }


function detailUrl(origin, lang, type, slug) {
  const p = (lang && lang !== 'zh') ? '/' + lang : '';
  
  let seg = 'product';
  try { seg = require('./corp').segOf(type); } catch (e) { seg = 'product'; }
  return origin + p + '/' + seg + '/' + encodeURIComponent(slug) + '.html';
}


function org(originArg, lang) {
  
  const origin = String(originArg || process.env.ORIGIN || '').replace(/\/+$/, '');
  
  const name = o('company', '') || o('brand', '') || String(origin || '').replace(/^https?:\/\//, '');
  const addr = o('addr_full', '') || o('addr', '');
  const hours = [o('hours', ''), o('hours2', '')].filter(Boolean).join(' ');

  const data = {
    '@context': 'https://schema.org',
    '@type': ['Organization', 'LocalBusiness'],
    name,
    
    alternateName: o('brand_en', '') || undefined,
    description: (o('seo_desc', '') || o('about_short', '')) || undefined,
    telephone: o('tel', '') || undefined,
    email: o('mail', '') || undefined,
    url: origin ? origin + ((lang && lang !== 'zh') ? '/' + lang + '/' : '/') : undefined,
    address: addr ? {
      '@type': 'PostalAddress',
      streetAddress: addr,
      
      addressLocality: o('addr_city', '') || undefined,
      addressRegion: o('addr_region', '') || undefined,
      addressCountry: 'CN',
    } : undefined,
    openingHours: hours || undefined,
    sameAs: o('wechat', '') ? undefined : undefined,   
  };
  return data;
}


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

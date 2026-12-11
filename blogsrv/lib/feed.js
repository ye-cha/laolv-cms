'use strict';

const D = require('./db');
const R = require('./route');
const { esc } = require('./md');
const { htmlLang } = require('./i18n');

const LANGS = () => D.languages();

function w3c(s) {
  if (!s) return new Date().toISOString();
  const t = Date.parse(String(s).replace(' ', 'T') + 'Z');
  return new Date(Number.isFinite(t) ? t : Date.now()).toISOString();
}

function rfc822(s) {
  if (!s) return new Date().toUTCString();
  const t = Date.parse(String(s).replace(' ', 'T') + 'Z');
  return new Date(Number.isFinite(t) ? t : Date.now()).toUTCString();
}

function rss(lang, origin) {
  const rows = D.listPosts(lang, 1, { perPage: 20 }).rows;
  /* ★ 站点名要走**当前博客**的名字（2026-12-04）：十个子域博客共用一个进程，
     直接读配置项 site.name 会让十份 RSS 全叫同一个名字，
     订阅器里十个源长得一模一样，读者分不出哪个是自己的。 */
  const b = require('./blog-host').current();
  const name = (b && b.subdomain)
    ? String(b.title || b.subdomain)
    : (D.optL('site.name', lang) || '老吕');
  const desc = (b && b.subdomain)
    ? String(b.desc || '')
    : (D.optL('site.description', lang) || '');

  const items = rows.map(r => {
    const link = origin + R.postUrl(lang, r.slug);
    return `  <item>
    <title>${esc(r.title)}</title>
    <link>${esc(link)}</link>
    <guid isPermaLink="true">${esc(link)}</guid>
    <pubDate>${rfc822(r.published_at)}</pubDate>
${r.excerpt ? `    <description>${esc(r.excerpt)}</description>\n` : ''}  </item>`;
  }).join('\n');

  return `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">
<channel>
  <title>${esc(name)}</title>
  <link>${esc(origin + R.prefix(lang) + '/')}</link>
  <description>${esc(desc)}</description>
  <language>${esc(htmlLang(lang))}</language>
  <lastBuildDate>${new Date().toUTCString()}</lastBuildDate>
  <atom:link href="${esc(origin + R.prefix(lang) + '/feed')}" rel="self" type="application/rss+xml"/>
${items}
</channel>
</rss>`;
}

function sitemap(origin) {
  const langs = LANGS();
  const d = D.open();
  const out = [];

  const url = (loc, lastmod, pri, alternates) => {
    const alt = (alternates || []).map(a =>
      `    <xhtml:link rel="alternate" hreflang="${esc(htmlLang(a.lang))}" href="${esc(a.href)}"/>`).join('\n');
    return `  <url>\n    <loc>${esc(loc)}</loc>`
      + (lastmod ? `\n    <lastmod>${w3c(lastmod)}</lastmod>` : '')
      + `\n    <priority>${pri || '0.5'}</priority>`
      + (alt ? '\n' + alt : '') + '\n  </url>';
  };

  for (const l of langs) {
    out.push(url(origin + R.prefix(l) + '/', null, l === 'zh' ? '1.0' : '0.8',
      langs.map(x => ({ lang: x, href: origin + R.prefix(x) + '/' }))));
  }

  const contents = d.prepare(`SELECT id, type, slug, updated_at, published_at FROM contents
    WHERE ${D.PUB()} ORDER BY id`).all();
  const polyByGroup = new Map();
  for (const p of d.prepare(`SELECT group_id, lang, slug, updated_at FROM poly_contents WHERE status='publish'`).all()) {
    if (!polyByGroup.has(p.group_id)) polyByGroup.set(p.group_id, []);
    polyByGroup.get(p.group_id).push(p);
  }

  for (const c of contents) {
    const versions = [{ lang: 'zh', slug: c.slug }].concat(polyByGroup.get(c.id) || []);
    const alts = versions.map(v => ({ lang: v.lang, href: origin + R.postUrl(v.lang, v.slug) }));
    const pri = c.type === 'page' ? '0.7' : '0.8';
    for (const v of versions) {
      const last = (v.updated_at || c.updated_at || c.published_at);
      out.push(url(origin + R.postUrl(v.lang, v.slug), last, pri, alts));
    }
  }

  for (const l of langs) {
    const p = origin + R.prefix(l);
    out.push(url(p + '/category/', null, '0.6'));
    out.push(url(p + '/tag/', null, '0.6'));
    out.push(url(p + '/archives/', null, '0.5'));
  }

  const cats = d.prepare(`SELECT m.id, m.slug, m.names_i18n, m.name, m.name_en, m.slug_i18n,
      COUNT(c.id) AS cnt
    FROM metas m
    LEFT JOIN relationships r ON r.meta_id = m.id
    LEFT JOIN contents c ON c.id = r.content_id
      AND ${D.PUB('c')} AND c.type='post'
    WHERE m.type='category'
    GROUP BY m.id
    HAVING cnt > 0`).all();
  for (const l of langs) {
    for (const m of cats) out.push(url(origin + R.metaUrl(l, 'category', D.metaSlug(m, l)), null, '0.6'));
  }

  const tags = d.prepare(`SELECT m.id, m.slug, m.names_i18n, m.name, m.name_en, m.slug_i18n,
      COUNT(c.id) AS cnt
    FROM metas m
    LEFT JOIN relationships r ON r.meta_id = m.id
    LEFT JOIN contents c ON c.id = r.content_id
      AND ${D.PUB('c')} AND c.type='post'
    WHERE m.type='tag'
    GROUP BY m.id
    HAVING cnt > 0`).all();
  for (const l of langs) {
    for (const m of tags) out.push(url(origin + R.metaUrl(l, 'tag', D.metaSlug(m, l)), null, '0.6'));
  }

  /* 联系页（2026-12-02）：有地图/联系方式时它才是真实存在的一页，才进地图。 */
  try {
    const MAP = require('./map');
    const g = k => String(D.opt(k, '') || '').trim();
    const has = MAP.has({ ns: 'blog' }) || !!(g('blogger.email') || g('blogger.wechat') || g('blogger.weibo') || g('blogger.github'));
    if (has) for (const l of langs) out.push(url(origin + R.prefix(l) + '/contact', null, '0.6'));
  } catch (e) { /* 没有 map 模块（老部署）：跳过 */ }

  const months = D.archiveMonths();
  const years = [...new Set(months.map(m => m.y))];
  for (const l of langs) {
    const p = origin + R.prefix(l) + '/archives/';
    for (const y of years) out.push(url(p + y + '/', null, '0.5'));
    for (const m of months) out.push(url(p + m.y + '/' + m.m + '/', null, '0.5'));
  }

  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"
        xmlns:xhtml="http://www.w3.org/1999/xhtml">
${out.join('\n')}
</urlset>`;
}

/**
 * 企业站地图（2026-12-02）
 * ---------------------------------------------------------------------------
 * ★ 为什么必须单独一份：企业站域名下如果发博客的 sitemap，等于告诉搜索引擎
 *   「这个域名上有一堆 /post/xxx.html」—— 那些地址在 company 域名上是 301 走的，
 *   几百条重定向会把抓取预算烧光，企业站自己的产品页反而排不上。
 * ★ 只收企业站真实存在的地址：首页、四个列表、有内容的详情、联系页。
 *   空列表不进（列表页在没有内容时前台也是空壳，没必要让引擎去抓）。
 */
function sitemapCorp(origin) {
  const d = D.open();
  const out = [];
  const url = (loc, lastmod, pri) =>
    `  <url>\n    <loc>${esc(loc)}</loc>`
    + (lastmod ? `\n    <lastmod>${w3c(lastmod)}</lastmod>` : '')
    + `\n    <priority>${pri || '0.5'}</priority>\n  </url>`;

  const SEG = { product: 'product', case: 'case', job: 'job', download: 'download' };
  const rows = d.prepare(`SELECT id, type, slug, updated_at, published_at FROM contents
    WHERE status='publish' AND deleted_at IS NULL
      AND type IN ('product','case','job','download')
    ORDER BY type, id`).all();

  out.push(url(origin + '/', null, '1.0'));

  /* 列表页：有内容才出。招聘/下载还要看后台开关 —— 关掉了页面是 404 的。 */
  const on = k => String(D.opt('corp.' + k, '0')) === '1';
  const has = {};
  for (const r of rows) has[r.type] = (has[r.type] || 0) + 1;
  for (const t of ['product', 'case', 'job', 'download']) {
    if (!has[t]) continue;
    if (t === 'job' && !on('show_job')) continue;
    if (t === 'download' && !on('show_download')) continue;
    out.push(url(origin + '/' + SEG[t] + '/', null, '0.8'));
  }

  for (const r of rows) {
    if (r.type === 'job' && !on('show_job')) continue;
    if (r.type === 'download' && !on('show_download')) continue;
    out.push(url(origin + '/' + SEG[r.type] + '/' + encodeURIComponent(r.slug) + '.html',
      r.updated_at || r.published_at, r.type === 'product' ? '0.9' : '0.7'));
  }

  out.push(url(origin + '/contact', null, '0.6'));

  /* ★ 四张投递页各自入 sitemap（2026-12-02）
     它们不是"隐藏的表单"，而是四个有独立标题与说明的落地页：
     搜"后月 招聘""后月 批发"时能直接落到对应页面。
     ★ 只列**启用且有字段**的表单：后台关掉的那张，前台是 404，列进来就是坏链。 */
  try {
    const CORP = require('./corp');
    const KEYPATH = k => '/contact/' + (k === 'contact' ? 'message' : k);
    for (const f of CORP.forms(true)) {
      if (!f.key || String(f.key).startsWith('_')) continue;
      if (!Array.isArray(f.fields) || !f.fields.length) continue;
      out.push(url(origin + KEYPATH(f.key), null, '0.6'));
    }
  } catch (e) { /* 企业站模块没装：不列，不影响 sitemap */ }

  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${out.join('\n')}
</urlset>`;
}



module.exports = { rss, sitemap, sitemapCorp, w3c, rfc822 };

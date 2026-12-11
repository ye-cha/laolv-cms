'use strict';


const SK = require('./side-kit');

function isKangriSite(D) {
  return D.opt('site.kind', '') === 'kangri';
}


function catLeft(D, t, curSlug) {
  const cats = D.categories('zh').filter(c => c.cnt > 0);
  const total = cats.reduce((a, c) => a + c.cnt, 0);
  
  const rows = [{ href: '/category/', name: '全部分类', n: total, on: !curSlug }]
    .concat(cats.map(c => {
      const s = D.metaSlug(c, 'zh');
      return {
        href: '/category/' + encodeURIComponent(s) + '/',
        name: c.name,
        n: c.cnt,
        on: String(s) === String(curSlug || ''),
      };
    }));
  return SK.card(t('nav.category'), SK.list(rows), { cls: 'side-sec-cat' });
}


function tagLeft(D, t, curSlug) {
  const tags = D.allTags('zh').slice(0, 30);
  const rows = [{ href: '/tag/', name: '全部标签', n: D.allTags('zh').length, on: !curSlug }]
    .concat(tags.map(x => {
      const s = D.metaSlug(x, 'zh');
      return {
        href: '/tag/' + encodeURIComponent(s) + '/',
        name: x.name,
        n: x.cnt,
        on: String(s) === String(curSlug || ''),
      };
    }));
  return SK.card(t('nav.tags'), SK.list(rows), { cls: 'side-sec-cat' });
}


function archiveRight(D, t, opts) {
  const o = opts || {};
  const pairs = [];
  if (o.count !== undefined) pairs.push(['条目', o.count + ' 篇']);
  if (o.years) pairs.push(['年份跨度', o.years]);
  if (o.updated) pairs.push(['最近更新', o.updated]);

  const blocks = [
    pairs.length ? SK.card(o.title || '本页概况', SK.stats(pairs)) : '',
    SK.card('按时间读', SK.list([
      { href: '/chrono', name: '抗战编年' },
      { href: '/archives', name: '文章归档' },
      { href: '/archives', name: '抗战大事件' },
    ])),
    SK.card('按主题读', SK.list([
      { href: '/topic', name: '专题馆' },
      { href: '/dict', name: '名词词典' },
      { href: '/category/', name: '全部分类' },
    ])),
  ];
  return blocks.filter(Boolean).join('\n');
}


function forMeta(D, t, ctx) {
  if (!isKangriSite(D)) return null;
  const type = ctx.type === 'tag' ? 'tag' : 'category';
  const left = type === 'tag'
    ? tagLeft(D, t, ctx.meta ? (ctx.meta.urlSlug || ctx.meta.slug) : '')
    : catLeft(D, t, ctx.meta ? (ctx.meta.urlSlug || ctx.meta.slug) : '');

  
  const cnt = ctx.meta && ctx.meta.cnt !== undefined ? Number(ctx.meta.cnt) : undefined;
  const right = archiveRight(D, t, { count: cnt, title: '本类概况' });
  return { left, right };
}

module.exports = { forMeta, isKangriSite, catLeft, tagLeft, archiveRight };

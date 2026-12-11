'use strict';
/**
 * 分类 / 标签 / 归档这些"史料频道"的侧栏（2026-11-30）
 * ---------------------------------------------------------------------------
 * 老吕：「category/，史料左栏、右栏要显示为史料内容」。
 *
 * 原来这些页挂的是博客侧栏：文章分类 / 搜索 / 最新文章 / 标签云 ——
 * 那是"博客的时间流"叙事。史料站的读者在分类页想知道的是
 * **这个分类有多大、跨多少年、还有哪些类**，而不是"最近写了什么"。
 *
 * 左栏 = 分类目录（全部类 + 篇数 + 当前项高亮）
 * 右栏 = 本页规模（篇数 / 年份跨度 / 最近更新）+ 编年与专题入口
 *
 * ★ 只在"站点身份是 kangri"时启用（`isKangriSite()`），
 *   其它站（laolv.org / xuecha.org）的侧栏一行不变 —— 这是频道特性，
 *   不是要改七站共用的侧栏。
 */

const SK = require('./side-kit');

function isKangriSite(D) {
  return D.opt('site.kind', '') === 'kangri';
}

/** 分类目录（左栏） */
function catLeft(D, t, curSlug) {
  const cats = D.categories('zh').filter(c => c.cnt > 0);
  const total = cats.reduce((a, c) => a + c.cnt, 0);
  /* ★ 一律走 `D.metaSlug()`（2026-12-05）：它保证出 ASCII，中文名字回落成 `c<id>`。
     原来这里写 `c.urlSlug || c.slug`，`c.slug` 是库里的原值（可能是中文），
     回落一次就把 %E9%9A%8F%E7%AC%94 又放回地址栏 —— 而且只在"urlSlug 恰好缺失"时出现，
     平时看不出来。 */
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

/** 标签目录（左栏，按篇数取前 30） */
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

/** 右栏：本页规模 + 时间跨度 + 换读法 */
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

/** 给 metaIndex / metaList 用的统一入口 */
function forMeta(D, t, ctx) {
  if (!isKangriSite(D)) return null;
  const type = ctx.type === 'tag' ? 'tag' : 'category';
  const left = type === 'tag'
    ? tagLeft(D, t, ctx.meta ? (ctx.meta.urlSlug || ctx.meta.slug) : '')
    : catLeft(D, t, ctx.meta ? (ctx.meta.urlSlug || ctx.meta.slug) : '');

  /* 本页规模：从 meta 对象上取（views 已经把 cnt 算好了） */
  const cnt = ctx.meta && ctx.meta.cnt !== undefined ? Number(ctx.meta.cnt) : undefined;
  const right = archiveRight(D, t, { count: cnt, title: '本类概况' });
  return { left, right };
}

module.exports = { forMeta, isKangriSite, catLeft, tagLeft, archiveRight };

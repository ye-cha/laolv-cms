'use strict';
/**
 * 学茶网 teadoc 主题的视图层（2026-11-27）
 * ============================================================================
 * 老吕：「多个博客、公用主题文件的问题要从根本解决，多个博客多个独立主题。」
 *
 * 这个文件的存在本身就是那个解法：
 *   · `lib/views.js` 实现的是**基准主题 laolv** 的 DOM
 *   · 本文件覆盖掉需要不一样的那些函数 → 两个主题物理隔离
 *   · 改这里**不可能**影响 laolv.org（它根本不会 require 到这份文件）
 *   · 以后加第三个主题，只需放一个 views.js，lib/views.js 一行不用改
 *
 * ★ 为什么不能继续在 views.js 里写 `if (isDocLayout)`：
 *   今天为此踩了 6 次（评论样式、列表页、防闪烁脚本、目录结构、归档、
 *   索引页）。每次加一个 if，函数就长一段，而**下一个主题来了还要再加**。
 *   分流写在函数体里 = 两套逻辑缠在一根绳上；分流放在文件边界 = 剪断。
 *
 * ★ 本文件是自包含的：自己 require 依赖，不向 lib/views.js 要闭包变量。
 *   代价是几行 require，换来的是"改这个文件不用读 views.js"。
 * ============================================================================
 */
const D = require('../../lib/db');
const L = require('../../lib/layout');
const R = require('../../lib/route');
const T = require('../../lib/time');
const { t, htmlLang } = require('../../lib/i18n');
const md = require('../../lib/md');
const { esc } = md;

/**
 * 标签索引 / 分类索引（teadoc 版，照 xuecha.org 老站结构）
 *
 *   <div class="page-head"><h1>标签索引</h1><span class="sub">共 N 个标签 · 按文章数排序</span></div>
 *   <p class="idx-hint">通过标签发现更多内容</p>
 *   <div class="meta-index">
 *     <a class="meta-chip tw5"><span class="mi-name">学茶入门</span><span class="mi-count">15</span></a>
 *   </div>
 *
 * ★ 与 laolv 版的差别不是"美化"，是**信息层级**：
 *   索引页的职责是"让你挑一个进去"，所以每项只是一个入口 + 数量。
 *   laolv 版在分类索引里直接列了每类 10 篇文章 —— 那是分类页的活。
 * ★ 两版各自服务自己的主题，不需要谁向谁妥协。
 */
function metaIndex(ctx) {
  const { lang, type } = ctx;
  const isTag = type === 'tag';
  const rows = isTag ? D.allTags(lang) : D.categories(lang).filter(c => c.cnt > 0);
  const title = t(lang, isTag ? 'nav.tags' : 'nav.category');

  /* 文案全部用既有键（tt.mi_*）：
       h1「标签索引」/「分类索引」
       sub「共 212 个标签 · 按文章数排序」
       hint「通过标签发现更多内容」 */
  const h1 = t(lang, isTag ? 'tt.mi_tag' : 'tt.mi_category');
  const subTxt = String(t(lang, isTag ? 'tt.mi_sub_tag' : 'tt.mi_sub_cat')).replace('%d', String(rows.length));
  const hintTxt = t(lang, isTag ? 'tt.mi_hint_tag' : 'tt.mi_hint_category');

  const head = `<div class="page-head"><h1>${esc(h1)}</h1>`
    + `<span class="sub">${esc(subTxt)}</span></div>`;
  if (!rows.length) return { body: head + L.empty(lang, t(lang, 'list.empty')), title };

  /* 热度档位：按篇数在所有项里的相对位置分成 5 档（老站 tw1~tw5）。
     全部相等时统一给 tw3 —— 否则每一项都最大，档位失去意义。 */
  const counts = rows.map(x => Number(x.cnt) || 0);
  const maxC = Math.max(1, ...counts);
  const minC = Math.min(...counts);
  const tier = (n) => {
    if (maxC === minC) return 3;
    const r = (Number(n) - minC) / (maxC - minC);
    return Math.min(5, Math.max(1, Math.ceil(r * 5) || 1));
  };

  const chips = rows.map(x => {
    const href = R.metaUrl(lang, isTag ? 'tag' : 'category', x.urlSlug);
    return `<a class="meta-chip tw${tier(x.cnt)}" href="${esc(href)}">`
      + `<span class="mi-name">${esc(x.name)}</span>`
      + `<span class="mi-count">${x.cnt}</span></a>`;
  }).join('');

  return {
    body: head
      + `<p class="idx-hint">${esc(hintTxt)}</p>`
      + `<div class="meta-index">${chips}</div>`,
    title,
    sideType: isTag ? 'tag' : 'category',
    canonical: ctx.origin + R.prefix(lang) + '/' + (isTag ? 'tag' : 'category') + '/',
  };
}

/**
 * 列表条目（teadoc 版）：**卡片**
 *
 *   <article class="post-item">
 *     <div class="post-top"><span class="no">01</span><a class="chip">高阶学习</a></div>
 *     <h2><a>标题</a></h2>
 *     <p class="post-excerpt">摘要</p>
 *     <div class="post-meta"><span class="avatar">老</span>…<a class="read-more">阅读 →</a></div>
 *   </article>
 *
 * ★ laolv 版是**平铺**（.post + padding 16px 0 + 下划线），
 *   在只有 10 条的标签页里会把每篇的独立性抹掉。
 *   平铺适合"上百行"的归档月份页；卡片适合列表页。
 * ★ 日期补零（2026年11月05日）：老站是 PHP date('Y年m月d日')。
 */
function fmtDatePad(lang, s) {
  if (!s) return '';
  const p = T.ymd(s);
  if (!p) return T.day(s) || '';
  const [y, m, d] = p;
  if (lang === 'zh' || lang === 'tw') return `${y}年${String(m).padStart(2, '0')}月${String(d).padStart(2, '0')}日`;
  if (lang === 'en') {
    const M = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    return `${M[m - 1]} ${String(d).padStart(2, '0')}, ${y}`;
  }
  return `${T.day(s)}`;
}

function postItem(lang, r, no, cats) {
  const chip = cats && cats.length
    ? cats.map(c => `<a class="chip" href="${esc(R.metaUrl(lang, 'category', c.urlSlug))}">${esc(c.name)}</a>`).join(' ')
    : '';
  const nick = D.optL('blogger.nick', lang) || L.siteName(lang);
  const initial = nick.slice(0, 1).toUpperCase();
  const dateTxt = fmtDatePad(lang, r.published_at);

  return `<article class="post-item">
  <div class="post-top"><span class="no">${String(no).padStart(2, '0')}</span>${chip}</div>
  <h2><a href="${esc(R.postUrl(lang, r.slug))}">${esc(r.title)}</a></h2>
  ${r.excerpt ? `<p class="post-excerpt">${esc(r.excerpt)}</p>` : ''}
  <div class="post-meta">
    <span class="avatar">${esc(initial)}</span>
    <span>${esc(nick)}</span><span class="dot">·</span>
    <span>${esc(dateTxt)}</span>
    <a class="read-more" href="${esc(R.postUrl(lang, r.slug))}">${esc(t(lang, 'ui.read'))}</a>
  </div>
</article>`;
}

/**
 * 归档总览（teadoc 版）：**清单 + 行内分布条**
 *
 *   <h1>文章归档</h1><span class="sub">5 个月 · 27 篇</span>
 *   <div class="arch-single"><ul class="arch-rows">
 *     <li><a class="arch-row"><span class="arch-m">2月</span>
 *       <span class="arch-bar"><i style="width:100%"></i></span>
 *       <span class="arch-n">17</span></a></li>
 *   </ul></div>
 *
 * ★ 设计取舍（都量过）：
 *   · 行高 42（手机 44 = 触摸下限）；条高 7px（6px 在 586 宽上像发丝）
 *   · 条最短 6%：1 篇也要看得见，否则"有 1 篇"与"没有"同形
 *   · 归一化按**单年**取最大值：跨年归一化会把近年全压成 4%
 *   · 组内月份**正序**（1…12），倒序反日历直觉
 *   · 多年才出年份头：单年时"2026年 27篇"与副标题重复
 * ★ 月份/年份名用 Intl：`ui.month_fmt` 在 en/fr/es/ru 里只是 '%s'，
 *   英文页会显示「1 / 2 / 3」看不出是月份。
 */
const _dtfCache = new Map();
function _dtf(lang, kind) {
  const key = lang + '|' + kind;
  if (_dtfCache.has(key)) return _dtfCache.get(key);
  let f = null;
  try {
    f = new Intl.DateTimeFormat(htmlLang(lang), kind === 'month' ? { month: 'short' } : { year: 'numeric' });
  } catch (e) { f = null; }
  _dtfCache.set(key, f);
  return f;
}
function fmtYearLabel(lang, y) {
  const f = _dtf(lang, 'year');
  try { if (f) return f.format(new Date(Number(y), 5, 15)); } catch (e) { /* fallthrough */ }
  return String(y);
}
function fmtMonthLabel(lang, m) {
  const f = _dtf(lang, 'month');
  try { if (f) return f.format(new Date(2026, Number(m) - 1, 15)); } catch (e) { /* fallthrough */ }
  return String(t(lang, 'ui.month_fmt') || '%s月').replace('%s', String(m));
}

function archivesOverview(ctx) {
  const { lang } = ctx;
  const ms = D.archiveMonths();
  const title = t(lang, 'tt.arch');
  if (!ms.length) return { body: L.empty(lang, t(lang, 'list.empty')), title };

  const PU = t(lang, 'ui.posts_unit') || '篇';
  const MT = t(lang, 'ui.months_total') || '个月';

  const byYear = new Map();
  for (const r of ms) {
    if (!byYear.has(r.y)) byYear.set(r.y, []);
    byYear.get(r.y).push(r);
  }
  const totalN = ms.reduce((a, x) => a + Number(x.n || 0), 0);
  const multiYear = byYear.size > 1;

  const rowsOf = (list) => {
    const maxN = Math.max(...list.map(r => Number(r.n) || 0)) || 1;
    const sorted = list.slice().sort((a, b) => a.m - b.m);
    return sorted.map(r => {
      const n = Number(r.n) || 0;
      const pct = Math.max(6, Math.round(n / maxN * 100));
      return `<li><a class="arch-row" href="${esc(R.prefix(lang) + '/archives/' + r.y + '/' + r.m + '/')}">`
        + `<span class="arch-m">${esc(fmtMonthLabel(lang, r.m))}</span>`
        + `<span class="arch-bar" aria-hidden="true"><i style="width:${pct}%"></i></span>`
        + `<span class="arch-n">${n}</span></a></li>`;
    }).join('');
  };

  const groups = [...byYear.entries()].map(([y, list]) => {
    const yearTotal = list.reduce((a, x) => a + Number(x.n || 0), 0);
    const body = `<ul class="arch-rows">${rowsOf(list)}</ul>`;
    if (!multiYear) return `<div class="arch-single">${body}</div>`;
    return `<section class="arch-y">
  <div class="arch-y-head"><span class="arch-y-n">${esc(fmtYearLabel(lang, y))}</span><span class="arch-y-c">${yearTotal} ${esc(PU)}</span></div>
  ${body}
</section>`;
  }).join('');

  return {
    body: `<div class="page-head"><h1>${esc(title)}</h1><span class="sub">${esc(`${ms.length} ${MT} · ${totalN} ${PU}`)}</span></div>`
      + `<div class="arch-wrap">${groups}</div>`,
    title, sideType: 'archives',
    canonical: ctx.origin + R.prefix(lang) + '/archives/',
  };
}

module.exports = { metaIndex, postItem, archivesOverview };

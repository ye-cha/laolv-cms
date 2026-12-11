'use strict';

const D = require('../../lib/db');
const L = require('../../lib/layout');
const R = require('../../lib/route');
const T = require('../../lib/time');
const { t, htmlLang } = require('../../lib/i18n');
const md = require('../../lib/md');
const { esc } = md;


function metaIndex(ctx) {
  const { lang, type } = ctx;
  const isTag = type === 'tag';
  const rows = isTag ? D.allTags(lang) : D.categories(lang).filter(c => c.cnt > 0);
  const title = t(lang, isTag ? 'nav.tags' : 'nav.category');

  
  const h1 = t(lang, isTag ? 'tt.mi_tag' : 'tt.mi_category');
  const subTxt = String(t(lang, isTag ? 'tt.mi_sub_tag' : 'tt.mi_sub_cat')).replace('%d', String(rows.length));
  const hintTxt = t(lang, isTag ? 'tt.mi_hint_tag' : 'tt.mi_hint_category');

  const head = `<div class="page-head"><h1>${esc(h1)}</h1>`
    + `<span class="sub">${esc(subTxt)}</span></div>`;
  if (!rows.length) return { body: head + L.empty(lang, t(lang, 'list.empty')), title };

  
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
  try { if (f) return f.format(new Date(Number(y), 5, 15)); } catch (e) {  }
  return String(y);
}
function fmtMonthLabel(lang, m) {
  const f = _dtf(lang, 'month');
  try { if (f) return f.format(new Date(2026, Number(m) - 1, 15)); } catch (e) {  }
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

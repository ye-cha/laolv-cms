'use strict';
/**
 * 学茶网 teabook 主题的视图层（2026-11-26）
 * ============================================================================
 * 老吕：「主题可以的。1，就是学茶网要保持独立性……」
 *
 * 这个文件与 `lib/views.js` 的关系，和 teadoc 那份完全一样：
 *   · `lib/views.js` 实现的是**基准主题 laolv** 的 DOM
 *   · 本文件覆盖同名的函数 → 两套主题物理隔离
 *   · 改这里不可能影响 laolv.org（它 require 不到这个文件）
 *
 * ★ 本文件是**自包含**的：自己 require 依赖，不向 lib/views.js 要闭包变量。
 * ★ 不复用 lib/views.js 的 helper（postItem / pager 等）——
 *   那些函数吐的是 laolv 的类名，拿过来就等于把 laolv 的 DOM 混进 teabook。
 *   这里自己写，宁可多几十行。
 *
 * 版式口径（详见 docs/频道-学茶网主题v2-茶书.md）：
 *   首页  = 书封 + 三种优势（hero 主角）+ 三台阶 + 全目录
 *   文章  = 三栏文档式，左栏跟随滚动、右栏固定，正文度量不动（15.8/1.98/43 字）
 *   索引  = 一卡一项（名字 + 篇数），不做文章墙
 *   列表  = 一行一篇（序号 + 标题 + 日期）
 */
const D = require('../../lib/db');
const L = require('../../lib/layout');
const R = require('../../lib/route');
const T = require('../../lib/time');
const { t, htmlLang } = require('../../lib/i18n');
const md = require('../../lib/md');
const COMMENTS = require('../../lib/comments');
const IMGDECO = require('../../lib/img-deco');
const { esc } = md;

const P = lang => R.prefix(lang || 'zh');

/* ── 文案键兜底：库里没有就用中文，绝不出现 undefined ── */
function T_(lang, key, fallback) {
  const v = t(lang, key);
  return (v && v !== key) ? v : (fallback || '');
}

/* ── 小工具：数字不再出现 NaN ── */
const N = x => (Number.isFinite(Number(x)) ? Number(x) : 0);

/**
 * 日期的本地化写法
 * ★ 不用 `ui.month_fmt` 拼（en/fr/es/ru 里那串只有 `%s`，会拼出「1/2/3」看不出是月份），
 *   统一走 Intl。formatter 缓存起来，一页 27 条也只建一个。
 */
const _dtf = new Map();
function fmtDate(lang, s) {
  if (!s) return '';
  const d = T.fromSec ? T.fromSec(s) : new Date(Number(s) * 1000);
  const key = htmlLang(lang || 'zh');
  if (!_dtf.has(key)) {
    try {
      _dtf.set(key, new Intl.DateTimeFormat(key, { year: 'numeric', month: 'long', day: 'numeric', timeZone: 'Asia/Shanghai' }));
    } catch (e) { _dtf.set(key, null); }
  }
  const f = _dtf.get(key);
  if (f) { try { return f.format(d); } catch (e) { /* 落到下面 */ } }
  return T.bj ? T.bj(s).slice(0, 10) : '';
}

function fmtMonth(lang, y, m) {
  const key = htmlLang(lang || 'zh');
  try {
    return new Intl.DateTimeFormat(key, { year: 'numeric', month: 'long', timeZone: 'Asia/Shanghai' })
      .format(new Date(Date.UTC(y, m - 1, 1)));
  } catch (e) { return y + '-' + String(m).padStart(2, '0'); }
}

/** 读分钟数（中文按 350 字/分钟，够粗够稳） */
function minutes(text) {
  const n = String(text || '').replace(/\s+/g, '').length;
  return Math.max(1, Math.round(n / 350));
}

/* 分页器：与正文同宽的极简版，只有「上一页 N / 下一页」和页码 */
function pager(lang, base, page, pages) {
  if (!pages || pages <= 1) return '';
  const p = N(page);
  const link = (n, label, cls) =>
    `<a class="bk-pg-i${cls ? ' ' + cls : ''}" href="${esc(base + (n === 1 ? '' : 'page/' + n + '/'))}">${esc(label)}</a>`;
  const items = [];
  if (p > 1) items.push(link(p - 1, '‹ ' + T_(lang, 'ui.prev', '上一页'), 'prev'));
  const from = Math.max(1, p - 2), to = Math.min(pages, p + 2);
  for (let i = from; i <= to; i++) {
    items.push(i === p
      ? `<span class="bk-pg-i on" aria-current="page">${i}</span>`
      : link(i, String(i)));
  }
  if (p < pages) items.push(link(p + 1, T_(lang, 'ui.next', '下一页') + ' ›', 'next'));
  return `<nav class="bk-pg" aria-label="${esc(T_(lang, 'ui.pagination', '分页'))}">${items.join('')}</nav>`;
}

/** 空状态 */
function empty(lang, title) {
  return `<div class="bk-empty"><p>${esc(title || T_(lang, 'list.empty', '这里还没有内容。'))}</p>
  <p><a href="${esc(P(lang) + '/')}">${esc(T_(lang, 'e404.back', '回首页'))}</a></p></div>`;
}

/** 页头小标题区（文档站: h1 + 一句副题 + 篇数） */
function pageHead(title, sub) {
  return `<div class="bk-list-h-wrap"><h1 class="bk-list-h">${esc(title)}</h1>`
    + (sub ? `<p class="bk-list-sub">${esc(sub)}</p>` : '') + '</div>';
}

/* ══════════════════════════════════════════════════════════════════════════
   目录树（首页与文章页左栏共用，同一份 DOM 两个地方用）
   ══════════════════════════════════════════════════════════════════════════ */

/**
 * @param {string} lang
 * @param {object} o
 *   o.limit   每个分类最多取几篇（首页取全部，文章页取全部但可收）
 *   o.curSlug 当前文章 slug，用来标 on
 *   o.curCat  当前文章的主分类 id
 */
function treeHtml(lang, o) {
  const opt = o || {};
  const cats = D.categories(lang).filter(c => N(c.cnt) > 0);
  if (!cats.length) return '';

  return cats.map(c => {
    const rows = D.topByMeta(c.id, lang, opt.limit || 999, { asc: true });
    if (!rows.length) return '';
    const items = rows.map((r, i) => {
      const on = opt.curSlug && String(r.slug) === String(opt.curSlug);
      return `<li><a class="bk-tree-i${on ? ' on' : ''}" href="${esc(R.postUrl(lang, r.slug))}"`
        + `${on ? ' aria-current="page"' : ''}>`
        + `<span class="idx">${String(i + 1).padStart(2, '0')}</span>`
        + `<span class="bk-tree-t">${esc(r.title)}</span></a></li>`;
    }).join('');
    return `<div class="bk-tree-grp">
    <h2 class="bk-tree-h">${esc(D.metaName(c, lang))} <span class="n">${N(c.cnt)} ${esc(T_(lang, 'ui.posts_unit', '篇'))}</span></h2>
    <ul class="bk-tree-list">${items}</ul>
  </div>`;
  }).join('');
}

/* ══════════════════════════════════════════════════════════════════════════
   首页
   ══════════════════════════════════════════════════════════════════════════ */

/**
 * 三种优势
 *
 * 数据三级回退，保证老库不改也能用：
 *   ① `home.cred_N_title/_desc/_url`（新键，可按语言分键 `_en` 等）
 *   ② `xuecha.feature_N_title/_desc`（现有数据，就是这个站现在首页那三条）
 *   ③ 空 —— 三条一条都没有时整块不渲染（不印占位文字）
 *
 * ★ 每条必须带一条**可点证据**：优势不能只是形容词。
 *   没有 url 就不渲染那个链接，但不编造。
 */
function credits(lang) {
  const out = [];
  for (let i = 1; i <= 3; i++) {
    const g = (name) => {
      const v = String(D.optL('home.cred_' + i + '_' + name, lang) || '').trim();
      return v;
    };
    let title = g('title');
    let desc = g('desc');
    const url = g('url');
    if (!title) {
      title = String(D.optL('xuecha.feature_' + i + '_title', lang) || '').trim();
      desc = desc || String(D.optL('xuecha.feature_' + i + '_desc', lang) || '').trim();
    }
    if (!title) continue;
    out.push({ n: String(i).padStart(2, '0'), title, desc, url });
  }
  return out;
}

function home(ctx) {
  const tv = null; // 自身即主题视图，不需要再向下转发
  const { lang } = ctx;
  const p = P(lang);

  const siteTitle = String(D.optL('home.hero_title', lang) || L.siteName(lang) || '').trim();
  const sub = String(D.optL('home.hero_desc', lang) || L.siteSub(lang) || '').trim();
  const lede = String(D.optL('home.hero_lede', lang) || '').trim();
  const badge = String(D.optL('home.hero_badge', lang) || '').trim();

  const b1t = String(D.optL('home.btn1_text', lang) || '').trim();
  const b1u = String(D.opt('home.btn1_url', '') || '').trim();
  const b2t = String(D.optL('home.btn2_text', lang) || '').trim();
  const b2u = String(D.opt('home.btn2_url', '') || '').trim();

  const cats = D.categories(lang).filter(c => N(c.cnt) > 0);
  const totalPosts = cats.reduce((a, c) => a + N(c.cnt), 0);
  const langs = D.languages().length;

  /* ── 书封（左） ── */
  const acts = [
    b1t && b1u ? `<a class="btn btn-primary" href="${esc(b1u)}">${esc(b1t)}</a>` : '',
    b2t && b2u ? `<a class="btn btn-ghost" href="${esc(b2u)}">${esc(b2t)}</a>` : '',
  ].filter(Boolean).join('');

  const tocMini = cats.length
    ? `<ul class="bk-toc-mini">${cats.map(c =>
      `<li><b>${esc(D.metaName(c, lang))}</b><span class="n">${N(c.cnt)} ${esc(T_(lang, 'ui.posts_unit', '篇'))}</span></li>`).join('')}</ul>`
    : '';

  const cover = `<div class="bk-cover">
      ${badge ? `<p class="bk-kicker">${esc(badge)}</p>` : ''}
      <h1 class="bk-title">${esc(siteTitle)}</h1>
      ${sub ? `<p class="bk-sub">${esc(sub)}</p>` : ''}
      ${lede ? `<p class="bk-lede">${esc(lede)}</p>` : ''}
      ${acts ? `<div class="bk-acts">${acts}</div>` : ''}
      ${tocMini}
    </div>`;

  /* ── 三种优势（右，hero 的主角） ── */
  const creds = credits(lang);
  const credHtml = creds.length
    ? `<ol class="bk-cred">${creds.map(c => `<li class="bk-cred-i">
        <span class="bk-cred-n">${c.n}</span>
        <div>
          <h2 class="bk-cred-t">${esc(c.title)}</h2>
          ${c.desc ? `<p class="bk-cred-d">${esc(c.desc)}</p>` : ''}
          ${c.url ? `<a class="bk-cred-a" href="${esc(c.url)}">${esc(c.title)}</a>` : ''}
        </div>
      </li>`).join('')}</ol>`
    : '';

  /* ── 底部事实条：可核对的数字，不做装饰 ── */
  const facts = [];
  if (totalPosts) facts.push(`${totalPosts} ${T_(lang, 'ui.posts_unit', '篇')}`);
  if (langs > 1) facts.push(`${langs} ${T_(lang, 'ui.langs_unit', '种语言')}`);
  facts.push(T_(lang, 'home.all_original', '全部原创，不转载'));
  const factsHtml = facts.length
    ? `<ul class="bk-facts">${facts.map(x => `<li>${esc(x)}</li>`).join('')}</ul>`
    : '';

  const hero = `<section class="bk-hero">
    <div class="bk-hero-in">${cover}${credHtml}</div>
    ${factsHtml}
  </section>`;

  /* ── 怎么读：每章一张台阶卡 ── */
  const steps = cats.map((c, i) => {
    const rows = D.topByMeta(c.id, lang, 3, { asc: true });
    return `<a class="bk-step" href="${esc(R.metaUrl(lang, 'category', D.metaSlug(c, lang)))}">
        <span class="bk-step-n">STEP ${String(i + 1).padStart(2, '0')}</span>
        <span class="bk-step-t">${esc(D.metaName(c, lang))}</span>
        <span class="bk-step-d">${N(c.cnt)} ${esc(T_(lang, 'ui.posts_unit', '篇'))}</span>
        ${rows.length ? `<span class="bk-step-l">${rows.map((r, k) =>
      `<span>${String(k + 1).padStart(2, '0')}</span>${esc(r.title)}`).join('<br>')}</span>` : ''}
        <span class="bk-step-more">${esc(T_(lang, 'home.enter_chapter', '进入这一章'))} →</span>
      </a>`;
  }).join('');

  const stepsSec = steps
    ? `<section class="bk-steps">
    <h2 class="bk-h2">${esc(T_(lang, 'home.how_to_read', '这本书怎么读'))} <small>${esc(T_(lang, 'home.read_in_order', '按顺序读，不用跳'))}</small></h2>
    <div class="bk-step-grid">${steps}</div>
  </section>`
    : '';

  /* ── 全目录 + 关于 ── */
  const tree = treeHtml(lang, { limit: 999 });
  const aboutTxt = String(D.optL('home.about_text', lang) || '').trim();
  const aboutQuote = String(D.optL('home.about_quote', lang) || '').trim();
  const aboutLink = String(D.opt('home.about_url', '') || '').trim();
  const aboutLabel = String(D.optL('home.about_link_text', lang) || '').trim();

  const about = (aboutTxt || aboutQuote)
    ? `<aside class="bk-about">
      <h3>${esc(T_(lang, 'home.about_title', '关于这本书'))}</h3>
      ${aboutQuote ? `<p class="bk-quote">${esc(aboutQuote)}</p>` : ''}
      ${aboutTxt ? `<p>${esc(aboutTxt)}</p>` : ''}
      ${aboutLink && aboutLabel ? `<p><a href="${esc(aboutLink)}">${esc(aboutLabel)}</a></p>` : ''}
    </aside>`
    : '';

  const catalog = tree
    ? `<section class="bk-catalog" id="catalog">
    <div class="bk-tree">${tree}</div>
    ${about}
  </section>`
    : '';

  return {
    body: `<div class="bk-home">
  ${hero}
  ${stepsSec}
  ${catalog}
</div>`,
    title: siteTitle,
    desc: sub,
    noSide: true,
    canonical: ctx.origin + p + '/',
  };
}

/* ══════════════════════════════════════════════════════════════════════════
   文章页
   ══════════════════════════════════════════════════════════════════════════ */

/**
 * 正文处理：给 h2/h3 加锚点 id，并返回目录
 *
 * ★ 必须做，不做的话右栏目录点了不跳（href="#xxx" 找不到目标）。
 * ★ 锚点规则与 lib/views.js 完全一致 —— 两站之间复制文章链接时锚点仍然对得上。
 * ★ 兜底：整篇一个 h2/h3 都没有时，把"整段只有一个 strong 且 ≤40 字"的段落
 *   当小标题（学茶网有 4 篇是这样写的）。判定要严，宽松会把正文里随手加粗的词
 *   变成标题。这条规则 2026-11-27 在 laolv 侧定过，这里照搬。
 */
function decorateBody(html) {
  const heads = [];
  const decorated = IMGDECO.decorate(html);
  const withIds = decorated.replace(/<(h2|h3)([^>]*)>([\s\S]*?)<\/\1>/g, (m0, tag, attrs, inner) => {
    const text = stripTags(inner);
    if (!text) return m0;                       // 空标题不给锚点
    const id = anchorId(text, heads.length);
    heads.push({ id, text, lv: tag === 'h3' ? 3 : 2 });
    const clean = attrs.replace(/\s+id="[^"]*"/g, '');
    return `<${tag}${clean} id="${id}">${inner}</${tag}>`;
  });

  const final = heads.length ? withIds : withIds.replace(/<p>\s*<strong>([^<]{1,40})<\/strong>\s*<\/p>/g, (m0, raw) => {
    const text = stripTags(raw);
    if (!text) return m0;
    const id = anchorId(text, heads.length);
    heads.push({ id, text, lv: 2 });
    return `<p class="bk-h" id="${id}"><strong>${raw}</strong></p>`;
  });

  return { html: final, heads };
}

function stripTags(s) {
  return String(s).replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#0?39;/g, "'").trim();
}

/** 从 markdown 源码抽 h2/h3（仅用于"有没有标题"的兜底判断，不用来出目录） */
function headList(src) {
  const out = [];
  let inFence = false;
  for (const line of String(src || '').split('\n')) {
    if (/^\s*(```|~~~)/.test(line)) { inFence = !inFence; continue; }
    if (inFence) continue;
    const m = /^(#{2,3})\s+(.+?)\s*#*\s*$/.exec(line);
    if (!m) continue;
    const text = m[2].replace(/[*_`~]/g, '').trim();
    if (text) out.push({ level: m[1].length, text });
  }
  return out;
}

function anchorId(text, i) {
  const s = String(text || '').trim().toLowerCase()
    .replace(/[\s\u3000]+/g, '-')
    .replace(/[!-/:-@[-`{-~。，、【】（）《》？！：；""'']/g, '')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');
  return s || 'h2-' + (i + 1);
}

function single(ctx) {
  const { lang, item } = ctx;
  const p = P(lang);
  const metas = (() => { try { return D.metasOf(item.id, lang) || { cats: [], tags: [] }; } catch (e) { return { cats: [], tags: [] }; } })();
  const cats = metas.cats || [];
  const tags = metas.tags || [];

  const raw = String(item.content || '');
  const doc = decorateBody(md.render(raw));
  const html = doc.html;
  const heads = doc.heads;

  const catName = cats.length ? cats[0].name : '';
  const catSlug = cats.length ? cats[0].urlSlug : '';
  const mainCat = cats.length ? cats[0] : null;

  /* 本章里的第几篇（教学顺序，与 adjacentOf 同一口径） */
  let posNo = 0, posTotal = 0;
  if (mainCat) {
    try {
      const rows = D.topByMeta(mainCat.id, lang, 999, { asc: true });
      posTotal = rows.length;
      const i = rows.findIndex(r => String(r.slug) === String(item.slug));
      posNo = i >= 0 ? i + 1 : 0;
    } catch (e) { posNo = 0; posTotal = 0; }
  }

  /* 面包屑：书 › 章 › 篇 */
  const crumb = `<p class="bk-crumb">
      <a href="${esc(p + '/')}">${esc(T_(lang, 'nav.home', '首页'))}</a>
      ${mainCat ? `<span class="sep">›</span><a href="${esc(R.metaUrl(lang, 'category', catSlug))}">${esc(catName)}</a>` : ''}
      <span class="sep">›</span>${esc(item.title)}
    </p>`;

  const metaBits = [];
  if (item.published_at) metaBits.push(`<span>${esc(fmtDate(lang, item.published_at))}</span>`);
  if (mainCat && posNo) {
    metaBits.push(`<span class="chap">${esc(catName)} ${T_(lang, 'post.nth', '第 %s 篇').replace('%s', String(posNo))}</span>`);
  }
  if (item.type !== 'page') metaBits.push(`<span>${esc(T_(lang, 'post.minutes', '约 %s 分钟').replace('%s', String(minutes(md.plain(html)))))}</span>`);
  const langs = (() => { try { return D.translations(item.group_id) || []; } catch (e) { return []; } })();
  if (langs.length > 1) metaBits.push(`<span>${langs.length} ${esc(T_(lang, 'ui.langs_unit', '种语言'))}</span>`);

  const head = `<header class="bk-art-h">
      <h1 class="bk-art-t1">${esc(item.title)}</h1>
      ${metaBits.length ? `<p class="bk-art-meta">${metaBits.join('<span class="dot">·</span>')}</p>` : ''}
    </header>`;

  /* 目录（右栏）：用 decorateBody 返回的 heads，id 与正文对得上 */
  const tocHtml = heads.length
    ? `<div class="bk-panel">
        <h2 class="bk-panel-h">${esc(T_(lang, 'post.toc', '本篇目录'))}</h2>
        <ul class="bk-toc">${heads.map((h, i) =>
      `<li${h.lv === 3 ? ' class="l3"' : ''}><a href="#${esc(h.id)}"${i === 0 ? ' class="on"' : ''}>${esc(h.text)}</a></li>`).join('')}</ul>
      </div>`
    : '';

  /* 读到哪了 */
  const posHtml = (mainCat && posTotal > 1)
    ? `<div class="bk-panel">
        <h2 class="bk-panel-h">${esc(T_(lang, 'post.where', '读到哪了'))}</h2>
        <div class="bk-pos"><b>${String(posNo).padStart(2, '0')}</b><span>/ ${posTotal} ${esc(T_(lang, 'ui.posts_unit', '篇'))} · ${esc(catName)}</span></div>
        <div class="bk-bar"><i style="width:${Math.round(posNo / posTotal * 100)}%"></i></div>
      </div>`
    : '';

  const aboutChapter = (mainCat && posTotal)
    ? `<div class="bk-panel">
        <h2 class="bk-panel-h">${esc(T_(lang, 'post.about_chapter', '关于这一章'))}</h2>
        <p style="margin:0;font-size:13.5px;line-height:1.85;color:var(--tx-2)">
          ${esc(catName)} ${T_(lang, 'post.chapter_n', '共 %s 篇，按顺序读。').replace('%s', String(posTotal))}
        </p>
      </div>`
    : '';

  /* 上/下一篇：按教学顺序 */
  const adj = (() => { try { return D.adjacentOf(item.id, lang); } catch (e) { return { prev: null, next: null }; } })();
  const npHtml = (adj.prev || adj.next)
    ? `<nav class="bk-np" aria-label="${esc(T_(lang, 'post.pn', '上一篇 / 下一篇'))}">
      ${adj.prev ? `<a class="bk-np-i prev" href="${esc(R.postUrl(lang, adj.prev.slug))}">
        <span class="bk-np-k">← ${esc(T_(lang, 'post.prev', '上一篇'))}</span>
        <span class="bk-np-t">${esc(adj.prev.title)}</span></a>` : '<span></span>'}
      ${adj.next ? `<a class="bk-np-i next" href="${esc(R.postUrl(lang, adj.next.slug))}">
        <span class="bk-np-k">${esc(T_(lang, 'post.next', '下一篇'))} →</span>
        <span class="bk-np-t">${esc(adj.next.title)}</span></a>` : '<span></span>'}
    </nav>`
    : '';

  const tagsHtml = tags.length
    ? `<div class="bk-tags">${tags.map(x =>
      `<a class="bk-tag" href="${esc(R.metaUrl(lang, 'tag', x.urlSlug))}">#${esc(x.name)}</a>`).join('')}</div>`
    : '';

  /* 评论：用 lib/comments 的现成实现（结构与样式已调好，2026-12-27 那批 73 条规则）
     ★ 不自己写一遍 —— 评论涉及登录态、投票、分页、防重复提交，重写等于重踩一遍坑。
     外层用 teabook 的容器包住，只换外壳。 */
  const comments = (() => {
    try {
      const paraN = (html.match(/<p[\s>]/g) || []).length;
      const s = COMMENTS.section({
        lang, item, me: ctx.me || null,
        flash: ctx.flash || '', paraN,
        cpage: ctx.cpage || 1,
        ipHash: ctx.ipHash || '',
        back: ctx.back || R.postUrl(lang, item.slug),
      });
      return s ? `<div class="bk-cm">${s}</div>` : '';
    } catch (e) {
      console.error('[teabook] comments', e && e.message);
      return '';        // 评论区出问题不能连累整篇文章
    }
  })();

  /* 收藏栏：登录后可收藏 / 划线笔记 / 段评（老吕要求阅读相关的一律保留） */
  const reader = (() => {
    if (item.type === 'page') return '';
    const back = R.postUrl(lang, item.slug);
    const flash = ctx.favFlash === 'ok' ? `<span class="bk-fav-tip ok">${esc(t(lang, 'uc.fav_added'))}</span>`
      : ctx.favFlash === 'off' ? `<span class="bk-fav-tip">${esc(t(lang, 'uc.fav_remove'))}</span>` : '';
    if (!ctx.me) {
      return `<div class="bk-reader">
        <a class="bk-fav" href="/login?back=${esc(encodeURIComponent(back))}">${esc(t(lang, 'post.login_cta'))}</a>
        <span class="bk-reader-hint">${esc(t(lang, 'uc.guest_tip'))}</span>
      </div>`;
    }
    return `<div class="bk-reader">
      <form method="post" action="${esc(R.prefix(lang))}/user/favorite" style="display:inline">
        <input type="hidden" name="content_id" value="${item.id}">
        <input type="hidden" name="back" value="${esc(back)}">
        <button class="bk-fav${ctx.fav ? ' on' : ''}" type="submit" aria-pressed="${ctx.fav ? 'true' : 'false'}">${esc(ctx.fav ? t(lang, 'post.fav_on') : t(lang, 'post.fav_off'))}</button>
      </form>
      ${flash}
      <a class="bk-reader-link" href="${esc(R.prefix(lang) + '/user/notes')}">${esc(t(lang, 'uc.my_notes'))}</a>
      <a class="bk-reader-link" href="${esc(R.prefix(lang) + '/user/favorites')}">${esc(t(lang, 'uc.my_fav'))}</a>
    </div>`;
  })();

  const tree = treeHtml(lang, { curSlug: item.slug });

  const body = `<div class="bk-art">
    <aside class="bk-art-side">${tree ? `<div class="bk-tree">${tree}</div>` : ''}</aside>
    <div class="bk-body">
      ${crumb}
      ${head}
      <article class="bk-content">${html}</article>
      ${reader}
      ${tagsHtml}
      ${npHtml}
      ${comments}
    </div>
    <aside class="bk-art-toc">${tocHtml}${posHtml}${aboutChapter}</aside>
  </div>`;

  /* ★★ 阅读模式四件套必须保留（老吕 2026-11-26：「阅读模式这些还是要保留」）。
     它由 lib/layout.js 的 readingTools() 统一产出（暗黑 / 字号三档 / 阅读模式 / 换色），
     CSS 在 theme.css 里按 .ux-* 给样式。挂在文章页与独立页上，列表页不挂。 */
  const withTools = body + L.readingTools(lang);

  return {
    body: withTools,
    title: item.title,
    desc: item.excerpt || item.description || md.plain(html).slice(0, 150),
    isPost: item.type !== 'page',
    pageType: item.type === 'page' ? 'page' : 'post',
    noSide: true,
    ogImage: (() => { const m = /!\[[^\]]*\]\(([^)\s]+)/.exec(String(item.content || '')); return m ? m[1] : ''; })(),
    canonical: ctx.origin + R.postUrl(lang, item.slug),
  };
}

/* ══════════════════════════════════════════════════════════════════════════
   索引页（标签 / 分类）：一卡一项
   ══════════════════════════════════════════════════════════════════════════ */

function metaIndex(ctx) {
  const { lang, type } = ctx;
  const isTag = type === 'tag';
  const rows = isTag ? D.allTags(lang) : D.categories(lang).filter(c => N(c.cnt) > 0);
  const title = T_(lang, isTag ? 'tt.mi_tag' : 'tt.mi_category',
    isTag ? '标签索引' : '分类索引');
  const unit = T_(lang, 'ui.posts_unit', '篇');

  const subKey = isTag ? 'tt.mi_sub_tag' : 'tt.mi_sub_cat';
  const sub = String(T_(lang, subKey, '共 %d 个')).replace('%d', String(rows.length));
  const hint = T_(lang, isTag ? 'tt.mi_hint_tag' : 'tt.mi_hint_category', '');

  const head = `<div class="bk-list-h-wrap">
    <h1 class="bk-list-h">${esc(title)}</h1>
    <p class="bk-list-sub">${esc(sub)}</p>
  </div>${hint ? `<p class="bk-idx-hint">${esc(hint)}</p>` : ''}`;

  if (!rows.length) return { body: `<div class="bk-list">${head}${empty(lang, t(lang, 'list.empty'))}</div>`, title };

  /* 热度五档：全部相等时统一给中档（否则每项都最大，档位失去意义） */
  const counts = rows.map(x => N(x.cnt));
  const maxC = Math.max(1, ...counts), minC = Math.min(...counts);
  const tier = (n) => {
    if (maxC === minC) return 3;
    const r = (n - minC) / (maxC - minC);
    return Math.min(5, Math.max(1, Math.ceil(r * 5) || 1));
  };

  const chips = rows.map(x =>
    `<a class="bk-chip tw${tier(N(x.cnt))}" href="${esc(R.metaUrl(lang, isTag ? 'tag' : 'category', x.urlSlug))}">`
    + `<span class="bk-chip-n">${esc(x.name)}</span>`
    + `<span class="bk-chip-c">${N(x.cnt)}</span></a>`).join('');

  return {
    body: `<div class="bk-list">${head}<div class="bk-chips">${chips}</div></div>`,
    title,
    noSide: true,
    canonical: ctx.origin + P(lang) + (isTag ? '/tag/' : '/category/'),
  };
}

/* ══════════════════════════════════════════════════════════════════════════
   单标签 / 单分类 / 归档下的文章列表
   ══════════════════════════════════════════════════════════════════════════ */

function rowsHtml(lang, rows, startNo) {
  return rows.map((r, i) => {
    let cat = '';
    try {
      const m = D.metasOf(r.id, lang);
      cat = (m.cats && m.cats[0]) ? m.cats[0].name : '';
    } catch (e) { cat = ''; }
    return `<a class="bk-row" href="${esc(R.postUrl(lang, r.slug))}">
      <span class="bk-row-n">${String((startNo || 0) + i + 1).padStart(2, '0')}</span>
      <span class="bk-row-main"><span class="bk-row-t">${esc(r.title)}</span>${cat ? `<span class="bk-row-c">${esc(cat)}</span>` : ''}</span>
      <span class="bk-row-d">${esc(fmtDate(lang, r.published_at))}</span>
    </a>`;
  }).join('');
}

function metaList(ctx) {
  const { lang, meta, type, page } = ctx;
  const name = D.metaName(meta, lang);
  const d = D.listByMeta(meta.id, lang, page || 1);
  const title = String(T_(lang, type === 'tag' ? 'tt.tag' : 'tt.category', '%s')).replace('%s', name);
  const base = R.metaUrl(lang, type, D.metaSlug(meta, lang));

  const head = `${pageHead(title, `${d.total || 0} ${T_(lang, 'ui.posts_unit', '篇')}`)}
    <p class="bk-back"><a href="${esc(P(lang) + (type === 'tag' ? '/tag/' : '/category/'))}">← ${esc(type === 'tag' ? T_(lang, 'tt.mi_tag', '标签索引') : T_(lang, 'tt.mi_category', '分类索引'))}</a></p>`;

  if (!d.rows.length) {
    return { body: `<div class="bk-list">${head}${empty(lang, t(lang, 'list.empty'))}</div>`, title, noSide: true };
  }

  return {
    body: `<div class="bk-list">${head}<div class="bk-rows">${rowsHtml(lang, d.rows, (N(page) - 1) * N(d.perPage))}</div>${pager(lang, base, d.page, d.pages)}</div>`,
    title,
    noSide: true,
    canonical: ctx.origin + base,
  };
}

/* ══════════════════════════════════════════════════════════════════════════
   归档总览
   ══════════════════════════════════════════════════════════════════════════ */

function archivesOverview(ctx) {
  const { lang } = ctx;
  const ms = D.archiveMonths();
  const title = T_(lang, 'tt.arch', '文章归档');
  if (!ms.length) return { body: `<div class="bk-list">${pageHead(title)}${empty(lang, t(lang, 'list.empty'))}</div>`, title };

  const byYear = new Map();
  for (const r of ms) {
    if (!byYear.has(r.y)) byYear.set(r.y, []);
    byYear.get(r.y).push(r);
  }
  const totalN = ms.reduce((a, x) => a + N(x.n), 0);

  /* ★ 一句一行，不做月份网格卡：归档页的职责是"跳到某个月"，信息量小，
     用重组件是"大盒子装小内容"（laolv 那边因此被老吕否过一次）。 */
  const groups = [...byYear.entries()].map(([y, list]) => {
    const sorted = list.slice().sort((a, b) => b.m - a.m);
    const yearTotal = sorted.reduce((a, x) => a + N(x.n), 0);
    return `<section class="bk-arc-y">
      <h2 class="bk-arc-yh">${esc(String(y))}<span class="n">${yearTotal} ${esc(T_(lang, 'ui.posts_unit', '篇'))}</span></h2>
      <div class="bk-rows">${sorted.map(r =>
      `<a class="bk-row bk-row-arc" href="${esc(P(lang) + '/archives/' + r.y + '/' + r.m + '/')}">
          <span class="bk-row-n">${String(r.m).padStart(2, '0')}</span>
          <span class="bk-row-main"><span class="bk-row-t">${esc(fmtMonth(lang, r.y, r.m))}</span></span>
          <span class="bk-row-d">${N(r.n)} ${esc(T_(lang, 'ui.posts_unit', '篇'))}</span>
        </a>`).join('')}</div>
    </section>`;
  }).join('');

  return {
    body: `<div class="bk-list">${pageHead(title, `${ms.length} ${T_(lang, 'ui.months_total', '个月')} · ${totalN} ${T_(lang, 'ui.posts_unit', '篇')}`)}${groups}</div>`,
    title, noSide: true,
    canonical: ctx.origin + P(lang) + '/archives/',
  };
}

function archivesList(ctx) {
  const { lang, year, month, page } = ctx;
  const d = D.listByArchive(year, month, lang, page || 1);
  const label = month ? fmtMonth(lang, Number(year), Number(month)) : String(year);
  const title = String(T_(lang, 'tt.arch_of', '%s')).replace('%s', label);
  const base = P(lang) + '/archives/' + year + '/' + (month ? month + '/' : '');

  const head = `${pageHead(title, `${d.total || 0} ${T_(lang, 'ui.posts_unit', '篇')}`)}
    <p class="bk-back"><a href="${esc(P(lang) + '/archives/')}">← ${esc(T_(lang, 'tt.arch', '文章归档'))}</a></p>`;

  if (!d.rows.length) {
    return { body: `<div class="bk-list">${head}${empty(lang, t(lang, 'list.empty'))}</div>`, title, noSide: true };
  }
  return {
    body: `<div class="bk-list">${head}<div class="bk-rows">${rowsHtml(lang, d.rows, (N(page) - 1) * N(d.perPage))}</div>${pager(lang, base, d.page, d.pages)}</div>`,
    title, noSide: true,
  };
}

/* ══════════════════════════════════════════════════════════════════════════
   搜索
   ══════════════════════════════════════════════════════════════════════════ */

function search(ctx) {
  const { lang, q, page } = ctx;
  const title = T_(lang, 'sr.title', '搜索');
  const d = q ? D.search(q, lang, page || 1) : { rows: [], total: 0, pages: 0, page: 1, terms: { phrases: [], grams: [] } };

  const form = `<form class="bk-search" action="${esc(P(lang) + '/search')}" method="get" role="search">
      <button type="submit" class="bk-search-ic" aria-label="${esc(title)}"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7"></circle><path d="M21 21l-4.3-4.3"></path></svg></button>
      <input type="search" name="q" value="${esc(q || '')}" placeholder="${esc(T_(lang, 'sr.ph', '搜索文章'))}" autocomplete="off" aria-label="${esc(title)}">
    </form>`;

  const head = `<div class="bk-list-h-wrap">
    <h1 class="bk-list-h">${esc(title)}</h1>
    ${q ? `<p class="bk-list-sub">${esc(String(T_(lang, 'sr.found', '找到 %d 条')).replace('%d', String(d.total || 0)))}</p>` : ''}
  </div>${form}`;

  if (!q) return { body: `<div class="bk-list">${head}</div>`, title, noindex: true, noSide: true };
  if (!d.rows.length) {
    return { body: `<div class="bk-list">${head}${empty(lang, T_(lang, 'sr.none', '没有找到相关内容。'))}</div>`, title, noindex: true, noSide: true };
  }

  return {
    body: `<div class="bk-list">${head}<div class="bk-rows">${rowsHtml(lang, d.rows, (N(page) - 1) * N(d.perPage))}</div>${pager(lang, P(lang) + '/search?q=' + encodeURIComponent(q) + '&', d.page, d.pages)}</div>`,
    title, noindex: true, noSide: true,
  };
}

/* ══════════════════════════════════════════════════════════════════════════
   独立页列表 / 链接页 / 404
   ══════════════════════════════════════════════════════════════════════════ */

function pagesList(ctx) {
  const { lang } = ctx;
  const rows = (() => {
    try {
      return D.open().prepare(`SELECT title, slug, published_at FROM contents
        WHERE status='publish' AND deleted_at IS NULL AND lang=? AND type='page'
        ORDER BY published_at ASC`).all(D.DEFAULT_LANG === lang ? lang : lang);
    } catch (e) { return []; }
  })();
  const title = T_(lang, 'nav.pages', '独立页面');
  const body = rows.length
    ? `<div class="bk-rows">${rows.map((r, i) =>
      `<a class="bk-row" href="${esc(R.pagePath(lang, r.slug))}">
        <span class="bk-row-n">${String(i + 1).padStart(2, '0')}</span>
        <span class="bk-row-main"><span class="bk-row-t">${esc(r.title)}</span></span>
        <span class="bk-row-d">${esc(fmtDate(lang, r.published_at))}</span>
      </a>`).join('')}</div>`
    : empty(lang, t(lang, 'list.empty'));
  return { body: `<div class="bk-list">${pageHead(title)}${body}</div>`, title, noSide: true };
}

function linksPage(ctx) {
  const { lang } = ctx;
  const title = T_(lang, 'nav.links', '友情链接');
  /* 链接数据：site.links = JSON [{name,url,desc}]，不配就是空页 */
  let items = [];
  try {
    const raw = String(D.opt('site.links', '') || '').trim();
    const arr = raw ? JSON.parse(raw) : [];
    if (Array.isArray(arr)) items = arr.filter(x => x && x.url && x.name);
  } catch (e) { items = []; }

  const body = items.length
    ? `<div class="bk-links">${items.map(x =>
      `<a class="bk-link" href="${esc(x.url)}" target="_blank" rel="noopener">`
      + `<span class="bk-link-n">${esc(x.name)}</span>`
      + (x.desc ? `<span class="bk-link-d">${esc(x.desc)}</span>` : '')
      + '</a>').join('')}</div>`
    : empty(lang, T_(lang, 'links.empty', '还没有添加友情链接。'));
  return { body: `<div class="bk-list">${pageHead(title)}${body}</div>`, title, noSide: true };
}

function notFound(ctx) {
  const { lang } = ctx;
  return {
    body: `<div class="bk-list"><div class="bk-404">
      <p class="bk-404-n">404</p>
      <p class="bk-404-t">${esc(T_(lang, 'e404.msg', '这一页不在书里。'))}</p>
      <p><a class="bk-row-t" href="${esc(P(lang) + '/')}">${esc(T_(lang, 'e404.back', '回首页'))}</a></p>
    </div></div>`,
    title: '404', noindex: true, noSide: true,
  };
}

/* ══════════════════════════════════════════════════════════════════════════
   sitemap 的 HTML 版（给读者看的目录页）
   ══════════════════════════════════════════════════════════════════════════ */

function sitemapPage(ctx) {
  const { lang } = ctx;
  const title = T_(lang, 'sm.title', '全站目录');
  const cats = D.categories(lang).filter(c => N(c.cnt) > 0);

  const secs = cats.map(c => {
    const rows = D.topByMeta(c.id, lang, 999, { asc: true });
    return `<section class="bk-arc-y">
      <h2 class="bk-arc-yh">${esc(D.metaName(c, lang))}<span class="n">${N(c.cnt)} ${esc(T_(lang, 'ui.posts_unit', '篇'))}</span></h2>
      <div class="bk-rows">${rows.map((r, i) =>
      `<a class="bk-row" href="${esc(R.postUrl(lang, r.slug))}">
          <span class="bk-row-n">${String(i + 1).padStart(2, '0')}</span>
          <span class="bk-row-main"><span class="bk-row-t">${esc(r.title)}</span></span>
        </a>`).join('')}</div>
    </section>`;
  }).join('');

  const langs = D.languages();
  const langSec = langs.length > 1
    ? `<section class="bk-arc-y"><h2 class="bk-arc-yh">${esc(T_(lang, 'sm.langs', '其他语言'))}</h2>
      <p class="bk-langlist">${langs.map(c =>
      `<a href="${esc(R.prefix(c) + '/sitemap')}">${esc(htmlLang(c))}</a>`).join('')}</p></section>`
    : '';

  return {
    body: `<div class="bk-list">${pageHead(title, `${cats.reduce((a, c) => a + N(c.cnt), 0)} ${T_(lang, 'ui.posts_unit', '篇')}`)}${secs}${langSec}</div>`,
    title,
    noSide: true,
  };
}

module.exports = {
  home, single, metaIndex, metaList,
  archivesOverview, archivesList, search,
  pagesList, linksPage, notFound, sitemapPage,
};

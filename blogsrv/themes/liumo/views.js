'use strict';
/**
 * 学茶网「留墨」主题的视图层（2026-11-27）
 * ============================================================================
 * 老吕：「https://blog.skk.moe/，100%复制此主题，命名：留墨。要求一一对齐，包括样式菜单等。」
 *
 * 与 `lib/views.js` 的关系（与 teabook / teadoc 完全一样）：
 *   · `lib/views.js` 实现的是**基准主题 laolv** 的 DOM
 *   · 本文件覆盖同名函数 → 物理隔离，改这里不可能影响 laolv.org
 *   · 本文件**自包含**：自己 require，不复用 lib/views.js 的 helper
 *     （那些吐的是 laolv 的类名，拿过来等于把 laolv 的 DOM 混进留墨）
 *
 * 版式口径（唯一真源：docs/主题-留墨-设计规格.md）
 *   骨架  1120 容器 · 主列 752 · 间距 56 · 侧栏 264 · padding 32 24
 *   首页  纯列表（无 hero、无大标题）· 条目 = 元信息 + 标题 + 摘要 + 封面 300×169
 *   文章  同上骨架 · 正文 16/24（全站唯一放大）· 右侧栏常驻
 *   索引  紧凑行（日期 + 标题 + 小缩略图）
 *
 * ★ 关于 `noSide`：layout.js 的 `page()` 结构是 `<div class="wrap"><main class="main">body</main></div>`
 *   写死在共用文件里。所以这里让 `noSide: true`（不挂通用侧栏），
 *   然后**在 body 里自己输出** `.lm-wrap > .lm-main + .lm-aside`，
 *   并由 theme.css 把外层 `.wrap` / `.main` 中和成纯包裹。
 *   通用侧栏（`.side-sec` 那一套）是**别人的 DOM**，绝不能混进来。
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

/* ── 文案兜底：库里没有就用中文，绝不出现 undefined ── */
function T_(lang, key, fallback) {
  const v = t(lang, key);
  return (v && v !== key) ? v : (fallback || '');
}

const N = x => (Number.isFinite(Number(x)) ? Number(x) : 0);

/**
 * 全站正文字数（字符数）—— 侧栏统计第 4 格用。
 *
 * ★ `D.siteCounts()` 只返回 posts / pages / views，**没有 words**。
 *   我上一版写 `N(c.words || 0)` → 永远是 0 → 第 4 格被 `filter(n>0)` 过滤掉，
 *   所以侧栏只有 3 格（老吕说"博主信息卡不对"的一部分就是这个）。
 * ★ 不改 `lib/db.js`：那是七站共用的文件，为一个主题加字段会影响别人。
 *   主题自己查自己缓存，边界清楚。
 * ★ 必须缓存：`asideHtml()` 每页要跑两次（桌面 + 移动抽屉），
 *   每次都 `SUM(LENGTH(content))` 在全表上扫一遍 = 白白多一次全表扫描。
 *   `node:sqlite` 是**同步**的，慢查询会停住整个进程。
 */
let _wordCache = null;
function totalWords() {
  if (_wordCache !== null) return _wordCache;
  try {
    const r = D.open().prepare(`SELECT COALESCE(SUM(LENGTH(content)),0) w FROM contents
      WHERE status='publish' AND deleted_at IS NULL AND type='post'`).get();
    _wordCache = N(r && r.w);
  } catch (e) { _wordCache = 0; }
  return _wordCache;
}

/** 后台改了内容要清缓存（与 themeView 的缓存同一个时机不够 —— 这里保守地在进程内缓存） */
function resetWordCache() { _wordCache = null; }

/* ── 日期 ───────────────────────────────────────────────────────────────
 * ★ 用 Intl 而不是拼 ui.json 的格式串（`month_fmt='%s'` 会拼出「1/2/3」）。
 * ★ 时区固定 Asia/Shanghai：库里 published_at 是 UTC 字符串，直接 slice(0,10)
 *   会在 UTC 16:00–23:59 显示成"次日的前一天"。这是本站事故过两次的坑。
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

/** 短日期：列表用（11-16） */
function shortDate(s) {
  if (!s) return '';
  const bj = T.bj ? T.bj(s) : '';
  return bj ? bj.slice(5, 10) : '';
}

/** 千字：skk 的写法「约 5.6 千字」 */
function kwords(text) {
  const s = String(text || '').replace(/```[\s\S]*?```/g, ' ').replace(/<[^>]+>/g, ' ')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ').replace(/\[([^\]]*)\]\([^)]*\)/g, '$1');
  const cn = (s.match(/[\u4e00-\u9fa5]/g) || []).length;
  const en = (s.match(/[a-zA-Z]+/g) || []).length;
  const n = cn + en;
  if (!n) return '';
  const k = n / 1000;
  return k < 1 ? Math.round(n) + ' 字' : (k.toFixed(1).replace(/\.0$/, '') + ' 千字');
}

/**
 * 从正文里抽一段介绍文字（2026-11-27）
 *
 * 老吕：「对比目标站，首页每篇博文的介绍文字应该更多一些。」
 *
 * skk 的列表每条有整整 5 行摘要（110px）。学茶网的情况是：
 *   · 3 篇完全没摘要（`excerpt` 空、`description` 也空）
 *   · 有摘要的 121 字左右，13px 下排 4 行 —— 比 skk 少一行
 *   · 剩下全靠正文，而正文里塞满了 Markdown 标记、图片语法、链接
 *
 * 所以这里做三件事：
 *   ① `excerpt` → `description` → **从正文抽**（三级兜底，绝不留空）
 *   ② 抽的时候把 Markdown 语法清干净：图片、链接地址、行内代码、标题井号、
 *      引用符、列表符、加粗星号、HTML 注释。**不清干净会看到 `![](/uploads/…)`**
 *   ③ 截到 **190 字**再交给 CSS 截断 —— 留一点余量，让 6 行填满
 *
 * ★ 为什么不在数据库里生成 excerpt：那是**内容侧**的决定，
 *   而"列表要显示多长"是**主题侧**的决定。混在一起，
 *   以后换主题就得回头改 27 条数据。
 */
function summaryOf(r, max) {
  const n = max || 190;
  const raw = String((r && (r.excerpt || r.description)) || '').trim();
  /* ★ 不能"够 40 字就直接返回"：学茶网的摘要普遍 121 字，
     在 424px 宽里只排 4 行（skk 是整 5 行）—— 老吕说的"介绍文字太少"就是这个。
     所以：够长就截，不够长就**从正文续写**到 n 字。 */
  /* 兜底：从正文抽。先清 Markdown。 */
  let t = String((r && r.content) || '');
  t = t
    .replace(/<!--[\s\S]*?-->/g, ' ')                 // HTML 注释（演示标注就是注释，别显示出来）
    .replace(/```[\s\S]*?```/g, ' ')                  // 代码块
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')          // 图片
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')         // 链接 → 只留文字
    .replace(/^\s{0,3}#{1,6}\s+/gm, '')               // 标题井号
    .replace(/^\s{0,3}>\s?/gm, '')                    // 引用符
    .replace(/^\s{0,3}[-*+]\s+/gm, '')                 // 列表符
    .replace(/^\s{0,3}\d+\.\s+/gm, '')
    .replace(/[*_~]{1,3}/g, '')                        // 加粗/斜体
    .replace(/\|/g, ' ')                               // 表格竖线
    .replace(/\s+/g, ' ')
    .trim();
  /* 去重：正文开头常常就是摘要那句，直接拼会重复一遍。
     raw 前 12 字若出现在正文开头，就把正文那段切掉。 */
  if (raw && t.startsWith(raw.slice(0, Math.min(12, raw.length)))) {
    t = t.slice(Math.min(raw.length, t.length)).trim();
  }
  const merged = (raw && t) ? (raw + ' ' + t) : (raw || t);
  return merged.slice(0, n);
}

/** 正文首图 */
function firstImage(src) {
  const m = /!\[[^\]]*\]\(([^)\s]+)/.exec(String(src || ''));
  return m ? m[1] : '';
}

/* ── 封面图（2026-11-27）────────────────────────────────────────────────
 * 老吕：「每个文章自动配齐演示图片，手绘就行。」
 *
 * 规则：**正文首图优先，没有就用自动生成的手绘封面**
 *       `/uploads/covers/<slug>.svg`
 *
 * ★★★ 为什么这么定：
 *   ① 不改正文、不改数据库 —— 老吕哪天自己在文章里插了图，**自动就覆盖**，代码不用动
 *   ② 白名单来自 `_index.json`（生成器写的）：只在清单里的 slug 才显示封面，
 *      新文章还没生成封面时**不出现破图**（而不是 404 一个空框）
 *   ③ 图片是 SVG 矢量、平均 9KB，比一张 webp 还小，且任意分辨率都清晰
 *
 * ★ 清单**只读一次**并缓存：这是每页都要用的东西，不能每次都读磁盘。
 *   新增文章后要重跑 `node tools/gen-covers.js`（或重启服务清缓存）。
 */
let _coverIdx = null;
function coverIndex() {
  if (_coverIdx) return _coverIdx;
  _coverIdx = {};
  try {
    const fs = require('fs');
    const path = require('path');
    const dir = process.env.UPLOAD_DIR || path.join(__dirname, '..', '..', 'data', 'uploads');
    _coverIdx = JSON.parse(fs.readFileSync(path.join(dir, 'covers', '_index.json'), 'utf8')) || {};
  } catch (e) {
    /* 没有清单 = 没有封面，页面照常（绝不因为封面把页面弄坏） */
    _coverIdx = {};
  }
  return _coverIdx;
}

/**
 * 条目封面。判断顺序**必须按清单来**，不能自己猜：
 *   ① 清单里 `inline` 有值 → 用正文原图（生成时已确认文件存在）
 *   ② 否则 → 用自动手绘封面 `/uploads/covers/<slug>.svg`
 *   ③ 都不在清单（新文章还没生成）→ 空，不画封面（不破图）
 *
 * ★★ 为什么不能直接"有 ![](..) 就用它"：27 篇里有 1 篇的首图**文件已经不存在**，
 *   那样会渲染出一个破图（页面上一个空白框）。文件在不在只有服务器知道，
 *   所以这个判断放在生成器里做，结果写进清单。
 * ★ 老吕以后自己给文章插图 → 重跑一次生成器（命令见规格书 §16）就会用他的图。
 */
function coverOf(r) {
  const slug = r && r.slug;
  if (!slug) return '';
  const e = coverIndex()[slug];
  if (!e) return '';
  if (e.inline) return e.inline;
  return '/uploads/covers/' + slug + '.svg';
}

/* ── 分页 ───────────────────────────────────────────────────────────── */
function pager(lang, base, page, pages) {
  const p = N(page) || 1, n = N(pages) || 1;
  if (n <= 1) return '';
  const u = k => base + (k === 1 ? '' : 'page/' + k);
  const cur = t(lang, 'pg.current');
  const curLabel = (cur && cur !== 'pg.current') ? cur.replace('%d', p) : '第 ' + p + ' 页';
  const out = [];
  if (p > 1) out.push(`<a href="${esc(u(p - 1))}" rel="prev">←</a>`);
  const win = [];
  for (let k = 1; k <= n; k++) {
    if (k === 1 || k === n || Math.abs(k - p) <= 2) win.push(k);
  }
  let last = 0;
  for (const k of win) {
    if (last && k - last > 1) out.push('<span class="lm-pg-gap">…</span>');
    out.push(k === p
      ? `<span aria-current="page">${k}</span>`
      : `<a href="${esc(u(k))}">${k}</a>`);
    last = k;
  }
  if (p < n) out.push(`<a href="${esc(u(p + 1))}" rel="next">→</a>`);
  return `<nav class="lm-pager" aria-label="${esc(curLabel)}">${out.join('')}</nav>`;
}

function empty(lang, title) {
  return `<div class="lm-empty">${esc(title || T_(lang, 'list.empty', '还没有内容'))}</div>`;
}

/** 页头（归档/标签/搜索用；首页与文章页不用） */
function pageHead(title, sub) {
  return `<div class="lm-ph"><h1>${esc(title)}</h1>${sub ? `<p>${esc(sub)}</p>` : ''}</div>`;
}

/* ══════════════════════════════════════════════════════════════════════
   侧栏（规格 §6.2）
   ---------------------------------------------------------------------
   skk 的侧栏 = 作者块 + 统计 + 订阅 + 站点 + 最近文章 + 分类。
   我这里去掉"站点"那行（本站不需要在自己站上放站名），其余保留。

   ★ 生成一次、用两次：桌面 `.lm-aside` + 移动抽屉 `.lm-drawer`。
     两份 DOM 都在 HTML 里（SEO 与 Ctrl+F 都能找到），CSS 决定显示哪个。
   ══════════════════════════════════════════════════════════════════════ */
function asideHtml(lang) {
  const nick = String(D.optL('blogger.nick', lang) || L.siteName(lang) || '').trim();
  const bio = String(D.optL('blogger.bio', lang) || L.siteSub(lang) || '').trim();
  const initial = nick.slice(0, 1).toUpperCase();

  /* 统计：文章 / 分类 / 标签 / 总字数 —— 全部来自库，不写死 */
  const c = (() => { try { return D.siteCounts(lang) || {}; } catch (e) { return {}; } })();
  const nPosts = N(c.posts || c.post || 0);
  const cats = (() => { try { return D.categories(lang).filter(x => N(x.cnt) > 0); } catch (e) { return []; } })();
  const nCats = cats.length;
  const nTags = (() => { try { return D.allTags(lang).length; } catch (e) { return 0; } })();
  const nWords = totalWords();

  /* ── 博主卡（2026-11-28 按 skk 逐层重做）──────────────────────────
   * 结构：头像 44 + (名字 16/600 + 签名 12.5 muted) → 4 列统计 → RSS 按钮
   * ★ 统计是**4 个数字格子**（文章/分类/标签/万字），不是一行文字。
   *   数字 16/600 在上、单位 12 muted 在下 —— 这是 skk 侧栏的识别特征。
   * ★ RSS 链接必须 `/feed`（本站路由），**不是 `/feed.xml`** ——
   *   上一版写成 /feed.xml，点了 404（老吕实测报的）。
   */
  const stats = [
    { n: nPosts, label: T_(lang, 'ui.posts_unit', '篇'), href: P(lang) + '/archives' },
    { n: nCats, label: T_(lang, 'ui.cats_unit', '分类'), href: nCats > 1 ? P(lang) + '/category' : '' },
    { n: nTags, label: T_(lang, 'ui.tags_unit', '标签'), href: nTags > 1 ? P(lang) + '/tag' : '' },
    { n: nWords ? (nWords / 10000).toFixed(1).replace(/\.0$/, '') : 0, label: T_(lang, 'ui.wan_unit', '万字'), href: '' },
  ].filter(x => Number(x.n) > 0);

  const statHtml = stats.length
    ? `<div class="lm-sb-stats">${stats.map(x => {
      const cell = `<b>${esc(String(x.n))}</b><i>${esc(x.label)}</i>`;
      return x.href
        ? `<a class="lm-sb-stat" href="${esc(x.href)}">${cell}</a>`
        : `<div class="lm-sb-stat">${cell}</div>`;
    }).join('')}</div>`
    : '';

  /* RSS 图标：用 Lucide 的 rss（两个弧 + 一个点），14×14 */
  const rssIcon = '<svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 11a9 9 0 0 1 9 9"/><path d="M4 4a16 16 0 0 1 16 16"/><circle cx="5" cy="19" r="1"/></svg>';

  /* ── 站点地址行（2026-11-28 第三轮补）────────────────────────────────
   * ★ 这是卡片高度的最后一块拼图：skk 卡片 244 高 = 头像 44 + 14 + 统计 58
   *   + 14 + RSS 34 + **8 + 站点链接 34**。我漏了这一行，卡片只有 219。
   * ★ 形态：满宽 34 高、1px 上边框、margin-top 8、左文字右箭头（space-between）。
   *   箭头用 ↗（外链语义），这里指向本站首页，所以用 → 更准。
   */
  /* 域名三级取值：配置 site.host → 环境变量 PUBLIC_ORIGIN → 兜底。
     ★ 不用 `ctx.host`（asideHtml 只收到 lang，没有 ctx）—— 写一个不存在的变量
       会直接 ReferenceError 把整页打挂。 */
  const host = (() => {
    const cfg = String(D.opt('site.host', '') || '').trim();
    if (cfg) return cfg;
    const env = String(process.env.PUBLIC_ORIGIN || '').replace(/^https?:\/\//, '').replace(/\/.*$/, '').trim();
    return env || 'xuecha.org';
  })();
  const siteLine = `<a class="lm-sb-site" href="${esc(P(lang))}/">
    <span>${esc(host)}</span>
    <span class="lm-sb-site-i" aria-hidden="true"><svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12h14"/><path d="m12 5 7 7-7 7"/></svg></span>
  </a>`;

  /* ★ 2026-11-28：整块必须包在 `.lm-sb-card` 里 —— 它是**白底卡片**，
     全站唯一一张卡片，所以它是侧栏的主角（老吕：「整个博客系统最出彩的地方」）。 */
  const who = `<div class="lm-sb-box lm-sb-card">
    <div class="lm-sb-who">
      <span class="lm-sb-av" aria-hidden="true">${esc(initial)}</span>
      <div>
        <span class="lm-sb-nm">${esc(nick)}</span>
        ${bio ? `<p class="lm-sb-bio" title="${esc(bio)}">${esc(bio)}</p>` : ''}
      </div>
    </div>
    ${statHtml}
    <a class="lm-sb-btn" href="${esc(P(lang))}/feed">${rssIcon}<span>${esc(T_(lang, 'ui.subscribe_rss', '订阅 RSS'))}</span></a>
    ${siteLine}
  </div>`;

  /* 最近文章：取 4 条（skk 是 4 条） */
  const recent = (() => { try { return D.latest(lang, 4) || []; } catch (e) { return []; } })();
  const recentHtml = recent.length ? `<div class="lm-sb-box">
    <h2 class="lm-sb-t">${esc(T_(lang, 'ui.recent', '最近文章'))}</h2>
    <div class="lm-sb-list">${recent.map(r => `<a class="lm-sb-i" href="${esc(R.postUrl(lang, r.slug))}">
      <span class="lm-sb-i-t">${esc(r.title)}</span>
      <span class="lm-sb-i-d">${esc(T.bj ? T.bj(r.published_at).slice(0, 10) : '')}</span>
    </a>`).join('')}</div>
  </div>` : '';

  /* 分类：名称 + 计数 */
  const catHtml = cats.length ? `<div class="lm-sb-box">
    <h2 class="lm-sb-t">${esc(T_(lang, 'ui.categories', '分类'))}</h2>
    ${cats.slice(0, 8).map(x => `<a class="lm-sb-cat" href="${esc(R.metaUrl(lang, 'category', D.metaSlug(x, lang)))}">
      <span>${esc(D.metaName(x, lang))}</span><b>${N(x.cnt)}</b>
    </a>`).join('')}
  </div>` : '';

  /* ★ 2026-11-28：最近文章 + 分类合成**第二块**，`position: sticky; top: 72px`。
     实测 skk 的 aside 是 grid（rows: 卡片 244 / 这个块 570），第二块跟着滚动停住。
     为什么 stop 在 72：页头 57 + 15 ≈ 72，正好在页头下沿留一点缝。
     ★ 包成一层是为了给 sticky 一个定位上下文 —— 直接给两个独立块加 sticky 会互相打架。 */
  const follow = (recentHtml || catHtml)
    ? `<div class="lm-sb-follow">${recentHtml}${catHtml}</div>`
    : '';

  return who + follow;
}

/* ══════════════════════════════════════════════════════════════════════
   首页条目（规格 §5）
   ---------------------------------------------------------------------
   `postItem(lang, r, no, cats)` 是 `lib/views.js` 也会调的公开签名，
   保持参数不动（no 是序号，这里不用 —— skk 的列表不显示序号）。
   ══════════════════════════════════════════════════════════════════════ */
function postItem(lang, r, no, cats) {
  const href = R.postUrl(lang, r.slug);
  const img = coverOf(r);
  const sum = summaryOf(r, 190);
  const kw = kwords(r.content);

  /* 元信息：分类 · 日期 · 约 N 千字（skk 的三段式） */
  const bits = [];
  if (cats && cats.length) {
    bits.push(`<a href="${esc(R.metaUrl(lang, 'category', cats[0].urlSlug))}">${esc(cats[0].name)}</a>`);
  }
  if (r.published_at) bits.push(`<time datetime="${esc(String(r.published_at).replace(' ', 'T') + 'Z')}">${esc(shortDate(r.published_at))}</time>`);
  if (kw) bits.push(`<span>${esc(kw)}</span>`);
  const meta = bits.length ? `<div class="lm-meta">${bits.join('<span class="lm-dot">·</span>')}</div>` : '';

  return `<article class="lm-item${img ? '' : ' no-thumb'}">
  <div class="lm-item-txt">
    ${meta}
    <h2 class="lm-item-h"><a class="lm-item-t" href="${esc(href)}">${esc(r.title)}</a></h2>
    ${sum ? `<p class="lm-item-p">${esc(sum)}</p>` : ''}
  </div>
  ${img ? `<a class="lm-thumb" href="${esc(href)}" tabindex="-1" aria-hidden="true"><img src="${esc(img)}" alt="" loading="lazy" decoding="async"></a>` : ''}
</article>`;
}

/* ══════════════════════════════════════════════════════════════════════
   首页（规格 §5：纯列表，无 hero，h1 视觉隐藏）
   ══════════════════════════════════════════════════════════════════════ */
function home(ctx) {
  const { lang, page } = ctx;
  const d = D.listPosts(lang, page);
  const isFirst = page === 1;
  const base = P(lang) + '/';

  const items = d.rows.map((r, i) => {
    let m = { cats: [], tags: [] };
    try { m = D.metasOf(r.id, lang); } catch (e) { /* 没有分类也要能出条目 */ }
    return postItem(lang, r, (page - 1) * d.perPage + i + 1, m.cats);
  }).join('\n');

  /* h1 视觉隐藏：skk 首页实测 1×1px。SEO 与读屏需要，视觉不需要。 */
  const srH1 = `<h1 class="lm-sr">${esc(isFirst ? L.siteName(lang) : t(lang, 'ui.articles') + ' · ' + page)}</h1>`;

  const body = `<div class="lm-wrap">
  <main class="lm-main">
    ${srH1}
    ${d.rows.length
      ? `<div class="lm-list">${items}</div>` + pager(lang, base, d.page, d.pages)
      : empty(lang, t(lang, 'list.empty'))}
    <div class="lm-drawer">${asideHtml(lang)}</div>
  </main>
  <aside class="lm-aside">${asideHtml(lang)}</aside>
</div>`;

  return {
    body,
    title: isFirst ? '' : t(lang, 'ui.articles') + ' · ' + page,
    noSide: true,
    canonical: ctx.origin + (isFirst ? base : base + 'page/' + page),
  };
}

/* ══════════════════════════════════════════════════════════════════════
   文章页（规格 §6：正文 16px 是全站唯一放大）
   ══════════════════════════════════════════════════════════════════════ */
function single(ctx) {
  const { lang, item } = ctx;
  const raw = md.render(item.content || '');
  /* 图片装饰（srcset/lazy/尺寸）走本站既有实现，不自己造 */
  const bodyHtml = (() => { try { return IMGDECO.decorate(raw); } catch (e) { return raw; } })();

  let metas = { cats: [], tags: [] };
  try { metas = D.metasOf(item.id, lang); } catch (e) { /* 无分类 */ }

  const nick = String(D.optL('blogger.nick', lang) || L.siteName(lang) || '').trim();

  const metaBits = [];
  if (nick) metaBits.push(`<span>${esc(nick)}</span>`);
  if (item.published_at) metaBits.push(`<time datetime="${esc(String(item.published_at).replace(' ', 'T') + 'Z')}">${esc(fmtDate(lang, item.published_at))}</time>`);
  const kw = kwords(item.content);
  if (kw) metaBits.push(`<span>${esc(kw)}</span>`);
  if (N(item.views)) metaBits.push(`<span>${N(item.views)} ${esc(T_(lang, 'ui.views_unit', '次阅读'))}</span>`);
  const meta = metaBits.length ? `<div class="lm-post-meta">${metaBits.join('<span class="lm-dot">·</span>')}</div>` : '';

  const tags = metas.tags && metas.tags.length
    ? `<div class="lm-tags">${metas.tags.map(x => `<a class="lm-tag" href="${esc(R.metaUrl(lang, 'tag', x.urlSlug))}">#${esc(x.name)}</a>`).join('')}</div>`
    : '';

  /* ── 作者卡（2026-11-28）──────────────────────────────────────────────
   * ★ 这一段是**结构对比**找出来的缺失：skk 文章页尾部有
   *   「本文作者 Sukka · 发布于 2026-11-16 · 更新于 2026-11-20」，
   *   我这里只有标题下的一行元信息，正文结束后直接进评论。
   *   （老吕发了一张截图说"这个没做"，当前模型收不到图，
   *     所以我用 DOM 差集定位 —— 这是它列出的两个缺口之一。）
   *
   * ★ 与标题下那行元信息的区别：标题下是「谁 · 何时」，读完就忘了；
   *   文末这张是「本文作者 + 首发日期 + 最后更新」的**责任声明**，
   *   位置在正文之后、评论之前，读者读完了才需要它。
   */
  const updated = item.updated_at && String(item.updated_at).slice(0, 10) !== String(item.published_at || '').slice(0, 10)
    ? `<span class="lm-dot">·</span><span>${esc(T_(lang, 'post.updated', '更新于'))} <time datetime="${esc(String(item.updated_at).replace(' ', 'T') + 'Z')}">${esc(fmtDate(lang, item.updated_at))}</time></span>`
    : '';
  const authorCard = `<div class="lm-author">
    <div class="lm-author-hd">
      <span class="lm-author-av" aria-hidden="true">${esc(nick.slice(0, 1).toUpperCase())}</span>
      <div class="lm-author-meta">
        <p class="lm-author-line">${esc(T_(lang, 'post.author', '本文作者'))} <b>${esc(nick)}</b></p>
        <p class="lm-author-when">
          <span>${esc(T_(lang, 'post.published', '发布于'))} <time datetime="${esc(String(item.published_at || '').replace(' ', 'T') + 'Z')}">${esc(fmtDate(lang, item.published_at))}</time></span>
          ${updated}
        </p>
      </div>
    </div>
    ${String(D.optL('blogger.bio', lang) || '').trim() ? `<p class="lm-author-bio">${esc(String(D.optL('blogger.bio', lang)).trim())}</p>` : ''}
  </div>`;

  /* ── 上一篇 / 下一篇（2026-11-28）───────────────────────────────────
   * skk 文末是「下一篇 → 标题」单行；本站数据里同分类的相邻文章可能两篇都有。
   * 布局：两栏（各占一半），只有一侧时该侧撑满。
   * ★ `adjacentOf` 只找**同一主分类**内的相邻，所以有些文章拿不到 —— 那就整块不渲染，
   *   不摆"没有上一篇"这种话（我们自己的问题，不该让读者看到）。
   */
  const adj = (() => { try { return D.adjacentOf(item.id, lang) || {}; } catch (e) { return {}; } })();
  const navItem = (x, dir) => x
    ? `<a class="lm-pn-i lm-pn-${dir}" href="${esc(R.postUrl(lang, x.slug))}" rel="${dir === 'prev' ? 'prev' : 'next'}">
        <span class="lm-pn-dir">${dir === 'prev' ? '← ' + esc(T_(lang, 'post.prev', '上一篇')) : esc(T_(lang, 'post.next', '下一篇')) + ' →'}</span>
        <span class="lm-pn-t">${esc(x.title)}</span>
      </a>`
    : '';
  const pn = (adj.prev || adj.next)
    ? `<nav class="lm-pn" aria-label="${esc(T_(lang, 'post.prevnext', '上一篇 / 下一篇'))}">${navItem(adj.prev, 'prev')}${navItem(adj.next, 'next')}</nav>`
    : '';

  /* 评论：走本站既有实现 `COMMENTS.section`（涉及登录态/投票/分页/防重复提交，
     重写等于重踩一遍坑）。外层只包一个容器。 */
  let cm = '';
  try {
    const s = COMMENTS.section({
      lang, item, me: ctx.me || null,
      flash: ctx.flash || '', paraN: (bodyHtml.match(/<p[\s>]/g) || []).length,
      cpage: ctx.cpage || 1, ipHash: ctx.ipHash || '',
      back: ctx.back || R.postUrl(lang, item.slug),
    });
    cm = s ? `<div class="lm-cm">${s}</div>` : '';
  } catch (e) {
    /* 评论区出问题不能连累整篇文章 */
    console.error('[liumo] comments', e && e.message);
    cm = '';
  }

  const body = `<div class="lm-wrap">
  <main class="lm-main">
    <article class="lm-post">
      <header class="lm-post-hd">
        <h1 class="lm-post-h1">${esc(item.title)}</h1>
        ${meta}
      </header>
      <div class="lm-body">${bodyHtml}</div>
      ${tags}
      ${authorCard}
    </article>
    ${pn}
    ${cm}
    <div class="lm-drawer">${asideHtml(lang)}</div>
  </main>
  <aside class="lm-aside">${asideHtml(lang)}</aside>
</div>`;

  return {
    body,
    title: item.title,
    noSide: true,
    canonical: ctx.origin + R.postUrl(lang, item.slug),
  };
}

/* ══════════════════════════════════════════════════════════════════════
   单标签 / 单分类（紧凑行，与首页同一套侧栏）
   ══════════════════════════════════════════════════════════════════════ */
function metaList(ctx) {
  const { lang, meta, type, page } = ctx;
  const name = D.metaName(meta, lang);
  const d = D.listByMeta(meta.id, lang, page);
  const base = R.metaUrl(lang, type, D.metaSlug(meta, lang));

  const rows = d.rows.map(r => {
    let cats = [];
    try { cats = (D.metasOf(r.id, lang).cats) || []; } catch (e) { /* 忽略 */ }
    return postItem(lang, r, 0, cats);
  }).join('');

  const body = `<div class="lm-wrap">
  <main class="lm-main">
    ${pageHead(name, d.total ? d.total + ' ' + T_(lang, 'ui.posts_unit', '篇') : '')}
    ${d.rows.length ? `<div class="lm-list">${rows}</div>` + pager(lang, base, d.page, d.pages) : empty(lang, t(lang, 'list.empty'))}
    <div class="lm-drawer">${asideHtml(lang)}</div>
  </main>
  <aside class="lm-aside">${asideHtml(lang)}</aside>
</div>`;

  return { body, title: name, noSide: true, canonical: ctx.origin + base };
}

/* ══════════════════════════════════════════════════════════════════════
   标签 / 分类总览
   ══════════════════════════════════════════════════════════════════════ */
/**
 * 标签 / 分类 总览 —— 带「按数量 / 按名称」切换
 *
 * 老吕：「TAG 默认按数量，但可以切换按名称，这个小功能不错，正式加入我们 TAG 功能。
 *        有 TAG 的地方都要有这个切换按钮。」
 *
 * ★★★ 为什么用 `<a href="?sort=name">` 而不是 skk 那种 `<button aria-pressed>`：
 *   本站铁律是**内容服务端渲染、无 JS 也要能用**。
 *   用链接：服务端读 query 排序 → 禁用 JS 也能切、URL 可分享、爬虫拿到的就是排好序的。
 *   用 button：必须靠 JS 重排 DOM，页面主体就成了"JS 渲染内容"。
 *   所以形态学 skk（分段控件的样子），机制按本站铁律（链接 + 服务端排序）。
 *
 * ★ 默认按数量（与 skk 一致）。`sort=name` 才按名称。
 */
function metaIndex(ctx) {
  const { lang, type } = ctx;
  const isTag = type === 'tag';
  const raw = isTag
    ? (() => { try { return D.allTags(lang) || []; } catch (e) { return []; } })()
    : (() => { try { return D.categories(lang) || []; } catch (e) { return []; } })();
  const list = raw.filter(x => N(x.cnt) > 0);

  const title = isTag ? T_(lang, 'nav.tags', '标签') : T_(lang, 'nav.categories', '分类');

  /* 排序：count（默认，与 skk 一致）/ name。由 server.js 从 query 传进来。 */
  const byName = String(ctx.sort || '') === 'name';
  const nameOf = (x) => String(isTag ? (x.name || x.tag || '') : (D.metaName(x, lang) || ''));
  const sorted = list.slice().sort((a, b) => {
    if (byName) return nameOf(a).localeCompare(nameOf(b), htmlLang(lang || 'zh'));
    /* 数量优先，同数量按名称（否则每次刷新顺序会抖） */
    return (N(b.cnt) - N(a.cnt)) || nameOf(a).localeCompare(nameOf(b), htmlLang(lang || 'zh'));
  });

  /* 切换按钮：两个，当前态用 aria-current（链接语义）。href 保留其它 query。 */
  const base = P(lang) + (isTag ? '/tag' : '/category');
  const mk = (val, label) => `<a class="lm-sort-i" href="${esc(base + (val === 'count' ? '' : '?sort=' + val))}"`
    + ` role="button"${(val === 'count' ? !byName : byName) ? ' aria-current="true"' : ''}>${esc(label)}</a>`;
  const sortBar = list.length > 1
    ? `<div class="lm-sort" role="group" aria-label="${esc(T_(lang, 'ui.sort', '排序'))}">`
      + mk('count', T_(lang, 'ui.sort_count', '按数量'))
      + mk('name', T_(lang, 'ui.sort_name', '按名称'))
      + '</div>'
    : '';

  const html = sorted.length
    ? `<div class="lm-cloud">${sorted.map(x => {
      const nm = nameOf(x);
      const href = isTag ? R.metaUrl(lang, 'tag', D.metaSlug(x, lang)) : R.metaUrl(lang, 'category', D.metaSlug(x, lang));
      return `<a href="${esc(href)}"><span>${esc(nm)}</span><b>${N(x.cnt)}</b></a>`;
    }).join('')}</div>`
    : empty(lang);

  const sub = list.length + ' ' + (isTag ? T_(lang, 'ui.tags_unit', '标签') : T_(lang, 'ui.cats_unit', '分类'));

  const body = `<div class="lm-wrap">
  <main class="lm-main">
    <div class="lm-ph-head">
      ${pageHead(title, sub)}
      ${sortBar}
    </div>
    ${html}
    <div class="lm-drawer">${asideHtml(lang)}</div>
  </main>
  <aside class="lm-aside">${asideHtml(lang)}</aside>
</div>`;

  /* canonical 只指向无 sort 的规范地址（?sort=name 是同一页的另一种排序，不另立规范） */
  return { body, title, noSide: true, canonical: ctx.origin + base };
}

/* ══════════════════════════════════════════════════════════════════════
   归档总览：按年分组的紧凑行（skk 的形态）
   ══════════════════════════════════════════════════════════════════════ */
function archivesOverview(ctx) {
  const { lang } = ctx;

  /* ★★ skk 的归档是**文章级**列表（实测结构）：
       <section><div><h2>2026</h2><span>5 篇</span></div>
         <a href="/post/…"><time>11-16</time><span>标题</span><img 56×32></a>…
     不是"每月一个入口"。第一版我按 `D.archiveMonths()` 做成了月份行 ——
     那是**本站的数据形状**，不是 skk 的形态。改这里时以 skk 的 DOM 为准。

     ★ 数据来源：一次查全部文章（学茶网 27 篇，量小），按发布年分组。
       文章上千时这里要改成"按年分页"，但那是以后的事 —— 先对齐形态。 */
  let rows = [];
  try {
    rows = D.open().prepare(`SELECT id, title, slug, content, published_at
      FROM contents WHERE status='publish' AND deleted_at IS NULL AND type='post'
      ORDER BY published_at DESC, id DESC`).all() || [];
  } catch (e) { rows = []; }

  if (!rows.length) {
    return {
      body: `<div class="lm-wrap"><main class="lm-main">${pageHead(T_(lang, 'nav.archives', '归档'), '')}${empty(lang)}<div class="lm-drawer">${asideHtml(lang)}</div></main><aside class="lm-aside">${asideHtml(lang)}</aside></div>`,
      title: T_(lang, 'nav.archives', '归档'), noSide: true,
    };
  }

  const byYear = new Map();
  for (const r of rows) {
    const bj = T.bj ? T.bj(r.published_at) : '';
    const y = bj ? Number(bj.slice(0, 4)) : 0;
    if (!y) continue;
    if (!byYear.has(y)) byYear.set(y, []);
    byYear.get(y).push(r);
  }
  const years = [...byYear.keys()].sort((a, b) => b - a);

  const blocks = years.map(y => {
    const list = byYear.get(y);
    const items = list.map(r => {
      const img = coverOf(r);
      /* ★ 无图时加 `no-thumb`：grid 的第三列（140px）要收掉，
         否则标题右侧会留一块 140px 的空洞，行看起来是"缺了一半"。 */
      return `<a class="lm-arow${img ? '' : ' no-thumb'}" href="${esc(R.postUrl(lang, r.slug))}">
        <time datetime="${esc(String(r.published_at).replace(' ', 'T') + 'Z')}">${esc(shortDate(r.published_at))}</time>
        <span class="lm-arow-t">${esc(r.title)}</span>
        ${img ? `<span class="lm-arow-thumb"><img src="${esc(img)}" alt="" loading="lazy" decoding="async"></span>` : ''}
      </a>`;
    }).join('');
    /* ★ 两列：年份（左，84px）+ 行容器（右）。见 theme.css 里那段长注释。 */
    return `<section class="lm-year">
      <div class="lm-year-h"><h2>${y}</h2><span>${list.length} ${esc(T_(lang, 'ui.posts_unit', '篇'))}</span></div>
      <div class="lm-rows">${items}</div>
    </section>`;
  }).join('');

  /* 副题照 skk：「104 篇文章 · 2018 – 2026」（数量 + 跨度） */
  const yrAsc = years.slice().sort((a, b) => a - b);
  const span = years.length > 1 ? (yrAsc[0] + ' – ' + yrAsc[yrAsc.length - 1]) : String(yrAsc[0] || '');
  const sub = rows.length + ' ' + T_(lang, 'ui.posts_unit', '篇') + (span ? ' · ' + span : '');

  /* ★ 归档页头照 skk：`h1` **视觉隐藏**（给 SEO/读屏），`h2` 22/600 才是可见标题。
     上一版我把 h1 做成 28px 可见 —— skk 那是 `1×1px` 的 sr-only。
     这样页面上最大的字是年份（22px），页头与年份同级，层级才平。 */
  const archHead = `<div class="lm-arch-ph">
    <h1 class="lm-sr">${esc(T_(lang, 'nav.archives', '归档'))}</h1>
    <h2>${esc(T_(lang, 'nav.archives', '归档'))}</h2>
    ${sub ? `<p>${esc(sub)}</p>` : ''}
  </div>`;

  const body = `<div class="lm-wrap">
  <main class="lm-main">
    ${archHead}
    ${blocks}
    <div class="lm-drawer">${asideHtml(lang)}</div>
  </main>
  <aside class="lm-aside">${asideHtml(lang)}</aside>
</div>`;

  return { body, title: T_(lang, 'nav.archives', '归档'), noSide: true, canonical: ctx.origin + P(lang) + '/archives' };
}

/* 某年某月的文章列表 */
function archivesList(ctx) {
  const { lang, year, month, page } = ctx;
  const d = D.listByArchive(year, month, lang, page);
  const base = P(lang) + '/archives/' + year + '/' + String(month).padStart(2, '0');
  const rows = d.rows.map(r => {
    let cats = [];
    try { cats = (D.metasOf(r.id, lang).cats) || []; } catch (e) { /* 忽略 */ }
    return postItem(lang, r, 0, cats);
  }).join('');
  const title = year + ' 年 ' + month + ' 月';
  const body = `<div class="lm-wrap">
  <main class="lm-main">
    ${pageHead(title, d.total ? d.total + ' ' + T_(lang, 'ui.posts_unit', '篇') : '')}
    ${d.rows.length ? `<div class="lm-list">${rows}</div>` + pager(lang, base + '/', d.page, d.pages) : empty(lang)}
    <div class="lm-drawer">${asideHtml(lang)}</div>
  </main>
  <aside class="lm-aside">${asideHtml(lang)}</aside>
</div>`;
  return { body, title, noSide: true, canonical: ctx.origin + base };
}

/* ══════════════════════════════════════════════════════════════════════
   搜索
   ══════════════════════════════════════════════════════════════════════ */
/**
 * 搜索页（2026-11-28 按 skk 逐项对齐）
 *
 * 老吕：「搜索页面也没对齐」。
 * skk 实测结构（tmp/skk/search.json）：
 *
 *   h1   1×1px（视觉隐藏）
 *   div  页头 752×52：h2「搜索」22/600 + div「大浪淘沙始见金」13 muted
 *   form flex gap 8 · margin-top 16
 *     ├ div 686×46
 *     │   ├ input 686×46 · **15px** · padding **0 16px 0 40px**（左边留 40 给图标）
 *     │   │    bg #fff · border **1px #2f6fed（主色）** · radius **9px**
 *     │   │    box-shadow **0 0 0 3px rgba(47,111,237,.1)**（主色光晕）
 *     │   └ span 16×16 图标（绝对定位在左侧）
 *     └ button 58×46 · padding 0 16 · **13/500** · bg **#17181a** · color #fbfaf8 · radius **9**
 *   div  说明区：两段 13px 正文 + 内联链接
 *   div  热搜词：标题 12/500 muted + 一排 30px 高的白底 chip
 *   div  标签云：「你也可以在下面的标签中试试运气」
 *
 * ★ 输入框用**主色边框 + 主色光晕**，不是灰边框 —— 这是整页视觉焦点。
 *   我原来是 1px 灰边框 + 6px 圆角 + 12px 内边距，整个"分量"都不对。
 * ★ 高度 46（不是我原来的 38）。46 = 15px 字 + 上下 15px 余量，是"大号输入框"。
 * ★ 按钮 58×46 **近黑底**（#17181a）+ 反白字，不是主色蓝 —— 与 RSS 按钮相反：
 *   搜索是"提交动作"，用最重的黑；订阅是"行动号召"，用主色。两者语义不同。
 */
function search(ctx) {
  const { lang, q, page } = ctx;
  const d = D.search(q, lang, page);
  const base = P(lang) + '/search?q=' + encodeURIComponent(q || '') + '&';

  const rows = d.rows.map(r => {
    let cats = [];
    try { cats = (D.metasOf(r.id, lang).cats) || []; } catch (e) { /* 忽略 */ }
    return postItem(lang, r, 0, cats);
  }).join('');

  /* 搜索图标（Lucide search），16×16，绝对定位在输入框左侧 */
  const iconSearch = '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/></svg>';

  const form = `<form class="lm-se" action="${esc(P(lang))}/search" method="get" role="search">
    <div class="lm-se-field">
      <input type="search" name="q" value="${esc(q || '')}" maxlength="80" autofocus
        placeholder="${esc(T_(lang, 'search.ph', '请输入关键字...'))}"
        aria-label="${esc(T_(lang, 'nav.search', '搜索'))}">
      <span class="lm-se-ic" aria-hidden="true">${iconSearch}</span>
    </div>
    <button type="submit">${esc(T_(lang, 'nav.search', '搜索'))}</button>
  </form>`;

  /* 说明区：两段正文（与 skk 同形态，文字换成本站人话） */
  const tips = `<div class="lm-se-tips">
    <p>${esc(T_(lang, 'search.tip1', '这是学茶网的站内搜索引擎，搜标题与正文。'))}</p>
    <p>${esc(T_(lang, 'search.tip2', '搜索多个关键词时用空格分隔，如「'))}<a href="${esc(P(lang))}/search?q=${encodeURIComponent('古树 发酵')}">古树 发酵</a>${esc(T_(lang, 'search.tip3', '」。'))}</p>
  </div>`;

  /* 标签云：「你也可以在下面的标签中试试运气」 */
  const tagList = (() => { try { return (D.allTags(lang) || []).filter(x => N(x.cnt) > 0).slice(0, 20); } catch (e) { return []; } })();
  const tagCloud = tagList.length ? `<div class="lm-se-tags">
    <p class="lm-se-sub">${esc(T_(lang, 'search.or_tags', '你也可以在下面的标签中试试运气'))}</p>
    <div class="lm-cloud">${tagList.map(x => `<a href="${esc(R.metaUrl(lang, 'tag', D.metaSlug(x, lang)))}"><span>${esc(x.name || x.tag)}</span><b>${N(x.cnt)}</b></a>`).join('')}</div>
  </div>` : '';

  /* 有结果：显示结果列表；无查询：显示说明 + 标签云 */
  const hasQ = String(q || '').trim().length > 0;
  const resultBlock = hasQ
    ? (d.rows.length
      ? `<div class="lm-list">${rows}</div>` + pager(lang, base, d.page, d.pages)
      : empty(lang, T_(lang, 'search.none', '没找到相关内容，换个词试试')))
    : '';

  const body = `<div class="lm-wrap">
  <main class="lm-main">
    <h1 class="lm-sr">${esc(T_(lang, 'nav.search', '搜索'))}</h1>
    <div class="lm-arch-ph">
      <h2>${esc(T_(lang, 'nav.search', '搜索'))}</h2>
      <p>${esc(hasQ ? (T_(lang, 'search.result_for', '搜索结果') + '「' + q + '」· ' + (d.total || 0) + T_(lang, 'ui.posts_unit', '篇')) : T_(lang, 'search.sub', '大浪淘沙始见金'))}</p>
    </div>
    ${form}
    ${hasQ ? resultBlock : tips + tagCloud}
    <div class="lm-drawer">${asideHtml(lang)}</div>
  </main>
  <aside class="lm-aside">${asideHtml(lang)}</aside>
</div>`;

  return { body, title: T_(lang, 'nav.search', '搜索'), noSide: true, noindex: true };
}

/* ══════════════════════════════════════════════════════════════════════
   独立页列表 / 链接页 / 404 / 地图
   ══════════════════════════════════════════════════════════════════════ */
function pagesList(ctx) {
  const { lang } = ctx;
  /* 独立页：本站没有 D.contents()，直接查（与 lib/views.js 的基准实现同一句 SQL） */
  let rows = [];
  try {
    rows = D.open().prepare(`SELECT id,title,slug,excerpt FROM contents
      WHERE status='publish' AND deleted_at IS NULL AND type='page' ORDER BY "order", id`).all();
  } catch (e) { rows = []; }
  const body = `<div class="lm-wrap">
  <main class="lm-main">
    ${pageHead(T_(lang, 'nav.pages', '独立页面'), '')}
    ${rows.length ? `<div class="lm-list">${rows.map(r => `
      <article class="lm-item no-thumb"><div class="lm-item-txt">
        <h2 class="lm-item-h"><a class="lm-item-t" href="${esc(R.postUrl(lang, r.slug))}">${esc(r.title)}</a></h2>
        ${r.description ? `<p class="lm-item-p">${esc(r.description)}</p>` : ''}
      </div></article>`).join('')}</div>` : empty(lang)}
    <div class="lm-drawer">${asideHtml(lang)}</div>
  </main>
  <aside class="lm-aside">${asideHtml(lang)}</aside>
</div>`;
  return { body, title: T_(lang, 'nav.pages', '独立页面'), noSide: true };
}

function linksPage(ctx) {
  const { lang } = ctx;
  /* 友链：从 options 取（本站既有约定），没有就给一句人话 */
  let list = [];
  try {
    const raw = D.opt('links.json', '') || '';
    if (raw) list = JSON.parse(raw);
  } catch (e) { list = []; }

  const body = `<div class="lm-wrap">
  <main class="lm-main">
    ${pageHead(T_(lang, 'nav.links', '友链'), '')}
    ${list.length ? `<div class="lm-cloud">${list.filter(x => x && x.url).map(x =>
      `<a href="${esc(x.url)}" target="_blank" rel="noopener"><span>${esc(x.name || x.url)}</span></a>`).join('')}</div>`
      : empty(lang, T_(lang, 'links.none', '还没有添加友链'))}
    <div class="lm-drawer">${asideHtml(lang)}</div>
  </main>
  <aside class="lm-aside">${asideHtml(lang)}</aside>
</div>`;
  return { body, title: T_(lang, 'nav.links', '友链'), noSide: true };
}

function notFound(ctx) {
  const { lang } = ctx;
  const body = `<div class="lm-wrap">
  <main class="lm-main">
    ${pageHead('404', T_(lang, 'err.notfound', '这个页面不存在'))}
    <p class="lm-item-p" style="font-size:14px">${esc(T_(lang, 'err.notfound_alt', '看看'))}<a href="${esc(P(lang))}/" style="color:var(--lm-accent)">${esc(T_(lang, 'nav.home', '首页'))}</a>${esc(T_(lang, 'err.notfound_alt2', '吧'))}</p>
    <div class="lm-drawer">${asideHtml(lang)}</div>
  </main>
  <aside class="lm-aside">${asideHtml(lang)}</aside>
</div>`;
  return { body, title: '404', noSide: true, noindex: true };
}

function sitemapPage(ctx) {
  const { lang } = ctx;
  const months = D.archiveMonths() || [];
  const byYear = new Map();
  for (const m of months) {
    const y = N(m.y || m.year), mo = N(m.m || m.month);
    if (!y || !mo) continue;
    if (!byYear.has(y)) byYear.set(y, []);
    byYear.get(y).push({ m: mo, cnt: N(m.cnt) });
  }
  const years = [...byYear.keys()].sort((a, b) => b - a);
  const blocks = years.map(y => `<section class="lm-year">
    <div class="lm-year-h"><h2>${y}</h2></div>
    ${byYear.get(y).sort((a, b) => a.m - b.m).map(x => `<a class="lm-arow" href="${esc(P(lang) + '/archives/' + y + '/' + String(x.m).padStart(2, '0'))}">
      <time>${String(x.m).padStart(2, '0')}</time><span class="lm-arow-t">${y}-${String(x.m).padStart(2, '0')}</span>
    </a>`).join('')}
  </section>`).join('');

  const body = `<div class="lm-wrap">
  <main class="lm-main">
    ${pageHead(T_(lang, 'nav.sitemap', '站点地图'), '')}
    ${blocks}
    <div class="lm-drawer">${asideHtml(lang)}</div>
  </main>
  <aside class="lm-aside">${asideHtml(lang)}</aside>
</div>`;
  return { body, title: T_(lang, 'nav.sitemap', '站点地图'), noSide: true, canonical: ctx.origin + P(lang) + '/sitemap' };
}

module.exports = {
  resetWordCache,
  home, single, postItem,
  metaList, metaIndex,
  archivesOverview, archivesList,
  search, pagesList, linksPage, notFound, sitemapPage,
};

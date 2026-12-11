'use strict';

const path = require('path');
const D = require('./db');
const L = require('./layout');
const R = require('./route');
const COMMENTS = require('./comments');
const IMGDECO = require('./img-deco');
const T = require('./time');            // 时间口径唯一真源（库里 UTC → 显示北京时间）
const { t, tn, langName, htmlLang } = require('./i18n');
const md = require('./md');
const { esc } = md;
const CH = require('./chrome');

const { ICON } = L;

/**
 * ══════════════════════════════════════════════════════════════════════════
 * 主题视图层（2026-11-27）—— 「多个博客、多个独立主题」的根上解法
 * ----------------------------------------------------------------------------
 * ★★ 问题：老吕「多个博客公用主题文件的问题要从根本解决」。
 *
 *   查下来的真相：两站（laolv.org 与 xuecha.org）的 **54 个 lib/*.js
 *   字节完全相同**，只有 themes/ 不同（laolv vs teadoc）。
 *   所以"公用主题文件"只是表象 —— 真正共用的是**本文件生成的 DOM**：
 *   两套完全不同的 CSS 在消费同一份 HTML 结构。
 *
 *   于是每给 teadoc 改一次结构，laolv 的 CSS 就少一套对应规则，
 *   页面直接裸奔。今天已经踩了 6 次：
 *     ① 评论 cm-*（只在 laolv 有）② 列表页 arch-* 与 cat-index（只在 laolv 有）
 *     ③ 防闪烁脚本 ④ 目录结构 article-toc ⑤ 归档 arch-row
 *     ⑥ 索引页 meta-index（laolv 的 /tag/ 就是这次坏的）
 *
 *   每次的"修法"都是在函数里加一个 `if (isDocLayout)` 分流 ——
 *   越加越多（现在 21 处），而且**下一个主题来了还得再加**。
 *
 * ★ 现在的约定：
 *     · 本文件实现的是**基准主题 laolv** 的视图（所以 laolv 行为不变）
 *     · 某个主题要不同的 DOM？在自己的 `themes/<name>/views.js` 里
 *       导出同名函数，**自动覆盖**本文件的实现
 *     · 覆盖是**整个函数**，不是函数内部加 if —— 物理隔离，
 *       改 teadoc 的文件不可能影响 laolv
 *     · 新加主题只需放一个 views.js，本文件一行都不用改
 *
 * ★ 主题视图文件长这样（自包含，自己 require 需要的模块）：
 *     // themes/teadoc/views.js
 *     const D = require('../../lib/db');
 *     module.exports = { metaIndex(ctx) { … }, postItem(...) { … } };
 */
const _themeViewCache = new Map();
function themeView(name) {
  const dir = require('./theme-css').layoutDir(D.opt('blog.layout', '') || 'laolv');
  if (!_themeViewCache.has(dir)) {
    let mod = null;
    try {
      mod = require(path.join(__dirname, '..', 'themes', dir, 'views.js'));
    } catch (e) {
      /* 没有 views.js 或其中报错 → 一律回退到本文件的基准实现。
         不能因为某个主题的视图写错就把整站打挂。 */
      mod = null;
    }
    _themeViewCache.set(dir, mod);
  }
  const mod = _themeViewCache.get(dir);
  return mod && typeof mod[name] === 'function' ? mod[name] : null;
}
/** 后台改了版式要清缓存，否则切了主题还渲染旧结构 */
function resetThemeViewCache() { _themeViewCache.clear(); }

function fmtDate(lang, s) {
  if (!s) return '';
  const p = T.ymd(s);
  if (!p) return T.day(s) || '';
  const [y, m, d] = p;
  if (lang === 'zh' || lang === 'tw') return `${y}年${m}月${d}日`;
  const months = {
    en: ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'],
    ja: null, ko: null, fr: null, es: null, ru: null, ar: null,
  };
  if (lang === 'en') return `${months.en[m - 1]} ${d}, ${y}`;
  return `${T.day(s)}`;
}

/**
 * 补零日期（2026-11-26）：`2026年01月31日`。
 *
 * 老站是 PHP `date('Y年m月d日')`，月和日都补零。`fmtDate()` 输出的是
 * `2026年1月31日` —— laolv 一直用这个，不动它；文档站要对齐老站，用这个。
 */
function fmtDatePad(lang, s) {
  if (!s) return '';
  const p = T.ymd(s);
  if (!p) return T.day(s) || '';
  const [y, m, d] = p;
  const p2 = n => String(n).padStart(2, '0');
  if (lang === 'zh' || lang === 'tw') return `${y}年${p2(m)}月${p2(d)}日`;
  return fmtDate(lang, s);
}

/**
 * 约几分钟读完（2026-11-26）。
 *
 * 老站显示「约 3 分钟阅读」。按 400 字/分钟估：
 * 老站那篇 what-is-tea 正文 1349 字、显示"约 3 分钟" → 1349/400 = 3.37 → 3。
 * 汉字阅读 300–500 字/分钟都合理，取 400 与老站的结果吻合。
 * ★ 至少 1 分钟：短文章显示"约 0 分钟阅读"是错的。
 */
/**
 * 博客侧插件插槽（2026-12-03 · B4）
 *
 * ★ 与 corp 的 pluginSlot 是同一套内核，只是多包一层：
 *   ① 把**文章正文**塞进 ctx：`blog:single` 上的插件（本页目录）靠正文找 h2/h3，
 *      不传就是空目录 —— 看着像插件没生效，其实是没给它原料。
 *   ② 兜异常：插件坏了不能把文章页拖下水。
 */
function blogSlot(item, slot) {
  try {
    const P = require('./plugins');
    return P.render({
      pathname: '/' + String(item.slug || '') + '.html',
      content: String((item && item.content) || ''),
      title: String((item && item.title) || ''),
      lang: (item && item.lang) || 'zh',
      post: item,
    }, slot);
  } catch (e) {
    console.error('[views] 博客插件插槽失败 slot=' + slot + '：' + (e && e.message));
    return '';
  }
}

function readMinutes(text) {
  const n = String(text || '').replace(/\s+/g, '').length;
  return Math.max(1, Math.round(n / 400));
}

function fmtN(s, vals) {
  let i = 0;
  return String(s == null ? '' : s).replace(/%[ds]/g, () => {
    const v = vals[i++];
    return v === undefined || v === null ? '' : String(v);
  });
}

/** 分页器：首/上/页码窗口/下/末。页数 ≤ 1 时不显示 */function pager(lang, baseUrl, page, pages) {
  if (!pages || pages <= 1) return '';
  const url = n => R.pageUrl(lang, baseUrl, n);
  const out = [];
  out.push(page > 1
    ? `<a href="${esc(url(page - 1))}" rel="prev">${esc(t(lang, 'ui.prev'))}</a>`
    : `<span>${esc(t(lang, 'ui.prev'))}</span>`);

  const set = new Set([1, pages]);
  for (let i = page - 2; i <= page + 2; i++) if (i >= 1 && i <= pages) set.add(i);
  const nums = [...set].sort((a, b) => a - b);
  let prev = 0;
  for (const n of nums) {
    if (prev && n - prev > 1) out.push('<span class="gap">…</span>');
    out.push(n === page ? `<span class="cur">${n}</span>` : `<a href="${esc(url(n))}">${n}</a>`);
    prev = n;
  }

  out.push(page < pages
    ? `<a href="${esc(url(page + 1))}" rel="next">${esc(t(lang, 'ui.next'))}</a>`
    : `<span>${esc(t(lang, 'ui.next'))}</span>`);
  return `<nav class="pager">${out.join('')}</nav>`;
}

function postItem(lang, r, no, cats) {
  /* ★ 主题覆盖优先：teadoc 的列表条目是**卡片**（.post-item），
     laolv 是**平铺**（.post + 下划线）。两套 DOM 分别在各自的视图文件里，
     不再用 `if (isDocLayout)` 缠在一个函数里。
     —— 老吕「多个博客多个独立主题」，这是根上的分界。 */
  const tv = themeView('postItem');
  if (tv) return tv(lang, r, no, cats);

  /* 以下是**基准主题 laolv** 的平铺条目：序号 + 分类 + 标题 + 摘要 + 元信息。
     平铺适合"上百行"的列表（归档月份页），一行一条，靠下划线分层。 */
  const chip = cats && cats.length
    ? cats.map(c => `<a class="chip" href="${esc(R.metaUrl(lang, 'category', c.urlSlug))}">${esc(c.name)}</a>`).join(' ')
    : '';
  const BLOGGER = L.bloggerOf(lang);
  const nick = BLOGGER.nick;
  const initial = BLOGGER.initial;

  return `<article class="post">
  <div class="post-top"><span class="post-no">${String(no).padStart(2, '0')}</span>${chip}</div>
  <h2><a href="${esc(R.postUrl(lang, r.slug))}">${esc(r.title)}</a></h2>
  ${r.excerpt ? `<p class="post-excerpt">${esc(r.excerpt)}</p>` : ''}
  <div class="post-meta">
    <span class="avatar-sm">${esc(initial)}</span>
    <span>${esc(nick)}</span><span class="dot">·</span>
    <span>${esc(fmtDate(lang, r.published_at))}</span>
    <a class="read-more" href="${esc(R.postUrl(lang, r.slug))}">${esc(t(lang, 'ui.read'))}</a>
  </div>
</article>`;
}

/**
 * 首页文案的「双键名兼容」表（2026-11-27）
 *
 * ★★ 老吕问「是不是多语言的翻译没有完全移过来？」查出来的：
 *   数据全在库里、8 语言都齐，问题是**键名对不上** ——
 *   代码读 `home.hero_title`，库里存的是 `xuecha.hero_title`，
 *   取不到就静默回落中文（页面不报错、不空白，只是显示中文）。
 *
 *   `xuecha.*` 是当年数据库导入时的前缀，后来代码改成了 `home.*`。
 *   这类"改名只改了一半"的错，界面不难看、只有把语言切过去才看得出来。
 *
 * ★ 读取时兼容两套键名（不动库里的数据，风险最小）。
 */
const HOME_ALIAS = {
  'home.hero_badge': 'xuecha.hero_badge',
  'home.hero_title': 'xuecha.hero_title',
  'home.hero_desc': 'xuecha.hero_subtitle',
  'home.btn1_text': 'xuecha.hero_btn1_text',
  'home.btn2_text': 'xuecha.hero_btn2_text',
  'home.docs_section_title': 'xuecha.docs_section_title',
  'home.docs_sidebar_title': 'xuecha.docs_sidebar_title',
  'home.more_articles': 'xuecha.more_articles',
};

function optHome(name, lang) {
  /**
   * ★★ 这里**不能用 D.optL**（2026-11-27 第一版就踩了）：
   *   D.optL 的逻辑是"有 <name>_<lang> 就用，否则回落到中文 <name>"。
   *   而中文 `home.hero_title`（"跟老吕学茶"）**本来就存在且非空**，
   *   所以 optL 在英文下会直接返回那句中文 —— 非空 → 我的别名分支永远走不到。
   *   症状：导航换成英文了、hero 还是中文，看起来像"别名没写对"，其实是短路。
   *
   *   正确顺序：严格按语言找 → 别名按语言找 → 才回落中文。
   */
  const alias = HOME_ALIAS[name];
  if (lang && lang !== 'zh') {
    const own = D.opt(name + '_' + lang, '');
    if (own) return String(own);
    if (alias) {
      const a = D.opt(alias + '_' + lang, '');
      if (a) return String(a);
    }
  }
  if (alias) {
    const zhAlias = D.opt(alias, '');
    if (zhAlias) return String(zhAlias);
  }
  return String(D.opt(name, '') || '');
}

/** 特性卡：先试 JSON（新格式），再试 `xuecha.feature_N_title/desc`（现有数据） */
function optFeatures(lang) {
  /* ★ 非中文优先用分键（xuecha.feature_N_title_<lang> 是**真翻译**）；
     中文走 JSON（home.features，作者手写的结构）。
     反过来会让英文拿到中文 JSON —— 同样的短路问题。 */
  if (lang && lang !== 'zh') {
    const out = [];
    for (let i = 1; i <= 8; i++) {
      const tt = String(D.opt('xuecha.feature_' + i + '_title_' + lang, '') || '').trim();
      if (!tt) continue;
      out.push({ t: tt, d: String(D.opt('xuecha.feature_' + i + '_desc_' + lang, '') || '') });
    }
    if (out.length) return out;
  }
  const raw = String(D.opt('home.features', '') || '');
  if (raw) {
    try {
      const j = JSON.parse(raw);
      if (Array.isArray(j)) {
        const ok = j.filter(x => x && x.t);
        if (ok.length) return ok;
      }
    } catch (e) { /* 没配 */ }
  }
  return [];
}

function docsHome(ctx) {
  const { lang } = ctx;
  const P = R.prefix(lang);

  const logo = String(D.opt('site.logo', '') || '').trim();
  const badge = optHome('home.hero_badge', lang).trim();
  const title = (optHome('home.hero_title', lang) || L.siteName(lang)).trim();
  const desc = (optHome('home.hero_desc', lang) || L.siteSub(lang)).trim();

  /* 按钮：老站两个都是**实心绿底白字**（.btn 与 .btn-secondary 的计算值相同），
     不是一实一空。这里跟着老站来。 */
  const btn = (n) => {
    const txt = optHome('home.btn' + n + '_text', lang).trim();
    const url = String(D.opt('home.btn' + n + '_url', '') || '').trim();
    if (!txt || !url) return '';
    const ext = /^https?:/i.test(url) ? ' target="_blank" rel="noopener"' : '';
    return `<a class="btn${n === 1 ? ' btn-primary' : ' btn-secondary'}" href="${esc(url)}"${ext}>${esc(txt)}</a>`;
  };

  const hero = `<section class="hero-section">
  <div class="hero-container">
    <div class="hero-content">
      <div class="hero-text">
        ${badge ? `<span class="hero-badge">${esc(badge)}</span>` : ''}
        <h1 class="hero-title">${esc(title)}</h1>
        ${desc ? `<p class="hero-description">${esc(desc)}</p>` : ''}
        ${(btn(1) || btn(2)) ? `<div class="hero-actions">${btn(1)}${btn(2)}</div>` : ''}
      </div>
    </div>
    ${logo ? `<div class="hero-logo"><img src="${esc(logo)}" alt="${esc(L.siteName(lang))}" class="logo-image" width="300" height="300" loading="eager"></div>` : ''}
  </div>
</section>`;

  /* 特性卡：JSON（新）或分键（现有 xuecha.feature_N_*），见 optFeatures */
  const feats = optFeatures(lang);
  const features = feats.length
    ? `<section class="features-section">
  <div class="features-container">
    <div class="features-grid">${feats.map(f =>
      `<div class="feature-item"><h3 class="feature-title">${esc(f.t)}</h3>`
      + (f.d ? `<p class="feature-description">${esc(f.d)}</p>` : '') + '</div>').join('')}</div>
  </div>
</section>`
    : '';

  const N = D.num('theme.options.docs_nav_n', 60) || 60;
  const cats = D.categories(lang).filter(c => c.cnt > 0);

  /* 左列：分类 → 文章的树。用 <details open> 原生折叠，不引 JS，
     内容仍全在 HTML 里（搜索引擎与 Ctrl+F 都能找到）。 */
  const tree = cats.map((c, i) => {
    /* 升序 = 教学顺序（老站 published_at 升序恰好是作者编排的顺序） */
    const rows = D.topByMeta(c.id, lang, N, { asc: true });
    if (!rows.length) return '';
    return `<div class="tree-node">
  <details class="node-details"${i === 0 ? ' open' : ''}>
    <summary class="node-content">
      <span class="node-toggle" aria-hidden="true">▾</span>
      <span class="node-label"><span class="node-name">${esc(c.name)}</span><span class="node-count">${c.cnt}</span></span>
    </summary>
    <ul class="tree-children">${rows.map(r =>
      `<li class="tree-leaf"><div class="leaf-content"><span class="leaf-spacer"></span><div class="leaf-label">`
      + `<a class="leaf-link" href="${esc(R.postUrl(lang, r.slug))}">${esc(r.title)}</a></div></div></li>`).join('')}</ul>
  </details>
</div>`;
  }).join('');

  /* 右列：文章清单。老站每条是 [序号] [标题 / 分类·标签] [→]。
     数据源用 listPosts 的第一页 —— 老站这一列也是"按教学顺序的前 N 篇"。 */
  const per = Math.max(1, D.num('theme.options.cat_index_n', 10) || 10);
  const pool = [];
  cats.forEach(c => {
    const rows = D.topByMeta(c.id, lang, 99, { asc: true });
    rows.forEach(r => {
      if (!pool.find(x => Number(x.id) === Number(r.id))) pool.push({ ...r, cat: c });
    });
  });
  pool.sort((a, b) => String(a.published_at).localeCompare(String(b.published_at)));
  const items = pool.slice(0, per);
  const list = items.map((r, i) => {
    const mm = D.metasOf(r.id, lang);
    const tags = mm.tags.map(x => `<i class="doc-list-tag">#${esc(x.name)}</i>`).join('');
    return `<a class="doc-list-item" href="${esc(R.postUrl(lang, r.slug))}">
  <span class="doc-list-index">${String(i + 1).padStart(2, '0')}</span>
  <span class="doc-list-main">
    <span class="doc-list-title">${esc(r.title)}</span>
    <span class="doc-list-meta"><i class="doc-list-cat">${esc(r.cat.name)}</i>${tags}</span>
  </span>
  <span class="doc-list-arrow" aria-hidden="true">→</span>
</a>`;
  }).join('');

  const docs = (tree || list)
    ? `<section class="docs-section">
  <div class="docs-section-inner">
    <h2 class="docs-section-title">${esc(t(lang, 'ui.articles'))}</h2>
    <div class="docs-home-grid">
      <aside class="docs-sidebar" id="docs-sidebar">
        <div class="sidebar-content">
          <div class="sidebar-section">
            <h3 class="sidebar-title">${esc(t(lang, 'ui.articles'))}</h3>
            <div class="docs-tree">${tree}</div>
          </div>
        </div>
      </aside>
      <div class="docs-content">
        <div class="doc-list">${list}</div>
        <a class="doc-list-more" href="${esc(P + '/category/')}">${esc(t(lang, 'nav.category'))} →</a>
      </div>
    </div>
  </div>
</section>`
    : '';

  return `<div class="home">${hero}${features}${docs}</div>`;
}

function home(ctx) {
  /* ★ 主题覆盖优先（首页）。没有 themes/<name>/views.js 时回退本实现，laolv 不变。 */
  const tv = themeView('home');
  if (tv) return tv(ctx);

  const { lang, page } = ctx;
  const d = D.listPosts(lang, page);
  const isFirst = page === 1;
  const base = R.prefix(lang) + '/';

  const pgOf = t(lang, 'pg.page_of', { p: page });
  const pageLabel = pgOf.indexOf('pg.page_of') === -1 ? pgOf : '第 ' + page + ' 页';

  /**
   * 首页风格（2026-11-25）。
   *
   * ★ `home_style` 未设时**跟随版式**：layout=teadoc → 文档首页，其余 → 文章列表。
   *   这个"跟随"不是顺手写的便利，是必须的 —— 第一版让两个开关完全独立，
   *   结果在后台把版式从 teadoc 切回 laolv，hero 还在、却用博客版式的 CSS 渲染，
   *   页面是坏的（实测发现）。两个开关描述的是同一件事的两个侧面，
   *   默认必须联动，显式设置才允许拆开。
   * ★ 只对第一页生效 —— 第二页起是"更早的文章"，那时候 hero 反而碍事。
   */
  const curLayout = require('./theme-css').layoutDir(D.opt('blog.layout', '') || 'laolv');
  const homeStyle = String(D.opt('blog.home_style', '') || (curLayout === 'teadoc' ? 'docs' : 'list'));
  const docsStyle = homeStyle === 'docs';

  if (docsStyle && isFirst) {
    return {
      body: docsHome(ctx),
      title: '',
      pageType: 'home-docs',
      /* ★ hero 必须全宽：三栏骨架会把首屏切成 236/1fr/300，
         "大 hero 宣传"这件事就没了。所以首页不挂通用侧栏。 */
      noSide: true,
      canonical: ctx.origin + base,
    };
  }

  /**
   * 站点自带首页（2026-11-30；2026-12-04 改成通用）
   *
   * ★ `blog.home_style = '<名字>'` 时，去 `lib/<名字>-pages.js` 找 homeView(ctx)。
   *   这是 home_style 的**通用扩展点**，不是给某个站开的后门：
   *   站点专属的首页（有自己的 hero、统计数字、入口按钮）放不进共用视图层，
   *   但它的外壳仍然应该是平台版式，所以只替换 body，不换版式。
   * ★ 找不到模块 / 没有 homeView → 静默回落到下面的列表首页（不让首页 500）。
   *
   * ★★ 2026-12-04 从「`=== 'kangri'` 硬编码」改成按名字加载。
   *   起因：茶客要有自己的博客频道首页（推介页），而这件事只能发生在茶客，
   *   写死在共用视图里就等于所有站一起变。原有的 kangri 分支**逐字节保留**在原处
   *   （下面那段还在），这里只是把"下一个站"要走的门打开。
   *   ★ 名字会拼进 require 的路径，所以先白名单校验 —— option 是后台可改的，
   *     不校验就等于把 `require` 的入参交给了一个文本框。
   *     规则：3–20 位、小写字母数字与 - _、必须以字母开头（排除 `..`、`/`）。
   */
  const customStyle = String(D.opt('blog.home_style', '') || '');
  if (isFirst && /^[a-z][a-z0-9_-]{2,19}$/.test(customStyle) && customStyle !== 'kangri') {
    try {
      const CV = require('./' + customStyle + '-pages');
      if (CV && typeof CV.homeView === 'function') {
        const v = CV.homeView(ctx);
        if (v && v.body) return v;
      }
    } catch (e) {
      /* 模块不存在 / 抛错 → 回落。但要留一行日志：
         静默回落的表现是"首页还是老样子"，看起来像配置没生效，实际是文件没推上去。 */
      console.error('[views] home_style=' + customStyle + ' 的首页视图加载失败，回落列表首页：'
        + (e && e.message));
    }
  }
  if (isFirst && customStyle === 'kangri') {
    try {
      const KV = require('./kangri-pages');
      if (KV && typeof KV.homeView === 'function') {
        const v = KV.homeView(ctx);
        if (v && v.body) return v;
      }
    } catch (e) { /* 回落 */ }
  }

  const head = isFirst
    ? `<div class="page-head"><h1>${esc(L.siteName(lang))}</h1><p>${esc(L.siteSub(lang))}</p></div>`
    : `<div class="page-head"><h1>${esc(t(lang, 'ui.articles'))}</h1><p>${esc(pageLabel)}</p></div>`;

  if (!d.rows.length) {
    return { body: head + L.empty(lang, t(lang, 'list.empty'), t(lang, 'list.empty_alt')), title: '' };
  }

  const items = d.rows.map((r, i) => {
    const m = D.metasOf(r.id, lang);
    return postItem(lang, r, (page - 1) * d.perPage + i + 1, m.cats);
  }).join('\n');

  return {
    body: head + `<div class="posts">${items}</div>` + pager(lang, base, d.page, d.pages),
    title: isFirst ? '' : t(lang, 'ui.articles') + ' · ' + page,
    canonical: ctx.origin + (isFirst ? base : base + 'page/' + page),
  };
}

/**
 * 文章页底部的订阅条（2026-12-12，P1-7）。
 *
 * ★ 位置：正文读完、评论区之前 —— "还想看点别的"只在这一刻存在，
 *   滚到页脚的人已经准备走了。也**不**放右栏：右栏在手机上是折叠的。
 * ★ 没配 SMTP 时 subscribe-views.bar() 返回空串 —— 整个区块不存在，
 *   不是"区块在、按钮点了没用"。
 * ★ 包 try/catch：订阅是增强功能，它自己的 bug 不许把文章页打成 500。
 *   一篇文章打不开是灾难，少一个订阅框没人会注意。
 */
function subBar(ctx, lang, item) {
  try {
    return require('./subscribe-views').bar({
      subDone: ctx.subDone || '',
      back: R.postUrl(lang, item.slug),
    });
  } catch (e) {
    console.error('[views] subscribe bar', e && e.message);
    return '';
  }
}

function readerBar(ctx, item) {
  const { lang } = ctx;
  const back = R.postUrl(lang, item.slug);
  const flash = ctx.favFlash === 'ok' ? `<span class="fav-tip ok">${esc(t(lang, 'uc.fav_added'))}</span>`
    : ctx.favFlash === 'off' ? `<span class="fav-tip">${esc(t(lang, 'uc.fav_remove'))}</span>` : '';

  if (!ctx.me) {
    return `<div class="reader-bar" id="fav-bar">
  <a class="fav-btn" href="/login?back=${esc(encodeURIComponent(back))}">${esc(t(lang, 'post.login_cta'))}</a>
  <span class="reader-hint">${esc(t(lang, 'uc.guest_tip'))}</span>
</div>`;
  }

  return `<div class="reader-bar" id="fav-bar">
  <form class="fav-form" method="post" action="${esc(R.prefix(lang))}/my/favorite">
    <input type="hidden" name="content_id" value="${item.id}">
    <input type="hidden" name="back" value="${esc(back)}">
    <button class="fav-btn${ctx.fav ? ' on' : ''}" type="submit"
            aria-pressed="${ctx.fav ? 'true' : 'false'}">
      <svg viewBox="0 0 20 20" width="15" height="15" fill="${ctx.fav ? 'currentColor' : 'none'}"
           stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" aria-hidden="true">
        <path d="M5 3h10a1 1 0 0 1 1 1v13l-6-3.6L4 17V4a1 1 0 0 1 1-1z"/>
      </svg>
      ${esc(ctx.fav ? t(lang, 'post.fav_on') : t(lang, 'post.fav_off'))}
    </button>
  </form>
  ${flash}
  <a class="reader-link" href="${esc(R.prefix(lang) + '/my/notes')}">${esc(t(lang, 'uc.my_notes'))}</a>
  <a class="reader-link" href="${esc(R.prefix(lang) + '/my/favorites')}">${esc(t(lang, 'uc.my_fav'))}</a>
</div>`;
}

/* ── 词条信息卡（2026-12-01）──────────────────────────────────────────────
   老吕：「有很多内容都是薄内容，把这些做全」，参考 krzzjn.com：
   人物/战役词条先给"生卒、籍贯、职务、殉国"的事实行，再读正文。

   ★ **数据驱动**：读 fields 表的 fact_* 字段（db.factsOf）。
     没有这些字段的站（laolv / xuecha）返回空串，页面一个字节都不变 ——
     所以放在共用视图里是安全的，不需要按主题开关。
   ★ 空字段整行不渲染，不摆"—"占位。
   ──────────────────────────────────────────────────────────────────── */
/* 顺序按"读者最先想知道什么"排，不按字典序：
   · 先分人物/事件两条线 —— 人物看生卒籍贯，事件看时间地点
   · 用 life 或 birth 判定是人物；否则按事件排。
   ★ 别把 alias 排太前：别称是补充信息，摆在时间前面会把关键信息挤下去。 */
const FACT_ORDER_PERSON = ['life', 'birth', 'death', 'home', 'role', 'rank', 'unit', 'org',
  'battle', 'time', 'place', 'force', 'result', 'died', 'founded', 'alias', 'note'];
const FACT_ORDER_EVENT = ['time', 'place', 'org', 'unit', 'force', 'result', 'died',
  'founded', 'life', 'birth', 'death', 'home', 'role', 'rank', 'battle', 'alias', 'note'];
const FACT_LABEL = {
  life: '生卒', birth: '生年', death: '卒年', home: '籍贯', role: '主要职务',
  rank: '军衔', unit: '所属部队', org: '所属', battle: '参与战役', time: '时间',
  place: '地点', force: '兵力', result: '结果', died: '殉国', founded: '成立',
  alias: '别称', note: '备注',
};

function factCard(item) {
  const it = item || {};
  if (String(it.type || '') === 'page') return '';
  let f = {};
  try { f = D.factsOf(it.id) || {}; } catch (e) { return ''; }
  const isPerson = !!(f.life || f.birth || f.died || f.home);
  const ORDER = isPerson ? FACT_ORDER_PERSON : FACT_ORDER_EVENT;
  const keys = ORDER.filter(k => f[k]);
  for (const k of Object.keys(f)) if (!ORDER.includes(k) && f[k]) keys.push(k);
  if (!keys.length) return '';
  const rows = keys.map(k =>
    `<div class="kg-fact-r"><dt>${esc(FACT_LABEL[k] || k)}</dt><dd>${esc(f[k])}</dd></div>`).join('');
  return `<dl class="kg-fact">${rows}</dl>`;
}

function single(ctx) {
  /* ★ 主题覆盖优先（文章页）。没有 themes/<name>/views.js 时回退本实现，laolv 不变。 */
  const tv = themeView('single');
  if (tv) return tv(ctx);

  const { lang, item } = ctx;
  const html = md.render(item.content || '');
  const m = D.metasOf(item.id, lang);
  const nick = L.bloggerOf(lang).nick;

  const heads = [];
  const htmlDecorated = IMGDECO.decorate(html);
  const htmlWithIds = htmlDecorated.replace(/<(h2|h3)([^>]*)>([\s\S]*?)<\/\1>/g, (m0, tag, attrs, inner) => {
    const text = nmdText(inner);
    if (!text) return m0;                       // 空标题不给锚点
    const id = anchorId(text, heads.length);
    heads.push({ id, text, lv: tag === 'h3' ? 3 : 2 });
    const clean = attrs.replace(/\s+id="[^"]*"/g, '');
    return `<${tag}${clean} id="${id}">${inner}</${tag}>`;
  });

  /* ── 兜底：整段只有一个 <strong> 的段落，当作二级标题（2026-11-27）──
   *
   * 老站有一整批文章（如 a-guide-to-enjoying-tea…) 的小标题是这样写的：
   *   <p><strong>一：画面感。</strong></p>
   * 全文一个 h2/h3 都没有 → 目录是空的。老站也空，但读者确实是靠
   * 这九个粗体在长文里找位置的，没有目录就只能一路滚。
   *
   * 判定要**严**（宽松会把正文里随手加粗的词变成标题）：
   *   ① 整段只有一个 strong，前后没有别的文字
   *   ② 那个 strong 里没有块级标签（不是 <strong><p>…）
   *   ③ 长度 ≤ 40 字（标题不会更长）
   *   ④ 只在"一个 h2/h3 都没抓到"时才启用 —— 有真标题的文章
   *      不该被这些粗体行搅乱目录层级
   */
  const htmlFinal = (heads.length === 0)
    ? htmlWithIds.replace(/<p>\s*<strong>([^<]{1,40})<\/strong>\s*<\/p>/g, (m0, raw) => {
      const text = nmdText(raw);
      if (!text) return m0;
      const id = anchorId(text, heads.length);
      heads.push({ id, text, lv: 2 });
      return `<p class="doc-h" id="${id}"><strong>${raw}</strong></p>`;
    })
    : htmlWithIds;

  const tocItems = heads.map(h =>
    `<li class="toc-l${h.lv}"><a href="#${h.id}" data-toc="${h.id}">${esc(h.text)}</a></li>`).join('');

  /* 老站结构：<nav class="article-toc"><span class="toc-cap">目录</span><ul>…
     —— span 做小标题、ul 而非 ol（老站目录不带序号，序号本来就在正文里）。
     层级用 li.l3 / li.l4，与老站一致。 */
  /* ★★ 目录的 DOM 结构按版式分流（2026-11-27）：
     teadoc 用老站的 <nav class="article-toc"><span class="toc-cap"><ul>
     laolv 用 <nav class="toc"><div class="toc-title"><ol class="toc-list">
     —— 因为两个主题的 CSS 各自认一套类名。共用文件改一处，
     不该让另一个主题的目录掉样式（第一版就踩了：laolv 目录变成裸 ul）。 */
  const isDoc = require('./theme-css').layoutDir(D.opt('blog.layout', '') || 'laolv') === 'teadoc';
  const toc = heads.length
    ? (isDoc
      ? `<nav class="article-toc" aria-label="${esc(t(lang, 'post.toc'))}">
  <span class="toc-cap">${esc(t(lang, 'post.toc'))}</span>
  <ul>${tocItems}</ul>
</nav>`
      : `<nav class="toc" aria-label="${esc(t(lang, 'post.toc'))}">
  <div class="toc-title">${esc(t(lang, 'post.toc'))}</div>
  <ol class="toc-list">${tocItems}</ol>
</nav>`)
    : '';

  const tocMobile = heads.length >= 2
    ? `<details class="toc-m">
  <summary>${esc(t(lang, 'post.toc'))}<span class="toc-m-n">${heads.length}</span></summary>
  <ol class="toc-list">${tocItems}</ol>
</details>`
    : '';

  /**
   * 文章头部的元信息（2026-11-26 按版式分两套）。
   *
   * 老站 teadoc 的排列是**一行全给**：
   *   `2026年01月31日 · 学茶入门 · 约 3 分钟阅读 ¦ #学茶 #茶是什么 …`
   *   —— 日期、分类、阅读时长是同一行里的三个信息，标签接在后面。
   * 而 laolv 博客是：标题上方一行分类芯片，标题下一行"作者 · 日期 · 浏览数"，
   *   标签放到正文末尾。
   *
   * 两套都对，只是文档站把"这篇多久读完、属于哪一类、讲什么"
   * 一次性交代清楚，读者才好决定读不读。博客那套是"作者感"的表达。
   *
   * ★ 由版式决定（不是新加开关）：teadoc 版式 = 对齐老站，
   *   这正是这套版式存在的理由。laolv 版式一行代码都没变。
   */
  const isDocLayout = isDoc;
  const dtAttr = item.published_at ? T.bj(item.published_at).replace(' ', 'T') + '+08:00' : '';
  const mins = readMinutes(md.plain(html));

  /* ★ 每一项是一个 `.art-meta-item`，标签整体包在 `.art-meta-item.meta-tags` 里
     —— 老站就是这么分的（实测 meta 高 94：日期/分类/阅读各 26px 一行，
     标签块作为一个整体换行成两行 58px）。我上一版把标签平铺在 flex 容器里，
     它们散到各行去，meta 只有 61 高，跟老站差一整行。 */
  const meta = isDocLayout
    ? `<div class="art-meta">
  <span class="art-meta-item"><time datetime="${esc(dtAttr)}">${esc(fmtDatePad(lang, item.published_at))}</time></span>
  ${m.cats.length ? `<span class="dot">·</span><span class="art-meta-item">${m.cats.map(c =>
      `<a class="art-meta-c" href="${esc(R.metaUrl(lang, 'category', c.urlSlug))}">${esc(c.name)}</a>`).join(' ')}</span>` : ''}
  <span class="dot">·</span><span class="art-meta-item"><span class="art-meta-r">${esc(t(lang, 'post.read_min', { n: mins }) || ('约 ' + mins + ' 分钟阅读'))}</span></span>
  ${m.tags.length ? `<span class="dot">·</span><span class="art-meta-item meta-tags">${m.tags.map(x =>
      `<a class="art-meta-t" href="${esc(R.metaUrl(lang, 'tag', x.urlSlug))}">#${esc(x.name)}</a>`).join('')}</span>` : ''}
</div>`
    : `<div class="art-meta">
  <span class="art-meta-a">${esc(nick)}</span>
  <span class="dot">·</span>
  <time datetime="${esc(dtAttr)}">${esc(fmtDate(lang, item.published_at))}</time>
  ${item.views ? `<span class="dot">·</span><span class="art-meta-v">${item.views}</span>` : ''}
</div>`;

  /* 标签：文档站已经放进 meta 那一行了，正文末尾不再重复列一遍 */
  const tags = (!isDocLayout && m.tags.length)
    ? `<div class="art-tags"><span class="art-tags-k">${esc(t(lang, 'ui.tags_label'))}</span>${m.tags.map(x =>
      `<a class="tag" href="${esc(R.metaUrl(lang, 'tag', x.urlSlug))}">${esc(x.name)}</a>`).join('')}</div>`
    : '';

  const leftInner = L.sideLeftInner({
    ...ctx, sideType: 'post',
    curCatIds: m.cats.map(c => c.id),
  }, 'post');
  const rightInner = L.sideRightInner({ ...ctx, sideType: 'post' }, 'post');

  /**
   * 文内目录放哪一栏（2026-11-25）。
   *
   * 文档站（teadoc）的三栏是：左=全部文章索引、中=正文、右=目录+辅助。
   * 老站 teadoc 就是这么分的（aside.leftnav / main / aside.side）。
   * 而 laolv 博客是"左=目录+导航、中=正文、右=作者卡+最新"，目录在左。
   *
   * 两套都对，只是版式不同 —— 所以由 `theme.toc_side` 决定，**不设就是 left**，
   * laolv 的行为一点不变。
   *
   * ★ 辅助功能（收藏/笔记）跟着目录一起走：读者的动作是"看完这段、记一下"，
   *   它该在眼睛所在的那一栏；放在正文底下 3000 字之后没人会滚回去点。
   */
  /* ★ 与首页风格同一条道理：`toc_side` 未设时跟随版式。
     文档站目录在右（老站 aside.side），博客站目录在左。
     若显式落库，换版式后目录还留在原来那栏 —— 和首页 hero 那次是同一个病。 */
  const tocDefault = require('./theme-css').layoutDir(D.opt('blog.layout', '') || 'laolv') === 'teadoc' ? 'right' : 'left';
  const tocSide = String(D.opt('theme.toc_side', '') || tocDefault) === 'right' ? 'right' : 'left';

  /**
   * 上一篇 / 下一篇（2026-11-26，teadoc 对齐老站）。
   *
   * 文档是**一条路径**，不是一堆散篇 —— 读者看完这篇要能顺着往下走。
   * 老站的文章页底部就有一对 `← 上一篇 / 下一篇 →`。
   * 位置：正文后、收藏条前（读者读完的那一刻就在那儿）。
   * ★ 只在一个分类内前后串（理由见 db.adjacentOf）。
   * ★ 只有 teadoc 版式加这一块：laolv 博客是"时间流"，不是"教程路径"。
   */
  const adj = (isDoc && item.type === 'post') ? D.adjacentOf(item.id, lang) : { prev: null, next: null };
  const adjHtml = (adj.prev || adj.next)
    ? `<nav class="adjacent" aria-label="${esc(t(lang, 'post.toc'))}">
  ${adj.prev ? `<a class="adj-prev" href="${esc(R.postUrl(lang, adj.prev.slug))}"><b>${esc(t(lang, 'post.prev'))}</b><span>${esc(adj.prev.title)}</span></a>` : '<span class="adj-gap"></span>'}
  ${adj.next ? `<a class="adj-next" href="${esc(R.postUrl(lang, adj.next.slug))}"><b>${esc(t(lang, 'post.next'))}</b><span>${esc(adj.next.title)}</span></a>` : '<span class="adj-gap"></span>'}
</nav>`
    : '';
  const reader = item.type === 'page' ? '' : readerBar(ctx, item);

  /* ★★ 收藏/笔记（reader-bar）**永远在正文末尾**，不进右栏（2026-11-26 修正）。
     老站实测：右栏只有 `nav.article-toc` 一个东西；reader-bar 在 .article 里、
     宽 686（跟着正文走）。我上一版按"辅助功能放右栏"的想法把它挪走了，
     结果老站正文读完的那条操作带在我这儿跑到了 320 宽的边栏里。 */
  const rightHtml = [tocSide === 'right' ? toc : '', rightInner]
    .filter(Boolean).join('\n');
  const leftHtml = (tocSide === 'left' ? toc : '') + leftInner;

  const commentsHtml = (() => {
    const paraN = (htmlWithIds.match(/<p[\s>]/g) || []).length;
    try {
      return COMMENTS.section({
        lang, item, me: ctx.me || null,
        flash: ctx.flash || '', paraN,
        cpage: ctx.cpage || 1,
        ipHash: ctx.ipHash || '',
        back: ctx.back || R.postUrl(lang, item.slug),
      });
    } catch (e) {
      console.error('[views] comments', e && e.message);
      return '';     // 评论区出问题不能连累整篇文章
    }
  })();

  /**
   * 独立页（page）的顶部介绍区（2026-11-25）。
   *
   * 「老吕是谁 / 做这个网站的初衷 / 隐私政策」这类页面是站的门面 ——
   * 读者第一次来会点它们，但正文第一句往往是"我是老吕，是个普通的油腻大叔"，
   * 直接甩正文会让人先愣一下：这是哪、这页讲什么。
   *
   * 所以在这类页面顶部给一段**说明白的引言**：这页是什么、谁写的、为什么写。
   *
   * ★ 只对 type=page 生效，文章（post）不加 —— 文章的头部已经是
   *   分类 + 标题 + 作者 + 时间，再叠一层介绍就是噪音。
   * ★ 配置：`page.intro_<slug>`，没配就不出现（不从 description 兜底：
   *   description 是给搜索引擎的一句话摘要，措辞和"给读者看的引言"不是一回事）。
   */
  const intro = item.type === 'page'
    ? (() => {
      const raw = String(D.optL('page.intro_' + item.slug, lang) || D.opt('page.intro_' + item.slug, '') || '').trim();
      if (!raw) return '';
      /* 空行分段。纯文本 + esc：后台是手填的地方，不在这里开 HTML 口子。 */
      const paras = raw.split(/\n{2,}/).map(s => s.trim()).filter(Boolean)
        .map(s => `<p>${esc(s).replace(/\n/g, '<br>')}</p>`).join('');
      return `<div class="art-intro">${paras}</div>`;
    })()
    : '';

  const body = `<div class="article-wrap${rightHtml ? ' with-r' : ''}">
  <aside class="side side-l">
    ${leftHtml}
  </aside>
  <article class="article">
    <div class="article-inner">
      <header class="art-head">
        ${(!isDocLayout && m.cats.length) ? `<div class="art-cats">${m.cats.map(c =>
          `<a class="chip" href="${esc(R.metaUrl(lang, 'category', c.urlSlug))}">${esc(c.name)}</a>`).join('')}</div>` : ''}
        <h1>${esc(item.title)}</h1>
        ${meta}
      </header>
      ${factCard(item)}
      ${intro}
      ${tocMobile}
      <div class="article-content">${htmlFinal}</div>
      ${blogSlot({ ...item, content: htmlFinal, lang }, 'blog:after')}
      ${adjHtml}
      ${tags}
      ${reader}
      ${subBar(ctx, lang, item)}
      ${commentsHtml}
    </div>
  </article>
  ${rightHtml ? `<aside class="article-side side">${rightHtml}${blogSlot({ ...item, content: htmlFinal, lang }, 'blog:single')}</aside>` : blogSlot({ ...item, content: htmlFinal, lang }, 'blog:single')}
</div>`;

  /* 四件套工具栏：只挂在 teadoc 版式（laolv 版式有自己的页脚配色条，
     再叠一个浮动工具栏就重复了）。 */
  const bodyWithTools = isDocLayout ? body + L.readingTools(lang) : body;

  return {
    body: bodyWithTools,
    title: item.title,
    desc: item.excerpt || item.description || md.plain(html).slice(0, 150),
    isPost: true,
    pageType: item.type === 'page' ? 'page' : 'post',
    noSide: true,   // 文章页用自己的目录列，不要通用侧栏
    ogImage: firstImage(item.content),
    canonical: ctx.origin + R.postUrl(lang, item.slug),
  };
}

function anchorId(text, i) {
  const s = String(text || '')
    .trim()
    .toLowerCase()
    .replace(/[\s\u3000]+/g, '-')
    .replace(/[!-/:-@[-`{-~。，、【】（）《》？！：；""'']/g, '')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');
  // 空标题（纯符号）兜底成 h2-N，保证目录链接一定能跳
  return s || 'h2-' + (i + 1);
}

/** h2 里的 HTML 去标签，用于目录文字 */
function nmdText(s) {
  return String(s).replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#0?39;/g, "'").trim();
}

/** 正文第一张图（做 og:image） */
function firstImage(src) {
  const m = /!\[[^\]]*\]\(([^)\s]+)/.exec(String(src || ''));
  return m ? m[1] : '';
}

/** 分类/标签列表页 */
function metaList(ctx) {
  /* ★ 主题覆盖优先（单标签 / 单分类）。没有 themes/<name>/views.js 时回退本实现，laolv 不变。 */
  const tv = themeView('metaList');
  if (tv) return tv(ctx);

  const { lang, meta, type, page } = ctx;
  const name = D.metaName(meta, lang);
  const d = D.listByMeta(meta.id, lang, page);
  const key = type === 'tag' ? 'tt.tag' : 'tt.category';
  const title = t(lang, key).replace('%s', name);
  const base = R.metaUrl(lang, type, D.metaSlug(meta, lang));

  /**
   * 单个标签 / 单个分类的文章列表（2026-11-27 第四次修正）
   *
   * ★★ 老站这一页**没有可见标题区** —— 直接就是卡片列表。
   *   我原来有个 `page-head`（h1「标签：学茶」+「18 篇文章」），占 94px，
   *   把首屏的第一张卡片挤到 185px 以下（老站是 91px）。
   *   老吕一句"丑很多"，量下来第一屏的内容位置就差这么多。
   *
   * ★ 但 h1 不能真删：
   *   ① 规范审计要求每页有 h1（SEO 与读屏都要靠它）
   *   ② 读者从搜索结果点进来，需要知道"我在哪个标签"
   *   解法：留 h1 但做成 **sr-only（视觉隐藏）** —— 读屏和爬虫读得到，
   *   视觉上与老站一致。这是无障碍里的标准做法，不是回避。
   *   当前位置信息读者还能从左栏的**当前标签高亮**看到（curMeta）。
   */
  const head = `<h1 class="sr-only">${esc(title)}</h1>`;
  if (!d.rows.length) return { body: `<div class="page-head"><h1>${esc(title)}</h1></div>` + L.empty(lang, t(lang, 'list.empty'), t(lang, 'list.empty_alt')), title };

  /* ★ 每条都要带自己的分类 chip（老站每条都有「高阶学习」这种小标签）。
     原来这里传的是 `[]` —— 空数组 → postItem 里的 chip 永远渲染不出来，
     于是列表页每一条只剩"序号 + 标题"，读者看不出这篇属于哪一级。
     逐条查一次 metasOf（10 条 × 一次本地查询，可接受）。 */
  const items = d.rows.map((r, i) => {
    let cats = [];
    try { cats = D.metasOf(r.id, lang).cats || []; } catch (e) { cats = []; }
    return postItem(lang, r, (page - 1) * d.perPage + i + 1, cats);
  }).join('\n');
  const out2 = {
    body: head + `<div class="posts">${items}</div>` + pager(lang, base, d.page, d.pages),
    title, sideType: type, canonical: ctx.origin + base,
    // 当前所在分类/标签：左栏列表里对应的那一项要静止态高亮（不靠 hover 才看得出来）
    curMeta: { type, id: meta.id },
  };
  /* 频道站：单个分类/标签页的左栏=分类目录（当前项高亮），右栏=本类规模 */
  try {
    const KM = require('./kg-side-meta');
    const side = KM.forMeta(D, (k) => t(lang, k), { type, meta });
    if (side) { out2.sideLeftHtml = side.left; out2.sideRightHtml = side.right; }
  } catch (e) { /* 侧栏失败不影响正文 */ }
  return out2;
}

/** 分类索引 / 标签索引 */
/**
 * 分类索引 / 标签索引
 *
 * 分类索引页的版式（老吕 2026-11-22 定）：**上下排列的三栏**。
 *   每一栏 = 一个分类：标题 + 该分类最近 N 篇（默认 10）+「更多」链接。
 *   为什么不做成"三列并排"：分类名长短不一、文章标题更长，
 *   并排三列会让每列只剩 250px，中文标题两三个字就折行。
 *   上下排列时每一栏都是满宽，标题一行放得下，读者顺着往下一路扫完。
 *   这正是原站（Typecho 老主题）分类页的思路：先看分类，再进分类。
 */
function metaIndex(ctx) {
  /* ★ 主题覆盖优先（见文件头「主题视图层」）。teadoc 有自己的一套索引页
     （meta-index / meta-chip），laolv 用下面这份（tags / tag + cat-index）。
     两边**各自独立**，改一个不可能影响另一个。 */
  const tv = themeView('metaIndex');
  if (tv) return tv(ctx);

  const { lang, type } = ctx;
  const isTag = type === 'tag';
  const rows = isTag ? D.allTags(lang) : D.categories(lang).filter(c => c.cnt > 0);
  const title = t(lang, isTag ? 'nav.tags' : 'nav.category');
  const head = `<div class="page-head"><h1>${esc(title)}</h1><p>${rows.length} ${esc(t(lang, isTag ? 'ui.tag_unit' : 'ui.cat_unit'))}</p></div>`;
  if (!rows.length) return { body: head + L.empty(lang, t(lang, 'list.empty')), title };

  // 每栏最多显示的篇数：后台可改（theme.options.cat_index_n），默认 10
  const N = D.num('theme.options.cat_index_n', 10) || 10;

  const body = isTag
    ? tagCloud(lang, rows)
    : rows.map(c => {
      const top = D.topByMeta(c.id, lang, N);
      const more = c.cnt > top.length;
      const list = top.map(r => `<li><a href="${esc(R.postUrl(lang, r.slug))}">
      <span class="ci-t">${esc(r.title)}</span>
      <time class="ci-d" datetime="${esc(r.published_at ? T.bj(r.published_at).replace(' ', 'T') + '+08:00' : '')}">${esc(fmtDate(lang, r.published_at))}</time>
    </a></li>`).join('');
      const base = R.metaUrl(lang, 'category', c.urlSlug);
      return `<section class="cat-sec">
  <div class="cat-sec-head">
    <h2 class="cat-sec-n"><a href="${esc(base)}">${esc(c.name)}</a></h2>
    <span class="cat-sec-c">${c.cnt} ${esc(t(lang, 'ui.posts_unit'))}</span>
    ${more ? `<a class="cat-sec-more" href="${esc(base)}">${esc(t(lang, 'ui.more'))} <span aria-hidden="true">→</span></a>` : ''}
  </div>
  <ol class="cat-sec-list">${list}</ol>
</section>`;
    }).join('');

  /* 频道站：分类/标签索引换成「史料频道」侧栏（左栏=目录，右栏=规模+换读法）。
     其它站保持原样 —— 这是专题频道特性，不改七站共用的博客侧栏。 */
  const out = { body: head + `<div class="cat-index">${body}</div>`, title, sideType: isTag ? 'tag' : 'category', canonical: ctx.origin + R.prefix(lang) + '/' + (isTag ? 'tag' : 'category') + '/' };
  try {
    const KM = require('./kg-side-meta');
    const side = KM.forMeta(D, (k) => t(lang, k), { type, meta: null });
    if (side) { out.sideLeftHtml = side.left; out.sideRightHtml = side.right; }
  } catch (e) { /* 侧栏失败不影响正文 */ }
  return out;
}

/**
 * 标签云（`/tag/`）—— 2026-11-30
 *
 * ★★ 为什么改：抗战记忆有 3,447 个标签，原来一个 `<a>` 接一个平铺，
 *   页面高 16,326px（十六屏），读者打开只看到一片药丸，找不到东西。
 *   这不是样式问题，是**信息架构**问题。
 *
 * 做法：按篇数分档 + `<details>` 折叠。
 *   · ≥20 篇「常读」默认展开 —— 这是读者真会点的那些
 *   · 其余三档默认收起，但**内容全在 HTML 里**（details 是原生元素，
 *     关掉 JS 也能展开；爬虫照样抓得到全部链接）
 *   · 少于 120 个标签的站**完全按原样平铺** —— 小站不需要折叠，
 *     多一层交互只是噪音（laolv.org 等站行为一点都不变）
 */
function tagCloud(lang, rows) {
  const chip = (x) => `<a class="tag n${Math.min(5, Math.max(2, Math.ceil(x.cnt / Math.max(1, rows[0].cnt) * 5)))}" href="${esc(R.metaUrl(lang, 'tag', x.urlSlug))}">${esc(x.name)} <span class="tag-n">${x.cnt}</span></a>`;
  if (rows.length <= 120) {
    return `<div class="tags tags-page">${rows.map(chip).join('')}</div>`;
  }
  const tiers = [
    { key: 'hot', min: 20, label: '常读', open: true },
    { key: 'mid', min: 8, max: 19, label: '较常见', open: false },
    { key: 'low', min: 3, max: 7, label: '少见', open: false },
    { key: 'one', min: 1, max: 2, label: '仅一两篇', open: false },
  ];
  const groups = tiers.map(t => ({
    ...t,
    items: rows.filter(x => x.cnt >= t.min && (t.max === undefined || x.cnt <= t.max)),
  })).filter(g => g.items.length);

  /* 所有标签都在折叠体里 —— 没有"只渲染一部分"的取巧，
     否则站内链接会丢，SEO 与"全站可达"都会退步。 */
  return `<div class="tag-tiers">${groups.map(g => `<details class="tag-tier"${g.open ? ' open' : ''}>
  <summary class="tag-tier-h"><span class="tag-tier-t">${esc(g.label)}</span><span class="tag-tier-n">${g.items.length} 个</span></summary>
  <div class="tags tags-page">${g.items.map(chip).join('')}</div>
</details>`).join('')}</div>`;
}

/**
 * 网站地图（HTML 版，`/sitemap`）
 *
 * ★ 为什么要有这一页（2026-11-23）
 *   原来 `/sitemap.xml` 挂了一份 sitemap.xsl，浏览器打开时现场把 XML 渲染成表格 ——
 *   "一个 URL 两用"。但 Chrome / Edge 会把"使用 XSLT"当成可疑特性，
 *   在地址栏弹「此网站使用 XSLT」的警告。读者点页脚的"网站地图"却看到安全警告，
 *   这是自己给自己扣分，必须去掉。
 *   于是拆成两个地址：XML 只给爬虫（零样式引用），读者看这一页。
 *
 * ★ 这一页该有什么（HTML sitemap 的用处是"内部链接 + 一眼看清全站"）
 *   ① 主要入口（首页/分类/标签/归档/独立页面/友链）
 *   ② 分类（带篇数）、其他语言、订阅与数据
 *   ③ **全部文章按年分组** —— 这是最实的一块：站内每篇文章都从这里有一条内链，
 *      搜索引擎靠它抓全站，读者靠它"按时间扫一遍"。
 *   ④ 全部标签 —— 398 个也要列，地图的价值就在于全。
 *   全部服务端渲染，禁用 JS 也能看全。
 */
function sitemapPage(ctx) {
  /* ★ 主题覆盖优先（地图页）。没有 themes/<name>/views.js 时回退本实现，laolv 不变。 */
  const tv = themeView('sitemapPage');
  if (tv) return tv(ctx);

  const { lang, origin } = ctx;
  const p = R.prefix(lang);

  // perPage 给一个够大的值：要的是"全部"，不是分页
  const posts = D.listPosts(lang, 1, { perPage: 100000 }).rows;
  const cats = D.categories(lang).filter(c => c.cnt > 0);
  const tags = D.allTags(lang);
  const pages = D.open().prepare(`SELECT title, slug FROM contents
    WHERE ${D.PUB()} AND type='page' ORDER BY "order", id`).all();
  const langs = D.languages();

  const title = t(lang, 'ft.sitemap');
  const link = (href, text) => `<a href="${esc(href)}">${esc(text)}</a>`;

  const sec = (h, inner) => `<section class="sm-sec"><h2 class="sm-h">${esc(h)}</h2>${inner}</section>`;

  // ── ① 主要入口 ──
  const mainList = `<ul class="sm-l">
  <li>${link(p + '/', t(lang, 'nav.home'))}</li>
  <li>${link(p + '/category/', t(lang, 'nav.category'))}</li>
  <li>${link(p + '/tag/', t(lang, 'nav.tags'))}</li>
  <li>${link(p + '/archives/', t(lang, 'nav.archive'))}</li>
  ${pages.length ? `<li>${link(p + '/pages/', t(lang, 'tt.pages'))}</li>` : ''}
  <li>${link(p + '/links', t(lang, 'lk.title'))}</li>
  <li>${link(p + '/search', t(lang, 'nav.search'))}</li>
</ul>`;

  // ── ② 分类（带篇数）──
  const catsList = cats.length
    ? `<ul class="sm-l sm-l-num">${cats.map(c =>
      `<li>${link(R.metaUrl(lang, 'category', c.urlSlug), c.name)} <span class="sm-n">${c.cnt}</span></li>`).join('')}</ul>`
    : `<p class="sm-none">${esc(t(lang, 'list.empty'))}</p>`;

  // ── ③ 其他语言（当前语言不列）──
  const otherLangs = langs.filter(l => l !== lang);
  const langList = otherLangs.length
    ? `<ul class="sm-l">${otherLangs.map(l =>
      `<li>${link(R.prefix(l) + '/sitemap', langName(l))}</li>`).join('')}</ul>`
    : `<p class="sm-none">${esc(t(lang, 'list.empty'))}</p>`;

  // ── ④ 订阅与数据 ──
  const feedList = `<ul class="sm-l">
  <li>${link(p + '/feed', 'RSS')}</li>
  <li>${link('/sitemap.xml', 'sitemap.xml')}</li>
  <li>${link('/robots.txt', 'robots.txt')}</li>
</ul>
<p class="sm-note">${esc(t(lang, 'sm.xml_note'))}</p>`;

  const head = `<div class="page-head"><h1>${esc(title)}</h1>
  <p>${esc(fmtN(t(lang, 'sm.sub'), [posts.length, cats.length, tags.length]))}</p></div>`;
  const top = `<div class="sm-top">
  ${sec(t(lang, 'sm.main'), mainList)}
  ${sec(t(lang, 'nav.category'), catsList)}
  ${sec(t(lang, 'sm.langs'), langList)}
  ${sec(t(lang, 'sm.feeds'), feedList)}
</div>`;

  // ── ⑤ 全部文章（按年，倒序）──
  const byYear = new Map();
  for (const r of posts) {
    const y = String(r.published_at || '').slice(0, 4) || '—';
    if (!byYear.has(y)) byYear.set(y, []);
    byYear.get(y).push(r);
  }
  const years = [...byYear.entries()].sort((a, b) => String(b[0]).localeCompare(String(a[0])));
  const yearsHtml = years.map(([y, list]) => {
    const items = list.map(r => {
      const md = String(r.published_at || '').slice(5, 10);
      return `<li>${link(R.postUrl(lang, r.slug), r.title)}${md ? `<time datetime="${esc(r.published_at ? T.bj(r.published_at).replace(' ', 'T') + '+08:00' : '')}">${esc(md)}</time>` : ''}</li>`;
    }).join('');
    return `<div class="sm-y">
  <h3 class="sm-y-h">${link(R.prefix(lang) + '/archives/' + y + '/', y)}<span>${list.length}</span></h3>
  <ul class="sm-y-l">${items}</ul>
</div>`;
  }).join('');

  const all = posts.length
    ? `<section class="sm-sec sm-all">
  <h2 class="sm-h">${esc(t(lang, 'sm.posts'))}<span class="sm-h-n">${posts.length}</span></h2>
  <div class="sm-years">${yearsHtml}</div>
</section>`
    : '';

  // ── ⑥ 全部标签 ──
  const tagSec = tags.length
    ? `<section class="sm-sec sm-tags">
  <h2 class="sm-h">${esc(t(lang, 'nav.tags'))}<span class="sm-h-n">${tags.length}</span></h2>
  <div class="tags">${tags.map(x =>
      `<a class="tag" href="${esc(R.metaUrl(lang, 'tag', x.urlSlug))}">${esc(x.name)}</a>`).join('')}</div>
</section>`
    : '';

  const counts = [posts.length, cats.length, tags.length];

  return {
    body: head + top + all + tagSec,
    title,
    desc: fmtN(t(lang, 'sm.sub'), counts),
    canonical: origin + p + '/sitemap',
  };
}

/** 归档总览 */
/**
 * 归档总览：年 → 月份网格
 *
 * 之前是一串裸 <h2> + 每行「2026-08 ……… 3」，在 827px 的中栏里
 * 数字被 margin-left:auto 顶到最右，中间整片空白，看着就是"没做完"。
 *
 * 现在按年分组，每年下面是一个月份卡片网格：
 *   · 月份 + 篇数是信息，放在一起（不是两头分开）
 *   · 每张卡带一条按篇数归一化的细条 —— 一年的写作节奏一眼可见，
 *     这是真信息，不是装饰
 *   · 网格 auto-fill，宽屏一行 6 个、手机一行 3 个，不留空白
 */
/* ★ 月份/年份的 Intl 格式化已随归档视图迁到 themes/teadoc/views.js。
   这里原来有一份，archivesOverview 不用它就成死代码了（2026-11-27 清理）。 */

/**
 * 博客集首页（2026-12-04，`blog.chake.org` 专用）
 * ---------------------------------------------------------------------------
 * 这是**全站唯一跨租户读内容**的页面：把 N 个子域博客的最近更新混在一起，
 * 再加上博客目录。其余所有页面都只读"当前子域"那一个博客。
 *
 * ★ 为什么不做主题覆盖（themeView）：聚合页不属于任何一个博客，
 *   它是平台的目录页。主题覆盖是"某个博客想换样式"的机制，
 *   套在这里会让 A 博客的主题决定全站目录长什么样。
 *
 * ★ 链接必须是**绝对地址**（带子域）：这里是唯一一处"A 的页面链到 B"，
 *   相对地址会把读者留在 blog.chake.org 上，点了发现还是聚合页。
 */
function blogIndex(ctx, opt) {
  const o = opt || {};
  const { lang } = ctx;
  const BH = require('./blog-host');
  const base = BH.baseDomain();
  const rows = BH.listBlogs(500);
  const blogs = rows.filter(b => Number(b.id) > 1 || Number(b.posts) > 0);
  const tenants = blogs.filter(b => b.subdomain);
  /* 聚合页只有茶客这种「一个主域 N 个子域博客」的站才有，语言实际只有 zh；
     但文案仍走 i18n，别在这里写死中文（其它站将来开多租户就得返工）。 */
  const UNIT = t(lang, 'ui.posts_unit');
  const totalPosts = tenants.reduce((s, b) => s + (Number(b.posts) || 0), 0);

  const head = `<div class="page-head"><h1>${esc(L.siteName(lang))}</h1>
    <p>${tenants.length} ${esc(t(lang, 'ui.blogs'))} · ${totalPosts} ${esc(UNIT)}</p></div>`;

  const blogCards = tenants.map(b => {
    const url = 'https://' + b.subdomain + '.' + base + '/';
    return `<article class="post">
  <h2><a href="${esc(url)}">${esc(b.title || b.subdomain)}</a></h2>
  ${b.desc ? `<p class="post-excerpt">${esc(b.desc)}</p>` : ''}
  <div class="post-meta"><span>${esc(b.subdomain)}.${esc(base)}</span>
    <span class="dot">·</span><span>${Number(b.posts) || 0} ${esc(UNIT)}</span></div>
</article>`;
  }).join('\n');

  const recent = BH.recentAcrossBlogs(30).map(r => {
    /* 1 号博客（主站）在聚合页上不出现：它的地址不是子域，链回去会打架 */
    if (!r.sub) return '';
    /* ★ 详情页地址**必须**走 R.postUrl()（真源 lib/route.js）。
       原来这里手拼 `/article/<slug>` —— 路由里根本没有这一段，
       于是聚合页每一篇文章点进去都是 404，而页面自己 200、不报错。
       这就是「同一个地址在多处拼」的老坑（见 MEMORY：统一 detailPath）。 */
    const url = 'https://' + r.sub + '.' + base + R.postUrl(lang, r.slug);
    return `<article class="post">
  <div class="post-top"><span class="post-no">${esc(r.sub)}</span></div>
  <h2><a href="${esc(url)}">${esc(r.title)}</a></h2>
  ${r.excerpt ? `<p class="post-excerpt">${esc(r.excerpt)}</p>` : ''}
  <div class="post-meta"><span>${esc(fmtDate(lang, r.published_at))}</span></div>
</article>`;
  }).filter(Boolean).join('\n');

  const body = head
    + (blogCards ? `<h2 class="page-head">${esc(t(lang, 'ui.blogs'))}</h2><div class="posts">${blogCards}</div>` : '')
    + (recent ? `<h2 class="page-head">${esc(t(lang, 'tt.latest'))}</h2><div class="posts">${recent}</div>` : '')
    + (!blogCards && !recent ? L.empty(lang, t(lang, 'list.empty'), t(lang, 'list.empty_alt')) : '');

  /* ★ canonical 可被调用方覆盖（2026-12-04）：同一份内容现在出现在两个地址上 ——
     推介页的「全部文章」落在 `/latest`。两处都写 `/` 就是自己声明自己是重复页。 */
  return { body, title: '', pageType: 'blog-index', canonical: ctx.origin + (o.canonical || '/') };
}

function archivesOverview(ctx) {
  /* ★ 主题覆盖优先：teadoc 的归档页是「清单 + 行内分布条」（arch-row），
     laolv 是「年 → 月份网格卡」（arch-grid）。两套 DOM 各自在主题视图文件里。 */
  const tv = themeView('archivesOverview');
  if (tv) return tv(ctx);

  /* ── 基准主题 laolv ── */
  const { lang } = ctx;
  const ms = D.archiveMonths();
  const title = t(lang, 'tt.arch');
  if (!ms.length) return { body: L.empty(lang, t(lang, 'list.empty')), title };

  const byYear = new Map();
  for (const r of ms) {
    if (!byYear.has(r.y)) byYear.set(r.y, []);
    byYear.get(r.y).push(r);
  }
  const MON = t(lang, 'ui.month_fmt') || '%s';
  const UNIT = t(lang, 'ui.posts_unit');

  const html = [...byYear.entries()].map(([y, list]) => {
    const total = list.reduce((a, x) => a + x.n, 0);
    // 条宽按**本年内**的最大值归一化：看的是"这一年哪几个月在写"，
    // 跨年归一化会让早年高产月把近年所有条都压成 6%（实测就是这样）
    const maxN = Math.max(...list.map(r => r.n)) || 1;
    // 月份按 1~12 排（archiveMonths 是倒序的，网格里要正序才符合日历直觉）
    const sorted = list.slice().sort((a, b) => a.m - b.m);
    const cells = sorted.map(r => {
      const w = Math.max(6, Math.round(r.n / maxN * 100));
      return `<a class="arch-m" href="${esc(R.prefix(lang) + '/archives/' + r.y + '/' + r.m + '/')}">
  <span class="arch-m-t">${esc(String(MON).replace('%s', String(r.m)))}</span>
  <span class="arch-m-n">${r.n}</span>
  <span class="arch-m-bar" style="width:${w}%"></span>
</a>`;
    }).join('');

    return `<section class="arch-y">
  <div class="arch-y-head">
    <a class="arch-y-n" href="${esc(R.prefix(lang) + '/archives/' + y + '/')}">${y}</a>
    <span class="arch-y-c">${total} ${esc(UNIT)}</span>
  </div>
  <div class="arch-grid">${cells}</div>
</section>`;
  });

  /**
   * 年份多的时候按年代折叠（2026-11-30）
   *
   * ★ 为什么：抗战记忆有 61 个年份（1872–2026 零星分布），平铺 61 × 12 个格子
   *   = 10,135px（十屏）。读者想看 1937 年，得先滚过十几个无关年代。
   *   这不是"内容多"，是"没有分组"。
   * ★ 少于 16 个年份就**原样平铺** —— 小站的归档页本来一屏就够，
   *   多一层折叠只是噪音（laolv.org 等站行为完全不变）。
   * ★ 用 <details>：关掉 JS 也能展开，爬虫照样抓得到全部年份链接。
   */
  const list = [...byYear.keys()];
  const fold = list.length > 15;
  let bodyHtml;
  if (!fold) {
    bodyHtml = `<div class="arch-wrap">${html.join('')}</div>`;
  } else {
    const decades = new Map();
    for (let i = 0; i < byYear.size; i++) {
      const y = [...byYear.keys()][i];
      const dec = Math.floor(Number(y) / 10) * 10;
      if (!decades.has(dec)) decades.set(dec, []);
      decades.get(dec).push(html[i]);
    }
    /**
     * 默认展开哪个年代（2026-11-30 老吕：「archives，这个默认打开 40 年代」）。
     *
     * ★ 不能用"条目最多的年代"：实测 2020s 有 3,065 条、1940s 只有 1,114 条 ——
     *   因为大量条目的年份记的是发布时间而不是史实年份，按条数算会永远落在近几年。
     *   也不能用"最新年代"，那等于把归档当首页用。
     * 正确做法：站点自己声明要展开哪一段（选项 blog.archives_decade），
     *   没配才回落"条目最多的年代"。规则对任何站都成立，不必为某个站写死。
     */
    const decTotal = new Map();
    for (const [y, list] of byYear) {
      const dec = Math.floor(Number(y) / 10) * 10;
      decTotal.set(dec, (decTotal.get(dec) || 0) + list.reduce((acc, x) => acc + x.n, 0));
    }
    const wanted = Number(String(D.opt('blog.archives_decade', '') || '').trim());
    let newest = Math.max(...decades.keys());
    if (decTotal.has(wanted)) {
      newest = wanted;
    } else {
      let bestN = -1;
      for (const [dec, n] of decTotal) if (n > bestN) { bestN = n; newest = dec; }
    }
    bodyHtml = `<div class="arch-wrap arch-decades">${[...decades.entries()]
      .sort((a, b) => b[0] - a[0])
      .map(([dec, parts]) => {
        const yCount = byYear.size && [...byYear.keys()].filter(y => Math.floor(Number(y) / 10) * 10 === dec).length;
        const n = [...byYear.entries()]
          .filter(([y]) => Math.floor(Number(y) / 10) * 10 === dec)
          .reduce((a, [, l]) => a + l.reduce((s, x) => s + x.n, 0), 0);
        return `<details class="arch-dec"${dec === newest ? ' open' : ''}>
  <summary class="arch-dec-h"><span class="arch-dec-t">${dec} 年代</span><span class="arch-dec-n">${yCount} 年 · ${n} ${esc(t(lang, 'ui.posts_unit'))}</span></summary>
  <div class="arch-dec-b">${parts.join('')}</div>
</details>`;
      }).join('')}</div>`;
  }

  return {
    body: `<div class="page-head"><h1>${esc(title)}</h1><p>${byYear.size} ${esc(t(lang, 'ui.years'))} · ${ms.length} ${esc(t(lang, 'ui.months_total'))}</p></div>`
      + bodyHtml,
    title, sideType: 'archives',
    canonical: ctx.origin + R.prefix(lang) + '/archives/',
  };
}

/** 某年/某月的列表 */
function archivesList(ctx) {
  /* ★ 主题覆盖优先（某年某月）。没有 themes/<name>/views.js 时回退本实现，laolv 不变。 */
  const tv = themeView('archivesList');
  if (tv) return tv(ctx);

  const { lang, year, month, page } = ctx;
  const d = D.listByArchive(year, month, lang, page);
  const label = month ? `${year}-${String(month).padStart(2, '0')}` : String(year);
  const title = t(lang, 'tt.arch_of').replace('%s', label);
  const base = R.prefix(lang) + '/archives/' + year + '/' + (month ? month + '/' : '');
  const head = `<div class="page-head"><h1>${esc(title)}</h1><p>${esc(tn(lang, 'ui.articles_n', d.total))}</p></div>`;
  if (!d.rows.length) return { body: head + L.empty(lang, t(lang, 'list.empty')), title };

  const items = d.rows.map((r, i) => {
    let cats = [];
    try { cats = D.metasOf(r.id, lang).cats || []; } catch (e) { cats = []; }
    return postItem(lang, r, (page - 1) * d.perPage + i + 1, cats);
  }).join('\n');
  return { body: head + `<div class="posts">${items}</div>` + pager(lang, base, d.page, d.pages), title, sideType: 'archives' };
}

/** 搜索 */
function search(ctx) {
  /* ★ 主题覆盖优先（搜索）。没有 themes/<name>/views.js 时回退本实现，laolv 不变。 */
  const tv = themeView('search');
  if (tv) return tv(ctx);

  const { lang, q, page } = ctx;
  const d = D.search(q, lang, page, { exclude: ctx.exclude });
  const title = t(lang, 'sr.title');
  /**
   * 搜索页（2026-11-27 第四次修正）
   *
   * ★★ 老吕：「搜索不需要切换到其他频道」。
   *   我把 CH.searchTabs 挂在了搜索框下面，一排「全部 / 博客 / 博客集 / 论坛 / 源码」。
   *   那是**跨站聚合**的思路，而本站在架构上就不做跨站聚合（铁律 4：
   *   每站自己内置 /search，不做跨站聚合）。挂一排指向别的域名的"频道"，
   *   读者点过去会以为搜索范围变了 —— 其实只是换了个站点。
   *   去掉。
   *
   * ★ 同时照老站重做搜索头：
   *     div.search-page > div.sr-head（h1 + span）
   *     form.sr-search（放大镜按钮在左 + input + 「Ctrl K」提示）
   *     p.sr-result-note（关键词「x」共 N 条结果）
   *   我原来是 page-head + 一个只有 input 的表单（连提交按钮都没有）。
   */
  const ch = ctx.ch === 'all' ? 'all' : 'blog';
  const srHead = `<div class="sr-head"><h1>${esc(title)}</h1><span class="sr-sub">${esc(t(lang, 'sr.sub'))}</span></div>`;
  /* ★ 占位文案（2026-11-30）：原来直接取 ui.json 的 sr.ph，而那份是学茶网写的
     「输入关键词，如：普洱茶、白茶、DeepSeek…」—— 抗战记忆的搜索框里出现茶关键词
     是硬伤。现在站点可用 site.search_ph 覆盖，没配就用通用文案。 */
  const srPh = String(D.opt('site.search_ph', '') || '').trim() || t(lang, 'sr.ph');
  const form = `<form class="sr-search" action="${esc(R.prefix(lang) + '/search')}" method="get" role="search">
  <button type="submit" class="sr-ic" aria-label="${esc(t(lang, 'sr.title'))}"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7"></circle><path d="M21 21l-4.3-4.3"></path></svg></button>
  <input id="srQ" type="search" name="q" value="${esc(q)}" placeholder="${esc(srPh)}" autocomplete="off" aria-label="${esc(t(lang, 'sr.title'))}">
  <span class="search-kbd" aria-hidden="true">Ctrl K</span>
</form>`;

  // 分词提示：只在查询里有多个词时出现一次（不是每条结果都念一遍）
  const terms = d.terms || { phrases: [], grams: [] };
  const termHint = terms.phrases.length > 1
    ? `<p class="sr-terms">${esc(t(lang, 'sr.split'))}`
      + terms.phrases.map(w => `<span class="sr-term">${esc(w)}</span>`).join('')
      + `</p>`
    : '';

  const head = `<div class="search-page">${srHead}${form}${termHint}`;

  // 「全部」模式：博客结果照常出，下面再挂一块其它频道的结果。
  // 取不到（论坛挂了 / 超时）就只是不显示这一块 —— 不能因为邻居站点没响应，
  // 把博客自己的搜索结果也变成错误页。
  const other = (ch === 'all' && ctx.remoteSearch && ctx.remoteSearch.ok)
    ? otherChannelBlock(lang, q, ctx.remoteSearch) : '';

  if (!q) {
    return { body: head + L.empty(lang, t(lang, 'sr.title'), srPh) + '</div>', title, noindex: true };
  }
  if (!d.rows.length) {
    const msg = t(lang, 'sr.empty').replace(/%s/g, q);
    // 空结果给一条"怎么改"的具体建议，比只说"没找到"有用
    const tip = t(lang, 'sr.tip');
    return {
      body: head + `<p class="sr-result-note">${esc(msg)}</p>` + other + '</div>',
      title: `${title}: ${q}`, noindex: true,
    };
  }

  /**
   * 高亮：按分词结果逐词标记，长词优先。
   *
   * 只标 phrases（用户真正输入的片段），不标 bigram ——
   * bigram 是检索用的内部单位，把「普洱」「洱茶」都标上会让整段变成蛋黄派。
   * 用一次正则 alternation 而不是循环 replace：循环会让后一个词落进前一个
   * <mark> 里，产出嵌套的 <mark><mark>。
   */
  // 高亮词 = 短语 + （走分词层时）bigram。只给短语会让「普洱生茶转化」这类
  // 整串命不中的查询一条高亮都没有 —— 读者看不出为什么这几条被搜出来。
  const base = (terms.phrases && terms.phrases.length ? terms.phrases.slice() : [q]);
  const extra = (d.plan === 'gram' || d.plan === 'phrase+gram') && terms.grams
    ? terms.grams.filter(g => g.length >= 2)
    : [];
  const words = [...new Set(base.concat(extra))]
    .filter(w => w && w.length)
    .sort((a, b) => b.length - a.length);
  let hiRe = null;
  try {
    hiRe = words.length
      ? new RegExp('(' + words.map(w => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|') + ')', 'gi')
      : null;
  } catch (e) { hiRe = null; }

  const hi = s0 => {
    const t0 = esc(s0 || '');
    if (!hiRe) return t0;
    return t0.replace(hiRe, m => `<mark>${m}</mark>`);
  };

  /* 搜索结果条目与列表页同一套画法：序号 + 分类 chip + 标题 + 摘要 + 元信息。
     ★ 2026-11-27：原来这里是个独立模板，既没有分类 chip、日期也不补零 ——
       同一个站点里"列表条目"出现了两种长相，读者一眼看得出不一致。 */
  /* 搜索结果条目：直接复用 postItem（同一个卡片画法），
     只把标题做**内层加高亮** —— 用一个带 placeholders 的技巧：
     先渲染出 postItem，再把标题里的纯文本替换成高亮版。
     ★ 不复制一份模板：复制必然走样（上一版就是这么产生"两种条目长相"的）。 */
  const items = d.rows.map((r, i) => {
    let cats = [];
    try { cats = D.metasOf(r.id, lang).cats || []; } catch (e) { cats = []; }
    let one = postItem(lang, r, (page - 1) * d.perPage + i + 1, cats);
    const plain = esc(r.title);
    const marked = hi(r.title);
    if (marked !== plain) one = one.replace(plain, marked);
    if (r.excerpt) one = one.replace(esc(r.excerpt), hi(r.excerpt));
    return one;
  }).join('\n');

  const summary = t(lang, 'sr.result').replace('%1$s', q).replace('%2$d', String(d.total)).replace(/\{n\}/g, d.total);
  return {
    body: head
      + `<p class="sr-result-note">${esc(summary)}</p>`
      + `<div class="posts">${items}</div>`
      + pager(lang, R.prefix(lang) + '/search?q=' + encodeURIComponent(q) + (ch === 'all' ? '&ch=all' : ''), d.page, d.pages)
      + other
      + '</div>',
    title: `${title}: ${q}`,
    sideType: 'search',
    noindex: true,
  };
}

/**
 * 「全部」搜索结果里的其它频道区块
 *
 * 只显示标题 + 一行元信息，不搬对方的正文摘要 —— 摘要在对方站有它自己的
 * 高亮与截断规则，搬过来既不准也容易和本站样式打架。想看就点进去。
 *
 * @param {object} r { name, items:[{title, href, cat, replies, date}], total, more }
 */
function otherChannelBlock(lang, q, r) {
  const rows = (r.items || []).map(it => `<a class="xch-i" href="${esc(it.href)}">
    <span class="xch-t">${esc(it.title)}</span>
    <span class="xch-m">${esc([it.cat, it.date].filter(Boolean).join(' · '))}</span>
  </a>`).join('');
  const name = r.name || '论坛';
  return `<section class="xch">
  <div class="xch-hd">
    <h2 class="xch-h">${esc(name)}</h2>
    <a class="xch-more" href="${esc(r.more)}">${esc(t(lang, 'sr.in_channel').replace('%s', name))}</a>
  </div>
  ${rows ? `<div class="xch-list">${rows}</div>` : `<p class="xch-empty">${esc(t(lang, 'sr.ch_empty').replace('%s', name))}</p>`}
</section>`;
}

/** 页面列表 /pages */
function pagesList(ctx) {
  /* ★ 主题覆盖优先（独立页列表）。没有 themes/<name>/views.js 时回退本实现，laolv 不变。 */
  const tv = themeView('pagesList');
  if (tv) return tv(ctx);

  const { lang } = ctx;
  const d = require('./db');
  const rows = d.open().prepare(`SELECT id,title,slug,excerpt FROM contents
    WHERE ${d.PUB()} AND type='page' ORDER BY \"order\", id`).all();
  const title = t(lang, 'tt.pages');
  const head = `<div class="page-head"><h1>${esc(title)}</h1></div>`;
  if (!rows.length) return { body: head + L.empty(lang, t(lang, 'list.empty')), title };
  const items = rows.map(r => `<article class="post">
  <h2><a href="${esc(R.postUrl(lang, r.slug))}">${esc(r.title)}</a></h2>
  ${r.excerpt ? `<p class="post-excerpt">${esc(r.excerpt)}</p>` : ''}</article>`).join('');
  return { body: head + `<div class="posts">${items}</div>`, title };
}

function linksPage(ctx) {
  /* ★ 主题覆盖优先（链接页）。没有 themes/<name>/views.js 时回退本实现，laolv 不变。 */
  const tv = themeView('linksPage');
  if (tv) return tv(ctx);

  const { lang } = ctx;
  const title = t(lang, 'lk.title');
  const sub = t(lang, 'lk.sub');

  let items = [];
  try {
    const raw = D.opt('links', '');
    if (raw) {
      const arr = JSON.parse(raw);
      if (Array.isArray(arr)) {
        items = arr
          .filter(x => x && typeof x === 'object' && /^https?:\/\//i.test(String(x.url || '')))
          .slice(0, 200)
          .map(x => ({
            name: String(x.name || x.url).slice(0, 60),
            url: String(x.url).slice(0, 300),
            desc: String(x.desc || '').slice(0, 120),
          }));
      }
    }
  } catch (e) { items = []; }

  const head = `<div class="page-head"><h1>${esc(title)}</h1><p>${esc(sub)}</p></div>`;

  if (!items.length) {
    return {
      body: head + `<div class="empty" style="padding:48px 0">
  <p class="muted">${esc(t(lang, 'lk.empty'))}</p>
</div>`,
      title, noindex: false,
    };
  }

  const cards = items.map(x => `<li class="lk-i">
  <a class="lk-a" href="${esc(x.url)}" target="_blank" rel="noopener nofollow">
    <b>${esc(x.name)}</b>
    ${x.desc ? `<span>${esc(x.desc)}</span>` : ''}
    <i aria-hidden="true">↗</i>
  </a>
</li>`).join('');

  return {
    body: head + `<ul class="lk-grid">${cards}</ul>`,
    title,
  };
}

/**
 * 「联系我们」（博客版，2026-12-02）
 * ---------------------------------------------------------------------------
 * 老吕：「地址栏都要有地图展示，可以一键导航。把这个做成公用模块，博客系统也能用。」
 *
 * ★ 为什么博客也要一个 /contact：地图卡片是公用组件，但组件得有地方挂。
 *   博客原来没有联系页（/contact 在博客域名上是 404），企业和博客就还是两套。
 *   现在同一个 lib/map.js + 同一份 map.css，企业站五个主题与博客共用一份实现。
 *
 * ★ 没配置就**不出这一页**：坐标、邮箱、微信全空时返回 null，
 *   server.js 那边照旧 404 —— 不给访客一个"什么都没写"的页面。
 */
function contactPage(ctx) {
  /* 主题覆盖优先（联系页）。没有 themes/<name>/views.js 时回退本实现。 */
  const tv = themeView('contactPage');
  if (tv) return tv(ctx);

  const { lang } = ctx;
  const g = (k, d) => String(D.opt(k, '') || d || '').trim();
  const MAP = require('./map');
  const mapHtml = MAP.card({ ns: 'blog', zoom: 16 });

  const mail = g('blogger.email', '');
  const wechat = g('blogger.wechat', '');
  const weibo = g('blogger.weibo', '');
  const github = g('blogger.github', '');
  const bili = g('blogger.bilibili', '');
  const nick = g('blogger.nick', '') || g('site.name', '');

  const rows = [
    ['邮箱', mail ? `<a href="mailto:${esc(mail)}">${esc(mail)}</a>` : ''],
    ['微信', wechat ? esc(wechat) : ''],
    ['微博', /^https?:/.test(weibo) ? `<a href="${esc(weibo)}" target="_blank" rel="noopener nofollow">${esc(weibo.replace(/^https?:\/\//, ''))}</a>` : esc(weibo)],
    ['GitHub', /^https?:/.test(github) ? `<a href="${esc(github)}" target="_blank" rel="noopener nofollow">${esc(github.replace(/^https?:\/\//, ''))}</a>` : esc(github)],
    ['哔哩哔哩', /^https?:/.test(bili) ? `<a href="${esc(bili)}" target="_blank" rel="noopener nofollow">${esc(bili.replace(/^https?:\/\//, ''))}</a>` : esc(bili)],
  ].filter(x => x[1]);

  if (!mapHtml && !rows.length) return null;

  const title = g('map.contact_title', '') || (lang === 'zh' ? '联系我们' : 'Contact');
  const lead = g('map.lead', '') || (lang === 'zh'
    ? '写信、喝茶、聊点别的都行。下面这些方式都能找到我。' : '');

  const list = rows.length ? `<dl class="ct-list">${rows.map(([k, v]) =>
    `<div><dt>${esc(k)}</dt><dd>${v}</dd></div>`).join('')}</dl>` : '';

  return {
    body: `<div class="page-head"><h1>${esc(title)}</h1>${lead ? `<p>${esc(lead)}</p>` : ''}</div>
<div class="ct-wrap">
  ${mapHtml}
  ${list}
  ${nick && !rows.length ? `<p class="muted">${esc(nick)}</p>` : ''}
</div>`,
    title,
  };
}

function notFound(ctx) {
  /* ★ 主题覆盖优先（404）。没有 themes/<name>/views.js 时回退本实现，laolv 不变。 */
  const tv = themeView('notFound');
  if (tv) return tv(ctx);

  const { lang } = ctx;
  /* ★ 404 页要有 h1（2026-11-30）：原来只有 `<h3>404</h3>`，
     页面没有一级标题 —— 读屏用户跳标题导航时落到空白，爬虫也拿不到页面主题。
     「404」这三个字本身就是这页的标题，用 h1 不会比 h3 更抢眼（字号由 .empty h1 控制）。 */
  return {
    body: `<div class="empty" style="padding-top:70px">${ICON.empty}
  <h1 class="e404-t">404</h1><p>${esc(t(lang, 'e404.msg'))}</p>
  <p style="margin-top:18px"><a class="tag" href="${esc(R.prefix(lang) + '/')}">${esc(t(lang, 'e404.back'))}</a></p></div>`,
    title: '404', noindex: true,
  };
}

module.exports = {
  home, single, metaList, metaIndex, archivesOverview, archivesList,
  sitemapPage, blogIndex,
  search, pagesList, linksPage, contactPage, notFound, pager, fmtDate, postItem, firstImage,
};

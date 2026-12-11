/* AUTO-GENERATED from shared/nav.json (0ce81bd1c64d) + shared/chrome.js (22665e253f80) — 不要直接改这个文件，改 shared/nav.json / shared/chrome.js 后跑 node shared/gen-nav.js */
'use strict';

const CHANNELS = require('./nav.data.json').channels;

/**
 * chrome 的界面文字（9 语言，2026-11-27）
 *
 * ★ 原来这里是 `lang === 'en' ? 'Menu' : '菜单'` 的三目 ——
 *   只认中英两种，日语/法语/俄语页面的读屏都会念出中文「菜单」。
 *   这类字**视觉上不可见**（只在 title / aria-label 里），
 *   所以看截图永远发现不了，只有把 DOM 属性也扫一遍才查得出来。
 */
const CH_TEXT = {
  zh: { menu: '菜单', site: '本站', ch: '频道', search: '搜索', foot: '页脚' },
  tw: { menu: '選單', site: '本站', ch: '頻道', search: '搜尋', foot: '頁腳' },
  en: { menu: 'Menu', site: 'This site', ch: 'Channels', search: 'Search', foot: 'Footer' },
  ja: { menu: 'メニュー', site: 'このサイト', ch: 'チャンネル', search: '検索', foot: 'フッター' },
  ko: { menu: '메뉴', site: '이 사이트', ch: '채널', search: '검색', foot: '푸터' },
  fr: { menu: 'Menu', site: 'Ce site', ch: 'Canaux', search: 'Rechercher', foot: 'Pied de page' },
  es: { menu: 'Menú', site: 'Este sitio', ch: 'Canales', search: 'Buscar', foot: 'Pie de página' },
  ru: { menu: 'Меню', site: 'Этот сайт', ch: 'Каналы', search: 'Поиск', foot: 'Подвал' },
  ar: { menu: 'القائمة', site: 'هذا الموقع', ch: 'القنوات', search: 'بحث', foot: 'تذييل الصفحة' },
};
function chText(lang) { return CH_TEXT[lang] || CH_TEXT.zh; }

/* ── 站点级频道（2026-12-04 茶客）─────────────────────────────────────────
   ★ 为什么必须在**生成器**这一层过滤，而不是在页面 CSS 里藏：
     CHANNELS 一处喂四个渲染点 —— bar（顶栏）/ footerLinks（页脚）/
     wapMenu（手机抽屉）/ searchTabs（搜索页签）。CSS 只藏得掉看得见的那一处，
     页脚与搜索页签照样漏出去，换个屏幕尺寸又冒出来。
   ★ 为什么用 env 而不是改 nav.json：nav.json 是七个站共用的唯一真源，
     在里头写"某站只留两个"会把别人的配置搅进来；env 是进程级的，
     chake 两个服务各设一次，laolv / 学茶 / 抗战记忆零影响。
   · SITE_CHANNELS=blog,bbs
       只保留这两个。**顺序仍按 CHANNELS 的顺序**，不按这里写的顺序 ——
       频道顺序是老吕定的硬规范，env 只是筛子，不是排序器。
   · SITE_CHANNEL_LINKS=blog=https://blog.chake.org/,bbs=https://chake.org/
       覆盖 href。茶客的"博客"是 blog.chake.org、论坛是自己，不是 laolv 那两个地址。
   · SITE_HOME=https://chake.org/
       在频道条**最前面**插一个「首页」，指向这个站的网站首页
       （2026-12-04 老吕：「顶部菜单要有首页」）。
       ★ 为什么是 env 而不是往 nav.json 里加一条：
         nav.json 是七个站共用的真源，加「首页」会让 laolv.org / bbs.laolv.org
         的频道条也冒出一个"首页"—— 而那些站的首页就是自己，等于多出一条
         点回原地的死链。env 是进程级的，只有配了的站才有。
       ★ 为什么必须在这里插、不能只改某一处模板：
         channelsOf() 一处喂四个渲染点（顶栏 / 页脚 / 手机抽屉 / 搜索页签），
         从别处塞只会让四处各说各话。
       ★ 不配 = 行为逐字节不变，另外六个站零影响。
*/
const SITE_CHANNELS = String(process.env.SITE_CHANNELS || '').trim();
const SITE_HOME = String(process.env.SITE_HOME || '').trim();

/* ── 显式关闭频道条（2026-12-11 开源版）───────────────────────────────────
   ★ 为什么需要这个：nav.json 是 **laolv.org 自己七个频道**的唯一真源
     （博客 / 源码 / 论坛 / 博客集 / WordPress / Typecho / 统计）。
     开源版是给别人装的，别人站上出现一排指向 laolv.org / bbs.laolv.org
     的频道，就是拿人家的页头给我们的站做导流 —— 品牌泄漏，不能有。
   ★ 为什么不直接把 nav.json 清空：那是老吕七个生产站的唯一真源，
     清空就把 laolv.org 自己的顶栏一起抹了。
   ★ 为什么不靠 `SITE_CHANNELS=不存在的key`：下面 channelsOf() 里有一条
     "一个都没匹配上就退回全量"的保护（防空白频道条），所以那样反而全出来。
     必须有一个**语义明确**的关闭值。
   ★ 取值：off / none / - / 0 / false。不配 = 行为逐字节不变，七个生产站零影响。
*/
const CH_OFF = /^(off|none|-|0|false)$/i.test(SITE_CHANNELS);

/* 虚拟「首页」频道。名字要 9 语言齐 —— 少一种就退回 zh，
   在 /en 页面上频道条会冒出中文（顶栏是最容易被截图挑出来的地方）。 */
const HOME_CH = {
  key: 'home',
  href: SITE_HOME,
  name: {
    zh: '首页', tw: '首頁', en: 'Home', ja: 'ホーム', ko: '홈',
    fr: 'Accueil', es: 'Inicio', ru: 'Главная', ar: 'الرئيسية',
  },
  desc: {
    zh: '网站首页', tw: '網站首頁', en: 'Home page', ja: 'サイトのトップ',
    ko: '사이트 첫 페이지', fr: 'Page d’accueil', es: 'Página de inicio',
    ru: 'Главная страница', ar: 'الصفحة الرئيسية',
  },
};
const SITE_LINKS = (function () {
  const out = {};
  String(process.env.SITE_CHANNEL_LINKS || '').split(',').forEach((kv) => {
    const i = kv.indexOf('=');
    if (i > 0) out[kv.slice(0, i).trim()] = kv.slice(i + 1).trim();
  });
  return out;
})();

/* ── 站点级「追加」频道（2026-12-07 茶客三频道）────────────────────────────
 * 老吕：「茶客有三个频道，博客、论坛、企业网站，登录、主题一致。」
 *
 * SITE_CHANNEL_EXTRA=corp=https://company.chake.org/
 *   给配了的站**多加**一条频道，位置紧跟在「论坛」后面。
 *
 * ★ 为什么不直接往 shared/nav.json 里加一条「企业站」：
 *   nav.json 是七个站共用的唯一真源，加一条会让 laolv.org / bbs /
 *   源码站 / 统计站的频道条**一起**多出一个入口 —— 那些站没有企业站频道，
 *   点进去是 404。env 是进程级的，语义与 SITE_HOME / SITE_CHANNEL_LINKS 一致。
 * ★ 名字要 9 语言齐：少一种就退回 zh，在 /en 页面上频道条会冒出中文。
 * ★ 认不出的 key 一律忽略（不猜），并在日志里喊一声 —— 静默忽略会让
 *   "配了但没出现"变成一个要查半小时的问题。 */
const EXTRA_DEF = {
  corp: {
    key: 'corp',
    name: {
      zh: '企业站', tw: '企業站', en: 'Company', ja: '企業サイト', ko: '기업 사이트',
      fr: 'Entreprise', es: 'Empresa', ru: 'Компании', ar: 'موقع الشركة',
    },
    desc: {
      zh: '茶企官网', tw: '茶企官網', en: 'Company site', ja: '企業サイト', ko: '기업 홈페이지',
      fr: 'Site d’entreprise', es: 'Sitio de empresa', ru: 'Сайт компании', ar: 'موقع الشركة',
    },
  },
};
const SITE_EXTRA = (function () {
  const out = [];
  String(process.env.SITE_CHANNEL_EXTRA || '').split(',').forEach((kv) => {
    const i = kv.indexOf('=');
    if (i <= 0) return;
    const key = kv.slice(0, i).trim();
    const href = kv.slice(i + 1).trim();
    const def = EXTRA_DEF[key];
    if (!def || !href) {
      console.error('[chrome] SITE_CHANNEL_EXTRA 里有认不出的项：' + kv
        + '（可用：' + Object.keys(EXTRA_DEF).join(',') + '）');
      return;
    }
    out.push(Object.assign({}, def, { href }));
  });
  return out;
})();

function channelsOf() {
  /* 显式关闭：一条频道都不给（开源版默认）。必须在最前面返回，
     否则下面的 SITE_HOME 还会插一个「首页」进去。 */
  if (CH_OFF) return [];
  let list = CHANNELS;
  if (SITE_CHANNELS) {
    const keep = SITE_CHANNELS.split(',').map(s => s.trim()).filter(Boolean);
    const hit = CHANNELS.filter(c => keep.indexOf(c.key) >= 0);
    /* ★ 一个都没匹配上时**不许**返回空数组：空的频道条 = 顶栏第二行一片白，
       页面上不像报错，只像"这站没有导航"，比多显示几个频道难查得多。
       所以退回全量，并在服务端日志里喊一声（容器日志里能看见）。 */
    if (!hit.length) {
      console.error('[chrome] SITE_CHANNELS 没有匹配到任何频道：' + SITE_CHANNELS
        + '（可用：' + CHANNELS.map(c => c.key).join(',') + '）');
    } else list = hit;
  }
  if (Object.keys(SITE_LINKS).length) {
    list = list.map(c => (SITE_LINKS[c.key] ? Object.assign({}, c, { href: SITE_LINKS[c.key] }) : c));
  }
  /* 追加频道：排在「论坛」之后（首页 · 博客 · 论坛 · 企业站）。
     ★ 顺序是老吕定的硬规范，所以插在固定位置而不是塞到末尾 ——
       SITE_CHANNELS 筛过之后末尾是哪一条并不确定。 */
  if (SITE_EXTRA.length) {
    const add = SITE_EXTRA.filter(e => !list.some(c => c.key === e.key));
    if (add.length) {
      const at = list.findIndex(c => c.key === 'bbs');
      const pos = at >= 0 ? at + 1 : list.length;
      list = list.slice(0, pos).concat(add, list.slice(pos));
    }
  }
  /* 「首页」永远排第一 —— 它不是频道，是"回到这个站"的入口，
     混在博客/论坛中间会让人以为是第三个频道。 */
  if (SITE_HOME) list = [HOME_CH].concat(list);
  return list;
}

function nameOf(ch, lang) {
  const n = ch.name || {};
  return n[lang] || n.zh || ch.key;
}
function descOf(ch, lang) {
  const d = ch.desc || {};
  return d[lang] || d.zh || '';
}

function esc(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function baseOf(ch) {
  const h = String(ch.href || '');
  return h.endsWith('/') ? h : h + '/';
}

function bar(current, opts) {
  const o = opts || {};
  const lang = o.lang || 'zh';
  const cls = o.class || 'ch-bar';
  const sep = '<span class="ch-sep" aria-hidden="true">·</span>';
  const link = (ch) => {
    const on = ch.key === current;
    const label = esc(nameOf(ch, lang));
    const title = esc(descOf(ch, lang));
    return `<a class="ch-i${on ? ' on' : ''}" href="${esc(ch.href)}"`
      + (title ? ` title="${title}"` : '')
      + (on ? ' aria-current="page"' : '')
      + `>${label}</a>`;
  };

  /* ★ 一条频道都没有时**整条不渲染**，不留空的 <nav>：
     空频道条会在顶栏第二行留一条白杠，看着不像"这站没有频道"，
     只像"这站坏了"。 */
  const LIST = channelsOf();
  if (!LIST.length) return '';
  const html = o.sep === false
    ? LIST.map(link).join('')
    : LIST.map(link).join(sep);
  return `<nav class="${esc(cls)}" aria-label="${esc(lang === 'en' ? 'Channels' : '频道')}">${html}</nav>`;
}

function footerLinks(current, opts) {
  const lang = (opts && opts.lang) || 'zh';
  return channelsOf().filter(ch => ch.key !== current).map(ch =>
    `<a href="${esc(ch.href)}">${esc(nameOf(ch, lang))}</a>`
  ).join('');
}

function list() {
  return channelsOf().map(ch => ({ key: ch.key, href: ch.href, zh: nameOf(ch, 'zh') }));
}


const ICON = {
  menu: '<svg viewBox="0 0 20 20" width="17" height="17" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" aria-hidden="true"><path d="M3.4 6h13.2M3.4 10h13.2M3.4 14h13.2"/></svg>',
  search: '<svg viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" aria-hidden="true"><circle cx="9" cy="9" r="5.4"/><path d="M13.2 13.2 17 17"/></svg>',
  home: '<svg viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3.2 8.6 10 3.1l6.8 5.5"/><path d="M4.9 9.6V16h10.2V9.6"/><path d="M8.3 16v-3.6h3.4V16"/></svg>',
  folder: '<svg viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2.8 6.1h5l1.4 1.7h8v7.4H2.8z"/><path d="M2.8 6.1V4.9h4.3l1.3 1.2"/></svg>',
  tag: '<svg viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3.2 9.4V3.4h6l7.4 7.4-6 6z"/><circle cx="6.4" cy="6.6" r="1.1"/></svg>',
  board: '<svg viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3.4 4.6h13.2v8.2H8.6L5 15.8v-3H3.4z"/><path d="M6.4 7.6h7.2M6.4 10.2h4.6"/></svg>',
  chart: '<svg viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3.2 16.4V9.6h3.2v6.8zM8.4 16.4V3.6h3.2v12.8zM13.6 16.4v-4.4h3.2v4.4z"/></svg>',
  user: '<svg viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" aria-hidden="true"><circle cx="10" cy="7.2" r="3.1"/><path d="M3.9 16.4c.5-3 3-4.7 6.1-4.7s5.6 1.7 6.1 4.7"/></svg>',
  shield: '<svg viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M10 2.8 4.3 5.1v4.6c0 3.4 2.3 6.3 5.7 7.5 3.4-1.2 5.7-4.1 5.7-7.5V5.1L10 2.8Z"/><path d="M7.6 9.9 9.4 11.7l3.2-3.4"/></svg>',
  plus: '<svg viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><path d="M10 4.6v10.8M4.6 10h10.8"/></svg>',
  code: '<svg viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7 6.4 3.4 10 7 13.6M13 6.4 16.6 10 13 13.6"/></svg>',
  book: '<svg viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3.6 4.4h4.8a2 2 0 0 1 2 2v9.2H5.6a2 2 0 0 1-2-2z"/><path d="M16.4 4.4h-4.8a2 2 0 0 0-2 2v9.2h4.8a2 2 0 0 0 2-2z"/></svg>',
  pencil: '<svg viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M13.1 3.7 16.3 6.9 7.4 15.8H4.2v-3.2z"/><path d="M11.3 5.5 14.5 8.7"/></svg>',
  feather: '<svg viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15.7 4.6c-2.5-2.5-6.6-2.5-9.1 0L3.5 16.5l11.9-2.8c2.5-2.5 2.5-6.6.3-9.1z"/><path d="M5.6 14.4 11 9"/></svg>',
  /* 下面三个是金刚区缺的（2026-12-04）：认领博客（地球）、更多（三点）、归档/分类（列表） */
  globe: '<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="10" cy="10" r="7"/><path d="M3.6 8.2h12.8M3.6 11.8h12.8M10 3.2c1.9 2 2.9 4.4 2.9 6.8s-1 4.8-2.9 6.8M10 3.2C8.1 5.2 7.1 7.6 7.1 10s1 4.8 2.9 6.8"/></svg>',
  dots: '<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" aria-hidden="true"><circle cx="4.6" cy="10" r="1.2"/><circle cx="10" cy="10" r="1.2"/><circle cx="15.4" cy="10" r="1.2"/></svg>',
  list: '<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3.2 4.4h13.6M3.2 9.4h13.6M3.2 14.4h9"/></svg>',
};

function wapMenu(o) {
  const opt = o || {};
  const lang = opt.lang || 'zh';
  const current = opt.current || '';
  const s = opt.search || null;
  /**
   * 金刚区 + 整屏抽屉（2026-12-04，茶客定；老吕：「WAP 只能做 LOGO 右三横…
   * 可以启用 WAP 金刚区」）。
   *
   * ★ 默认关，`grid: true` 才启用 —— 这不是"新东西好看所以默认开"，
   *   而是这条规矩目前只在茶客验收过。其它六个站的三横菜单还是"右上角
   *   302px 下拉"，一处没测过就一起换掉，等于把六个站的可用性押在
   *   一次改动上。铺开的成本只是给那站的 wap 参数加一个 grid: true。
   *
   * 三件事一起变：抽屉**整屏铺开**（手机上下拉永远点不准）、入口变成
   * 4 列金刚区（一屏看全 8 个）、底部两个登录/注册按钮。
   */
  const grid = !!opt.grid;

  const searchHtml = s && s.action
    ? `<form class="wap-search" action="${esc(s.action)}" method="get" role="search">
      <input type="search" name="q" value="${esc(s.value || '')}"
        placeholder="${esc(s.placeholder || chText(lang).search)}"
        aria-label="${esc(s.label || chText(lang).search)}">
      <button type="submit" aria-label="${esc(s.label || chText(lang).search)}">${ICON.search}</button>
    </form>`
    : '';

  /* `ext` = 站外链接（2026-11-30）：站点导航里的绝对地址在手机上也要新窗口打开，
     与桌面 .sh-site-nav 同一口径（rel 必带 noopener）。不传 ext 行为不变。 */
  const itemList = (opt.items || []).filter(it => it && it.href);
  const items = itemList.map(it =>
    `<a href="${esc(it.href)}"${it.on ? ' class="on" aria-current="page"' : ''}`
    + `${it.ext ? ' target="_blank" rel="noopener"' : ''}>`
    + `${ICON[it.icon] || ''}<span>${esc(it.label)}</span></a>`
  ).join('');

  /* 金刚区版本：一格一个图标 + 一行字，4 列。文字单行截断（中文不会自己换行，
     只会在格子里溢出，把等宽的格子挤歪）。
     ★ `current === 'home'` 时把 home 那格点亮（2026-12-04）：桌面上站点首页
       会亮「首页」，手机上金刚区第一格却一直是灰的 —— 同一个位置两种状态，
       只有把两种屏都打开比一次才看得出来。各站传 items 时不带 on，只能在这里判。 */
  const gridItems = itemList.map(it => {
    const on = it.on || (current === 'home' && it.icon === 'home');
    return `<a href="${esc(it.href)}"${on ? ' class="on" aria-current="page"' : ''}`
      + `${it.ext ? ' target="_blank" rel="noopener"' : ''}>`
      + `<span class="gi">${ICON[it.icon] || ICON.code}</span>`
      + `<span class="gt">${esc(it.label)}</span></a>`;
  }).join('');

  const showCh = opt.channels !== false;
  const CH_ICON = {
    home: 'home', blog: 'folder', blogs: 'book', bbs: 'board', code: 'code',
    stat: 'chart', wp: 'pencil', tc: 'feather',
  };
  /* ★ 手机上「首页」已经由各站自己放进金刚区第一格了（layout 的 items[0]）。
     如果 SITE_HOME 又插进来一个 home 频道，一屏里会出现两格「首页」，
     一模一样的图标和字，用户会以为点哪个都一样 —— 实际一个回本站首页、
     一个回频道首页。判据：金刚区已有 home 图标就跳过 home 频道。
     ★ 非金刚区（普通一列列表）不跳过：那里没有 items[0] 的位置保证。 */
  const hasHomeItem = itemList.some(it => it.icon === 'home');
  const chList = channelsOf().filter(ch => !(grid && hasHomeItem && ch.key === 'home'));
  const chs = showCh ? chList.map(ch => {
    const on = ch.key === current;
    /* 金刚区模式下频道也是格子（茶客只有两个频道，正好占两格），
       否则一屏里既有网格又有一列文字，看着像两套菜单。 */
    return grid
      ? `<a href="${esc(ch.href)}"${on ? ' class="on" aria-current="page"' : ''}>`
        + `<span class="gi">${ICON[CH_ICON[ch.key] || 'code']}</span>`
        + `<span class="gt">${esc(nameOf(ch, lang))}</span></a>`
      : `<a href="${esc(ch.href)}"${on ? ' class="on" aria-current="page"' : ''}>`
        + `${ICON[CH_ICON[ch.key] || 'code']}<span>${esc(nameOf(ch, lang))}</span></a>`;
  }).join('') : '';

  /* 登录/注册（2026-12-04）：桌面那几个按钮在 ≤860 被收掉了，
     抽屉里必须有它们，否则手机上根本没地方登录 —— 这是"收进抽屉"的前提。
     传 HTML 而不是结构化数据：各站的登录链接带不同的 back= 参数，
     在生成器里拼参数只会把它变成第二个 auth 实现。 */
  const authHtml = opt.auth
    ? `<div class="wap-auth">${opt.auth}</div>`
    : '';
  const tipHtml = opt.tip ? `<p class="wap-tip">${opt.tip}</p>` : '';

  const js = `<script>(function(){
if(window.__wapNavOn)return;window.__wapNavOn=1;
function close(e){
  var inside=e&&e.target&&e.target.closest&&e.target.closest('.wap-nav');
  var all=document.querySelectorAll('.wap-nav[open]');
  for(var i=0;i<all.length;i++){if(all[i]!==inside)all[i].removeAttribute('open');}
}
document.addEventListener('click',close);
document.addEventListener('keydown',function(e){if(e.key==='Escape')close(null);});
})();</script>`;

  /* 有金刚区时，频道不再单独成组（已经在格子里了），
     避免"论坛"在同一屏出现两次。 */
  const chGroup = chs && !grid
    ? `<div class="wap-nav-sep">${esc(lang === 'en' ? 'Channels' : '频道')}</div>
    <nav class="wap-nav-list" aria-label="${esc(chText(lang).ch)}">${chs}</nav>`
    : '';

  return `<details class="wap-nav${grid ? ' wap-nav--grid' : ''}">
  <summary class="wap-nav-btn" title="${esc(chText(lang).menu)}"
    aria-label="${esc(chText(lang).menu)}">${ICON.menu}</summary>
  <div class="wap-nav-body${grid ? ' wap-nav-body--full' : ''}">
    ${searchHtml}
    ${grid
      ? `<nav class="wap-grid" aria-label="${esc(chText(lang).site)}">${gridItems}${chs}</nav>`
      : (items ? `<nav class="wap-nav-list" aria-label="${esc(chText(lang).site)}">${items}</nav>` : '')}
    ${chGroup}
    ${authHtml}
    ${tipHtml}
  </div>
</details>${js}`;
}


const SEARCHABLE = ['blog', 'blogs', 'bbs', 'code'];

function searchTabs(o) {
  const opt = o || {};
  const lang = opt.lang || 'zh';
  const q = String(opt.q || '');
  const qq = encodeURIComponent(q);
  const current = opt.current || 'blog';

  const allowed = channelsOf().map(c => c.key);
  /* ★ baseOf 也走 channelsOf()（2026-12-04 第二次修）。
     第一次只按 key 过滤，href 却仍从原始 CHANNELS 取 —— 结果筛掉了 5 个，
     留下的「论坛」还指着 bbs.laolv.org。老吕在茶客点一下「论坛」就跳出站了。
     ⇒ 凡是从频道数据派生的一切（名字、地址、图标）都必须从**同一个出口**取，
       否则"sit 级覆盖"只覆盖得到顶栏那一处。 */
  const LIST = channelsOf();
  /* ★ 搜索基址与频道入口**不是同一个地址**（2026-12-04 第三次修）。
     以前从频道 href 推导 `baseOf(ch)`，前提是"频道入口 = 那个站的首页"。
     频道页拆分以后这个前提不成立了：茶客的「论坛」入口是 `chake.org/forum`
     （频道首页），搜索却在 `chake.org/search`；「博客」入口是 `blog.chake.org`
     （现在也是频道首页 + 推介页），搜索在同一个域名下。
     直接派生会拼出 `chake.org/forum/search?q=` —— 那个路由不存在，点了 404。
     ⇒ 用 SITE_CHANNEL_SEARCH 显式给，没给才退回老规则（src href 派生），
       所以不配的站行为逐字节不变。 */
  const SEARCH_AT = (function () {
    const out = {};
    String(process.env.SITE_CHANNEL_SEARCH || '').split(',').forEach((kv) => {
      const i = kv.indexOf('=');
      if (i > 0) out[kv.slice(0, i).trim()] = kv.slice(i + 1).trim();
    });
    return out;
  })();
  const searchBase = (ch) => (SEARCH_AT[ch.key] ? baseOf({ href: SEARCH_AT[ch.key] }) : baseOf(ch));
  const blogBase = searchBase(LIST.find(c => c.key === 'blog') || { href: 'https://laolv.org/' });
  const rows = [{ key: 'all', label: lang === 'en' ? 'All' : '全部', href: `${blogBase}search?q=${qq}&ch=all` }];
  for (const ch of LIST) {
    if (allowed.indexOf(ch.key) < 0) continue;
    if (SEARCHABLE.indexOf(ch.key) < 0) continue;
    rows.push({
      key: ch.key,
      label: nameOf(ch, lang),
      href: `${searchBase(ch)}search?q=${qq}`,
    });
  }

  const items = rows.map(r => {
    const on = r.key === current;
    return `<a class="search-ch-i${on ? ' on' : ''}" href="${esc(r.href)}"`
      + (on ? ' aria-current="page"' : '') + `>${esc(r.label)}</a>`;
  }).join('');

  return `<nav class="search-ch" aria-label="${esc(lang === 'en' ? 'Search other channels' : '在其它频道搜索')}">${items}</nav>`;
}


function css(bp) {
  const n = Number(bp) > 0 ? Number(bp) : 860;
  return `
/* ── 窄屏三横菜单（shared/chrome.js，三个频道共用） ── */
/* ★ 面板不相对按钮定位，而是相对**顶栏**定位。
   按钮在顶栏右侧偏内（右边还有语言/登录），若 right:0 相对按钮，
   302px 宽的面板会向左溢出屏幕（390px 实测 left=-31）。
   三个站的顶栏都是 position:sticky（等于已定位），所以这里不再给
   .wap-nav 设 relative —— absolute 会去找 sticky 的顶栏当包含块，
   right:8px 就是"贴着屏幕右边 8px"，与按钮在哪儿无关。 */
.wap-nav{display:none;flex:0 0 auto}
.wap-nav>summary{list-style:none;cursor:pointer}
.wap-nav>summary::-webkit-details-marker{display:none}
.wap-nav-btn{display:flex;align-items:center;justify-content:center;width:34px;height:34px;border-radius:4px;border:1px solid transparent;background:transparent;color:#fff;cursor:pointer}
.wap-nav-btn:hover{background:rgba(255,255,255,.2)}
.wap-nav[open]>.wap-nav-btn{background:rgba(255,255,255,.22)}
.wap-nav-btn svg{display:block}
.wap-nav-body{position:absolute;right:8px;top:calc(100% + 6px);z-index:60;width:min(302px,calc(100vw - 24px));max-height:calc(100vh - 84px);overflow:auto;padding:8px;background:#fff;border:1px solid var(--box-line,#dfdfdf);border-radius:6px;box-shadow:0 12px 32px rgba(0,0,0,.18);text-align:left}
.wap-search{display:flex;gap:6px;padding:2px 2px 9px;margin-bottom:7px;border-bottom:1px solid var(--line2,#ececec)}
.wap-search input{flex:1 1 auto;min-width:0;height:38px;padding:0 11px;border:1px solid var(--line,#ddd);border-radius:4px;background:#fff;color:var(--ink,#1f2328);font:inherit;font-size:16px}
.wap-search input:focus{outline:none;border-color:var(--brand-deep,#0076c2);box-shadow:0 0 0 3px rgba(0,147,240,.16)}
.wap-search button{flex:0 0 auto;width:38px;height:38px;border:0;border-radius:4px;background:var(--brand-deep,#0076c2);color:#fff;cursor:pointer;display:flex;align-items:center;justify-content:center}
.wap-search button:hover{background:var(--brand,#0093f0)}
.wap-nav-list{display:block}
.wap-nav-list a{display:flex;align-items:center;gap:10px;padding:10px 11px;border-radius:4px;font-size:15px;line-height:1.3;color:var(--ink,#1f2328);text-decoration:none}
.wap-nav-list a svg{flex:0 0 auto;color:var(--ink3,#626c7a)}
.wap-nav-list a:hover{background:var(--brand-dim,#eaf6fe);color:var(--brand-ink,#21759b);text-decoration:none}
.wap-nav-list a:hover svg{color:var(--brand-ink,#21759b)}
.wap-nav-list a.on{background:var(--brand-dim,#eaf6fe);color:var(--brand-ink,#21759b);font-weight:700}
.wap-nav-list a.on svg{color:var(--brand-ink,#21759b)}
/* ★ 11.5px → 13px（2026-11-24）：这是 WAP 菜单里的**汉字**分组标签「频道」。
   汉字笔画密度是拉丁的 3–5 倍，11.5px 下「频」的左右结构糊成一团。
   ★ 上一轮全站字号整治（47 处）只扫了各站 public/*.css，漏了这个文件 ——
     它是共享组件真源，改完必须跑 node shared/gen-nav.js 才会到各站。 */
.wap-nav-sep{margin:7px 0 2px;padding:7px 11px 1px;border-top:1px solid var(--line2,#ececec);font-size:13px;letter-spacing:.02em;color:var(--ink3,#626c7a)}

/* ── 整屏抽屉 + 金刚区（2026-12-04，茶客）──────────────────────────────────
   wapMenu({grid:true}) 才输出这些 class，老站一行都不受影响。

   ★ 为什么要整屏：手机上下拉菜单的高度受"离屏幕底部还有多远"约束 ——
     页头下面那条线以下的空间，凑够 8 格 + 搜索 + 登录之后永远差一截，
     结果是"最后一格刚好被屏幕切掉"，看着像还有内容，滑动才出来。
     铺满到 bottom:0 之后，能放几格就是几格，不会骗人。
   ★ top 必须是**页头底**（--hd），不能写死 56px：各站 --hd 不同
     （bbs 56、blog 56、dir 60），写死就会出现"抽屉压住品牌名"或"上面漏一条"。 */
.wap-nav-body--full{position:fixed;left:0;right:0;top:var(--hd,56px);bottom:0;
  width:auto;max-height:none;height:auto;
  border:0;border-top:1px solid var(--line2,#ececec);border-radius:0;box-shadow:none;
  padding:14px var(--pad,18px) calc(24px + env(safe-area-inset-bottom,0px));
  background:#fff;overflow-y:auto;overscroll-behavior:contain;text-align:left}
/* 金刚区栅格。4 列是手机宽度下的物理上限：
   320px 屏 − 两侧内边距 36 − 3 条 2px 间隙 = 278，÷4 = 69.5。
   **判据写 ≥72 会永远 FAIL**（这不是"再调调就好"，是算出来的）。 */
.wap-grid{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:2px;margin:6px 0 2px}
.wap-grid a{display:flex;flex-direction:column;align-items:center;gap:6px;
  padding:9px 2px 7px;border-radius:var(--r,4px);text-decoration:none;
  -webkit-tap-highlight-color:transparent}
.wap-grid a:hover{background:var(--brand-dim,#eaf6fe);text-decoration:none}
.wap-grid .gi{width:44px;height:44px;flex:none;border-radius:12px;display:grid;place-items:center;
  background:var(--brand-dim,#eaf6fe);color:var(--brand-ink,#21759b)}
.wap-grid .gi svg{width:22px;height:22px;stroke-width:1.6}
.wap-grid .gt{font-size:12.5px;line-height:1.2;color:var(--ink2,#4a5361);text-align:center;
  max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
/* 当前页那格实心 + 文字加粗：金刚区没有下划线也没有箭头，
   只靠"图标颜色"区分不出来（8 个图标里总有两三个同色系）。 */
.wap-grid a.on .gi{background:var(--brand,#0093f0);color:#fff}
.wap-grid a.on .gt{color:var(--brand-ink,#21759b);font-weight:600}
/* 登录/注册（页头那几个按钮在 ≤860 被收进抽屉，这里必须有，见 shell.css） */
.wap-auth{display:flex;gap:10px;margin:16px 0 0;padding-top:14px;border-top:1px solid var(--line2,#ececec)}
.wap-auth a{flex:1 1 0;display:flex;align-items:center;justify-content:center;height:42px;
  border:1px solid var(--brand-deep,#0076c2);border-radius:var(--r,4px);background:#fff;
  color:var(--brand-deep,#0076c2);font-size:15px;font-weight:700;text-decoration:none}
.wap-auth a:hover{text-decoration:none;background:var(--brand-dim,#eaf6fe)}
.wap-auth a.primary{background:var(--brand-deep,#0076c2);color:#fff}
.wap-auth a.primary:hover{background:var(--brand,#0093f0);border-color:var(--brand,#0093f0)}
.wap-tip{margin:12px 0 0;font-size:12.5px;line-height:1.6;color:var(--ink3,#626c7a);text-align:center}

@media (max-width:${n}px){.wap-nav{display:block}}

/* ── 搜索结果页的频道切换 ── */
.search-ch{display:flex;flex-wrap:wrap;gap:6px;margin:0 0 14px}
.search-ch-i{display:inline-flex;align-items:center;height:30px;padding:0 13px;border:1px solid var(--line,#ddd);border-radius:99px;background:#fff;color:var(--ink2,#4a5361);font-size:13.5px;text-decoration:none}
.search-ch-i:hover{border-color:var(--brand-deep,#0076c2);color:var(--brand-ink,#21759b);text-decoration:none}
.search-ch-i.on{background:var(--brand-deep,#0076c2);border-color:var(--brand-deep,#0076c2);color:#fff;font-weight:700}
`;
}

module.exports = {
  bar, footerLinks, list, wapMenu, searchTabs, css, ICON,
  nameOf, descOf, baseOf, CHANNELS, SEARCHABLE, chText,
  /* ★ 必须导出（2026-12-05）：`channelsOf()` 是"渠道筛子"的唯一出口
     （SITE_CHANNELS / SITE_CHANNEL_LINKS / SITE_HOME 都在里面生效）。
     只导出 CHANNELS 等于把筛子关在模块里 —— 外面谁想用就只能拿全量，
     茶客线上就是这个后果：页头筛成「论坛/博客」，左侧栏却列着
     「源码 / 博客集 / WordPress / Typecho / 统计」七个 laolv 频道。
     ★ 凡是从频道数据派生的东西（名字、地址、列表）都必须从这个出口取，
       否则"SITE_* 级覆盖"只覆盖得到顶栏那一处（第二次踩，2026-12-04 已踩过 baseOf）。 */
  channelsOf,
};

'use strict';

const D = require('./db');
const CSS = require('./theme-css');
const { t, langName, htmlLang, isRtl } = require('./i18n');
const R = require('./route');
const { esc } = require('./md');
const CH = require('./chrome');   // 铁律2：全域频道条，唯一真源 shared/nav.json
const S = require('./shell');     // 前端重构 M2：页头页脚唯一实现（shared/shell.js）
const ICONS = require('./icons'); // 铁律7：四站同一套图标（生成物，见 shared/gen-icons.js）

/* ★ 手机页头只留 LOGO + 右三横，其余入口进整屏抽屉 + 金刚区（2026-12-04 茶客）。
   与 bbssrv/views/layout.js 的 WAP_GRID 是**同一个名字、同一个含义** ——
   两个服务各读自己的 env，不要一个叫 BBS_WAP_GRID 一个叫 BLOG_WAP_GRID，
   那样部署时必然漏一个，表现是"论坛改了博客没改"。
   ★ 默认关：blogsrv 一个进程跑着 laolv.org / xuecha.org / kangri.org / chake.org
     十来个租户，那些站的手机页头是"品牌 + 语言 + 外观 + 登录 + 三横"，
     语言与外观在手机上能直接点到。一处没验过就全换掉，等于把十来个站
     的可用性押在一次改动上。
   ★ 打开它必须**同时**给 wap.auth，否则手机上没地方登录：
     shared/shell.css 的 `.sh-hd--wapgrid .sh-acts > *:not(.wap-nav){display:none}`
     会把这几个按钮收掉。两处是一对。 */
const WAP_GRID = String(process.env.WAP_GRID || '') === '1';

const ICON = {
  search: `<svg viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><circle cx="9" cy="9" r="5.6"/><path d="M13.2 13.2 17 17"/></svg>`,
  globe: `<svg viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><circle cx="10" cy="10" r="6.9"/><path d="M3.1 10h13.8"/><path d="M10 3.1c1.9 2 2.9 4.4 2.9 6.9s-1 4.9-2.9 6.9c-1.9-2-2.9-4.4-2.9-6.9S8.1 5.1 10 3.1Z"/></svg>`,
  user: `<svg viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><circle cx="10" cy="7" r="3.2"/><path d="M3.6 16.4c.9-3 3.4-4.6 6.4-4.6s5.5 1.6 6.4 4.6"/></svg>`,
  empty: `<svg viewBox="0 0 48 48" width="44" height="44" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><rect x="9" y="12" width="30" height="24" rx="3"/><path d="M9 19h30M16 26h10M16 31h6"/></svg>`,
  rss: `<svg viewBox="0 0 20 20" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><circle cx="5.5" cy="14.5" r="1.6" fill="currentColor" stroke="none"/><path d="M3.5 9.5a7 7 0 0 1 7 7M3.5 5a11.5 11.5 0 0 1 11.5 11.5"/></svg>`,
  home: `<svg viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M3.4 8.5 10 3.2l6.6 5.3V16a1 1 0 0 1-1 1h-3.4v-4.5H7.8V17H4.4a1 1 0 0 1-1-1V8.5Z"/></svg>`,
  folder: `<svg viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M2.9 6.3a1.4 1.4 0 0 1 1.4-1.4h2.9l1.4 1.8h6.1a1.4 1.4 0 0 1 1.4 1.4v6.5a1.4 1.4 0 0 1-1.4 1.4H4.3a1.4 1.4 0 0 1-1.4-1.4V6.3Z"/></svg>`,
  tag: `<svg viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M9.6 3.3H16a.8.8 0 0 1 .8.8v6.4L9.7 17.6 2.9 10.8 9.6 3.3Z"/><circle cx="13" cy="7" r="1.1"/></svg>`,
  archive: `<svg viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4.2" width="14" height="3.3" rx="1"/><path d="M4.3 7.5V16a.8.8 0 0 0 .8.8h9.8a.8.8 0 0 0 .8-.8V7.5"/><path d="M8.1 10.7h3.8"/></svg>`,
  channel: `<svg viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><rect x="2.8" y="2.8" width="6.2" height="6.2" rx="1.4"/><rect x="11" y="2.8" width="6.2" height="6.2" rx="1.4"/><rect x="2.8" y="11" width="6.2" height="6.2" rx="1.4"/><rect x="11" y="11" width="6.2" height="6.2" rx="1.4"/></svg>`,
  mail: `<svg viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><rect x="2.6" y="4.4" width="14.8" height="11.2" rx="1.6"/><path d="m2.9 5.4 7.1 5.2 7.1-5.2"/></svg>`,
  wechat: `<svg viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M10.2 3.6c-3.4 0-6.1 2.1-6.1 4.7 0 1.5.9 2.8 2.2 3.7l-.5 2 2.3-1.2c.6.2 1.3.3 2.1.3 3.4 0 6.1-2.1 6.1-4.7S13.6 3.6 10.2 3.6Z"/><circle cx="8.1" cy="7.9" r=".85" fill="currentColor" stroke="none"/><circle cx="12.1" cy="7.9" r=".85" fill="currentColor" stroke="none"/></svg>`,
  weibo: `<svg viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><ellipse cx="8.9" cy="12.4" rx="6" ry="4.4"/><circle cx="8.3" cy="12.4" r="2"/><path d="M13.6 4.3a4.2 4.2 0 0 1 3.5 4.3"/><path d="M13.2 7.2a1.8 1.8 0 0 1 1.4 1.7"/></svg>`,
  github: `<svg viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M7.6 17.2v-2.1c-2.6.5-3.2-1.2-3.2-1.2-.2-.6-.6-.9-.6-.9-.5-.4 0-.4 0-.4.6 0 .9.6.9.6.5.9 1.4.7 1.8.5.1-.5.3-.8.5-1-1.9-.2-3.6-1-3.6-4.2 0-.9.3-1.7.8-2.3-.1-.2-.4-1.1.1-2.3 0 0 .6-.2 2 .8a6.8 6.8 0 0 1 3.6 0c1.4-1 2-.8 2-.8.5 1.2.2 2.1.1 2.3.5.6.8 1.4.8 2.3 0 3.2-1.7 4-3.6 4.2.3.3.6.8.6 1.6v2.4"/></svg>`,
  link: `<svg viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M8.4 11.6a3.2 3.2 0 0 0 4.6 0l2.2-2.2a3.2 3.2 0 0 0-4.6-4.6l-1.1 1.1"/><path d="M11.6 8.4a3.2 3.2 0 0 0-4.6 0l-2.2 2.2a3.2 3.2 0 0 0 4.6 4.6l1.1-1.1"/></svg>`,
  bilibili: `<svg viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><rect x="2.6" y="6" width="14.8" height="10.4" rx="2.4"/><path d="m6.6 2.6 2.2 3.1M13.4 2.6l-2.2 3.1"/><path d="M7.6 10v2.2M12.4 10v2.2"/></svg>`,
};

/**
 * 站点名 —— 多租户时是**当前博客的名字**（2026-12-04）
 * ★ 每个子域博客要有自己的站名，否则十个博客的 <title> 和页头全一样，
 *   SEO 上是十份重复内容，产品上是"看起来还是同一个站"。
 * ★ `sub` 为空（主站 / 聚合页）时原样走配置项 —— 行为与改造前逐字节一致。
 */
function siteName(lang) {
  try {
    const B = require('./blog-host');
    const b = B.current();
    if (b && b.subdomain) return String(b.title || b.subdomain);
  } catch (e) { /* 多租户未启用 → 走原路 */ }
  return D.optL('site.name', lang) || '老吕';
}

function siteSub(lang) {
  try {
    const B = require('./blog-host');
    const b = B.current();
    if (b && b.subdomain && b.desc) return String(b.desc);
  } catch (e) { /* 同上 */ }
  return D.optL('site.subtitle', lang) || D.optL('site.description', lang) || '';
}

/**
 * 页头右上角那颗「我的」按钮 —— 三态（2026-12-04 老吕第 2 条）
 * ===========================================================================
 * 老吕：「登录之后要判断，如果没有开通博客，就提示可以开通博客。
 *        如果已经开通了博客，就应该有管理页面。」
 *
 *   未登录          → 「登录」        /login
 *   登录 + 没博客   → 「开通博客」    /domains      ← 这就是"提示可以开通"
 *   登录 + 有博客   → 「我的博客」    https://<sub>.<base>/admin
 *   非多租户站      → 老行为（昵称 / 我的 → /user），一个字节都不变
 *
 * ★ 为什么"已开通"不能继续指向 `/user`：
 *   账号中心回答的是"你是谁"，不是"你的博客在哪"。老吕要的是**管理页面**，
 *   而管理页面在一个完全不同的主机上（`<sub>.chake.org/admin`）。
 *   多一跳 = 让人以为"博客没有后台"。
 *
 * ★ 为什么不写死 `chake.org`：这套程序还要铺到别的多租户站
 *   （`BLOG_DOMAIN` 是环境变量）。地址一律由 `baseDomain()` 拼。
 *
 * ★ 成本：一次按 uid 的库查询，`blogOfUser` 自带 30 秒进程内缓存 ——
 *   命中率接近 100%（一个人在一次会话里反复翻页，博客归属不会变）。
 */
function myAct(ctx, lang) {
  const login = { href: '/login', label: t(lang, 'ui.login') };
  if (!ctx.loggedIn) return login;

  /* 我的 → /my（2026-12-11 老吕：「启用 laolv.org/my 来进行管理」）。
     /user 与 /account 仍然可用（同一份实现），但站内入口统一走 /my ——
     入口散在两三个地址上，用户收藏哪一个都不确定。 */
  const home = { href: '/my', label: (ctx.me && ctx.me.nickname) || t(lang, 'ui.my') };

  let BH = null;
  try { BH = require('./blog-host'); } catch (e) { return home; }
  const base = String(BH.baseDomain() || '');
  if (!base) return home;                       // 单博客站：老行为

  let blog = null;
  try { blog = BH.blogOfUser(ctx.me && ctx.me.id); } catch (e) { blog = null; }
  if (blog && blog.subdomain) {
    return {
      href: 'https://' + blog.subdomain + '.' + base + '/admin',
      label: t(lang, 'ui.myblog'),
    };
  }
  return { href: '/domains', label: t(lang, 'ui.openblog') };
}

function header(ctx) {
  const { lang, active, q } = ctx;
  const langs = D.languages();
  const name = siteName(lang);

  const customLogo = D.opt('blog.logo', '');

  const langItems = langs.map(code => {
    const href = ctx.langHref ? ctx.langHref(code) : R.prefix(code) + '/';
    const on = code === lang;
    return `<a href="${esc(href)}" class="${on ? 'on' : ''}"${on ? ' aria-current="true"' : ''}>`
      + `<span>${esc(langName(code))}</span>`
      + (on ? `<svg viewBox="0 0 20 20" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M4.5 10.5 8 14l7.5-7.5"/></svg>` : '')
      + `</a>`;
  }).join('');

  const langBlock = langs.length > 1
    ? `<details class="sh-lang"><summary title="${esc(t(lang, 'ui.lang_cap'))}" aria-label="${esc(t(lang, 'ui.lang_cap'))}">${ICON.globe}</summary>
      <div class="sh-lang-menu">${langItems}</div></details>`
    : '';

  /**
   * 本站导航（2026-11-25，为文档站而加）。
   *
   * 为什么需要：文档站除了文章，还有「老吕是谁 / 做这个网站的初衷 / 隐私政策」
   * 这类独立页。它们是这个站的"门面"，读者第一次来就想知道作者是谁、
   * 这个站为什么存在。挂在侧栏里没人看得到，必须进顶栏。
   *
   * 为什么用 slots.left 而不是另写一套页头：
   *   铁律 9 —— 页头只有一份实现（shared/shell.js）。它本来就留了插槽，
   *   这里只是往插槽里塞东西，不改壳的结构，其它站完全不受影响。
   *
   * 配置：`site.nav` = JSON 数组 [{href,label}]。
   * ★ 不配 = 不出现任何东西，laolv 的页头一点不变。
   */
  let siteNav = '';
  let navList = [];
  try {
    const raw = D.optL('site.nav', lang) || D.opt('site.nav', '');
    const arr = raw ? JSON.parse(raw) : null;
    if (Array.isArray(arr)) {
      navList = arr.filter(x => x && x.href && x.label).map(x => {
        const href = /^https?:|^\//.test(x.href) ? x.href : R.prefix(lang) + '/' + x.href;
        /* 当前页高亮：比对路径（去掉语言前缀后比，中文/英文页都认得出来）。
           ★ 首页 '/' 也要能高亮（2026-11-26）：原来 `urlish !== '/'` 把首页排除掉了，
             于是老站顶栏第一个药丸是绿的、我这边永远没有高亮项。 */
        const cur = String(ctx.path || '').replace(/^\/(zh|tw|en|ja|ko|fr|es|ru|ar)(?=\/|$)/, '');
        const urlish = href.replace(/^https?:\/\/[^/]+/, '').replace(/\/$/, '') || '/';
        const curNorm = cur.replace(/\/$/, '') || '/';
        const on = urlish === curNorm && !/^https?:/i.test(x.href);
        /* ★ 站外链接一律新窗口打开（2026-11-27 老吕：「老吕博客几个链接都新窗口打开」）。
           判断依据是"绝对 http(s) 地址"，不是写死 laolv.org ——
           这样以后加论坛、加 GitHub 也自动是新窗口，不用回来改代码。
           rel 必须带 noopener：新窗口页面能通过 window.opener 反向操作本页。 */
        const ext = /^https?:/i.test(x.href);
        return { href, label: String(x.label), on, ext };
      });
      const items = navList.map(x => `<a class="sh-site-nav-i${x.on ? ' on' : ''}" href="${esc(x.href)}"`
        + (x.ext ? ' target="_blank" rel="noopener"' : '')
        + `${x.on ? ' aria-current="page"' : ''}>${esc(x.label)}</a>`).join('');
      if (items) siteNav = `<nav class="sh-site-nav" aria-label="${esc(siteName(lang))}">${items}</nav>`;
    }
  } catch (e) { siteNav = ''; navList = []; }

  /**
   * 要不要显示七频道条（第二行）。
   *
   * ★ 2026-11-26 老吕要求学茶网去掉：那七个频道是 laolv 门户的叙事，
   *   学茶网是**独立站**，顶栏挂七个别的站名会让读者以为这是门户的子页面。
   *
   * 但 laolv.org / 论坛 / 源码站要靠频道条互相导流，所以不能一刀切删，
   * 做成 `site.show_channels` 配置（默认显示，与以前完全一致）。
   * 手机三横菜单里的频道那一段跟着一起关（`channels: false`），
   * 否则桌面干净了、手机还是七个站名 —— 只改一半等于没改。
   */
  const showChan = showChannels();

  /**
   * 外观菜单（明暗切换）—— 2026-11-27，只为「留墨」版式而加。
   *
   * 老吕：「100%复制此主题，包括样式菜单等」。
   * skk.moe 的页头右上有一个显示器图标，点开是「跟随系统 / 深色模式 / 浅色模式」。
   *
   * ★ 为什么做成"版式判断"而不是通用配置：
   *   它是这个主题的**结构**一部分（按钮在页头里），不是一个可选功能。
   *   laolv / teabook / teadoc 的页头没有这个位置，硬塞进去会让它们的页头变样。
   *   如果以后别的主题也要，再提取成配置 —— 现在提取是过度设计。
   *
   * ★ 三个图标同时存在于 DOM，用 CSS 只显示当前那个（与 skk 完全一致）：
   *     [data-lm-icon]{display:none}
   *     html.dark [data-lm-icon=dark], html.light [data-lm-icon=light],
   *     html:not(.light):not(.dark) [data-lm-icon=auto] { display:block }
   *   不需要 JS 切图标 → 首屏不会闪。
   *
   * ★ 图标用 Lucide 的 monitor / moon / sun（skk 也是这套），
   *   stroke-width 1.8、viewBox 24、渲染 16×16 —— 与实测的按钮 30×30 匹配。
   */
  function appearanceMenu() {
    /* 三个状态图标（Lucide 的 monitor / moon / sun，与 skk 同一套图形） */
    const I = {
      auto: '<rect width="20" height="14" x="2" y="3" rx="2"/><line x1="8" x2="16" y1="21" y2="21"/><line x1="12" x2="12" y1="17" y2="21"/>',
      dark: '<path d="M20.985 12.486a9 9 0 1 1-9.473-9.472c.405-.022.617.46.402.803a6 6 0 0 0 8.268 8.268c.344-.215.825-.004.803.401"/>',
      light: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2"/><path d="M12 20v2"/><path d="m4.93 4.93 1.41 1.41"/><path d="m17.66 17.66 1.41 1.41"/><path d="M2 12h2"/><path d="M20 12h2"/><path d="m6.34 17.66-1.41 1.41"/><path d="m19.07 4.93-1.41 1.41"/>',
    };
    const CHECK = '<path d="M20 6 9 17l-5-5"/>';

    /**
     * 图标尺寸 **14×14**（skk 实测）。
     * ★ 上一版写的 16×16 —— 在 30px 高的菜单项里会把行撑开，
     *   也会让按钮里三个图标比 skk 大一圈。这种"差 2px"只能靠量。
     */
    const svg14 = (inner, attrs) => `<svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24"`
      + ` fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"`
      + ` aria-hidden="true"${attrs || ''}>${inner}</svg>`;

    /* 按钮：三个图标叠放，靠 html 的 .light/.dark 只显示当前那个（不用 JS 切） */
    const btnIcons = ['auto', 'dark', 'light']
      .map(k => svg14(I[k], ` data-lm-icon="${k}"`)).join('');

    /**
     * 菜单项 = 左图标 + 文字 + 右对勾（skk 的结构）。
     * ★ 左图标**固定**（跟随系统就是显示器），不是三态切换 ——
     *   三态只体现在**按钮**上。上一版没有左图标、用圆点当选中标记，与 skk 不同。
     * ★ 对勾用 `opacity` 控制而不是 `display:none`：30px 定高不会因为多一个 svg 而变。
     */
    const item = (val, icon, label) => `<button type="button" class="lm-app-i" role="menuitemradio"`
      + ` aria-checked="false" data-lm-val="${val}">`
      + svg14(I[icon])
      + `<span>${label}</span>`
      + svg14(CHECK, ' class="lm-app-check" stroke-width="2"')
      + '</button>';

    const tt = (k, fb) => { const v = t(lang, k); return (v && v !== k) ? v : fb; };

    return `<div class="lm-app">
      <button type="button" class="lm-app-btn" aria-haspopup="menu" aria-expanded="false" aria-label="${esc(tt('ui.appearance', '外观'))}" title="${esc(tt('ui.appearance', '外观'))}">${btnIcons}</button>
      <div class="lm-app-menu" role="menu">
        ${item('auto', 'auto', esc(tt('ui.theme_auto', '跟随系统')))}
        ${item('dark', 'dark', esc(tt('ui.theme_dark', '深色模式')))}
        ${item('light', 'light', esc(tt('ui.theme_light', '浅色模式')))}
      </div>
    </div>`;
  }

  /**
   * 外观菜单挂在哪个版式的页头上。
   * ★ liumo（留墨）：页头右上，横向排列（skk 的位置）
   * ★ jianbai（简白）：**页头不放** —— 它在左侧 100px 竖栏底部，
   *   由 `themes/jianbai/views.js` 的 `railHtml()` 输出。
   *   为什么不在页头也放一个：同一个页面上出现两个明暗切换按钮，
   *   而且样式不同（横/竖），是明确的错误。所以这里显式排除 jianbai。
   */
  const _lay = layoutOf(ctx);
  const appearance = _lay === 'liumo' ? appearanceMenu() : '';

  /* ★ 页头 LOGO 指向哪儿（2026-12-04 老吕：「不管在什么频道，点击顶部图标，
     要回到首页，这是默认的，要记住」）。
     ------------------------------------------------------------------
     三种情况必须分开，不能一刀切成 SITE_HOME：
       ① 站点级频道（`chake.org/forum`、`blog.chake.org`）→ **站点首页**。
          博客频道首页自己也是个"频道"，从那儿点 LOGO 还留在博客频道，
          读者会觉得这个图标坏了 —— 频道条第一个「首页」就在旁边，两处指向不同才怪。
       ② 租户博客（`banshan_tea.chake.org`）→ **它自己的首页 `/`**。
          那是用户的站，把他顶到招商站等于"我的博客没了"。这不是频道。
       ③ 没配 SITE_HOME 的站（laolv.org 等）→ 老行为 `prefix(lang)+'/'`，逐字节不变。
     ★ 判据选"当前是不是租户子域"，不是"当前路径是不是 /" ——
       详情页、归档页都要回首页，按路径判会把它们漏掉。 */
  let brandHome = R.prefix(lang) + '/';
  {
    const siteHome = String(process.env.SITE_HOME || '').trim();
    let isTenant = false;
    try {
      const BH = require('./blog-host');
      const cur = BH.current();
      isTenant = !!(cur && String(cur.subdomain || ''));
    } catch (e) { isTenant = false; }
    if (siteHome && !isTenant) brandHome = siteHome;
  }

  /* 「我的」那颗按钮的地址与文字（桌面 / 手机 / 抽屉三处共用一份） */
  const MY = myAct(ctx, lang);

  return S.header({
    skin: {
      name, home: brandHome,
      /* site.mark = 'none' → 页头不渲染图标（文档站的页头是纯文字，见 shared/shell.js）。
         不设时仍是 mark-white.svg，laolv 等站行为不变。 */
      mark: D.opt('site.mark', '/mark-white.svg') || '/mark-white.svg',
      logo: customLogo || '',
    },
    current: 'blog',
    lang,
    noChan: !showChan,
    search: { action: R.prefix(lang) + '/search', value: q || '', placeholder: t(lang, 'nav.search') },
    /* 外观按钮放在语言切换**前面**（skk 的按钮在最右，语言在它之前更符合本站习惯：
       语言是"站点设置"，外观也是；两个都留在右侧工具区） */
    slots: { left: siteNav, right: appearance + langBlock },
    /* ★ 三态（2026-12-04 老吕第 2 条）：登录 / 开通博客 / 我的博客。
       逻辑在 myAct()，桌面页头、手机菜单、抽屉按钮三处共用同一份判断 ——
       三处各写一遍，必然出现"桌面说开通、手机说我的"。
       ★ 行为对非多租户站零变化：myAct 在没有 BLOG_DOMAIN 时返回老值。 */
    acts: `<a class="sh-login" href="${esc(MY.href)}">${esc(MY.label)}</a>`,
    wap: {
      current: 'blog', lang,
      channels: showChan,      // 与桌面频道条同一个开关，不许只关一半
      /* 整屏抽屉 + 4 列金刚区（WAP_GRID=1 时才有，见文件头） */
      grid: WAP_GRID,
      search: {
        action: R.prefix(lang) + '/search',
        placeholder: t(lang, 'nav.search'),
        value: q || '',
      },
      items: [
        { href: R.prefix(lang) + '/', label: t(lang, 'nav.home'), icon: 'home' },
        /* ★★ 站点导航（`site.nav`）必须在手机菜单里也有一份（2026-11-30）。
           桌面 ≤860 会把 .sh-site-nav 整块收掉（见 shared/shell.css），
           如果这里不补，手机上这些入口**全部消失** —— 抗战记忆的编年/专题/
           词典/纪念/论坛都只在 site.nav 里，等于手机端只剩首页和搜索。
           ★ 首页项已在上面，跳过（其余项原样保留；分类/标签后面有去重判断）。 */
        ...navList
          .filter(x => {
            const p = x.href.replace(/^https?:\/\/[^/]+/, '').replace(/\/$/, '') || '/';
            return p !== '/';
          })
          .map(x => ({ href: x.href, label: x.label, icon: 'book', ext: x.ext })),
        /* ★★ 学茶网的三横菜单要**直接露出三个阶段**（2026-11-26 老吕）：
           「WAP端三横导航主要是要展示学茶三阶段」。
           手机上没有左栏目录树，读者进来看不出"这是一本分三章的书"。
           点开三横只有「分类」一项 → 还要再点一次才看到三个章，
           等于把最重要的导航藏了两层。现在摊平成三项，各带篇数。
           ★ 只在**学茶网的两个版式**（teadoc / teabook）生效：
             laolv 的分类是 yeche/php/mysql 这类标签，摊平没有意义，
             而且它的页头结构不同（登录项的处理也不同，见下面那段注释）。
           ★ 少于 2 个分类时不摊平 —— 一项和三阶段长得一样，没必要占位。 */
        ...(() => {
          const dir = layoutOf(ctx);
          if (dir !== 'teadoc' && dir !== 'teabook') {
            /* 配了 site.nav 且已经给过分类入口 → 不再重复一条
               ★★ 这里**只补分类，不补标签**（2026-12-04 修）：标签入口由
                 下面那行统一负责，两边都写就会在 site.nav 为空的站上
                 出两个「标签」——茶客的金刚区第一版就是 9 格里两格都叫标签，
                 其中一格还指同一个地址。这种重复在文字菜单里不明显
                 （上下两行，看着像分组），进了网格是并排两个同样的图标。 */
            const hasCat = navList.some(x => /\/category\/?$/.test(x.href));
            return [
              ...(hasCat ? [] : [{ href: R.prefix(lang) + '/category/', label: t(lang, 'nav.category'), icon: 'folder' }]),
            ];
          }
          const cats = (() => { try { return D.categories(lang).filter(c => Number(c.cnt) > 0); } catch (e) { return []; } })();
          if (cats.length < 2) {
            return [{ href: R.prefix(lang) + '/category/', label: t(lang, 'nav.category'), icon: 'folder' }];
          }
          return cats.map(c => ({
            href: R.metaUrl(lang, 'category', D.metaSlug(c, lang)),
            label: D.metaName(c, lang) + ' · ' + c.cnt,
            icon: 'book',
          }));
        })(),
        /* 标签入口：site.nav 已经给过就不再重复 */
        ...(navList.some(x => /\/tag\/?$/.test(x.href))
          ? []
          : [{ href: R.prefix(lang) + '/tag/', label: t(lang, 'nav.tags'), icon: 'tag' }]),
        /* ★ 金刚区（WAP_GRID=1）按 4 列排，所以条目要给到 **6**：
           6 格 + 两个频道 = 正好两行 8 格。原来只有「首页/分类/标签」三项，
           配两个频道是 5 格 —— 第二行只填一格、右边空三块，看着像没加载完。
           补的「归档」「搜索」本来就在桌面上有（侧栏与页头），不是硬造入口。 */
        ...(WAP_GRID
          ? [
            ...(navList.some(x => /\/archives\/?$/.test(x.href))
              ? []
              : [{ href: R.prefix(lang) + '/archives/', label: t(lang, 'nav.archive'), icon: 'list' }]),
            { href: R.prefix(lang) + '/search', label: t(lang, 'nav.search'), icon: 'search' },
          ]
          : []),
        /* ★ 登录/我的（2026-11-27）：手机上这一项**从页头搬到这里**。
           老站手机页头只有「品牌 + 语言 + 三横」，我原来多一个 54px 的
           「登录」按钮，把三横从最右（x=346）挤到 x=280，页头看起来挤且不对称。
           搬进菜单后：页头干净、功能不丢，两项都在。
           ★★ 只对 teadoc 生效 —— laolv 主题的页头**没有隐藏** .sh-login
              （那条 display:none 写在 teadoc 的 CSS 里），
              如果这里也加，laolv 手机端会"页头一个登录 + 菜单一个登录"重复出现。
              这个错误当场量出来了：laolv 首页多出 279 字节。
           ★★ WAP_GRID 时**所有版式**都要加：那时页头真的只剩三横
              （`.sh-hd--wapgrid .sh-acts > *:not(.wap-nav){display:none}`），
              不再是"某个主题自己藏了登录"的局部行为，所以不会重复。 */
        ...(layoutOf(ctx) === 'teadoc' || WAP_GRID ? [{
          /* 与桌面页头同一份判断（登录 / 开通博客 / 我的博客） */
          href: MY.href,
          label: MY.label,
          icon: 'user',
        }] : []),
      ],
      /* 抽屉底部的登录/注册按钮（WAP_GRID 才有）。与页头那几个按钮是一对：
         收掉页头的，就得在这里给一个 —— 否则手机上没地方登录。
         传 HTML 不传数据：各站 /login 的 back= 参数不同，在生成器里拼
         只会变成第二个 auth 实现。
         ★ 已登录时那颗主按钮也跟着 MY 走（2026-12-04）：否则页头说
           「开通博客」、抽屉里说「我的」，手机上两句话互相打架。 */
      auth: WAP_GRID
        ? (ctx.loggedIn
          ? `<a class="primary" href="${esc(MY.href)}">${esc(MY.label)}</a>`
            + `<a href="${R.prefix(lang)}/">${esc(t(lang, 'nav.home'))}</a>`
          : `<a class="primary" href="/login">${esc(t(lang, 'ui.login'))}</a>`
            + `<a href="/register">${esc(t(lang, 'ui.register') || '注册')}</a>`)
        : '',
      tip: WAP_GRID ? esc(siteName(lang)) : '',
    },
  });
}


/**
 * 站点头部图标链（2026-11-30）
 * ---------------------------------------------------------------------------
 * 默认用公共那份（七站一致）；站点配了 site.favicon 就整套换掉。
 * ★ favicon.svg 必须是**首个** icon：Chrome 优先选 SVG，尺寸不受限；
 *   .ico 留在后面只是给老浏览器兜底。
 */
function siteIcons() {
  const fav = String(D.opt('site.favicon', '') || '').trim();
  const touch = String(D.opt('site.touch_icon', '') || '').trim();
  const color = String(D.opt('site.theme_color', '') || '').trim();
  if (!fav && !touch && !color) return ICONS.HEAD_LINKS;

  const v = '?v=' + String(D.opt('site.favicon_v', '') || '1').trim();
  const lines = [];
  if (fav) {
    lines.push('<link rel="icon" href="' + fav + v + '" type="image/svg+xml">');
  } else {
    lines.push('<link rel="icon" href="/favicon.ico?v=' + (ICONS.V || '1') + '" sizes="48x48">');
    lines.push('<link rel="icon" href="/favicon.svg?v=' + (ICONS.V || '1') + '" type="image/svg+xml">');
  }
  lines.push('<link rel="apple-touch-icon" href="' + (touch || '/apple-touch-icon.png') + v + '">');
  if (color) lines.push('<meta name="theme-color" content="' + color + '">');
  return lines.join('\n');
}

function sidebarBlocks(pageType) {
  /**
   * 文档站文章页的右栏：只有「目录」（在 views 里单独渲染）+ 四件套工具栏。
   *
   * ★ 2026-11-27 老吕：「右侧不需要新文章区块」。
   *   「最新文章」是**博客**的部件 —— 博客是时间流，读者关心"最近写了什么"；
   *   文档站是**路径**，读者关心"我下一步读哪篇"。这两件事不该共用一个侧栏。
   *   老站的文档页右栏就是一个目录，干干净净。
   * ★ 这里返回空数组，views.js 里的 toc 仍然会渲染（它不走这个通道）。
   */
  /**
   * ★★ 文档站各页的侧栏组合（2026-11-27 第三次修正，照老站实测）
   *
   * 老站每一页的左右栏是不同的：
   *
   * | 页面              | 左栏           | 右栏                          | 中栏 |
   * |-------------------|----------------|-------------------------------|------|
   * | 文章详情          | 全部文章树     | 目录 + 四件套工具栏           | 772  |
   * | 标签索引 /tag/    | 全部文章树     | **无**                        | 1132 |
   * | 单个标签          | 全部文章树     | **无**                        | 1132 |
   * | 分类索引          | 全部文章树     | **无**                        | 1132 |
   * | 归档 /archives/   | 全部文章树     | 搜索 + 分类 + 最新 + 标签     | 772  |
   * | 搜索 /search      | 全部文章树     | 搜索 + 分类 + 最新 + 标签     | 772  |
   *
   * ★ 上一版我把 tags/category 也塞了右栏 → 中栏被压到 408px，
   *   老吕说"就是乱"。宽度不是"调"出来的，是**列数决定**的。
   * ★ 也只清 `latest` 那一个块 —— 第一版直接 `return []`，
   *   结果 left 也被清空，左栏退化成 side-nav，27 篇文章的树整个消失。
   */
  const isDocLayout = String(D.opt('blog.layout', '') || '') === 'teadoc';
  if (isDocLayout) {
    if (pageType === 'post') return ['docs'];
    /* 索引型页面（标签/分类索引、单个标签/分类的文章列表）只有左栏 */
    if (pageType === 'tag' || pageType === 'category' || pageType === 'meta_list') return ['docs'];
    /* 归档与搜索：左栏文档树 + 右栏四个盒（老站就是这样） */
    if (pageType === 'archives' || pageType === 'search') return ['docs', 'search', 'cats', 'latest', 'tags'];
  }

  const raw = D.opt('theme.sidebar', '');
  let cfg = null;
  try { cfg = raw ? JSON.parse(raw) : null; } catch (e) { cfg = null; }
  if (cfg && cfg[pageType]) {
    const c = cfg[pageType];
    if (String(c.show) === '0') return [];
    if (Array.isArray(c.blocks)) return c.blocks;
  }
  return ['search', 'cats', 'latest', 'tags'];
}

/* ── 博主身份（2026-12-04 多租户）──────────────────────────────────────────
 * ★★★★ 一个站一个博主，是单站时代的前提。茶客 chake.org 一个进程挂 10 个子域博客，
 *   于是「茶客」这个全局 `blogger.nick` 变成了**所有博客的作者名**：
 *   半山茶铺的 15 篇文章，byline 全写着「茶客」，头像首字也全取「茶」。
 *   页面 200、不报错、不难看 —— 只有点进作者页才发现根本没有这个人。
 *
 *   真源优先级：当前博客行（blogs.nick/avatar/role）→ 后台设的 blogger.* → 站点名。
 *   单博客站（laolv.org 等）blogs 表里没有它那一行，自动落到第二档，行为不变。
 */
function bloggerOf(lang) {
  let cur = null;
  try { cur = require('./blog-host').current(); } catch (e) { cur = null; }
  const pick = (v) => String(v == null ? '' : v).trim();
  return {
    nick: pick(cur && cur.nick) || D.optL('blogger.nick', lang) || siteName(lang),
    bio: pick(cur && cur.desc) || D.optL('blogger.bio', lang) || siteSub(lang),
    role: pick(cur && cur.role) || D.optL('blogger.role', lang) || '',
    avatar: pick(cur && cur.avatar) || D.opt('blogger.avatar', '') || '/icon-blue.svg',
    /* 文字头像的首字（列表 byline 用），拿不到昵称就回站点首字 */
    initial: (pick(cur && cur.nick) || D.optL('blogger.nick', lang) || siteName(lang)).slice(0, 1).toUpperCase(),
  };
}

const BLOCK = {
  blogger(lang) {
    const B = bloggerOf(lang);
    const nick = B.nick;
    const bio = B.bio;
    const role = B.role;
    const av = B.avatar;
    const cover = D.opt('blogger.cover', '');
    const qr = D.opt('blogger.qr', '');


    const N = D.navCounts();
    const C = { posts: N.posts };
    const nCat = N.cats;
    const nTag = N.tags;
    const stat = [
      [C.posts, t(lang, 'ui.posts_unit')],
      [nCat, t(lang, 'nav.cats')],
      [nTag, t(lang, 'nav.tags')],
    ].map(([n, k]) => `<div class="au-stat"><b>${n}</b><span>${esc(k)}</span></div>`).join('');

    const SOCIAL = [
      ['mail', D.opt('blogger.email', ''), v => 'mailto:' + v, t(lang, 'soc.email')],
      ['wechat', D.opt('blogger.wechat', ''), v => v, t(lang, 'soc.wechat')],
      ['weibo', D.opt('blogger.weibo', ''), v => v, t(lang, 'soc.weibo')],
      ['github', D.opt('blogger.github', ''), v => v, 'GitHub'],
      ['bilibili', D.opt('blogger.bilibili', ''), v => v, t(lang, 'soc.bilibili')],
    ].filter(x => x[1]).map(([ico, v, href, label]) => {
      const u = href(v);
      const ext = /^https?:/i.test(u) ? ' target="_blank" rel="noopener"' : '';
      return `<a class="au-soc" href="${esc(u)}" title="${esc(label)}" aria-label="${esc(label)}"${ext}>${ICON[ico] || ICON.link}</a>`;
    });
    SOCIAL.push(`<a class="au-soc" href="${esc(R.prefix(lang) + '/feed')}" title="RSS" aria-label="RSS">${ICON.rss}</a>`);

    const about = D.open().prepare(
      `SELECT slug FROM contents WHERE type='page' AND ${D.PUB()} AND slug='about' LIMIT 1`
    ).get();
    const aboutLink = about
      ? `<a class="au-more" href="${esc(R.prefix(lang) + '/about.html')}">${esc(t(lang, 'ui.about') || '关于')} <span aria-hidden="true">→</span></a>`
      : '';

    const coverStyle = cover
      ? ` style="background-image:url('${esc(cover)}')"`
      : '';
    const coverCls = cover ? 'au-cover au-cover-img' : 'au-cover';

    return `<section class="side-sec au-card">
  <div class="${coverCls}"${coverStyle} aria-hidden="true"></div>
  <div class="au-body">
    <img class="au-av" src="${esc(av)}" alt="${esc(nick)}" width="64" height="64" decoding="async">
    <div class="au-name">${esc(nick)}</div>
    ${role ? `<div class="au-role">${esc(role)}</div>` : ''}
    ${bio ? `<p class="au-bio">${esc(bio)}</p>` : ''}
    <div class="au-stats">${stat}</div>
    <div class="au-socs">${SOCIAL.join('')}</div>
    ${qr ? `<div class="au-qr"><img src="${esc(qr)}" alt="${esc(nick)}" width="96" height="96" loading="lazy" decoding="async"><span>${esc(t(lang, 'ui.scan_follow') || '扫码关注')}</span></div>` : ''}
    ${aboutLink}
  </div>
</section>`;
  },

  search(lang) {
    return `<section class="side-sec"><h4 class="side-sec-t">${esc(t(lang, 'sb.search'))}</h4>
<form class="side-search" action="${esc(R.prefix(lang) + '/search')}" method="get">
  <input name="q" type="search" placeholder="${esc(t(lang, 'nav.search'))}" aria-label="${esc(t(lang, 'nav.search'))}">
</form></section>`;
  },

  cats(lang, ctx) {
    const cs = D.categories(lang).filter(c => c.cnt > 0);
    if (!cs.length) return '';
    const cur = new Set(ctx && ctx.curCatIds ? ctx.curCatIds : []);
    if (ctx && ctx.curMeta && ctx.curMeta.type === 'category') cur.add(ctx.curMeta.id);
    return `<section class="side-sec"><h4 class="side-sec-t">${esc(t(lang, 'sb.cats'))}</h4><ul class="side-list">`
      + cs.map(c => {
        const on = cur.has(c.id);
        return `<li><a class="side-cat${on ? ' on' : ''}" href="${esc(R.metaUrl(lang, 'category', c.urlSlug))}"`
          + (on ? ' aria-current="true"' : '') + `>`
          + `<span>${esc(c.name)}</span><span class="n">${c.cnt}</span></a></li>`;
      }).join('')
      + '</ul></section>';
  },

  latest(lang) {
    const n = D.num('theme.options.latest_n', 8) || 8;
    const rows = D.latest(lang, n);
    if (!rows.length) return '';
    return `<section class="side-sec"><h4 class="side-sec-t">${esc(t(lang, 'sb.latest'))}</h4><ul class="side-list">`
      + rows.map(r => `<li><a href="${esc(R.postUrl(lang, r.slug))}"><span>${esc(r.title)}</span></a></li>`).join('')
      + '</ul></section>';
  },

  tags(lang) {
    const ts = D.tags(lang, 40);
    if (!ts.length) return '';
    const max = Math.max(...ts.map(x => x.cnt));
    return `<section class="side-sec"><h4 class="side-sec-t">${esc(t(lang, 'sb.tags'))}</h4><div class="tags">`
      + ts.map(x => {
        const lv = max <= 1 ? 2 : Math.min(5, Math.max(2, Math.ceil(x.cnt / max * 5)));
        return `<a class="tag n${lv}" href="${esc(R.metaUrl(lang, 'tag', x.urlSlug))}">${esc(x.name)}</a>`;
      }).join('')
      + '</div></section>';
  },

  archives(lang) {
    const ms = D.archiveMonths();
    if (!ms.length) return '';
    const byYear = new Map();
    for (const r of ms) {
      if (!byYear.has(r.y)) byYear.set(r.y, 0);
      byYear.set(r.y, r.n + byYear.get(r.y));
    }
    const years = [...byYear.entries()].slice(0, 6);
    return `<section class="side-sec"><h4 class="side-sec-t">${esc(t(lang, 'tt.arch'))}</h4><ul class="side-list">`
      + years.map(([y, n]) => `<li><a href="${esc(R.prefix(lang) + '/archives/' + y + '/')}">`
        + `<span>${y}</span><span class="n">${n}</span></a></li>`).join('')
      + '</ul></section>';
  },

  /**
   * 文档站左栏「全部文章」树（2026-11-25，为 xuecha.org 而加）。
   *
   * 为什么单独一个块，而不是复用 cats：
   *   `cats` 只给分类链接 + 计数。文档站要的是**每个分类下把文章都列出来**，
   *   读者靠这一栏在全文里横向跳转 —— 这是文档站区别于博客列表页的核心。
   *   老站 teadoc 的 aside.leftnav / .ln-panel 就是这个东西。
   *
   * ★ 默认不启用：只有 options 里 theme.sidebar 配了 'docs' 才出现。
   *   laolv 博客的侧栏配置里没有它，所以这个站的行为一点没变。
   * ★ 上限走配置（theme.options.docs_nav_n，默认 60）：文档站文章一多，
   *   左栏会变成几千像素的长条，那时候该分页/折叠，不是硬撑。
   */
  docs(lang, ctx) {
    const cats = D.categories(lang).filter(c => c.cnt > 0);
    if (!cats.length) return '';
    const cur = ctx && ctx.item ? Number(ctx.item.id) || 0 : 0;
    const N = D.num('theme.options.docs_nav_n', 60) || 60;

    /**
     * 左栏图标（2026-11-27）—— 三个线性图标，取自老站 teadoc 的同一套：
     *   · ln-bookopen  标题「全部文章」
     *   · ln-book      分类头
     *   · ln-doc       每一篇文章
     * 都是 24 格画布、`stroke: currentColor`、fill: none，
     * 所以颜色跟着父级走，不用给图标单独设色。
     *
     * ★ 为什么左栏需要图标：27 篇文章平铺成一片文字时，
     *   读者的眼睛没有"锚点"，只能靠读字找位置。
     *   分类头有个图标之后，滚动中一眼能认出"我到了新的一组"。
     */
    const ICO = {
      bookopen: '<svg class="ln-ico ln-bookopen" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 3h6a4 4 0 0 1 4 4v14a3 3 0 0 0-3-3H2z"></path><path d="M22 3h-6a4 4 0 0 0-4 4v14a3 3 0 0 1 3-3h7z"></path></svg>',
      book: '<svg class="ln-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"></path><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"></path></svg>',
      doc: '<svg class="ln-ico ln-doc" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path><path d="M14 2v4a2 2 0 0 0 2 2h4"></path><path d="M16 13H8"></path><path d="M16 17H8"></path></svg>',
    };

    const groups = cats.map(c => {
      /* ★ 升序：读完这段注释再改。文档站的文章是**一条教学路径**
         （茶是什么？→ 何为茶艺？→ …→ 如何学茶？），
         published_at 升序恰好等于作者编排的学习顺序。
         用"最新在前"会变成倒着的目录 —— 读者第一眼看到的是最后一课。 */
      const rows = D.topByMeta(c.id, lang, N, { asc: true });
      if (!rows.length) return '';
      const items = rows.map(r =>
        `<a class="ln-item${Number(r.id) === cur ? ' on' : ''}" href="${esc(R.postUrl(lang, r.slug))}"`
        + `${Number(r.id) === cur ? ' aria-current="page"' : ''}>${ICO.doc}<span>${esc(r.title)}</span></a>`).join('');
      /* 当前文章所在的那一组，分类头也高亮（老站 .ln-cap.on）：
         读者在长列表里先定位"我在哪一组"，再看具体哪一篇。 */
      const inGroup = rows.some(r => Number(r.id) === cur);
      return `<div class="ln-group"><span class="ln-cap${inGroup ? ' on' : ''}">`
        + `<span class="ln-cap-ic">${ICO.book}</span>`
        + `<span class="ln-cap-tx">${esc(c.name)}</span>`
        + `<span class="n">${c.cnt}</span></span>${items}</div>`;
    }).join('');
    if (!groups) return '';
    return `<section class="side-sec ln-panel">
  <div class="ln-title">${ICO.bookopen}<span>${esc(t(lang, 'ui.articles'))}</span>
    <a href="${esc(R.prefix(lang) + '/category/')}">${esc(t(lang, 'nav.category'))} →</a></div>
  ${groups}
</section>`;
  },
};

function sideNav(ctx) {
  const { lang } = ctx;
  const p = R.prefix(lang);
  const N = D.navCounts();
  const on = {
    home: ctx.active === 'home',
    category: ctx.sideType === 'category' || ctx.sideType === 'cats',
    tag: ctx.sideType === 'tag' || ctx.sideType === 'tags',
  };
  const items = [
    ['home', p + '/', t(lang, 'nav.home'), ICON.home, 0],
    ['category', p + '/category/', t(lang, 'nav.category'), ICON.folder, N.cats],
    ['tag', p + '/tag/', t(lang, 'nav.tags'), ICON.tag, N.tags],
  ];
  const main = `<nav class="side-nav">` + items.map(([k, href, label, ic, n]) =>
    `<a class="side-nav-i${on[k] ? ' on' : ''}" href="${esc(href)}"${on[k] ? ' aria-current="page"' : ''}>`
    + ic + `<span class="side-nav-t">${esc(label)}</span>`
    + (n ? `<span class="n">${n}</span>` : '')
    + `</a>`).join('') + `</nav>`;

  /* 七频道是 laolv 门户的叙事，独立站不能挂（2026-11-30）：
     老吕「这个是独立站，和 laolv.org 没关系」——页头频道条与侧栏这一组同一个开关，
     免得只关一半（页头关了、侧栏还列着「源码/论坛/博客集」）。
     ★★ 2026-12-05 补：必须走 `CH.channelsOf()`，不能直接拿 `CH.CHANNELS`。
        茶客线上就是这样漏的 —— 页头被 SITE_CHANNELS=blog,bbs 筛过，
        左侧栏却用的是全量，于是「源码 / 博客集 / WordPress / Typecho / 统计」
        全列在博主自己的博客上。筛子只有一处出口，绕过它就等于没筛。 */
  const chs = showChannels() ? (CH.channelsOf() || []).filter(c => c.key !== 'blog') : [];
  /* ★ 同一地址只留一条（2026-12-05）。茶客配的是
       SITE_CHANNELS=blog,bbs + SITE_HOME=https://chake.org/ + LINKS: bbs=https://chake.org/
     → 筛完是「首页 → chake.org」「论坛 → chake.org」，两条一模一样的外链，
       点哪个都离开当前博客。这种"分组里全是重复项"比不显示更糟：
       读者以为是两个入口，其实是一个。
     ★ 只剩 0 或 1 条时整组不渲染：一个只有一条的"频道"分组不是导航，是赘肉。
       laolv.org 等站不配 SITE_* → 七条各自不同地址 → 行为与以前完全一致。 */
  const seen = new Set();
  const uniq = chs.filter((c) => {
    const k = String(c.href || '');
    if (!k || seen.has(k)) return false;
    seen.add(k);
    return true;
  });
  if (uniq.length < 2) return main;
  const grp = `<div class="side-grp-t">${esc(t(lang, 'nav.channels'))}</div>`
    + `<nav class="side-nav side-nav-ch">`
    + uniq.map(c => {
      const nm = (c.name && (c.name[lang] || c.name.zh)) || c.key;
      return `<a class="side-nav-i" href="${esc(c.href)}">${ICON.channel}<span class="side-nav-t">${esc(nm)}</span></a>`;
    }).join('')
    + `</nav>`;
  return main + grp;
}

/* 哪些块放左栏。`docs` 加在这里 —— 文档站的「全部文章」树必须在左栏，
   放右栏就成了"相关阅读"，读者找不到它（老站也是 aside.leftnav）。 */
const LEFT_BLOCKS = new Set(['cats', 'docs']);
/* ★ 文档站的左栏固定是「全部文章」树，分类块要去右栏 ——
   否则左栏会出现"文档树 + 分类列表"两个列表叠在一起。 */
const DOC_LEFT_BLOCKS = new Set(['docs']);

function sideBlocks(ctx, pageType) {
  /* 版式判断放在这个作用域里（sidebarBlocks 里的同名变量取不到） */
  const isDocLayout = String(D.opt('blog.layout', '') || '') === 'teadoc';
  const blocks = sidebarBlocks(pageType || 'home');
  if (!blocks.length) return { left: [], right: [] };
  const showSide = String(D.opt('theme.options.show_sidebar', '1')) !== '0';
  if (!showSide) return { left: [], right: [] };
  const left = [], right = [];
  for (const k of blocks) {
    if (!BLOCK[k]) continue;
    const html = BLOCK[k](ctx.lang, ctx);
    if (!html) continue;
    ((isDocLayout ? DOC_LEFT_BLOCKS : LEFT_BLOCKS).has(k) ? left : right).push(html);
  }
  return { left, right };
}

function sideLeft(ctx, pageType) {
  /* ★ 视图自带侧栏（2026-11-30 频道化）：topic/dict/分类这些页面的侧栏内容
     与博客完全不同（一个专题的侧栏该是专题目录，不是"最新文章"）。
     视图在返回值里给 sideLeftHtml / sideRightHtml，这里优先用它们。
     ★ 用 `!== undefined` 判定而不是真值判定 —— 视图显式传空串表示"这一页不要侧栏"，
       和"没传"必须区分开（和 layoutOf 里空串语义那个坑同一类）。 */
  if (ctx.sideLeftHtml !== undefined) {
    return ctx.sideLeftHtml ? `<aside class="side side-l">${ctx.sideLeftHtml}</aside>` : '';
  }
  const inner = sideLeftInner(ctx, pageType);
  return inner ? `<aside class="side side-l">${inner}</aside>` : '';
}

function sideLeftInner(ctx, pageType) {
  const { left } = sideBlocks(ctx, pageType);
  const nav = sideNav(ctx);
  return nav + left.join('\n');
}

function sideRight(ctx, pageType) {
  /* 视图自带的右栏（同上）。 */
  if (ctx.sideRightHtml !== undefined) {
    return ctx.sideRightHtml ? `<aside class="side side-r">${ctx.sideRightHtml}</aside>` : '';
  }
  const { right } = sideBlocks(ctx, pageType);
  return right.length ? `<aside class="side side-r">${right.join('\n')}</aside>` : '';
}

function sidebar(ctx, pageType) {
  return { left: sideLeft(ctx, pageType), right: sideRight(ctx, pageType) };
}

function sideRightInner(ctx, pageType) {
  return sideBlocks(ctx, pageType).right.join('\n');
}


const aboutCache = new Map();   // D.cacheKey(lang) → { at, href }
function aboutHref(lang) {
  const now = Date.now();
  /* ★ 键必须带博客 id：只按 lang 分键的话，A 博客的「关于」链接会被 B 读到，
     60 秒内不刷新时最明显（多租户串站，见 D.cacheKey 的注释）。 */
  const key = D.cacheKey(lang);
  const hit0 = aboutCache.get(key);
  if (hit0 && now - hit0.at < 30000) return hit0.href;
  const fallback = R.prefix(lang) + '/';
  let href = fallback;
  try {
    const row = D.open().prepare(`SELECT slug FROM contents
      WHERE type='page' AND ${D.PUB()}
        AND (slug='about' OR slug='about-me') LIMIT 1`).get();
    if (row) href = R.postUrl(lang, row.slug);
  } catch (e) { href = fallback; }     // 查询出错也要给出可用链接，不能让页脚变空
  aboutCache.set(key, { at: now, href });
  return href;
}

/**
 * 阅读辅助工具栏（2026-11-27）—— 老站的四件套。
 *
 *   🌙 暗黑模式   html.dark + localStorage xc-dark
 *   A± 字体大小   小/中/大 循环（15 / 16.5 / 18），变量 --reading-font-size
 *   📖 阅读模式   隐藏左右栏、正文铺满，body.reading-mode
 *   🎨 页面换色   绿系 ↔ 暖纸（data-palette）
 *
 * ★ 为什么是**浮动**在右下角，而不是塞进右栏：
 *   右栏在窄屏会被收起（<1180 隐藏），四个工具跟着消失 ——
 *   而"字太小想调大"恰恰是窄屏最需要的事。
 *   浮动按钮在 900px 以下也还在，只是缩小到 40px。
 * ★ 位置固定 right/bottom 16px：不遮挡正文（正文右侧有 320 侧栏 + 40 间隙），
 *   窄屏时正文下方也没内容，不算遮挡（铁律：提示不许挡住内容）。
 * ★ 全部纯前端偏好，存 localStorage，不写库、不打扰后端。
 */
/**
 * 工具栏的界面文字（9 语言，2026-11-27）
 * ★ 这些字只出现在 aria-label / title 里 —— **视觉上不可见，但读屏会念**。
 *   英文页面上念出「切换深浅色」对用读屏的外国读者是纯噪音。
 *   这类"看不见的未翻译"最难被发现，只有把属性也扫一遍才查得出来。
 */
const UX_TEXT = {
  zh: { group: '阅读辅助', dark: '切换深浅色', font: '字体大小', read: '阅读模式', pal: '页面配色' },
  tw: { group: '閱讀輔助', dark: '切換深淺色', font: '字體大小', read: '閱讀模式', pal: '頁面配色' },
  en: { group: 'Reading tools', dark: 'Toggle dark mode', font: 'Font size', read: 'Reading mode', pal: 'Page color' },
  ja: { group: '読書補助', dark: 'ダークモード切替', font: '文字サイズ', read: '読書モード', pal: 'ページ配色' },
  ko: { group: '읽기 도구', dark: '다크 모드 전환', font: '글자 크기', read: '읽기 모드', pal: '페이지 색상' },
  fr: { group: 'Outils de lecture', dark: 'Basculer le mode sombre', font: 'Taille du texte', read: 'Mode lecture', pal: 'Couleur de la page' },
  es: { group: 'Herramientas de lectura', dark: 'Cambiar modo oscuro', font: 'Tamaño del texto', read: 'Modo lectura', pal: 'Color de la página' },
  ru: { group: 'Инструменты чтения', dark: 'Тёмный режим', font: 'Размер текста', read: 'Режим чтения', pal: 'Цвет страницы' },
  ar: { group: 'أدوات القراءة', dark: 'تبديل الوضع الداكن', font: 'حجم الخط', read: 'وضع القراءة', pal: 'لون الصفحة' },
};

/**
 * 页脚「其他频道」这一行的小标签（2026-11-26）
 * ★ 单独一张表，不塞进 UX_TEXT —— UX_TEXT 是工具栏四件套的字，语义不同。
 * ★ 这句话的作用是**在读者点击之前就告诉他"要离开这个站"**。
 */
const CHAN_LABEL = {
  zh: '其他频道', tw: '其他頻道',
  en: 'Elsewhere', ja: 'ほかのチャンネル', ko: '다른 채널',
  fr: 'Autres sites', es: 'Otros sitios', ru: 'Другие сайты', ar: 'قنوات أخرى',
};

function readingTools(lang) {
  const W = UX_TEXT[lang] || UX_TEXT.zh;
  return `<div class="ux-toolbar" role="group" aria-label="${esc(W.group)}">
  <button type="button" class="ux-tool ux-dark" id="darkToggle" title="${esc(W.dark)}" aria-label="${esc(W.dark)}" aria-pressed="false">
    <svg class="sun" viewBox="0 0 24 24" width="20" height="20" fill="currentColor" aria-hidden="true"><path d="M12,18A6,6 0 0,1 6,12A6,6 0 0,1 12,6A6,6 0 0,1 18,12A6,6 0 0,1 12,18M12,2A1,1 0 0,0 11,3V5A1,1 0 0,0 13,5V3A1,1 0 0,0 12,2M17,7A1,1 0 0,0 18,6A1,1 0 0,0 17,5A1,1 0 0,0 16,6A1,1 0 0,0 17,7M21,11A1,1 0 0,0 22,12A1,1 0 0,0 21,13A1,1 0 0,0 20,12A1,1 0 0,0 21,11M17,17A1,1 0 0,0 18,18A1,1 0 0,0 17,19A1,1 0 0,0 16,18A1,1 0 0,0 17,17M12,22A1,1 0 0,0 13,21V19A1,1 0 0,0 11,19V21A1,1 0 0,0 12,22M7,17A1,1 0 0,0 6,18A1,1 0 0,0 7,19A1,1 0 0,0 8,18A1,1 0 0,0 7,17M3,11A1,1 0 0,0 2,12A1,1 0 0,0 3,13A1,1 0 0,0 4,12A1,1 0 0,0 3,11M7,7A1,1 0 0,0 6,6A1,1 0 0,0 7,5A1,1 0 0,0 8,6A1,1 0 0,0 7,7Z"/></svg>
    <svg class="moon" viewBox="0 0 24 24" width="20" height="20" fill="currentColor" aria-hidden="true"><path d="M17.75,4.09L15.22,6.03L16.13,9.09L13.5,7.28L10.87,9.09L11.78,6.03L9.25,4.09L12.44,4L13.5,1L14.56,4L17.75,4.09M18.97,15.95C19.8,15.87 20.69,17.05 20.16,17.8C19.84,18.25 19.5,18.67 19.08,19.07C15.17,23 8.84,23 4.94,19.07C1.03,15.17 1.03,8.83 4.94,4.93C5.34,4.53 5.76,4.17 6.21,3.85C6.96,3.32 8.14,4.21 8.06,5.04C7.79,7.9 8.75,10.87 10.95,13.06C13.14,15.26 16.1,16.22 18.97,15.95M17.33,17.97C14.5,17.81 11.7,16.64 9.53,14.5C7.36,12.31 6.2,9.5 6.04,6.68C3.23,9.82 3.34,14.4 6.35,17.41C9.37,20.43 14,20.54 17.33,17.97Z"/></svg>
  </button>
  <button type="button" class="ux-tool ux-font" id="fontToggle" title="${esc(W.font)}" aria-label="${esc(W.font)}">
    <svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor" aria-hidden="true"><path d="M9.93,13.5h4.14L12,7.98M12,4l7,16h-2.5l-1.6-4H9.1l-1.6,4H5L12,4Z"/><path d="M17,3h5v2h-5z"/></svg>
  </button>
  <button type="button" class="ux-tool ux-read" id="readToggle" title="${esc(W.read)}" aria-label="${esc(W.read)}" aria-pressed="false">
    <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 3h6a4 4 0 0 1 4 4v14a3 3 0 0 0-3-3H2z"/><path d="M22 3h-6a4 4 0 0 0-4 4v14a3 3 0 0 1 3-3h7z"/></svg>
  </button>
  <button type="button" class="ux-tool ux-pal" id="palToggle" title="${esc(W.pal)}" aria-label="${esc(W.pal)}" aria-expanded="false" aria-controls="uxPalPanel">
    <span class="ux-pal-swatch" aria-hidden="true"></span>
  </button>
  ${palPanel(lang)}
</div>`;
}

/**
 * 页面配色面板（2026-11-27 第二次修正）。
 *
 * ★★ 上一版我把它做成"绿系 ↔ 暖纸"两色切换 —— 那是我自己想的，
 *    而**这套主题一共 9 套配色**，页脚那排色点就是它们（老吕：「底部不是有么」）。
 *    做成两色循环等于把 9 选 1 降级成 toggle，另外 7 套永远点不到。
 *
 * 现在：点 🎨 弹出一个小面板，9 套配色一屏看完，点哪个用哪个。
 *   · 数据直接取 `T.list()`（与页脚色点同一份 `_index.json`）——
 *     不复制一份清单，加新色系时这里自动多一个
 *   · 复用页脚的 `.pl-dot` 视觉语言（同样的圆点、同样的"当前项描边"）
 *   · 只改 `<html data-palette>` + cookie，机制与页脚完全一致，零网络请求
 */
function palPanel(lang) {
  const W = UX_TEXT[lang] || UX_TEXT.zh;
  /* ★ 只用各站自己的产物（铁律 8：不许 require('../../shared/…')）——
     `lib/theme.js` 是 shared/theme.js 生成到本站的那一份，
     它内部读 `lib/palettes-index.js`，与页脚色点用的是同一个数据源。 */
  let items = [];
  try { items = require('./theme').list(); } catch (e) { items = []; }
  if (!items.length) return '';
  /* 色系名按语言取（同 shared/theme.js 的 switcher） */
  const zhName = !lang || lang === 'zh' || lang === 'tw';
  const dots = items.map(it => {
    const c = (it.swatch && it.swatch[0]) || '#999';
    const nm = (zhName ? (it.name || it.key) : (it.name_en || it.name || it.key)) || it.key;
    return `<button type="button" class="pl-dot" data-palette="${esc(it.key)}" style="--c:${esc(c)}"`
      + ` aria-pressed="false" aria-label="${esc(nm)}" title="${esc(nm)}"></button>`;
  }).join('');
  return `<div class="ux-pal-panel" id="uxPalPanel" hidden role="group" aria-label="${esc(W.pal)}">
  <span class="ux-pal-cap">${esc(W.pal)}</span>
  <div class="ux-pal-dots">${dots}</div>
</div>`;
}

function footer(ctx) {
  const { lang } = ctx;
  const p = R.prefix(lang);
  const name = siteName(lang);
  const sub = siteSub(lang);

  /**
   * 极简页脚（2026-11-26，学茶网对齐老站 teadoc）。
   *
   * 老站页脚只有两行：
   *   首页 · 标签 · 分类 · 归档 · 隐私政策 · RSS · Sitemap
   *   © 2026 XueCha – Learn Tea with Old Lu · Powered by YeCha · TeaDoc
   *
   * 与默认页脚的差别有三处，都不是"少写几个字"的事：
   *   ① 没有品牌块 —— 页头已有大 logo 和大标题，页脚复述站名是噪音
   *   ② 有「分类」、有「隐私政策」，没有「老吕是谁 / 初衷」
   *      （那两页在顶栏，页脚再列一遍是重复）
   *   ③ 版权写法是 `© 年 站名` 一行，不是 `© 年 · 站名 版权所有`
   *
   * ★ 默认关闭：`footer.style` 不设就走原来的页脚，laolv 等站零影响。
   */
  const minimal = String(D.opt('footer.style', '')) === 'minimal';

  const pages = minimal ? [] : footerPages(lang);

  /* 有没有"联系我们"这一页：坐标或任一联系方式存在才算。
     ★ 与 views.contactPage 的判据必须一致，否则会出现"页脚有链接、点进去 404"。 */
  const hasContactPage = () => {
    const g = k => String(D.opt(k, '') || '').trim();
    const MAP = require('./map');
    /* 博客侧只认自己的命名空间（map.*），不回落企业信息 */
    if (MAP.has({ ns: 'blog' })) return true;
    return !!(g('blogger.email') || g('blogger.wechat') || g('blogger.weibo') || g('blogger.github'));
  };

  const nav = minimal
    ? [
      { href: p + '/', label: t(lang, 'nav.home') },
      { href: p + '/tag/', label: t(lang, 'nav.tags') },
      /* ★ 用 nav.cats（「分类」）不是 nav.category（「文章分类」）——
         老站页脚写的就是两个字"分类"。页脚是窄栏，短标签才对；
         「文章分类」是页面标题用的（那里需要完整）。 */
      { href: p + '/category/', label: t(lang, 'nav.cats') },
      { href: p + '/archives/', label: t(lang, 'nav.archive') },
      { href: p + '/privacy-policy.html', label: t(lang, 'nav.privacy') },
      /* ★ 联系页有入口才算"能用"（2026-12-02）：/contact 原来在博客域名上是 404，
         现在有地图与联系方式时才有这一页 —— 没配就自动不出这一项（见 footNav）。 */
      ...(hasContactPage() ? [{ href: p + '/contact', label: lang === 'zh' ? '联系' : 'Contact' }] : []),
      { href: p + '/feed', label: 'RSS' },
      { href: p + '/sitemap.xml', label: 'Sitemap' },
    ]
    : [
      { href: p + '/', label: t(lang, 'nav.home') },
      { href: p + '/tag/', label: t(lang, 'nav.tags') },
      { href: p + '/archives/', label: t(lang, 'nav.archive') },
      { href: p + '/sitemap', label: t(lang, 'ft.sitemap') },
      { href: p + '/feed', label: 'RSS' },
    ];

  const icpText = D.opt('site.icp', '');
  const icp = icpText
    ? { text: icpText, href: D.opt('site.icp_link', 'https://beian.miit.gov.cn/') }
    : null;

  /* 版权文案：`footer.copyright` 可配，支持 {{year}} / {{site}}。
     不配时极简模式给 `© 年 站名`（老站的样子），默认模式仍走 shell 的旧文案。 */
  const footNote = (() => {
    const raw = String(D.opt('footer.copyright', '') || '').trim();
    if (!raw) return '';
    return raw.replace(/\{\{year\}\}/g, String(new Date().getFullYear()))
      .replace(/\{\{site\}\}/g, name);
  })();

  /**
   * 其它频道的入口 —— 放页脚，不进页头（2026-11-26 老吕）
   *
   * 「学茶网要保持独立性，其他的频道导航都要以链接的方式新窗口打开，放底部，顶部不放。」
   *
   * ★ 用**专门的开关** `footer.channels=1`，不靠「顶部频道条关没关」去推断。
   *   那两件事本来就可以分开（有的站顶部留着、页脚也列一遍；有的两个都不要）。
   *   一个开关表达一件事，别让两个变量互相暗示。默认 0 → laolv 等站的页脚一行都不变。
   * ★ **不排除 blog 频道**：学茶网虽然跑的是博客程序，它自己不是「博客」那个站，
   *   laolv.org 对它来说就是"别的站"，该列出来。
   * ★ 语言跟着当前页走（nav.json 里有 9 种频道名），小标签用 CHAN_LABEL。
   */
  const chanLinks = [];
  let chanLabel = '';
  if (String(D.opt('footer.channels', '0')) === '1') {
    /* ★ 同样必须走 channelsOf()：页脚若拿全量，茶客的页脚会列出 laolv 七个频道
       —— 而页头只筛剩两个，同一个页面上下两处口径不一致是最难解释的。 */
    for (const c of (CH.channelsOf() || [])) {
      chanLinks.push({ href: c.href, label: CH.nameOf(c, lang) });
    }
    if (chanLinks.length) chanLabel = CHAN_LABEL[lang] || CHAN_LABEL.zh;
  }

  /**
   * 技术支持（2026-12-05 老吕第 3 条）：
   *   「所有的博客底部都要支持链接：技术支持：茶客，链接到博客频道。」
   *
   * ── 三条约束 ────────────────────────────────────────────────────────
   * ① **只多租户站出**。判据是 `BLOG_DOMAIN` 有没有配 —— 它就是
   *    `BH.baseDomain()` 的源。laolv.org / 学茶网 / kangri 这些**单站博客**
   *    跑的是同一个程序，但它们不在这套多租户平台里，页脚写「技术支持：茶客」
   *    等于把别人的平台挂在自己的站上。BLOG_DOMAIN 为空 → 一个字都不输出。
   * ② **地址从频道筛子派生**，不写死域名。茶客是 blog.chake.org，
   *    换个部署就是别的地址；写死会让下一个站点了跳到茶客去。
   *    `channelsOf()` 里 blog 频道的 href 就是「博客频道」首页（推介页）。
   * ③ **可覆盖**：option `footer.support` 写成 `名称|地址` 或只写 `名称`；
   *    写 `0` / `off` 关掉。这样单个站想改名字或摘掉都不用动代码。
   */
  const support = (() => {
    const raw = String(D.opt('footer.support', '') || '').trim();
    if (raw === '0' || raw.toLowerCase() === 'off') return null;

    let name = '';
    let href = '';
    if (raw) {
      const i = raw.indexOf('|');
      name = (i < 0 ? raw : raw.slice(0, i)).trim();
      href = i < 0 ? '' : raw.slice(i + 1).trim();
    }
    if (!href) {
      /* 没给地址（或压根没配）→ 从筛子取「博客频道」。
         ★ 取不到就整段不出，绝不回落到 CHANNELS 全量里的 blog
           —— 那会跳过 SITE_CHANNEL_LINKS，指到域名外的老地址。 */
      const blog = (CH.channelsOf() || []).find(c => c.key === 'blog');
      if (!blog) return null;
      href = String(blog.href || CH.baseOf(blog) || '').trim();
    }
    if (!name) {
      /* 默认名字：只多租户站给「茶客」，其它站一律不出（见 ①） */
      if (!String(process.env.BLOG_DOMAIN || '').trim()) return null;
      name = '茶客';
    }
    if (!href) return null;
    return { name, href };
  })();

  return S.footer({
    /* ★ 传 lang：页脚里的配色切换器要按语言出字（2026-11-27） */
    lang,
    skin: {
      name,
      tagline: sub,
      intro: '',
      footNote: '',
    },
    current: 'blog',
    minimal,
    minimalNote: footNote || undefined,
    /* ★★ 配色切换器（2026-11-27）：留墨主题下必须关掉。
       留墨的颜色是**规格书定死的**（`docs/主题-留墨-设计规格.md` §2 的 79 个 token），
       页脚挂 8 个色点让用户随便换，等于把"100% 复制"变成一个可被用户破坏的承诺。
       而且那些色点用的是本站 palettes 的 8 个品牌色，与留墨色系完全冲突 ——
       实测它们确实漏在页面上（`button.pl-dot` 9 个可见）。
       ★ 其它版式行为不变：`footer.palette` 默认 '1'，只有设成 '0' 才关。 */
    /* ★ 留墨：颜色被规格书定死，不让用户破坏（理由见上）。
       若新主题用浅色页脚，配色浮层的白字会压白底隐形（手册坑#15）——
       届时在此按版式名加入，并在该主题内覆盖字色。 */
    /* ★ 2026-11-30 老吕定：多色设置「以后不要默认就有」。
       vitedoc 的灰页脚上那排色点既不是用户要的，还被白字压灰底隐形过。
       ★ 新主题默认不加配色器——要加必须显式进这张白名单。 */
    noPalette: ['liumo', 'vitedoc', 'kangri'].includes(layoutOf(ctx))
      || String(D.opt('site.kind', '')) === 'kangri'
      || String(D.opt('footer.palette', '1')) === '0',
    chanLinks,
    chanLabel,
    support,
    nav,
    pages,
    about: { href: aboutHref(lang) },
    rights: t(lang, 'ft.rights'),
    ariaLabel: t(lang, 'ui.menu'),
    icp,
  });
}

const pagesCache = new Map();
function footerPages(lang) {
  /* 1 分钟一份，够跟上后台操作；★ 键必须带博客 id（同 aboutCache，多租户串站） */
  const key = D.cacheKey(lang + '|' + Math.floor(Date.now() / 60000));
  if (pagesCache.has(key)) return pagesCache.get(key);

  const pinned = String(D.opt('foot.pages', '') || '')
    .split(/[,，\s]+/).map(x => x.trim()).filter(Boolean).slice(0, 4);
  if (pinned.length) {
    const pick = [];
    for (const slug of pinned) {
      try {
        const r = D.open().prepare(`SELECT title, slug FROM contents
          WHERE ${D.PUB()} AND type='page' AND slug=?`).get(slug);
        if (r) pick.push({ href: R.pagePath(lang, r.slug), label: r.title });
      } catch (e) { /* 单条查不到就跳过，不影响其余 */ }
    }
    if (pagesCache.size > 40) pagesCache.clear();
    pagesCache.set(key, pick);
    return pick;
  }

  let rows = [];
  try {
    rows = D.open().prepare(`SELECT title, slug, COALESCE(nofoot,0) AS nofoot FROM contents
      WHERE ${D.PUB()} AND type='page'
      ORDER BY "order", id LIMIT 12`).all();
  } catch (e) {
    try {
      rows = D.open().prepare(`SELECT title, slug FROM contents
        WHERE ${D.PUB()} AND type='page'
        ORDER BY "order", id LIMIT 12`).all();
      rows = rows.filter(r => !/demo/i.test(r.slug)).map(r => ({ ...r, nofoot: 0 }));
    } catch (e2) { rows = []; }
  }
  const out = rows
    .filter(r => !Number(r.nofoot))
    .slice(0, 4)
    .map(r => ({ href: R.pagePath(lang, r.slug), label: r.title }));
  if (pagesCache.size > 40) pagesCache.clear();
  pagesCache.set(key, out);
  return out;
}


/* 版式 CSS。色系**不在这里** —— 它由 shared/shell.js 的 head 统一内联，
 * 七站同一份 palettes.css，换色只改 <html data-palette>（见 shared/theme.js）。
 *
 * ★★ 2026-11-26 改成**外部文件**（原来内联 <style>）。
 *
 * 为什么改：内联 CSS 是 90 KB，而页面 HTML 的 Cache-Control 是 no-cache
 * （登录态、评论、收藏都靠服务端渲染，不能整页长缓存）。
 * 结果就是 —— **每看一页都要把 90 KB CSS 重新下载一次**，
 * 而这份 CSS 在所有页面、所有访客之间是完全一样的，本该只下一次。
 * 实测：HTML 135 KB 里 100 KB 是 CSS（74%），body 只有 32 KB。
 *
 * 现在：CSS 走 `/theme.css?v=<内容哈希>`，在静态白名单外单独一个路由，
 * 发 `max-age=31536000, immutable` —— 一年，且不用再验证。
 * HTML 从 135 KB 降到 ~35 KB，第二次访问起 CSS 完全不出请求。
 *
 * ★ 版本号必须是**内容哈希**（见 theme-css.js 的 bundleHash），不是构建时间：
 *   用启动时间的话每次重启都换 URL，用户缓存全废，等于没缓存。
 * ★ 出错兜底：拼不出 CSS 或没有哈希时，回退到内联 <style> ——
 *   宁可大一点也**不能让页面裸奔**。
 */
/**
 * 本页要用哪套版式（2026-11-30）
 * ★ 版式与"站点身份"是两件事，不能再绑在一起：
 *   抗战记忆是独立站，整站走平台默认版式（laolv）+ 纸墨色系，
 *   只有专题/编年/论坛这些结构性页面保留源站布局。所以 `ctx.layout` 必须能覆盖
 *   `blog.layout` —— 否则一个站只能有一套版式。
 * ★ 不传 ctx.layout 时行为与以前完全一致（读 blog.layout，读不到回落 laolv）。
 */
function layoutOf(ctx) {
  /* 空串 = 没指定，必须回落 blog.layout（传 '' 是"用默认"，不是"覆盖成空版式"） */
  const want = ctx && ctx.layout ? String(ctx.layout) : '';
  if (want) return CSS.layoutDir(want);
  return CSS.layoutDir(D.opt('blog.layout', '') || 'laolv');
}

/**
 * 是否显示平台频道（页头横带 + 侧栏分组 + 手机菜单，三处共用）
 * ★ 独立站（`site.show_channels=0`）一个都不出现；默认开启，其他站零影响。
 *
 * ★★ 租户子域一律不显示（2026-12-05，老吕：「默认主题还有这些：频道 / 源码 /
 *    论坛 / 博客集 / WordPress / Typecho / 统计」）。
 *    原因不是"难看"，是**语义错了**：`xxx.chake.org` 是博主自己的独立博客，
 *    不是平台门户的子页面。在人家家里挂一排"别的频道"，等于告诉读者
 *    「你正在看的这个博客只是某门户下面的一个栏目」，博主不会愿意。
 *    而且筛到最后只剩「首页」「论坛」两条、**指向同一个 https://chake.org/**，
 *    两条一样的重复外链，点了都离开这个博客。
 *    ⇒ 判据用"当前请求有没有子域"，不靠站点 option：
 *      option 是**站点级**的，一个租户关不掉、平台也不想关；
 *      而这件事是**主机级**的（主站要、租户不要），必须按请求算。
 *    平台主站与聚合站（blog.chake.org）仍然显示（筛过的那几个），
 *    那里确实是门户，需要互相导流。
 */
function showChannels() {
  if (String(D.opt('site.show_channels', '1')) === '0') return false;
  try {
    const BH = require('./blog-host');
    const cur = BH.current();
    try { require('fs').appendFileSync('D:/AI/老吕/stat/tmp/dbg2.log',
      'showChannels cur=' + JSON.stringify(cur && cur.subdomain) + ' agg=' + BH.isAgg() + '\n'); } catch (e) {}
    /* 有 subdomain = 正在看某个博主的站 → 不挂门户频道 */
    if (cur && String(cur.subdomain || '')) return false;
  } catch (e) {
    /* 取不到作用域时按老行为（显示），宁可多显示也不要让整页 500 */
  }
  return true;
}

/**
 * 站点级 CSS 追加（2026-12-01）
 * ---------------------------------------------------------------------------
 * 独立站可以在平台版式之上补几条**只属于自己**的规则，而不去改 themes/laolv
 * （那份被 7 个站共用，改一处等于改七个站）。
 *
 * ★ 抗战记忆为什么需要它：它是长文史料站，源站正文是 880px
 *   （`themes/kangri/theme.css` 的 `@media(min-width:1280px) html body .article-content{max-width:880px}`）。
 *   走平台 laolv 版式后，正文被 `max-width:40em`(=680px) 卡死 ——
 *   中栏 827 它只占 680，两侧各空 73px，长文读起来是一条窄带，大屏上更明显。
 *
 * ★★ 老吕 2026-12-01 两次要求：「中间的文章显示不对，太窄」→「应该按百分比显示」。
 *   所以要的是**跟着视口比例走的百分比**，不是另一个固定值。
 *   中栏本身是 `minmax(0, 1fr)`，正文取 `max-width:none` 就等于 100% 填满中栏，
 *   宽度完全由视口决定（1920→904 / 1440→827 / 1366→769 / 1280→690 / 390→358）。
 *
 * ★ 代价必须写清楚：这样行宽会到 49–54 字，超出平台「30–45 字」的口径
 *   （`tools/check-cn-render.js` 因此对 kangri 文章页放行，依据就是上面这句用户指令）。
 *   我先前给过 45em(=765px) 的折中，老吕否掉了 —— **他要的是一致性，不是继续调数字**。
 *   ★ 将来若再想收紧，改这一行即可，闸门的例外也要一起收回。
 *
 * ★ 只对文章/独立页生效（page-post / page-page），列表页与首页一行不动。
 */
function siteExtraCss(ctx) {
  /* ★ 2026-12-02：这里原来是给 kangri 单独注入 `.article-content{max-width:none}`，
     用来绕开主题里写死的 40em。现在 40em 已经从 themes/laolv/theme.css 拿掉了，
     注入变成纯冗余 —— 而且"只有某个站特殊"这种分叉最容易在下一次改动里失配。
     函数保留（调用点不动），返回空串。真要按站点区分宽度，走 --wrap 而不是这里。 */

  /* ★ 2026-12-04：改成**页面级**追加的通用出口（`ctx.extraCss`）。
     起因是新的 `/domains`（申领博客地址）要一套自己的卡片样式，
     而它不属于任何一个主题：哪个版式打开都该是同一个样子。
     往 theme.css 里写 = 只对 laolv 生效（茶客用 laolv 是巧合，不是设计）；
     在 body 里塞 <style> = 样式表落在文档中间，还容易被后面的选择器盖掉。
     ★ 不传就返回空串 —— 其它页面 HTML 一个字节不变（判据：md5 对比）。 */
  const own = ctx && ctx.extraCss ? String(ctx.extraCss) : '';
  return own ? '<style>' + own + '</style>' : '';
}

function inlineCss(ctx) {
  const layout = layoutOf(ctx);
  const hash = CSS.bundleHash(layout);
  const siteCss = siteExtraCss(ctx);
  if (hash) {
    /* 非本站默认版式的页面必须带上 `l=`：同一个 /theme.css 路由只按 blog.layout 拼 CSS，
       不带参数就会拿到另一套版式的样式（页面 200、样式全错）。
       URL 里带的是内容哈希，两套版式各自缓存、互不干扰。 */
    const dflt = CSS.layoutDir(D.opt('blog.layout', '') || 'laolv');
    const extra = layout === dflt ? '' : `&l=${encodeURIComponent(layout)}`;
    return `<link rel="stylesheet" href="/theme.css?v=${esc(hash)}${extra}">` + siteCss;
  }
  const css = CSS.themeCss(ctx.palette, layout);
  if (css) return `<style>${css}</style>` + siteCss;
  return `<link rel="stylesheet" href="/theme/laolv/theme.css?v=${esc(ctx.build || '1')}">` + siteCss;
}

function page(ctx) {
  const lang = ctx.lang || 'zh';
  const dir = isRtl(lang) ? ' dir="rtl"' : '';
  const palette = ctx.palette || ctx.theme || CSS.DEFAULT_PALETTE;
  const LAY = layoutOf(ctx);
  /* ★ 标题里的站点名只出现一次（2026-11-30）。
     专题页/编年/纪念页的视图标题**自己已经带了站点名**（'抗战编年 · ' + siteLabel()），
     这里再拼一次就成了「抗战编年 · 抗战记忆 · 抗战记忆」——
     这不是显示问题，SEO 里 title 重复会削弱关键词权重。
     判据：已经以「· 站点名」结尾就不再追加。 */
  const SN = siteName(lang);
  const rawTitle = String(ctx.title || '').trim();
  const title = rawTitle
    ? (rawTitle === SN || rawTitle.endsWith(' · ' + SN) ? rawTitle : `${rawTitle} · ${SN}`)
    /* ★ 副标题为空时不要拼「站名 · 」—— 新装的站首页 <title> 会变成
       「我的站点 · 」，末尾那个点看起来像少了一半。 */
    : (String(siteSub(lang) || '').trim() ? `${SN} · ${siteSub(lang)}` : SN);
  /* ★★ 2026-12-11（G1d 抓到）：全新装的站，desc 与 canonical 是空的。
     · `desc` 只取「页面自己的 desc」和「站点副标题」，而新装的站副标题没填 →
       首页 <head> 里没有 meta description，也没有 og:description。搜索引擎与
       分享卡片读到的是空；这不报错，只是每个新站都少一块。
     · `canonical` 只有列表页/翻页显式传（views.js），首页压根没传 → 一个
       canonical 都没有。规范上首页是最该有 canonical 的那一页。
     兜底不改已有行为：ctx.desc / siteSub / ctx.canonical 有值时一律优先用原值。 */
  const desc = String(ctx.desc || siteSub(lang) || '').trim() || SN || '';
  const canonPath = String(ctx.path || '/').split('?')[0] || '/';
  const canon = ctx.canonical || (ctx.origin ? ctx.origin + canonPath : '');
  const side = ctx.noSide ? { left: '', right: '' } : sidebar(ctx, ctx.sideType);
  const hasSide = !!(side.left || side.right);
  const cls = [hasSide ? '' : 'nowrap', side.left ? 'with-l' : '', side.right ? 'with-r' : '']
    .filter(Boolean).join(' ');

  /* ★ 企业站也注入统计（2026-12-03 改口径）。
     2026-12-02 曾在这里排除 company 域名，理由是「记到博客头上会污染」——
     当时的判据是「一个 site_id 只能代表一个域名」。
     现在口径变了：laolv.org 的**所有频道共用一个 site_id，靠 host 区分**
     （host 由 /collect 从浏览器 location.host 取得，是真实域名，不会串）。
     ⇒ 排除它反而成了漏洞：company.laolv.org 一个 PV 都统计不到。
     判据：共用一个 site_id 是否会让两个域名串数据 —— 答案是不会，聚合表 dim='host'
     与「受访域名」面板都按 host 分开算（实测 7ms，各频道 PV/UV/会话都独立）。
     ★ 仍然保留 ctx.corpHost 的语义（企业站版式），只是不再用它决定要不要统计。 */
  const stat = statScript();

  /**
   * 外观菜单的交互（2026-11-27，只为「留墨」）。
   *
   * 只做四件事：读已存的偏好标记选中项、点按钮开关菜单、点选项应用+存、点外部/Esc 关闭。
   * ★ 内联而不是放进 public/blog.js：
   *   共用脚本改一处会影响所有站；这段代码在别的版式里是死代码。
   *   放在 page() 里用版式判断输出，只影响 liumo 一个站。
   * ★ 应用偏好**不在这里**做 —— 那件事必须在 <head> 里更早执行（防 FOUC），见 extra 那段。
   *   这里只负责在用户**主动切换**时应用。
   * ★ `apply` 里先 remove 再 add：三态之间互斥，不能出现 html 同时有 light 和 dark。
   */
  /* ── 外观菜单的交互（留墨 / 简白 共用一份实现，前缀不同）────────────
   * 只做四件事：读已存偏好标选中项、点按钮开关菜单、点选项应用+存、点外部/Esc 关闭。
   * ★ 前缀（lm / jb）在**服务端**确定并写进脚本 —— 运行时猜前缀只会多一处出错点。
   * ★ 应用偏好**不在这里**做：那件事必须在 <head> 里更早执行（防 FOUC），见 extra 段。
   * ★ `apply` 先 remove 再 add：三态互斥，不能出现 html 同时有 light 和 dark。
   */
  const _layJs = LAY;
  const _pfx = _layJs === 'jianbai' ? 'jb' : 'lm';
  const appearJs = (['liumo', 'jianbai'].indexOf(_layJs) < 0) ? '' :
    `<script>(function(){try{
var K='theme',root=document.documentElement;
var btn=document.querySelector('.${_pfx}-app-btn'),menu=document.querySelector('.${_pfx}-app-menu');
if(!btn||!menu)return;
var items=[].slice.call(menu.querySelectorAll('.${_pfx}-app-i'));
function apply(v){root.classList.remove('light','dark');if(v==='dark'||v==='light')root.classList.add(v);}
function mark(v){items.forEach(function(b){b.setAttribute('aria-checked',String(b.getAttribute('data-${_pfx}-val')===v));});}
function close(){menu.removeAttribute('data-open');btn.setAttribute('aria-expanded','false');}
mark(localStorage.getItem(K)||'auto');
btn.addEventListener('click',function(e){e.stopPropagation();
if(menu.hasAttribute('data-open')){close();}else{menu.setAttribute('data-open','');btn.setAttribute('aria-expanded','true');}});
items.forEach(function(b){b.addEventListener('click',function(){
var v=b.getAttribute('data-${_pfx}-val');
try{localStorage.setItem(K,v);}catch(e){}
apply(v);mark(v);close();});});
document.addEventListener('click',close);
document.addEventListener('keydown',function(e){if(e.key==='Escape')close();});
}catch(e){}})();</script>`;
  const headHtml = S.head({
    title, desc,
    canonical: canon,
    noindex: !!ctx.noindex,
    /* ★ 站点可覆盖图标（2026-11-30）。老吕：「icon 图标用 kangri 网站图标」。
       公共图标是七站共用的（gen-icons 打进 icons.js 的 base64），
       直接改公共文件会让 laolv/xuecha 也变成抗战的图标 —— 所以按站点覆盖：
         site.favicon       → 替换 favicon.svg
         site.touch_icon    → 替换 apple-touch-icon
         site.theme_color   → 替换主题色（手机状态栏）
       没配的站仍用公共那套，一行不变。 */
    icons: siteIcons(),
    manifest: '/site.webmanifest',
    /* 企业站没有 RSS（2026-12-02）：不要在 head 里挂一条 /feed 订阅。
       company 域名下 /feed 是 301 回博客的 —— 挂上去等于把读者送去别人的订阅。 */
    rss: String(ctx.pageType || '').startsWith('corp-') ? null
      : { href: R.prefix(lang) + '/feed', title: siteName(lang) },
    og: {
      type: ctx.isPost ? 'article' : 'website',
      title: ctx.title || siteName(lang),
      desc,
      image: ctx.ogImage || '',
      url: canon,
    },
    /* ★ 2026-12-02：这条管线一直是断的 —— shell.js:47 收 `opt.jsonld` 就输出
       <script type="application/ld+json">，但 layout.js 从来没往这里传过值，
       全站也就从没有一个页面带结构化数据。
       现在原样转发；谁传谁有，不传（ctx.jsonld 为空）一行不输出，
       其它六站的 HTML 字节完全不变。 */
    jsonld: ctx.jsonld || '',
    css: { full: inlineCss(ctx) },
    extra: [
      ctx.hreflang || '',
      /* ★ 偏好在 <head> 里最早生效，避免"白屏闪一下再变暗"（FOUC）。
         只做三件极轻的事：读 localStorage、给 <html> 加 class、设字号变量。
         key 与老站一致（xc-dark / xc-font / xc-reading），老用户迁过来偏好能接上。
         ★★ 只对 teadoc 版式输出：laolv 主题没有 .dark / .reading-mode /
            --reading-font-size 这套东西，脚本在那边是死代码，
            还会让 laolv 的 HTML 字节变化 —— 共用文件改一处就该只影响该影响的站。 */
      (LAY !== 'teadoc') ? '' :
      `<script>(function(){try{var d=document.documentElement;
var dk=localStorage.getItem('xc-dark')==='1';if(dk)d.classList.add('dark');var F=['15.8px','17px','18.5px'];var f=parseInt(localStorage.getItem('xc-font')||'0',10);
if(!isNaN(f)&&F[f])d.style.setProperty('--reading-font-size',F[f]);
if(localStorage.getItem('xc-reading')==='1')document.addEventListener('DOMContentLoaded',function(){document.body.classList.add('reading-mode');});
}catch(e){}})();</script>`,
      /* ── 留墨（liumo）的明暗偏好，同样在 <head> 里最早生效 ──────────────
       * ★ 为什么必须有这一段：liumo 的三态（跟随系统/深色/浅色）靠 `<html>` 的 class。
       *   如果等 DOMContentLoaded 才加，深色用户会先看到一帧米白底 → **白屏闪一下**。
       *   skk.moe 原站就是这么做的（它的 .light/.dark 直接写在 html 上）。
       * ★ key 用 `lm_theme`，与 teadoc 的 `xc-dark` 分开：
       *   两套主题的取值语义不同（一个是 '1'，一个是 'auto|dark|light'），
       *   共用一个 key 会在切主题时互相污染。
       * ★ 只对 liumo 输出 —— 其它版式没有 .light/.dark 那套 token，这段是死代码，
       *   而且会让它们的 HTML 字节变化（共用文件改一处就只该影响该影响的站）。
       */
      /* 留墨 / 简白 都要在 <head> 里极早应用明暗偏好（防白屏闪一帧）。
         ★ 两个版式共用同一个 key `theme`：它们是"站点的明暗偏好"，
           不是"某个主题的偏好" —— 用户换主题时偏好应该跟着走，不是重置。
           这也是 SimpleTheme 自己用的键名（`localStorage.getItem('theme')`）。 */
      (['liumo', 'jianbai'].indexOf(LAY) < 0) ? '' :
      `<script>(function(){try{var v=localStorage.getItem('theme')||localStorage.getItem('lm_theme');
var d=document.documentElement;
if(v==='dark'||v==='light'){d.classList.add(v);}
}catch(e){}})();</script>`,
      `<script src="/blog.js?v=${esc(ctx.build || '1')}" defer></script>`,
      ctx.head || '',
    ].filter(Boolean).join('\n'),
  });

  /* ★★ body 上加 `layout-<版式名>`（2026-11-28）。
     原来只有 `page-home` 这类页面类型类，**没有任何主题标识** ——
     于是主题 CSS 里所有 `body.xxx` 的规则都匹配不上（页面 200、不报错，
     只有量计算值才看得见）。
     ★ 加一个类名对其它主题无影响：它们的规则不依赖 body 类，
       新增的这个只是给需要"整页级"样式的主题一个钩子。 */
  /* ★★★ `ctx.bare`（2026-12-02，企业站功能包）：
     企业站的顶栏与页脚和博客 shell 是**两种东西** ——
     博客有七站互跳的频道条，企业站要的是「电话 + 索取样品」和四列页脚。
     硬把企业站塞进 shell，两边都会难看。

     做法：corp 页面传 `bare:true`，body 自带完整骨架（header/main/footer）。
     ★ 默认 false —— 其它任何页面都走原来的 shell，**HTML 字节一个不变**
       （判据：`md5` 对比开启前后，非 corp 页面必须完全一致）。
     ★ head 仍然由这里出：SEO/OG/hreflang/统计脚本/主题 CSS 全复用一套，
       不在 corp 里复制第二份 —— 那才是真正会走样的地方。 */
  const inner = ctx.bare
    ? String(ctx.body || '')
    : `${header(ctx)}
${ctx.preMain || ''}
<div class="wrap ${cls}">
  ${side.left}
  <main class="main">${ctx.body}</main>
  ${side.right}
</div>
${footer(ctx)}`;

  return `<!DOCTYPE html>
<html lang="${esc(htmlLang(lang))}"${dir}>
<head>
${headHtml}
</head>
<body class="page-${esc(ctx.pageType || 'home')} layout-${esc(LAY)}">
${inner}
${stat}
${appearJs}
${ctx.foot || ''}
</body>
</html>`;
}

/**
 * 统计脚本（一行，永久形态）
 *
 * ★★★ 2026-11-26 修一个**会让统计静默消失**的逻辑矛盾。
 *
 * 老吕：「xuecha 统计系统又忘记加了？」——查下来不是"忘记加"，
 * 是**加了却不输出**，而且页面上一点提示都没有。三站里两站是 0 个脚本：
 *   laolv.org        1 个 ✓（foot 空 → 走标准注入）
 *   xuecha.org       0 个 ✗
 *   test.xuecha.org  0 个 ✗
 *
 * 原因：`stats.foot` 里存着一段 s.js（历史迁移时贴进去的），于是
 *   ① `hasOwnSjs = true` → 判定"用户自带脚本" → **不注入** standard 那行
 *   ② 但紧接着 `rest` 又用正则把 s.js **无条件删掉**
 *   ⇒ 两处互相抵消，最终一个脚本都不剩。
 *
 * 语义应该是这样的（现在按这个重写）：
 *   ① 先把**程序自己上次注入的整段**（`<!-- stat:begin -->…<!-- stat:end -->`）
 *      连同里面的脚本一起去掉 —— 它是残留，不是用户意图；
 *   ② 再去掉旧站迁移遗留的 `tj.51puer.com` 脚本；
 *   ③ 然后看剩下的 foot 里**还有没有** s.js：
 *      有 → 那是用户**真的**想用自己的（比如换成别的统计服务），保留、不注入；
 *      没有 → 用 site_id 注入标准那行。
 *
 * ★ 三条硬要求：
 *   · `stats.enabled=0` 一个字都不输出（后台关掉要真的关掉）；
 *   · `stats.site_id` 为空不输出 —— 别人 fork 一个站，页面不能印着**我们的**统计 ID；
 *   · **必须有输出或有明确原因**：配了 site_id 却因为 foot 里残留下错 ID 的脚本而
 *     什么都不输出，是最坏的形态（页面 200、数据为 0、没人知道）。
 *     所以下面加了一条兜底：清完残留后如果既没用户脚本、又没有 site_id，
 *     且 foot 原本有 s.js —— 打一行 stderr 警告。
 */
function statScript() {
  /* ★ 站点级硬开关（2026-11-30）：`STAT_ENABLED=0` 时**整段不注入**，连警告都不打。
     独立站（kangri.org）不挂 stat.laolv.org —— 那是 laolv.org 的域名。
     ★ 原来只认 DB 里的 `stats.enabled`，环境变量写了等于没写（踩过一次）。 */
  if (String(process.env.STAT_ENABLED || '') === '0') return '';
  if (String(D.opt('stats.enabled', '1')) === '0') return '';

  /* ★ 兜底不再写死 stat.laolv.org（2026-11-30 老吕：「默认统计都是链接到
     stat.laolv.org 去统计，所有统计模块默认也不安装」）。
     现在：**没配 origin 就整段不注入** —— 新站默认没有统计，要用就显式配。
     ★ laolv.org 不受影响：它的 stats.origin 一直显式存在 options 表里。
     写死兜底的坏处是"什么都不做"就等于把访客数据送去别人的域名，
     而且新站作者根本不知道这件事。 */
  const origin = (D.opt('stats.origin', '') || process.env.STAT_ORIGIN || '')
    .replace(/\/+$/, '');
  if (!origin) return '';
  const siteId = String(D.opt('stats.site_id', '') || process.env.STAT_SITE_ID || '').trim();
  const rawFoot = String(D.opt('stats.foot', '') || '');

  const SJS_RE = /<script[^>]+src=["']?https?:\/\/[^"'\s>]+\/s\.js[^>]*>\s*<\/script>/gi;

  /* ① 去掉程序自己注入的整段（含标记与其中的脚本）。
     ★ 两种标记都要清：`stat:begin/end`（当前格式）和 `statx:begin/end`（旧拼写）。
       只清标记不清整段的话，里面那个脚本会被下面当成"用户自己的"保留下来 ——
       这正是 xuecha 那段的形态（`statx:` 包着一个 **ID 打错** 的 s.js）。
     ★ `[\s\S]*?` 非贪婪：foot 里可能有多段，逐段匹配，不能一口吃到底。 */
  let foot = rawFoot
    .replace(/<!--\s*stat:(begin)\s*-->[\s\S]*?<!--\s*stat:end\s*-->/gi, '')
    .replace(/<!--\s*statx:(begin)\s*-->[\s\S]*?<!--\s*statx:end\s*-->/gi, '')
    /* 只剩半截标记（有人手改坏了）也要清掉，否则留下的脚本会被误判 */
    .replace(/<!--\s*statx?:(begin|end)\s*-->/gi, '')
    /* 旧站迁移遗留的 51puer 统计 */
    .replace(/<script[^>]+src=["']?https?:\/\/tj\.51puer\.com\/[^>]*>\s*<\/script>/gi, '');

  /* ② 剩下的 s.js 才是"用户自己贴的" */
  const hasOwnSjs = SJS_RE.test(foot);
  SJS_RE.lastIndex = 0;   // 带 g 的正则 test 过之后 lastIndex 要复位

  let main = '';
  if (!hasOwnSjs) {
    if (siteId) {
      /* ★ 2026-12-11 起不再输出 `<!-- stat:begin -->` / `<!-- stat:end -->` 标记。
         老吕要求"页面的注释全部清除"。这两个标记原本有两个用途：
           ① 让下一次渲染能把"自己上次注入的整段"识别出来清掉；
           ② 人肉排查时看得出统计是哪一段。
         现在 ① 由上面第 1525 行那段正则继续兜底（它读的是库里 foot 的**原始值**，
         不受这里影响，历史残留照样能清）；② 用 <script> 的 data-site 属性看就够了。
         ⇒ 功能零损失，页面源码干净。 */
      main = `<script async src="${esc(origin)}/s.js" data-site="${esc(siteId)}"></script>`;
    } else if (rawFoot.trim()) {
      /* ★ 最坏的形态：foot 里本来有脚本（已被当残留清掉），site_id 又没配
         → 一个脚本都不剩。这时必须让人知道，不能静默。 */
      console.error('[stat] stats.foot 里的统计脚本已被当作残留清理，但 stats.site_id 为空 → 本站不会上报任何数据');
    }
  }

  /* ③ 用户自己的 s.js 要保留，所以这里只在 hasOwnSjs 时才动 rest */
  const rest = (hasOwnSjs ? foot : foot.replace(SJS_RE, '')).trim();
  /* ★ 2026-12-11：不再输出 `<!-- footer:extra -->` 标记（页面注释清零）。
     它只是分隔符，渲染上没有任何作用；内容本身 (rest) 原样保留。 */
  const extra = rest ? `\n${rest}` : '';
  return main + extra;
}

function empty(lang, title, hint) {
  return `<div class="empty">${ICON.empty}<h3>${esc(title)}</h3>${hint ? `<p>${esc(hint)}</p>` : ''}</div>`;
}

module.exports = {
  page, header, footer,
  sidebar, sideLeft, sideLeftInner, sideRight, sideRightInner, sideNav,
  siteName, siteSub, withSite: siteName, empty, ICON, statScript, readingTools,
  /* ★ 博主身份（昵称/简介/身份/头像/首字）——多租户下按当前博客取。
     任何显示"作者是谁"的地方都必须调它，不许直接读 D.opt('blogger.nick')。 */
  bloggerOf,
};

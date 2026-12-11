'use strict';

const { t, tn } = require('../lib/i18n');
const { esc } = require('../lib/md');
const T = require('../lib/time');
const CH = require('../lib/chrome');
const S = require('../lib/shell');   // 前端重构 M2：页头页脚唯一实现（shared/shell.js）
const SK = require('../lib/skins');  // 七个频道的皮肤表（shared/skins.js）
const ICONS = require('../lib/icons');
const DB = require('../lib/db');
/* 首页右栏「最近更新的博客」（2026-12-04 P0-3）。只读博客库，读不到就整块不渲染。 */
const FEED = require('../lib/blog-feed');
const STATS = require('../lib/stats-cache');
/* 邮件是否启用（2026-11-25）。
 * 在 layout 里读而不是让每个页面传参：这一项决定"顶栏那个入口出不出来"，
 * 而它跟页面内容无关 —— 让 20 个调用点各传一次必然漏。
 * 读的是环境变量算出来的布尔值，没有 IO。 */
const MAIL = require('../lib/mail');

/* ★ 站点名走环境变量覆盖（2026-11-30）：同一份代码跑多个站，
   bbs.laolv.org 是「老吕论坛」，kangri.org 的论坛是「抗战记忆」。 */
const SITE = String(process.env.BBS_SITE_NAME || '').trim() || '老吕论坛';

/* 隐藏频道条时，右上角给一个"回主站"入口（2026-12-01）。
   ★ 不写死域名：独立站自己配 BBS_BACK_ORIGIN / BBS_BACK_LABEL。 */
const NO_CHAN = String(process.env.BBS_NO_CHAN || '') === '1';

/* ★ 品牌标记与 head 图标可被独立站覆盖（2026-12-01）
   论坛挂到别人站下（kangri.org/bbs）时，页头与标签页图标应该用**宿主站自己的**，
   而不是 laolv 的白色葫芦 + 蓝 favicon。两个都不设 = 老行为，bbs.laolv.org 零影响。
   · BBS_MARK  页头的小图标 URL（可以直接指宿主站的 /themes/<主题>/mark.svg）
   · BBS_ICONS 逗号分隔的 <link rel=icon> 列表；不设就用生成的那份 */
const MARK = String(process.env.BBS_MARK || '').trim() || '/mark-white.svg';
const ICONS_ENV = String(process.env.BBS_ICONS || '').trim();
/* ★ 主题色（手机状态栏）要单独一个 env：BBS_ICONS 只产出 <link rel=icon>，不带 <meta>。
   茶客顶栏是茶绿，状态栏还留着 laolv 蓝就露馅了 —— 而且这种差异在桌面上看不出来，
   只有手机端才看得到。不设 = 老行为，其它站零影响。 */
const THEME_COLOR = String(process.env.BBS_THEME_COLOR || '').trim();
const HEAD_ICONS_RAW = ICONS_ENV
  ? ICONS_ENV.split(',').map(s => s.trim()).filter(Boolean)
    .map(h => '<link rel="' + (/touch/.test(h) ? 'apple-touch-icon' : 'icon') + '" href="' + h + '"'
      + (/\.svg(\?|$)/.test(h) ? ' type="image/svg+xml"' : '') + '>').join('\n')
  : ICONS.HEAD_LINKS;
/* 值会进 HTML 属性，先按颜色字面量校验一遍（env 是我们自己填的，也不省这一道） */
const HEAD_ICONS = /^#[0-9a-f]{3,8}$/i.test(THEME_COLOR)
  ? HEAD_ICONS_RAW.replace(/\s*<meta name="theme-color" content="[^"]*">/, '')
    + '\n<meta name="theme-color" content="' + THEME_COLOR + '">'
  : HEAD_ICONS_RAW;
/* ★ 关于 / 隐私政策 / 版权 指向本站还是 laolv（2026-12-04）
   茶客的隐私政策不能写着 laolv 的名字，所以这三条链要指向自己（/about、/privacy-policy、
   以及本域名的首页）。但 bbs.laolv.org 没有这三页文件 —— 一刀切改成站内会让它变 404。
   所以做成开关：设 1 = 指向本站（需要 data/pages/ 下真的有文件），不设 = 老行为。 */
const LOCAL_PAGES = String(process.env.BBS_LOCAL_PAGES || '') === '1';
const BACK_TO = String(process.env.BBS_BACK_ORIGIN || '').trim();
const BACK_LABEL = String(process.env.BBS_BACK_LABEL || '').trim() || '回主站';
/* ★ 语言切换入口（2026-12-04）：BBS_LANG_SWITCH=0 时右上角不出现 EN/中文。
   为什么要有这个开关：茶客定了「先不做英文站」（老吕 12-04），
   可右上角那个 EN 还在 —— 点进去是一片没翻译的英文壳子，比没有更糟。
   默认开，bbs.laolv.org 与其它频道零影响。 */
const LANG_SWITCH = String(process.env.BBS_LANG_SWITCH || '1') !== '0';
/* ★ 手机页头只留 LOGO + 右三横，其余入口进整屏抽屉 + 金刚区（2026-12-04 茶客）。
   老吕：「logo 和三一定要在最顶部」。
   ★ 为什么做成 env 而不是写死：同一个 bbssrv 跑着 bbs.laolv.org / kangri.org/bbs
     等多个站，那些站的手机页头是"品牌 + 语言 + 登录 + 三横"，能在页头直接
     看到语言切换。一处没验过就全换掉，等于把几个站的可用性押在一次改动上。
   ★ 打开它必须**同时**给 wap.auth（下面那段），否则手机上没地方登录 ——
     shell.css 里 `.sh-hd--wapgrid .sh-acts > *:not(.wap-nav){display:none}`
     会把这几个按钮收掉，两处是**一对**。 */
const WAP_GRID = String(process.env.WAP_GRID || '') === '1';
const ORIGIN = (process.env.PUBLIC_ORIGIN || 'http://127.0.0.1:3400').replace(/\/$/, '');
const BLOG = (process.env.BLOG_ORIGIN || 'https://laolv.org').replace(/\/$/, '');
const pre = lang => (lang === 'en' ? '/en' : '');

/* ── 统计接入（2026-11-26）────────────────────────────────────────────────
 * 老吕：「xuecha 统计系统又忘记加了？规范干什么用的」
 * 那次是博客；这一轮把论坛 / 源码 / 博客集也接上（规范 §0「埋点」那行）。
 *
 * ★ 铁律 8：本站是**独立程序**，不 require 共享实现 —— 这段在三个站各有一份，
 *   内容一样，但各自自包含（fork 出去也能单独跑）。
 * ★ 默认值空 → 不渲染。别人 fork 一个论坛，页面上不能印着**我们的**统计 ID。
 * ★ 只认 `STAT_SITE_ID`（env）。不读 settings 表：这一项跟页面内容无关，
 *   跟"部署在哪个域名"有关，属于部署配置而不是站点内容，放 env 最不容易漏。
 * ★ 一行、永久形态：以后加功能都在统计服务端做，这里永不改。
 *   见 docs/统计代码设计.md §7 / §10.5。
 */
const STAT_ORIGIN = (process.env.STAT_ORIGIN || 'https://stat.laolv.org').replace(/\/+$/, '');
const STAT_SITE = String(process.env.STAT_SITE_ID || '').trim();
const STAT_OFF = String(process.env.STAT_ENABLED || '1') === '0';

function statScript() {
  /* ★ 白名单校验：site_id 会进 HTML 属性。它来自 env（我们自己填），
     但一旦有人填错带上引号，就是属性逃逸 —— 只放行 [a-z0-9] 最省心。 */
  if (STAT_OFF || !/^[a-z0-9]{4,32}$/i.test(STAT_SITE)) return '';
  return `<script async src="${STAT_ORIGIN}/s.js" data-site="${STAT_SITE}"></script>`;
}

const ICON = {
  search: '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"><circle cx="11" cy="11" r="6.6"/><path d="M19.8 19.8 15.6 15.6"/></svg>',
  chat: '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M20.4 12.4a7.4 7.4 0 0 1-10.7 6.6L4.2 20.3l1.3-5.4A7.4 7.4 0 1 1 20.4 12.4z"/></svg>',
  eye: '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M2.4 12S6 5.8 12 5.8 21.6 12 21.6 12 18 18.2 12 18.2 2.4 12 2.4 12z"/><circle cx="12" cy="12" r="2.7"/></svg>',
  menu: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"><path d="M4 7h16M4 12h16M4 17h16"/></svg>',
  /* ★ bell / mail 换 20 网格（2026-12-05 老吕：「右上角通知和私信的线性图片根本看不清」）
     --------------------------------------------------------------------------------
     原来：viewBox 24 + 16px 显示 + stroke 1.7 → 实笔画 1.7×(16÷24) = **1.13px**。
     两个问题叠在一起：
       ① 0.667 是**非整数缩放**，24 网格里的贝塞尔曲线被压进 10.7px 的有效区，
          抗锯齿把两侧像素都染成半透明 —— 看起来是"灰糊"，不是"小"。
       ② 1.13px 落在最差的区间：既没有 1px 的清晰度，也没有 2px 的扎实。
     同一排的搜索放大镜早就是 20 网格 17px stroke 2（实笔画 1.70px），
     所以"这两个偏细"不是错觉，是它们**漏掉了那次加粗**。
     现在：20 网格 + 19px + stroke 2 → 实笔画 1.90px，比放大镜再重一档
     （它们带未读徽章，是更高频的动作）。
     ★ 只改尺寸不改图形：铃铛的弧和信封的折角在 20 网格里要重画，
       重画就会和 bbs.css 里其它图标的观感不一致 —— 直接等比放大最稳。 */
  bell: '<svg viewBox="0 0 20 20" width="19" height="19" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M15 13.5V9.167a5 5 0 1 0-10 0V13.5L3.667 15h12.666L15 13.5z"/><path d="M8.167 17a2 2 0 0 0 3.666 0"/></svg>',
  mail: '<svg viewBox="0 0 20 20" width="19" height="19" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="2.5" y="4.5" width="15" height="11" rx="1.667"/><path d="m3 5.417 7 5.083 7-5.083"/></svg>',
  user: '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"><circle cx="12" cy="8.4" r="3.6"/><path d="M4.8 20.4a7.2 7.2 0 0 1 14.4 0"/></svg>',
};

function avatar(name, size, tone) {
  const n = String(name || '?');
  let h = 0;
  for (const c of n) h = (h * 31 + c.codePointAt(0)) % 360;
  const ch = n.replace(/[^\u4e00-\u9fa5A-Za-z0-9]/g, '').slice(0, 1).toUpperCase() || '?';
  const s = size || 40;
  const sat = tone === 'muted' ? 16 : 34;
  const satFg = tone === 'muted' ? 18 : 48;
  const lightFg = tone === 'muted' ? 40 : 28;
  return `<span class="av" style="width:${s}px;height:${s}px;`
    + `background:hsl(${h},${sat}%,93%);color:hsl(${h},${satFg}%,${lightFg}%);`
    + `font-size:${Math.round(s * 0.44)}px">${esc(ch)}</span>`;
}

/**
 * 右侧栏（用户卡 + 快捷动作 + 今日数据 + 热门）
 *
 * ★★★ 2026-11-28 去掉「私信」「通知」两行
 *   （老吕：「论坛有 2 个通知，是两套系统？合成一个。」）
 *
 * 原来同一页面上它们各出现**两次**，指向**同一个页面**，
 * 还各挂一个徽章显示**同一个数字**：
 *   页头 → 铃铛图标 `ICON.bell` + `.bell-n` 徽章 → `/account/notifications`
 *   侧栏 → 文字「通知」       + `.ua-n`    徽章 → `/account/notifications`
 *   页头 → 信封图标 `ICON.mail` + `.bell-n`         → `/messages`
 *   侧栏 → 文字「私信」       + `.ua-n`             → `/messages`
 * 用户看到两处都在跳"通知"、数字还一样，自然会以为这是两套系统。
 *
 * 现在归一：**页头图标是唯一入口**。三条理由：
 *   · 通知/私信是"高频快捷"，属于页头（任何页面一键到达）
 *   · 侧栏是"功能全集"（我的主页/收藏/账号/后台），
 *     通知不是"功能"而是"状态"，不该和设置项混在一列
 *   · 窄屏只收频道行（`.sh-hd-nav`），`.sh-acts` 仍在 → 移动端不丢入口
 *
 * ★ 侧栏仍保留「邮件通知」：那是**偏好设置**（要不要发邮件提醒），
 *   与页头铃铛不是同一个东西。判断方法：它跳的是 /account/notify（设置页），
 *   不是 /account/notifications（列表页）。
 */
function sidebarRight(me, lang, backAbs, mailOn) {
  const now = Math.floor(Date.now() / 1000);
  const bk = encodeURIComponent(backAbs || ORIGIN + '/');
  const sql = DB.db;
  const t8 = Math.floor(Date.now() / 1000) + 8 * 3600;
  const dayStart = t8 - (t8 % 86400) - 8 * 3600;

  const st = STATS.counts(sql, dayStart);
  const hot = sql.prepare(`SELECT id,title,replies FROM topics
    WHERE deleted_at=0 AND approved=1 ORDER BY replies DESC, views DESC, last_at DESC LIMIT 10`).all();

  const isAdmin = !!(me && me.role === 'admin');
  /* 邮件入口只在真的配了 SMTP 时出现（2026-11-25）。
     没配还摆一个链接进去，用户点开只能看到"这个站还没开通" —— 那不如没有。 */
  const mailOnEntry = !!mailOn;

  const who = me
    ? `<div class="uc-card-top">
      ${avatar(me.nickname || me.username, 52)}
      <div class="uc-card-id">
        <strong>${esc(me.nickname || me.username)}</strong>
        <span>${esc(t(lang, 'bbs.logged_in'))}${isAdmin ? ' · ' + esc(t(lang, 'bbs.admin')) : ''}</span>
      </div>
    </div>
    <a class="btn-new" href="${pre0(lang)}/new-topic">＋ ${esc(t(lang, 'bbs.post_topic'))}</a>
    <div class="user-acts">
      <a href="${pre0(lang)}/user/${encodeURIComponent(me.username)}">${esc(t(lang, 'bbs.my_page'))}</a>
      <a href="${pre0(lang)}/account/favorites">${esc(t(lang, 'bbs.my_favs'))}</a>
      ${mailOnEntry ? `<a href="${pre0(lang)}/account/notify">邮件通知</a>` : ''}
      <a href="${BLOG}/account">${esc(t(lang, 'bbs.account'))}</a>
      ${isAdmin ? `<a class="ua-strong" href="${BLOG}/admin/bbs">${esc(t(lang, 'bbs.backend'))}</a>` : ''}
    </div>
    <a class="follow-link" href="${pre0(lang)}/account/favorites"><span>${esc(t(lang, 'bbs.following'))}</span><b aria-hidden="true">→</b></a>`
    : `<div class="uc-card-top">
      <span class="av av-guest" aria-hidden="true">访</span>
      <div class="uc-card-id">
        <strong>${esc(t(lang, 'bbs.guest'))}</strong>
        <span>${esc(t(lang, 'bbs.guest_sub'))}</span>
      </div>
    </div>
    <a class="btn-new" href="/login?back=${encodeURIComponent(ORIGIN + pre0(lang) + '/new-topic')}">＋ ${esc(t(lang, 'bbs.new_after_login'))}</a>
    <div class="user-acts">
      <a class="ua-strong" href="/login?back=${bk}">${esc(t(lang, 'bbs.login'))}</a>
      <a href="/register?back=${bk}">${esc(t(lang, 'bbs.register'))}</a>
      <a href="${BLOG}/account">${esc(t(lang, 'bbs.account'))}</a>
    </div>
    <a class="follow-link" href="${BLOG}/account"><span>${esc(t(lang, 'bbs.following'))}</span><b aria-hidden="true">→</b></a>`;

  /* 最近更新的博客（2026-12-04 P0-3）：回答"这站上有谁在写" ——
     这个问题的答案不该点进聚合页才知道。
     ★ 读不到博客库时返回 ''（不是空卡片）：空卡片和"还没有人写"
       长得一模一样，而那是两件事。 */
  const recentBlogs = (function () {
    if (String(process.env.BBS_HOME_FEED || '') !== '1') return '';
    let rows = [];
    try { rows = FEED.blogs(5); } catch (e) { return ''; }
    if (!rows.length) return '';
    const tsOf = (x) => {
      const t = Date.parse(String(x || '').replace(' ', 'T') + '+08:00');
      return Number.isNaN(t) ? 0 : Math.floor(t / 1000);
    };
    return `<section class="side-card blogs-card">
    <h2 class="side-card-t">最近更新的博客</h2>
    ${rows.map(b => `<a class="blog-row" href="${esc(b.href)}" target="_blank" rel="noopener">
      <span class="blog-av">${esc(String(b.name || '博').slice(0, 1))}</span>
      <span class="blog-nm">${esc(b.name)}</span>
      <em>${b.n} 篇 · ${esc(T.rel(tsOf(b.last_at)) || '')}</em>
    </a>`).join('')}
  </section>`;
  })();

  return `<section class="side-card user-card">${who}</section>${recentBlogs}

  <section class="side-card stats-card">
    <h2 class="side-card-t">${esc(t(lang, 'bbs.community_stats'))}</h2>
    <div class="stats-grid">
      <div><strong>${st.topics}</strong><span>${esc(t(lang, 'bbs.topics'))}</span></div>
      <div><strong>${st.posts.toLocaleString('en-US')}</strong><span>${esc(t(lang, 'bbs.reply_word'))}</span></div>
      <div><strong>${st.people}</strong><span>${esc(t(lang, 'bbs.members'))}</span></div>
      <div><strong>${st.today}</strong><span>${esc(t(lang, 'bbs.today'))}</span></div>
    </div>
  </section>

  ${hot.length ? `<section class="side-card hot-card">
    <h2 class="side-card-t">${esc(t(lang, 'bbs.hot_topics'))}</h2>
    <ol class="hot-list">${hot.map((h, i) => `<li>
      <span>${i + 1}</span><a href="/topic/${h.id}">${esc(h.title)}</a><em>${h.replies}</em>
    </li>`).join('')}</ol>
  </section>` : ''}

  <section class="side-card links-card">
    <a href="/rules">${esc(t(lang, 'bbs.rules'))}</a>
    <a href="/tags">${esc(t(lang, 'bbs.tags'))}</a>
    <a href="/search">${esc(t(lang, 'bbs.search'))}</a>
    <a href="/rss">${esc(t(lang, 'bbs.rss'))}</a>
    <a href="${LOCAL_PAGES ? '/about' : 'https://laolv.org/about.html'}">${esc(t(lang, 'bbs.about'))}</a>
  </section>`;
}

function pre0(lang) { return lang === 'zh' ? '' : '/' + lang; }

function sidebarLeft(activeCat, activeNav, lang, homeHref) {
  const sql = DB.db;
  const cats = sql.prepare('SELECT * FROM categories ORDER BY sort').all();
  const tags = sql.prepare('SELECT * FROM tags WHERE count > 0 ORDER BY count DESC, id LIMIT 8').all();
  const star = sql.prepare(`SELECT user_name, COUNT(*) n FROM posts
    WHERE floor=1 AND deleted_at=0 AND user_name<>'' GROUP BY user_name ORDER BY n DESC LIMIT 1`).get();

  /* ★ 左栏第一条「首页」指向哪儿（2026-12-04）。
     站点首页（`/`）与论坛频道页（`/forum`）分开以后，这一条的含义变了：
     在论坛频道页上，它应该是「全部主题」（回 /forum），而不是跳回站点首页 ——
     读者在论坛里找"回到全部主题"，跳出去看到的是 hero 和博客卡，会以为点错了。
     不传 = `/`，其余页面（分类/标签/搜索）行为不变。 */
  const homeUrl = homeHref || (pre0(lang) + '/');
  const homeOn = !activeCat;
  return `<aside class="sidebar-left">
  <section class="side-card cat-card">
    <a class="cat-home${homeOn ? ' on' : ''}" href="${esc(homeUrl)}"${homeOn ? ' aria-current="page"' : ''}>
      <i class="cat-dot c0" aria-hidden="true"></i><span>${esc(t(lang, 'bbs.home_community'))}</span>
    </a>
    <div class="cat-div"></div>
    ${cats.map((c, i) => `<a class="cat-row${activeCat === c.slug ? ' on' : ''}" href="/category/${esc(c.slug)}"${activeCat === c.slug ? ' aria-current="page"' : ''}>
      <i class="cat-dot c${(i + 1) % 6}" aria-hidden="true"></i><span>${esc(c.name)}</span><em>${c.topic_count}</em>
    </a>`).join('')}
  </section>

  ${/* 标签总览页上左栏再放一遍标签卡，就是同一份东西在屏幕上出现两次 */
    tags.length && activeNav !== 'tags' ? `<section class="side-card">
    <h2 class="side-card-t">${esc(t(lang, 'bbs.tags'))}</h2>
    <div class="tags-cloud">${tags.map(tg => `<a class="tag-chip" href="/tag/${esc(tg.slug)}">${esc(tg.name)}</a>`).join('')}</div>
  </section>` : ''}

  <section class="side-card">
    <h2 class="side-card-t">${esc(t(lang, 'bbs.notice'))}</h2>
    <a class="side-link" href="/rules"><span>${esc(t(lang, 'bbs.notice_rules'))}</span><b aria-hidden="true">→</b></a>
    <a class="side-link" href="${pre0(lang)}/?sort=featured"><span>${esc(t(lang, 'bbs.notice_featured'))}</span><b aria-hidden="true">→</b></a>
  </section>

  ${star ? `<section class="side-card">
    <h2 class="side-card-t"><span class="star-i" aria-hidden="true">★</span>${esc(t(lang, 'bbs.star_topic'))}</h2>
    <a class="star-row" href="/user/${encodeURIComponent(star.user_name)}">
      ${avatar(star.user_name, 30)}
      <span class="star-copy"><strong>${esc(star.user_name)}</strong><em>${esc(tn(lang, 'bbs.star', star.n))}</em></span>
    </a>
  </section>` : ''}
</aside>`;
}

/**
 * 首页右栏的「版块」与「热门标签」（2026-12-04 P0-3）
 *
 * 首页改成两栏后左栏不渲染了，所以这两张卡要在这里补回来 —— **不是删掉入口**。
 * 只搬这两张：公告（规则/精选）在英雄区和页脚都有，发帖之星是氛围不是入口。
 *
 * ★ 为什么不复用 sidebarLeft()：那个函数返回 `<aside class="sidebar-left">`，
 *   整套样式（sticky、max-height、横向滚条）都是给左栏写的。塞进右栏会出现
 *   两层 sticky 侧栏互相顶。卡片本身（.side-card）是两边共用的，这就够了。
 */
function homeRail(activeCat, lang) {
  const cats = DB.db.prepare('SELECT * FROM categories ORDER BY sort').all();
  const tags = DB.db.prepare('SELECT * FROM tags WHERE count > 0 ORDER BY count DESC, id LIMIT 8').all();
  const homeOn = !activeCat;
  return `<section class="side-card cat-card home-cat">
    <h2 class="side-card-t">${esc(t(lang, 'bbs.boards'))}</h2>
    <a class="cat-home${homeOn ? ' on' : ''}" href="${pre0(lang)}/"${homeOn ? ' aria-current="page"' : ''}>
      <i class="cat-dot c0" aria-hidden="true"></i><span>${esc(t(lang, 'bbs.home_community'))}</span>
    </a>
    ${cats.map((c, i) => `<a class="cat-row${activeCat === c.slug ? ' on' : ''}" href="/category/${esc(c.slug)}">
      <i class="cat-dot c${(i + 1) % 6}" aria-hidden="true"></i><span>${esc(c.name)}</span><em>${c.topic_count}</em>
    </a>`).join('')}
  </section>
  ${tags.length ? `<section class="side-card">
    <h2 class="side-card-t">${esc(t(lang, 'bbs.tags'))}</h2>
    <div class="tags-cloud">${tags.map(tg => `<a class="tag-chip" href="/tag/${esc(tg.slug)}">${esc(tg.name)}</a>`).join('')}</div>
  </section>` : ''}`;
}

function page(o) {
  const lang = o.lang || 'zh';
  const me = o.me || null;
  const q = o.q || '';
  const path = o.path || '/';
  /* ★ 频道高亮（2026-12-04 老吕：「要有首页的概念，示例页是首页。论坛点击进去
     要有单独的频道页」）。
     站点首页 `/` 是**综合页**：加了「首页」频道（SITE_HOME）以后它亮「首页」，
     没配 SITE_HOME 的站前端传的是 `''`（一个都不亮），两者都合理 ——
     传什么由调用方决定，这里只负责"匹配不到就不亮"。
     论坛频道页 `/forum` 让「论坛」亮。不传 = 老行为（'bbs'），
     bbs.laolv.org 完全不受影响。 */
  const CHAN = o.chan === undefined ? 'bbs' : o.chan;
  const backAbs = encodeURIComponent(ORIGIN + path);
  const title = o.title ? `${o.title} · ${SITE}` : `${SITE} · ${t(lang, 'bbs.tagline')}`;
  const canonical = ORIGIN + (o.canonical || '/');
  const year = new Date().getFullYear();
  const unread = Number(o.unread || 0);
  const pmUnread = Number(o.pmUnread || 0);

  return `<!doctype html>
<html lang="${lang === 'zh' ? 'zh-CN' : 'en'}">
<head>
${S.head({
  title,
  desc: o.desc || '',
  canonical,
  noindex: !!o.noindex,
  icons: HEAD_ICONS,
  rss: { href: '/rss', title: SITE },
  css: { full: '<style>/*INLINE_CSS*/</style>' },
})}
</head>
<body>
${S.header({
    // 皮肤来自 shared/skins.js（唯一真源），本站只覆盖站名 —— 这样"频道个性"
    // 只有一处定义，改 shared/skins.js 七站一起变。
    /* ★ mark 可被 env 覆盖（2026-12-01）：论坛挂到独立站（如 kangri.org/bbs）时，
       页头应该用**那个站自己的**标记，而不是 laolv 的白色葫芦。
       不设 BBS_MARK 时仍是 /mark-white.svg —— bbs.laolv.org 零影响。 */
    skin: { ...SK.skinOf('bbs'), name: SITE, home: '/', mark: MARK },
    current: CHAN,
    /* ★ 隐藏频道条（2026-12-01 老吕）：
       「这些菜单 kangri.org 除论坛都不需要（博客/源码/论坛/博客集/WordPress/
        Typecho/统计），论坛可以放顶部右侧，不需要菜单这栏。」
       那是 laolv 门户的频道导航；独立站挂上去，读者会以为这是别人的子页面。
       BBS_NO_CHAN=1 时整条 `.sh-hd-nav` 不渲染（对应 shell.js 的 noChan）。
       ★ 默认关闭，bbs.laolv.org 不受影响。 */
    noChan: NO_CHAN,
    lang,
    search: { action: pre(lang) + '/search', value: q, placeholder: t(lang, 'bbs.search_ph') },
    // 论坛个性：语言切换 + 通知铃铛 + 私信（登录后才有）
    // 这三个都只属于论坛，所以走插槽，不塞进外壳 —— 别的站没有未读概念
    slots: {
      /* ★ 隐藏频道条后，把"回主站"放到右上（2026-12-01 老吕：
         「论坛可以放顶部右侧，不需要菜单这栏」）。
         地址取 BBS_BACK_ORIGIN，不写死域名 —— 独立站填自己的主站。 */
      right: (NO_CHAN && BACK_TO
        ? `<a class="sh-admin" href="${esc(BACK_TO)}" title="${esc(BACK_LABEL)}">${esc(BACK_LABEL)}</a>`
        : '')
        + (LANG_SWITCH
          ? `<a class="sh-admin" href="${lang === 'zh' ? '/en' : '/'}" title="切换语言">${lang === 'zh' ? 'EN' : '中文'}</a>`
          : '')
        + (me ? `<a class="sh-lang" style="text-decoration:none" href="/account/notifications" title="${esc(t(lang, 'bbs.notif'))}" aria-label="${esc(t(lang, 'bbs.notif'))}">
             <span style="position:relative;display:flex;width:34px;height:34px;align-items:center;justify-content:center">${ICON.bell}${unread ? `<i class="bell-n">${unread > 99 ? '99+' : unread}</i>` : ''}</span></a>` : '')
        + (me ? `<a class="sh-lang" style="text-decoration:none" href="${pre(lang)}/messages" title="${esc(t(lang, 'bbs.pm'))}" aria-label="${esc(t(lang, 'bbs.pm'))}">
             <span style="position:relative;display:flex;width:34px;height:34px;align-items:center;justify-content:center">${ICON.mail}${pmUnread ? `<i class="bell-n">${pmUnread > 99 ? '99+' : pmUnread}</i>` : ''}</span></a>` : ''),
    },
    acts: me
      /* ★ 用户中心地址走 BLOG（2026-12-05 老吕：「chake.org 的用户中心，链接到 laolv.org?」）
         ----------------------------------------------------------------------------
         原来这里是**写死的** `https://laolv.org/user`。laolv 论坛上它是对的，
         可这套代码跑着好几个站：在 chake.org 上点自己的头像，人被送到 laolv.org ——
         读者会以为"我被踢出茶客了"，而且那边如果不认这个 cookie 就变成未登录。
         `BLOG` 是 BLOG_ORIGIN（chake 线上配的是 https://blog.chake.org），
         和下面 /login /register /logout 三处用的是**同一个变量** ——
         那三处早就没写死了，只有这一处漏了。
         ★ 为什么不改成站内 `/account`：论坛这边没有 `/account` 首页
           （只有 /account/notifications、/account/favorites、/account/notify），
           改过去是 404。账号中心（资料、改密码、通知偏好）在博客侧，本来就在那一头。 */
      ? `<a class="sh-me" href="${BLOG}/user">${avatar(me.username, 26)}<span class="sh-me-nm">${esc(me.nickname || me.username)}</span></a>`
      : `<a class="sh-login" href="/login?back=${backAbs}">${esc(t(lang, 'bbs.login'))}</a>
         <a class="sh-login sh-login--ghost" href="/register?back=${backAbs}">${esc(t(lang, 'bbs.register'))}</a>`,
    wap: {
      current: CHAN,
      lang,
      /* ★ 三横菜单里的「频道」分组同样要收掉（2026-12-01）：
         桌面那条 `.sh-hd-nav` 隐藏了，但移动端菜单里还挂着博客/源码/
         博客集/WordPress/Typecho/统计 —— 换个屏幕尺寸又冒出来，等于没改干净。 */
      channels: !NO_CHAN,
      /* 整屏抽屉 + 4 列金刚区（WAP_GRID=1 时才有；见文件头那条注释） */
      grid: WAP_GRID,
      // 搜索入口在菜单最上面：WAP 顶栏放不下输入框，靠一个放大镜图标
      // 再跳一页去搜是两次操作（2026-11-24 老吕要求"三横菜单这要有搜索入口"）
      search: { action: pre(lang) + '/search', placeholder: t(lang, 'bbs.search_ph'), value: q },
      /* ★ 金刚区按 4 列排，所以条目数要给到 **6**：6 格 + 两个频道 = 正好 8 格两行。
         原来只有 4 项，配两个频道是 6 格 —— 第二行只填一半，右边空两块，
         看着像"还有内容没加载出来"。多出来的两项（精选/搜索）本来就在桌面上有，
         不是为凑数硬造入口。 */
      items: [
        { href: pre(lang) + '/', label: t(lang, 'bbs.home'), icon: 'home' },
        { href: pre(lang) + '/tags', label: t(lang, 'bbs.tags'), icon: 'tag' },
        { href: pre(lang) + '/new-topic', label: t(lang, 'bbs.new_topic'), icon: 'plus' },
        { href: pre(lang) + '/rules', label: t(lang, 'bbs.rules'), icon: 'board' },
        ...(WAP_GRID
          ? [
            /* ★ 标签必须短：金刚区一格在 320px 屏上只有 71px 宽，扣掉 4px 内边距
               只剩 67px —— 12.5px 的字最多放 5 个字。第一版用了
               `bbs.notice_featured`（「精华主题推荐」，6 字 = 75px），
               在 320 下被截成「精华主题…」，探针当场判 ★。
               金刚区的文字是**标签**不是标题，用 `bbs.featured`（「精选」）。 */
            { href: pre(lang) + '/?sort=featured', label: t(lang, 'bbs.featured'), icon: 'list' },
            { href: pre(lang) + '/search', label: t(lang, 'bbs.search'), icon: 'search' },
          ]
          : []),
      ],
      /* 登录/注册（2026-12-04）：桌面那几个按钮在 ≤860 被收掉，抽屉里必须有，
         否则手机上根本没地方登录。back= 参数由这里拼（各站不一样），
         所以传的是 HTML 而不是结构化数据 —— 否则就成了第二个 auth 实现。 */
      auth: WAP_GRID
        ? (me
          ? `<a class="primary" href="${pre(lang)}/user/${encodeURIComponent(me.username)}">${esc(t(lang, 'bbs.my_page'))}</a>`
            + `<a href="${BLOG}/account">${esc(t(lang, 'bbs.account'))}</a>`
          : `<a class="primary" href="/login?back=${backAbs}">${esc(t(lang, 'bbs.login'))}</a>`
            + `<a href="/register?back=${backAbs}">${esc(t(lang, 'bbs.register'))}</a>`)
        : '',
      tip: WAP_GRID
        ? esc(me
          ? (me.nickname || me.username) + ' · ' + t(lang, 'bbs.logged_in')
          : t(lang, 'bbs.guest_sub'))
        : '',
    },
  })}

${/* ★ 首页两栏（2026-12-04 P0-3）：文案 §3.1 那张图里首页没有左边栏 ——
     版块与标签搬进右栏。为什么不留左栏：首页主栏要放 hero（820+392 两栏）
     加博客三卡，左栏再吃掉 208px，hero 的右栏就只剩 300 不到了，
     「你的名字 .chake.org 开通」三段会折行，判据直接不过。
     ★ 只在 o.home 时这样排；其余页面（分类/标签/帖子/搜索）仍是三栏，
       一个字节都不变。 */''}
<div class="layout${o.home ? ' layout--home' : ''}">
  ${o.home ? '' : sidebarLeft(o.activeCat, o.activeNav, lang, o.homeHref)}
  <main class="col-main" id="main">
    ${o.main}
  </main>
  <aside class="sidebar-right">
    ${o.home ? homeRail(o.activeCat, lang) : ''}
    ${sidebarRight(me, lang, ORIGIN + path, MAIL.enabled())}
  </aside>
</div>

${S.footer({
    /* ★ 论坛页脚的两处个性（来自 shared/skins.js，本站不重复写）：
         · intro  —— 一句社区介绍（不是把 tagline 再说一遍）
         · footLinks —— 社区规则
       ★ 同时修掉一条死链：原来「关于」链 https://laolv.org/privacy、
         「服务条款」链 https://laolv.org/terms，两个都是 404
         （真实页面是 /privacy-policy.html）。条款页博客根本没有，
         所以这一条直接去掉 —— 挂一个死链比不挂更糟。 */
    skin: { ...SK.skinOf('bbs'), name: SITE, footLinks: [{ href: '/rules', label: t(lang, 'bbs.rules') }] },
    /* 页脚与顶栏同一个 current：首页不排除任何频道（两个都列），
       论坛频道页才把「论坛」排除掉（自己链自己没意义）。 */
    current: CHAN,
    nav: LOCAL_PAGES
      /* 茶客：三条都指向本站（§2.2「论坛页脚各站外链删」）。
         指向本站就必须真有这三页 —— 文件在 data/pages/，没有就是 404，
         而不是渲染一页空白或退回 laolv。 */
      ? [
        { href: '/about', label: t(lang, 'bbs.about') },
        { href: '/rss', label: t(lang, 'bbs.rss') },
        { href: '/privacy-policy', label: t(lang, 'bbs.privacy') },
      ]
      : [
        { href: 'https://laolv.org/about.html', label: t(lang, 'bbs.about') },
        { href: '/rss', label: t(lang, 'bbs.rss') },
        { href: 'https://laolv.org/privacy-policy.html', label: t(lang, 'bbs.privacy') },
      ],
    /* 版权那行也是自己站 —— 用相对路径，别让页脚出现一个绝对域名 */
    about: { href: LOCAL_PAGES ? '/' : 'https://laolv.org/' },
    rights: t(lang, 'bbs.rights'),
    ariaLabel: t(lang, 'bbs.about'),
    year,
  })}
<script>/*INLINE_JS*/</script>
${o.scripts || ''}
${statScript()}
</body>
</html>`;
}

module.exports = { page, avatar, ICON, SITE, ORIGIN, statScript, clearStats: STATS.clear };

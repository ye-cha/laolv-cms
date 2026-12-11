'use strict';

const { esc } = require('../lib/md');
const { t, tn } = require('../lib/i18n');
const T = require('../lib/time');
const L = require('./layout');
const FEED = require('../lib/blog-feed');

const PER_PAGE = 20;

const SORTS = ['latest', 'new', 'featured', 'hot'];

/* ── 首页「博客在首屏」（2026-12-04 茶客 P0-3）──────────────────────────────
 * 老吕的六条要求第 2 条：「首页要有博客，也要有论坛」。
 *
 * ★ 全部由 env 开关，默认关 —— bbssrv 一个程序跑着 bbs.laolv.org / kangri.org/bbs
 *   等多个站。那些站的首页就是纯论坛列表，忽然多一条博客横带等于替人改了产品。
 *   · BBS_HOME_FEED=1        打开首页博客区块（论坛列表仍在，只是排在后面）
 *   · BBS_HOME_TITLE=…       hero 大标题（默认取下面这句）
 *   · BBS_HOME_SUB=…         hero 说明
 *   · BBS_HOME_CTA=…         hero 右栏卡片标题
 *
 * ★ 为什么标题写死一句「喝茶的人，和写字的人」而不是拼站点名：
 *   这句话是**这站的定位**，不是模板。拼成「XX 论坛与博客」谁都不会读第二遍。
 *   换站就换 env，不要为了"通用"把它变成填空。 */
const HOME_FEED = String(process.env.BBS_HOME_FEED || '') === '1';
const HERO_TITLE = String(process.env.BBS_HOME_TITLE || '').trim() || '喝茶的人，和写字的人';
const HERO_SUB = String(process.env.BBS_HOME_SUB || '').trim()
  || '一个论坛，一个博客平台。论坛里的帖子会沉下去，博客里写完就是你自己的。';
const HERO_CTA = String(process.env.BBS_HOME_CTA || '').trim() || '给自己开一个博客';

function sortHref(base, key) {
  if (key === 'latest') return base;
  return `${base}?sort=${key}`;
}

function toolbar(o) {
  const lang = o.lang;
  const base = o.base || '/';
  const cur = o.sort || 'latest';
  const tabs = SORTS.map(k =>
    `<a href="${esc(sortHref(base, k))}"${k === cur ? ' class="on" aria-current="page"' : ''}>${esc(t(lang, 'bbs.sort_' + k))}</a>`
  ).join('');

  return `<div class="toolbar">
    <nav class="tabs" aria-label="${esc(t(lang, 'bbs.sort_by'))}">${tabs}</nav>
    <span class="toolbar-n">${esc(tn(lang, 'bbs.n_topics', o.count || 0))}</span>
  </div>`;
}

function topicRow(o) {
  const { topic: x, lang, now } = o;
  /* 未读：主题有、且我上次读之后又有人回了（判据在 server.js 的 unreadSet）。
     ★ 只在**登录**时才有这个概念 —— 未登录没有"我读过"这回事，
       给游客画一堆点等于全员未读，那是噪音不是信息。 */
  const unread = !!o.unread;

  const badges = [
    x.pinned ? `<span class="bdg">${esc(t(lang, 'bbs.pinned'))}</span>` : '',
    x.digest ? `<span class="bdg">${esc(t(lang, 'bbs.digest'))}</span>` : '',
    x.solved ? `<span class="bdg bdg-ok">${esc(t(lang, 'bbs.solved'))}</span>` : '',
    x.locked ? `<span class="bdg">${esc(t(lang, 'bbs.locked'))}</span>` : '',
  ].join('');

  const meta = [
    `<a class="row-au" href="/user/${encodeURIComponent(x.user_name)}">${esc(x.user_name)}</a>`,
    `<span>${esc(tn(lang, 'bbs.replies', x.replies))}</span>`,
    x.replies && x.last_user
      ? `<span>${esc(t(lang, 'bbs.last_by'))} <a class="row-au" href="/user/${encodeURIComponent(x.last_user)}">${esc(x.last_user)}</a></span>`
      : '',
    `<span title="${esc(T.full(x.created_at))}">${esc(T.day(x.created_at))}</span>`,
  ].filter(Boolean).join('<i>·</i>');

  return `<li class="post-row${unread ? ' is-unread' : ''}">
  ${L.avatar(x.user_name, 38, 'muted')}
  <div class="row-body">
    <div class="row-title">
      ${unread ? `<span class="unread-dot" aria-label="${esc(t(lang, 'bbs.unread'))}" title="${esc(t(lang, 'bbs.unread'))}"></span>` : ''}
      ${badges}<a class="pill" href="/category/${esc(x.cat_slug)}">${esc(x.cat_name)}</a>
      <a class="row-t" href="/topic/${x.id}">${o.titleHtml || esc(x.title)}</a>
    </div>
    ${o.hit
      ? `<p class="row-ex row-hit">${o.hit}</p>`
      : (x.excerpt ? `<p class="row-ex">${esc(x.excerpt)}</p>` : '')}
    <div class="row-meta">${meta}</div>
  </div>
  <div class="row-right">
    <strong>${x.replies}</strong><span>${esc(t(lang, 'bbs.reply_word'))}</span>
  </div>
</li>`;
}

function pager(cur, total, base, lang, sort) {
  if (total <= 1) return '';
  const q = sort && sort !== 'latest' ? `?sort=${sort}` : '';
  const url = n => n === 1 ? (base + q) : `${base}/page/${n}${q}`;
  const items = [];
  for (let n = 1; n <= total; n++) {
    if (n === 1 || n === total || Math.abs(n - cur) <= 2) items.push(n);
    else if (items[items.length - 1] !== '…') items.push('…');
  }
  return `<nav class="pager" aria-label="${esc(t(lang, 'bbs.pager'))}">
  ${cur > 1 ? `<a href="${esc(url(cur - 1))}" rel="prev">← ${esc(t(lang, 'bbs.prev'))}</a>` : `<span class="off">← ${esc(t(lang, 'bbs.prev'))}</span>`}
  <span class="pager-mid">${items.map(n => n === '…' ? '<i>…</i>'
    : n === cur ? `<b aria-current="page">${n}</b>`
    : `<a href="${esc(url(n))}">${n}</a>`).join('')}</span>
  ${cur < total ? `<a href="${esc(url(cur + 1))}" rel="next">${esc(t(lang, 'bbs.next'))} →</a>` : `<span class="off">${esc(t(lang, 'bbs.next'))} →</span>`}
</nav>`;
}

/* 区块标题（首页「茶博客 · 最新」「论坛 · 最新主题」共用）
 * ---------------------------------------------------------------------------
 * 为什么单独一个函数而不是各写一遍 `<div class="sec-head">`：
 * 首页现在有两个区块，将来还会有第三个（排行榜）。三处手写必然出现
 * "有的带 more、有的 sub 宽度不同"这种不一致，而它们在屏幕上上下相邻，
 * 差 2px 都看得出来。
 *
 * `more` 是**唯一的出路**：首页每个区块都只露几条，不给一条"去频道页"的路，
 * 读者就只能看完首页那几条 —— 那等于把频道页藏了。
 */
function secHead(o) {
  const x = o || {};
  if (!x.title) return '';
  /* moreExt：站外链接（博客聚合页在别的域名上）→ 新窗口 + noopener。
     不写死域名判断：调用方知道那条链接是不是出站，判断交给它。 */
  const ext = x.moreExt ? ' target="_blank" rel="noopener"' : '';
  return `<div class="sec-head">
    <h2>${esc(x.title)}</h2>
    ${x.sub ? `<span class="sub">${esc(x.sub)}</span>` : ''}
    ${x.moreHref ? `<a class="more" href="${esc(x.moreHref)}"${ext}>${esc(x.moreText || '全部 →')}</a>` : ''}
  </div>`;
}

function listBody(o) {
  const lang = o.lang, now = Math.floor(Date.now() / 1000);
  const topics = o.topics || [];
  const unread = o.unread || new Set();

  const head = o.heading ? `<div class="list-head">
    <h1>${esc(o.heading)}</h1>
    ${o.cat && o.cat.descr ? `<p class="list-sub">${esc(o.cat.descr)}</p>` : ''}
  </div>` : '';

  const rows = topics.length
    ? `<ol class="post-list">${topics.map(x => topicRow({ topic: x, lang, now, unread: unread.has(Number(x.id)) })).join('')}</ol>`
    : `<div class="empty">
        <p class="empty-t">${esc(t(lang, 'bbs.empty'))}</p>
        <p class="muted">${esc(t(lang, 'bbs.empty_hint'))}</p>
        <a class="btn btn-primary btn-sm" href="/new-topic">${esc(t(lang, 'bbs.new_topic'))}</a>
      </div>`;

  return head + toolbar({ lang, base: o.base || '/', sort: o.sort, count: o.count })
    + rows + pager(o.page || 1, o.total || 1, o.base || '/', lang, o.sort);
}

/* ── 首页顶部：hero + 博客三卡 ───────────────────────────────────────────────
 * 版式来自 docs/茶客-主题重构说明.md §3.1（那张 ASCII 图）。
 *
 * 三条不许动的决定：
 *   ① 开通博客的入口在 hero 右栏，**不在侧栏**。它是全站唯一一个
 *      "把访客变成用户"的动作，放侧栏等于只给滚到底的人看。
 *      侧栏原来那张"写一个自己的博客"卡已经删掉（同一目的两个 CTA
 *      会让人以为有两件事要做）。
 *   ② 博客在论坛列表**上方**露一条三卡横带。只在侧栏角落露头等于"有但看不见"。
 *   ③ 两组数字（帖子数 / 文章数）都走 60 秒缓存 —— 首页不能每来一个人就
 *      COUNT(*) 两张表。论坛那组由 STATS.counts 给，博客那组由 blog-feed 给。
 */
/* 博客库里的时间是东八区的 'YYYY-MM-DD HH:MM:SS' 字符串，不是 unix 秒。
   ★ 直接丢给 T.day()/T.rel() 会得到 1970 —— 它们内部是 Number(ts)，
     '2026-11-22 15:43:33' 转数字是 NaN → 0。这类错不报错，只显示错日期。 */
function tsOf(s) {
  const t = Date.parse(String(s || '').replace(' ', 'T') + '+08:00');
  return Number.isNaN(t) ? 0 : Math.floor(t / 1000);
}

function homeTop(o) {
  if (!HOME_FEED) return '';
  const lang = o.lang || 'zh';
  const n = o.counts || {};
  const st = FEED.stats();
  const fmt = v => Number(v || 0).toLocaleString('en-US');
  const tenant = FEED.TENANT || '';
  const blogHistory = FEED.blogs(1);   // 只为了"已有 N 位"，不渲染内容

  /* 数字行：论坛两个 + 博客两个。**不加"今日新增"** —— 四个数里三个是存量、
     一个是增量，读的人要在脑子里换算，反而看不出规模。 */
  const nums = `<div class="hero-nums">
    <span><b>${fmt(n.topics)}</b>${esc(t(lang, 'bbs.topics'))}</span>
    <span><b>${fmt(n.replies)}</b>${esc(t(lang, 'bbs.reply_word'))}</span>
    <span><b>${fmt(st.posts)}</b>篇文章</span>
    <span><b>${fmt(st.authors)}</b>位博客作者</span>
  </div>`;

  /* 开通表单：三段（你的名字 / .域名后缀 / 开通）必须同行可见 ——
     不用点进去才知道要填什么、要多少钱。`[免费]` 徽标直接说。
     ★ action 指向博客的注册页并带上 `sub`：填的名字会预填成账号/昵称，
       不会"跳过去发现要重填一遍"。子域能不能用由 P1 的子域校验决定，
       这里不假装可以（文案说的是"认领域名"，不是"已开通"）。
     ★ 2026-12-04 补 minlength/pattern：子域规则是「5 位起、小写字母数字 - _」，
       而这里原来什么都不拦 —— 填个 `abc` 一路走到注册，注册完访问
       abc.chake.org 得到 404（懒开通那道闸拦住了），用户看不出原因。
       表单先拦一次是最便宜的一步；真正"边填边告诉你能不能开"要等 P1-2 的
       /domains 页（调 /api/domains/check）。 */
  /* ★ 登录态决定这个表单去哪（2026-12-05 老吕实测踩到）：
     「我已经登陆，开通二级域名这，又给我去注册，这是什么逻辑？」
     原来 action 无条件写死 /register —— 已登录的人填完名字点「开通」，
     又回到注册页，第一步白做。
     现在：已登录 → 直接去博客的 /domains（GET 带 sub，那边会预填；
     已经开过博客的，那一页会直接给「进后台」）；未登录 → 才去注册。
     ★ 判据用 me 而不是"猜"，因为论坛这边拿不到博客库（跨程序），
       "他到底开没开博客"由 /domains 自己回答，这里只负责别把人送错地方。 */
  const loggedIn = !!(o && o.me);
  const cta = `<div class="hero-cta">
      <div class="t">${esc(HERO_CTA)}<em>免费</em></div>
      <p class="s">写完就是你的，地址也是你的。主题、分类、标签、归档都有。</p>
      <form class="hero-form" action="${esc(FEED.ORIGIN)}${loggedIn ? '/domains' : '/register'}" method="get">
        <input name="sub" type="text" placeholder="你的名字" aria-label="你的名字"
          minlength="5" maxlength="20" pattern="[a-z0-9][a-z0-9_-]{3,18}[a-z0-9]"
          title="5–20 个字符，只能用小写字母、数字、- 和 _"
          autocomplete="off" autocapitalize="none" spellcheck="false" required>
        <span class="sfx">.${esc(tenant)}</span>
        <button type="submit">开通</button>
      </form>
      <div class="hero-note">
        <span>${loggedIn ? '你已登录，填个名字就能开' : '先注册账号，再认领地址'} · 至少 5 个字符</span>
        <span>${st.authors ? `已有 ${st.authors} 位作者` : '刚开张'}</span>
      </div>
    </div>`;

  const hero = `<section class="hero">
    <div class="hero-l">
      <h1>${esc(HERO_TITLE)}</h1>
      <p>${esc(HERO_SUB)}</p>
      ${nums}
    </div>
    <div class="hero-r">${cta}</div>
  </section>`;

  const posts = FEED.posts(3);
  /* 博客库读不到时整块不渲染（不是渲染一个空框）——
     空框在页面上和"这站还没有文章"长得一模一样，而那两件事完全不同。 */
  if (!posts.length) return hero;

  const cards = posts.map(p => `<article class="bcard">
    <div class="bcard-cover">${esc(p.blog || '博客')}</div>
    <div class="bcard-body">
      <div class="bcard-who">
        <span class="bcard-av">${esc((p.blog || '博').slice(0, 1))}</span>
        ${esc(p.blog || '')}<i>·</i>${esc(T.rel(tsOf(p.published_at)) || '')}
      </div>
      <h3><a href="${esc(p.href)}" target="_blank" rel="noopener">${esc(p.title)}</a></h3>
      ${p.excerpt ? `<p>${esc(p.excerpt)}</p>` : ''}
    </div>
  </article>`).join('');

  const strip = `<section class="blog-sec">
    ${secHead({
      title: '茶博客 · 最新',
      sub: st.authors ? `${st.authors} 位作者，各写各的` : '各写各的',
      moreHref: FEED.ORIGIN + '/',
      moreText: '全部博客 →',
      moreExt: true,
    })}
    <div class="blog-strip">${cards}</div>
  </section>`;

  /* blogHistory 只是为了让"已有 N 位"与卡片同源；这里不另作渲染。 */
  void blogHistory;
  return hero + strip;
}

module.exports = {
  listBody, topicRow, toolbar, pager, secHead, PER_PAGE, SORTS, homeTop, HOME_FEED, tsOf,
};

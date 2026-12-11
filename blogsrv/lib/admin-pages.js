'use strict';

const U = require('./admin');       // shell / icon / 工具
const A = require('./admin-db');
const D = require('./db');
const { langName } = require('./i18n');
const { esc } = require('./md');
/* P2-4 AI 辅助写作（2026-12-12）。★ 只用来问 `enabled()` ——
   没配 key 的站，编辑器里连这张卡都不该出现。 */
const AI = require('./ai-assist');

const { icon, fmtDate, STATUS_LABEL, notice, pager, kb, SITE } = U;


/**
 * 版式显示名（2026-11-25）。
 *
 * ★ 原来这里写死了 `<code>laolv style</code>` —— 加了 teadoc 之后，
 *   仪表盘仍然显示"laolv style"，是**假的**。后台显示与前台不一致时，
 *   管理员会以为是缓存没生效，白查半小时。
 */
/* ★ 2026-12-02：版式中文名改为从 theme-css.js 取（唯一真源）。
   原来这里另存一份 LAYOUT_NAMES，只有 laolv / teadoc 两条 ——
   其余主题（teabook/liumo/jianbai/vitedoc/kangri）在仪表盘会显示英文 key，
   而且与外观页的说法会各改各的。 */
const CSS = require('./theme-css');
function nameOfLayout(k) {
  return CSS.layoutName(k);
}

/** 企业站当前主题的显示名（2026-12-03）
 *  ★ 与博客的 `blog.layout` 是两个值：企业站前台由 `corp.theme` 决定。
 *    读不到就回 'corp'（corp-theme 自己的兜底一致），不显示成空。 */
function corpThemeName() {
  try {
    const CT = require('./corp-theme');
    /* ★ 函数名是 nameOf 不是 name（2026-12-03 踩）：
       corp-theme 导出的是 `nameOf`，写 `CT.name` 得到 undefined，
       调用就抛 TypeError，被 catch 吞掉 → 显示成 key「corp」。
       这种错**不报错、不白屏**，只是把一个中文名显示成英文 key ——
       最容易漏掉的一类。 */
    return CT.nameOf(CT.layout());
  } catch (e) { return 'corp'; }
}

/**
 * 博主版仪表盘（2026-12-04，老吕第 3 条：给用户一个完整独立的博客）
 *
 * ★ 为什么另起一版，而不是在主站那版里塞 if：
 *   那一版有 5 个数据源是三处不同的东西（本博客内容 / 远端频道接口 / 平台配置）。
 *   在一屏里混着判断，改一次必错一次；分开写两版，各自只有一种来源。
 * ★ 这一版**只读本博客**：所有数字来自 admin-db（已按 curBlog 隔离），
 *   唯一的"外部"信息是 `BH.currentOrigin()` 那个自己博客的地址。
 */
function dashAuthor(ctx) {
  const posts = A.counts('post');
  const cats = A.allMetas('category');
  const tags = A.allMetas('tag');
  const media = A.listMedia(6);
  const recent = A.listContent({ type: 'post', perPage: 6, status: 'all' }).rows;
  const views = D.siteCounts();

  let cm = { pending: 0, all: 0 };
  try { cm = A.commentCounts(); } catch (e) { cm = { pending: 0, all: 0 }; }

  let mediaCount = 0;
  try { mediaCount = A.listMedia(100000).length; } catch (e) { mediaCount = 0; }

  let home = '';
  let blogTitle = '';
  try {
    home = require('./blog-host').currentOrigin();
    const b = require('./blog-host').current();
    blogTitle = String((b && b.title) || '');
  } catch (e) { home = ''; }

  const who = String((ctx.me && (ctx.me.nickname || ctx.me.username)) || '');

  const stat = (n, label, href) => `<a class="astat" href="${esc(href)}">
  <b>${n}</b><span>${esc(label)}</span></a>`;

  const card = (title, body, more) => `<section class="acard">
  <div class="acard-h"><h2>${esc(title)}</h2>${more || ''}</div>
  <div class="acard-b">${body}</div>
</section>`;

  const recents = recent.length
    ? `<table class="atable"><tbody>${recent.map(r => `<tr>
    <td>${r.status === 'publish'
      ? `<a class="alink" href="/${esc(r.slug)}.html" target="_blank" rel="noopener">${esc(r.title)}</a>`
      : `<span class="atitle-plain">${esc(r.title)}</span>`}
      ${r.status !== 'publish' ? `<span class="atag ${r.status}">${STATUS_LABEL[r.status] || r.status}</span>` : ''}</td>
    <td class="anowrap aright amuted">${fmtDate(r.published_at || r.created_at)}</td>
  </tr>`).join('')}</tbody></table>`
    : `<p class="amuted">还没有文章。<a class="alink" href="/admin/posts/new">写第一篇 →</a></p>`;

  const mediaGrid = media.length
    ? `<div class="amedia-mini">${media.map(m =>
        `<a href="${esc(m.url)}" target="_blank" rel="noopener" title="${esc(m.name)}">
          <img src="${esc(m.url)}" alt="" loading="lazy"></a>`).join('')}</div>`
    : '<p class="amuted">媒体库是空的。传几张图，文章里就能用。</p>';

  const body = `
<h1 class="ah1">${blogTitle ? esc(blogTitle) : '仪表盘'}</h1>
<p class="amuted" style="margin:-8px 0 18px">
  ${who ? esc(who) + '，' : ''}这是你自己博客的后台 ——
  ${home ? `<a class="alink" href="${esc(home + '/')}" target="_blank" rel="noopener">${esc(home.replace(/^https?:\/\//, ''))}</a>` : '你的博客'}
  上看到的，就是这里写的东西。
</p>

<div class="astats">
  ${stat(posts.publish, '已发布', '/admin/posts')}
  ${stat(posts.draft, '草稿', '/admin/posts?status=draft')}
  ${stat(cm.pending, '评论待审', '/admin/comments')}
  ${stat(cats.length, '个分类', '/admin/cats')}
  ${stat(mediaCount, '张图片', '/admin/media')}
</div>

<div class="acols">
  ${card('最近文章', recents, '<a class="acard-more" href="/admin/posts">全部文章 →</a>')}
  ${card('最近媒体', mediaGrid, '<a class="acard-more" href="/admin/media">媒体库 →</a>')}
</div>

<div class="acols">
  ${card('我的博客', `<dl class="adl">
    <dt>地址</dt><dd>${home ? `<a class="alink" href="${esc(home + '/')}" target="_blank" rel="noopener">${esc(home.replace(/^https?:\/\//, ''))}</a>` : '—'}</dd>
    <dt>文章</dt><dd>${posts.all} 篇（${posts.publish} 已发布）· 草稿 ${posts.draft}</dd>
    <dt>页面</dt><dd>${views.pages} 个</dd>
    <dt>分类 / 标签</dt><dd>${cats.length} 个 / ${tags.length} 个</dd>
    <dt>评论</dt><dd>${cm.all} 条（${cm.pending} 待审）</dd>
    <dt>累计浏览</dt><dd>${Number(views.views || 0).toLocaleString('zh-CN')}</dd>
  </dl>`)}
  ${card('快捷入口', `<div class="aquick">
    <a href="/admin/posts/new">${icon('post', 16)}写文章</a>
    <a href="/admin/media">${icon('media', 16)}上传图片</a>
    <a href="/admin/comments">${icon('comment', 16)}看评论${cm.pending ? `（${cm.pending}）` : ''}</a>
    <a href="/admin/cats">${icon('list', 16)}分类与标签</a>
    ${home ? `<a href="${esc(home + '/')}" target="_blank" rel="noopener">${icon('view', 16)}打开博客</a>` : ''}
  </div>`)}
</div>`;

  return { title: '仪表盘', active: 'dash', body, currentPath: '/admin' };
}

function dashboard(ctx) {
  /* ★ 租户博主走另一版（2026-12-04）：不是"少显示两块"，而是**数据源不同**。
     主站那版里 `channelCards` 会去调论坛/博客集/统计的远端接口（跨站、跨租户），
     「种语言」「版式 / 色系」「站点设置」又都是**平台级**配置，
     博主点进去只会得到 403 —— 一屏里三个死链，他会以为后台是坏的。
     ⇒ 博主版只给他自己博客的东西 + 一个能点开看前台的地址。 */
  if (ctx && ctx.adminRole === 'author') return dashAuthor(ctx);

  const posts = A.counts('post');
  const cats = A.allMetas('category');
  const tags = A.allMetas('tag');
  const media = A.listMedia(6);
  const recent = A.listContent({ type: 'post', perPage: 6, status: 'all' }).rows;
  const langs = D.languages();
  const views = D.siteCounts();
  let mediaCount = 0;
  try { mediaCount = A.listMedia(100000).length; } catch (e) { mediaCount = 0; }

  const chs = channelCards(ctx);

  const stat = (n, label, href) => `<a class="astat" href="${href}">
  <b>${n}</b><span>${esc(label)}</span></a>`;

  const card = (title, body, more) => `<section class="acard">
  <div class="acard-h"><h2>${esc(title)}</h2>${more || ''}</div>
  <div class="acard-b">${body}</div>
</section>`;

  const recents = recent.length
    ? `<table class="atable"><tbody>${recent.map(r => `<tr>
    <td>${r.status === 'publish'
      ? `<a class="alink" href="/${esc(r.slug)}.html" target="_blank" rel="noopener">${esc(r.title)}</a>`
      : `<span class="atitle-plain">${esc(r.title)}</span>`}
      ${r.status !== 'publish' ? `<span class="atag ${r.status}">${STATUS_LABEL[r.status] || r.status}</span>` : ''}</td>
    <td class="anowrap aright amuted">${fmtDate(r.published_at || r.created_at)}</td>
  </tr>`).join('')}</tbody></table>`
    : '<p class="amuted">还没有文章。</p>';

  const mediaGrid = media.length
    ? `<div class="amedia-mini">${media.map(m =>
        `<a href="${esc(m.url)}" target="_blank" rel="noopener" title="${esc(m.name)}">
          <img src="${esc(m.url)}" alt="" loading="lazy"></a>`).join('')}</div>`
    : '<p class="amuted">媒体库是空的。</p>';

  /* 装了谁：与侧栏同一套判定（2026-12-03） */
  const INSTD = require('./installed').resolve();
  const hasBlog = (INSTD.installed || []).includes('blog');
  /* ★★ 多租户主站不算"有企业站"（2026-12-09 老吕）
     ------------------------------------------------------------------
     老吕：「chake.org/admin 这里面的企业站管理，应该是企业站**全局**管理后台，
            不应该是单个企业站管理。」

     主站（platform）确实"装了 corp 模块"，但主站自己**没有**企业站数据 ——
     它的 blog_id=1 那一份是空的。按"装了就算"来渲染，主站仪表盘会出现：
       · 概览里的「企业站 0 个条目 · 0 条留言待联系」（他自己的数据，永远 0）
       · 快捷入口的「看留言 →」，点进去被 302 到 /admin/corps（莫名跳转）
     两者都在说"你有企业站"，而它只是一个平台。
     ⇒ 判据加上 `!ctx.platform`：主站按"没有企业站"渲染，
       企业站的事走侧栏「企业站」列表页（/admin/corps）。
     ★ 与 modules.js 的 platformHide 是同一条口径的两个落点：
       那边管侧栏，这里管仪表盘。加一处容易漏另一处。 */
  const hasCorp = (INSTD.installed || []).includes('corp') && !ctx.platform;
  const corpS = hasCorp ? (corpSelfStats() || {}) : {};

  /* 最近留言（只在没有博客时用）：企业站客户最想先看到"谁来找我了" */
  const corpRecents = (() => {
    if (!hasCorp) return '';
    try {
      const C = require('./corp');
      const rows = (C.messages({ per: 6 }) || {}).rows || [];
      if (!rows.length) return '<p class="amuted">还没有留言。表单提交后会出现在这里。</p>';
      return `<table class="atable"><tbody>${rows.map(r => {
        let d = {};
        try { d = JSON.parse(r.data || '{}'); } catch (e) { d = {}; }
        const who = d.name || d.title || '匿名';
        const tel = d.phone || '';
        return `<tr>
    <td><b>${esc(who)}</b>${tel ? ` <span class="amuted">${esc(tel)}</span>` : ''}
      ${Number(r.handled) ? '' : '<span class="atag draft">未处理</span>'}</td>
    <td class="anowrap aright amuted">${fmtDate(r.created_at)}</td>
  </tr>`;
      }).join('')}</tbody></table>`;
    } catch (e) { return '<p class="amuted">留言表还没建好。</p>'; }
  })();

  const body = `
<h1 class="ah1">仪表盘</h1>
${chs}

<!-- 第二屏：按"装了谁"给细项（2026-12-03）
     ★ 原来这一屏是写死的博客视角：文章/分类/标签/语言/最近文章/快捷入口「写文章」。
       纯企业站的客户进来看到"0 篇文章""0 种语言""最近文章：还没有文章"，
       会以为系统是坏的 —— 而那三项他本来就不该关心。
     ★ 现在分三条路线：
       · 只装企业站 → 茶品/专页/留言/分类 + 最近留言 + 企业站概览
       · 装了博客   → 原样（文章/分类/标签/语言/最近文章）
       · 两者都有   → 博客那一套 + 一条"企业站还有 N 条留言待联系"的提示
     判断依据是 INST.resolve().installed，与侧栏同一套（不会出现"菜单没有但仪表盘有"）。 -->
<div class="astats" style="margin-top:18px">
  ${stat(mediaCount, '张图片', '/admin/media')}
  ${stat(cats.length, '个分类', '/admin/cats')}
  ${stat(tags.length, '个标签', '/admin/tags')}
  ${hasBlog
    ? stat(Number(views.views || 0).toLocaleString('zh-CN'), '累计浏览', '/admin')
    : stat(corpS.messages || 0, '条留言', '/admin/corp/messages')}
</div>

${pluginCards()}

<div class="acols">
  ${hasBlog
    ? card('最近文章', recents, `<a class="acard-more" href="/admin/posts">全部文章 →</a>`)
    : card('最近留言', corpRecents, `<a class="acard-more" href="/admin/corp/messages">全部留言 →</a>`)}
  ${card('最近媒体', mediaGrid, `<a class="acard-more" href="/admin/media">媒体库 →</a>`)}
</div>

<div class="acols">
  ${hasBlog
    ? card('站点概览', `<dl class="adl">
    <dt>文章</dt><dd>${views.posts} 篇（${posts.publish} 已发布）</dd>
    ${hasCorp ? `<dt>企业站</dt><dd>${corpS.products} 个条目（${corpS.published} 在架）· ${corpS.unread} 条留言待联系</dd>` : `<dt>页面</dt><dd>${views.pages} 个</dd>`}
    <dt>累计浏览</dt><dd>${Number(views.views || 0).toLocaleString('zh-CN')}</dd>
    <dt>语言</dt><dd>${langs.length} 种</dd>
    <dt>版式 / 色系</dt><dd><code>${esc(nameOfLayout(D.opt('blog.layout', '') || 'laolv'))}</code> / <code>${esc(CSS.normKey(D.opt('blog.palette') || D.opt('blog.theme') || ''))}</code></dd>
    ${hasCorp ? `<dt>企业站主题</dt><dd><code>${esc(corpThemeName())}</code></dd>` : ''}
  </dl>`)
    : card('站点概览', `<dl class="adl">
    <dt>茶品 / 条目</dt><dd>${corpS.products} 个</dd>
    <dt>在架</dt><dd>${corpS.published} 个（草稿 ${corpS.drafts}）</dd>
    <dt>分类</dt><dd>${cats.length} 个</dd>
    <dt>留言</dt><dd>${corpS.messages} 条（${corpS.unread} 未处理）</dd>
    <!-- ★ 纯企业站这一行原来读的是 blog.layout（2026-12-03 修）：
         企业站前台的版式由 corp.theme 决定，不是 blog.layout。
         实测纯企业站的站显示「版式 = 老吕博客」—— 客户会以为装错了。
         blog.layout 在这种站上只是库里的历史值，跟他在看的东西无关。
         ★ 注：这段注释**不能带反引号** —— 它在模板字符串里面，
           一个反引号就会提前结束字符串，而报错会指向几十行以外的位置。 -->
    <dt>企业站主题</dt><dd><code>${esc(corpThemeName())}</code></dd>
    <dt>色系</dt><dd><code>${esc(CSS.normKey(D.opt('blog.palette') || D.opt('blog.theme') || ''))}</code></dd>
  </dl>`)}
  ${card('快捷入口', `<div class="aquick">
    ${hasBlog ? `<a href="/admin/posts/new">${icon('post', 16)}写文章</a>` : `<a href="/admin/corp/products">${icon('post', 16)}添加茶品</a>`}
    <a href="/admin/media">${icon('media', 16)}上传图片</a>
    ${hasCorp ? `<a href="/admin/corp/messages">${icon('comment', 16)}看留言${corpS.unread ? `（${corpS.unread}）` : ''}</a>` : ''}
    ${ctx.platform && (INSTD.installed || []).includes('corp') ? `<a href="/admin/corps">${icon('globe', 16)}企业站</a>` : ''}
    <a href="/admin/settings">${icon('settings', 16)}站点设置</a>
  </div>`)}
</div>`;

  return { title: '仪表盘', active: 'dash', body, currentPath: '/admin' };
}

/**
 * 插件卡片区（2026-12-03）
 *
 * ★ 位置契约是 `admin:dashboard`：客户在插件页打开「简易统计」，
 *   那里就多一张"访问统计"卡；没开就什么都没有（连容器都不输出）。
 * ★ 插件自己返回完整的 <section class="acard">，这里只拼容器 ——
 *   内核不认识任何具体插件。
 */
function pluginCards() {
  try {
    const P = require('./plugins');
    const html = P.render({ pathname: '/admin' }, 'admin:dashboard');
    if (!html) return '';
    return `<div class="aplug-cards">${html}</div>`;
  } catch (e) {
    console.error('[dashboard] 插件卡片失败：' + (e && e.message));
    return '';
  }
}

function channelCards(ctx) {
  const INST = require('./installed');
  const CC = require('./channel-client');
  const r = INST.resolve();
  const stats = ctx.channelStats || {};

  const WHAT = {
    blog: {
      name: '博客', href: '/admin/posts',
      pick: (d) => [
        ['文章', d.posts], ['草稿', d.drafts], ['页面', d.pages],
        ['评论', d.comments], ['浏览', d.views],
      ],
      todo: (d) => (d.commentsPending ? `${d.commentsPending} 条评论待审` : ''),
    },
    bbs: {
      name: '论坛', href: '/admin/bbs',
      pick: (d) => [
        ['主题', d.topics], ['帖子', d.posts], ['发言人', d.speakers], ['板块', d.cats],
        ['24h 新帖', d.posts24h],
      ],
      todo: (d) => (d.openReports ? `${d.openReports} 条举报待处理` : '')
        || (d.pendingTopics ? `${d.pendingTopics} 个主题待审` : ''),
      note: (d) => (d.speakers || 0) > (d.accountSpeakers || 0)
        ? `${(d.speakers || 0) - (d.accountSpeakers || 0)} 个署名没挂到账号上`
        : '',
    },
    dir: {
      name: '博客集', href: '/admin/dir',
      pick: (d) => [
        ['已收录', d.approved], ['精选', d.gradeA], ['待审', d.pending],
        ['排队中', d.queued], ['文章索引', d.articles],
      ],
      todo: (d) => (d.pending ? `${d.pending} 个站待审` : '')
        || (d.queued ? `${d.queued} 个刚提交，明天出结果` : ''),
    },
    stat: {
      name: '统计', href: '/admin/platform',
      pick: (d) => [
        ['站点', d.sites], ['今日 PV', d.todayPv], ['今日 UV', d.todayUv],
        ['在线', d.online],
      ],
      todo: () => '',
    },
    code: {
      name: '源码站', href: '/admin/code',
      pick: (d) => [['产品', d.products], ['装本机', d.apps], ['装服务器', d.servers]],
      todo: (d) => (d.versions ? String(d.versions).split(' · ').join('，') : ''),
    },
    theme: {
      name: '主题站', href: '/admin/theme',
      pick: (d) => (d.themes ? [['主题', d.themes.total], ['已上架', d.themes.published]] : []),
      todo: () => '',
    },
    account: {
      name: '账号', href: '/admin/users',
      pick: (d) => [
        ['用户', d.users], ['在登录', d.online], ['超管', d.admins], ['今日新增', d.todayNew],
      ],
      todo: (d) => (d.pending ? `${d.pending} 个注册待批` : ''),
    },
    /* ★ 企业站卡片（2026-12-03）：原来 WHAT 里没有 corp —— 客户装了企业站，
       仪表盘上一张关于企业站的卡都没有，他只能从侧栏点进去才知道有没有留言。
       企业站客户最关心的就三个数：几条留言没处理、多少茶品在架、多少草稿。
       ★ 取数全走 C.*（lib/corp.js），与本机同库，不需要跨进程探测。 */
    corp: {
      name: '企业站', href: '/admin/corp',
      pick: (d) => [
        ['茶品', d.products], ['在架', d.published], ['留言', d.messages], ['未处理', d.unread],
      ],
      todo: (d) => (d.unread ? `${d.unread} 条留言待联系` : '')
        || (d.drafts ? `${d.drafts} 条草稿没发` : ''),
    },
  };

  const keys = r.installed.slice();
  /* ★★ 多租户主站不出「企业站」频道卡（2026-12-09 老吕）
     ------------------------------------------------------------------
     这张卡的四项数字是**本站**的（茶品/在架/留言/未处理），跳转是 /admin/corp。
     主站（platform）装了 corp 模块，于是卡上永远写着「茶品 0 · 留言 0」，
     点进去还从 /admin/corp 被 302 到 /admin/corps —— 数字没意义、跳转还莫名。
     ⇒ 主站不生成这张卡：企业站的事去侧栏「企业站」列表，或仪表盘快捷入口。
     ★ 为什么不改成"显示全平台企业站数"：那要一套新的计数口径（哪些算在架、
       哪些留言算待处理），与 WHAT 表里那条单站口径并存，两套口径迟早算不一致。
       少一张卡不会错；多一个不一样的数会错。 */
  const skipCorpCard = !!ctx.platform;
  /* ★ 「账号管理」这张卡原来**无条件**塞进来（2026-11-30 修）：
     它是 laolv 那套"账号服务是独立频道"的形态。独立站用本地账号（AUTH_LOCAL=1），
     根本没有那个服务 → 卡片永远显示"连不上（连不上）"，看着像系统坏了。
     现在：本地账号的站不再生成这张卡。 */
  const authLocal = String(process.env.AUTH_LOCAL || '') === '1';
  if (!authLocal && !keys.includes('account')) keys.push('account');

  const cards = [];
  for (const key of keys) {
    const w = WHAT[key];
    if (!w) continue;                       // core 之类没有卡
    /* 多租户主站：企业站是"平台上的很多个站"，不是本站的一个频道（见上面 skipCorpCard）。 */
    if (key === 'corp' && skipCorpCard) continue;

    let item;
    if (key === 'blog') item = { ok: true, data: blogSelfStats() };
    /* ★ corp 也是本机同库，走同一个模式（2026-12-03）：
       原来只对 blog 特判，corp 会去 stats['corp'] 里找 → 永远 undefined →
       卡片显示"取不到数据"，看着像服务挂了，其实只是没人给它取数。 */
    else if (key === 'corp') item = { ok: true, data: corpSelfStats() };
    else item = stats[key];

    const on = !!(item && item.ok !== false);
    const d = item && item.data;

    let nums = '';
    if (!on) {
      nums = `<span class="chstat is-down">连不上${item && item.err ? '（' + esc(item.err) + '）' : ''}</span>`;
    } else if (!d) {
      nums = '<span class="chstat is-down">取不到数据</span>';
    } else {
      nums = (w.pick(d) || [])
        .filter(([, v]) => v !== undefined && v !== null && v !== '')
        .map(([label, v]) => `<span class="chstat"><b>${Number(v).toLocaleString('zh-CN')}</b>${esc(label)}</span>`)
        .join('');
    }
    const todo = on && d ? w.todo(d) : '';
    const todoInfo = key === 'code';
    const note = on && d && w.note ? w.note(d) : '';

    cards.push(`<a class="ach" href="${esc(w.href)}">
  <div class="ach-h">
    <b>${esc(w.name)}</b>
    ${key === 'blog' ? '<span class="atag publish">本机</span>' : ''}
    <span class="ach-go">管理 →</span>
  </div>
  <div class="ach-n">${nums}</div>
  ${todo ? `<div class="ach-t${todoInfo ? ' is-info' : ''}">${esc(todo)}</div>` : ''}
  ${note ? `<div class="ach-t is-note">${esc(note)}</div>` : ''}
</a>`);
  }

  if (!cards.length) return '';

  /* 列数按**卡片数**定，不用 auto-fill。
   *
   * 2026-11-25 老吕：「右侧首页就不对」。量出来是这样：
   *   7 张卡（博客/论坛/博客集/源码/主题站/统计/账号）落在
   *   `repeat(auto-fill, minmax(210px,1fr))` 上 → 一行 5 张 + 第二行 2 张，
   *   第二行右边空出 60% 的白 —— 看着像"少了两张卡"。
   *
   * auto-fill 的问题在于它只按"能塞下几个"算，不管最后一行剩多少。
   * 这里按卡片数挑一个"最后一行至少填一半"的列数：
   *   1~5 张 → 一行铺满；6 张 → 3+3；7 张 → 4+3；8 张 → 4+4。
   * 新装一个频道会落到 8 → 4+4，不会又回到 5+3 那种不对称。 */
  const n = cards.length;
  const cols = n <= 5 ? n : n === 6 ? 3 : 4;

  return `<section class="achgrid" style="--cols:${cols}" aria-label="各频道数据">
${cards.join('')}
</section>`;
}

function blogSelfStats() {
  try {
    const p = A.counts('post');
    const cm = A.commentCounts();
    return {
      posts: p.all, drafts: p.draft, pages: A.counts('page').all,
      comments: cm.all, commentsPending: cm.pending,
      views: Number(D.siteCounts().views || 0),
    };
  } catch (e) { return null; }
}

/**
 * 企业站三个数（2026-12-03）。
 * ★ 取不到就返回 null，调用方会显示"连不上" —— 不编 0。
 *   显示 0 是骗人：客户以为"今天没人留言"，实际是查询失败了。
 */
function corpSelfStats() {
  try {
    const C = require('./corp');
    const pr = C.list('product', { per: 1, status: 'all' });
    const counts = pr.counts || {};
    const all = pr.total || 0;
    const published = Number(counts.publish || 0);
    const drafts = Number(counts.draft || 0);
    /* ★ 留言先试真实条数：C.messages 在 corp 未初始化时可能抛错，
       那样整张卡会变"连不上"，而产品数其实是好的 —— 分开 try。 */
    let messages = 0, unread = 0;
    try {
      messages = (C.messages({ per: 1 }) || {}).total || 0;
      unread = C.unreadCount() || 0;
    } catch (e) { /* 留言表还没建：当作 0，不影响上面 */ }
    return { products: all, published, drafts, messages, unread };
  } catch (e) { return null; }
}


function listPage(ctx, type) {
  const isPage = type === 'page';
  const q = ctx.url.searchParams;
  const status = q.get('status') || 'all';
  const kw = (q.get('kw') || '').trim();
  const cat = q.get('cat') || '';
  const page = Number(q.get('page') || 1);

  const r = A.listContent({ type, status, kw, cat, page, perPage: 20 });
  const c = A.counts(type);
  const cats = A.allMetas('category');

  const tabs = [
    ['all', '全部', c.all], ['publish', '已发布', c.publish],
    ['draft', '草稿', c.draft], ['private', '私密', c.private], ['trash', '回收站', c.trash],
  ].map(([k, label, n]) => {
    const href = `/admin/${isPage ? 'pages' : 'posts'}?status=${k}${kw ? '&kw=' + encodeURIComponent(kw) : ''}`;
    return `<a class="atab${status === k ? ' on' : ''}" href="${esc(href)}">${esc(label)} <span>${n}</span></a>`;
  }).join('');

  const rows = r.rows.map(x => {
    const pub = x.status === 'publish';
    const titleHtml = pub
      ? `<a class="alink atitle" href="/${esc(x.slug)}.html" target="_blank" rel="noopener">${esc(x.title)}</a>`
      : `<span class="atitle-plain">${esc(x.title)}</span>`;
    return `<tr data-id="${x.id}">
  <td class="acheck"><input type="checkbox" name="ids" value="${x.id}" aria-label="选择"></td>
  <td>
    ${titleHtml}
    ${x.status !== 'publish' ? `<span class="atag ${x.status}">${STATUS_LABEL[x.status] || x.status}</span>` : ''}
    <div class="arow-act">
      <a class="act-edit" href="/admin/posts/${x.id}">编辑</a>
      ${x.status !== 'trash'
        ? `<button type="button" data-act="trash" data-id="${x.id}">移到回收站</button>`
        : `<button type="button" data-act="purge" data-id="${x.id}" class="adanger">永久删除</button>`}
    </div>
  </td>
  <td class="amuted anowrap">${esc(x.cats || '—')}</td>
  <td class="anowrap amuted">${x.tags ? esc(x.tags.split('、').slice(0, 3).join('、')) : '—'}</td>
  <td class="anowrap amuted"><span class="alang-n">${x.langs}</span></td>
  <td class="anowrap amuted">${fmtDate(x.published_at || x.created_at)}</td>
</tr>`;
  }).join('');

  const body = `
<div class="ahead">
  <h1 class="ah1">${isPage ? '页面' : '文章'}</h1>
  <a class="abtn primary" href="/admin/posts/new${isPage ? '?type=page' : ''}">＋ ${isPage ? '新建页面' : '写文章'}</a>
</div>

<div class="atabs">${tabs}</div>

<form class="afilter" method="get" action="/admin/${isPage ? 'pages' : 'posts'}">
  <input type="hidden" name="status" value="${esc(status)}">
  <input type="search" name="kw" value="${esc(kw)}" placeholder="搜索标题或正文…" aria-label="搜索">
  <select name="cat" aria-label="按分类筛选">
    <option value="">全部分类</option>
    ${cats.map(x => `<option value="${x.id}"${String(x.id) === cat ? ' selected' : ''}>${esc(x.name)}（${x.cnt}）</option>`).join('')}
  </select>
  <button class="abtn" type="submit">筛选</button>
  ${kw || cat ? `<a class="abtn ghost" href="/admin/${isPage ? 'pages' : 'posts'}?status=${esc(status)}">清除</a>` : ''}
</form>

${r.rows.length ? `
<div class="abulk">
  <select id="bulkAct" aria-label="批量操作">
    <option value="">批量操作</option>
    <option value="trash">移到回收站</option>
    <option value="publish">标记为已发布</option>
    <option value="draft">标记为草稿</option>
  </select>
  <button class="abtn" type="button" id="bulkGo">应用</button>
  <span class="amuted" id="bulkCount"></span>
</div>

<div class="atable-wrap">
<table class="atable alist">
  <thead><tr>
    <th class="acheck"><input type="checkbox" id="checkAll" aria-label="全选"></th>
    <th>标题</th><th>分类</th><th>标签</th><th>译文</th><th>日期</th>
  </tr></thead>
  <tbody>${rows}</tbody>
</table>
</div>
${pager(`/admin/${isPage ? 'pages' : 'posts'}?status=${status}${kw ? '&kw=' + encodeURIComponent(kw) : ''}${cat ? '&cat=' + cat : ''}`, r.page, r.pages)}
` : `<div class="aempty">
  <p>${kw || cat ? '没有匹配的内容。' : `还没有${isPage ? '页面' : '文章'}。`}</p>
  ${/* ★ 主站文章空 ≠ 出故障（2026-12-05）：多租户站的主站本来就不写文章，
       文章都在各租户博客里。不说清楚，平台主人打开会以为"东西全丢了"。 */
    (ctx && ctx.platform && !isPage)
      ? `<p class="amuted" style="margin:10px 0 16px;line-height:1.8">
           这是平台主站，本身不写文章 —— 用户开通的博客各有各的后台。<br>
           要管某个博客的文章，去「<a class="alink" href="/admin/blogs">博客</a>」里点「进后台」。
         </p>
         <a class="abtn primary" href="/admin/blogs">看全部博客 →</a>`
      : `<a class="abtn primary" href="/admin/posts/new${isPage ? '?type=page' : ''}">写第一篇</a>`}
</div>`}
`;

  return {
    title: isPage ? '页面' : '文章',
    active: isPage ? 'pages' : 'posts',
    body, wide: true,
    currentPath: `/admin/${isPage ? 'pages' : 'posts'}`,
  };
}


/**
 * 企业站三种类型的专属字段（2026-12-02）
 *
 * ★ 为什么参数用「一行一条」的文本框，而不是一堆固定的输入框：
 *   产品参数是典型的「每家电厂都不一样」（规格/材质/功率/认证…）。
 *   做死固定字段，第二家客户就不够用；做动态增删行，交互复杂且移动端难用。
 *   一行 `参数名: 值` 最简单，也最好复制粘贴（从 Excel 里两列直接贴过来）。
 *
 * ★ 存到 fields 表，name 用 `spec_` 前缀 —— 与 lib/corp.js 的 hydrate() 读法一致。
 *   前台只做展示，不关心有哪些键。
 */
function corporaFields(type, item) {
  /* 专页（品牌故事/健康茶/资质）没有价格、没有参数表、不需要文件 ——
     给一堆用不上的框，用户会以为"没填完"不敢存。只留封面。 */
  if (type === 'doc') {
    return imgField('cover', '封面图', item && item.cover, '可留空；有图会显示在标题下方，宽度通栏')
      + `<p class="amuted ahint">专页是长文：正文里用二级标题分段，前台会排成单栏的文章版式。</p>`;
  }

  const specs = item ? A.getSpecs(item.id) : {};
  const pairs = Object.entries(specs);
  const priceHint = type === 'product'
    ? '列表卡右下角显示这行，例如 <code>¥1,280 /饼</code>；留空则不显示价格'
    : '案例的指标写进下面的参数框，会显示成底部三个数字块';
  const specLabel = type === 'product' ? '规格参数' : (type === 'case' ? '关键指标' : '岗位信息');
  const specHint = type === 'product'
    ? '一行一条，左边写名字右边写值。详情页会排成两列参数表。'
    : (type === 'case' ? '一行一条，左边写指标名右边写数值。例如「门店 / 5」「连续供货 / 3 年」。'
      : '一行一条，例如「地点 / 昆明」「经验 / 3 年以上」。');

  const rows = pairs.map(([k, v]) => specRow(k, v)).join('')
    || specRow('', '') + specRow('', '');

  return `
<div class="afield">
  <label for="fPrice">${type === 'product' ? '价格' : '价格 / 备注'}
    <span class="amuted">— ${priceHint}</span></label>
  <input id="fPrice" type="text" name="description" value="${esc(item ? item.description || '' : '')}"
         placeholder="${type === 'product' ? '¥1,280 /饼' : ''}">
</div>

${type === 'download' ? '' : `<div class="afield">
  <label>${specLabel}<span class="amuted">— ${specHint}</span></label>
  <!-- ★ 2026-12-02：原来是「参数名: 值」的纯文本框，要求客户会写这种语法。
       客户不会写，写错了整行被丢掉还不知道。改成左右两列，一行一个。
       批量粘贴保留在折叠区里 —— 从 Excel 复制两列直接贴，仍是最快的录入方式。 -->
  <div class="aspec" id="specBox">
    <div class="aspec-rows" id="specRows">${rows}</div>
    <div class="aspec-act">
      <button type="button" class="abtn ghost sm" id="specAdd">＋ 加一行</button>
      <button type="button" class="abtn ghost sm" id="specBulkBtn">从表格粘贴</button>
    </div>
    <div class="aspec-bulk" id="specBulkWrap" hidden>
      <textarea id="specBulk" rows="5" placeholder="规格	357g&#10;压法	石磨压制&#10;或每行「名字: 值」也可以"></textarea>
      <div class="aspec-act">
        <button type="button" class="abtn sm" id="specBulkApply">用这段替换上面的行</button>
        <span class="amuted asmall">制表符、竖线、冒号都能识别</span>
      </div>
    </div>
    <textarea name="specs" id="specsValue" hidden>${esc(pairs.map(([k, v]) => k + ': ' + v).join('\n'))}</textarea>
  </div>
</div>`}

${type === 'download' ? `<div class="afield">
  <label for="fFile">文件地址
    <span class="amuted">— 点右边上传，或直接填外部链接</span></label>
  <div class="aimg-row">
    <input id="fFile" type="text" name="file_url" value="${esc(item ? (item.fileUrl || '') : '')}"
           placeholder="/uploads/2026/12/产品画册.pdf">
    <button type="button" class="abtn" data-upload-for="fFile" data-upload-any="1">上传文件</button>
  </div>
  <p class="amuted ahint">没有文件地址时，前台这条会显示「文件未上传」并且不可点 ——
    不会渲染成空链接把当前页再打开一次。</p>
</div>

<div class="afield">
  <label for="fSize">文件大小
    <span class="amuted">— 显示在文件名旁边，例如 <code>2.4 MB</code>；可留空</span></label>
  <input id="fSize" type="text" name="file_size" value="${esc(item ? (item.fileSize || '') : '')}"
         placeholder="2.4 MB">
</div>` : ''}

${type === 'product' ? imgField('cover', '封面图', item && item.cover,
  '留空则用正文里的第一张图。比例建议 1:0.86（竖一点），四张卡并排才齐。') : ''}`;
}

/** 一行参数：左边名字、右边值。两条都是 .aspec-k / .aspec-v，提交时由 JS 拼成文本 */
function specRow(k, v) {
  return `<div class="aspec-row">
  <input type="text" class="aspec-k" value="${esc(k || '')}" placeholder="参数名" aria-label="参数名">
  <input type="text" class="aspec-v" value="${esc(v || '')}" placeholder="值" aria-label="参数值">
  <button type="button" class="aspec-x" aria-label="删掉这一行" title="删掉这一行">×</button>
</div>`;
}

/**
 * 图片字段：输入框 + 上传按钮 + 预览。
 * ★ 客户不会去媒体库复制地址再回来粘。按钮选图 → 转 webp → 上传 → 回填。
 *   输入框保留，老图直接粘地址也还行。
 */
function imgField(name, label, val, hint) {
  const id = 'f' + name.replace(/[^a-z]/gi, '').replace(/^./, c => c.toUpperCase());
  const v = String(val || '');
  return `<div class="afield">
  <label for="${id}">${esc(label)}<span class="amuted">— ${hint}</span></label>
  <div class="aimg-row">
    <input id="${id}" type="text" name="${esc(name)}" value="${esc(v)}" placeholder="/uploads/…（或点右边上传）" autocomplete="off">
    <button type="button" class="abtn" data-upload-for="${id}">上传图片</button>
  </div>
  <img class="aimg-prev" id="pv_${id}" src="${esc(v)}" alt=""${v ? '' : ' hidden'}>
</div>`;
}


function editor(ctx, id) {
  const isNew = !id;
  const item = isNew ? null : A.getContent(id);
  if (!isNew && !item) return null;

  /**
   * ★★ 类型判定（2026-12-02）
   * 原来只有 page / post 两档。企业站的 product / case / job 传进来
   * 一律被当 post：存进去是 post，企业站列表按 type 过滤 → 查不到，
   * 表现出来就是「保存成功但列表里没有」，最难查的那一类。
   * 现在按白名单认，并把 `type` 一路带到 createContent。
   */
  const CORP_TYPES = ['product', 'case', 'job', 'download', 'doc'];
  const qType = String(ctx.url.searchParams.get('type') || '');
  const type = (qType === 'page' || (item && item.type === 'page')) ? 'page'
    : (CORP_TYPES.includes(qType) || (item && CORP_TYPES.includes(item.type))) ? (item ? item.type : qType)
    : 'post';
  const isCorp = CORP_TYPES.includes(type);
  const cats = A.allMetas('category');
  const tags = A.allMetas('tag');
  const langs = D.languages().filter(l => l !== 'zh');
  const curCats = new Set((item ? item.cats : []).map(x => x.id));
  const curTags = new Set((item ? item.tags : []).map(x => x.id));
  const trMap = new Map((item ? item.translations : []).map(x => [x.lang, x]));

  /* 付费墙（2026-12-12，P2-2）：只有**文章**能设。
     页面/产品/资料/专页不卖单篇 —— 它们的"付费"是整站会员，
     给它们挂一个"会员文章"开关只会造出"产品详情页要先付钱"的怪东西。 */
  let pw = null;
  if (!isNew && type === 'post') {
    try { pw = require('./paywall').cfgAny(item.id); } catch (e) { pw = null; }
  }

  const TYPE_LABEL = { product: '产品', case: '案例', job: '招聘', download: '资料', doc: '专页' };
  const title = isNew
    ? (type === 'page' ? '新建页面' : isCorp ? '新增' + TYPE_LABEL[type] : '写文章')
    : '编辑：' + item.title;

  const selTags = item ? (item.tags || []) : [];
  const selChips = selTags.map(t =>
    `<button type="button" class="atag-on" data-tag-off="${t.id}">${esc(t.name)}<span aria-hidden="true">×</span></button>`).join('');

  const langTabs = [
    `<button type="button" class="alang on" data-lang="zh">中文</button>`,
    ...langs.map(l => {
      const tr = trMap.get(l);
      return `<button type="button" class="alang${tr ? ' has' : ''}" data-lang="${l}">${esc(langName(l))}${tr ? '' : '<i>未译</i>'}</button>`;
    }),
  ].join('');

  const trPanels = langs.map(l => {
    const tr = trMap.get(l) || {};
    return `<div class="alang-panel" data-lang="${l}" hidden>
  <div class="afield">
    <label>标题（${esc(langName(l))}）</label>
    <input type="text" name="tr_${l}_title" value="${esc(tr.title || '')}" data-tr="${l}" data-k="title">
  </div>
  <div class="afield">
    <label>摘要</label>
    <textarea name="tr_${l}_excerpt" rows="3" data-tr="${l}" data-k="excerpt">${esc(tr.excerpt || '')}</textarea>
  </div>
  <div class="afield">
    <label>正文（Markdown）</label>
    <div class="aeditor" data-tr-editor="${l}">
      <div class="aed-bar" data-bar></div>
      <textarea class="aed-text" name="tr_${l}_content" rows="18" data-tr="${l}" data-k="content">${esc(tr.content || '')}</textarea>
    </div>
  </div>
</div>`;
  }).join('');

  /* 企业站不显示标签卡（2026-12-02）：客户不会用标签，一屏 395 个标签只会吓人。
     博客的标签生态保持不变。 */
  const tagCardHtml = `
    <section class="acard" id="tagCard">
      <div class="acard-h">
        <h2>标签</h2>
        <!--
          默认收起：395 个标签全铺开会把侧栏撑成一堵墙，把下面的「摘要」「发布」
          挤到看不见的地方。收起后只显示已选的，需要换再点开。
          用 <button> 而不是 <details>：按钮可以带「已选 N」的实时计数，
          而且收起态和展开态的文案能各自写清楚。
        -->
        <button type="button" class="acard-toggle" id="tagToggle"
                aria-expanded="false" aria-controls="tagPick">选择标签 <i id="tagToggleN"></i></button>
      </div>
      <div class="acard-b">
        <div class="atag-sel" id="tagSel">${selChips}</div>
        <div class="atag-pick" id="tagPick" hidden>
          ${tags.filter(t => t.cnt > 0 || curTags.has(t.id)).slice(0, 200).map(t =>
            `<label class="atag-chip${curTags.has(t.id) ? ' on' : ''}">
              <input type="checkbox" name="tags" value="${t.id}" ${curTags.has(t.id) ? 'checked' : ''}>
              ${esc(t.name)}</label>`).join('')}
        </div>
        <input type="text" id="newTags" placeholder="新增标签，逗号分隔后回车" autocomplete="off">
        <p class="amuted ahint">标签只影响归档与相关阅读，分类才是主结构。</p>
      </div>
    </section>
`;

  const body = `
<form class="aedit" id="editForm" data-id="${isNew ? '' : item.id}" data-type="${type}">
<input type="hidden" name="type" value="${esc(type)}">
<div class="ahead">
  <h1 class="ah1">${esc(title)}</h1>
  <div class="ahead-act">
    <a class="abtn ghost" href="${isCorp
      ? ({ case: '/admin/corp/cases', job: '/admin/corp/more', download: '/admin/corp/more', doc: '/admin/corp/docs' }[type] || '/admin/corp/products')
      : (type === 'page' ? '/admin/pages' : '/admin/posts')}">返回列表</a>
    <button class="abtn" type="button" id="saveDraft">存草稿</button>
    ${isCorp ? `<button class="abtn" type="button" id="saveBack">发布并返回</button>` : ''}
    <button class="abtn primary" type="submit" id="savePublish">${isCorp ? '发布' : '发布'}</button>
  </div>
</div>

<div class="aedit-grid">
  <div class="aedit-main">
    <div class="afield">
      <label for="fTitle">标题</label>
      <input id="fTitle" type="text" name="title" value="${esc(item ? item.title : '')}"
             placeholder="标题" autocomplete="off" required>
    </div>

    <div class="afield">
      <label for="fSlug">别名（URL）<span class="amuted">— 只用英文字母、数字、连字符；留空自动生成，中文标题会用编号（p123）代替</span></label>
      <div class="ainput-pre"><span>/${type === 'page' ? '' : ''}</span>
        <input id="fSlug" type="text" name="slug" value="${esc(item ? item.slug : '')}" placeholder="auto" autocomplete="off">
        <span>.html</span></div>
    </div>

    <div class="afield">
      <label>正文<span class="amuted">— 支持 Markdown；图片可粘贴、拖入或点工具栏上传，自动转 webp</span></label>
      <div class="aeditor" id="editor">
        <div class="aed-bar" data-bar></div>
        <textarea class="aed-text" id="fContent" name="content" rows="24"
                  placeholder="在这里写…">${esc(item ? item.content : '')}</textarea>
      </div>
      <div class="aed-foot">
        <span class="amuted" id="edStat">0 字</span>
        <button type="button" class="abtn ghost sm" id="btnPreview">预览渲染效果</button>
        ${AI.enabled() ? `<span class="ai-btns" id="aiBtns">
          <button type="button" class="abtn ghost sm" data-ai="continue">接着写</button>
          <button type="button" class="abtn ghost sm" data-ai="outline">出提纲</button>
          <button type="button" class="abtn ghost sm" data-ai="polish">润色这一段</button>
        </span>` : ''}
      </div>
      ${AI.enabled() ? `
      <div class="ai-panel" id="aiPanel" hidden>
        <div class="ai-h">
          <b>AI 建议</b>
          <span class="amuted">点「用这一段」才会写进正文；一次只加一段，随时可以不要</span>
          <button type="button" class="ai-x" id="aiClose" aria-label="关掉">×</button>
        </div>
        <div class="ai-list" id="aiList"></div>
        <p class="amuted ai-foot">这些字<b>还没有</b>进你的正文，也没有存到服务器。
          要留哪一段就点「用这一段」，不要就点「不要」—— 编辑器里原有的字一个都没动。</p>
      </div>` : ''}
    </div>

    ${isCorp ? corporaFields(type, item) : ''}

    ${(!isCorp && langs.length) ? `
    <div class="afield">
      <label>其他语言版本
        <span class="amuted">— 中文原文在上面，这里填各语言译文；没填的语言前台给中文</span>
      </label>
      <div class="alang-bar">${langTabs}</div>
      ${trPanels}
      <p class="amuted ahint">译文保存时会标记为「人工译文」，以后跑 AI 重译不会覆盖它。</p>
    </div>` : ''}
  </div>

  <aside class="aedit-side">
    <section class="acard">
      <div class="acard-h"><h2>发布</h2></div>
      <div class="acard-b">
        <div class="afield tight">
          <label for="fStatus">状态</label>
          <select id="fStatus" name="status">
            ${(isCorp ? ['publish', 'draft'] : ['publish', 'draft', 'private']).map(s =>
              `<option value="${s}"${(item ? item.status : 'draft') === s ? ' selected' : ''}>${STATUS_LABEL[s]}</option>`).join('')}
          </select>
        </div>
        ${item ? `<dl class="adl tight">
          <dt>创建</dt><dd>${fmtDate(item.created_at)}</dd>
          <dt>更新</dt><dd>${fmtDate(item.updated_at)}</dd>
          <dt>浏览</dt><dd>${item.views || 0}</dd>
        </dl>` : ''}
      </div>
    </section>

    ${type === 'post' ? `
    <section class="acard" id="pwCard">
      <div class="acard-h"><h2>付费墙</h2></div>
      <div class="acard-b">
        <div class="afield tight">
          <label for="pwOn">
            <input type="checkbox" id="pwOn"${pw && pw.on_ ? ' checked' : ''}>
            这是会员文章<span class="amuted">— 不订阅的人只能看到开头</span>
          </label>
        </div>
        <div class="afield tight">
          <label for="pwPct">免费试读<span class="amuted">— 百分比</span></label>
          <input id="pwPct" type="number" min="1" max="95" step="1" value="${pw ? Number(pw.free_pct) || 35 : 35}">
        </div>
        <div class="afield tight">
          <label for="pwChars">或按字数<span class="amuted">— 填 0 就按上面的百分比</span></label>
          <input id="pwChars" type="number" min="0" step="10" value="${pw ? Number(pw.free_chars) || 0 : 0}">
        </div>
        <div class="afield tight">
          <label for="pwPrice">单篇价<span class="amuted">— 分，填 0 = 只对会员开放</span></label>
          <input id="pwPrice" type="number" min="0" step="100" value="${pw ? Number(pw.price) || 0 : 0}">
        </div>
        <div class="afield tight">
          <label for="pwNote">给读者的一句说明<span class="amuted">— 可留空</span></label>
          <input id="pwNote" type="text" maxlength="60" value="${esc(pw ? pw.note || '' : '')}"
                 placeholder="例如：这一篇是系列里的第五讲">
        </div>
        <p class="amuted ahint" style="margin:10px 0 0;line-height:1.8">
          试读是<b>真的截断</b> —— 后面的字不会进 HTML，按 Ctrl+U 也看不到。<br>
          会员价在「会员与付费墙」里统一设。
        </p>
      </div>
    </section>` : ''}

    <section class="acard">
      <div class="acard-h"><h2>分类</h2></div>
      <div class="acard-b">
        <div class="achecks">
          ${cats.map(c => `<label><input type="checkbox" name="cats" value="${c.id}"
            ${curCats.has(c.id) ? 'checked' : ''}> ${esc(c.name)}</label>`).join('')}
        </div>
        <p class="amuted ahint">没有合适的？<a href="/admin/cats">去新建分类</a></p>
      </div>
    </section>

    ${isCorp ? '' : tagCardHtml}

    <section class="acard">
      <div class="acard-h"><h2>摘要</h2></div>
      <div class="acard-b">
        <textarea name="excerpt" rows="4" placeholder="列表页与分享卡片用；留空则自动截取正文开头">${esc(item ? item.excerpt : '')}</textarea>
        ${isCorp ? `<p class="amuted ahint">${type === 'product'
          ? '产品页这一行显示在名称下面，写「年份 · 产区 · 形制」，例如「2026 春 · 易武正山 · 生饼」'
          : '案例页这一行是一句话概述，写「谁、遇到什么问题、怎么解决」'}</p>` : ''}
      </div>
    </section>

    ${isCorp ? `<section class="acard">
      <div class="acard-h"><h2>推荐</h2></div>
      <div class="acard-b">
        <label style="display:flex;align-items:center;gap:8px;font-size:14px">
          <input type="checkbox" name="featured" value="1"${item && item.featured ? ' checked' : ''}>
          在首页优先展示
        </label>
        <p class="amuted ahint">只影响排序与角标，不隐藏别的内容。</p>
      </div>
    </section>` : ''}
  </aside>
</div>
</form>

<div class="amodal" id="previewModal" hidden>
  <div class="amodal-box">
    <div class="amodal-h"><h3>预览</h3><button type="button" class="amodal-x" id="previewClose">×</button></div>
    <div class="amodal-b article-content" id="previewBody"></div>
  </div>
</div>
`;

  return {
    title, active: isCorp ? 'corp' : (type === 'page' ? 'pages' : 'posts'), body, wide: true,
    currentPath: isCorp ? '/admin/corp' : '/admin/posts',
    extraBody: `<script src="/editor.js?v=${esc(ctx.build)}" defer></script>`,
  };
}

module.exports = { dashboard, listPage, editor };

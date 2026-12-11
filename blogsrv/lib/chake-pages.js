'use strict';
/**
 * 茶客 · 博客频道首页（2026-12-04）
 * ===========================================================================
 * 老吕：「1，现在的论坛首页应该是网站首页，还要有单独的博客频道首页和论坛首页。
 *        2，博客首页就是一个博客的推介页面，包括优势介绍、开通和推荐博客、博文展示模块。」
 *
 * 三个层次的地址，各管一件事：
 *
 *   chake.org/           网站首页（综合）—— 论坛程序里，hero + 博客三卡 + 论坛 5 条
 *   chake.org/forum      论坛频道首页  —— 论坛程序里，20 条 + 分页 + 左栏
 *   blog.chake.org/      **博客频道首页**（本文件）—— 博客程序里，推介页
 *   blog.chake.org/latest 博客的文章流（原来的聚合页），推介页的「全部文章」落点
 *
 * ★ 为什么放在 `lib/<名字>-pages.js` 而不是直接改 views.js：
 *   `home_style` 本来就是给"站点自带首页"留的扩展点（kangri 走的就是这条路）。
 *   直接改共用首页 = 所有跑 laolv 版式的站一起变，而这件事只有茶客要。
 *   后台「外观 → 首页风格」填 `chake` 即可切换，不用改部署脚本。
 *
 * ★ 这个页面**只能读**：不写库、不登录也能看。它要回答三个问题：
 *   ① 这是什么东西（hero）
 *   ② 比在别处写好在哪（优势介绍，四条，每条都对着真实存在的能力）
 *   ③ 已经有人在写吗（推荐博客 + 最新文章）—— 空站的落地页最缺这个
 */

const BCACHE = { at: 0, box: null };
const TTL = 60000;

function data() {
  if (BCACHE.box && Date.now() - BCACHE.at < TTL) return BCACHE.box;
  /* 读不到库时返回空，不抛 —— 落地页 500 比"少一块内容"严重得多
     （同 blog-feed.js 的约束 2）。 */
  const BH = require('./blog-host');
  let rows = [], recent = [];
  try { rows = BH.listBlogs(500); } catch (e) { rows = []; }
  try { recent = BH.recentAcrossBlogs(24); } catch (e) { recent = []; }

  /* ★ 主站（id=1，没有子域）不进「推荐博客」：
     它的地址不是 `xxx.chake.org`，链上去会绕回聚合页自己。 */
  const tenants = rows.filter(b => b && b.subdomain);
  const posts = tenants.reduce((s, b) => s + (Number(b.posts) || 0), 0);
  const box = {
    base: BH.baseDomain(),
    blogs: tenants,
    posts,
    authors: tenants.length,
    /* 只要有子域才可点：主站文章（sub 为空）链不到具体租户，露出来就是死链 */
    recent: recent.filter(r => r && r.sub).slice(0, 9),
  };
  BCACHE.box = box;
  BCACHE.at = Date.now();
  return box;
}

function reset() { BCACHE.at = 0; BCACHE.box = null; }

function homeView(ctx) {
  const lang = String((ctx && ctx.lang) || 'zh');
  const R = require('./route');
  const { esc } = require('./md');
  const D = require('./db');

  /* ★★ 只在**主站/聚合站**上出推介页（2026-12-04）。
     `blog.home_style` 是**站点级** option，不是「主机级」—— 一个租户子域
     和一个聚合站共用同一个库、同一份 option。不在这里拦一道，
     `shanli_tea.chake.org/` 打开会是茶客的招商页，博主的文章一篇都看不见。
     这是"配置生效范围写错"的典型：option 是站的，主机是请求的。
     判据：当前请求有子域（= 正在看某个博主），就返回 null 让 views 回落到列表首页。 */
  try {
    const BH = require('./blog-host');
    const cur = BH.current();
    if (cur && String(cur.subdomain || '')) return null;
  } catch (e) { /* 读不到就当主站处理（宁可多一个推介页，也不要整页 500） */ }

  const d = data();

  const site = String(D.opt('site.name', '') || '茶客');
  const tenant = d.base || 'chake.org';
  const fmt = v => Number(v || 0).toLocaleString('en-US');

  /* 配色套数从真实清单来，不写死 —— 写死一个数字，以后加一套就成了假话。 */
  let palN = 0;
  try {
    const idx = require('../themes/palettes/_index.json');
    palN = (idx.items || []).length;
  } catch (e) { palN = 0; }

  /* 子域规则与 bbssrv 的 hero 表单、lib/subdomain.js 三处必须一致：
     5–20 位、小写字母数字开头结尾、中间允许 - 和 _。
     三处不一致的后果不是报错，是"前面说能开、后面开不出来"。 */
  const SUB_RE = '[a-z0-9][a-z0-9_-]{3,18}[a-z0-9]';

  /* ★ 开通入口按登录态分流（2026-12-05 老吕实测踩到）：
     「我已经登陆，开通二级域名这，又给我去注册，这是什么逻辑？」
     原来两处都写死 /register，已登录的人填完名字点「开通」又回到注册页。
     已登录 → /domains（那一页有博客就给「进后台」，没有才给表单）；
     未登录 → /register（注册成功会带着 sub 自动开通，这条没变）。 */
  const me = (ctx && ctx.me) || null;
  const joinHref = me ? '/domains' : '/register';

  const hero = `<section class="lg-hero">
  <div class="lg-hero-l">
    <p class="lg-kicker">${esc(site)} · 博客</p>
    <h1>写茶，写器，写日子。</h1>
    <p class="lg-sub">每个喝茶的人都值得有一个自己的地址。写完就是你的：独立子域、能翻的归档、顺手就能换的配色。</p>
    <div class="lg-nums">
      <span><b>${fmt(d.authors)}</b>位作者</span>
      <span><b>${fmt(d.posts)}</b>篇文章</span>
      ${palN ? `<span><b>${palN}</b>套配色</span>` : ''}
    </div>
  </div>
  <div class="lg-hero-r">
    <div class="lg-cta">
      <div class="lg-cta-t">认领你的地址<em>免费</em></div>
      <p class="lg-cta-s">填个名字，剩下的都好说。写下来的东西永远是你的。</p>
      <form class="lg-form" action="${joinHref}" method="get">
        <input name="sub" type="text" placeholder="你的名字" aria-label="你的名字"
          minlength="5" maxlength="20" pattern="${SUB_RE}"
          title="5–20 个字符，只能用小写字母、数字、- 和 _"
          autocomplete="off" autocapitalize="none" spellcheck="false" required>
        <span class="lg-sfx">.${esc(tenant)}</span>
        <button type="submit">开通</button>
      </form>
      <div class="lg-note">
        <span>${me ? '你已登录，填个名字就能开' : '至少 5 个字符'}</span>
        <span>${d.authors ? `已有 ${d.authors} 位作者` : '刚开张'}</span>
      </div>
    </div>
  </div>
</section>`;

  /* 优势介绍：四条，每条都对着**这个站真的有的**能力。
     不写"高效""优雅"这类形容词（形容词谁都会写，也谁都记不住）。 */
  const FEATS = [
    {
      t: '地址是你自己的',
      s: `写下来是 <code>名字.${esc(tenant)}</code>，不是 <code>/post/123</code>。发给朋友像一句话，不像一串编号。`,
    },
    {
      t: palN ? `${palN} 套配色，页脚一键换` : '配色随你换',
      s: '先把字写好，颜色随时改。一套版式不动，只换色 —— 不会因为换色把版面弄坏。',
    },
    {
      t: '分类、标签、归档、搜索',
      s: '写完是一本可以翻的书，不是一条只能往下滑的时间线。日子久了，这些才值钱。',
    },
    {
      t: '内容在库里，随时能搬走',
      s: '文章存在自己的数据库里，能导出。不用先想"将来能不能带走"再决定写不写。',
    },
  ];
  const feats = `<section class="lg-feats">${FEATS.map(f => `<article class="lg-feat">
  <h3>${f.t}</h3>
  <p>${f.s}</p>
</article>`).join('')}</section>`;

  const blogCards = d.blogs.slice(0, 8).map(b => {
    const url = 'https://' + b.subdomain + '.' + tenant + '/';
    return `<a class="lg-blog" href="${esc(url)}">
  <span class="lg-av" aria-hidden="true">${esc(String(b.title || b.subdomain).slice(0, 1))}</span>
  <span class="lg-blog-tx">
    <strong>${esc(b.title || b.subdomain)}</strong>
    <em>${esc(b.subdomain)}.${esc(tenant)} · ${Number(b.posts) || 0} 篇</em>
  </span>
</a>`;
  }).join('');

  const postCards = d.recent.map(r => {
    /* ★ 详情页地址必须走 R.postUrl（真源），不手拼 —— 手拼 `/article/<slug>`
       曾经在聚合页上让每一篇都 404，而页面自己 200。 */
    const url = 'https://' + r.sub + '.' + tenant + R.postUrl(lang, r.slug);
    return `<article class="lg-post">
  <h3><a href="${esc(url)}">${esc(r.title)}</a></h3>
  ${r.excerpt ? `<p>${esc(String(r.excerpt).replace(/\s+/g, ' ').trim().slice(0, 88))}</p>` : ''}
  <div class="lg-post-m"><span>${esc(r.sub)}</span></div>
</article>`;
  }).join('');

  const body = hero
    + `<h2 class="lg-h2">在这里写，和别处有什么不一样</h2>${feats}`
    + (blogCards
      ? `<h2 class="lg-h2">推荐博客<a class="lg-more" href="/latest">全部 →</a></h2>
         <section class="lg-blogs">${blogCards}</section>`
      : '')
    + (postCards
      ? `<h2 class="lg-h2">最新文章<a class="lg-more" href="/latest">全部文章 →</a></h2>
         <section class="lg-posts">${postCards}</section>`
      : '')
    + `<section class="lg-end">
    <p>不用先想好写什么。第一篇写你今天喝的那泡茶就够了。</p>
    <a class="lg-btn" href="${joinHref}">认领你的地址<span aria-hidden="true">→</span></a>
  </section>`;

  return {
    body,
    title: '',
    pageType: 'blog-landing',
    /* 落地页要全宽：三栏骨架会把 hero 切成 236/1fr/300，「大标题 + 右侧开通卡」就没了。 */
    noSide: true,
    canonical: (ctx && ctx.origin ? ctx.origin : '') + '/',
    desc: `${site}博客：写茶，写器，写日子。独立子域、分类标签归档、多套配色，免费开通。`,
  };
}

module.exports = { homeView, reset };

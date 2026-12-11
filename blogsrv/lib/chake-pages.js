'use strict';


const BCACHE = { at: 0, box: null };
const TTL = 60000;

function data() {
  if (BCACHE.box && Date.now() - BCACHE.at < TTL) return BCACHE.box;
  
  const BH = require('./blog-host');
  let rows = [], recent = [];
  try { rows = BH.listBlogs(500); } catch (e) { rows = []; }
  try { recent = BH.recentAcrossBlogs(24); } catch (e) { recent = []; }

  
  const tenants = rows.filter(b => b && b.subdomain);
  const posts = tenants.reduce((s, b) => s + (Number(b.posts) || 0), 0);
  const box = {
    base: BH.baseDomain(),
    blogs: tenants,
    posts,
    authors: tenants.length,
    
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

  
  try {
    const BH = require('./blog-host');
    const cur = BH.current();
    if (cur && String(cur.subdomain || '')) return null;
  } catch (e) {  }

  const d = data();

  const site = String(D.opt('site.name', '') || '茶客');
  const tenant = d.base || 'chake.org';
  const fmt = v => Number(v || 0).toLocaleString('en-US');

  
  let palN = 0;
  try {
    const idx = require('../themes/palettes/_index.json');
    palN = (idx.items || []).length;
  } catch (e) { palN = 0; }

  
  const SUB_RE = '[a-z0-9][a-z0-9_-]{3,18}[a-z0-9]';

  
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
    
    noSide: true,
    canonical: (ctx && ctx.origin ? ctx.origin : '') + '/',
    desc: `${site}博客：写茶，写器，写日子。独立子域、分类标签归档、多套配色，免费开通。`,
  };
}

module.exports = { homeView, reset };

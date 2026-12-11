'use strict';


const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');


function bbViews() {
  if (bbViews._m) return bbViews._m;
  try {
    bbViews._m = require('./bbs-views');
  } catch (e) {
    bbViews._m = null;
  }
  return bbViews._m;
}


function forumCss() {
  try {
    return fs.readFileSync(path.join(ROOT, 'themes', 'kangri', 'forum.css'), 'utf8');
  } catch (e) {
    return '';
  }
}


const esc = (v) => String(v == null ? '' : v)
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const str = (v) => (v == null ? '' : String(v));
const num = (v) => { const n = Number(v); return Number.isFinite(n) ? Math.trunc(n) : 0; };


function toSec(v) {
  if (!v) return 0;
  if (typeof v === 'number') return v > 1e11 ? Math.floor(v / 1000) : v;
  const s = String(v).trim();
  if (/^\d+$/.test(s)) return toSec(Number(s));
  const t = Date.parse(s.replace(' ', 'T') + (/(Z|[+-]\d\d:?\d\d)$/.test(s) ? '' : '+08:00'));
  return Number.isFinite(t) ? Math.floor(t / 1000) : 0;
}

function plain(s, n) {
  const t = String(s || '')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/<[^>]+>/g, ' ')
    .replace(/[#>*_`~|-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return n && t.length > n ? t.slice(0, n) + '…' : t;
}


function shell(inner, left, right) {
  return `<div class="bbs-forum">
<div class="layout">
<aside class="sidebar-left">${left || ''}</aside>
<main class="col-main" id="main">${inner}</main>
<aside class="sidebar-right">${right || ''}</aside>
</div>
</div>`;
}


function leftRail(o) {
  const cats = (o.boards || []).filter(b => b && b.slug).map((b, i) =>
    `<a class="cat-row${b.id === o.curBoard ? ' on' : ''}" href="/forum-b${num(b.id)}.html"
       ><i class="cat-dot c${i % 6}" aria-hidden="true"></i><span>${esc(b.name)}</span><em>${num((o.boardCounts || {})[b.id] !== undefined ? o.boardCounts[b.id] : b.threads)}</em></a>`).join('');

  
  const tags = (o.tags || []).map(g =>
    `<a class="tag-chip${o.curTag === str(g.slug) ? ' on' : ''}" href="/forum.html?tag=${encodeURIComponent(str(g.slug))}">${esc(g.name)}<i>${num(g.count)}</i></a>`).join('');

  return `<section class="side-card cat-card">
<a class="cat-home${o.curBoard ? '' : ' on'}" href="/forum.html"${o.curBoard ? '' : ' aria-current="page"'}
  ><i class="cat-dot c0" aria-hidden="true"></i><span>社区首页</span></a>
<div class="cat-div"></div>
${cats}
</section>
${tags ? `<section class="side-card"><h2 class="side-card-t">标签</h2><div class="tags-cloud">${tags}</div><a class="cat-all" href="/forum-tags.html">全部标签 →</a></section>` : ''}
<section class="side-card"><h2 class="side-card-t">社区</h2>
<a class="side-link" href="/about-editorial.html"><span>编审说明</span><b aria-hidden="true">→</b></a>
<a class="side-link" href="/forum.html?sort=good"><span>精华主题</span><b aria-hidden="true">→</b></a>
</section>`;
}


function rightRail(o) {
  const me = o.me;
  const back = encodeURIComponent('/forum.html');
  const who = me
    ? `<div class="uc-card-top"><span class="av" aria-hidden="true">${esc((me.nickname || me.username || '我').slice(0, 1))}</span>
  <div class="uc-card-id"><strong>${esc(me.nickname || me.username)}</strong><span>已登录</span></div></div>
  <a class="btn-new" href="/forum-new.html">＋ 发起新主题</a>`
    : `<div class="uc-card-top"><span class="av av-guest" aria-hidden="true">访</span>
  <div class="uc-card-id"><strong>访客</strong><span>登录后参与讨论</span></div></div>
  <a class="btn-new" href="/login?back=${back}">＋ 登录后发主题</a>`;

  const acts = `<div class="user-acts">${
    me
      ? `<a class="ua-strong" href="/user">用户中心</a><a href="/user">我的收藏</a>`
      : `<a class="ua-strong" href="/login?back=${back}">登录</a><a href="/register?back=${back}">注册</a><a href="/user">用户中心</a>`
  }</div>
<a class="follow-link" href="/user"><span>我的关注</span><b aria-hidden="true">→</b></a>`;

  const st = o.stats || {};
  const cell = (v, t) => '<div><strong>' + num(v) + '</strong><span>' + esc(t) + '</span></div>';

  const hotRows2 = (o.hot || []).slice(0, 8);
  const hot = hotRows2.length
    ? `<section class="side-card hot-card"><h2 class="side-card-t">热门主题</h2><ol class="hot-list">${hotRows2.map((x, i) =>
      '<li><span>' + (i + 1) + '</span><a href="/forum-t' + num(x.id) + '.html">' + esc(plain(x.title, 26)) + '</a><em>' + num(x.replies !== undefined ? x.replies : x.c) + '</em></li>').join('')}</ol></section>`
    : '';

  return `<section class="side-card user-card">${who}${acts}</section>
<section class="side-card"><h2 class="side-card-t">社区数据</h2>
<div class="stats-grid">${cell(st.threads, '主题')}${cell(st.replies, '回复')}${cell(st.members, '参与者')}${cell(st.today, '今日')}</div>
</section>
${hot}`;
}


function listPage(o) {
  const V = bbViews();
  if (!V) return null;
  const inner = V.listBody({
    lang: 'zh',
    heading: o.heading || '',
    cat: o.cat || null,
    topics: o.topics || [],
    count: o.count || (o.topics || []).length,
    sort: o.sort || 'latest',
    base: o.base || '/forum.html',
    page: o.page || 1,
    total: o.pages || 1,
  });
  return shell(inner, leftRail(o), rightRail(o));
}


function tagPage(o) {
  const inner = `<div class="list-head"><h1>${esc(o.heading || '标签')}</h1>`
    + `<span class="list-count">${num(o.count || 0)} 个</span></div>`
    + `<div class="tags-page">${o.inner || ''}</div>`
    + '<p class="tags-hint">标签由帖子内容自动提取（标题命中的权重更高）。'
    + '要新增，在帖子里写到这个词即可；帖子多了以后跑一次 '
    + '<code>tools/rebuild-forum-tags.js</code> 重建。</p>';
  return shell(inner, leftRail(o), rightRail(o));
}


function threadPage(o) {
  const V = bbViews();
  if (!V) return null;
  const inner = V.topicBody({
    lang: 'zh',
    topic: o.topic,
    posts: o.posts || [],
    me: o.me || null,
    tags: o.tags || [],
    isFav: false,
    canMod: false,
    canAccept: false,
    likedPosts: new Set(),
    likeCounts: new Map(),
  });
  return shell(inner, leftRail(o), rightRail(o));
}

module.exports = { tagPage, forumCss, listPage, threadPage, shell, leftRail, rightRail, toSec, plain, esc, num, str, bbViews };

'use strict';
/**
 * 抗日论坛：用 bbs.laolv.org 的结构与样式，数据仍来自 kangri 库
 * ---------------------------------------------------------------------------
 * 老吕（2026-11-30）：「这个抗日的论坛，还是没有做彻底。应该用 bbs.laolv.org
 * 的论坛该色系，之前的抗日论坛除数据其他都不要。」
 *
 * 所以本模块**不自己写 HTML 结构**，而是：
 *   · 视图层：`lib/bbs-views.js` —— 结构与类名 1:1 照 bbssrv/views/{list,topic}.js，
 *     但**自包含**（不跨服务 require：七站是七个独立容器，blogsrv 里没有 bbssrv）；
 *   · 样式层：`themes/kangri/forum.css` 由 `tools/gen-forum-css.js` 从
 *     `bbssrv/public/bbs.css` 机械生成（选择器加 `.bbs-forum` 前缀，变量走色板）；
 *   · 数据层：把 `kangri_forum_boards / threads / replies` 映射成 bbs 视图要的 shape。
 *
 * 唯一的"另写"是**三栏骨架**（sidebar-left / col-main / sidebar-right）——
 * bbs 的骨架在 `bbssrv/views/layout.js` 里，那个模块会拉页头页脚与统计脚本，
 * 而我们的页头页脚由平台壳 `L.page()` 提供，不能再拉一套，所以骨架在这里重拼。
 *
 * 数据映射对照：
 *   boards  → 左侧分类卡（.cat-card 的 .cat-row）
 *   threads → topics（title / cat_slug / user_name / replies / last_user / created_at …）
 *   replies → posts（floor / user_name / body_html / created_at / like_count）
 */

const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');

/* ★ 用本站自包含的 bbs-views.js，**不跨服务 require** ——
   七站是七个独立容器，blogsrv 里没有 bbssrv 目录（铁律 8）。
   实测跨服务 require 在容器内直接抛错 → 论坛静默回退旧样式。
   结构与类名仍 1:1 照 bbssrv 那份，改一边要同步另一边。 */
function bbViews() {
  if (bbViews._m) return bbViews._m;
  try {
    bbViews._m = require('./bbs-views');
  } catch (e) {
    bbViews._m = null;
  }
  return bbViews._m;
}

/** 论坛样式：生成物随主题一起部署 */
function forumCss() {
  try {
    return fs.readFileSync(path.join(ROOT, 'themes', 'kangri', 'forum.css'), 'utf8');
  } catch (e) {
    return '';
  }
}

/* ── 小工具 ─────────────────────────────────────────────────────────────── */
const esc = (v) => String(v == null ? '' : v)
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const str = (v) => (v == null ? '' : String(v));
const num = (v) => { const n = Number(v); return Number.isFinite(n) ? Math.trunc(n) : 0; };

/* 秒级时间戳（bbs 视图用 T.rel / T.day / new Date(t*1000)） */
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

/* ── 三栏骨架（结构照 bbs，类名照 bbs，样式来自 forum.css）──────────────── */
function shell(inner, left, right) {
  return `<div class="bbs-forum">
<div class="layout">
<aside class="sidebar-left">${left || ''}</aside>
<main class="col-main" id="main">${inner}</main>
<aside class="sidebar-right">${right || ''}</aside>
</div>
</div>`;
}

/** 左侧：分类卡（bbs 的 .cat-card）+ 标签云 + 入口链接 */
function leftRail(o) {
  const cats = (o.boards || []).filter(b => b && b.slug).map((b, i) =>
    `<a class="cat-row${b.id === o.curBoard ? ' on' : ''}" href="/forum-b${num(b.id)}.html"
       ><i class="cat-dot c${i % 6}" aria-hidden="true"></i><span>${esc(b.name)}</span><em>${num((o.boardCounts || {})[b.id] !== undefined ? o.boardCounts[b.id] : b.threads)}</em></a>`).join('');

  /* ★ 标签链到**本论坛的**标签页（/forum.html?tag=slug），不是文章的 /tag/。
     原来链到 /tag/ 是错的：那是文章标签，点了会跳出论坛去博客。
     （2026-11-30，论坛标签模块） */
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

/**
 * 右侧栏：与 bbs.laolv.org 逐项对齐（2026-11-30）
 * ---------------------------------------------------------------------------
 * 老吕：「包括个人登陆项，社区数据项四项都是零等」。
 * bbs 的顺序是：用户卡（头像+身份 / 主按钮 / 登录·注册·用户中心 / 我的关注）
 *              → 社区数据（主题 / 回复 / 参与者 / 今日）
 *              → 热门主题（带序号 + 回复数）
 * 文案、类名、层级全部照 bbs 那份，只是把数据换成抗日库的。
 */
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

/* ── 列表（首页 / 版块 / 全部 / 搜索）──────────────────────────────────── */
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

/**
 * 标签页（/forum-tags.html，2026-11-30）
 * ---------------------------------------------------------------------------
 * 复用 listPage 的两侧栏，只把中间换成标签云。
 * 侧栏顺序与 listPage 完全一致（左：社区首页+板块；右：用户卡+社区数据+热门），
 * 所以页头和页脚不用另写一份。
 */
function tagPage(o) {
  const inner = `<div class="list-head"><h1>${esc(o.heading || '标签')}</h1>`
    + `<span class="list-count">${num(o.count || 0)} 个</span></div>`
    + `<div class="tags-page">${o.inner || ''}</div>`
    + '<p class="tags-hint">标签由帖子内容自动提取（标题命中的权重更高）。'
    + '要新增，在帖子里写到这个词即可；帖子多了以后跑一次 '
    + '<code>tools/rebuild-forum-tags.js</code> 重建。</p>';
  return shell(inner, leftRail(o), rightRail(o));
}

/* ── 主题页 ─────────────────────────────────────────────────────────────── */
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

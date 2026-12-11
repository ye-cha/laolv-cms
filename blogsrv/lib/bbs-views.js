'use strict';
/**
 * 论坛视图：HTML 结构与类名**逐字照 bbs.laolv.org**（2026-11-30）
 * ---------------------------------------------------------------------------
 * 老吕：「应该用 bbs.laolv.org 的论坛该色系，之前的抗日论坛除数据其他都不要。」
 *
 * 为什么不是 require('../../bbssrv/views/list.js')：
 *   七站是七个独立容器，blogsrv 里没有 bbssrv 的目录（铁律 8：产物必须自包含）。
 *   实测在容器内 require 跨服务路径直接抛错 → 论坛回退旧样式。
 *
 * 所以这里把 bbssrv 的渲染逻辑搬成一份自包含实现：
 *   · DOM 结构、类名、aria、层级 1:1 照 bbssrv/views/{list,topic}.js；
 *   · 文案用中文字面量（本站是中文站，不需要那套 9 语言表）；
 *   · 样式由 tools/gen-forum-css.js 从 bbssrv/public/bbs.css 生成（.bbs-forum 作用域）。
 * ★ 改这里之前先看 bbssrv 对应文件：两边结构必须同步，否则同一个产品两套论坛会长歪。
 */

const esc = (v) => String(v == null ? '' : v)
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/* 与 bbssrv/lib/time 的 full/day/rel 同口径（东八区、无时区串不交 Date.parse） */
function full(sec) {
  if (!sec) return '';
  const d = new Date(Number(sec) * 1000);
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}
function day(sec) {
  if (!sec) return '';
  const d = new Date(Number(sec) * 1000);
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}
function rel(sec, now) {
  if (!sec) return '';
  const d = Math.max(0, (now || Math.floor(Date.now() / 1000)) - Number(sec));
  if (d < 60) return '刚刚';
  if (d < 3600) return Math.floor(d / 60) + ' 分钟前';
  if (d < 86400) return Math.floor(d / 3600) + ' 小时前';
  if (d < 86400 * 30) return Math.floor(d / 86400) + ' 天前';
  return day(sec);
}

/* 头像：与 bbssrv/views/layout.js 的 avatar() 同一算法（名字哈希取色相，
   这样同一个用户在两个站颜色一致，不会"换了站像换了人"）。 */
function avatar(name, size, tone) {
  const s = String(name || '访');
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) % 360;
  const sat = tone === 'muted' ? 16 : 42;
  const light = tone === 'muted' ? 93 : 90;
  /* ★ muted 字色原来 40%，实测最差只有 3.96:1（对比度闸门按 360 个色相全扫过）。
     降到 36% → 最差 4.70；正常档 28% 本来就 5.15，不动。
     （2026-11-30，tools/check-contrast.js） */
  const fg = tone === 'muted' ? 36 : 28;
  return `<span class="av" style="width:${size}px;height:${size}px;background:hsl(${h},${sat}%,${light}%);color:hsl(${h},${sat + 2}%,${fg}%);font-size:${Math.round(size * 0.45)}px">${esc(s.slice(0, 1))}</span>`;
}

/* ── 列表（照 bbssrv/views/list.js）────────────────────────────────────── */
const SORTS = [
  ['latest', '最新'],
  ['new', '新帖'],
  ['featured', '精华'],
  ['hot', '热议'],
];

function sortHref(base, key) {
  if (key === 'latest') return base;
  return `${base}${base.includes('?') ? '&' : '?'}sort=${key}`;
}

function toolbar(o) {
  const base = o.base || '/forum.html';
  const cur = o.sort || 'latest';
  const tabs = SORTS.map(([k, lb]) =>
    `<a href="${esc(sortHref(base, k))}"${k === cur ? ' class="on" aria-current="page"' : ''}>${lb}</a>`
  ).join('');
  return `<div class="toolbar">
    <nav class="tabs" aria-label="排序">${tabs}</nav>
    <span class="toolbar-n">${Number(o.count || 0)} 个主题</span>
  </div>`;
}

function topicRow(o) {
  const x = o.topic;
  const unread = !!o.unread;
  const badges = [
    x.pinned ? '<span class="bdg">置顶</span>' : '',
    x.digest ? '<span class="bdg">精华</span>' : '',
    x.solved ? '<span class="bdg bdg-ok">已解决</span>' : '',
    x.locked ? '<span class="bdg">已锁定</span>' : '',
  ].join('');

  const meta = [
    `<a class="row-au" href="/forum-u${Number(x.user_id || 0)}.html">${esc(x.user_name)}</a>`,
    `<span>${Number(x.replies || 0)} 回复</span>`,
    x.replies && x.last_user
      ? `<span>最后回复 ${esc(x.last_user)}</span>` : '',
    `<span title="${esc(full(x.created_at))}">${esc(day(x.created_at))}</span>`,
  ].filter(Boolean).join('<i>·</i>');

  return `<li class="post-row${unread ? ' is-unread' : ''}">
  ${avatar(x.user_name, 38, 'muted')}
  <div class="row-body">
    <div class="row-title">
      ${unread ? '<span class="unread-dot" aria-label="未读" title="未读"></span>' : ''}
      ${badges}<a class="pill" href="/forum-b${Number(x.cat_id || 0)}.html">${esc(x.cat_name)}</a>
      <a class="row-t" href="/forum-t${Number(x.id)}.html">${esc(x.title)}</a>
    </div>
    ${x.excerpt ? `<p class="row-ex">${esc(x.excerpt)}</p>` : ''}
    <div class="row-meta">${meta}</div>
  </div>
  <div class="row-right">
    <strong>${Number(x.replies || 0)}</strong><span>回复</span>
  </div>
</li>`;
}

function pager(cur, total, base) {
  if (total <= 1) return '';
  const url = (n) => {
    const sep = base.includes('?') ? '&' : '?';
    return n === 1 ? base : `${base}${sep}p=${n}`;
  };
  const items = [];
  for (let n = 1; n <= total; n++) {
    if (n === 1 || n === total || Math.abs(n - cur) <= 2) items.push(n);
    else if (items[items.length - 1] !== '…') items.push('…');
  }
  return `<nav class="pager" aria-label="分页">
  ${cur > 1 ? `<a href="${esc(url(cur - 1))}" rel="prev">← 上一页</a>` : '<span class="off">← 上一页</span>'}
  <span class="pager-mid">${items.map(n => n === '…' ? '<i>…</i>'
    : n === cur ? `<b aria-current="page">${n}</b>`
    : `<a href="${esc(url(n))}">${n}</a>`).join('')}</span>
  ${cur < total ? `<a href="${esc(url(cur + 1))}" rel="next">下一页 →</a>` : '<span class="off">下一页 →</span>'}
</nav>`;
}

function listBody(o) {
  const topics = o.topics || [];
  const head = o.heading ? `<div class="list-head">
    <h1>${esc(o.heading)}</h1>
    ${o.cat && o.cat.descr ? `<p class="list-sub">${esc(o.cat.descr)}</p>` : ''}
  </div>` : '';

  const rows = topics.length
    ? `<ol class="post-list">${topics.map(x => topicRow({ topic: x })).join('')}</ol>`
    : `<div class="empty">
        <p class="empty-t">还没有主题</p>
        <p class="muted">来发第一帖吧。</p>
        <a class="btn btn-primary btn-sm" href="/forum-new.html">发起新帖</a>
      </div>`;

  return head + toolbar({ base: o.base || '/forum.html', sort: o.sort, count: o.count })
    + rows + pager(o.page || 1, o.total || 1, o.base || '/forum.html');
}

/* ── 主题页（照 bbssrv/views/topic.js）────────────────────────────────── */
function actsHtml(p) {
  return `<div class="post-acts">
      <a class="act" href="#reply">回复</a>
      <a class="act act-report" href="/about-editorial.html">举报</a>
    </div>`;
}

function floorHtml(p) {
  const isOp = p.floor === 1;
  return `<article class="post${isOp ? ' is-op' : ''}" id="p${p.floor}">
  <div class="post-side">
    ${avatar(p.user_name, 40)}
    <span class="post-side-n">${p.floor}</span>
  </div>
  <div class="post-main">
    <div class="post-head">
      <a class="post-user" href="/forum-u${Number(p.user_id || 0)}.html"><b>${esc(p.user_name)}</b></a>
      ${isOp ? '<span class="op-badge">楼主</span>' : ''}
      <span class="sep">·</span>
      <span class="post-floor">${p.floor} 楼</span>
      <span class="sep">·</span>
      <time datetime="${esc(p.created_at ? new Date(Number(p.created_at) * 1000).toISOString() : '')}">${esc(full(p.created_at))}</time>
      <a class="post-anchor" href="#p${p.floor}" aria-label="链接到本楼">#</a>
    </div>
    <div class="post-body md">${p.body_html || esc(p.body)}</div>
    ${actsHtml(p)}
  </div>
</article>`;
}

function topicBody(o) {
  const x = o.topic;
  const posts = o.posts || [];
  const badges = [
    x.pinned ? '<span class="badge badge-pin">置顶</span>' : '',
    x.digest ? '<span class="badge badge-digest">精华</span>' : '',
    x.solved ? '<span class="badge badge-solved">已解决</span>' : '',
    x.locked ? '<span class="badge badge-lock">已锁定</span>' : '',
  ].join('');

  const crumb = `<nav class="crumb" aria-label="位置">
    <a href="/forum.html">社区</a><span class="sep">›</span>
    <a href="/forum-b${Number(x.cat_id || 0)}.html">${esc(x.cat_name)}</a>
  </nav>`;

  const head = `<header class="topic-head">
    <h1 class="topic-title">${badges}${esc(x.title)}</h1>
    <div class="topic-meta">
      <span>${esc(x.user_name)}</span><span class="sep">·</span>
      <span>${esc(rel(x.created_at))}</span><span class="sep">·</span>
      <span>${Number(x.replies || 0)} 条回复</span><span class="sep">·</span>
      <span>${Number(x.views || 0)} 次浏览</span>
    </div>
  </header>`;

  const replyBox = x.locked
    ? '<div class="reply-locked">主题已锁定，不再接受回复。</div>'
    : o.me
      ? `<form class="reply-box" id="reply" method="post" action="/forum.html">
    <div class="reply-hd"><label for="rt">回复</label>
      <span class="reply-as">以 <b>${esc(o.me.nickname || o.me.username)}</b> 身份</span></div>
    <div class="aeditor compact">
      <div class="aed-split">
        <textarea class="aed-text" id="rt" name="content" placeholder="说点什么…" required></textarea>
      </div>
    </div>
    <div class="reply-ft">
      <span class="muted small">请就事论事，附上史料出处。</span>
      <button class="btn btn-primary" type="submit">发表回复</button>
    </div>
  </form>`
      : `<div class="reply-box reply-need">
    <p>登录后可以回复这个主题。</p>
    <a class="btn btn-primary btn-sm" href="/login?back=${encodeURIComponent('/forum-t' + Number(x.id) + '.html')}">登录</a>
    <a class="btn btn-ghost btn-sm" href="/register">注册</a>
  </div>`;

  return crumb + head
    + `<div class="post-list-wrap">${posts.map(floorHtml).join('')}</div>` + replyBox;
}

module.exports = { listBody, topicBody, topicRow, floorHtml, toolbar, pager, avatar, esc, full, day, rel, SORTS };

'use strict';

const { esc } = require('../lib/md');
const { t } = require('../lib/i18n');
const T = require('../lib/time');
const L = require('./layout');
const { pager } = require('./list');

function actsHtml(p, o) {
  const lang = o.lang;
  const topicId = o.topic.id;
  const back = encodeURIComponent('/topic/' + topicId + '#p' + p.floor);
  
  const mine = o.me && String(o.me.username).toLowerCase() === String(p.user_name).toLowerCase();
  const liked = !!(o.likedPosts && o.likedPosts.has(Number(p.id)));
  const lc = Number((o.likeCounts && o.likeCounts.get(Number(p.id))) || 0);
  
  const likeBtn = mine ? '' : `<form class="act-form" method="post" action="/post/${p.id}/like">
      <input type="hidden" name="back" value="${esc('/topic/' + topicId)}">
      <button class="act act-like${liked ? ' on' : ''}" type="submit"
        aria-pressed="${liked ? 'true' : 'false'}"
        title="${esc(liked ? t(lang, 'bbs.helpful_on') : t(lang, 'bbs.helpful'))}"
        >${liked ? '●' : '○'} ${esc(t(lang, 'bbs.helpful'))}${lc ? ` <b>${lc}</b>` : ''}</button>
    </form>`;

  
  const canAccept = o.canAccept && Number(p.floor) > 1;
  const thisAccepted = Number(o.topic.solved_post_id) === Number(p.id);
  const acceptBtn = !canAccept ? ''
    : thisAccepted
      ? `<span class="act act-accepted" aria-label="${esc(t(lang, 'bbs.accepted'))}">✓ ${esc(t(lang, 'bbs.accepted'))}</span>`
      : `<form class="act-form" method="post" action="/topic/${topicId}/accept">
        <input type="hidden" name="post" value="${p.id}">
        <button class="act act-accept" type="submit">✓ ${esc(t(lang, 'bbs.accept'))}</button>
      </form>`;

  return `<div class="post-acts">
      <a class="act" href="#reply" data-quote="${p.floor}" data-user="${esc(p.user_name)}">${esc(t(lang, 'bbs.reply'))}</a>
      ${likeBtn}
      ${acceptBtn}
      <a class="act act-report" href="/report?kind=post&amp;id=${p.id}&amp;back=${back}">${esc(t(lang, 'bbs.report'))}</a>
      ${o.canMod ? `<form class="act-form" method="post" action="/topic/${topicId}/moderate">
        <input type="hidden" name="post" value="${p.id}">
        <input type="hidden" name="back" value="/topic/${topicId}#p${p.floor}">
        <button class="act act-del" type="submit" name="action" value="delpost"
          onclick="return confirm('删除 ${p.floor} 楼？')">${esc(t(lang, 'bbs.del_post'))}</button>
      </form>` : ''}
    </div>`;
}


function lvlBadge(name, o) {
  const m = o.pointsMap;
  if (!m) return '';
  const p = m.get(String(name || '').toLowerCase());
  if (!p || !p.level) return '';
  return `<span class="lvl lvl-${p.level}" title="${esc(p.name + ' · ' + p.points + ' 分')}">${esc(p.name)}</span>`;
}

function floorHtml(p, o) {
  const isOp = p.floor === 1;
  return `<article class="post${isOp ? ' is-op' : ''}" id="p${p.floor}">
  <div class="post-side">
    ${L.avatar(p.user_name, 40)}
    <span class="post-side-n">${p.floor}</span>
  </div>
  <div class="post-main">
    <div class="post-head">
      <a class="post-user" href="/user/${encodeURIComponent(p.user_name)}"><b>${esc(p.user_name)}</b></a>
      ${lvlBadge(p.user_name, o)}
      ${isOp ? '<span class="op-badge">楼主</span>' : ''}
      <span class="sep">·</span>
      <span class="post-floor">${p.floor} 楼</span>
      <span class="sep">·</span>
      <time datetime="${esc(new Date(p.created_at * 1000).toISOString())}">${T.full(p.created_at)}</time>
      <a class="post-anchor" href="#p${p.floor}" aria-label="链接到本楼">#</a>
    </div>
    <div class="post-body md">${p.body_html || esc(p.body)}</div>
    ${actsHtml(p, o)}
  </div>
</article>`;
}

function modBar(o) {
  const x = o.topic;
  const lang = o.lang;
  if (!o.canMod) return '';
  const btn = (action, label, cls) => `<button class="mbtn${cls ? ' ' + cls : ''}" type="submit"
    name="action" value="${action}">${esc(label)}</button>`;
  const cats = o.cats || [];
  return `<div class="mod-bar" role="group" aria-label="管理">
    <span class="mod-tag">${esc(t(lang, 'bbs.admin_tools'))}</span>
    ${btn(x.pinned ? 'unpin' : 'pin', x.pinned ? '取消置顶' : '置顶')}
    ${btn(x.digest ? 'undigest' : 'digest', x.digest ? '取消精华' : '精华')}
    ${btn(x.locked ? 'unlock' : 'lock', x.locked ? '解除锁定' : '锁定')}
    ${btn(x.solved ? 'unsolved' : 'solved', x.solved ? '取消已解决' : '标记已解决')}
    ${cats.length > 1 ? `<span class="mod-move">
      <select name="cat" aria-label="移动到版块">${cats.map(c =>
        `<option value="${c.id}"${c.id === x.cat_id ? ' selected' : ''}>${esc(c.name)}</option>`).join('')}</select>
      <button class="mbtn" type="submit" name="action" value="move">移动</button>
    </span>` : ''}
    ${btn('delete', '删除主题', 'danger')}
  </div>`;
}

function topicBody(o) {
  const { topic: x, posts, lang, me } = o;
  const now = Math.floor(Date.now() / 1000);

  const badges = [
    x.pinned ? `<span class="badge badge-pin">${esc(t(lang, 'bbs.pinned'))}</span>` : '',
    x.digest ? `<span class="badge badge-digest">${esc(t(lang, 'bbs.digest'))}</span>` : '',
    x.solved ? `<span class="badge badge-solved">${esc(t(lang, 'bbs.solved'))}</span>` : '',
    x.locked ? `<span class="badge badge-lock">${esc(t(lang, 'bbs.locked'))}</span>` : '',
    !x.approved ? `<span class="badge badge-pending">待审核</span>` : '',
  ].join('');

  const crumb = `<nav class="crumb" aria-label="位置">
    <a href="/">首页</a><span class="sep">›</span>
    <a href="/category/${esc(x.cat_slug)}">${esc(x.cat_icon)} ${esc(x.cat_name)}</a>
  </nav>`;

  const pendingNote = !x.approved ? `<div class="note-warn">
    <b>${esc(t(lang, 'bbs.pending_t'))}</b>
    <span>${esc(o.canMod ? t(lang, 'bbs.pending_mod') : t(lang, 'bbs.pending_author'))}</span>
    ${o.canMod ? `<form class="note-act" method="post" action="/topic/${x.id}/moderate">
      <input type="hidden" name="back" value="/topic/${x.id}">
      <button class="mbtn ok" type="submit" name="action" value="approve">通过</button>
      <button class="mbtn danger" type="submit" name="action" value="reject">驳回</button>
    </form>` : ''}
  </div>` : '';

  const tags = o.tags || [];
  const head = `<header class="topic-head">
    <h1 class="topic-title">${badges}${esc(x.title)}</h1>
    <div class="topic-meta">
      <span>${esc(x.user_name)}</span><span class="sep">·</span>
      <span>${T.rel(x.created_at, now)}</span><span class="sep">·</span>
      <span>${x.replies} 条回复</span><span class="sep">·</span>
      <span>${x.views} 次浏览</span>
      ${/* 标签归到元信息里，而不是孤零零挂在正文下方 ——
           那位置既不像标题的补充、也不像正文的一部分，读者要"发现"它才能用。 */
        tags.length ? `<span class="topic-meta-tags">${tags.map(g =>
          `<a class="tag-chip" href="/tag/${esc(g.slug)}">${esc(g.name)}</a>`).join('')}</span>` : ''}
      ${me ? `<form class="fav-form" method="post" action="/topic/${x.id}/favorite">
        <input type="hidden" name="back" value="${esc('/topic/' + x.id)}">
        <button class="fav-btn${o.isFav ? ' on' : ''}" type="submit"
          aria-pressed="${o.isFav ? 'true' : 'false'}"
          title="${esc(o.isFav ? t(lang, 'bbs.faved') : t(lang, 'bbs.fav'))}">${o.isFav ? '★' : '☆'} ${esc(o.isFav ? t(lang, 'bbs.faved') : t(lang, 'bbs.fav'))}</button>
      </form>` : ''}
    </div>
  </header>`;

  const modFormOpen = o.canMod
    ? `<form class="mod-form" method="post" action="/topic/${x.id}/moderate"><input type="hidden" name="back" value="/topic/${x.id}">`
    : '';
  const modFormClose = o.canMod ? '</form>' : '';

  const postsHtml = posts.map(p => floorHtml(p, o)).join('');

  
  const solvedFloor = (() => {
    if (!x.solved) return null;
    const pid = Number(x.solved_post_id) || 0;
    if (!pid) return null;
    
    if (o.solvedInfo) return o.solvedInfo;
    const p = posts.find(y => Number(y.id) === pid);
    return p ? { floor: p.floor, user: p.user_name } : null;
  })();
  const solvedNote = solvedFloor ? `<div class="note-solved">
    <b>✓ ${esc(t(lang, 'bbs.solved'))}</b>
    <a href="#p${solvedFloor.floor}">${esc(t(lang, 'bbs.accepted_at')
      .replace('{name}', solvedFloor.user).replace('{n}', String(solvedFloor.floor)))}</a>
  </div>` : '';

  
  const ownerSolvedBtn = o.canAccept
    ? `<form class="solved-form" method="post" action="/topic/${x.id}/accept">
        <input type="hidden" name="post" value="0">
        <button class="btn btn-ghost btn-sm" type="submit"
          title="${esc(t(lang, 'bbs.solved_hint'))}"
          >${x.solved ? '↺ ' + esc(t(lang, 'bbs.unmark_solved')) : '✓ ' + esc(t(lang, 'bbs.mark_solved'))}</button>
      </form>`
    : '';

  const replyBox = x.locked
    ? `<div class="reply-locked">${esc(t(lang, 'bbs.locked_hint'))}</div>`
    : !x.approved && !o.canMod
      ? `<div class="reply-locked">${esc(t(lang, 'bbs.pending_no_reply'))}</div>`
      : me
        ? `<form class="reply-box" id="reply" method="post" action="/topic/${x.id}/reply">
    <div class="reply-hd"><label for="rt">${esc(t(lang, 'bbs.reply'))}</label>
      <span class="reply-as">以 <b>${esc(me.nickname || me.username)}</b> 身份</span></div>
    <div class="aeditor compact" data-live>
      <div class="aed-bar" data-bar></div>
      <div class="aed-split">
        <textarea class="aed-text" id="rt" name="body"
          placeholder="${esc(t(lang, 'bbs.reply_ph'))}" required></textarea>
        <div class="aed-prev md" id="replyPreview" aria-live="polite"></div>
      </div>
    </div>
    <div class="reply-ft">
      <span class="muted small">Ctrl+B 加粗 · Ctrl+K 链接 · 可直接粘截图</span>
      <button type="button" class="btn btn-ghost btn-sm" id="btnPreview"
        aria-controls="replyPreview" aria-expanded="false">${esc(t(lang, 'bbs.preview'))}</button>
      <button class="btn btn-primary" type="submit">${esc(t(lang, 'bbs.submit'))}</button>
    </div>
  </form>`
        : `<div class="reply-box reply-need">
    <p>${esc(t(lang, 'bbs.must_login'))}</p>
    <a class="btn btn-primary btn-sm" href="/login?back=${encodeURIComponent('/topic/' + x.id)}">${esc(t(lang, 'bbs.login'))}</a>
    <a class="btn btn-ghost btn-sm" href="/register">${esc(t(lang, 'bbs.register'))}</a>
  </div>`;

  
  const more = o.more;
  const moreAttr = more
    ? ` data-more="${esc(more.url)}" data-kind="floors" data-after="${more.after}"`
      + ` data-total="${more.total}" data-shown="${more.shown}"`
    : '';
  const moreBar = more ? `<div class="feed-more">
      <span class="feed-more-js">
        <button type="button" class="btn btn-ghost btn-sm" data-more-btn>继续加载（还有 ${more.total - more.shown} 层）</button>
        <span class="feed-more-t" aria-live="polite"></span>
      </span>
      <noscript><a class="btn btn-ghost btn-sm" href="${esc(more.allHref)}">一次显示全部 ${more.total} 层</a></noscript>
    </div>` : '';

  return crumb + head + pendingNote
    + (o.canMod ? modFormOpen + modBar(o) + modFormClose : '')
    + ownerSolvedBtn + solvedNote
    + `<div class="feed feed-floors"${moreAttr}><div class="post-list-wrap">${postsHtml}</div>${moreBar}</div>`
    + replyBox;
}

module.exports = { topicBody, floorHtml };

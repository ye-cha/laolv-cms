'use strict';

const T = require('../lib/time');
const { t } = require('../lib/i18n');
const { esc } = require('../lib/md');
const L = require('./list');
const { avatar } = require('./layout');

const PER_PAGE = 30;

function notifPage(o) {
  const { lang, items, unreadIds, now, total, page } = o;

  const head = `<div class="list-head">
    <h1>${esc(t(lang, 'bbs.notif'))}${total ? ` <span class="list-count">${total}</span>` : ''}</h1>
    <div class="list-acts"><a class="btn btn-ghost btn-sm" href="${esc('/account/favorites')}">${esc(t(lang, 'bbs.my_favs'))}</a></div>
  </div>`;

  if (!items.length) {
    return head + `<div class="empty">
      <p class="empty-t">${esc(t(lang, 'bbs.notif_none'))}</p>
      <p class="muted">${esc(t(lang, 'bbs.notif_none_hint'))}</p>
      <a class="btn btn-primary" href="/">${esc(t(lang, 'bbs.home'))}</a>
    </div>`;
  }

  const rows = items.map(n => {
    const hot = unreadIds.has(n.id);
    const what = n.kind === 'mention' ? t(lang, 'bbs.notif_mention') : t(lang, 'bbs.notif_reply');
    const href = `/topic/${n.topic_id}` + (n.floor ? `?p=${n.floor}#p${n.floor}` : '');
    const title = n.topic_title || (t(lang, 'bbs.topics') + ' #' + n.topic_id);
    return `<li class="notif-item${hot ? ' is-new' : ''}">
      ${avatar(n.actor_name, 30)}
      <div class="notif-main">
        <p class="notif-line"><a href="/user/${encodeURIComponent(n.actor_name)}">${esc(n.actor_name)}</a> ${esc(what)}</p>
        <a class="notif-title" href="${esc(href)}">${esc(title)}</a>
        ${n.excerpt ? `<p class="notif-ex">${esc(n.excerpt)}</p>` : ''}
        <span class="notif-time">${esc(T.rel(n.created_at, now))}</span>
      </div>
    </li>`;
  }).join('');

  return head
    + `<ol class="notif-list">${rows}</ol>`
    + L.pager(page, Math.ceil(total / PER_PAGE), '/account/notifications', lang);
}

function favPage(o) {
  const { lang, topics, now, total, page } = o;
  const head = `<div class="list-head">
    <h1>${esc(t(lang, 'bbs.my_favs'))}${total ? ` <span class="list-count">${total}</span>` : ''}</h1>
    <div class="list-acts"><a class="btn btn-ghost btn-sm" href="/account/notifications">${esc(t(lang, 'bbs.notif'))}</a></div>
  </div>`;

  if (!topics.length) {
    return head + `<div class="empty">
      <p class="empty-t">${esc(t(lang, 'bbs.fav_none'))}</p>
      <p class="muted">${esc(t(lang, 'bbs.fav_none_hint'))}</p>
      <a class="btn btn-primary" href="/">${esc(t(lang, 'bbs.home'))}</a>
    </div>`;
  }

  return head + `<ol class="post-list">${topics.map(x =>
    L.topicRow({ topic: x, lang, now, tags: [] })).join('')}</ol>`
    + L.pager(page, Math.ceil(total / PER_PAGE), '/account/favorites', lang);
}

/**
 * 邮件通知偏好（2026-11-25）。
 *
 * ★ 三个开关只覆盖"发不发信"，不影响站内通知 —— 站内通知是论坛的基础能力，
 *   关掉它用户就看不到被回复了。文档 §P0-2 说的是"每人一个开关"，
 *   指的是信，不是通知本身。
 * ★ SMTP 没配时整块不出现（页面直接说"这个站还没配邮件"），
 *   而不是给三个勾选框、勾了也没用 —— 后者是欺骗。
 */
function notifyPage(o) {
  const { lang, pref, mailOn, mailStatus, saved } = o;
  const head = `<div class="list-head">
    <h1>邮件通知</h1>
    <div class="list-acts">
      <a class="btn btn-ghost btn-sm" href="/account/notifications">${esc(t(lang, 'bbs.notif'))}</a>
      <a class="btn btn-ghost btn-sm" href="/account/favorites">${esc(t(lang, 'bbs.my_favs'))}</a>
    </div>
  </div>`;

  if (!mailOn) {
    return head + `<div class="empty">
      <p class="empty-t">这个站还没开通邮件通知</p>
      <p class="muted">现在只有站内通知：有人回复你时，顶栏的信封上会出现一个小圆点。<br>
      站内通知一直有效，不需要设置。</p>
      <a class="btn btn-ghost" href="/account/notifications">去看站内通知</a>
    </div>`;
  }

  const row = (name, on, label, hint) => `<label class="pref-row">
    <input type="checkbox" name="${name}" value="1"${on ? ' checked' : ''}>
    <span class="pref-text"><b>${esc(label)}</b><span class="muted small">${esc(hint)}</span></span>
  </label>`;

  return head
    + (saved ? `<div class="note-ok">已保存。</div>` : '')
    + `<form class="pref-form" method="post" action="/account/notify">
      <div class="pref-card">
        <p class="pref-lead">勾上的才会发信。站内通知不受这里影响 —— 关掉信，论坛里照样看得到。</p>
        ${row('mail_reply', pref.mail_reply, '有人回复我的主题', '最常用的一项。不勾就基本等于关掉了邮件通知。')}
        ${row('mail_mention', pref.mail_mention, '有人在帖子里 @ 我', '@ 的频率通常比回复高，只想收其中一种的人可以只勾上一项。')}
        ${row('mail_pm', pref.mail_pm, '有人给我发私信', '只提示"谁发了私信"，私信正文不会写进邮件。')}
      </div>
      <div class="pref-acts">
        <button class="btn btn-primary" type="submit">保存</button>
        <span class="muted small">发信地址：${esc(mailStatus.from || '—')}</span>
      </div>
    </form>
    <p class="muted small" style="margin:18px 0 0;line-height:1.75">
      邮件里一定有完整链接，点一下就能回到帖子。
      不想收任何邮件？三项全不勾即可 —— 我们不做"营销邮件"和"你很久没来了"这类召回信。
    </p>`;
}

module.exports = { notifPage, favPage, notifyPage, PER_PAGE };

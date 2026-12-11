'use strict';

const { esc } = require('../lib/md');
const { t } = require('../lib/i18n');
const T = require('../lib/time');
const L = require('./layout');
const PM = require('../lib/pm');

function bodyHtml(s) {
  const noImg = String(s || '').replace(/!\[([^\]]*)\]\(([^)\s]+)\)/g, '[$1]($2)');
  return require('../lib/md').render(noImg);
}

function rel(lang, at, now) {
  return T.rel(Number(at) || 0, now);
}

function pre(lang) { return lang === 'en' ? '/en' : ''; }

function threadRow(o) {
  const { lang, item, active, now } = o;
  const href = pre(lang) + '/messages/' + encodeURIComponent(item.peer);
  const on = !!active && String(active).toLowerCase() === String(item.peer).toLowerCase();
  const ex = String(item.body || '').replace(/\s+/g, ' ').slice(0, 60);
  return `<a class="pm-item${on ? ' on' : ''}" href="${esc(href)}">
  ${L.avatar(item.peer, 30, 'muted')}
  <span class="pm-item-b">
    <span class="pm-item-top"><b>${esc(item.peer)}</b><time>${esc(rel(lang, item.at, now))}</time></span>
    <span class="pm-item-ex">${item.mine ? `<i>${esc(t(lang, 'bbs.pm_mine'))}</i>` : ''}${esc(ex)}</span>
  </span>
  ${item.unread ? `<i class="pm-dot" aria-label="${esc(t(lang, 'bbs.pm_unread_n', { n: item.unread }))}">${item.unread > 99 ? '99+' : item.unread}</i>` : ''}
</a>`;
}

function listPanel(o) {
  const { lang, items, active, now, unread } = o;
  const rows = items.length
    ? items.map(item => threadRow({ lang, item, active, now })).join('')
    : `<div class="pm-empty-sm">
        <p>${esc(t(lang, 'bbs.pm_empty'))}</p>
        <p class="muted">${esc(t(lang, 'bbs.pm_empty_hint'))}</p>
      </div>`;

  return `<aside class="pm-list">
  <div class="pm-list-head">
    <h1>${esc(t(lang, 'bbs.pm'))}</h1>
    ${unread ? `<span class="pm-count">${esc(t(lang, 'bbs.pm_unread_n', { n: unread }))}</span>` : ''}
  </div>
  <form class="pm-new" action="${pre(lang)}/messages" method="get">
    <input name="to" required maxlength="40" placeholder="${esc(t(lang, 'bbs.pm_to_ph'))}"
      aria-label="${esc(t(lang, 'bbs.pm_to_ph'))}" autocomplete="off">
    <button class="btn btn-ghost btn-sm" type="submit">${esc(t(lang, 'bbs.pm_to_btn'))}</button>
  </form>
  <div class="pm-items">${rows}</div>
</aside>`;
}

function inboxPage(o) {
  const { lang, items, now, unread } = o;
  return `<div class="pm-wrap">
  ${listPanel({ lang, items, now, unread })}
  <section class="pm-main">
    <div class="empty pm-pick">
      <p class="empty-t">${esc(t(lang, 'bbs.pm'))}</p>
      <p class="muted">${esc(items.length ? t(lang, 'bbs.pm_pick') : t(lang, 'bbs.pm_empty_hint'))}</p>
      <a class="btn btn-ghost btn-sm" href="${pre(lang)}/">${esc(t(lang, 'bbs.home'))}</a>
    </div>
  </section>
</div>`;
}

function threadPage(o) {
  const { lang, me, peer, items, now, unread, items2, notice, hint } = o;
  const mineName = me && me.username;

  const flow = items.length ? items.map(m => {
    const mine = PM.sameUser(m.from_name, mineName);
    return `<div class="pm-msg${mine ? ' me' : ''}">
  <div class="pm-line">
    ${L.avatar(m.from_name, 26, 'muted')}
    <div class="pm-bubble md">${bodyHtml(m.body)}</div>
  </div>
  <div class="pm-meta"><time>${esc(rel(lang, m.created_at, now))}</time></div>
</div>`;
  }).join('') : `<p class="pm-thread-empty">${esc(t(lang, 'bbs.pm_thread_empty'))}</p>`;

  return `<div class="pm-wrap has-thread">
  ${listPanel({ lang, items: items2, active: peer, now, unread })}
  <section class="pm-main">
    <header class="pm-head">
      <a class="pm-back" href="${pre(lang)}/messages">← ${esc(t(lang, 'bbs.pm_back'))}</a>
      <div class="pm-head-id">
        ${L.avatar(peer, 34)}
        <div>
          <a class="pm-head-name" href="/user/${encodeURIComponent(peer)}">${esc(peer)}</a>
          <p class="pm-head-sub">${esc(t(lang, 'bbs.pm_tip'))}</p>
        </div>
      </div>
      <form method="post" action="${pre(lang)}/messages/${encodeURIComponent(peer)}/delete" class="pm-del"
        onsubmit="return confirm('${esc(t(lang, 'bbs.pm_del_confirm'))}')">
        <button class="btn btn-ghost btn-sm" type="submit">${esc(t(lang, 'bbs.pm_del'))}</button>
      </form>
    </header>

    ${hint ? `<div class="pm-hint">${esc(hint)}</div>` : ''}
    ${notice ? `<div class="pm-note">${esc(notice)}</div>` : ''}
    <div class="pm-flow" id="pm-end">${flow}</div>

    <form class="pm-form" method="post" action="${pre(lang)}/messages/${encodeURIComponent(peer)}/send">
      <textarea name="body" rows="3" required maxlength="${PM.MAX_LEN}"
        placeholder="${esc(t(lang, 'bbs.pm_ph'))}"></textarea>
      <div class="pm-form-ft">
        <span class="muted small">${esc(t(lang, 'bbs.pm_kbd'))}</span>
        <button class="btn btn-primary" type="submit">${esc(t(lang, 'bbs.pm_send_btn'))}</button>
      </div>
    </form>
  </section>
</div>`;
}

module.exports = { inboxPage, threadPage, bodyHtml };

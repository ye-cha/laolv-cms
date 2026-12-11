'use strict';


const esc = (v) => String(v == null ? '' : v)
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');


function card(title, inner, opts) {
  const o = opts || {};
  if (!inner) return '';
  const head = title ? '<h4 class="side-sec-t">' + esc(title) + (o.more || '') + '</h4>' : '';
  return '<section class="side-sec' + (o.cls ? ' ' + o.cls : '') + '">' + head + inner + '</section>';
}


function list(items) {
  const rows = (items || []).filter(Boolean);
  if (!rows.length) return '';
  const body = rows.map(function (x) {
    let a = '<a class="side-cat' + (x.on ? ' on' : '') + '" href="' + esc(x.href) + '"';
    if (x.on) a += ' aria-current="page"';
    a += '><span>' + esc(x.name) + '</span>';
    if (x.n !== undefined && x.n !== null) a += '<span class="n">' + (Number(x.n) || 0) + '</span>';
    a += '</a>';
    return '<li>' + a + '</li>';
  }).join('');
  return '<ul class="side-list">' + body + '</ul>';
}


function chips(items, cls) {
  const rows = (items || []).filter(Boolean);
  if (!rows.length) return '';
  const body = rows.map(function (x) {
    let a = '<a class="side-chip' + (x.on ? ' on' : '') + '" href="' + esc(x.href) + '">' + esc(x.name);
    if (x.n !== undefined) a += '<span class="n">' + (Number(x.n) || 0) + '</span>';
    a += '</a>';
    return a;
  }).join('');
  return '<div class="side-chips' + (cls ? ' ' + cls : '') + '">' + body + '</div>';
}


function stats(pairs) {
  const rows = (pairs || []).filter(function (x) { return x && x[0]; });
  if (!rows.length) return '';
  const body = rows.map(function (p) {
    return '<dt>' + esc(p[0]) + '</dt><dd>' + esc(p[1]) + '</dd>';
  }).join('');
  return '<dl class="side-kv">' + body + '</dl>';
}


function note(text) {
  return text ? '<p class="side-note">' + esc(text) + '</p>' : '';
}


function back(href, label) {
  return '<a class="side-back" href="' + esc(href) + '">← ' + esc(label) + '</a>';
}

module.exports = { card, list, chips, stats, note, back, esc };

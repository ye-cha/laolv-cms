'use strict';
/**
 * 侧栏卡片的统一构件（2026-11-30 频道化）
 * ---------------------------------------------------------------------------
 * 专题馆 / 词典 / 史料分类这些"频道页"的左右栏要显示**本频道的内容**，
 * 不能沿用博客那套（最新文章 / 标签云）。这些卡片的结构必须与平台侧栏一致，
 * 否则同一页里会出现两种卡片长相。
 *
 * 平台的侧栏卡片标记（照文章页实测）：
 *   <section class="side-sec">
 *     <h4 class="side-sec-t">标题</h4>
 *     <ul class="side-list"><li><a class="side-cat" href><span>名</span><span class="n">数</span></a></li></ul>
 *   </section>
 *
 * ★ 这里只产出**类名与结构**，样式全部在 themes/<name>/theme.css 里
 *   —— 换版式时这些卡片跟着版式走，不会变成"自带样式的外来件"。
 * ★ 一律用字符串拼接而不是嵌套模板字面量：这文件被生成器改过一次，
 *   嵌套反引号在转义里极易错位（踩过一次，整站 500）。
 */

const esc = (v) => String(v == null ? '' : v)
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** 一张卡片：title 为空则不渲染标题行 */
function card(title, inner, opts) {
  const o = opts || {};
  if (!inner) return '';
  const head = title ? '<h4 class="side-sec-t">' + esc(title) + (o.more || '') + '</h4>' : '';
  return '<section class="side-sec' + (o.cls ? ' ' + o.cls : '') + '">' + head + inner + '</section>';
}

/** 「名称 + 篇数」列表，当前项高亮。items: [{href,name,n,on}] */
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

/** 药丸行（关键词、首字索引这类短标签） */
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

/** 键值行（"条目 42 条"这种） */
function stats(pairs) {
  const rows = (pairs || []).filter(function (x) { return x && x[0]; });
  if (!rows.length) return '';
  const body = rows.map(function (p) {
    return '<dt>' + esc(p[0]) + '</dt><dd>' + esc(p[1]) + '</dd>';
  }).join('');
  return '<dl class="side-kv">' + body + '</dl>';
}

/** 一行说明文字 */
function note(text) {
  return text ? '<p class="side-note">' + esc(text) + '</p>' : '';
}

/** 面包屑式返回链（频道页左栏顶部用） */
function back(href, label) {
  return '<a class="side-back" href="' + esc(href) + '">← ' + esc(label) + '</a>';
}

module.exports = { card, list, chips, stats, note, back, esc };

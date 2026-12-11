'use strict';
/* ============================================================================
   插件 · 在线客服浮标（contact-float）
   ----------------------------------------------------------------------------
   ★★★ 这个插件**默认关**（enabledByDefault: false），这是刻意的，理由写死在这里：
     用户级铁律「不影响用户使用」：任何提示/浮层只要挡住页面内容或可点区域就是错的。
     浮标天然占右下角 —— 那里经常是"下一页""加入购物车""回到顶部"。
     所以：
       · 默认关，客户自己决定要不要
       · 打开时默认**首页不显示**（首页首屏最贵），要开得单独勾
       · 支持"延迟 N 秒出现"，不要一进页面就弹出来
     ★ 宁可少提示，不可挡住。这条比"功能丰富"优先。

   ★ 不注入任何第三方脚本：纯 HTML + CSS + 十几行内联 JS。
     客服系统（美洽/53KF 那类）要连外部服务器、要装他们的脚本、
     还会在页面上开一个 iframe —— 那既慢又不可控。我们只做"电话 + 微信二维码"，
     对茶这类生意，客户真正要的就是这两个。
   ========================================================================== */

const esc = s => String(s == null ? '' : s)
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;').replace(/'/g, '&#39;');

function render(p) {
  const ctx = (p && p.ctx) || {};
  const st = (p && p.settings) || {};
  const D = require('../../lib/db');

  const opt = (k, fb) => {
    try { return String(D.opt('corp.' + k, '') || '').trim() || fb || ''; } catch (e) { return fb || ''; }
  };

  const tel = String(st.tel || '').trim() || opt('tel', '');
  const qr = String(st.qr || '').trim();
  const qrText = String(st.qrText || '').trim() || '扫码加微信';
  const delay = Math.max(0, Math.min(30, Number(st.delay) || 0));
  const hideOnHome = String(st.hideOnHome || '') === '1' || st.hideOnHome === true;

  /* ★ 首页判定：ctx 里有 pathname 就用它；没有就按 ctx.active === '' 猜。
     两者都拿不到时**按首页处理**（宁可不显示，也不要挡首屏）。 */
  const path = String(ctx.pathname || '');
  const isHome = path ? (path === '/' || path === '') : (ctx.active === '');

  if (hideOnHome && isHome) return '';
  if (!tel && !qr) return '';              // 什么都没配 → 不渲染（不留空浮标）

  const telHref = 'tel:' + tel.replace(/[^\d+]/g, '');

  return `<div class="pl-float" id="plFloat" data-delay="${delay}"${delay ? ' hidden' : ''}>
  ${qr ? `<div class="pl-float-qr">
    <img src="${esc(qr)}" alt="${esc(qrText)}" loading="lazy" width="132" height="132">
    <span>${esc(qrText)}</span>
  </div>` : ''}
  ${tel ? `<a class="pl-float-tel" href="${esc(telHref)}" title="打电话给我们">
    <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6.5 3.5h3l1.5 4-2 1.5a11 11 0 005 5l1.5-2 4 1.5v3a2 2 0 01-2.2 2A16 16 0 014.5 5.7 2 2 0 016.5 3.5z"/></svg>
    <span>${esc(tel)}</span></a>` : ''}
  ${delay ? `<script>(function(){var e=document.getElementById('plFloat');if(!e)return;
setTimeout(function(){e.hidden=false;e.classList.add('is-in');},${delay * 1000});})();</script>` : ''}
</div>`;
}

module.exports = { render };

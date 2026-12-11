'use strict';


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

  
  const path = String(ctx.pathname || '');
  const isHome = path ? (path === '/' || path === '') : (ctx.active === '');

  if (hideOnHome && isHome) return '';
  if (!tel && !qr) return '';              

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

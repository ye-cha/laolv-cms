'use strict';

const { esc } = require('./md');

const STAT = (process.env.STAT_PUBLIC_ORIGIN || 'https://stat.laolv.org').replace(/\/$/, '');

const TABS = [
  ['users', '用户'],
  ['sites', '网站'],
  ['audit', '审计'],
  ['settings', '设置'],
];

function page(ctx) {
  const q = ctx.url.searchParams;
  const raw = String(q.get('tab') || '');
  const tab = TABS.some(([k]) => k === raw) ? raw : 'users';
  const src = `${STAT}/platform?embed=1&tab=${encodeURIComponent(tab)}`;

  const body = `<div class="apf">
  <div class="apf-hd">
    <h1 class="apf-t">统计管理</h1>
    <a class="apf-open" href="${esc(STAT)}/platform" target="_blank" rel="noopener">单独打开</a>
  </div>
  <p class="apf-note">这里管的是<b>统计这边的人和网站</b>：审核开通、停用账号、设等级与配额、
  改站点设置、看审计日志。与左侧「用户」不同 —— 那个只管博客自己的账号。</p>
  <iframe class="apf-frame" id="pfFrame" src="${esc(src)}" title="统计管理" loading="eager"></iframe>
</div>
<script>(function () {
  var f = document.getElementById('pfFrame');
  if (!f) return;
  function allow(o) {
    if (!o) return false;
    try {
      var u = new URL(o);
      if (u.hostname === 'stat.laolv.org' || u.hostname === 'laolv.org') return true;
      return u.hostname === '127.0.0.1' || u.hostname === 'localhost';
    } catch (e) { return false; }
  }
  window.addEventListener('message', function (e) {
    var d = e.data;
    if (!d || d.type !== 'laolv-platform-height' || !allow(e.origin)) return;
    var h = Math.max(420, Math.min(8000, Number(d.h) || 0));
    if (h) f.style.height = h + 'px';
  });
})();</script>`;

  return {
    title: '统计管理',
    active: 'platform',
    body,
    wide: true,
  };
}

module.exports = { page, TABS };

'use strict';

const { esc } = require('./md');

// 统计站装在别的域名上时用 STAT_PUBLIC_ORIGIN 指过去；没配就不嵌 iframe，
// 也不许退回作者的域名（那等于让用户去访问别人的站）。
const STAT = String(process.env.STAT_PUBLIC_ORIGIN || '').replace(/\/$/, '');
const originOf = (u) => { try { return new URL(u).origin; } catch (e) { return u; } };

const TABS = [
  ['users', '用户'],
  ['sites', '网站'],
  ['audit', '审计'],
  ['settings', '设置'],
];

function page(ctx) {
  if (!STAT) {
    const body = `<div class="ahead">
  <h1 class="ah1">统计管理</h1>
</div>
<section class="acard">
  <div class="acard-b">
    <p class="amuted" style="margin:0;line-height:1.75">
      本站没有装统计，或者统计装在另一个域名上（这一页要嵌入它的管理台）。
      在宿主机 <code>.env</code> 里写 <code>STAT_PUBLIC_ORIGIN=https://统计站</code>，重启后这一页可用。
    </p>
  </div>
</section>`;
    return { title: '统计管理', active: 'platform', body };
  }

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
  var WANT = '${esc(originOf(STAT))}';
  function allow(o) {
    if (!o) return false;
    try { return new URL(o).origin === WANT; } catch (e) { return false; }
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

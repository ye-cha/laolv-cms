'use strict';

const fs = require('fs');
const path = require('path');
const { esc } = require('./md');

// 主题站装在别的域名上时，用 DIR_PUBLIC_ORIGIN 指过去；没配就说明本站没有独立主题站，
// 不嵌 iframe（嵌自己会递归、嵌作者域名等于把用户导到别人的站）。
const DIR = String(process.env.DIR_PUBLIC_ORIGIN || '').replace(/\/$/, '');
const originOf = (u) => { try { return new URL(u).origin; } catch (e) { return u; } };

function themePage(ctx) {
  if (!DIR) {
    const body = `<div class="ahead">
  <h1 class="ah1">主题站</h1>
</div>
<section class="acard">
  <div class="acard-b">
    <p class="amuted" style="margin:0 0 14px;line-height:1.75">
      本站没有单独的「主题站」进程 —— 主题就在这里管：<a href="/admin/appearance">外观</a>。
      上传、切换、改配色都在那一页。
    </p>
    <p class="amuted" style="margin:0;line-height:1.75">
      如果主题站装在另一个域名上，在宿主机 <code>.env</code> 里写
      <code>DIR_PUBLIC_ORIGIN=https://你的主题站</code>，重启后这一页就变成嵌入视图。
    </p>
  </div>
</section>`;
    return { title: '主题站', active: 'theme', body, currentPath: '/admin/theme' };
  }

  const src = `${DIR}/admin/theme?embed=1`;

  const body = `<div class="apf">
  <div class="apf-hd">
    <h1 class="apf-t">主题站</h1>
    <a class="apf-open" href="${esc(DIR)}/admin/theme" target="_blank" rel="noopener">单独打开</a>
  </div>
  <p class="apf-note">这里是 <b>WordPress / Typecho 主题</b>的上架与版本管理。
  上架后前台立刻能看到；下架只是不显示，文件不动，随时能再上架。</p>
  <iframe class="apf-frame" id="themeFrame" src="${esc(src)}" title="主题站管理" loading="eager"></iframe>
</div>
<script>(function () {
  var f = document.getElementById('themeFrame');
  if (!f) return;
  var WANT = '${esc(originOf(DIR))}';
  function allow(o) {
    if (!o) return false;
    try { return new URL(o).origin === WANT; } catch (e) { return false; }
  }
  window.addEventListener('message', function (e) {
    var d = e.data;
    if (!d || d.type !== 'laolv-dir-height' || !allow(e.origin)) return;
    var h = parseInt(d.height, 10);
    if (h > 200 && h < 8000) f.style.height = h + 'px';
  });
})();</script>`;

  return { title: '主题站', active: 'theme', body, wide: true, currentPath: '/admin/theme' };
}

function codePage() {
  
  let snap = null;
  let err = '';
  const FILE = path.join(__dirname, '..', 'data', 'channel-code-products.json');
  try {
    snap = JSON.parse(fs.readFileSync(FILE, 'utf8'));
  } catch (e) {
    
    err = '还没有产品清单快照（' + (e && e.code === 'ENOENT' ? '文件不存在' : '文件读不出来') + '）。'
      + '生成一次：node codesrv/tools/gen-products-snapshot.js';
  }
  const products = (snap && Array.isArray(snap.items)) ? snap.items : [];
  const at = snap && snap.at ? String(snap.at) : '';

  const rows = products.map(p => `<tr>
  <td><b>${esc(p.name)}</b><div class="amuted asmall">${esc(p.tagline || '')}</div></td>
  <td class="amuted asmall">${esc(p.kind === 'app' ? '装电脑上' : '装服务器上')}</td>
  <td class="aright">v${esc(p.ver || '—')}</td>
  <td><a href="${esc(p.detail || '#')}" target="_blank" rel="noopener">详情 ↗</a></td>
</tr>`).join('');

  const body = `<div class="ahead">
  <h1 class="ah1">源码站</h1>
  <span class="amuted">${products.length} 个产品 · 只读${at ? ' · 快照 ' + esc(at) : ''}</span>
</div>

${err ? `<div class="anote err">${esc(err)}</div>` : ''}

<section class="acard">
  <div class="acard-h"><h2>产品清单</h2></div>
  <div class="acard-b">
    ${rows ? `<div class="atable-wrap"><table class="atable">
      <thead><tr><th>产品</th><th>分类</th><th class="aright">版本</th><th>链接</th></tr></thead>
      <tbody>${rows}</tbody></table></div>`
      : '<p class="amuted">没有产品。</p>'}
  </div>
</section>

<section class="acard">
  <div class="acard-h"><h2>为什么这里是只读的</h2></div>
  <div class="acard-b">
    <p class="amuted" style="margin:0 0 14px;line-height:1.75">
      源码站的产品写在 <code>codesrv/lib/products.js</code> 里，是代码常量；
      而容器里程序目录是<b>只读挂载</b>。做成表单能提交、却要改文件才生效 —— 那是骗人。
      所以这里只列出当前有什么，改的时候改那一个文件。
    </p>
    <p class="amuted" style="margin:0 0 14px;line-height:1.75">
      另外：产品的<b>详情与下载都在 liulanqi.com</b>（当初定的），本站只维护一句话摘要。
      所以真正要改文案时，往往改的是那边。
    </p>
    <dl class="adl">
      <dt>改产品</dt><dd><code>codesrv/lib/products.js</code> —— 一个数组，加一项就是加一个产品</dd>
      <dt>改完要</dt><dd>跑一次 <code>node codesrv/tools/gen-products-snapshot.js</code>，这一页才会跟着变</dd>
      <dt>改文案</dt><dd>先看 <code>products.js</code> 里的 <code>tagline</code>，全文详情在 liulanqi.com</dd>
      <dt>加截图</dt><dd>放在 <code>codesrv/public/shots/</code>，文件名带尺寸（如 <code>gust-1440.png</code>）</dd>
    </dl>
    <p class="amuted" style="margin:14px 0 0;line-height:1.75">
      这一页显示的是<b>快照</b>（标题后面那个时间），不是实时读数：七个站是七个独立程序，
      博客的后台读不到源码站的文件 —— 以前那行 <code>require('../../codesrv/…')</code>
      在本地能跑、上线就报 <code>Cannot find module</code>。
    </p>
  </div>
</section>`;

  return { title: '源码站', active: 'code', body, wide: true, currentPath: '/admin/code' };
}

module.exports = { themePage, codePage };

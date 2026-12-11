'use strict';

const fs = require('fs');
const path = require('path');
const { esc } = require('./md');

const DIR = (process.env.DIR_PUBLIC_ORIGIN || 'https://blog.laolv.org').replace(/\/$/, '');

function themePage(ctx) {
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
  function allow(o) {
    if (!o) return false;
    try {
      var u = new URL(o);
      return u.hostname === 'blog.laolv.org' || u.hostname === 'laolv.org'
        || u.hostname === '127.0.0.1' || u.hostname === 'localhost';
    } catch (e) { return false; }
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
  /* 产品清单读**快照**，不跨站 require。
   *
   * ── 原来这里写的是 ──────────────────────────────────────────
   *     products = require('<另一个站>/lib/products').PRODUCTS
   *     （真实那行是 `../../` 加 codesrv 目录名；这里故意不写成完整路径 ——
   *      tools/check-no-cross-require.js 会把它当成真的跨站调用报红。）
   *
   * 本地能跑（codesrv 与 blogsrv 是兄弟目录），线上必然挂：
   * 容器里 /app 就是 blogsrv 自己，没有 `../../codesrv`。老吕看到的就是
   *   Cannot find module '../../codesrv/lib/products'
   *   Require stack: /app/lib/admin-channels.js → /app/lib/admin.js → /app/server.js
   *
   * 这不是路径写错，是**违反铁律 8：七个站是七套独立程序，不许互相 require**。
   * 改成绝对路径也没用 —— 两个站两个容器、两份只读挂载，博客进程里根本看不到源码站的文件。
   *
   * ── 现在是 ────────────────────────────────────────────────
   * 快照由 codesrv/tools/gen-products-snapshot.js 生成（改 products.js 后跑一次）。
   * 快照里带 `at`，页面直接显示生成时间 —— 忘了重跑时会看到一个旧日期，
   * 而不是让人以为那就是最新的。
   */
  let snap = null;
  let err = '';
  const FILE = path.join(__dirname, '..', 'data', 'channel-code-products.json');
  try {
    snap = JSON.parse(fs.readFileSync(FILE, 'utf8'));
  } catch (e) {
    /* 两种原因都指同一个动作：文件不在（快照从没生成/没部署）或坏了。
     * 文案用陈述句给命令，不写"请联系管理员" —— 看这个页面的本来就是管理员。 */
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

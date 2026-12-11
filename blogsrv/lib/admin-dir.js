'use strict';

const { esc } = require('./md');

// 博客集在另一个站上时用 BLOG_PUBLIC_ORIGIN 指过去。没配就说明本站没有博客集，
// 不嵌 iframe（也不许退回作者的域名）。
const BLOG = String(process.env.BLOG_PUBLIC_ORIGIN || '').replace(/\/$/, '');
const originOf = (u) => { try { return new URL(u).origin; } catch (e) { return u; } };

function page(ctx) {
  if (!BLOG) {
    const body = `<div class="ahead">
  <h1 class="ah1">博客集</h1>
</div>
<section class="acard">
  <div class="acard-b">
    <p class="amuted" style="margin:0;line-height:1.75">
      本站没有装「博客集」（它是独立的一个站，负责收录别人的博客）。
      如果已经在别处装了，在宿主机 <code>.env</code> 里写
      <code>BLOG_PUBLIC_ORIGIN=https://那个站</code>，重启后这一页会变成嵌入视图。
    </p>
  </div>
</section>`;
    return { title: '博客集', active: 'dir', body };
  }

  const src = `${BLOG}/review?embed=1`;

  const body = `<div class="apf">
  <div class="apf-hd">
    <h1 class="apf-t">博客集</h1>
    <a class="apf-open" href="${esc(BLOG)}/review" target="_blank" rel="noopener">单独打开</a>
  </div>
  <p class="apf-note">这里是<b>博客集的收录队列</b>：有人提交了站，就在这儿写简介、定分类、标程序，
  通过之后它才会出现在博客集里。每个站每天会自动探活一次，连续失败的会标黄、下架、最终清掉。</p>
  <iframe class="apf-frame" id="dirFrame" src="${esc(src)}" title="博客集审核" loading="eager"></iframe>
</div>
<script>(function () {
  var f = document.getElementById('dirFrame');
  if (!f) return;
  var WANT = '${esc(originOf(BLOG))}';
  function allow(o) {
    if (!o) return false;
    try { return new URL(o).origin === WANT; } catch (e) { return false; }
  }
  window.addEventListener('message', function (e) {
    var d = e.data;
    if (!d || d.type !== 'laolv-dir-height' || !allow(e.origin)) return;
    var h = Math.max(420, Math.min(12000, Number(d.h) || 0));
    if (h) f.style.height = h + 'px';
  });
})();</script>`;

  return {
    title: '博客集',
    active: 'dir',
    body,
    wide: true,
  };
}

module.exports = { page, BLOG };

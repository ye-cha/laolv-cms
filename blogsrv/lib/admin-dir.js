'use strict';

const { esc } = require('./md');

const BLOG = (process.env.BLOG_PUBLIC_ORIGIN || 'https://blog.laolv.org').replace(/\/$/, '');

function page(ctx) {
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
  function allow(o) {
    if (!o) return false;
    try {
      var u = new URL(o);
      if (u.hostname === 'blog.laolv.org' || u.hostname === 'laolv.org') return true;
      return u.hostname === '127.0.0.1' || u.hostname === 'localhost';
    } catch (e) { return false; }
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

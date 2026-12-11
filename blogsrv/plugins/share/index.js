'use strict';
/* 插件 · 分享。★ 不引任何第三方 SDK：复制链接用 Clipboard API，微信靠二维码/提示。 */
const esc=s=>String(s==null?'':s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;').replace(/'/g,'&#39;');
function render(p){
  const ctx=(p&&p.ctx)||{},st=(p&&p.settings)||{};
  const title=String(ctx.title||'').trim();
  if(!title)return '';
  const path=String(ctx.pathname||'');
  if(!path||path==='/')return '';
  const weibo=String(st.showWeibo||'')==='1'||st.showWeibo===true;
  return `<div class="pl-share">
  <b>分享</b>
  <button type="button" class="pl-share-copy" data-path="${esc(path)}" data-title="${esc(title)}">复制链接</button>
  ${weibo?`<a class="pl-share-wb" href="https://service.weibo.com/share/share.php?url=&title=${encodeURIComponent(title)}" data-share="weibo" target="_blank" rel="noopener">微博</a>`:''}
  <span class="pl-share-tip" hidden>链接已复制</span>
</div>
<script>(function(){var b=document.querySelector('.pl-share-copy');if(!b)return;
b.addEventListener('click',function(){
  var u=location.origin+b.dataset.path;
  (navigator.clipboard?navigator.clipboard.writeText(u):Promise.reject())
    .then(function(){var t=document.querySelector('.pl-share-tip');if(t){t.hidden=false;setTimeout(function(){t.hidden=true;},1600);}})
    .catch(function(){prompt('复制这个链接：',u);});
});})();</script>`;
}
module.exports={render};

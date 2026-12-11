'use strict';
/* 插件 · 图集：一组图 + 说明。没有图/没有网址的数据行会被跳过，不留空框。 */
const fs = require('fs'), path = require('path');
const esc = s => String(s == null ? '' : s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;').replace(/'/g,'&#39;');
const db = () => require('../../lib/admin-db').open();

function ensure() {
  try { db().exec(JSON.parse(fs.readFileSync(path.join(__dirname,'plugin.json'),'utf8')).data.schema); } catch(e){}
}
function photos() {
  ensure();
  try { return db().prepare("SELECT * FROM plugin_gallery WHERE on_=1 AND TRIM(url)<>'' ORDER BY sort,id").all(); }
  catch(e){ return []; }
}
function render(p) {
  const st=(p&&p.settings)||{};
  const rows=photos();
  if(!rows.length) return '';
  const cols=Math.max(2,Math.min(4,Number(st.cols)||3));
  const title=String(st.title||'').trim();
  return `<section class="pl-gal ${'is-'+cols}">
  ${title?`<h2 class="pl-gal-t">${esc(title)}</h2>`:''}
  <ul class="pl-gal-l">${rows.map(r=>`<li class="pl-gal-i">
    <a href="${esc(r.url)}" target="_blank" rel="noopener"><img src="${esc(r.url)}" alt="${esc(r.caption||'')}" loading="lazy"></a>
    ${r.caption?`<span>${esc(r.caption)}</span>`:''}
  </li>`).join('')}</ul>
</section>`;
}
function admin() {
  const rows=photos();
  return `<div class="atable-wrap"><table class="atable"><tbody>${
    rows.length?rows.map(r=>`<tr><td>${esc(r.caption||r.url)}</td>
      <td class="aright"><form method="post" action="/admin/corp/plugin/do" class="ainline">
      <input type="hidden" name="plugin" value="gallery"><input type="hidden" name="op" value="gal-del">
      <input type="hidden" name="id" value="${r.id}">
      <button class="abtn abtn-ghost abtn-sm" type="submit">删</button></form></td></tr>`).join('')
      :'<tr><td class="amuted">还没有图。</td></tr>'
  }</tbody></table></div>
  <form method="post" action="/admin/corp/plugin/do" class="aplug-add">
    <input type="hidden" name="plugin" value="gallery"><input type="hidden" name="op" value="gal-add">
    <div class="afield tight"><label>图片地址</label><input type="text" name="url" placeholder="/uploads/xx.jpg" required></div>
    <div class="afield tight"><label>说明<span class="amuted">可留空</span></label><input type="text" name="caption"></div>
    <button class="abtn primary abtn-sm" type="submit">加一张</button>
  </form>`;
}
module.exports={render,admin,ensure,photos};

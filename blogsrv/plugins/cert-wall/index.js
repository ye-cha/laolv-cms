'use strict';
/* 插件 · 资质证书：证书图片墙。"你们有 SC 吗"—— 一张图胜十句。 */
const fs=require('fs'),path=require('path');
const esc=s=>String(s==null?'':s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;').replace(/'/g,'&#39;');
const db=()=>require('../../lib/admin-db').open();
function ensure(){try{db().exec(JSON.parse(fs.readFileSync(path.join(__dirname,'plugin.json'),'utf8')).data.schema);}catch(e){}}
function certs(){ensure();try{return db().prepare("SELECT * FROM plugin_cert WHERE on_=1 AND TRIM(url)<>'' ORDER BY sort,id").all();}catch(e){return [];}}
function render(p){
  const st=(p&&p.settings)||{},rows=certs();
  if(!rows.length)return '';
  const t=String(st.title||'').trim()||'资质与检测';
  return `<section class="pl-cert"><h2 class="pl-cert-t">${esc(t)}</h2>
  <ul class="pl-cert-l">${rows.map(r=>`<li><a href="${esc(r.url)}" target="_blank" rel="noopener">
    <img src="${esc(r.url)}" alt="${esc(r.caption||'证书')}" loading="lazy">
    ${r.caption?`<span>${esc(r.caption)}</span>`:''}</a></li>`).join('')}</ul></section>`;
}
function admin(){
  const rows=certs();
  return `<div class="atable-wrap"><table class="atable"><tbody>${rows.length?rows.map(r=>`<tr>
    <td>${esc(r.caption||r.url)}</td><td class="aright"><form method="post" action="/admin/corp/plugin/do" class="ainline">
    <input type="hidden" name="plugin" value="cert-wall"><input type="hidden" name="op" value="cert-del">
    <input type="hidden" name="id" value="${r.id}"><button class="abtn abtn-ghost abtn-sm" type="submit">删</button></form></td></tr>`).join(''):'<tr><td class="amuted">还没有证书。</td></tr>'}</tbody></table></div>
  <form method="post" action="/admin/corp/plugin/do" class="aplug-add">
    <input type="hidden" name="plugin" value="cert-wall"><input type="hidden" name="op" value="cert-add">
    <div class="afield tight"><label>图片地址</label><input type="text" name="url" placeholder="/uploads/cert.jpg" required></div>
    <div class="afield tight"><label>说明</label><input type="text" name="caption" placeholder="食品生产许可证 SC…"></div>
    <button class="abtn primary abtn-sm" type="submit">加一张</button></form>`;
}
module.exports={render,admin,ensure,certs};

'use strict';
/* 插件 · 客户墙。★ 只有 logo 没有网址也照常显示（不强制成链接）。 */
const fs=require('fs'),path=require('path');
const esc=s=>String(s==null?'':s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;').replace(/'/g,'&#39;');
const db=()=>require('../../lib/admin-db').open();
function ensure(){try{db().exec(JSON.parse(fs.readFileSync(path.join(__dirname,'plugin.json'),'utf8')).data.schema);}catch(e){}}
function logos(){ensure();try{return db().prepare("SELECT * FROM plugin_client WHERE on_=1 AND TRIM(logo)<>'' ORDER BY sort,id").all();}catch(e){return [];}}
function render(p){
  const st=(p&&p.settings)||{},rows=logos();
  if(!rows.length)return '';
  const t=String(st.title||'').trim()||'合作过的客户';
  return `<section class="pl-cli"><h2 class="pl-cli-t">${esc(t)}</h2>
  <ul class="pl-cli-l">${rows.map(r=>{
    const img=`<img src="${esc(r.logo)}" alt="${esc(r.name||'客户')}" loading="lazy">`;
    return `<li>${r.url?`<a href="${esc(r.url)}" target="_blank" rel="noopener">${img}</a>`:img}</li>`;
  }).join('')}</ul></section>`;
}
function admin(){
  const rows=logos();
  return `<div class="atable-wrap"><table class="atable"><tbody>${rows.length?rows.map(r=>`<tr>
    <td>${esc(r.name||r.logo)}</td><td class="aright"><form method="post" action="/admin/corp/plugin/do" class="ainline">
    <input type="hidden" name="plugin" value="client-logo"><input type="hidden" name="op" value="cli-del">
    <input type="hidden" name="id" value="${r.id}"><button class="abtn abtn-ghost abtn-sm" type="submit">删</button></form></td></tr>`).join(''):'<tr><td class="amuted">还没有 logo。</td></tr>'}</tbody></table></div>
  <form method="post" action="/admin/corp/plugin/do" class="aplug-add">
    <input type="hidden" name="plugin" value="client-logo"><input type="hidden" name="op" value="cli-add">
    <div class="afield tight"><label>客户名</label><input type="text" name="name"></div>
    <div class="afield tight"><label>logo 地址</label><input type="text" name="logo" placeholder="/uploads/logo.png" required></div>
    <div class="afield tight"><label>官网<span class="amuted">可留空</span></label><input type="text" name="url"></div>
    <button class="abtn primary abtn-sm" type="submit">加一个</button></form>`;
}
module.exports={render,admin,ensure,logos};

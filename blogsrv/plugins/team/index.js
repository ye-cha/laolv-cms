'use strict';
/* 插件 · 团队成员。★ 没照片也能用：用人名首字做一个色块头像，不留破图。 */
const fs=require('fs'),path=require('path');
const esc=s=>String(s==null?'':s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;').replace(/'/g,'&#39;');
const db=()=>require('../../lib/admin-db').open();
function ensure(){try{db().exec(JSON.parse(fs.readFileSync(path.join(__dirname,'plugin.json'),'utf8')).data.schema);}catch(e){}}
function people(){ensure();try{return db().prepare('SELECT * FROM plugin_team WHERE on_=1 ORDER BY sort,id').all();}catch(e){return [];}}
function render(p){
  const st=(p&&p.settings)||{},rows=people().filter(x=>String(x.name||'').trim());
  if(!rows.length)return '';
  const t=String(st.title||'').trim()||'认识我们';
  return `<section class="pl-team"><h2 class="pl-team-t">${esc(t)}</h2>
  <ul class="pl-team-l">${rows.map(r=>`<li class="pl-team-i">
    ${r.photo?`<img src="${esc(r.photo)}" alt="${esc(r.name)}" loading="lazy">`
      :`<i class="pl-team-ph">${esc(String(r.name).slice(0,1))}</i>`}
    <b>${esc(r.name)}</b>
    ${r.title?`<span class="pl-team-role">${esc(r.title)}</span>`:''}
    ${r.bio?`<p>${esc(r.bio)}</p>`:''}
  </li>`).join('')}</ul></section>`;
}
function admin(){
  const rows=people();
  return `<div class="atable-wrap"><table class="atable"><tbody>${rows.length?rows.map(r=>`<tr>
    <td><b>${esc(r.name)}</b> <span class="amuted">${esc(r.title||'')}</span></td>
    <td class="aright"><form method="post" action="/admin/corp/plugin/do" class="ainline">
    <input type="hidden" name="plugin" value="team"><input type="hidden" name="op" value="team-del">
    <input type="hidden" name="id" value="${r.id}"><button class="abtn abtn-ghost abtn-sm" type="submit">删</button></form></td></tr>`).join(''):'<tr><td class="amuted">还没有成员。</td></tr>'}</tbody></table></div>
  <form method="post" action="/admin/corp/plugin/do" class="aplug-add">
    <input type="hidden" name="plugin" value="team"><input type="hidden" name="op" value="team-add">
    <div class="afield tight"><label>姓名</label><input type="text" name="name" required></div>
    <div class="afield tight"><label>职务</label><input type="text" name="title" placeholder="首席制茶师"></div>
    <div class="afield tight"><label>一句话</label><input type="text" name="bio"></div>
    <div class="afield tight"><label>照片地址<span class="amuted">可留空，会用姓氏字块</span></label><input type="text" name="photo"></div>
    <button class="abtn primary abtn-sm" type="submit">加一个人</button></form>`;
}
module.exports={render,admin,ensure,people};

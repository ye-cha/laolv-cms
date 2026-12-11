'use strict';


const fs = require('fs');
const path = require('path');

const esc = s => String(s == null ? '' : s)
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;').replace(/'/g, '&#39;');

function db() { return require('../../lib/admin-db').open(); }

function ensure() {
  const MAN = JSON.parse(fs.readFileSync(path.join(__dirname, 'plugin.json'), 'utf8'));
  try { db().exec(MAN.data.schema); } catch (e) {  }
}


function stores(onlyOn) {
  ensure();
  try {
    const sql = 'SELECT * FROM plugin_store' + (onlyOn === false ? '' : ' WHERE on_=1')
      + ' ORDER BY sort ASC, id ASC';
    return db().prepare(sql).all();
  } catch (e) { return []; }
}


function telHref(t) {
  const s = String(t || '').replace(/[^\d+]/g, '');
  return s ? 'tel:' + s : '';
}


function render(p) {
  const st = (p && p.settings) || {};
  const rows = stores();
  if (!rows.length) return '';              

  const title = String(st.title || '').trim() || '来店里喝茶';
  const intro = String(st.intro || '').trim();
  const two = String(st.layout || '') === '两列';

  const cards = rows.map(r => {
    const tel = String(r.tel || '').trim();
    const href = telHref(tel);
    
    const nav = (r.lat != null && r.lng != null && String(r.lat) !== '' && String(r.lng) !== '')
      ? `https://uri.amap.com/marker?position=${encodeURIComponent(r.lng)},${encodeURIComponent(r.lat)}&name=${encodeURIComponent(r.name || '')}`
      : (r.addr ? `https://uri.amap.com/search?keyword=${encodeURIComponent(r.addr)}` : '');

    return `<li class="pl-store-i">
  <b class="pl-store-n">${esc(r.name || '门店')}</b>
  ${r.addr ? `<p class="pl-store-a">${esc(r.addr)}</p>` : ''}
  ${r.hours ? `<p class="pl-store-h">${esc(r.hours)}</p>` : ''}
  ${r.note ? `<p class="pl-store-note">${esc(r.note)}</p>` : ''}
  <div class="pl-store-act">
    ${tel ? `<a class="pl-store-tel" href="${esc(href)}">${esc(tel)}</a>` : ''}
    ${nav ? `<a class="pl-store-nav" href="${esc(nav)}" target="_blank" rel="noopener">在地图上找 →</a>` : ''}
  </div>
</li>`;
  }).join('');

  
  return `<section class="pl-store${two ? ' is-two' : ''}">
  <h2 class="pl-store-t">${esc(title)}</h2>
  ${intro ? `<p class="pl-store-intro">${esc(intro)}</p>` : ''}
  <ul class="pl-store-list">${cards}</ul>
</section>`;
}



function admin(p) {
  const rows = stores(false);
  const C = require('../../lib/admin-db');
  const esc2 = esc;

  const list = rows.length ? rows.map(r => `<tr>
    <td><b>${esc2(r.name || '(未命名)')}</b>${Number(r.on_) ? '' : ' <span class="atag draft">已隐藏</span>'}</td>
    <td class="amuted">${esc2(r.addr || '—')}</td>
    <td class="amuted">${esc2(r.tel || '—')}</td>
    <td class="anowrap aright">
      <form method="post" action="/admin/corp/plugin/do" class="ainline">
        <input type="hidden" name="plugin" value="store-address">
        <input type="hidden" name="op" value="store-del">
        <input type="hidden" name="id" value="${Number(r.id) || 0}">
        <button class="abtn abtn-ghost abtn-sm" type="submit"
          onclick="return confirm('删掉这家店？删了就没了。')">删除</button>
      </form>
    </td>
  </tr>`).join('') : `<tr><td colspan="4" class="amuted">还没有门店。在下面加第一家。</td></tr>`;

  return `<div class="atable-wrap"><table class="atable">
  <thead><tr><th>门店</th><th>地址</th><th>电话</th><th></th></tr></thead>
  <tbody>${list}</tbody>
</table></div>

<form method="post" action="/admin/corp/plugin/do" class="aplug-add">
  <input type="hidden" name="plugin" value="store-address">
  <input type="hidden" name="op" value="store-add">
  <div class="afield tight"><label>门店名</label><input type="text" name="name" placeholder="勐海旗舰店" required></div>
  <div class="afield tight"><label>地址</label><input type="text" name="addr" placeholder="云南省西双版纳州勐海县…"></div>
  <div class="afield tight"><label>电话</label><input type="text" name="tel" placeholder="0691-1234567"></div>
  <div class="afield tight"><label>营业时间</label><input type="text" name="hours" placeholder="09:00 – 20:00"></div>
  <div class="afield tight"><label>一句话<span class="amuted">可留空</span></label><input type="text" name="note" placeholder="门口有两棵老茶树"></div>
  <div class="afield tight"><label>坐标<span class="amuted">可选，填了导航更准</span></label>
    <div class="arow2">
      <input type="text" name="lng" placeholder="经度 100.45">
      <input type="text" name="lat" placeholder="纬度 21.95">
    </div>
  </div>
  <button class="abtn primary" type="submit">添加门店</button>
</form>`;
}

module.exports = { render, admin, stores, ensure };

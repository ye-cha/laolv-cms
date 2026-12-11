'use strict';


const DEFAULT_TILE = 'https://webrd0{s}.is.autonavi.com/appmaptile'
  + '?lang=zh_cn&size=1&scale=1&style=8&x={x}&y={y}&z={z}';

const TILE_SIZE = 256;

const CANVAS_W = 896;
const CANVAS_H = 256;

const esc = s => String(s == null ? '' : s)
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;').replace(/'/g, '&#39;');

const num = v => {
  const str = String(v == null ? '' : v).trim();
  
  if (!str) return null;
  const n = Number(str);
  return Number.isFinite(n) ? n : null;
};


function raw(k) {
  try { return String(require('./db').opt(k, '') || '').trim(); } catch (e) { return ''; }
}

function pick() {
  for (let i = 0; i < arguments.length; i++) {
    const v = raw(arguments[i]);
    if (v) return v;
  }
  return '';
}


const NS = {
  corp: {
    lat: ['corp.lat'], lng: ['corp.lng'], zoom: ['corp.zoom'],
    name: ['corp.map_name', 'corp.name', 'corp.company', 'site.name'],
    addr: ['corp.addr_full', 'corp.addr'],
    tel: ['corp.tel'],
    tile: ['corp.tile'],
  },
  blog: {
    lat: ['map.lat'], lng: ['map.lng'], zoom: ['map.zoom'],
    name: ['map.name', 'site.name'],
    addr: ['map.addr'],
    tel: ['map.tel'],
    tile: ['map.tile'],
  },
};
const K = (ns, f) => (NS[ns] && NS[ns][f]) || NS.blog[f];


function conf(over) {
  const o = over || {};
  const ns = o.ns === 'corp' ? 'corp' : 'blog';
  const lat = num(o.lat != null ? o.lat : pick.apply(null, K(ns, 'lat')));
  const lng = num(o.lng != null ? o.lng : pick.apply(null, K(ns, 'lng')));
  const z = num(o.zoom != null ? o.zoom : pick.apply(null, K(ns, 'zoom')));
  const okLat = lat != null && lat >= -85 && lat <= 85;
  const okLng = lng != null && lng >= -180 && lng <= 180;
  return {
    on: okLat && okLng,
    lat: okLat ? lat : null,
    lng: okLng ? lng : null,
    zoom: Math.min(18, Math.max(3, z == null ? 15 : z)),
    name: String(o.name != null ? o.name : pick.apply(null, K(ns, 'name'))).slice(0, 60),
    addr: String(o.addr != null ? o.addr : pick.apply(null, K(ns, 'addr'))).slice(0, 120),
    tel: String(o.tel != null ? o.tel : pick.apply(null, K(ns, 'tel'))).slice(0, 40),
    tile: String(o.tile || pick.apply(null, K(ns, 'tile')) || DEFAULT_TILE),
  };
}


function has(over) { return conf(over).on; }


function worldPx(lat, lng, z) {
  const scale = TILE_SIZE * Math.pow(2, z);
  const x = (lng + 180) / 360 * scale;
  const s = Math.sin(lat * Math.PI / 180);
  const y = (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * scale;
  return { x, y };
}


function tiles(c) {
  const { x: cx, y: cy } = worldPx(c.lat, c.lng, c.zoom);
  const left = cx - CANVAS_W / 2;
  const top = cy - CANVAS_H / 2;
  const max = Math.pow(2, c.zoom) - 1;
  const out = [];
  const x0 = Math.floor(left / TILE_SIZE), x1 = Math.floor((left + CANVAS_W - 1) / TILE_SIZE);
  const y0 = Math.floor(top / TILE_SIZE), y1 = Math.floor((top + CANVAS_H - 1) / TILE_SIZE);
  for (let ty = y0; ty <= y1; ty++) {
    if (ty < 0 || ty > max) continue;          
    for (let tx = x0; tx <= x1; tx++) {
      const wx = ((tx % (max + 1)) + (max + 1)) % (max + 1);   
      const src = c.tile
        .replace(/\{s\}/g, String((tx + ty) % 4 + 1))
        .replace(/\{x\}/g, String(wx))
        .replace(/\{y\}/g, String(ty))
        .replace(/\{z\}/g, String(c.zoom));
      const l = Math.round(tx * TILE_SIZE - left);
      const t = Math.round(ty * TILE_SIZE - top);
      
      if (l + TILE_SIZE <= 0 || l >= CANVAS_W || t + TILE_SIZE <= 0 || t >= CANVAS_H) continue;
      out.push({ src, left: l, top: t });
    }
  }
  return out;
}



function links(c) {
  if (!c.on) return [];
  const ll = `${c.lng},${c.lat}`;
  const nm = encodeURIComponent(c.name || '目的地');
  return [
    {
      key: 'amap', label: '一键导航', primary: true,
      href: `https://uri.amap.com/navigation?to=${ll},${nm}&mode=car&policy=1&src=laolv&coordinate=gaode&callnative=1`,
      title: '用高德地图导航到这里（手机上会打开高德 App）',
    },
    {
      key: 'amap-view', label: '看地图',
      href: `https://uri.amap.com/marker?position=${ll}&name=${nm}&src=laolv&coordinate=gaode&callnative=1`,
      title: '在地图上查看位置',
    },
    {
      key: 'apple', label: '苹果地图',
      href: `https://maps.apple.com/?daddr=${c.lat},${c.lng}&dirflg=d`,
      title: '用苹果地图导航（iPhone / Mac 自带）',
    },
    {
      key: 'google', label: 'Google',
      href: `https://www.google.com/maps/dir/?api=1&destination=${c.lat},${c.lng}`,
      title: '用 Google 地图导航（境外）',
    },
  ];
}


function card(over) {
  const c = conf(over);
  if (!c.on) return '';
  const o = over || {};
  const ts = tiles(c);
  const L = links(c);
  const primary = L.find(x => x.primary) || L[0];
  const alts = L.filter(x => x !== primary);

  const tileHtml = ts.map(t =>
    `<img src="${esc(t.src)}" alt="" width="${TILE_SIZE}" height="${TILE_SIZE}"`
    + ` loading="lazy" decoding="async" referrerpolicy="no-referrer"`
    + ` style="left:${t.left}px;top:${t.top}px">`).join('');

  const addr = c.addr;
  const title = c.name || addr || '位置';
  const tel = c.tel ? `<a class="mp-tel" href="tel:${esc(String(c.tel).replace(/[^\d+]/g, ''))}">${esc(c.tel)}</a>` : '';

  return `<figure class="mp-card${o.compact ? ' mp-compact' : ''}${o.cls ? ' ' + esc(o.cls) : ''}">`
    + `<a class="mp-canvas" href="${esc(primary.href)}" target="_blank" rel="noopener"`
    + ` aria-label="${esc('在地图上查看：' + title)}">`
    + `<span class="mp-grid" aria-hidden="true">${tileHtml}</span>`
    + `<span class="mp-pin" aria-hidden="true"><svg viewBox="0 0 24 32" width="26" height="34">`
    + `<path d="M12 1C6.2 1 1.5 5.7 1.5 11.5c0 7.9 10.5 19.5 10.5 19.5s10.5-11.6 10.5-19.5C22.5 5.7 17.8 1 12 1z" fill="#c0392b"/>`
    + `<circle cx="12" cy="11.5" r="4" fill="#fff"/></svg></span>`
    + `<span class="mp-attr">© 高德地图</span>`
    + `</a>`
    + `<figcaption class="mp-info">`
    + `<b class="mp-name">${esc(title)}</b>`
    + (addr ? `<span class="mp-addr">${esc(addr)}</span>` : '')
    + `<span class="mp-act">`
    + `<a class="mp-nav" href="${esc(primary.href)}" target="_blank" rel="noopener" title="${esc(primary.title)}">`
    + `<svg viewBox="0 0 24 24" width="15" height="15" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">`
    + `<path d="M3 11l18-8-8 18-2-8-8-2z"/></svg>${esc(primary.label)}</a>`
    + alts.map(a => `<a class="mp-alt" href="${esc(a.href)}" target="_blank" rel="noopener" title="${esc(a.title)}">${esc(a.label)}</a>`).join('')
    + (addr ? `<button class="mp-copy" type="button" data-copy="${esc(addr)}" title="复制地址">复制地址</button>` : '')
    + `</span>`
    + (o.note ? `<span class="mp-note">${esc(o.note)}</span>` : '')
    + (tel ? `<span class="mp-line">${tel}</span>` : '')
    + `</figcaption>`
    + `</figure>`;
}

module.exports = { conf, has, card, links, tiles, CANVAS_W, CANVAS_H, DEFAULT_TILE, NS };

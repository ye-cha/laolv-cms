'use strict';
/* ============================================================================
   地图卡片（公用模块，2026-12-02）
   ----------------------------------------------------------------------------
   老吕：「/contact 地址栏，都要有地图展示，可以一键导航。把这个做成公用模块，
          博客系统也能用。」

   ★ 为什么是"服务端拼好的瓦片图"，不是地图 SDK / iframe：
     · 高德/腾讯的 JS SDK 一个包 300KB+，还要额外域名与 key；contact 页不是
       落地页，为一张地图拉一整套 SDK 不值。
     · `<iframe src="...">` 更糟：第三方 JS 全量执行，CDN 一慢首屏就白屏，
       而且埋了一条不受控的外链。
     · 这里只输出 **<img> 瓦片**（每张十几 KB、`loading=lazy`、`decoding=async`），
       不需要任何 JS 就能显示完整地图；点一下走 URI 调起本机地图 App 导航。
       实测 896×256 的卡片 = 8~12 张瓦片，合计约 60–150KB，且是懒加载。

   ★ 坐标口径：**GCJ-02（火星坐标）**。高德/腾讯取的点直接用；
     从 GPS / OSM 拿的 WGS-84 要转换（大陆范围内差 100–700 米）。
     后台提示里写清了，代码不做隐式转换 —— 猜错的偏移比不转更难查。

   ★ 瓦片源可换（`map.tile` 选项）：默认走高德 web 瓦片（国内快、免 key）。
     要换成自建/其它服务只改一个字符串，替换占位符 `{s} {x} {y} {z}`。

   ★ 依赖：只有 db（读 options）。不 require 任何视图模块 → 博客与企业站都能用。
   ========================================================================== */

const DEFAULT_TILE = 'https://webrd0{s}.is.autonavi.com/appmaptile'
  + '?lang=zh_cn&size=1&scale=1&style=8&x={x}&y={y}&z={z}';

const TILE_SIZE = 256;
/* 卡片逻辑尺寸：宽 896（3.5 张瓦片，居中后两侧各留半张）· 高 256。
   ★ 宽了就要多两列瓦片（+40KB），窄了桌面会露底；896 是"常见两栏右栏/单栏"
     都能铺满的值。CSS 里窄屏把高度压到 180，靠居中裁切，不需要重新算瓦片。 */
const CANVAS_W = 896;
const CANVAS_H = 256;

const esc = s => String(s == null ? '' : s)
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;').replace(/'/g, '&#39;');

const num = v => {
  const str = String(v == null ? '' : v).trim();
  /* ★ 空串必须当"没填"，不能当 0：`Number('') === 0`，而 0,0 是几内亚湾的
     一个合法坐标 —— 于是"没配坐标"会静默变成"一张西非海域的地图"。
     第一版就踩了这个：博客 /contact 在没配任何位置时也渲染出了地图。 */
  if (!str) return null;
  const n = Number(str);
  return Number.isFinite(n) ? n : null;
};

/** 读一个原始选项（读不到给空串，不抛） */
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

/**
 * 两套命名空间，**互不回落**（2026-12-02）：
 *   · `corp` → 企业站：corp.lat/lng/zoom + corp.addr_full/addr + corp.tel + corp.company
 *              这些字段在「企业站 → 企业信息」里填
 *   · `blog` → 博客：map.*，在「设置 → 位置与地图」里填
 *
 * ★ 为什么不能互相回落：同一个库、两个域名。企业信息里填的是**公司地址**
 *   （勐海茶厂），博客的联系页是**博主自己的**联系方式。让 blog 回落到 corp.*，
 *   结果就是 laolv.org/contact 上挂着一张勐海茶厂的地图 —— 地址是真的，
 *   但挂错了站。命名空间分开是唯一不会错的做法。
 */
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

/**
 * 归一化配置。
 * @returns {{on:boolean, lat:number|null, lng:number|null, zoom:number,
 *            name:string, addr:string, tel:string, tile:string}}
 */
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

/** 有没有坐标（给调用方决定"要不要渲染这一块"） */
function has(over) { return conf(over).on; }

/* ── Web 墨卡托：经纬度 → 世界像素 ───────────────────────────────────── */
function worldPx(lat, lng, z) {
  const scale = TILE_SIZE * Math.pow(2, z);
  const x = (lng + 180) / 360 * scale;
  const s = Math.sin(lat * Math.PI / 180);
  const y = (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * scale;
  return { x, y };
}

/**
 * 算出覆盖 CANVAS_W×CANVAS_H（以 lat/lng 为中心）需要的瓦片。
 * @returns {Array<{src:string,left:number,top:number,alt:string}>}
 */
function tiles(c) {
  const { x: cx, y: cy } = worldPx(c.lat, c.lng, c.zoom);
  const left = cx - CANVAS_W / 2;
  const top = cy - CANVAS_H / 2;
  const max = Math.pow(2, c.zoom) - 1;
  const out = [];
  const x0 = Math.floor(left / TILE_SIZE), x1 = Math.floor((left + CANVAS_W - 1) / TILE_SIZE);
  const y0 = Math.floor(top / TILE_SIZE), y1 = Math.floor((top + CANVAS_H - 1) / TILE_SIZE);
  for (let ty = y0; ty <= y1; ty++) {
    if (ty < 0 || ty > max) continue;          // 极区没有瓦片，跳过
    for (let tx = x0; tx <= x1; tx++) {
      const wx = ((tx % (max + 1)) + (max + 1)) % (max + 1);   // 跨 180° 经线循环
      const src = c.tile
        .replace(/\{s\}/g, String((tx + ty) % 4 + 1))
        .replace(/\{x\}/g, String(wx))
        .replace(/\{y\}/g, String(ty))
        .replace(/\{z\}/g, String(c.zoom));
      const l = Math.round(tx * TILE_SIZE - left);
      const t = Math.round(ty * TILE_SIZE - top);
      /* 只留真正露在画布里的瓦片：整行/整列都被挡住的不发请求
         （居中裁切时最常见的浪费是"刚好贴边的一整行"，4 个请求全白下） */
      if (l + TILE_SIZE <= 0 || l >= CANVAS_W || t + TILE_SIZE <= 0 || t >= CANVAS_H) continue;
      out.push({ src, left: l, top: t });
    }
  }
  return out;
}

/* ── 导航链接（无需 key 的 URI 方案）───────────────────────────────────── */
/**
 * 一键导航的几套出口。
 * ★ 主出口必须是**导航**而不是"标记"：`uri.amap.com/navigation` 会直接算路线，
 *   手机上 `callnative=1` 会唤起高德 App 并进导航页 —— 这才是"一键"。
 *   苹果/谷歌是备用（境外访客、没装高德的人）。
 */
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

/**
 * 地图卡片。
 * @param {{lat?:number,lng?:number,zoom?:number,name?:string,addr?:string,tel?:string,
 *          cls?:string, note?:string, compact?:boolean}} [over]
 * @returns {string} HTML；没有坐标时返回 ''（调用方不用自己判断）
 */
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

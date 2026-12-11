'use strict';


const D = () => require('./db');
const ADB = () => require('./admin-db');

let _ready = false;
function ensureSchema() {
  if (_ready) return;
  ADB().open().exec(`
    CREATE TABLE IF NOT EXISTS nav_items (
      id        INTEGER PRIMARY KEY AUTOINCREMENT,
      slot      TEXT NOT NULL DEFAULT 'corp:main',
      k         TEXT NOT NULL DEFAULT '',
      label     TEXT NOT NULL DEFAULT '',
      href      TEXT NOT NULL DEFAULT '',
      sort      INTEGER DEFAULT 0,
      on_       INTEGER DEFAULT 1,
      external  INTEGER DEFAULT 0,
      children  TEXT DEFAULT '[]'
    );
    CREATE INDEX IF NOT EXISTS ix_nav_slot ON nav_items(slot, sort);
  `);
  _ready = true;
}




const KNOWN_PATHS = [
  '/', '/product/', '/case/', '/job/', '/download/', '/contact',
  '/contact/apply', '/contact/sample', '/contact/resume', '/contact/quote',
  '/doc/', '/stores/', '/cart/', '/checkout/',
];
const ANCHORS = ['/#why', '/#craft', '/#case', '/#about', '/#news', '/#cta'];


function checkHref(raw, isExternal) {
  const h = String(raw || '').trim();
  if (!h) return { ok: false, err: '链接不能空' };

  
  if (isExternal) {
    if (!/^https?:\/\//i.test(h)) return { ok: false, err: '外部链接要以 http:// 或 https:// 开头' };
    return { ok: true, href: h, external: 1 };
  }
  
  if (ANCHORS.includes(h)) return { ok: true, href: h, external: 0 };
  
  if (h.startsWith('/')) {
    if (/^\/\/|^\/[a-z]+:\/\//i.test(h)) return { ok: false, err: '站内链接不要写域名' };
    
    if (/(^|\/)\.\.(\/|$)/.test(h)) return { ok: false, err: '链接里不能有 ..（路径穿越）' };
    
    if (KNOWN_PATHS.some(k => (k === '/' ? h === '/' : h === k || h.startsWith(k)))) {
      return { ok: true, href: h, external: 0 };
    }
    
    if (/^\/[a-z0-9-]+\.html$/i.test(h)) return { ok: true, href: h, external: 0 };
    
    let pluginPaths = [];
    try {
      const P = require('./plugins');
      for (const m of P.manifests()) {
        for (const u of (Array.isArray(m.pages) ? m.pages : [])) pluginPaths.push(String(u));
      }
    } catch (e) { pluginPaths = []; }
    if (pluginPaths.includes(h)) return { ok: true, href: h, external: 0 };
    return { ok: false, err: '不认识的站内地址：' + h
      + '（可用：/product/ /case/ /job/ /download/ /contact，或 /地址.html，或 /#news）' };
  }
  
  return { ok: false, err: '链接要以 / 开头（比如 /product/），外链要先勾"外部网站"' };
}



function list(slot) {
  ensureSchema();
  const s = String(slot || 'corp:main');
  try {
    return ADB().open().prepare('SELECT * FROM nav_items WHERE slot=? ORDER BY sort, id').all(s)
      .map(r => ({
        ...r,
        on: Number(r.on_) ? 1 : 0,
        external: Number(r.external) ? 1 : 0,
        children: (() => { try { return JSON.parse(r.children || '[]'); } catch (e) { return []; } })(),
      }));
  } catch (e) { return []; }
}


function navFor(slot) {
  const all = list(slot);
  const on = all.filter(x => x.on);
  return on.length ? on : null;
}


function saveAll(slot, arr) {
  ensureSchema();
  const s = String(slot || 'corp:main');
  const items = Array.isArray(arr) ? arr : [];
  const d = ADB().open();
  try {
    d.exec('BEGIN');
    d.prepare('DELETE FROM nav_items WHERE slot=?').run(s);
    const ins = d.prepare('INSERT INTO nav_items (slot,k,label,href,sort,on_,external,children) VALUES (?,?,?,?,?,?,?,?)');
    items.forEach((x, i) => {
      const label = String(x.label || '').trim().slice(0, 20);
      if (!label) return;
      const chk = checkHref(x.href, x.external);
      if (!chk.ok) return;                    
      ins.run(s, String(x.k || ('n' + i)).slice(0, 30), label, chk.href, i,
        x.on === 0 || x.on === false ? 0 : 1, chk.external, '[]');
    });
    d.exec('COMMIT');
    return { ok: true, n: items.length };
  } catch (e) {
    try { d.exec('ROLLBACK'); } catch (e2) {  }
    return { ok: false, err: e && e.message };
  }
}

function add(slot, item) {
  const cur = list(slot).map(x => ({ k: x.k, label: x.label, href: x.href, on: x.on, external: x.external }));
  cur.push(item);
  return saveAll(slot, cur);
}

function remove(slot, id) {
  ensureSchema();
  try {
    ADB().open().prepare('DELETE FROM nav_items WHERE slot=? AND id=?').run(String(slot || 'corp:main'), Number(id) || 0);
    return { ok: true };
  } catch (e) { return { ok: false, err: e && e.message }; }
}


function move(slot, id, dir) {
  ensureSchema();
  const s = String(slot || 'corp:main');
  const all = list(s);
  const i = all.findIndex(x => x.id === Number(id));
  if (i < 0) return { ok: false, err: '找不到这一项' };
  const j = dir === 'up' ? i - 1 : i + 1;
  if (j < 0 || j >= all.length) return { ok: true, noop: 1 };
  const d = ADB().open();
  try {
    d.exec('BEGIN');
    const upd = d.prepare('UPDATE nav_items SET sort=? WHERE id=? AND slot=?');
    
    upd.run(j, all[i].id, s);
    upd.run(i, all[j].id, s);
    d.exec('COMMIT');
    return { ok: true };
  } catch (e) {
    try { d.exec('ROLLBACK'); } catch (e2) {}
    return { ok: false, err: e && e.message };
  }
}




function seedFromDefault(o) {
  ensureSchema();
  const s = 'corp:main';
  if (list(s).length) return { ok: true, n: 0, note: '已有导航，跳过' };
  const opt = o || {};
  const items = [
    { k: 'product', label: opt.product || '茶品', href: '/product/', on: 1 },
    { k: 'why', label: '源头', href: '/#why', on: 1 },
    { k: 'craft', label: '工艺', href: '/#craft', on: 1 },
    { k: 'case', label: '合作', href: '/#case', on: 1 },
    { k: 'about', label: '关于', href: '/#about', on: 1 },
    { k: 'news', label: '茶事', href: '/#news', on: 1 },
  ];
  if (String(opt.showJob || '') === '1') items.push({ k: 'job', label: opt.job || '招聘', href: '/job/', on: 1 });
  if (String(opt.showDownload || '') === '1') items.push({ k: 'download', label: opt.download || '下载', href: '/download/', on: 1 });
  const r = saveAll(s, items);
  return { ok: r.ok, n: items.length, err: r.err };
}

module.exports = {
  KNOWN_PATHS, ANCHORS,
  ensureSchema, checkHref,
  list, navFor, saveAll, add, remove, move, seedFromDefault,
};

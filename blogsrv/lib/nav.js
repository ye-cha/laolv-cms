'use strict';
/* ============================================================================
   导航项（2026-12-03 · B4）
   ----------------------------------------------------------------------------
   ★ 现状：七项导航写死在 lib/corp-views.js 的 defHead() 里，对应主题里
     几个锚点（/product/ /#why /#craft /#case /#about /#news）。
     客户只能改**名字**和开关（label_product / show_job），不能增删。
     想加一个"门店"或"商城"入口，只能改代码。

   ★ 这一层让导航变成数据：
       nav_items(slot, k, label, href, sort, on_, children)
     库里有数据就按库渲染；一条都没有就**完全走主题默认** ——
     这样老站不受影响，新站也能照常跑。

   ★★ 为什么不直接让客户"随便填 href"：
     填错的链接就是死链，客户不会知道自己填错了。所以 href 只接受三类：
       ① 本站已知路由（/product/ /case/ /contact …）
       ② 内容模型的 seg（由 content_models 提供）
       ③ 站内锚点（/#why）
     外链要显式标记 `external=1`（新窗口 + rel="noopener"）。
     校验在这里，渲染时不再判断。
   ========================================================================== */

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

/* ── href 合法性 ───────────────────────────────────────────────────────── */

/** 本站固定路由（与 corp-route 的匹配表一致，改一处要同步另一处） */
const KNOWN_PATHS = [
  '/', '/product/', '/case/', '/job/', '/download/', '/contact',
  '/contact/apply', '/contact/sample', '/contact/resume', '/contact/quote',
  '/doc/', '/stores/', '/cart/', '/checkout/',
];
const ANCHORS = ['/#why', '/#craft', '/#case', '/#about', '/#news', '/#cta'];

/**
 * 校验并规范化一个 href。
 * ★ 返回 { ok, href, external }，不 ok 时给原因 —— 后台要把原因显示给客户，
 *   而不是"保存失败"四个字。
 */
function checkHref(raw, isExternal) {
  const h = String(raw || '').trim();
  if (!h) return { ok: false, err: '链接不能空' };

  /* 外链：必须显式勾选，且必须以 http(s):// 开头 */
  if (isExternal) {
    if (!/^https?:\/\//i.test(h)) return { ok: false, err: '外部链接要以 http:// 或 https:// 开头' };
    return { ok: true, href: h, external: 1 };
  }
  /* 站内锚点 */
  if (ANCHORS.includes(h)) return { ok: true, href: h, external: 0 };
  /* 以 / 开头的站内路径：允许前缀匹配（/product/ 与 /product/xxx.html 都行） */
  if (h.startsWith('/')) {
    if (/^\/\/|^\/[a-z]+:\/\//i.test(h)) return { ok: false, err: '站内链接不要写域名' };
    /* ★★ 先挡路径穿越（2026-12-11，P1-5 闸门抓出来的）：
       `/x/../etc` 这类地址会被浏览器规范化成 `/etc` —— 而白名单里没有 /etc，
       于是"校验通过、点进去 404"，甚至可能绕过前缀规则。含 `..` 的一律拒。 */
    if (/(^|\/)\.\.(\/|$)/.test(h)) return { ok: false, err: '链接里不能有 ..（路径穿越）' };
    /* ★★ `'/'` 只许**精确**等于，不许当前缀（闸门抓出来的第二个）：
       原来 KNOWN_PATHS 里有 `'/'`，而判据是 `h.startsWith(k)` ——
       于是**任何**以 / 开头的地址都通过校验。白名单等于没有。
       `/product/` 这类带尾斜杠的才允许前缀匹配（/product/xxx.html）。 */
    if (KNOWN_PATHS.some(k => (k === '/' ? h === '/' : h === k || h.startsWith(k)))) {
      return { ok: true, href: h, external: 0 };
    }
    /* 内容页：/<slug>.html */
    if (/^\/[a-z0-9-]+\.html$/i.test(h)) return { ok: true, href: h, external: 0 };
    /* ★ 插件页（/stores/ 这类）：插件的 manifest 里可以声明自己的前台地址，
       只要它在**已安装插件**的 pages 列表里就放行（2026-12-03）。
       写死 KNOWN_PATHS 会让"给插件加导航"永远失败 ——
       而插件的地址是发版时才定的，不该在导航里留一份拷贝。 */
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
  /* ★ 不再"没写开头就自动补 /"（2026-12-03 闸门抓到）：
     原来 `product` 会被补成 `/product` 然后放行 —— 而真地址是 `/product/`，
     差一个斜杠就是 404。客户填了 product，前台点进去打不开，
     他还以为是我们没做这个栏目。
     ⇒ 一律要求写完整路径。宁可在保存时说清楚，也不要放行一个必然 404 的链接。 */
  return { ok: false, err: '链接要以 / 开头（比如 /product/），外链要先勾"外部网站"' };
}

/* ── 读写 ──────────────────────────────────────────────────────────────── */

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

/**
 * 取"要渲染的导航"。
 * ★★ 库里没有 → 返回 null，调用方走主题默认。
 *   这一点很重要：老站升级上来不能突然出现一套空导航。
 */
function navFor(slot) {
  const all = list(slot);
  const on = all.filter(x => x.on);
  return on.length ? on : null;
}

/** 整组覆盖保存（顺序就是传入数组顺序） */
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
      if (!chk.ok) return;                    // 不合法的整条跳过，不让它进库
      ins.run(s, String(x.k || ('n' + i)).slice(0, 30), label, chk.href, i,
        x.on === 0 || x.on === false ? 0 : 1, chk.external, '[]');
    });
    d.exec('COMMIT');
    return { ok: true, n: items.length };
  } catch (e) {
    try { d.exec('ROLLBACK'); } catch (e2) { /* 已在外 */ }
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

/**
 * 上移/下移一项。
 *
 * ★★ 为什么不用 saveAll 整组重写（2026-12-11，P1-5 闸门抓出来的）：
 *    原来这里是 `saveAll(调换后的数组)`，而 saveAll 是 DELETE 整槽 + 逐行 INSERT ——
 *    **所有 id 都会变**。后台每行按钮里带的 `id` 是上一次渲染时读到的，
 *    于是"点一次上移，再点删除就删不掉了（id 已失效）"，
 *    而且并发编辑时两个人的操作会互相覆盖。
 *    ⇒ 只交换这两行的 sort，其它行一个字节都不动。
 */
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
    /* 用下标当 sort 基准：列表本来就是 ORDER BY sort,id，
       交换两行的 sort 即可，不必重排整槽。 */
    upd.run(j, all[i].id, s);
    upd.run(i, all[j].id, s);
    d.exec('COMMIT');
    return { ok: true };
  } catch (e) {
    try { d.exec('ROLLBACK'); } catch (e2) {}
    return { ok: false, err: e && e.message };
  }
}

/* ── 迁移：把主题默认的七项灌一次 ─────────────────────────────────────── */

/**
 * 首次迁移：把主题默认导航写进库，之后客户就能增删了。
 * ★ 只在表里**一条都没有**时灌，且必须和主题默认完全一致 ——
 *   灌一份不一样的，客户会看到"升级完导航变了"。
 */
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

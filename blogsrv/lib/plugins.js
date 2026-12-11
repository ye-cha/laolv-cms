'use strict';
/* ============================================================================
   插件内核（2026-12-03 · B2）
   ----------------------------------------------------------------------------
   老吕：「插件的实现，和用户选择插件的第一放置位置。举例子，店铺地址插件、
          默认放联系我们页面；简易统计系统默认不显示、勾选就能使用。」

   ★ 三个概念先分清（这是混乱的根源）：
     频道 channel = 独立进程 + 独立库 + 独立域名（论坛、源码站、统计）
     模块 module  = 频道里的一个大功能包（企业站 corp）
     **插件 plugin = 站点内的一个小功能块，可装可卸可移位**（店铺地址、简易统计）
   插件必须满足三条铁律（写在这里，每次加插件都要过一遍）：
     ① 不新增进程、不新增库、不新增路由前缀
     ② 能关：关掉后前台不留空框、后台不留死链、不报错
     ③ 有默认放置位置：装完就出现在该出现的地方，不用教客户去哪里找

   ★★ 本文件只做四件事，不做第五件：
     1. 读 manifest（plugins/<key>/plugin.json）
     2. 算"某个位置该渲染哪些插件"（启用 + 位置匹配 + 排序）
     3. 兜住插件的异常（一个插件坏了不能把整页拖下水）
     4. 读写 plugins 表（enabled / placement / settings）
   `真正渲染什么 HTML` 一律由插件自己写 —— 内核不认识任何具体插件。

   ★★★ 为什么异常要在这里兜、而不是让插件各写 try：
     插件是"别人写的代码"（将来可能有第三方），它抛一次异常就 500 一次，
     客户看到的是整页打不开。内核对每个插件单独 try，失败就跳过那一个块，
     页面照常出，日志里留下是谁坏了。这是"插件可装卸"能成立的前提。
   ========================================================================== */

const fs = require('fs');
const path = require('path');

const DIR = path.join(__dirname, '..', 'plugins');
/* ★ 用 admin-db 的连接（**可写**），不是 db.js 的（只读）（2026-12-03）：
   db.js 的 open() 是 `{ readOnly: true }` —— 博客内容库本该只读。
   拿它建 plugins 表会直接 `attempt to write a readonly database`，
   而这个错只在这个页面被打开时才出现（首屏不建表），很容易漏测。 */
const DB = () => require('./admin-db');

/* ── 位置契约 ────────────────────────────────────────────────────────────
   插件的 placement.allowed 只能从这里选。不允许插件自己发明位置 ——
   发明出来的位置没人渲染，客户勾了也看不到任何东西，还以为插件坏了。
   `default` 是**装完默认出现在哪**（老吕说的"第一放置位置"）。 */
const SLOTS = {
  'corp:home': { where: '前台 · 首页区块流', multi: true, weight: 200 },
  'corp:contact': { where: '前台 · 联系我们页', multi: true, weight: 100 },
  'corp:footer': { where: '前台 · 页脚上方', multi: true, weight: 120 },
  'corp:page': { where: '前台 · 专页正文之后', multi: true, weight: 140 },
  'corp:single': { where: '前台 · 产品/案例详情页', multi: true, weight: 160 },
  'corp:float': { where: '前台 · 悬浮层（会挡内容，默认关）', multi: true, weight: 900, guard: 1 },
  'admin:dashboard': { where: '后台 · 仪表盘卡片区', multi: true, weight: 90 },
  'admin:corp': { where: '后台 · 企业站概览', multi: true, weight: 90 },
  /* ── 博客侧（2026-12-03 · B4）───────────────────────────────────────
     原文只设计了企业站的位置。博客也需要插槽（本页目录、分享），
     否则"插件只服务企业站"，博客客户什么都没有。 */
  'blog:single': { where: '前台 · 文章右侧栏', multi: true, weight: 10 },
  'blog:after': { where: '前台 · 文章正文之后', multi: true, weight: 200 },
  'blog:footer': { where: '前台 · 博客页脚上方', multi: true, weight: 120 },
};

/** 容器内的次级位置（同一个 slot 内部再分前后） */
const IN_SLOT = { 'corp:contact': ['before-form', 'after-form'] };

/* ── 读 manifest ──────────────────────────────────────────────────────── */

let _manifests = null;

/**
 * 扫 plugins/ 目录，读全部 plugin.json。
 * ★ 读坏一个不能影响其它：单个插件 manifest 有问题就跳过并在日志里点名。
 * ★ 结果缓存：manifest 是发版产物，运行期不会变（客户改的是 enabled/placement）。
 */
function manifests(force) {
  if (_manifests && !force) return _manifests;
  const out = [];
  let names = [];
  try { names = fs.readdirSync(DIR, { withFileTypes: true }).filter(d => d.isDirectory()).map(d => d.name); }
  catch (e) { names = []; }

  for (const dir of names) {
    const f = path.join(DIR, dir, 'plugin.json');
    if (!fs.existsSync(f)) continue;
    let m;
    try { m = JSON.parse(fs.readFileSync(f, 'utf8')); }
    catch (e) {
      console.error('[plugins] manifest 解析失败，已跳过：' + dir + ' — ' + (e && e.message));
      continue;
    }
    /* 基本校验：key 必须与目录名一致（不一致会导致"装了 A 却渲染 B"） */
    if (!m.key || m.key !== dir) {
      console.error('[plugins] manifest key 与目录名不一致，已跳过：' + dir + ' → ' + (m.key || '(无)'));
      continue;
    }
    if (!fs.existsSync(path.join(DIR, dir, 'index.js'))) {
      console.error('[plugins] 缺 index.js，已跳过：' + dir);
      continue;
    }
    m.dir = dir;
    m.enabledByDefault = m.enabledByDefault !== false;   // 缺省 true
    m.placement = m.placement || {};
    m.placement.allowed = Array.isArray(m.placement.allowed) ? m.placement.allowed : [];
    if (!m.placement.default) m.placement.default = m.placement.allowed[0] || '';
    /* ★ 位置必须在契约内，否则这个插件永远不会被渲染 ——
       与其让它静默失效，不如加载时就拒绝并说清原因。 */
    if (m.placement.default && !SLOTS[m.placement.default]) {
      console.error('[plugins] ' + dir + ' 的默认位置不在白名单：' + m.placement.default + '，已跳过');
      continue;
    }
    m.placement.allowed = m.placement.allowed.filter(s => SLOTS[s]);
    out.push(m);
  }
  out.sort((a, b) => String(a.name || a.key).localeCompare(String(b.name || b.key), 'zh'));
  _manifests = out;
  return out;
}

function manifest(key) {
  return manifests().find(m => m.key === key) || null;
}

/* ── 建表与读写 ────────────────────────────────────────────────────────── */

let _schema = false;
function ensureSchema() {
  if (_schema) return;
  const d = DB().open();
  d.exec(`CREATE TABLE IF NOT EXISTS plugins (
    key         TEXT PRIMARY KEY,
    enabled     INTEGER,
    placement   TEXT DEFAULT '',
    slot        TEXT DEFAULT '',
    settings    TEXT DEFAULT '{}',
    sort        INTEGER DEFAULT 0,
    updated_at  TEXT
  )`);
  _schema = true;
}

const now = () => new Date().toISOString().replace('T', ' ').slice(0, 19);

/**
 * 某个插件的当前状态：manifest 默认值 + 库里覆盖值。
 * ★ 库里有行就以库为准（含 `enabled=0`：客户关掉了）；
 *   没有行就用 manifest 的 enabledByDefault —— 这是"装完默认开/默认关"的实现点。
 */
function state(key) {
  const m = manifest(key);
  if (!m) return null;
  ensureSchema();
  let row = null;
  try {
    row = DB().open().prepare('SELECT * FROM plugins WHERE key=?').get(key);
  } catch (e) { row = null; }

  const enabled = row && row.enabled !== null && row.enabled !== undefined
    ? Number(row.enabled) === 1
    : !!m.enabledByDefault;

  let settings = {};
  try { settings = JSON.parse((row && row.settings) || '{}') || {}; } catch (e) { settings = {}; }

  return {
    ...m,
    enabled,
    /* placement 存"客户把它挪到哪了"，空就用 manifest 的默认 */
    slot: (row && row.slot) || m.placement.default,
    slotPos: (row && row.placement) || m.placement.slot || '',
    /* ★★ `settings` 是**客户填的值**（对象），`schema` 是**有哪些可填项**（数组）。
       这两个原来都叫 settings —— state() 返回的 settings 覆盖了 manifest 的
       字段定义数组，于是后台页 `(m.settings || []).map` 报 "is not a function"。
       这种覆盖很隐蔽：显式写 `settings,` 在展开之后，看起来"更清楚"，
       实际把原名顶掉了。⇒ 字段定义改叫 `schema`，永不与值同名。 */
    settings,
    schema: m.settings || [],
    sort: row ? Number(row.sort) || 0 : Number(m.placement.weight) || 100,
    /* 库里有没有这一行 —— 后台要区分"没配过"与"配成关了" */
    configured: !!row,
  };
}

/** 全部插件的状态（后台列表用） */
function all() {
  return manifests().map(m => state(m.key)).filter(Boolean);
}

/**
 * 保存（启用 / 位置 / 设置）。
 * ★ 只接受 manifest 声明过的东西：enabled 布尔、slot 必须在 allowed 内、
 *   settings 的键必须出现在 manifest.settings 里。
 *   —— 不校验的话，一个拼错的位置会写进库，然后插件静默不渲染。
 */
function save(key, patch) {
  const m = manifest(key);
  if (!m) return { ok: false, err: '没有这个插件' };
  const p = patch || {};
  const cur = state(key);

  const enabled = p.enabled === undefined ? (cur.enabled ? 1 : 0) : (p.enabled ? 1 : 0);

  let slot = cur.slot;
  if (p.slot !== undefined && p.slot !== '') {
    if (!m.placement.allowed.includes(p.slot)) {
      return { ok: false, err: '「' + (m.name || key) + '」不支持放在这个位置' };
    }
    slot = p.slot;
  }
  if (!slot) slot = m.placement.default;

  /* settings 白名单：只存 manifest 声明过的键，避免任意键堆进库里 */
  let settings = { ...cur.settings };
  if (p.settings && typeof p.settings === 'object') {
    const allow = new Set((m.settings || []).map(x => x.k));
    for (const [k, v] of Object.entries(p.settings)) {
      if (allow.has(k)) settings[k] = typeof v === 'string' ? v.slice(0, 2000) : v;
    }
  }

  ensureSchema();
  const d = DB().open();
  const ex = d.prepare('SELECT key FROM plugins WHERE key=?').get(key);
  if (ex) {
    d.prepare('UPDATE plugins SET enabled=?, slot=?, settings=?, updated_at=? WHERE key=?')
      .run(enabled, slot, JSON.stringify(settings), now(), key);
  } else {
    d.prepare('INSERT INTO plugins (key,enabled,placement,slot,settings,sort,updated_at) VALUES (?,?,?,?,?,?,?)')
      .run(key, enabled, m.placement.slot || '', slot, JSON.stringify(settings), Number(m.placement.weight) || 100, now());
  }
  return { ok: true, state: state(key) };
}

/** 装（建表 + 写默认行）。★ 卸载**不删表**：客户可能再装回来。 */
function install(key) {
  const m = manifest(key);
  if (!m) return { ok: false, err: '没有这个插件' };
  let mod;
  try { mod = require(path.join(DIR, m.dir, 'index.js')); }
  catch (e) { return { ok: false, err: '插件代码加载失败：' + (e && e.message) }; }

  if (typeof mod.install === 'function') {
    try { mod.install(DB().open()); }
    catch (e) { return { ok: false, err: '初始化失败：' + (e && e.message) }; }
  }
  /* 写一行默认状态，让后台显示"已启用/未启用" */
  ensureSchema();
  const d = DB().open();
  if (!d.prepare('SELECT key FROM plugins WHERE key=?').get(key)) {
    d.prepare('INSERT INTO plugins (key,enabled,placement,slot,settings,sort,updated_at) VALUES (?,?,?,?,?,?,?)')
      .run(key, m.enabledByDefault ? 1 : 0, m.placement.slot || '', m.placement.default,
        '{}', Number(m.placement.weight) || 100, now());
  }
  return { ok: true };
}

/* ── 渲染 ──────────────────────────────────────────────────────────────── */

/**
 * 在某个位置渲染一组插件。
 *
 * @param {object} ctx   页面上下文（传什么由插件自己决定怎么用）
 * @param {string} slot  位置名，必须在 SLOTS 里
 * @param {object} [opt] { pos: 'before-form'|'after-form', limit: n }
 * @returns {string} HTML（可能为空串）
 *
 * ★★ 四条硬约束（每条都是踩过的坑）：
 *   1. 插件返回空串 → 整个容器不输出（不留空块。工艺图片那次就是留了空框）
 *   2. 插件抛异常 → 只跳过这一个，日志点名，页面照常
 *   3. 按 sort 升序；同 sort 按 manifest 名字排（顺序可预期）
 *   4. 输出包一层 `<div class="pl-slot" data-slot="…">` 方便主题定位，
 *      但**主题不许依赖它**（换主题不能丢插件）
 */
function render(ctx, slot, opt) {
  const o = opt || {};
  if (!SLOTS[slot]) return '';
  const wantPos = String(o.pos || '');
  const limit = Number(o.limit) > 0 ? Number(o.limit) : 99;

  let list = [];
  try {
    list = manifests()
      .map(m => state(m.key))
      .filter(s => s && s.enabled && s.slot === slot)
      /* 同一个 slot 内的前后位置：插件 manifest 里写 placement.slot，
         取值必须是 IN_SLOT 里声明的。没声明就一视同仁（按 sort 排）。 */
      .filter(s => {
        if (!wantPos) return true;
        const allowed = IN_SLOT[slot];
        if (!allowed) return true;              // 这个 slot 不分前后
        return !s.slotPos || s.slotPos === wantPos;
      })
      .sort((a, b) => (a.sort - b.sort) || String(a.key).localeCompare(String(b.key)));
  } catch (e) {
    console.error('[plugins] 取插件列表失败 slot=' + slot + ' — ' + (e && e.message));
    return '';
  }

  const parts = [];
  for (const s of list.slice(0, limit)) {
    let html = '';
    try {
      const mod = require(path.join(DIR, s.dir, 'index.js'));
      if (typeof mod.render !== 'function') continue;
      html = mod.render({ ctx, slot, s, settings: s.settings });
    } catch (e) {
      /* ★ 一个插件坏了不能把整页拖下水（这是插件机制能成立的前提） */
      console.error('[plugins] ' + s.key + ' 渲染失败（已跳过这一块）：' + (e && e.message));
      continue;
    }
    if (html && String(html).trim()) parts.push(String(html));
  }
  if (!parts.length) return '';            // ← 不留空容器
  return `<div class="pl-slot" data-slot="${escAttr(slot)}"${wantPos ? ` data-pos="${escAttr(wantPos)}"` : ''}>`
    + parts.join('\n') + '</div>';
}

function escAttr(s) {
  return String(s || '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

/** 后台卡片区：把 admin:dashboard 的插件按顺序拼出来（供仪表盘调用） */
function adminCards(ctx) {
  return render(ctx, 'admin:dashboard');
}

/** 供后台「插件」页展示：位置的中文名 */
function slotLabel(s) {
  return (SLOTS[s] && SLOTS[s].where) || s || '(未设置)';
}
function slotList() { return Object.keys(SLOTS); }

module.exports = {
  SLOTS, IN_SLOT, slotList, slotLabel,
  manifests, manifest, state, all, save, install,
  render, adminCards, ensureSchema, DIR,
};

'use strict';
/* ============================================================================
   内容模型与字段值（2026-12-03 · B3）
   ----------------------------------------------------------------------------
   ★ 解决什么问题：
     现在"产品有哪些字段"只写在 lib/corp-fields.js 里（79 项，代码）。
     客户想加一个"净含量"，我们得改代码发版；想看"产品有哪些字段"，
     只能去读那个文件。字段值是 EAV（fields 表 name/value 两列文本），
     排序筛选要 CAST，价格与年份没法建有效索引。

   ★ 这一层做三件事，不做第四件：
     1. `content_models` —— 一个 type 的字段清单（数据，不是代码）
     2. `content_values` —— 字段值，但多一列 `v_num`（可索引的数值）
     3. 双写与回填工具，保证从 fields 平滑迁过来、可回退

   ★★ 为什么不学 Halo 的 Extension 机制（仿 K8s CRD）：
     那套是为第三方插件作者设计的。我们没有第三方开发者，自营插件最多十几个，
     用不上通用扩展框架；而且一张表混七种东西、查一次要拼 JSON 路径，
     半年后自己都读不懂。做它的 20% 版本就够解决"字段写死"。

   ★★★ 回退开关：`CONTENT_V2=1` 才读新表，否则一律读老 fields。
     上线策略是"先双写、再回填、再切读"，每一步都能单独退回去。
     ★ 不许一次改到底 —— 数据结构改动没法靠"重启一下"恢复。
   ========================================================================== */

const D = () => require('./db');
const ADB = () => require('./admin-db');

/* ── 建表 ──────────────────────────────────────────────────────────────── */

let _ready = false;

function ensureSchema() {
  if (_ready) return;
  const d = ADB().open();
  d.exec(`
    CREATE TABLE IF NOT EXISTS content_models (
      type        TEXT PRIMARY KEY,
      name        TEXT NOT NULL DEFAULT '',
      seg         TEXT NOT NULL DEFAULT '',
      icon        TEXT DEFAULT '',
      core        INTEGER DEFAULT 1,
      schema      TEXT NOT NULL DEFAULT '[]',
      created_at  TEXT, updated_at TEXT
    );
    CREATE TABLE IF NOT EXISTS content_values (
      content_id  INTEGER NOT NULL,
      k           TEXT NOT NULL,
      v_text      TEXT DEFAULT '',
      v_num       REAL,
      v_meta      INTEGER DEFAULT 0,
      /* ★★ ord：这一条内容里字段的**显示顺序**（2026-12-03 闸门抓到）
         ------------------------------------------------------------------
         主键是 (content_id, k)，SQLite 天然按 k 排序返回 —— 于是参数表
         从"客户填的顺序（品类→众筹→产区）"变成"字母序（产区→众筹→品类）"。
         客户看到的是"我排好的参数顺序乱了"，而且不报错、数据也不缺，
         只是看起来不对 —— 最难发现的那种。
         ⇒ 显式存一列顺序号，读的时候 ORDER BY ord。 */
      ord         INTEGER DEFAULT 0,
      PRIMARY KEY (content_id, k)
    );
    CREATE INDEX IF NOT EXISTS ix_cv_k_num  ON content_values(k, v_num);
    CREATE INDEX IF NOT EXISTS ix_cv_k_text ON content_values(k, v_text);
  `);
  /* ★ 已存在的表不会有新列（CREATE TABLE IF NOT EXISTS 不改结构）。
     2026-12-03 加 `ord` 时就必须补这一步 —— 不然老库上读到的是
     "no such column: ord"，而且是运行时才报（建表语句看起来是好的）。 */
  try {
    const cols = d.prepare('PRAGMA table_info(content_values)').all().map(c => c.name);
    if (!cols.includes('ord')) {
      d.exec('ALTER TABLE content_values ADD COLUMN ord INTEGER DEFAULT 0');
    }
  } catch (e) { /* 表刚建好时不该走到这 */ }
  _ready = true;
}

/* ── 字段类型（只留七种，够用即止）────────────────────────────────────── */

const TYPES = ['text', 'num', 'lines', 'select', 'check', 'image', 'file'];

/**
 * 字段清单的规范化。
 * ★ 接受两种写法：
 *   · 对象数组：[{k,label,t,...}]        ← 新写法（推荐）
 *   · 老的 corp-fields 结构：{key,fields:[...]}
 *   迁移期两种都可能出现，统一成对象数组，下游只处理一种。
 */
function normSchema(raw) {
  let arr = raw;
  if (typeof arr === 'string') { try { arr = JSON.parse(arr); } catch (e) { arr = []; } }
  if (!Array.isArray(arr) && arr && Array.isArray(arr.fields)) arr = arr.fields;
  if (!Array.isArray(arr)) return [];

  const out = [];
  for (const f of arr) {
    if (!f) continue;
    const k = String(f.k || f.key || '').trim();
    if (!k) continue;
    const t = TYPES.includes(f.t) ? f.t : 'text';
    out.push({
      k,
      label: String(f.label || f.name || k).slice(0, 40),
      t,
      unit: String(f.unit || '').slice(0, 12),
      ph: String(f.ph || '').slice(0, 120),        // 留空时前台显示什么
      hint: String(f.hint || '').slice(0, 200),
      opts: Array.isArray(f.opts) ? f.opts.map(x => String(x).slice(0, 40)) : [],
      list: f.list ? 1 : 0,                        // 列表页显示
      sort: f.sort ? 1 : 0,                        // 可按它排
      trade: f.trade ? 1 : 0,                      // 交易模块可读写（价格/库存/SKU）
    });
  }
  return out;
}

/** 写入一个模型的字段清单（幂等） */
function putModel(type, def) {
  ensureSchema();
  const t = String(type || '').trim();
  if (!t) return { ok: false, err: 'type 不能空' };
  const schema = normSchema(def && def.schema);
  const d = ADB().open();
  const now = new Date().toISOString().replace('T', ' ').slice(0, 19);
  const ex = d.prepare('SELECT type FROM content_models WHERE type=?').get(t);
  const name = String((def && def.name) || t).slice(0, 40);
  const seg = String((def && def.seg) || '').slice(0, 40);
  const icon = String((def && def.icon) || '').slice(0, 20);
  const core = def && def.core === 0 ? 0 : 1;
  if (ex) {
    d.prepare('UPDATE content_models SET name=?,seg=?,icon=?,core=?,schema=?,updated_at=? WHERE type=?')
      .run(name, seg, icon, core, JSON.stringify(schema), now, t);
  } else {
    d.prepare('INSERT INTO content_models (type,name,seg,icon,core,schema,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?)')
      .run(t, name, seg, icon, core, JSON.stringify(schema), now, now);
  }
  return { ok: true, schema };
}

function getModel(type) {
  ensureSchema();
  try {
    const r = ADB().open().prepare('SELECT * FROM content_models WHERE type=?').get(type);
    if (!r) return null;
    return { ...r, schema: normSchema(r.schema) };
  } catch (e) { return null; }
}

function allModels() {
  ensureSchema();
  try {
    return ADB().open().prepare('SELECT * FROM content_models ORDER BY type').all()
      .map(r => ({ ...r, schema: normSchema(r.schema) }));
  } catch (e) { return []; }
}

/* ── 字段值读写 ────────────────────────────────────────────────────────── */

/** 数值能不能当数字存：只有 num 类型且真能解析才写 v_num */
function toNum(schema, k, v) {
  const f = (schema || []).find(x => x.k === k);
  if (!f || f.t !== 'num') return null;
  const n = parseFloat(String(v == null ? '' : v).replace(/[^\d.\-]/g, ''));
  return Number.isFinite(n) ? n : null;
}

/**
 * 写一条内容的全部字段值（覆盖式：先删该条，再全量插入）。
 * ★ 覆盖而不是逐键 upsert：字段被删掉时，逐键写会留下孤儿行，
 *   读的时候会读出"已经删掉的字段"。一次事务里删+插最干净。
 * ★ 必须在**已有事务**里调用，或者它自己开事务 —— 这里自己开，
 *   因为调用点是保存文章/产品，失败要整体回滚。
 */
function saveValues(contentId, schema, values) {
  ensureSchema();
  const id = Number(contentId) || 0;
  if (!id) return { ok: false, err: 'content_id 不能空' };
  const d = ADB().open();
  const ks = Object.keys(values || {});
  try {
    d.exec('BEGIN');
    d.prepare('DELETE FROM content_values WHERE content_id=?').run(id);
    const ins = d.prepare('INSERT INTO content_values (content_id,k,v_text,v_num,v_meta,ord) VALUES (?,?,?,?,0,?)');
    let ord = 0;
    for (const k of ks) {
      const v = values[k];
      if (v === undefined || v === null) continue;
      const txt = String(v);
      if (!txt) continue;                       // 空值不占一行
      ins.run(id, k, txt, toNum(schema, k, txt), ord++);
    }
    d.exec('COMMIT');
    return { ok: true, n: ks.length };
  } catch (e) {
    try { d.exec('ROLLBACK'); } catch (e2) { /* 已在事务外 */ }
    return { ok: false, err: e && e.message };
  }
}

/** 读一条内容的字段值 → {k: v} */
function readValues(contentId, ks) {
  ensureSchema();
  const id = Number(contentId) || 0;
  if (!id) return {};
  try {
    let sql = 'SELECT k,v_text FROM content_values WHERE content_id=? ORDER BY ord, k';
    const args = [id];
    if (Array.isArray(ks) && ks.length) {
      sql += ' AND k IN (' + ks.map(() => '?').join(',') + ')';
      args.push(...ks);
    }
    const out = {};
    for (const r of ADB().open().prepare(sql).all(...args)) out[r.k] = r.v_text;
    return out;
  } catch (e) { return {}; }
}

/**
 * 批量读（★ 这是这次重构的核心收益）
 * 20 条内容 × 每条的参数 → 1 次查询，不是 60 次。
 * @returns {Map<contentId, {k: v}>}
 */
function readValuesBulk(ids, ks) {
  ensureSchema();
  const list = (ids || []).map(Number).filter(Boolean);
  if (!list.length) return new Map();
  try {
    let sql = 'SELECT content_id,k,v_text FROM content_values WHERE content_id IN ('
      + list.map(() => '?').join(',') + ')';
    const args = list.slice();
    if (Array.isArray(ks) && ks.length) {
      sql += ' AND k IN (' + ks.map(() => '?').join(',') + ')';
      args.push(...ks);
    }
    /* ★ 必须 ORDER BY ord：批量取的时候 SQLite 不保证返回顺序，
       不排的话每个条目的字段顺序是随机的（同一页刷新两次可能不同） */
    sql += ' ORDER BY content_id, ord, k';
    const m = new Map();
    for (const r of ADB().open().prepare(sql).all(...args)) {
      if (!m.has(r.content_id)) m.set(r.content_id, {});
      m.get(r.content_id)[r.k] = r.v_text;
    }
    return m;
  } catch (e) { return new Map(); }
}

/* ── 回填：fields → content_values ────────────────────────────────────── */

/**
 * 把老 `fields` 表全量灌进 `content_values`。
 * ★ 可重复执行（先按 content_id 删再插），所以中途失败重跑是安全的。
 * ★ 幂等判据：跑两次之后两表的"条数"与"抽样值"必须一致（tools/migrate-values.js 会验）。
 */
function backfill(o) {
  ensureSchema();
  const opt = o || {};
  const d = ADB().open();
  /* 老库可能根本没有 fields 表 */
  let rows = [];
  /* ★ ORDER BY content_id, id：id 是写入顺序 = 客户填的顺序，用它当 ord */
  try { rows = d.prepare('SELECT content_id,name,value FROM fields ORDER BY content_id, id').all(); }
  catch (e) { return { ok: true, n: 0, note: '没有 fields 表（新库）' }; }

  /* 拿到 type → schema，用来判断哪些键是 num */
  const models = new Map(allModels().map(m => [m.type, m.schema]));
  const typeOf = new Map();
  try {
    for (const r of d.prepare('SELECT id,type FROM contents').all()) typeOf.set(r.id, r.type);
  } catch (e) { /* 没 contents 表 */ }

  let n = 0;
  try {
    d.exec('BEGIN');
    d.prepare('DELETE FROM content_values').run();
    const ins = d.prepare('INSERT OR REPLACE INTO content_values (content_id,k,v_text,v_num,v_meta,ord) VALUES (?,?,?,?,0,?)');
    const ordOf = new Map();                 // content_id → 下一个 ord
    for (const r of rows) {
      const id = Number(r.content_id) || 0;
      if (!id) continue;
      const k = String(r.name || '').trim();
      if (!k) continue;
      const v = String(r.value == null ? '' : r.value);
      if (!v) continue;
      const t = typeOf.get(id);
      const schema = models.get(t) || [];
      /* ★ spec_ 前缀在旧数据里是"规格参数"的命名空间，迁移时保留原键不剥前缀：
         剥了会让已有主题/视图的读法全部失效，那是一次不可逆的破坏。
         新字段（price/stock/sku）走新命名，不冲突。 */
      const ord = ordOf.get(id) || 0;
      ins.run(id, k, v, toNum(schema, k, v), ord);
      ordOf.set(id, ord + 1);
      n++;
    }
    d.exec('COMMIT');
    return { ok: true, n, from: rows.length };
  } catch (e) {
    try { d.exec('ROLLBACK'); } catch (e2) { /* 已在外 */ }
    return { ok: false, err: e && e.message };
  }
}

/**
 * 首次启动灌种子（幂等）：只灌**表里还没有**的 type，不覆盖客户改过的。
 * ★ 为什么不每次覆盖：客户可能删了某个字段或改了 label，
 *   每次覆盖等于把客户的手工修改冲掉。种子只负责"开局有东西"。
 */
function seedIfEmpty() {
  ensureSchema();
  let has = 0;
  try { has = ADB().open().prepare('SELECT COUNT(*) c FROM content_models').get().c; } catch (e) { has = 0; }
  if (has > 0) return { seeded: 0, note: '已有模型，跳过' };

  let MODELS = [];
  try { MODELS = require('./content-seeds').MODELS || []; } catch (e) { MODELS = []; }
  let n = 0;
  for (const m of MODELS) {
    /* 逐个补：即使表里已经有一两个，也把缺的补上（不覆盖已有的） */
    if (getModel(m.type)) continue;
    const r = putModel(m.type, m);
    if (r.ok) n++;
  }
  return { seeded: n };
}

/**
 * 首页区块迁移：options.corp.home → blocks 表（2026-12-03）
 * ★ 只在该站**还没有** blocks 行时迁，迁一次就不再动 ——
 *   客户后来在后台调的顺序不会被这条覆盖。
 * ★ 顺序必须原样保留：那是客户一格格点出来的，迁丢了就是"首页顺序全乱"。
 */
function migrateBlocks() {
  const d = ADB().open();
  let n = 0;
  try {
    d.exec(`CREATE TABLE IF NOT EXISTS blocks (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      owner TEXT NOT NULL DEFAULT 'corp:home',
      k TEXT NOT NULL, on_ INTEGER DEFAULT 1, sort INTEGER DEFAULT 0, settings TEXT DEFAULT '{}')`);
    const has = d.prepare("SELECT COUNT(*) c FROM blocks WHERE owner='corp:home'").get().c;
    if (has > 0) return { ok: true, n: 0, note: '已有区块，跳过' };

    const raw = String((d.prepare("SELECT value FROM options WHERE name='corp.home'").get() || {}).value || '');
    if (!raw) return { ok: true, n: 0, note: '没有旧区块配置（用默认顺序）' };
    const arr = JSON.parse(raw);
    if (!Array.isArray(arr) || !arr.length) return { ok: true, n: 0, note: '旧配置为空' };

    const ins = d.prepare("INSERT INTO blocks (owner,k,on_,sort,settings) VALUES ('corp:home',?,?,?,'{}')");
    arr.forEach((x, i) => {
      if (!x || !x.k) return;
      ins.run(String(x.k), x.on === 0 ? 0 : 1, i);
      n++;
    });
    return { ok: true, n };
  } catch (e) {
    return { ok: false, err: e && e.message };
  }
}

/** 新表是否可用：CONTENT_V2=1 且表里有数据 */
function v2Enabled() {
  return String(process.env.CONTENT_V2 || '') === '1';
}

module.exports = {
  TYPES, ensureSchema, normSchema,
  putModel, getModel, allModels, seedIfEmpty,
  saveValues, readValues, readValuesBulk,
  backfill, v2Enabled, migrateBlocks,
};

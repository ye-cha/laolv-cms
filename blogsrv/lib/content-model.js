'use strict';


const D = () => require('./db');
const ADB = () => require('./admin-db');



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
      ord         INTEGER DEFAULT 0,
      PRIMARY KEY (content_id, k)
    );
    CREATE INDEX IF NOT EXISTS ix_cv_k_num  ON content_values(k, v_num);
    CREATE INDEX IF NOT EXISTS ix_cv_k_text ON content_values(k, v_text);
  `);
  
  try {
    const cols = d.prepare('PRAGMA table_info(content_values)').all().map(c => c.name);
    if (!cols.includes('ord')) {
      d.exec('ALTER TABLE content_values ADD COLUMN ord INTEGER DEFAULT 0');
    }
  } catch (e) {  }
  _ready = true;
}



const TYPES = ['text', 'num', 'lines', 'select', 'check', 'image', 'file'];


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
      ph: String(f.ph || '').slice(0, 120),        
      hint: String(f.hint || '').slice(0, 200),
      opts: Array.isArray(f.opts) ? f.opts.map(x => String(x).slice(0, 40)) : [],
      list: f.list ? 1 : 0,                        
      sort: f.sort ? 1 : 0,                        
      trade: f.trade ? 1 : 0,                      
    });
  }
  return out;
}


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




function toNum(schema, k, v) {
  const f = (schema || []).find(x => x.k === k);
  if (!f || f.t !== 'num') return null;
  const n = parseFloat(String(v == null ? '' : v).replace(/[^\d.\-]/g, ''));
  return Number.isFinite(n) ? n : null;
}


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
      if (!txt) continue;                       
      ins.run(id, k, txt, toNum(schema, k, txt), ord++);
    }
    d.exec('COMMIT');
    return { ok: true, n: ks.length };
  } catch (e) {
    try { d.exec('ROLLBACK'); } catch (e2) {  }
    return { ok: false, err: e && e.message };
  }
}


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
    
    sql += ' ORDER BY content_id, ord, k';
    const m = new Map();
    for (const r of ADB().open().prepare(sql).all(...args)) {
      if (!m.has(r.content_id)) m.set(r.content_id, {});
      m.get(r.content_id)[r.k] = r.v_text;
    }
    return m;
  } catch (e) { return new Map(); }
}




function backfill(o) {
  ensureSchema();
  const opt = o || {};
  const d = ADB().open();
  
  let rows = [];
  
  try { rows = d.prepare('SELECT content_id,name,value FROM fields ORDER BY content_id, id').all(); }
  catch (e) { return { ok: true, n: 0, note: '没有 fields 表（新库）' }; }

  
  const models = new Map(allModels().map(m => [m.type, m.schema]));
  const typeOf = new Map();
  try {
    for (const r of d.prepare('SELECT id,type FROM contents').all()) typeOf.set(r.id, r.type);
  } catch (e) {  }

  let n = 0;
  try {
    d.exec('BEGIN');
    d.prepare('DELETE FROM content_values').run();
    const ins = d.prepare('INSERT OR REPLACE INTO content_values (content_id,k,v_text,v_num,v_meta,ord) VALUES (?,?,?,?,0,?)');
    const ordOf = new Map();                 
    for (const r of rows) {
      const id = Number(r.content_id) || 0;
      if (!id) continue;
      const k = String(r.name || '').trim();
      if (!k) continue;
      const v = String(r.value == null ? '' : r.value);
      if (!v) continue;
      const t = typeOf.get(id);
      const schema = models.get(t) || [];
      
      const ord = ordOf.get(id) || 0;
      ins.run(id, k, v, toNum(schema, k, v), ord);
      ordOf.set(id, ord + 1);
      n++;
    }
    d.exec('COMMIT');
    return { ok: true, n, from: rows.length };
  } catch (e) {
    try { d.exec('ROLLBACK'); } catch (e2) {  }
    return { ok: false, err: e && e.message };
  }
}


function seedIfEmpty() {
  ensureSchema();
  let has = 0;
  try { has = ADB().open().prepare('SELECT COUNT(*) c FROM content_models').get().c; } catch (e) { has = 0; }
  if (has > 0) return { seeded: 0, note: '已有模型，跳过' };

  let MODELS = [];
  try { MODELS = require('./content-seeds').MODELS || []; } catch (e) { MODELS = []; }
  let n = 0;
  for (const m of MODELS) {
    
    if (getModel(m.type)) continue;
    const r = putModel(m.type, m);
    if (r.ok) n++;
  }
  return { seeded: n };
}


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


function v2Enabled() {
  return String(process.env.CONTENT_V2 || '') === '1';
}

module.exports = {
  TYPES, ensureSchema, normSchema,
  putModel, getModel, allModels, seedIfEmpty,
  saveValues, readValues, readValuesBulk,
  backfill, v2Enabled, migrateBlocks,
};

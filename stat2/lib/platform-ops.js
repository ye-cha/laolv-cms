'use strict';

const D = require('./db');

let _db = null;
function init(db) { _db = db; return module.exports; }
function conn() {
  if (!_db) _db = D.openDb(process.env.DB_FILE || 'data/stats.db');
  return _db;
}


const SETTING_DEFAULTS = {
  siteQuota: '100',
  defaultRetention: '90',
  notice: '',
};

const SETTING_KEYS = Object.keys(SETTING_DEFAULTS);

let _cache = null, _cacheAt = 0;
const CACHE_MS = 30000;

function getSettings() {
  const now = Date.now();
  if (_cache && now - _cacheAt < CACHE_MS) return { ..._cache };
  const out = { ...SETTING_DEFAULTS };
  try {
    for (const r of conn().prepare('SELECT k, v FROM platform_settings').all()) {
      if (SETTING_KEYS.indexOf(r.k) !== -1) out[r.k] = String(r.v);
    }
  } catch (e) { /* 表还没建好就先只用默认值 */ }
  _cache = out; _cacheAt = now;
  return { ...out };
}

function dropCache() { _cache = null; _cacheAt = 0; }

function getSetting(key) {
  const all = getSettings();
  if (all[key] !== undefined && all[key] !== SETTING_DEFAULTS[key]) return all[key];
  return all[key];
}

function saveSettings(patch) {
  const clean = {};
  for (const k of SETTING_KEYS) {
    if (patch[k] === undefined) continue;
    let v = String(patch[k] == null ? '' : patch[k]).trim();
    if (k === 'siteQuota') {
      const n = parseInt(v, 10);
      if (!Number.isFinite(n) || n < 0 || n > 100000) return { ok: false, err: '站点配额要填 0~100000 的整数（0 表示不限）' };
      v = String(n);
    } else if (k === 'defaultRetention') {
      const n = parseInt(v, 10);
      if (!Number.isFinite(n) || n < 7 || n > 3650) return { ok: false, err: '保留天数要填 7~3650' };
      v = String(n);
    } else if (k === 'notice') {
      v = v.slice(0, 500);
      if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(v)) return { ok: false, err: '公告里有非法字符' };
    }
    clean[k] = v;
  }
  if (!Object.keys(clean).length) return { ok: false, err: '没有要保存的设置' };

  const db = conn();
  const st = db.prepare('INSERT INTO platform_settings (k,v) VALUES (?,?) ON CONFLICT(k) DO UPDATE SET v=excluded.v');
  for (const [k, v] of Object.entries(clean)) st.run(k, v);
  dropCache();
  return { ok: true, saved: getSettings() };
}

function quotaLeft() {
  const q = parseInt(getSetting('siteQuota'), 10) || 0;
  if (!q) return { quota: 0, used: 0, remain: null };

  let used = 0;
  let total = 0;
  try {
    total = conn().prepare('SELECT COUNT(*) c FROM sites').get().c;
    used = conn().prepare(`SELECT COUNT(DISTINCT s.id) c
      FROM sites s
      JOIN members m ON m.site_id = s.id AND m.role = 'owner'
      JOIN users u ON u.id = m.user_id AND u.role <> 'admin'`).get().c;
  } catch (e) {
  }
  return { quota: q, used, remain: Math.max(0, q - used), total };
}


function audit(o) {
  const a = o || {};
  const actor = a.actor || {};
  try {
    conn().prepare(`INSERT INTO audit_logs (ts,actor_id,actor_email,action,target,detail,ip)
      VALUES (?,?,?,?,?,?,?)`).run(
      Math.floor(Date.now() / 1000),
      Number(actor.userId) || 0,
      String(actor.email || '').slice(0, 120),
      String(a.action || '').slice(0, 60),
      String(a.target || '').slice(0, 80),
      String(a.detail || '').slice(0, 300),
      String(a.ip || '').slice(0, 45),
    );
  } catch (e) { /* 记日志失败绝不能连累业务动作 */ }
}

function listAudit(q = {}) {
  const limit = Math.min(200, Math.max(1, parseInt(q.limit, 10) || 50));
  const offset = Math.max(0, parseInt(q.offset, 10) || 0);
  const where = [], args = [];
  if (q.action) { where.push('action=?'); args.push(String(q.action).slice(0, 60)); }
  if (q.kw) {
    const kw = '%' + String(q.kw).trim().slice(0, 60) + '%';
    where.push('(actor_email LIKE ? OR target LIKE ? OR detail LIKE ?)');
    args.push(kw, kw, kw);
  }
  const w = where.length ? 'WHERE ' + where.join(' AND ') : '';
  const db = conn();
  const total = db.prepare(`SELECT COUNT(*) c FROM audit_logs ${w}`).get(...args).c;
  const rows = db.prepare(`SELECT * FROM audit_logs ${w} ORDER BY id DESC LIMIT ? OFFSET ?`)
    .all(...args, limit, offset);
  const actions = db.prepare('SELECT action, COUNT(*) n FROM audit_logs GROUP BY action ORDER BY n DESC').all();
  return { rows, total, limit, offset, actions };
}


function members(siteId) {
  return conn().prepare(`SELECT m.user_id, m.role, m.created_at, m.invited_by,
      u.email, u.nickname, u.status, u.tier
    FROM members m JOIN users u ON u.id=m.user_id
    WHERE m.site_id=? ORDER BY (m.role='owner') DESC, m.created_at`).all(siteId);
}

function addMember(siteId, email) {
  const mail = String(email || '').trim().toLowerCase().slice(0, 120);
  if (!mail) return { ok: false, err: '请填账号' };
  const db = conn();
  const u = db.prepare('SELECT id FROM users WHERE email=?').get(mail);
  if (!u) return { ok: false, err: '没有这个账号' };
  const has = db.prepare('SELECT 1 FROM members WHERE site_id=? AND user_id=?').get(siteId, u.id);
  if (has) return { ok: false, err: '这个人已经在成员里了' };
  db.prepare('INSERT INTO members (site_id,user_id,role,created_at) VALUES (?,?,?,?)')
    .run(siteId, u.id, 'viewer', Math.floor(Date.now() / 1000));
  return { ok: true, userId: u.id, email: mail };
}

function removeMember(siteId, userId) {
  const db = conn();
  const m = db.prepare('SELECT role FROM members WHERE site_id=? AND user_id=?').get(siteId, userId);
  if (!m) return { ok: false, err: '这个人不在成员里' };
  if (m.role === 'owner') return { ok: false, err: '不能移除站点所有者（要换主人请先转让）' };
  db.prepare('DELETE FROM members WHERE site_id=? AND user_id=?').run(siteId, userId);
  return { ok: true };
}

module.exports = {
  init, dropCache,
  SETTING_DEFAULTS, SETTING_KEYS,
  getSettings, getSetting, saveSettings, quotaLeft,
  audit, listAudit,
  members, addMember, removeMember,
};

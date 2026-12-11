'use strict';

const A = require('./admin-db');

const DDL = `
CREATE TABLE IF NOT EXISTS admin_audit (
  id      INTEGER PRIMARY KEY AUTOINCREMENT,
  at      TEXT    NOT NULL,
  actor   TEXT    NOT NULL DEFAULT '',
  ip      TEXT    NOT NULL DEFAULT '',
  action  TEXT    NOT NULL,
  target  TEXT    NOT NULL DEFAULT '',
  detail  TEXT    NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS idx_audit_at ON admin_audit(at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_actor ON admin_audit(actor);
`;

let ready = false;
function ensure() {
  if (ready) return true;
  try { A.open().exec(DDL); ready = true; return true; } catch (e) { return false; }
}

function log(o) {
  const opt = o || {};
  if (!ensure()) return false;
  try {
    const me = opt.me || {};
    A.open().prepare(`INSERT INTO admin_audit (at, actor, ip, action, target, detail)
      VALUES (?,?,?,?,?,?)`).run(
      new Date().toISOString().replace('T', ' ').slice(0, 19),
      String(me.username || 'system').slice(0, 60),
      String(opt.ip || '').slice(0, 60),
      String(opt.action || '').slice(0, 60),
      String(opt.target || '').slice(0, 120),
      String(opt.detail || '').slice(0, 500),
    );
    return true;
  } catch (e) {
    console.error('[audit] 写入失败：', e && e.message);
    return false;
  }
}

function query(o) {
  const opt = o || {};
  if (!ensure()) return { ok: false, rows: [], total: 0, err: '审计表不可用' };

  const where = [];
  const args = [];
  if (opt.q) {
    where.push('(target LIKE ? OR detail LIKE ? OR actor LIKE ?)');
    const like = '%' + String(opt.q).replace(/[%_]/g, '') + '%';
    args.push(like, like, like);
  }
  if (opt.action) { where.push('action LIKE ?'); args.push(String(opt.action) + '%'); }
  if (opt.actor) { where.push('actor = ?'); args.push(String(opt.actor)); }

  const w = where.length ? 'WHERE ' + where.join(' AND ') : '';
  const limit = Math.min(Math.max(Number(opt.limit) || 100, 1), 500);
  const offset = Math.max(Number(opt.offset) || 0, 0);

  try {
    const rows = A.open().prepare(`SELECT * FROM admin_audit ${w} ORDER BY id DESC LIMIT ? OFFSET ?`)
      .all(...args, limit, offset);
    const total = A.open().prepare(`SELECT COUNT(*) c FROM admin_audit ${w}`).get(...args).c;
    return { ok: true, rows, total };
  } catch (e) {
    return { ok: false, rows: [], total: 0, err: e && e.message };
  }
}

function actions() {
  if (!ensure()) return [];
  try {
    return A.open().prepare(`SELECT action, COUNT(*) n FROM admin_audit
      GROUP BY action ORDER BY n DESC LIMIT 40`).all();
  } catch (e) { return []; }
}

module.exports = { log, query, actions, ensure };

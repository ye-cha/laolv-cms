'use strict';

function parse(q = {}) {
  const f = { active: false };
  const ip = String(q.ip || '').trim().slice(0, 64);
  const vid = String(q.vid || '').trim().slice(0, 64);
  const prov = String(q.prov || '').trim().slice(0, 20);
  if (ip) f.ip = ip;
  if (vid) f.vid = vid;
  if (prov) f.prov = prov;

  const key = String(q.fmetric || '').trim();
  const val = parseFloat(q.fval);
  if (key && Number.isFinite(val)) {
    const op = ['>', '<', '='].includes(String(q.fop || '').trim()) ? String(q.fop).trim() : '>';
    f.metric = { key, op, val };
  }
  f.active = !!(f.ip || f.vid || f.prov || f.metric);
  return f;
}

function prefixOf(ip) {
  const p = String(ip).split('.');
  if (p.length === 4) return p.slice(0, 3).join('.') + '.';
  return String(ip);
}

function isFullIp(s) {
  return /^(\d{1,3}\.){3}\d{1,3}$/.test(String(s || ''));
}

function ipVidList(w) {
  const f = w.f;
  if (f._ipVids !== undefined) return f._ipVids;
  const db = w._db;
  if (!db || !f.sub || !f.ip) { f._ipVids = null; return null; }

  try {
    const rows = isFullIp(f.ip)
      ? db.prepare(`SELECT DISTINCT vid FROM ${f.sub} WHERE ip=? OR ip_prefix=?`).all(f.ip, prefixOf(f.ip))
      : db.prepare(`SELECT DISTINCT vid FROM ${f.sub} WHERE ip LIKE ? OR ip_prefix LIKE ?`).all('%' + f.ip + '%', f.ip + '%');
    const vids = rows.map(r => r.vid).filter(Boolean);
    f._ipVids = vids.length <= 500 ? vids : null;
  } catch (e) {
    f._ipVids = null;   // 查失败就退回子查询，不让筛选整体报错
  }
  return f._ipVids;
}

function vidInClause(w) {
  const vids = ipVidList(w);
  if (vids === null) return null;
  if (!vids.length) return { sql: '0', args: [] };   // 命中 0 个：直接假条件，别让 SQL 空转
  return { sql: `IN (${vids.map(() => '?').join(',')})`, args: vids };
}

function attachTo(db, site, w, f) {
  if (f && f.active) {
    const T = require('./time');
    f.sub = T.unionOf(T.monthsInRange(db, w.from, w.to, w.tz));
    if (f.ip && !f.sub) { delete f.ip; f.ipUnavailable = true; }
    f.active = !!(f.ip || f.vid || f.prov || f.metric);
  }
  w.f = f;
  w._db = db;
  w._site = site;
  return w;
}

const FILTER_MAX_DAYS = 31;

function clampWindow(w) {
  const f = w.f;
  if (!f || !f.active) return w;
  if (f.vid && !f.ip && !f.prov && !f.metric) return w;
  if (!(w.days > FILTER_MAX_DAYS)) return w;

  const T = require('./time');
  const to = w.to;
  const from = Math.max(w.from, to - FILTER_MAX_DAYS * T.DAY);
  if (from <= w.from) return w;          // 本来就没超，不动

  w.clamp = { askedDays: w.days, days: FILTER_MAX_DAYS, from, to };
  w.from = from;
  w.days = Math.max(1, Math.round((to - from) / T.DAY));
  return w;
}

function attach(db, site, w, q) {
  attachTo(db, site, w, parse(q || {}));
  return clampWindow(w);
}

function sessWhere(w) {
  const f = w.f;
  if (!f || !f.active) return { sql: [], args: [] };
  const sql = [], args = [];
  if (f.vid) { sql.push('vid=?'); args.push(f.vid); }
  if (f.prov) { sql.push('geo_region LIKE ?'); args.push('%' + f.prov + '%'); }
  if (f.ip && f.sub) {
    const vc = vidInClause(w);
    if (vc) {
      sql.push(`vid ${vc.sql}`);
      args.push(...vc.args);
    } else {
      if (isFullIp(f.ip)) {
        sql.push(`vid IN (SELECT DISTINCT x.vid FROM ${f.sub} x WHERE x.ip=? OR x.ip_prefix=?)`);
        args.push(f.ip, prefixOf(f.ip));
      } else {
        sql.push(`vid IN (SELECT DISTINCT x.vid FROM ${f.sub} x WHERE x.ip LIKE ? OR x.ip_prefix LIKE ?)`);
        args.push('%' + f.ip + '%', f.ip + '%');
      }
    }
  }
  return { sql, args };
}

function detailWhere(w, alias = 'v') {
  const f = w.f;
  if (!f || !f.active) return { sql: [], args: [] };
  const sql = [], args = [];
  if (f.vid) { sql.push(`${alias}.vid=?`); args.push(f.vid); }
  if (f.prov) { sql.push(`${alias}.geo_region LIKE ?`); args.push('%' + f.prov + '%'); }
  if (f.ip) {
    if (isFullIp(f.ip)) {
      sql.push(`(${alias}.ip=? OR ${alias}.ip_prefix=?)`);
      args.push(f.ip, prefixOf(f.ip));
    } else {
      sql.push(`(${alias}.ip LIKE ? OR ${alias}.ip_prefix LIKE ?)`);
      args.push('%' + f.ip + '%', f.ip + '%');
    }
  }
  return { sql, args };
}

function isFullIp(s) {
  return /^(\d{1,3}\.){3}\d{1,3}$/.test(String(s || ''));
}

function matchMetric(row, f) {
  const m = (f || {}).metric;
  if (!m) return true;
  const map = { pv: 'pv', uv: 'uv', sessions: 'sessions', ip: 'ip', dur: 'avgDur' };
  const col = map[m.key];
  if (!col) return true;
  const v = Number(row[col]) || 0;
  if (m.op === '>') return v > m.val;
  if (m.op === '<') return v < m.val;
  return v === m.val;
}

function havingClause(w) {
  const m = (w.f || {}).metric;
  if (!m) return { sql: '', args: [] };
  const expr = { pv: 'SUM(pv)', uv: 'COUNT(DISTINCT vid)', sessions: 'COUNT(*)', dur: 'AVG(dur)' }[m.key];
  if (!expr) return { sql: '', args: [] };
  return { sql: ` HAVING ${expr} ${m.op} ?`, args: [m.val] };
}

function describe(w) {
  const f = (w || {}).f;
  if (!f || !f.active) return '';
  const parts = [];
  if (f.vid) parts.push('访客 ' + f.vid.slice(0, 12) + (f.vid.length > 12 ? '…' : ''));
  if (f.ip) parts.push('IP ' + f.ip);
  if (f.prov) parts.push('省份 ' + f.prov);
  if (f.metric) {
    const LABEL = { pv: 'PV', uv: 'UV', sessions: '会话数', ip: 'IP数', dur: '平均时长' };
    parts.push(`${LABEL[f.metric.key] || f.metric.key} ${f.metric.op} ${f.metric.val}`);
  }
  if (f.ipUnavailable) parts.push('（按 IP 筛选不可用：该区间明细已过期）');
  return parts.join(' · ');
}

module.exports = { parse, attach, attachTo, clampWindow, sessWhere, detailWhere, matchMetric,
  havingClause, describe, prefixOf, isFullIp, ipVidList, FILTER_MAX_DAYS };

'use strict';

const DAY = 86400;


const p2 = n => (n < 10 ? '0' + n : '' + n);

function fmtDT(tsSec, tzOffMin) {
  if (!tsSec) return '-';
  const d = new Date((Number(tsSec) + (tzOffMin || 0) * 60) * 1000);
  return d.getUTCFullYear() + '-' + p2(d.getUTCMonth() + 1) + '-' + p2(d.getUTCDate())
    + ' ' + p2(d.getUTCHours()) + ':' + p2(d.getUTCMinutes()) + ':' + p2(d.getUTCSeconds());
}

function fmtMD(tsSec, tzOffMin) {
  if (!tsSec) return '-';
  const d = new Date((Number(tsSec) + (tzOffMin || 0) * 60) * 1000);
  return p2(d.getUTCMonth() + 1) + '-' + p2(d.getUTCDate())
    + ' ' + p2(d.getUTCHours()) + ':' + p2(d.getUTCMinutes()) + ':' + p2(d.getUTCSeconds());
}

function fmtHM(tsSec, tzOffMin) {
  if (tsSec == null) return '-';
  const d = new Date((Number(tsSec) + (tzOffMin || 0) * 60) * 1000);
  return p2(d.getUTCHours()) + ':' + p2(d.getUTCMinutes());
}


function localDay(tsSec, tzOffMin) {
  return new Date((tsSec + tzOffMin * 60) * 1000).toISOString().slice(0, 10);
}

function localHour(tsSec, tzOffMin) {
  return new Date((tsSec + tzOffMin * 60) * 1000).toISOString().slice(0, 13).replace('T', ' ');
}

function localYm(tsSec, tzOffMin) {
  return new Date((tsSec + tzOffMin * 60) * 1000).toISOString().slice(0, 7).replace('-', '');
}

function normYm(s) {
  const t = String(s).replace('-', '');
  if (!/^\d{6}$/.test(t)) throw new Error('bad month: ' + s);
  return t;
}
function dashYm(s) { const t = normYm(s); return `${t.slice(0, 4)}-${t.slice(4)}`; }
function prevYm(s) {
  const t = normYm(s);
  const y = Number(t.slice(0, 4)), m = Number(t.slice(4));
  return m === 1 ? `${y - 1}12` : `${y}${String(m - 1).padStart(2, '0')}`;
}
function nextYm(s) {
  const t = normYm(s);
  const y = Number(t.slice(0, 4)), m = Number(t.slice(4));
  return m === 12 ? `${y + 1}01` : `${y}${String(m + 1).padStart(2, '0')}`;
}

function dayStartUtc(dayStr, tzOffMin) {
  return Date.parse(dayStr + 'T00:00:00Z') / 1000 - tzOffMin * 60;
}
function dayEndUtc(dayStr, tzOffMin) { return dayStartUtc(dayStr, tzOffMin) + DAY; }

function monthStartUtc(ym, tzOffMin) {
  return Date.parse(dashYm(ym) + '-01T00:00:00Z') / 1000 - tzOffMin * 60;
}
function monthEndUtc(ym, tzOffMin) {
  return Date.parse(dashYm(nextYm(ym)) + '-01T00:00:00Z') / 1000 - tzOffMin * 60;
}


function tableName(ym) { return `visits_${normYm(ym)}`; }
const TABLE_RE = /^visits_(\d{6})$/;

function existingTables(db) {
  return db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name LIKE 'visits%'")
    .all().map(r => r.name).filter(n => TABLE_RE.test(n)).sort();
}

function monthsInRange(db, fromSec, toSec, tzOffMin) {
  if (!(toSec > fromSec)) return [];
  const exist = new Set(existingTables(db));
  const start = prevYm(localYm(fromSec, tzOffMin));
  const last = nextYm(localYm(toSec - 1, tzOffMin));
  const out = [];
  let cur = start;
  for (let guard = 0; guard < 400; guard++) {
    if (exist.has(tableName(cur))) out.push(tableName(cur));
    if (cur === last) break;
    cur = nextYm(cur);
  }
  return out;
}

function unionOf(tables, cols = '*') {
  if (!tables.length) return null;
  if (tables.length === 1) return `(SELECT ${cols} FROM ${tables[0]})`;
  return `(${tables.map(t => `SELECT ${cols} FROM ${t}`).join(' UNION ALL ')})`;
}


function shiftStr(tzOffMin) {
  const s = Math.trunc(Number(tzOffMin) || 0) * 60; // 已强制整数，不构成注入
  return s >= 0 ? `'+${s} seconds'` : `'-${Math.abs(s)} seconds'`;
}
const dayExpr = (tz, col = 'ts') => `strftime('%Y-%m-%d', ${col}, 'unixepoch', ${shiftStr(tz)})`;
const hourExpr = (tz, col = 'ts') => `strftime('%Y-%m-%d %H', ${col}, 'unixepoch', ${shiftStr(tz)})`;
const ymExpr = (tz, col = 'ts') => `strftime('%Y%m', ${col}, 'unixepoch', ${shiftStr(tz)})`;

function lastDays(n, nowSec, tzOffMin) {
  const base = dayStartUtc(localDay(nowSec, tzOffMin), tzOffMin);
  const out = [];
  for (let i = n - 1; i >= 0; i--) out.push(localDay(base - i * DAY, tzOffMin));
  return out;
}

module.exports = {
  DAY, localDay, localHour, localYm, normYm, dashYm, prevYm, nextYm,
  dayStartUtc, dayEndUtc, monthStartUtc, monthEndUtc,
  tableName, existingTables, monthsInRange, unionOf,
  dayExpr, hourExpr, ymExpr, shiftStr, lastDays,
  fmtDT, fmtMD, fmtHM,
};

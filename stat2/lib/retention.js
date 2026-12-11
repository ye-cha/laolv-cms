'use strict';

const T = require('./time');

const DAY = 86400;

function envInt(name, dflt) {
  const v = parseInt(process.env[name], 10);
  return Number.isFinite(v) && v > 0 ? v : dflt;
}

function runRetention(db, nowSec, opt) {
  const dryRun = !!(opt && opt.dryRun) || process.env.RETENTION_OFF === '1';
  const out = {
    visits: { dropped: 0, rows: 0 },
    sessions: 0,
    recordings: 0,
    bytesFreed: 0,
    dryRun,
  };

  const sites = db.prepare('SELECT id, retention_days FROM sites').all();
  const maxKeep = sites.reduce((m, s) => Math.max(m, s.retention_days || 90), 90);

  for (const name of T.existingTables(db)) {
    const ym = name.slice(7);
    const mEnd = T.monthEndUtc(ym, 0);
    if (mEnd <= nowSec - maxKeep * DAY) {
      if (!dryRun) { db.exec(`DROP TABLE ${name}`); require('./db').clearStmtCache(); }
      out.visits.dropped++;
    }
  }

  for (const s of sites) {
    const keep = s.retention_days || 90;
    const cutoff = nowSec - keep * DAY;
    for (const name of T.existingTables(db)) {
      const mEnd = T.monthEndUtc(name.slice(7), 0);
      if (mEnd <= cutoff) continue;          // 整月早过期，上面已 DROP
      const mStart = T.monthStartUtc(name.slice(7), 0);
      if (mEnd - keep * DAY <= mStart) continue;   // 整个月都在保留期内，不用动
      const n = db.prepare(`SELECT COUNT(*) c FROM ${name} WHERE site_id=? AND ts<?`).get(s.id, cutoff).c;
      if (n > 0 && !dryRun) db.prepare(`DELETE FROM ${name} WHERE site_id=? AND ts<?`).run(s.id, cutoff);
      out.visits.rows += n;
    }
  }

  const sessKeep = envInt('SESS_KEEP_DAYS', 365);
  const sessCut = nowSec - sessKeep * DAY;
  const sessN = db.prepare('SELECT COUNT(*) c FROM sessions WHERE end_ts < ?').get(sessCut).c;
  if (sessN > 0 && !dryRun) db.prepare('DELETE FROM sessions WHERE end_ts < ?').run(sessCut);
  out.sessions = sessN;

  const recKeep = envInt('REC_KEEP_DAYS', 30);
  const recMaxBytes = envInt('REC_MAX_MB', 5000) * 1024 * 1024;
  const recCut = nowSec - recKeep * DAY;

  const byAge = db.prepare(`SELECT COUNT(*) c, COALESCE(SUM(LENGTH(data)),0) b
    FROM recordings WHERE ts < ?`).get(recCut);
  if (byAge.c > 0 && !dryRun) db.prepare('DELETE FROM recordings WHERE ts < ?').run(recCut);
  out.recordings += byAge.c;
  out.bytesFreed += byAge.b;

  const tot = db.prepare('SELECT COALESCE(SUM(LENGTH(data)),0) b, COUNT(*) c FROM recordings').get();
  if (tot.b > recMaxBytes) {
    const rows = db.prepare('SELECT id, LENGTH(data) sz FROM recordings ORDER BY ts ASC').all();
    let acc = 0;
    const target = tot.b - recMaxBytes;
    const victims = [];
    for (const r of rows) {
      if (acc >= target) break;
      acc += r.sz || 0;
      victims.push(r.id);
    }
    if (victims.length) {
      const BATCH = 500;
      for (let i = 0; i < victims.length; i += BATCH) {
        const chunk = victims.slice(i, i + BATCH);
        db.prepare(`DELETE FROM recordings WHERE id IN (${chunk.map(() => '?').join(',')})`).run(...chunk);
      }
      out.recordings += victims.length;
      out.bytesFreed += acc;
    }
  }

  if (!dryRun && (out.recordings || out.sessions || out.visits.rows || out.visits.dropped)) {
    try { db.exec('PRAGMA wal_checkpoint(TRUNCATE)'); } catch (e) { /* 忽略 */ }
  }

  return out;
}

function storageStats(db) {
  const rec = db.prepare(`SELECT COUNT(*) n, COALESCE(SUM(LENGTH(data)),0) b,
    MIN(ts) oldest, MAX(ts) newest FROM recordings`).get();
  let dbBytes = 0;
  try {
    const p = db.prepare('PRAGMA page_count').get();
    const s = db.prepare('PRAGMA page_size').get();
    dbBytes = (p.page_count || 0) * (s.page_size || 0);
  } catch (e) { /* dbstat 不可用时留 0 */ }
  return {
    recordings: { count: rec.n, bytes: rec.b, oldest: rec.oldest, newest: rec.newest },
    dbBytes,
    keep: {
      recDays: envInt('REC_KEEP_DAYS', 30),
      recMaxMb: envInt('REC_MAX_MB', 5000),
      sessDays: envInt('SESS_KEEP_DAYS', 365),
      off: process.env.RETENTION_OFF === '1',
    },
  };
}

module.exports = { runRetention, storageStats, envInt };

'use strict';

const dbm = require('./db');
const sess = require('./session');
const agg = require('./agg');

function ingest(db, rows, site) {
  const tz = site.tz_offset;
  if (!Number.isFinite(tz)) {
    throw new Error(`site.tz_offset 缺失或非数字（site=${site && site.id}）：时区缺失会静默按 UTC 分桶，必须显式传 tz_offset`);
  }
  const pvRows = [];
  const sessionIds = [];

  for (const v of rows) {
    v.site_id = site.id;
    if (!v.idm) v.idm = 'ls';
    if (v.event === 'pv') {
      if (!v.isBot) {
        const { session_id, is_new } = sess.touchSession(db, v);
        v.session_id = session_id;
        v.is_new = is_new;
        sessionIds.push(session_id);
      }
      pvRows.push(v); // 聚合时按 isBot 分到 pv 或 pv_bot
    } else if (v.event === 'leave' && !v.isBot) {
      sess.applyLeave(db, v);
    }
    dbm.insertVisit(db, v, tz); // 明细一律保留（含爬虫，用于蜘蛛统计下钻）
  }

  if (pvRows.length) agg.accumulate(db, pvRows, tz);
  agg.accumulateEvents(db, rows, tz);

  if (sessionIds.length) sess.finalizeSessions(db, sessionIds);

  return {
    rows: rows.length,
    pv: pvRows.length,
    sessions: new Set(sessionIds).size,
  };
}

module.exports = { ingest };

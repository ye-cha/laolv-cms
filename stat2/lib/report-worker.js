'use strict';

const { parentPort, workerData } = require('worker_threads');

const dbm = require('./db');
const { renderPanel, runReport } = require('./report-run');
const cache = require('./cache');
const i18n = require('./i18n');

let db;
try {
  db = dbm.openDb(workerData.dbFile, { readOnly: true });
} catch (e) {
  db = dbm.openDb(workerData.dbFile);
}

const siteCache = new Map();
let siteCacheAt = 0;
function siteById(id) {
  if (Date.now() - siteCacheAt > 60000) { siteCache.clear(); siteCacheAt = Date.now(); }
  if (siteCache.has(id)) return siteCache.get(id);
  const row = db.prepare('SELECT * FROM sites WHERE id=?').get(id);
  siteCache.set(id, row || null);
  return row || null;
}

parentPort.on('message', (msg) => {
  const { id, kind, payload } = msg;

  if (kind === 'flushCache') {
    siteCache.clear();
    siteCacheAt = 0;
    cache.clearAll();
    parentPort.postMessage({ id, ok: true, data: { flushed: true }, ms: 0 });
    return;
  }

  const t0 = Date.now();
  try {
    const site = siteById(payload.siteId);
    if (!site) { parentPort.postMessage({ id, ok: true, data: { notFound: true }, ms: 0 }); return; }

    const locale = payload && payload.locale ? payload.locale : i18n.DEFAULT_LOCALE;

    let data;
    if (kind === 'panel') {
      data = i18n.runWith(locale, () =>
        renderPanel(db, site, payload.panel, payload.q, payload.ctx, payload.now));
    } else if (kind === 'report') {
      data = i18n.runWith(locale, () =>
        runReport(db, site, payload.q, payload.flags, payload.now));
    } else {
      throw new Error('未知任务类型 ' + kind);
    }
    parentPort.postMessage({ id, ok: true, data, ms: Date.now() - t0 });
  } catch (e) {
    parentPort.postMessage({ id, ok: false, err: e.message, ms: Date.now() - t0 });
  }
});

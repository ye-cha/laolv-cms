'use strict';

const T = require('./time');
const report = require('./report');
const cache = require('./cache');

function renderPanel(db, site, panel, q, ctx, nowSec) {
  const c = ctx || {};
  const dayTag = T.localDay(nowSec || Math.floor(Date.now() / 1000), site.tz_offset | 0);

  const isRT = panel === 'realtime';
  const store = isRT ? cache.realtimeCache : cache.panelCache;
  const key = cache.normKey(['P', site.id, panel, dayTag, q || {}, c.role, c.origin, nowSec || '']);

  const compute = () => {
    const panels = require('../views/panels');
    const w = report.makeWindow(db, site, q || {}, nowSec);
    const hasData = !!db.prepare('SELECT 1 FROM sessions WHERE site_id=? LIMIT 1').get(site.id);
    const html = panels.render(panel, db, site, w, q || {}, {
      role: c.role || 'viewer',
      origin: c.origin || '',
    });
    return { html, hasData, days: w.days, clamped: w.clamp || null };
  };

  const hit = store.get(key);
  if (hit !== undefined) return hit;
  const v = compute();
  store.set(key, v);
  return v;
}

function runReport(db, site, q, flags, nowSec) {
  const f = flags || {};
  const parts = String(f.parts || 'kpi').split(',').map(s => s.trim()).filter(Boolean);

  const dayTag = T.localDay(nowSec || Math.floor(Date.now() / 1000), site.tz_offset | 0);
  const flagKey = [
    parts.join(','), f.limit || '', f.realtime ? 'RT' : '', f.visits ? 'V' : '',
    f.events ? 'E' : '', f.heat ? 'H' : '', f.recs ? 'R' : '', f.visitor || '',
    f.snapshot ? 'S' : '', f.bot || '', f.rec || '',
  ].join('~');
  const key = cache.normKey(['R', site.id, dayTag, q || {}, flagKey, nowSec || '']);

  return cache.reportCache.wrap(key, () => runReportRaw(db, site, q, f, parts, nowSec));
}

function runReportRaw(db, site, q, f, parts, nowSec) {
  const w = report.makeWindow(db, site, q || {}, nowSec);
  const out = {
    ok: true,
    range: { from: w.from, to: w.to, days: w.days, tz: w.tz },
    clamped: w.clamp || null,
  };

  if (f.realtime) {
    const rtKey = cache.normKey(['RT', site.id, Math.floor((nowSec || Date.now() / 1000) / 3)]);
    out.realtime = cache.realtimeCache.wrap(rtKey, () => report.realtime(db, site));
  }
  if (f.visits) out.visits = report.visits(db, site, w, q || {});
  if (f.events) out.events = report.events(db, site, w);
  if (f.heat) out.heat = report.heat(db, site, w, (q || {}).path);
  if (f.recs) out.recordings = report.recordings(db, site);
  if (f.visitor) out.visitor = report.visitor(db, site, w, (q || {}).vid);
  if (f.snapshot) out.snapshot = report.pageSnapshot(db, site, (q || {}).path || '/');

  if (f.bot) {
    const name = String(f.bot || '').slice(0, 40);
    const sub2 = T.unionOf(T.monthsInRange(db, w.from, w.to, w.tz));
    out.botDetail = sub2 ? db.prepare(`SELECT ts, path, ip, ip_prefix
      FROM ${sub2} v WHERE v.event='pv' AND v.site_id=? AND v.ts>=? AND v.ts<? AND v.src_name=?
      ORDER BY v.ts DESC LIMIT 200`).all(site.id, w.from, w.to, name)
      .map(r => ({
        time: new Date(r.ts * 1000).toLocaleString('zh-CN', { hour12: false }),
        path: r.path,
        ip: r.ip || (r.ip_prefix ? r.ip_prefix + 'x' : ''),
      })) : [];
  }

  if (f.rec) {
    const rec = db.prepare('SELECT * FROM recordings WHERE id=? AND site_id=?')
      .get(parseInt(f.rec, 10) || 0, site.id);
    if (!rec) return { notFound: true };
    const zlib = require('zlib');
    let eventsArr = [];
    try { eventsArr = JSON.parse(zlib.gunzipSync(rec.data).toString('utf8')); } catch (e) { /* 坏数据给空 */ }
    out.recording = { id: rec.id, path: rec.path, ts: rec.ts, ua: rec.ua, events: eventsArr };
  }

  for (const k of parts) {
    if (k === 'kpi') out.kpi = report.kpi(db, site, w);
    else if (k === 'trend') out.trend = report.trend(db, site, w);
    else if (k === 'sources') out.sources = report.sources(db, site, w);
    else if (k === 'pages') out.pages = report.pages(db, site, w, parseInt(f.limit, 10) || 50);
    else if (k === 'audience') out.audience = report.audience(db, site, w);
    else if (k === 'bots') out.bots = report.bots(db, site, w);
    else if (k === 'ai') out.ai = report.aiReport(db, site, w);
  }
  return out;
}

module.exports = { renderPanel, runReport };

'use strict';

const { DatabaseSync } = require('node:sqlite');
const fs = require('fs');
const path = require('path');
const S = require('../../stat2/lib/sources.json');
const T = require('../../stat2/lib/time');

const argv = process.argv.slice(2);
const APPLY = argv.includes('--apply');
const ONLY = (argv.find(a => a.startsWith('--site=')) || '').slice(7);
const DB = process.env.DB_FILE || path.join(__dirname, '..', 'data', 'stats.db');

const db = new DatabaseSync(DB);
db.exec('PRAGMA busy_timeout=30000');


function rules() {
  const out = [];
  for (const b of S.aiBots) for (const ua of b.ua) out.push({ kw: ua, cat: 'bot_ai', name: b.name });
  for (const b of S.searchBots || []) for (const ua of b.ua) out.push({ kw: ua, cat: 'bot_search', name: b.name });
  for (const b of S.otherBots) for (const ua of b.ua) out.push({ kw: ua, cat: 'bot', name: b.name });
  
  return out.sort((a, b) => b.kw.length - a.kw.length);
}

const RULES = rules();

function hit(ua) {
  const s = String(ua || '');
  if (!s) return null;
  for (const r of RULES) if (s.includes(r.kw)) return r;
  return null;
}


function visitTables() {
  return db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name LIKE 'visits_%'").all().map(r => r.name);
}

const tables = visitTables();
if (!tables.length) {
  console.error('没有明细表（visits_YYYYMM），这个站的采集还没开始？');
  process.exit(1);
}
console.log('明细表:', tables.join(', '));


const sessBot = new Map();     
const byName = new Map();      
let scanned = 0;

for (const t of tables) {
  const rows = db.prepare(`SELECT site_id, session_id, ua, event FROM "${t}" WHERE ua IS NOT NULL AND ua <> ''`).all();
  for (const r of rows) {
    scanned++;
    if (ONLY && r.site_id !== ONLY) continue;
    if (!r.session_id) continue;
    const h = hit(r.ua);
    if (!h) continue;
    if (!sessBot.has(r.session_id)) {
      sessBot.set(r.session_id, { site: r.site_id, name: h.name, cat: h.cat, ua: String(r.ua).slice(0, 90) });
      byName.set(h.name, (byName.get(h.name) || 0) + 1);
    }
  }
}

console.log(`\n扫过明细 ${scanned} 条，认出机器会话 ${sessBot.size} 个`);
if (byName.size) {
  console.log('按来源：');
  for (const [n, c] of [...byName.entries()].sort((a, b) => b[1] - a[1]).slice(0, 12)) {
    console.log(`  ${String(n).padEnd(22)} ${c}`);
  }
}

if (!sessBot.size) {
  console.log('\n没有需要处理的会话。');
  process.exit(0);
}


const ids = [...sessBot.keys()];
const existing = [];
for (let i = 0; i < ids.length; i += 500) {
  const chunk = ids.slice(i, i + 500);
  const q = `SELECT id, site_id, vid, start_ts, pv FROM sessions WHERE id IN (${chunk.map(() => '?').join(',')})`;
  existing.push(...db.prepare(q).all(...chunk));
}
console.log(`其中在 sessions 表里的：${existing.length} 个（其余是爬虫的 pv 本来就没建会话）`);


const perSite = new Map();
for (const s of existing) {
  const o = perSite.get(s.site_id) || { n: 0, pv: 0 };
  o.n++; o.pv += s.pv || 0;
  perSite.set(s.site_id, o);
}
console.log('\n影响面：');
for (const [sid, o] of [...perSite.entries()].sort((a, b) => b[1].n - a[1].n)) {
  const site = db.prepare('SELECT name FROM sites WHERE id=?').get(sid);
  console.log(`  ${(site && site.name) || sid}  ${o.n} 个会话 · ${o.pv} 次 PV`);
}

if (!APPLY) {
  console.log('\n演练结束。执行加 --apply（会先 VACUUM INTO 备份）');
  process.exit(0);
}


const bkDir = path.join(path.dirname(DB), 'backup-' + new Date().toISOString().slice(0, 10));
fs.mkdirSync(bkDir, { recursive: true });
const bk = path.join(bkDir, 'stats-before-purge-' + Date.now() + '.db');
db.exec(`VACUUM INTO '${bk.replace(/'/g, "''")}'`);
console.log('\n备份 → ' + bk);

const DIMS = ['category', 'src', 'path', 'host', 'device', 'os', 'browser', 'sr', 'lang', 'country', 'region', 'city', 'isp', 'utm', 'bot'];

console.log('\n重算聚合…');
let movedPv = 0, movedHour = 0;

const sites = [...new Set([...sessBot.values()].map(v => v.site))];
for (const siteId of sites) {
  const site = db.prepare('SELECT * FROM sites WHERE id=?').get(siteId);
  if (!site) continue;
  const tz = site.tz_offset | 0;

  const mine = new Set([...sessBot.entries()].filter(([, v]) => v.site === siteId).map(([k]) => k));
  if (!mine.size) continue;

  const dayAgg = new Map();     // `${day}|${dim}|${key}` -> n
  const hourAgg = new Map();    // `${hour}` -> n

  for (const t of tables) {
    const rows = db.prepare(`SELECT ts, session_id, event, path, host, device, os, browser, sr, lang,
        geo_country, geo_region, geo_city, geo_isp, utm_source, utm_medium, utm_campaign, src_category, src_name
      FROM "${t}" WHERE site_id=? AND event='pv' AND session_id IS NOT NULL`).all(siteId);
    for (const r of rows) {
      if (!mine.has(r.session_id)) continue;
      const b = sessBot.get(r.session_id);
      const day = T.localDay(r.ts, tz);
      const hour = T.localHour(r.ts, tz);
      hourAgg.set(hour, (hourAgg.get(hour) || 0) + 1);

      const push = (dim, key) => {
        if (!key) return;
        const k = `${day}|${dim}|${key}`;
        dayAgg.set(k, (dayAgg.get(k) || 0) + 1);
      };
      push('category', b.cat === 'bot_ai' ? 'bot_ai' : b.cat === 'bot_search' ? 'bot_search' : 'bot');
      push('path', r.path);
      push('host', r.host);
      push('device', 'bot');
      push('bot', b.name);
    }
  }

  const upDay = db.prepare(`UPDATE agg_day SET pv=MAX(0,pv-?), pv_bot=pv_bot+?
    WHERE day=? AND site_id=? AND dim=? AND key=?`);
  db.exec('BEGIN');
  try {
    for (const [k, n] of dayAgg) {
      const [day, dim, key] = k.split('|');
      upDay.run(n, n, day, siteId, dim, key);
      movedPv += n;
    }
    const upHour = db.prepare('UPDATE agg_hour SET pv=MAX(0,pv-?), pv_bot=pv_bot+? WHERE hour=? AND site_id=?');
    for (const [hour, n] of hourAgg) {
      upHour.run(n, n, hour, siteId);
      movedHour += n;
    }
    db.exec('COMMIT');
    console.log(`  ${site.name}: 聚合挪动 ${[...dayAgg.values()].reduce((a, b) => a + b, 0)} 个 PV · ${hourAgg.size} 个小时桶`);
  } catch (e) {
    db.exec('ROLLBACK');
    console.error(`  ${site.name}: 失败 ${e.message}`);
  }
}

let del = 0;
db.exec('BEGIN');
try {
  for (let i = 0; i < existing.length; i += 500) {
    const chunk = existing.slice(i, i + 500).map(s => s.id);
    del += db.prepare(`DELETE FROM sessions WHERE id IN (${chunk.map(() => '?').join(',')})`).run(...chunk).changes;
  }
  db.exec('COMMIT');
} catch (e) {
  db.exec('ROLLBACK');
  console.error('删会话失败: ' + e.message);
  process.exit(1);
}

console.log(`\n完成：聚合挪动 ${movedPv} PV / ${movedHour} 个时段 · 删除 ${del} 个机器会话`);
console.log('明细表未动（蜘蛛下钻还要用）。');

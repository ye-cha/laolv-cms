'use strict';


const path = require('path');
const { DatabaseSync } = require('node:sqlite');

const V1_FILE = process.argv[2];
const V2_FILE = process.argv[3];
if (!V1_FILE || !V2_FILE) {
  console.error('用法: node tools/migrate-v1.js <v1库> <v2库>');
  process.exit(1);
}

const dbm = require('../../stat2/lib/db');
const T = require('../../stat2/lib/time');
const attr = require('../../stat2/lib/attr');
const agg = require('../../stat2/lib/agg');
const sess = require('../../stat2/lib/session');


const v1 = new DatabaseSync(V1_FILE, { readOnly: true });
const fs = require('fs');
for (const f of [V2_FILE, V2_FILE + '-wal', V2_FILE + '-shm']) {
  if (fs.existsSync(f)) { console.error(`目标库已存在：${f}\n先删掉它再迁移（防止重复迁移导致数据翻倍）`); process.exit(1); }
}
const v2 = dbm.openDb(V2_FILE);

const q1 = (s, ...a) => { try { return v1.prepare(s).all(...a); } catch (e) { return []; } };
const stat = { users: 0, sites: 0, members: 0, rows: 0, sessions: 0, skipped: 0 };

console.log('=== 1. 用户 ===');

for (const u of q1('SELECT id,email,pw_hash,created_at FROM users ORDER BY id')) {
  
  const role = stat.users === 0 ? 'admin' : 'user';
  v2.prepare(`INSERT INTO users (id,email,pw_hash,created_at,nickname,role,status,pw_changed_at)
    VALUES (?,?,?,?,?,?,'active',?)`)
    .run(u.id, u.email, u.pw_hash, u.created_at || 0,
      String(u.email).split('@')[0], role, u.created_at || 0);
  stat.users++;
  console.log(`  ${u.email}  role=${role}（密码哈希格式兼容，可直接登录）`);
}

console.log('\n=== 2. 站点 ===');
for (const s of q1('SELECT * FROM sites ORDER BY created_at')) {
  
  
  
  v2.prepare(`INSERT INTO sites (id,name,domain,base_url,tz_offset,retention_days,store_ip,
      features,record_rate,enabled,created_at)
    VALUES (?,?,?,'',480,90,0,'ev,heat,depth',0,1,?)`)
    .run(s.id, s.name || s.domain, s.domain, s.created_at || 0);
  stat.sites++;
  console.log(`  ${s.id}  ${s.name}  ${s.domain}`);
}

console.log('\n=== 3. 成员关系 ===');


const ownerDone = new Set();
for (const s of q1('SELECT id,user_id,created_at FROM sites')) {
  if (!s.user_id) continue;
  v2.prepare('INSERT OR IGNORE INTO members (site_id,user_id,role,created_at) VALUES (?,?,?,?)')
    .run(s.id, s.user_id, 'owner', s.created_at || 0);
  ownerDone.add(s.id + '|' + s.user_id);
  stat.members++;
}
for (const m of q1('SELECT site_id,user_id,created_at FROM site_members')) {
  const k = m.site_id + '|' + m.user_id;
  if (ownerDone.has(k)) continue;
  v2.prepare('INSERT OR IGNORE INTO members (site_id,user_id,role,created_at) VALUES (?,?,?,?)')
    .run(m.site_id, m.user_id, 'admin', m.created_at || 0);
  stat.members++;
  console.log(`  ${m.site_id} ← user ${m.user_id} (admin)`);
}

console.log('\n=== 4. 重放明细（走 v2 的 ingest，口径与新数据一致）===');


function mapRow(r) {
  const ua = String(r.ua || '');
  const { device, os, browser } = attr.parseUA(ua);
  const ip = String(r.ip || '');
  const ipPrefix = (function () {
    const p = ip.split('.');
    return p.length === 4 ? p.slice(0, 3).join('.') + '.' : '';
  })();
  const event = r.event === 'leave' ? 'leave' : (r.event === 'click' ? 'click' : (r.event === 'ev' ? 'ev' : 'pv'));
  return {
    ts: r.ts,
    vid: String(r.sid || '').slice(0, 60) || 'anon',
    idm: 'ls',
    site_id: r.site_id,
    event,
    path: String(r.path || '/').slice(0, 500),
    title: event === 'pv' ? String(r.title || '').slice(0, 300) : '',
    url: String(r.url || '').slice(0, 500),
    host: String(r.url || '').includes('//') ? (function () {
      try { return new URL(r.url).hostname.toLowerCase(); } catch (e) { return ''; }
    })() : '',
    dur: event === 'leave' ? (r.dur == null ? null : Math.max(0, Math.min(86400, r.dur | 0))) : null,
    ref: String(r.ref || '').slice(0, 500),
    src_category: String(r.src_category || 'direct'),
    src_name: String(r.src_name || ''),
    src_term: String(r.src_term || ''),
    ua: ua.slice(0, 400),
    device, os, browser,
    lang: '', tz: '',
    sr: String(r.sr || '').slice(0, 20),
    
    scroll_max: null,
    ip_hash: String(r.ip_hash || ''),
    ip_prefix: ipPrefix,
    ip: ip || null,
    geo_country: '',
    geo_region: '',
    geo_city: String(r.city || ''),
    geo_isp: String(r.isp || ''),
    utm_source: r.utm_source || null,
    utm_medium: r.utm_medium || null,
    utm_campaign: r.utm_campaign || null,
    ev: r.ev || null,
    x: r.x == null ? null : r.x,
    y: r.y == null ? null : r.y,
    pw: r.pw == null ? null : r.pw,
    ph: r.ph == null ? null : r.ph,
    isBot: device === 'bot',
  };
}

const siteMap = new Map();



for (const s of q1('SELECT id FROM sites')) {
  siteMap.set(s.id, { id: s.id, tz_offset: 480 });   
}
if (!siteMap.size) {
  console.error('✗ 没有读到任何站点，迁移会全部跳过。请检查 v1 库的 sites 表。');
  process.exit(1);
}
console.log(`  站点映射: ${siteMap.size} 个`);


const tables = q1("SELECT name FROM sqlite_master WHERE type='table' AND name LIKE 'visits\\_%' ESCAPE '\\'")
  .map(r => r.name);

const all = [];
for (const t of tables) {
  const rows = q1(`SELECT * FROM "${t}" ORDER BY ts ASC`);
  if (!rows.length) { console.log(`  ${t}: 0 行`); continue; }
  console.log(`  ${t}: ${rows.length} 行`);
  all.push(...rows);
}

all.sort((a, b) => a.ts - b.ts);
console.log(`  合计 ${all.length} 行，已按时间排序`);

const BATCH = 500;
const sessionIds = new Set();
v2.exec('BEGIN');
try {
  for (let i = 0; i < all.length; i += BATCH) {
    const chunk = all.slice(i, i + BATCH);
    
    const bySite = new Map();
    for (const r of chunk) {
      const site = siteMap.get(r.site_id);
      if (!site) { stat.skipped++; continue; }   
      if (!bySite.has(r.site_id)) bySite.set(r.site_id, []);
      bySite.get(r.site_id).push(mapRow(r));
    }
    for (const [siteId, rows] of bySite) {
      const site = siteMap.get(siteId);
      const res = require('../../stat2/lib/ingest').ingest(v2, rows, site);
      stat.rows += rows.length;
      stat.sessions += res.sessions || 0;
    }
  }
  v2.exec('COMMIT');
} catch (e) {
  v2.exec('ROLLBACK');
  console.error('重放失败，已回滚:', e.message);
  process.exit(1);
}

console.log(`  重放完成: ${stat.rows} 行（跳过孤儿 ${stat.skipped} 行）`);

console.log('\n=== 5. 结果校验 ===');
const chk = (label, sql, ...args) => {
  try { console.log('  ' + label.padEnd(22) + v2.prepare(sql).get(...args)[Object.keys(v2.prepare(sql).get(...args))[0]]); }
  catch (e) { console.log('  ' + label.padEnd(22) + 'ERR ' + e.message); }
};
chk('用户', 'SELECT COUNT(*) FROM users');
chk('站点', 'SELECT COUNT(*) FROM sites');
chk('成员', 'SELECT COUNT(*) FROM members');
chk('统计会话', 'SELECT COUNT(*) FROM sessions');
chk('聚合行数', 'SELECT COUNT(*) FROM agg_day');
chk('事件聚合', 'SELECT COUNT(*) FROM events');

for (const t of T.existingTables(v2)) {
  console.log(`  ${t}: ${v2.prepare(`SELECT COUNT(*) c FROM ${t}`).get().c} 行`);
}


console.log('\n=== 6. 与源库逐站比对 ===');
let mismatch = 0;
for (const [siteId] of siteMap) {
  const v1pv = q1(`SELECT COUNT(*) c FROM visits_202611 WHERE site_id=? AND event='pv'`, siteId)[0].c;
  const sub = T.unionOf(T.existingTables(v2));
  const v2pv = sub ? v2.prepare(`SELECT COUNT(*) c FROM ${sub} WHERE site_id=? AND event='pv'`).get(siteId).c : 0;
  const flag = v1pv === v2pv ? '✓' : '✗';
  if (v1pv !== v2pv) mismatch++;
  console.log(`  ${flag} ${siteId}: v1 ${v1pv} pv → v2 ${v2pv} pv`);
}


const uv = v2.prepare('SELECT COUNT(DISTINCT vid) c FROM sessions').get().c;
console.log(`  UV（会话表去重）: ${uv}`);
if (uv === 0) { console.error('\n✗ 会话表是空的！UV 会是 0，报表自相矛盾'); process.exit(1); }

console.log(mismatch === 0 ? '\n✓ 迁移完成，PV 与源库一致' : `\n✗ ${mismatch} 个站点 PV 对不上`);
v1.close(); v2.close();
if (mismatch !== 0) process.exit(1);

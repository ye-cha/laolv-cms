'use strict';
/**
 * v1 → v2 数据迁移
 *
 *   node tools/migrate-v1.js <v1库> <v2库>
 *
 * 为什么是"重放"而不是"复制表"：
 *   v1 和 v2 的表结构差得太多 —— 最要命的是 `sessions` 同名不同义：
 *     v1 的 sessions 是**登录会话**（token/user_id/exp）
 *     v2 的 sessions 是**统计会话**（site_id/vid/start_ts）
 *   而且 v1 的 daily_agg 是空的（聚合从未写入），v2 的 UV/会话/新老全靠 sessions。
 *   如果只把明细复制过去，就会出现"明细里有一堆数据，但 UV=0、会话数=0" ——
 *   用户看到的是自相矛盾的报表，比没有数据更糟。
 *
 *   所以这里把 v1 明细**逐条喂给 v2 的 ingest()**：
 *   ingest 会自己建会话、写明细、累加 agg_day/agg_hour。
 *   好处是迁移出来的数据与将来新采集的数据**同一套口径**，
 *   不会出现"历史数据和新数据的 UV 算法不一样"这种查不出来的坑。
 *
 * 不迁移的东西（以及原因）：
 *   · v1 的 sessions（登录会话）→ 用户重新登录即可，会话是有时效的临时凭证
 *   · presence（实时在线）→ 本来就是此刻的临时状态，重启即失效
 *   · daily_agg（0 行）→ 没有东西可迁
 */

const path = require('path');
const { DatabaseSync } = require('node:sqlite');

const V1_FILE = process.argv[2];
const V2_FILE = process.argv[3];
if (!V1_FILE || !V2_FILE) {
  console.error('用法: node tools/migrate-v1.js <v1库> <v2库>');
  process.exit(1);
}

const dbm = require('../lib/db');
const T = require('../lib/time');
const attr = require('../lib/attr');
const agg = require('../lib/agg');
const sess = require('../lib/session');

// ── 打开：v1 只读，v2 新建（已存在则拒绝，避免重复迁移把数据翻倍）──
const v1 = new DatabaseSync(V1_FILE, { readOnly: true });
const fs = require('fs');
for (const f of [V2_FILE, V2_FILE + '-wal', V2_FILE + '-shm']) {
  if (fs.existsSync(f)) { console.error(`目标库已存在：${f}\n先删掉它再迁移（防止重复迁移导致数据翻倍）`); process.exit(1); }
}
const v2 = dbm.openDb(V2_FILE);

const q1 = (s, ...a) => { try { return v1.prepare(s).all(...a); } catch (e) { return []; } };
const stat = { users: 0, sites: 0, members: 0, rows: 0, sessions: 0, skipped: 0 };

console.log('=== 1. 用户 ===');
// v1 的 pw_hash 是 salt:hash（32 hex + 64 hex），正是 scrypt，v2 的 verifyPassword 直接能用
for (const u of q1('SELECT id,email,pw_hash,created_at FROM users ORDER BY id')) {
  // 第一个用户设为平台超管：v1 是单机版没这个概念，v2 得有个人能管后台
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
  // v1 站点没有 tz/features 等列，按"线上实际在采的东西"给默认值：
  // v1 的明细里只有 pv 和 leave（没有 click/ev），说明当时只跑了基础脚本，
  // 所以要开 depth；同时开 ev/heat 让用户下次访问就能拿到点击数据（纯增益）
  v2.prepare(`INSERT INTO sites (id,name,domain,base_url,tz_offset,retention_days,store_ip,
      features,record_rate,enabled,created_at)
    VALUES (?,?,?,'',480,90,0,'ev,heat,depth',0,1,?)`)
    .run(s.id, s.name || s.domain, s.domain, s.created_at || 0);
  stat.sites++;
  console.log(`  ${s.id}  ${s.name}  ${s.domain}`);
}

console.log('\n=== 3. 成员关系 ===');
// v1: sites.user_id（单一所有者）+ site_members（额外成员）
// v2: members(site_id, user_id, role)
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

/**
 * v1 明细行 → v2 ingest 需要的字段
 *
 * 两边的差异必须逐项补齐，缺一个就会算出错数：
 *   · v1 用 sid，v2 用 vid
 *   · v1 没有 os/browser，但有 ua —— 用 v2 的 parseUA 解析，和将来新数据同一套规则
 *   · v1 有 ip 但没有 ip_prefix —— 取前三段（v2 就是这么存的）
 *   · v1 有 city 但没有 region/country —— 留空，不能瞎填
 *   · v1 没有 idm（身份识别方式）—— 标 'ls'，因为 v1 用的就是 localStorage UUID
 */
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
    // v1 没存滚动深度，留 null（不要填 0，0 会被当成"滚到顶就跑了"）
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
// 注意：v1 的 sites 表**没有 tz_offset 列**，写成 SELECT id,tz_offset 会直接报错，
// 而 q1 的错误处理会把错误吞成空数组 —— 结果是"所有行都被当孤儿跳过"，
// 明细一行没迁进去，但脚本还显示"重放完成"。所以只选确实存在的列。
for (const s of q1('SELECT id FROM sites')) {
  siteMap.set(s.id, { id: s.id, tz_offset: 480 });   // v1 是东八区
}
if (!siteMap.size) {
  console.error('✗ 没有读到任何站点，迁移会全部跳过。请检查 v1 库的 sites 表。');
  process.exit(1);
}
console.log(`  站点映射: ${siteMap.size} 个`);

// 月表按站点时区分片，v2 的 insertVisit 自己决定落哪张表
const tables = q1("SELECT name FROM sqlite_master WHERE type='table' AND name LIKE 'visits\\_%' ESCAPE '\\'")
  .map(r => r.name);

const all = [];
for (const t of tables) {
  const rows = q1(`SELECT * FROM "${t}" ORDER BY ts ASC`);
  if (!rows.length) { console.log(`  ${t}: 0 行`); continue; }
  console.log(`  ${t}: ${rows.length} 行`);
  all.push(...rows);
}
// 跨月表要按全局时间重排：会话切分依赖时间顺序，按表顺序拼会乱
all.sort((a, b) => a.ts - b.ts);
console.log(`  合计 ${all.length} 行，已按时间排序`);

const BATCH = 500;
const sessionIds = new Set();
v2.exec('BEGIN');
try {
  for (let i = 0; i < all.length; i += BATCH) {
    const chunk = all.slice(i, i + BATCH);
    // 按站点分组：ingest 一次只处理一个站点
    const bySite = new Map();
    for (const r of chunk) {
      const site = siteMap.get(r.site_id);
      if (!site) { stat.skipped++; continue; }   // 站点已被删掉的孤儿数据
      if (!bySite.has(r.site_id)) bySite.set(r.site_id, []);
      bySite.get(r.site_id).push(mapRow(r));
    }
    for (const [siteId, rows] of bySite) {
      const site = siteMap.get(siteId);
      const res = require('../lib/ingest').ingest(v2, rows, site);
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

// 逐站对比：v1 明细 pv 数 vs v2 明细 pv 数（必须完全一致，否则映射漏字段）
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

// UV 必须能从会话算出来（这是"明细有数据但 UV=0"那个坑的检查）
const uv = v2.prepare('SELECT COUNT(DISTINCT vid) c FROM sessions').get().c;
console.log(`  UV（会话表去重）: ${uv}`);
if (uv === 0) { console.error('\n✗ 会话表是空的！UV 会是 0，报表自相矛盾'); process.exit(1); }

console.log(mismatch === 0 ? '\n✓ 迁移完成，PV 与源库一致' : `\n✗ ${mismatch} 个站点 PV 对不上`);
v1.close(); v2.close();
if (mismatch !== 0) process.exit(1);

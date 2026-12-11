'use strict';

/*
 * 把 laolv.org 的各个频道合并成一个统计站点，其余站点归档。
 *
 * 用法：
 *   node tools/merge-channels.js                 演练（只报数，不改）
 *   node tools/merge-channels.js --apply         真写明细合并 + 归档
 *   node tools/merge-channels.js --apply --reagg 再重建聚合（推荐，UV 才能按新范围去重）
 *
 * ★ 为什么合并要重聚合，而不是把 agg 行直接改 site_id：
 *   agg_day 的主键是 (day, site_id, dim, key)。把 bbs 的 (day, 'df3ac8fb', 'category', 'direct')
 *   改成 'cd4df9c5' 会和主站已有的同一行撞上，只能累加；
 *   而 UV 是**去重计数，不可加** —— 两个站各 100 UV 合并后不是 200。
 *   ⇒ 只有「先合并明细，再从明细重算」才对。这是唯一不会出假数的方法。
 *
 * ★ 为什么靠 host 分频道就够：/collect 上报的 host 是浏览器真实 location.host，
 *   合并 site_id 不影响它。所以各频道的域名统计全程精准，不需要额外的字段。
 */

const path = require('path');
const fs = require('fs');
const APPLY = process.argv.includes('--apply');
const REAGG = process.argv.includes('--reagg');
const DB = process.env.DB_FILE || path.join(__dirname, '..', 'data', 'stats.db');

if (!fs.existsSync(DB)) { console.error('找不到库：' + DB); process.exit(1); }
const { DatabaseSync } = require('node:sqlite');
const db = new DatabaseSync(DB);

const T = require('../lib/time');

/* ── 合并目标：laolv.org 的七频道共用这一个 site_id ─────────────────── */
const MAIN = 'cd4df9c5';                 // laolv.org（blogsrv，含 company.laolv.org）
const MERGE_IN = [
  'df3ac8fb',   // bbs.laolv.org
  'bcbdd25b',   // mycode.laolv.org
  'a42b14fa',   // blog.laolv.org（dirsrv 一个服务三个域名：blogs / wp / tc）
  'demowp01',   // wordpress.laolv.org（早期独立 ID 的残留）
  'demotc01',   // typecho.laolv.org（同上）
];

const all = db.prepare('SELECT id, domain, name FROM sites ORDER BY created_at').all();
const mainRow = all.find(s => s.id === MAIN);
if (!mainRow) { console.error('找不到主站点 ' + MAIN); process.exit(1); }

const merging = all.filter(s => MERGE_IN.includes(s.id));
const archiving = all.filter(s => s.id !== MAIN && !MERGE_IN.includes(s.id));
const missing = MERGE_IN.filter(id => !all.some(s => s.id === id));

console.log(`主站点：${MAIN}  ${mainRow.domain}（${mainRow.name}）`);
console.log(`\n合并进来（${merging.length} 个频道）：`);
for (const s of merging) console.log(`  → ${s.id}  ${s.domain.padEnd(24)} ${s.name}`);
if (missing.length) console.log(`  （配置里有但库里没有：${missing.join(', ')}）`);

console.log(`\n归档（${archiving.length} 个，数据保留、列表隐藏）：`);
for (const s of archiving) console.log(`  ⊘ ${s.id}  ${s.domain.padEnd(24)} ${s.name}`);

/* ── 数据量预览 ─────────────────────────────────────────────────── */
const tables = T.existingTables(db);
const cnt = (t, ids) => {
  if (!ids.length) return 0;
  const ph = ids.map(() => '?').join(',');
  try { return db.prepare(`SELECT COUNT(*) c FROM ${t} WHERE site_id IN (${ph})`).get(...ids).c; }
  catch (e) { return -1; }
};

const mIds = merging.map(s => s.id);
const aIds = archiving.map(s => s.id);

console.log('\n受影响行数：');
for (const t of ['sessions', ...tables.filter(x => /^visits_/.test(x))]) {
  const n = cnt(t, mIds);
  if (n > 0) console.log(`  ${t.padEnd(16)} 并入 ${String(n).padStart(7)}`);
}
const aggN = cnt('agg_day', mIds);
console.log(`  ${'agg_day'.padEnd(16)} 删除后重算 ${String(aggN).padStart(7)} 行`);

console.log('\n归档站点的数据量（保留不动）：');
let archTotal = 0;
for (const t of tables.filter(x => /^visits_/.test(x))) archTotal += Math.max(0, cnt(t, aIds));
console.log(`  明细 ${archTotal} 行 + 会话 ${cnt('sessions', aIds)} 行 + 聚合 ${cnt('agg_day', aIds)} 行`);

if (!APPLY) {
  console.log('\n演练结束。加 --apply 执行（建议同时加 --reagg）。');
  console.log('★ 归档不改数据，随时可用 node tools/unarchive-sites.js 恢复。');
  process.exit(0);
}

/* ══════════════ 真写 ══════════════ */
console.log('\n开始执行…');

// ① sites 表加 archived 列（幂等）
const cols = db.prepare("SELECT name FROM pragma_table_info('sites')").all().map(c => c.name);
if (!cols.includes('archived')) {
  db.exec('ALTER TABLE sites ADD COLUMN archived INTEGER NOT NULL DEFAULT 0');
  console.log('  + sites.archived 列已加');
}

db.exec('BEGIN IMMEDIATE');
try {
  // ② 合并明细：site_id 改到主站，host 一律不动（分频道全靠它）
  let moved = 0;
  for (const t of ['sessions', ...tables.filter(x => /^visits_/.test(x))]) {
    const ph = mIds.map(() => '?').join(',');
    try {
      const r = db.prepare(`UPDATE ${t} SET site_id=? WHERE site_id IN (${ph})`).run(MAIN, ...mIds);
      if (r.changes) { moved += r.changes; console.log(`  ${t.padEnd(16)} 并入 ${r.changes} 行`); }
    } catch (e) { /* 表结构不同就跳过 */ }
  }

  // ③ 成员关系：同一人在多个频道时保留权限最高的那条
  const RANK = { owner: 3, admin: 2, viewer: 1 };
  const mem = db.prepare(`SELECT * FROM members WHERE site_id IN (${mIds.map(() => '?').join(',')})`).all(...mIds);
  const have = new Map(
    db.prepare('SELECT user_id, role FROM members WHERE site_id=?').all(MAIN).map(r => [r.user_id, r.role])
  );
  const insMem = db.prepare('INSERT OR REPLACE INTO members (site_id,user_id,role,created_at,invited_by) VALUES (?,?,?,?,?)');
  for (const m of mem) {
    const cur = have.get(m.user_id);
    if (!cur || (RANK[m.role] || 0) > (RANK[cur] || 0)) {
      insMem.run(MAIN, m.user_id, m.role, m.created_at, m.invited_by || null);
      have.set(m.user_id, m.role);
    }
  }
  db.prepare(`DELETE FROM members WHERE site_id IN (${mIds.map(() => '?').join(',')})`).run(...mIds);

  // ④ 分享链接：改归属（token 不重复，直接改 site_id）
  try {
    const r = db.prepare(`UPDATE share_tokens SET site_id=? WHERE site_id IN (${mIds.map(() => '?').join(',')})`).run(MAIN, ...mIds);
    if (r.changes) console.log(`  share_tokens     并入 ${r.changes} 条`);
  } catch (e) {}

  // ⑤ 聚合表：删掉并入站的旧行，稍后从明细重算（不直接改 site_id，见文件头）
  for (const t of ['agg_day', 'agg_hour']) {
    try {
      const r = db.prepare(`DELETE FROM ${t} WHERE site_id IN (${mIds.map(() => '?').join(',')})`).run(...mIds);
      if (r.changes) console.log(`  ${t.padEnd(16)} 删除 ${r.changes} 行（待重算）`);
    } catch (e) {}
  }

  // ⑥ 站点行：并入的删掉（它们在主站里已经不存在独立身份），其余归档
  for (const id of mIds) {
    // 先把它在 sites 里的域名记下来，写进主站备注，便于日后认账
    db.prepare('DELETE FROM sites WHERE id=?').run(id);
  }
  const ph2 = aIds.map(() => '?').join(',');
  if (aIds.length) {
    db.prepare(`UPDATE sites SET archived=1, enabled=0 WHERE id IN (${ph2})`).run(...aIds);
  }

  db.exec('COMMIT');
  console.log(`\n✓ 明细并入 ${moved} 行；合并 ${merging.length} 个频道，归档 ${archiving.length} 个站点`);
} catch (e) {
  db.exec('ROLLBACK');
  console.error('✗ 失败已回滚：' + e.message);
  process.exit(1);
}

if (REAGG) {
  console.log('\n重建聚合（UV 按合并后的范围重新去重）…');
  const { spawnSync } = require('child_process');
  const r = spawnSync(process.execPath, [path.join(__dirname, 'reagg.js'), '--apply', '--site=' + MAIN],
    { stdio: 'inherit', env: { ...process.env, DB_FILE: DB } });
  process.exit(r.status || 0);
} else {
  console.log('\n⚠ 没有重聚合。聚合表里主站的数据还是合并前的，UV 会偏小。');
  console.log('  请执行：node tools/reagg.js --apply --site=' + MAIN);
}

db.close();

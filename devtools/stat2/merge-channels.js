'use strict';



const path = require('path');
const fs = require('fs');
const APPLY = process.argv.includes('--apply');
const REAGG = process.argv.includes('--reagg');
const DB = process.env.DB_FILE || path.join(__dirname, '..', 'data', 'stats.db');

if (!fs.existsSync(DB)) { console.error('找不到库：' + DB); process.exit(1); }
const { DatabaseSync } = require('node:sqlite');
const db = new DatabaseSync(DB);

const T = require('../../stat2/lib/time');


const MAIN = 'cd4df9c5';                 
const MERGE_IN = [
  'df3ac8fb',   
  'bcbdd25b',   
  'a42b14fa',   
  'demowp01',   
  'demotc01',   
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


console.log('\n开始执行…');


const cols = db.prepare("SELECT name FROM pragma_table_info('sites')").all().map(c => c.name);
if (!cols.includes('archived')) {
  db.exec('ALTER TABLE sites ADD COLUMN archived INTEGER NOT NULL DEFAULT 0');
  console.log('  + sites.archived 列已加');
}

db.exec('BEGIN IMMEDIATE');
try {
  
  let moved = 0;
  for (const t of ['sessions', ...tables.filter(x => /^visits_/.test(x))]) {
    const ph = mIds.map(() => '?').join(',');
    try {
      const r = db.prepare(`UPDATE ${t} SET site_id=? WHERE site_id IN (${ph})`).run(MAIN, ...mIds);
      if (r.changes) { moved += r.changes; console.log(`  ${t.padEnd(16)} 并入 ${r.changes} 行`); }
    } catch (e) {  }
  }

  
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

  
  try {
    const r = db.prepare(`UPDATE share_tokens SET site_id=? WHERE site_id IN (${mIds.map(() => '?').join(',')})`).run(MAIN, ...mIds);
    if (r.changes) console.log(`  share_tokens     并入 ${r.changes} 条`);
  } catch (e) {}

  
  for (const t of ['agg_day', 'agg_hour']) {
    try {
      const r = db.prepare(`DELETE FROM ${t} WHERE site_id IN (${mIds.map(() => '?').join(',')})`).run(...mIds);
      if (r.changes) console.log(`  ${t.padEnd(16)} 删除 ${r.changes} 行（待重算）`);
    } catch (e) {}
  }

  
  for (const id of mIds) {
    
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

'use strict';



const fs = require('fs');
const path = require('path');
const dbm = require('../../stat2/lib/db');
const T = require('../../stat2/lib/time');
const mask = require('../../stat2/lib/mask');

const args = process.argv.slice(2);
const APPLY = args.includes('--apply');
const UNMARK = args.includes('--unmark');
const FULL_BACKUP = args.includes('--full-backup');
const VERBOSE = args.includes('--verbose') || !!process.env.VERBOSE;
const only = (args.find(a => a.startsWith('--site=')) || '').split('=')[1] || '';
const sinceRaw = (args.find(a => a.startsWith('--since=')) || '').split('=')[1] || '';
const rollbackFile = (args.find(a => a.startsWith('--rollback=')) || '').split('=')[1] || '';

const DB = process.env.DB_FILE || path.join(__dirname, '..', 'data', 'stats.db');
const db = dbm.openDb(DB);

const sites = new Map(db.prepare('SELECT id, name, domain, tz_offset FROM sites').all().map(s => [s.id, s]));
const tzOf = id => (((sites.get(id) || {}).tz_offset) | 0) || 0;
const nameOf = id => (sites.get(id) || {}).domain || id;

let since = 0;
if (sinceRaw) {
  const d = /^\d+(\.\d+)?$/.test(sinceRaw) ? Number(sinceRaw) : (Date.parse(sinceRaw + 'T00:00:00Z') / 1000);
  if (!Number.isFinite(d) || d <= 0) { console.error('--since 解析失败：' + sinceRaw); process.exit(2); }
  since = d;
}


function conds() {
  const sql = [];
  const a = [];
  if (only) { sql.push('site_id=?'); a.push(only); }
  if (since) { sql.push('ts>=?'); a.push(since); }
  return { sql, args: a };
}


const CHUNK = 400;
const chunks = (arr, n) => {
  const out = [];
  for (let i = 0; i < arr.length; i += n) out.push(arr.slice(i, i + n));
  return out;
};

const tables = T.existingTables(db);
console.log(`明细表 ${tables.length} 张 · 站点 ${sites.size} 个 · ${UNMARK ? '撤回' : APPLY ? '写入' : '演练'}`
  + (only ? ` · 只处理 ${nameOf(only)}` : '')
  + (since ? ` · 自 ${new Date(since * 1000).toISOString().slice(0, 10)}` : ''));

if (UNMARK) {
  const C = conds();
  const w = C.sql.length ? ' AND ' + C.sql.join(' AND ') : '';
  const touched = new Set();
  let touchedRows = 0;
  db.exec('BEGIN');
  try {
    for (const t of tables) {
      for (const r of db.prepare(`SELECT site_id, ts FROM "${t}" WHERE event='pv' AND src_category='bot_masked'${w}`).all(...C.args)) {
        touched.add(`${T.localDay(r.ts, tzOf(r.site_id))}|${r.site_id}`);
      }
      const n = db.prepare(`UPDATE "${t}" SET src_category='direct', src_name='direct' WHERE src_category='bot_masked'${w}`)
        .run(...C.args).changes;
      touchedRows += n;
      if (n) console.log(`  ${t}: 撤回 ${n} 行`);
    }
    db.exec('COMMIT');
  } catch (e) { db.exec('ROLLBACK'); console.error('撤回失败，已回滚:', e.message); process.exit(1); }
  console.log(`\n共撤回 ${touchedRows} 行。注意：被删掉的假会话**恢复不了**，要 UV 回来只能重新采集。`);
  console.log('请再跑 `node tools/reagg.js --apply` 重建分维度聚合。');
  process.exit(0);
}


if (rollbackFile) {
  if (!fs.existsSync(rollbackFile)) { console.error('找不到备份文件：' + rollbackFile); process.exit(2); }
  const rb = JSON.parse(fs.readFileSync(rollbackFile, 'utf8'));
  if (!rb || !Array.isArray(rb.visits)) { console.error('备份文件格式不对（缺 visits 数组）'); process.exit(2); }
  const touched = new Set();
  let nv = 0, ns = 0;
  db.exec('BEGIN');
  try {
    const byTable = new Map();
    for (const r of rb.visits) {
      if (!byTable.has(r.table)) byTable.set(r.table, []);
      byTable.get(r.table).push(r);
    }
    for (const [t, list] of byTable) {
      if (tables.indexOf(t) < 0) continue;
      for (const r of list) {
        nv += db.prepare(`UPDATE "${t}" SET src_category=?, src_name=? WHERE id=? AND src_category='bot_masked'`)
          .run(r.src_category, r.src_name, r.id).changes;
        touched.add(`${T.localDay(r.ts, tzOf(r.site_id))}|${r.site_id}`);
      }
    }
    for (const s of rb.sessions || []) {
      const cols = Object.keys(s);
      db.prepare(`INSERT OR REPLACE INTO sessions (${cols.join(',')}) VALUES (${cols.map(() => '?').join(',')})`)
        .run(...cols.map(c => s[c]));
      ns++;
      touched.add(`${T.localDay(s.start_ts, tzOf(s.site_id))}|${s.site_id}`);
    }
    db.exec('COMMIT');
  } catch (e) { db.exec('ROLLBACK'); console.error('回滚失败，已回滚事务:', e.message); process.exit(1); }
  const agg0 = require('../../stat2/lib/agg');
  for (const k of touched) {
    const i = k.indexOf('|');
    agg0.refreshDayTotal(db, k.slice(i + 1), k.slice(0, i), tzOf(k.slice(i + 1)), true);
  }
  console.log(`回滚完成：明细 ${nv} 行、会话 ${ns} 行。请再跑 reagg --apply。`);
  process.exit(0);
}


const res = mask.scan(db, { site: only, since, tables });

console.log(`\n扫描 ${res.stats.scanned} 行（tz 为空）· 指纹组 ${res.stats.groups} 个`);
if (res.groups.length) {
  console.log('\n命中组：');
  for (const g of res.groups) {
    console.log(`  [${nameOf(g.site)}] lang=${g.lang || '-'} sr=${g.sr || '-'} tz=(空)`
      + ` → uv ${g.uv} / UA ${g.uas}（=${(g.uv / g.uas).toFixed(1)}×）· ${g.rows} 条`
      + ` · 单页 ${(g.topPath * 100).toFixed(0)}% 落在 ${g.topPathName}`);
    console.log(`     UA 样本: ${g.sampleUa.map(u => u.slice(0, 68)).join(' | ')}`);
  }
} else {
  console.log('没有命中组。');
}

if (VERBOSE && res.skipped.length) {
  console.log(`\n未命中组 ${res.skipped.length} 个（前 20）：`);
  for (const s of res.skipped.slice(0, 20)) {
    console.log(`  [${nameOf(s.site)}] lang=${s.lang} sr=${s.sr} uv=${s.uv} UA=${s.uas} → ${s.why}`);
  }
}

const groups = mask.bySite(res);
let totalVids = 0;
for (const [, v] of groups) totalVids += v.length;
console.log(`\n命中 vid ${totalVids} 个`);

if (!totalVids) { console.log('没有要写的，结束。'); process.exit(0); }


if (!APPLY) {
  let n = 0;
  for (const t of tables) {
    for (const [site, vids] of groups) {
      for (const part of chunks(vids, CHUNK)) {
        n += db.prepare(`SELECT COUNT(*) c FROM "${t}" WHERE event='pv' AND site_id=? AND vid IN (${part.map(() => '?').join(',')})`)
          .get(site, ...part).c;
      }
    }
  }
  console.log(`将改写明细 ≈ ${n} 条 PV，并删除这些 vid 的全部会话`);
  console.log('\n加 --apply 执行');
  process.exit(0);
}



if (FULL_BACKUP) {
  const dir = path.join(path.dirname(DB), 'backup-' + new Date().toISOString().slice(0, 10));
  fs.mkdirSync(dir, { recursive: true });
  const bk = path.join(dir, 'stats-before-mask-' + Date.now() + '.db');
  db.exec(`VACUUM INTO '${bk.replace(/'/g, "''")}'`);
  console.log('\n全库备份 → ' + bk);
}

const touched = new Set();
let updVisits = 0;
let delSessions = 0;
const backup = { at: new Date().toISOString(), by: 'mark-masked', visits: [], sessions: [] };

db.exec('BEGIN');
try {
  for (const [site, vids] of groups) {
    const ph = vids.map(() => '?').join(',');

    for (const t of tables) {
      for (const r of db.prepare(`SELECT DISTINCT ts FROM "${t}" WHERE event='pv' AND site_id=? AND vid IN (${ph})`)
        .all(site, ...vids)) touched.add(`${T.localDay(r.ts, tzOf(site))}|${site}`);
    }
    for (const r of db.prepare(`SELECT start_ts FROM sessions WHERE site_id=? AND vid IN (${ph})`).all(site, ...vids)) {
      touched.add(`${T.localDay(r.start_ts, tzOf(site))}|${site}`);
    }

    for (const t of tables) {
      for (const part of chunks(vids, CHUNK)) {
        const p2 = part.map(() => '?').join(',');
        for (const r of db.prepare(`SELECT id, site_id, vid, ts, src_category, src_name FROM "${t}"
            WHERE event='pv' AND site_id=? AND vid IN (${p2}) AND src_category<>'bot_masked'`).all(site, ...part)) {
          backup.visits.push({ table: t, id: r.id, site_id: r.site_id, vid: r.vid, ts: r.ts,
            src_category: r.src_category, src_name: r.src_name });
        }
        updVisits += db.prepare(`UPDATE "${t}" SET src_category='bot_masked', src_name='masked'
          WHERE event='pv' AND site_id=? AND vid IN (${p2}) AND src_category<>'bot_masked'`)
          .run(site, ...part).changes;
      }
    }

    for (const part of chunks(vids, CHUNK)) {
      const p2 = part.map(() => '?').join(',');
      for (const s of db.prepare(`SELECT * FROM sessions WHERE site_id=? AND vid IN (${p2})`).all(site, ...part)) {
        backup.sessions.push({ ...s });
      }
      delSessions += db.prepare(`DELETE FROM sessions WHERE site_id=? AND vid IN (${p2})`)
        .run(site, ...part).changes;
    }
  }
  db.exec('COMMIT');
} catch (e) {
  db.exec('ROLLBACK');
  console.error('写入失败，已回滚:', e.message);
  process.exit(1);
}

if (backup.visits.length || backup.sessions.length) {
  try {
    const rbDir = path.join(path.dirname(DB), 'rollback');
    fs.mkdirSync(rbDir, { recursive: true });
    const rbPath = path.join(rbDir, 'mask-' + new Date().toISOString().replace(/[:.]/g, '-') + '.json');
    fs.writeFileSync(rbPath, JSON.stringify(backup));
    console.log(`行级备份 → ${rbPath}（明细 ${backup.visits.length} / 会话 ${backup.sessions.length}）`);
  } catch (e) {
    console.error('备份文件写入失败（数据已改，注意）：', e.message);
  }
}

console.log(`明细改为 bot_masked：${updVisits} 条`);
console.log(`删除假会话：${delSessions} 个`);

let nDay = 0;
if (updVisits || delSessions) {
  require('../../stat2/lib/session').clearSessionCache();
  const agg = require('../../stat2/lib/agg');
  for (const k of touched) {
    const i = k.indexOf('|');
    const day = k.slice(0, i);
    const site = k.slice(i + 1);
    agg.refreshDayTotal(db, site, day, tzOf(site), true);
    nDay++;
  }
  console.log(`当天汇总重算：${nDay} 个 (日,站)`);
  try { db.exec('PRAGMA wal_checkpoint(TRUNCATE)'); } catch { }
  console.log('\n下一步：跑 `node tools/reagg.js --apply` 重建 agg_day 的分维度数据（本工具只改明细与 all 行）。');
} else {
  console.log('（没有实际改动：这些 vid 之前已经标过了）');
}

'use strict';



const fs = require('fs');
const path = require('path');
const dbm = require('../../stat2/lib/db');
const T = require('../../stat2/lib/time');
const agg = require('../../stat2/lib/agg');
const attr = require('../../stat2/lib/attr');
const mask = require('../../stat2/lib/mask');

const args = process.argv.slice(2);
const APPLY = args.includes('--apply');

const NO_BACKUP = args.includes('--no-backup');
const only = (args.find(a => a.startsWith('--site=')) || '').split('=')[1] || '';

const DB = process.env.DB_FILE || path.join(__dirname, '..', 'data', 'stats.db');
const db = dbm.openDb(DB);

const sites = new Map(db.prepare('SELECT id, name, domain, tz_offset FROM sites').all().map(s => [s.id, s]));
const tables = T.existingTables(db);
console.log(`明细表 ${tables.length} 张 · 站点 ${sites.size} 个 · ${APPLY ? '写入' : '演练'}${only ? ' · 只处理 ' + only : ''}`);

if (APPLY && !NO_BACKUP) {
  const dir = path.join(path.dirname(DB), 'backup-' + new Date().toISOString().slice(0, 10));
  fs.mkdirSync(dir, { recursive: true });
  const bk = path.join(dir, 'stats-before-reagg-' + Date.now() + '.db');
  db.exec(`VACUUM INTO '${bk.replace(/'/g, "''")}'`);
  console.log('备份 → ' + bk);
} else if (APPLY) {
  console.log('跳过全库备份（--no-backup；重算幂等，明细未动）');
}

const acc = new Map();
const touched = new Set(); // `day|site`
let rows = 0, bots = 0, fakes = 0, masked = 0;

const maskedSet = mask.scan(db, { site: only || '', tables }).vids;
if (maskedSet.size) console.log(`伪装流量判定：${maskedSet.size} 个 vid 命中（会被算作 bot_masked）`);

const SEP = mask.SEP;

for (const t of tables) {
  const list = only
    ? db.prepare(`SELECT ts, vid, site_id, path, host, device, os, browser, sr, lang,
        geo_country, geo_region, geo_city, geo_isp, utm_source, utm_medium, utm_campaign,
        src_category, src_name, ua, ref
      FROM "${t}" WHERE event='pv' AND site_id=?`).all(only)
    : db.prepare(`SELECT ts, vid, site_id, path, host, device, os, browser, sr, lang,
        geo_country, geo_region, geo_city, geo_isp, utm_source, utm_medium, utm_campaign,
        src_category, src_name, ua, ref
      FROM "${t}" WHERE event='pv'`).all();

  for (const v of list) {
    const site = sites.get(v.site_id);
    if (!site) continue;
    rows++;
    let c;
    if (maskedSet.has(v.site_id + SEP + v.vid)) {
      c = { category: 'bot_masked', name: 'masked', term: '' };
      masked++;
    } else {
      c = attr.classify({ ref: v.ref, ua: v.ua, siteDomain: site.domain, utmSource: v.utm_source, utmMedium: v.utm_medium });
    }
    const isBot = /^bot/.test(c.category);
    const botFake = c.category === 'bot_fake';
    if (isBot) bots++;
    if (botFake) fakes++;

    const day = T.localDay(v.ts, site.tz_offset | 0);
    touched.add(`${day}|${v.site_id}`);
    for (const [dim, key] of agg.dimValues({ ...v, isBot, botFake })) {
      const k = `${day}|${v.site_id}|${dim}|${key}`;
      let e = acc.get(k);
      if (!e) { e = [0, 0]; acc.set(k, e); }
      if (isBot) e[1]++; else e[0]++;
    }
  }
  console.log(`  ${t}: ${list.length} 行`);
}

console.log(`\n明细 ${rows} 行（机器 ${bots}，其中伪造 ${fakes} / 伪装 ${masked}）→ ${acc.size} 个聚合键 · ${touched.size} 个 (日,站)`);

if (APPLY) {
  const ins = db.prepare(`INSERT INTO agg_day (day, site_id, dim, key, pv, pv_bot, uv)
    VALUES (?,?,?,?,?,?,0)
    ON CONFLICT(day, site_id, dim, key) DO UPDATE SET pv=excluded.pv, pv_bot=excluded.pv_bot`);
  const del = db.prepare(`DELETE FROM agg_day WHERE day=? AND site_id=? AND dim<>'all'`);

  db.exec('BEGIN');
  try {
    for (const k of touched) {
      const [day, site] = k.split('|');
      del.run(day, site);
    }
    for (const [k, [pv, bot]] of acc) {
      const [day, site, dim, ...rest] = k.split('|');
      ins.run(day, site, dim, rest.join('|'), pv, bot);
    }
    db.exec('COMMIT');
  } catch (e) {
    db.exec('ROLLBACK');
    console.error('写入失败，已回滚:', e.message);
    process.exit(1);
  }

  const tzOf = id => (sites.get(id).tz_offset | 0);
  let n = 0;
  for (const k of touched) {
    const [day, site] = k.split('|');
    agg.refreshDayTotal(db, site, day, tzOf(site), true);
    n++;
  }
  console.log(`all 行重算 ${n} 个`);
}

const before = db.prepare(`SELECT COALESCE(SUM(pv),0) pv, COALESCE(SUM(pv_bot),0) bot
  FROM agg_day WHERE dim='category'`).get();
let pv2 = 0, bot2 = 0;
for (const [k, [pv, bot]] of acc) {
  if (!k.includes('|category|')) continue;
  pv2 += pv; bot2 += bot;
}
if (APPLY) {
  const a = db.prepare(`SELECT COALESCE(SUM(pv),0) pv, COALESCE(SUM(pv_bot),0) bot
    FROM agg_day WHERE dim='category'`).get();
  console.log(`\n写入后：PV ${a.pv} · 爬虫 PV ${a.bot}（之前 ${before.pv} / ${before.bot}）`);
} else {
  console.log(`\n重算结果：PV ${pv2} · 爬虫 PV ${bot2}（库中现值 ${before.pv} / ${before.bot}）`);
  console.log('加 --apply 执行');
}

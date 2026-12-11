'use strict';

/*
 * 恢复被归档的站点：node tools/unarchive-sites.js [站点 id 或域名...]
 *
 * 为什么要有它：merge-channels.js 把 laolv.org 以外的站点置为 archived=1 + enabled=0。
 * 那是「归档」不是「删除」—— 数据一行没动。想重新看某个站的统计，跑这个就回来了。
 *
 * 用法：
 *   node tools/unarchive-sites.js                 列出所有归档站点
 *   node tools/unarchive-sites.js liulanqi.com    恢复单站（也接受 site id）
 *   node tools/unarchive-sites.js --all           恢复全部
 */

const path = require('path');
const fs = require('fs');
const DB = process.env.DB_FILE || path.join(__dirname, '..', 'data', 'stats.db');
if (!fs.existsSync(DB)) { console.error('找不到库：' + DB); process.exit(1); }

const { DatabaseSync } = require('node:sqlite');
const db = new DatabaseSync(DB);

const args = process.argv.slice(2);
const ALL = args.includes('--all');
const want = args.filter(a => !a.startsWith('--'));

const list = db.prepare('SELECT id, domain, name, enabled FROM sites WHERE COALESCE(archived,0)=1 ORDER BY created_at').all();
if (!list.length) { console.log('没有归档站点，不用恢复。'); process.exit(0); }

if (!ALL && !want.length) {
  console.log(`归档中的站点（${list.length} 个）：`);
  for (const s of list) console.log(`  ${s.id}  ${String(s.domain).padEnd(24)} ${s.name}`);
  console.log('\n用法：node tools/unarchive-sites.js <域名或 id>   或   --all');
  console.log('★ 恢复只是让它重新出现在列表并恢复采集，历史数据一直都在。');
  process.exit(0);
}

const targets = ALL ? list : list.filter(s =>
  want.some(w => w === s.id || String(s.domain).toLowerCase().includes(String(w).toLowerCase()))
);

if (!targets.length) { console.error('没有匹配的归档站点：' + want.join(', ')); process.exit(1); }

const up = db.prepare('UPDATE sites SET archived=0, enabled=1 WHERE id=?');
for (const s of targets) {
  up.run(s.id);
  console.log(`✓ 已恢复 ${s.id}  ${s.domain}`);
}
console.log(`\n共恢复 ${targets.length} 个。统计后台刷新即可看到。`);
console.log('★ 各频道页面的统计代码不用改（它们本来就还在正常上报）。');

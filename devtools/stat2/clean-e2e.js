'use strict';

const { DatabaseSync } = require('node:sqlite');
const db = new DatabaseSync(process.env.DB_FILE || '/app/data/stats.db');
const g = (s, ...a) => { try { return db.prepare(s).get(...a); } catch (e) { return { ERR: e.message }; } };
const r = (s, ...a) => { try { return db.prepare(s).run(...a).changes; } catch (e) { return 'ERR'; } };

const T_PATH = '/__e2e__';
const V = 'e2e-verify-%';

const before = {
  detail: g('SELECT COUNT(*) c FROM visits_202611 WHERE path=?', T_PATH).c,
  sess: g('SELECT COUNT(*) c FROM sessions WHERE vid LIKE ?', V).c,
  agg: g("SELECT COUNT(*) c FROM agg_day WHERE dim='path' AND key=?", T_PATH).c,
};



const d1 = r('DELETE FROM visits_202611 WHERE path=?', T_PATH);
const d2 = r('DELETE FROM sessions WHERE vid LIKE ?', V);
const d3 = r("DELETE FROM agg_day WHERE dim='path' AND key=?", T_PATH);
const d4 = r("DELETE FROM agg_day WHERE dim='region' AND key=''");

const T = require('../../stat2/lib/time');
let d5 = 0;
for (const t of T.existingTables(db)) d5 += (r(`DELETE FROM ${t} WHERE path=?`, T_PATH) || 0);

console.log('清理结果:');
console.log(`  明细 ${before.detail} → ${g('SELECT COUNT(*) c FROM visits_202611 WHERE path=?', T_PATH).c}（删 ${d1}/${d5}）`);
console.log(`  会话 ${before.sess} → ${g('SELECT COUNT(*) c FROM sessions WHERE vid LIKE ?', V).c}（删 ${d2}）`);
console.log(`  聚合 ${before.agg} → ${g("SELECT COUNT(*) c FROM agg_day WHERE dim='path' AND key=?", T_PATH).c}（删 ${d3}，顺手清空 region '' 行 ${d4}）`);
console.log(`  当前总量: pv=${g("SELECT COUNT(*) c FROM visits_202611 WHERE event='pv'").c} 会话=${g('SELECT COUNT(*) c FROM sessions').c} UV=${g('SELECT COUNT(DISTINCT vid) c FROM sessions').c}`);

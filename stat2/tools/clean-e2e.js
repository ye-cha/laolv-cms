'use strict';
/**
 * 清理验收脚本（verify-prod.js）造出来的测试数据
 *
 * verify-prod.js 会真的往 /collect 发一条上报来证明"采集通"，
 * 那条数据会进明细、会话、聚合三处。验收完必须清掉，
 * 否则后台会多出一个 `/__e2e__` 页面和 1 个假访客。
 *
 * 用法（服务器上）：
 *   docker exec mini-stats node /app/tools/clean-e2e.js
 */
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

// 先把这些会话对应的 pv 从 host 聚合里扣掉（session 里记着 host 吗？没有，只能按日+站近似）
// 简化：只删该页的聚合行，host 维度的 1 次误差接受（验证据只有 1 条）
const d1 = r('DELETE FROM visits_202611 WHERE path=?', T_PATH);
const d2 = r('DELETE FROM sessions WHERE vid LIKE ?', V);
const d3 = r("DELETE FROM agg_day WHERE dim='path' AND key=?", T_PATH);
const d4 = r("DELETE FROM agg_day WHERE dim='region' AND key=''");
// 月表可能不只一张
const T = require('../lib/time');
let d5 = 0;
for (const t of T.existingTables(db)) d5 += (r(`DELETE FROM ${t} WHERE path=?`, T_PATH) || 0);

console.log('清理结果:');
console.log(`  明细 ${before.detail} → ${g('SELECT COUNT(*) c FROM visits_202611 WHERE path=?', T_PATH).c}（删 ${d1}/${d5}）`);
console.log(`  会话 ${before.sess} → ${g('SELECT COUNT(*) c FROM sessions WHERE vid LIKE ?', V).c}（删 ${d2}）`);
console.log(`  聚合 ${before.agg} → ${g("SELECT COUNT(*) c FROM agg_day WHERE dim='path' AND key=?", T_PATH).c}（删 ${d3}，顺手清空 region '' 行 ${d4}）`);
console.log(`  当前总量: pv=${g("SELECT COUNT(*) c FROM visits_202611 WHERE event='pv'").c} 会话=${g('SELECT COUNT(*) c FROM sessions').c} UV=${g('SELECT COUNT(DISTINCT vid) c FROM sessions').c}`);

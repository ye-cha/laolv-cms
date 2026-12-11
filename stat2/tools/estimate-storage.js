'use strict';
/**
 * 存储容量估算
 *
 *   node tools/estimate-storage.js [每日PV] [每日新访客占比%]
 *
 * 为什么要单独算这个：录屏是唯一一个"体积大 + 增长快 + 用户看不见"的采集项。
 * 开着 10% 采样听起来很保守，但一天 10 万 PV 的站点，一年下来是几十 GB。
 * 这个脚本把真实实测的单段体积代进去，给出不同采样率下的日/月/年增量，
 * 让你在**开启之前**就知道要多少盘。
 *
 * 单段体积来自真实实测（gzip 后，就是库里实际存的大小）：
 *   简单页 219 节点   → 5.8 KB
 *   liulanqi 首页 1129 节点 → 39.5 KB
 *   liulanqi 长列表页 1817 节点 → 72.5 KB
 *
 * 录制规则（见 lib/agent.js，改之前先读那段）：
 *   ① 每个页面加载按采样率 roll 一次
 *   ② 同一浏览器最多录 2 段（localStorage._msrec 计数，**永不清零**）
 *   ③ 每段 ≤30 秒 或 2000 事件；页面切到后台立即停
 */

const PV_PER_DAY = parseInt(process.argv[2], 10) || 100000;
// 第二个参数按百分数传（30 表示 30%）
const NEW_RATE = (function () {
  const v = parseFloat(process.argv[3]);
  return Number.isFinite(v) && v > 0 ? (v > 1 ? v / 100 : v) : 0.3;
})();

// 实测：按站点典型页面加权。多数站点以首页/文章页为主，取 50 KB
const KB_PER_REC = 50;

const PV_PER_UV = 2.5;                  // 典型 PV/UV
const MAX_REC_PER_VISITOR = 2;
// 跟 lib/retention.js 的默认值保持一致，估出来才是真实会占用多少
const DETAIL_KEEP_DAYS = 90;            // visits 明细保留（sites.retention_days 默认 90）
const REC_KEEP_DAYS = 30;               // 录屏保留（REC_KEEP_DAYS 默认 30）
const SESS_KEEP_DAYS = 365;             // 会话保留

// 明细每行约 630 字节（数据 + 索引，按现有库实测反推）
const BYTES_PER_ROW = 630;
const ROWS_PER_PV = 1.5;                // 每次浏览约 1.5 行（pv + leave + 少量 click/ev）
const SESSION_BYTES = 200;              // sessions 每行

const uv = Math.round(PV_PER_DAY / PV_PER_UV);
const newUv = Math.round(uv * NEW_RATE);
const newPv = Math.round(PV_PER_DAY * NEW_RATE);   // 新访客贡献的浏览数（稳态估算）

// 入参一律是「字节」，避免中间单位混乱算错量级
const KB_ = 1024, MB_ = 1024 * 1024, GB_ = 1024 * 1024 * 1024;
const kb = n => n >= GB_ ? (n / GB_).toFixed(2) + ' GB'
  : n >= MB_ ? (n / MB_).toFixed(0) + ' MB' : (n / KB_).toFixed(0) + ' KB';
const mb = kb;
const REC_BYTES = KB_PER_REC * KB_;    // 单段录制的字节数

console.log('='.repeat(74));
console.log(`存储估算   每日 ${PV_PER_DAY.toLocaleString()} PV   新访客占比 ${(NEW_RATE * 100).toFixed(0)}%`);
console.log('='.repeat(74));
console.log(`推算：每日访客(UV) ≈ ${uv.toLocaleString()}，其中新访客 ≈ ${newUv.toLocaleString()}`);
console.log(`单段录制按 ${KB_PER_REC} KB 计（实测：简单页 6KB / 首页 40KB / 长列表页 72KB）`);
console.log(`录屏上限：每访客最多 ${MAX_REC_PER_VISITOR} 段（浏览器计数永不清零，所以总量有天花板）\n`);

console.log('【录屏】不同采样率下的增量');
console.log('-'.repeat(74));
console.log('采样率'.padEnd(8) + '第一天'.padEnd(14) + '稳定后/天'.padEnd(14) + '稳定后/月'.padEnd(14) + '稳定后/年');
for (const p of [1, 0.05, 0.1, 0.2, 0.5]) {
  const pct = p * 100;
  // 第一天：全站访客都没录过，段数 = min(总浏览×采样率, 访客数×2)
  const day1 = Math.min(PV_PER_DAY * p, uv * MAX_REC_PER_VISITOR);
  // 稳态：只有新访客还会录
  const steady = Math.min(newPv * p, newUv * MAX_REC_PER_VISITOR);
  const perDay = steady * KB_PER_REC;
  console.log(
    (pct + '%').padEnd(8) +
    mb(day1 * REC_BYTES).padEnd(14) +
    mb(perDay * KB_).padEnd(14) +
    mb(perDay * 30 * KB_).padEnd(14) +
    mb(perDay * 365 * KB_)
  );
}

console.log('\n【访问明细】不受采样率影响');
console.log('-'.repeat(74));
const dayRows = PV_PER_DAY * ROWS_PER_PV;
const detailPerDay = dayRows * BYTES_PER_ROW;
const sessPerDay = uv * SESSION_BYTES;
console.log(`每天新增 ${Math.round(dayRows).toLocaleString()} 行明细 ≈ ${mb(detailPerDay)}`);
console.log(`保留 ${DETAIL_KEEP_DAYS} 天 → 稳态约 ${mb(detailPerDay * DETAIL_KEEP_DAYS)}`);
console.log(`sessions 每天 ${newUv ? uv.toLocaleString() : 0} 行 ≈ ${mb(sessPerDay)}，按 ${SESS_KEEP_DAYS} 天 ≈ ${mb(sessPerDay * SESS_KEEP_DAYS)}`);

console.log(`\n【总计】稳态磁盘占用（明细 ${DETAIL_KEEP_DAYS} 天 / 录屏 ${REC_KEEP_DAYS} 天 / 会话 ${SESS_KEEP_DAYS} 天）`);
console.log('-'.repeat(74));
for (const p of [1, 0.2, 0.1, 0.05, 0.01]) {
  const pct = p * 100;
  const steadyBytes = Math.min(newPv * p, newUv * MAX_REC_PER_VISITOR) * REC_BYTES;
  // 两种情形：录屏按默认保留期清理 vs 不清理（不清理时磁盘会一路涨）
  const recClean = steadyBytes * REC_KEEP_DAYS;
  const base = detailPerDay * DETAIL_KEEP_DAYS + sessPerDay * SESS_KEEP_DAYS;
  console.log(`采样 ${String(pct + '%').padEnd(6)} 按默认保留期: ${mb(base + recClean).padEnd(11)}` +
    `  录屏永不清理(1年后): ${mb(base + steadyBytes * 365)}`);
}
console.log('\n提示：recordings 已有清理机制（lib/retention.js，每天 04:10 跑）。');
console.log('   环境变量可调：REC_KEEP_DAYS=30 REC_MAX_MB=5000 SESS_KEEP_DAYS=365');
console.log('   采样率在后台「配置」页调，改完 1 分钟内生效，网站代码不用动。');

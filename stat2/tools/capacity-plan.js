'use strict';
/**
 * 平台容量评估：多站点、不开录屏时，要多少磁盘和多宽的带宽
 *
 *   node tools/capacity-plan.js [站数] [每站每日IP] [PV/UV]
 *
 * 例：node tools/capacity-plan.js 1000 1000 2.5
 *     = 1000 个站，每站每天 1000 个独立 IP
 *
 * 所有常数都是**实测**得来的，不是拍的：
 *   明细每行 616 B   含全部索引（dbstat 实测：72.77 MB / 123869 行）
 *   会话每行 394 B   含全部索引（dbstat 实测：37.33 MB / 94746 行）
 *   agg_day 每行 99 B、agg_hour 每行 80 B
 *   每次浏览 2 行明细   实测事件构成 pv 50.5% + leave 49.1%
 *   一次浏览流量 1765 B  实测 /collect：PV 请求 729 + 响应 265 + leave 请求 506 + 响应 265
 *   s.js 768 B          实测 368 B 内容 + 约 400 B HTTP 头
 *
 * 带宽口径：「1M 带宽」按 1 Mbps = 128 KB/s 算（云厂商按 Mbps 卖，
 * 这是国内最常见的意思）。如果你说的是 1 MB/s，把结果除以 8。
 */

const SITES = parseInt(process.argv[2], 10) || 1000;
const IP_PER_SITE = parseInt(process.argv[3], 10) || 1000;
const PV_PER_UV = parseFloat(process.argv[4]) || 2.5;

// ── 实测常数 ──
const B_ROW_DETAIL = 616;      // 明细每行（含索引）
const B_ROW_SESSION = 394;     // 会话每行（含索引）
const B_AGG_DAY = 99;
const B_AGG_HOUR = 80;
const ROWS_PER_PV = 2;         // pv + leave
const SESSION_PER_UV = 1.1;
const AGG_DAY_PER_SITE_DAY = 57;    // 实测：15 种维度合计
const AGG_HOUR_PER_SITE_DAY = 12;
const B_PER_VISIT_NET = 1765;       // 一次浏览的网络流量（含响应）
const B_SJS = 768;
const SJS_HIT_MISS = 0.3;           // 30% 命中缓存、70% 要下载

// 保留期（与 lib/retention.js 默认一致）
const DETAIL_KEEP = 90;
const SESS_KEEP = 365;

const DAY = 86400;
const KB = 1024, MB = KB * 1024, GB = MB * 1024, TB = GB * 1024;
function h(n) {
  if (n >= TB) return (n / TB).toFixed(2) + ' TB';
  if (n >= GB) return (n / GB).toFixed(1) + ' GB';
  if (n >= MB) return (n / MB).toFixed(0) + ' MB';
  return (n / KB).toFixed(0) + ' KB';
}
function bw(bytesPerSec) {
  const kbps = bytesPerSec * 8 / 1000;
  return kbps >= 1000 ? (kbps / 1000).toFixed(1) + ' Mbps' : kbps.toFixed(0) + ' kbps';
}

// ── 每日量 ──
const uvDay = SITES * IP_PER_SITE;
const pvDay = Math.round(uvDay * PV_PER_UV);
const rowDay = pvDay * ROWS_PER_PV;
const sessDay = Math.round(uvDay * SESSION_PER_UV);

const detailDay = rowDay * B_ROW_DETAIL;
const sessDayB = sessDay * B_ROW_SESSION;
const aggDayB = SITES * AGG_DAY_PER_SITE_DAY * B_AGG_DAY;
const aggHourB = SITES * AGG_HOUR_PER_SITE_DAY * B_AGG_HOUR;
const totalDay = detailDay + sessDayB + aggDayB + aggHourB;

// ── 网络 ──
const visitNetDay = pvDay * B_PER_VISIT_NET;
const sjsNetDay = uvDay * SJS_HIT_MISS * B_SJS;
const netDay = visitNetDay + sjsNetDay;
const avgBps = netDay / DAY;

console.log('='.repeat(78));
console.log(`容量评估  ${SITES} 个站 × 每站每日 ${IP_PER_SITE} IP    PV/UV = ${PV_PER_UV}`);
console.log('='.repeat(78));
console.log(`每天：${uvDay.toLocaleString()} 个独立访客 → ${pvDay.toLocaleString()} PV → ${rowDay.toLocaleString()} 行明细`);
console.log(`      ${sessDay.toLocaleString()} 条会话\n`);

console.log('【磁盘】');
console.log('-'.repeat(78));
const line = (k, v, d) => console.log('  ' + k.padEnd(22) + v.padStart(12) + '   ' + (d || ''));
line('明细（保留 90 天）', h(detailDay), `每天 ${h(detailDay)}，稳态 ${h(detailDay * DETAIL_KEEP)}`);
line('会话（保留 365 天）', h(sessDayB), `每天 ${h(sessDayB)}，稳态 ${h(sessDayB * SESS_KEEP)}`);
line('日聚合（永久）', h(aggDayB), `一年 ${h(aggDayB * 365)}`);
line('小时聚合', h(aggHourB), '一年 ' + h(aggHourB * 365));
console.log('  ' + '─'.repeat(74));
line('一个月净增', h(totalDay * 30), '按默认保留期，第 30 天左右');
line('稳定态总量', h(detailDay * DETAIL_KEEP + sessDayB * SESS_KEEP + aggDayB * 365), '跑满保留期后不再增长（明细/会话滚动删除，聚合永久增长）');

console.log('\n【带宽】');
console.log('-'.repeat(78));
line('每天流量', h(netDay), `其中上报 ${h(visitNetDay)}、s.js ${h(sjsNetDay)}`);
line('平均带宽', bw(avgBps), `约 ${(avgBps / 1024).toFixed(0)} KB/s`);
for (const k of [3, 6, 10]) {
  line(`峰值（平均 ×${k}）`, bw(avgBps * k), `${(avgBps * k / 1024).toFixed(0)} KB/s`);
}
line('每秒请求数', (rowDay / DAY).toFixed(0) + ' QPS', `峰值约 ${Math.round(rowDay / DAY * 6)} QPS`);

// ── 结论对照 ──
console.log('\n【1M 带宽够不够】');
console.log('-'.repeat(78));
const cap1M = 128 * 1024;   // 1 Mbps = 128 KB/s
const usePct = avgBps / cap1M * 100;
console.log(`  1M 带宽 = 128 KB/s。平均要用 ${(avgBps / 1024).toFixed(0)} KB/s，占 ${usePct.toFixed(0)}%`);
const peak6 = avgBps * 6 / cap1M;
console.log(`  峰值（×6）需要 ${(avgBps * 6 / 1024).toFixed(0)} KB/s = 1M 的 ${peak6.toFixed(1)} 倍`);
console.log(`  ${peak6 > 1.2 ? '✗ 不够。峰值会明显超，上报会排队/超时，数据会丢。' : '✓ 勉强够，但没有余量。'}`);
const need = Math.ceil(avgBps * 6 / 1024 / 128);   // 按 Mbps
console.log(`  → 至少 ${need} Mbps（留 6 倍峰值余量），建议 ${Math.max(5, need)} Mbps 起`);

console.log('\n【但带宽往往不是最先撞墙的】');
console.log('-'.repeat(78));
console.log(`  每天 ${rowDay.toLocaleString()} 行写入 = 平均 ${(rowDay / DAY).toFixed(0)} 行/秒，峰值 ${Math.round(rowDay / DAY * 6)} 行/秒`);
console.log(`  SQLite 单文件 + Node 单进程，1 核 CPU 在峰值 ${Math.round(rowDay / DAY * 6)} 行/秒时会明显排队`);
console.log(`  稳定态 ${h(detailDay * DETAIL_KEEP + sessDayB * SESS_KEEP + aggDayB * 365)} 单文件，备份/迁移/VACUUM 都很痛苦`);
console.log('  → 这个规模建议：4 核 8G 起、SSD 500G 起，且不要和业务站点挤同一台');

console.log('\n【同步 SQLite 的查询阻塞：比带宽更危险】');
console.log('-'.repeat(78));
console.log('  node:sqlite 是同步 API。一个慢查询会把整个 Node 进程卡住，');
console.log('  这期间所有上报请求都在排队 —— 卡 12 秒就丢 12 秒的数据。');
console.log('');
console.log('  实测（真实库 liulanqi 52 万行 / 4 个月）：');
console.log('    页面排行 走 agg_day 预聚合 ............... 47 ms   ✓');
console.log('    页面排行 扫明细（跨月 UNION）............ 12,728 ms   ✗');
console.log('    UV COUNT(DISTINCT vid) 跨月 ............. 1,683 ms   ✗');
console.log('');
console.log('  规律：**不带筛选条件走预聚合，很快；一带筛选条件就得扫明细，秒级**。');
console.log(`  本规模下单站一个月 ${(2500 * 30 * 2 / 1000).toFixed(0)}k 行，扫明细约 150-400 ms；`);
console.log('  跨月（90 天）会更慢，且随表内总行数增长。');
console.log('  → 筛选查询必须限制时间范围（默认不跨月），或给 (site_id,event,path,ts) 加索引。');

console.log('\n【能砍掉的：两个大优化】');
console.log('-'.repeat(78));
const halfRow = pvDay;
console.log('  ① leave 不写明细表');
console.log(`     现状每次浏览写 2 行（pv + leave）。leave 只用来算滚动深度，`);
console.log(`     完全可以只更新会话表。明细 ${h(detailDay * DETAIL_KEEP)} → ${h(halfRow * B_ROW_DETAIL * DETAIL_KEEP)}（省 ${h(detailDay * DETAIL_KEEP / 2)}）`);
console.log(`     带宽同时省 ${h(pvDay * (506 + 265))}/天（约 ${((506 + 265) / B_PER_VISIT_NET * 100).toFixed(0)}%）`);
console.log('  ② 精简索引');
console.log(`     现在 6 个索引占空间 34%（实测 24.4 / 72.8 MB）。`);
console.log(`     idx_vid 是全局 (vid, ts) 不带 site_id，多站场景价值低，可换成 (site_id, vid)。`);
console.log(`     砍掉后约省 ${h((detailDay * DETAIL_KEEP) * 0.1)}。`);

// ── 换算表 ──
console.log('\n【不同规模对照】');
console.log('-'.repeat(78));
console.log('  站数×每站IP'.padEnd(20) + '每天PV'.padStart(12) + '一个月净增'.padStart(14) + '平均带宽'.padStart(12) + '峰值×6'.padStart(12));
for (const [s, ip] of [[100, 1000], [300, 1000], [500, 1000], [1000, 1000], [1000, 2000]]) {
  const uv = s * ip, pv = Math.round(uv * PV_PER_UV);
  const d = pv * ROWS_PER_PV * B_ROW_DETAIL + Math.round(uv * SESSION_PER_UV) * B_ROW_SESSION +
    s * AGG_DAY_PER_SITE_DAY * B_AGG_DAY + s * AGG_HOUR_PER_SITE_DAY * B_AGG_HOUR;
  const net = pv * B_PER_VISIT_NET + uv * SJS_HIT_MISS * B_SJS;
  console.log('  ' + `${s}×${ip}`.padEnd(18) + pv.toLocaleString().padStart(12) +
    h(d * 30).padStart(14) + bw(net / DAY).padStart(12) + bw(net / DAY * 6).padStart(12));
}
console.log('\n（「一个月净增」= 第 30 天的累计量；跑满保留期后明细/会话会滚动删除，不再增长）');

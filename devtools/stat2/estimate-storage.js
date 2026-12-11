'use strict';


const PV_PER_DAY = parseInt(process.argv[2], 10) || 100000;

const NEW_RATE = (function () {
  const v = parseFloat(process.argv[3]);
  return Number.isFinite(v) && v > 0 ? (v > 1 ? v / 100 : v) : 0.3;
})();


const KB_PER_REC = 50;

const PV_PER_UV = 2.5;                  
const MAX_REC_PER_VISITOR = 2;

const DETAIL_KEEP_DAYS = 90;            
const REC_KEEP_DAYS = 30;               
const SESS_KEEP_DAYS = 365;             


const BYTES_PER_ROW = 630;
const ROWS_PER_PV = 1.5;                
const SESSION_BYTES = 200;              

const uv = Math.round(PV_PER_DAY / PV_PER_UV);
const newUv = Math.round(uv * NEW_RATE);
const newPv = Math.round(PV_PER_DAY * NEW_RATE);   


const KB_ = 1024, MB_ = 1024 * 1024, GB_ = 1024 * 1024 * 1024;
const kb = n => n >= GB_ ? (n / GB_).toFixed(2) + ' GB'
  : n >= MB_ ? (n / MB_).toFixed(0) + ' MB' : (n / KB_).toFixed(0) + ' KB';
const mb = kb;
const REC_BYTES = KB_PER_REC * KB_;    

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
  
  const day1 = Math.min(PV_PER_DAY * p, uv * MAX_REC_PER_VISITOR);
  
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
  
  const recClean = steadyBytes * REC_KEEP_DAYS;
  const base = detailPerDay * DETAIL_KEEP_DAYS + sessPerDay * SESS_KEEP_DAYS;
  console.log(`采样 ${String(pct + '%').padEnd(6)} 按默认保留期: ${mb(base + recClean).padEnd(11)}` +
    `  录屏永不清理(1年后): ${mb(base + steadyBytes * 365)}`);
}
console.log('\n提示：recordings 已有清理机制（lib/retention.js，每天 04:10 跑）。');
console.log('   环境变量可调：REC_KEEP_DAYS=30 REC_MAX_MB=5000 SESS_KEEP_DAYS=365');
console.log('   采样率在后台「配置」页调，改完 1 分钟内生效，网站代码不用动。');

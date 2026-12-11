'use strict';

const OFF = 8 * 3600;   // 秒

function parts(ts) {
  const d = new Date((ts + OFF) * 1000);
  return {
    y: d.getUTCFullYear(), m: d.getUTCMonth() + 1, d: d.getUTCDate(),
    hh: String(d.getUTCHours()).padStart(2, '0'),
    mm: String(d.getUTCMinutes()).padStart(2, '0'),
  };
}

function rel(ts, now) {
  const t = Number(ts) || 0;
  if (!t) return '';
  const n = now || Math.floor(Date.now() / 1000);
  const diff = n - t;
  if (diff < 60) return '刚刚';
  if (diff < 3600) return Math.floor(diff / 60) + ' 分钟前';
  if (diff < 86400) return Math.floor(diff / 3600) + ' 小时前';
  const p = parts(t), q = parts(n);
  if (diff < 172800) return '昨天 ' + p.hh + ':' + p.mm;
  if (p.y === q.y) return p.m + '月' + p.d + '日';
  return p.y + '年' + p.m + '月';
}

function full(ts) {
  const p = parts(Number(ts) || 0);
  return `${p.y}-${String(p.m).padStart(2, '0')}-${String(p.d).padStart(2, '0')} ${p.hh}:${p.mm}`;
}

function day(ts) {
  const p = parts(Number(ts) || 0);
  if (!p.y) return '';
  return `${p.y}-${String(p.m).padStart(2, '0')}-${String(p.d).padStart(2, '0')}`;
}

/**
 * 东八区「某天 0 点」对应的 UTC 秒。
 *
 * ★ 不要在业务代码里就地写 `Math.floor(Date.now()/1000) - x` 来算"今天"：
 *   容器跑的是 UTC，那样算出来的是"UTC 今天"，而用户看的是北京时间，
 *   于是每天 08:00 之前的所有"今日"统计都是错的（差一整天）。
 *   本项目的唯一口径见 docs/时间与时区-唯一口径.md。
 */
function dayStart(ts) {
  const t = Number(ts) || Math.floor(Date.now() / 1000);
  return Math.floor((t + OFF) / 86400) * 86400 - OFF;
}

/** 东八区的"第几天"（自 1970 起的整数日序号），用于按天分组 */
function dayIndex(ts) {
  const t = Number(ts) || 0;
  return Math.floor((t + OFF) / 86400);
}

module.exports = { rel, full, day, parts, dayStart, dayIndex, OFF };

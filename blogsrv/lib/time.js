'use strict';

const OFFSET_MS = 8 * 3600 * 1000;

function parseUtc(s) {
  const str = String(s == null ? '' : s).trim();
  if (!str) return null;
  if (/Z$/i.test(str) || /[+-]\d{2}:?\d{2}$/.test(str)) {
    const t = Date.parse(str);
    return Number.isFinite(t) ? t : null;
  }
  const m = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?)?$/.exec(str);
  if (!m) return null;
  const y = +m[1], mo = +m[2], d = +m[3];
  if (mo < 1 || mo > 12 || d < 1 || d > 31) return null;
  return Date.UTC(y, mo - 1, d, +(m[4] || 0), +(m[5] || 0), +(m[6] || 0));
}

function toStr(ms) {
  return new Date(ms).toISOString().replace('T', ' ').slice(0, 19);
}

function bj(s) {
  if (!s) return '';
  const t = parseUtc(s);
  if (t === null) return String(s);
  return toStr(t + OFFSET_MS);
}

function day(s) {
  const v = bj(s);
  return v ? v.slice(0, 10) : '';
}

function minute(s) {
  const v = bj(s);
  return v ? v.slice(0, 16) : '';
}

/**
 * unix 秒 → 北京时间 `2026-11-25 19:40`。没值返回 `—`。
 *
 * ★ 为什么必须有这个函数：容器跑 **UTC**，`new Date(ts*1000).getHours()`
 *   拿到的是 UTC 小时，于是后台所有时间比北京时间**早 8 小时**
 *   （"明明刚做的，显示 3 小时前"）。本地开发机是东八区，这个错在本地永远看不见。
 *   2026-11-25 后台的 `fmtTs()` 就是这么写的，本次统一收口到这里。
 */
function fromSec(ts) {
  const n = Number(ts) || 0;
  if (!n) return '—';
  return toStr(n * 1000 + OFFSET_MS).slice(0, 16);
}

function ymd(s) {
  const d = day(s);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) return null;
  return [Number(d.slice(0, 4)), Number(d.slice(5, 7)), Number(d.slice(8, 10))];
}

function nowBj() {
  return toStr(Date.now() + OFFSET_MS);
}

function todayBj() {
  return nowBj().slice(0, 10);
}

function yearMonthBj(s) {
  const d = day(s);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) return null;
  return { y: Number(d.slice(0, 4)), m: Number(d.slice(5, 7)) };
}

function rel(s, nowMs) {
  const t = typeof s === 'number' ? s : parseUtc(s);
  if (t === null) return '';
  const diff = Math.floor(((nowMs === undefined ? Date.now() : nowMs) - t) / 1000);
  if (diff < 60) return '刚刚';
  if (diff < 3600) return Math.floor(diff / 60) + ' 分钟前';
  if (diff < 86400) return Math.floor(diff / 3600) + ' 小时前';
  if (diff < 86400 * 30) return Math.floor(diff / 86400) + ' 天前';
  return day(s);
}

module.exports = {
  OFFSET_MS, parseUtc, toStr, bj, day, minute, ymd, fromSec,
  nowBj, todayBj, yearMonthBj, rel,
};

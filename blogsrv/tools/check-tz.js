#!/usr/bin/env node
/**
 * P0-11 / G8 闸门：时间对不对，机器算，不靠眼看
 * ===========================================================================
 * 三条断言，全绿才算过（沿用 RULES-1：0 项通过不是通过，SKIP 只许给「版式不匹配」）：
 *
 *   T1 契约：库里 `published_at` 必须是真 UTC 时刻，不许再出现导入占位块 09:00:00
 *   T2 换算：`T.bj()` 把已知 UTC 时刻换成北京墙上时间，逐条核对（含跨天）
 *   T3 端到端：挑一篇 UTC 小时 ≥16 的已发布文章，抓真实 HTML，
 *      页面上的「YYYY年M月D日」必须等于 UTC 日期 +1 天 —— 这才叫"21:00 发的不显示成前天"
 *
 * 跑法：
 *   node tools/check-tz.js                                  # 只查库与换算
 *   BASE=https://your-site.example node tools/check-tz.js       # 再加端到端抓页
 *   node tools/check-tz.js --db /path/to/content.db
 *
 * ★ T3 只在给了 BASE 时跑。没给就记 SKIP 并**明确写原因**，不算通过。
 */
'use strict';

const path = require('node:path');
const http = require('node:http');
const https = require('node:https');
const { DatabaseSync } = require('node:sqlite');
const T = require(path.join(__dirname, '..', 'lib', 'time'));

function arg(name, dflt) {
  const i = process.argv.indexOf('--' + name);
  if (i < 0) return dflt;
  const v = process.argv[i + 1];
  return (v && !v.startsWith('--')) ? v : true;
}
const DB = String(arg('db', process.env.CONTENT_DB || path.join(__dirname, '..', 'data', 'content.db')));
const BASE = String(process.env.BASE || arg('base', '') || '').replace(/\/+$/, '');

const pass = [], fail = [], skip = [];
const ok = (id, msg) => { pass.push(id + ' ' + msg); };
const no = (id, msg) => { fail.push(id + ' ' + msg); };
const sk = (id, why) => { skip.push(id + ' ' + why); };

const db = new DatabaseSync(DB, { readOnly: true });

/* ── T1 契约：导入占位块必须清零 ─────────────────────────────────────── */
{
  const bad = db.prepare(`SELECT COUNT(*) n FROM contents
      WHERE published_at IS NOT NULL AND published_at <> ''
        AND substr(published_at, 12, 8) = '09:00:00'`).get().n;
  if (bad === 0) ok('T1', '库里没有 09:00:00 占位块');
  else no('T1', '仍有 ' + bad + ' 行 published_at = 09:00:00（导入时把北京 9 点当 UTC 写了，跑 tools/migrate-tz.js --apply）');
}

/* ── T2 换算：逐条核对 bj() ─────────────────────────────────────────── */
{
  const cases = [
    ['2026-09-03 20:17:21', '2026-09-04 04:17:21', '跨天：晚上发的不许显示成当天夜里'],
    ['2026-12-02 04:53:47', '2026-12-02 12:53:47', '同日：常规定时'],
    ['2026-01-01 00:00:00', '2026-01-01 08:00:00', '年首零点'],
    ['2025-12-31 16:00:00', '2026-01-01 00:00:00', '跨年'],
    ['2024-02-28 20:00:00', '2024-02-29 04:00:00', '闰年'],
  ];
  let bad = 0;
  for (const [inp, want, why] of cases) {
    const got = T.bj(inp);
    if (got !== want) { bad++; console.log('    ✗ bj(' + inp + ') = ' + got + '，应为 ' + want + '（' + why + '）'); }
  }
  if (!bad) ok('T2', cases.length + ' 条换算全对（含跨天/跨年/闰年）');
  else no('T2', bad + ' 条换算错');
}

/* ── T3 端到端：真实页面上的日期 ─────────────────────────────────────── */
if (!BASE) {
  sk('T3', '未提供 BASE（端到端抓页没跑）—— 给 BASE=https://站点 再跑一遍');
} else {
  /* 挑 UTC 小时 ≥16 的：这类 +8 之后必然跨天，是唯一能一眼看出偏置的行。
     ★ 只取有真秒数的（导入占位块时刻固定，分辨力差）。 */
  const row = db.prepare(`SELECT id, slug, published_at FROM contents
      WHERE status='publish' AND COALESCE(deleted_at,'') = ''
        AND slug IS NOT NULL AND slug <> ''
        AND published_at IS NOT NULL AND published_at <> ''
        AND CAST(substr(published_at,12,2) AS INTEGER) >= 16
      ORDER BY published_at DESC LIMIT 1`).get();

  if (!row) {
    no('T3', '库里找不到 UTC 小时 ≥16 的已发布文章，无法端到端验证（这是选样失败，不是通过）');
  } else {
    const want = T.bj(row.published_at).slice(0, 10);          // 2026-09-04
    const [y, m, d] = want.split('-').map(Number);
    const wantCn = y + '年' + m + '月' + d + '日';
    const url = BASE + '/' + row.slug + '.html';
    getText(url).then(({ code, body }) => {
      if (code !== 200) { no('T3', url + ' 返回 ' + code + '，抓不到页面'); return finish(); }
      const got = (body.match(/\d{4}年\d{1,2}月\d{1,2}日/g) || []);
      if (got.includes(wantCn)) {
        ok('T3', '#' + row.id + ' 库里 ' + row.published_at + ' → 页面显示 ' + wantCn + '（+8h 生效）');
      } else if (got.length) {
        no('T3', '#' + row.id + ' 库里 ' + row.published_at + ' 应显示 ' + wantCn
          + '，页面实际是 ' + got.slice(0, 4).join(' / '));
      } else {
        no('T3', url + ' 页面上找不到任何中文日期，版式可能没渲染日期（改了版式要更新这条断言，不许静默跳过）');
      }
      finish();
    }).catch(e => { no('T3', url + ' 抓取失败：' + e.message); finish(); });
    return;   // 异步，交给 finish()
  }
}
finish();

function finish() {
  console.log('\n── G8 / P0-11 时间闸门 ──');
  for (const s of pass) console.log('  PASS  ' + s);
  for (const s of skip) console.log('  SKIP  ' + s);
  for (const s of fail) console.log('  FAIL  ' + s);
  const total = pass.length + fail.length + skip.length;
  console.log('\n合计 ' + total + ' 项：通过 ' + pass.length + '，失败 ' + fail.length + '，跳过 ' + skip.length);
  if (!total || fail.length || skip.length) {
    console.log('判决：FAIL（0 项通过、有 FAIL、或有 SKIP 都不算通过）');
    process.exit(1);
  }
  console.log('判决：PASS');
  process.exit(0);
}

/* ── 小工具：不引第三方库，只为了抓一段 HTML ─────────────────────────── */
function getText(url) {
  return new Promise((resolve, reject) => {
    const u = new URL(url);
    const mod = u.protocol === 'https:' ? https : http;
    const req = mod.get(u, { timeout: 15000, rejectUnauthorized: false,
      headers: { 'user-agent': 'laolv-check-tz/1.0' } }, (res) => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', c => { body += c; });
      res.on('end', () => resolve({ code: res.statusCode, body }));
    });
    req.on('timeout', () => { req.destroy(new Error('timeout 15s')); });
    req.on('error', reject);
  });
}

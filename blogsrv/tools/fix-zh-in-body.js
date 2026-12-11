#!/usr/bin/env node
/**
 * 修译文正文里残留的中文串
 *
 * 老站的 AI 翻译有几处系统性瑕疵（不是渲染问题，是数据本身）：
 *   ① 图片 alt 文本没翻：`![《纸上谈茶》之十六：做茶人的级别…](url)`
 *      —— 正文全译了，只有 alt 还是中文，屏幕上不显眼，但读屏软件和外链预览会带出来
 *   ② 少量正文词没翻：系列名、导航词、时间状语
 *
 * 处理顺序：
 *   A. 自动把 `![该文中文标题](` 换成 `![该文译名](` —— 覆盖绝大多数（同一篇文章的 alt 就是标题）
 *   B. 表驱动修剩下那些零散的词
 *
 * 不动 g153（俄语版是 3 万字长篇小说，只翻了开头，属于另案）、
 * 不动 g237（已单独重译整篇）。
 *
 * 用法：node tools/fix-zh-in-body.js [--apply]
 */
const path = require('path');
const { DatabaseSync } = require('node:sqlite');

const DB_FILE = process.env.CONTENT_DB || path.join(__dirname, '..', 'data', 'content.db');
const APPLY = process.argv.includes('--apply');
const SKIP_GID = new Set([153, 237]);
const now = new Date().toISOString().replace('T', ' ').slice(0, 19);

// B. 定点替换：正文里零散的中文词
const SPOT = {
  // 阿语：「关于我们 / 隐私政策」是 HTML 片段里的导航词
  'ar:109': [
    ['title="TD茶论坛介绍"', 'title="مقدمة منتدى شاي TD"'],
    ['title="论坛隐私政策"', 'title="سياسة الخصوصية للمنتدى"'],
    ['>关于我们<', '>من نحن<'],
    ['>隐私政策<', '>سياسة الخصوصية<'],
  ],
  // 韩语：时间状语漏翻
  'ko:122': [['这几年 동안', '요 몇 년 동안']],
  // 韩语：平台名（"小红书"在韩语里没有对应汉字词，必须音译）
  'ko:51': [
    ['"老吕谈茶"', '"라오뤼의 차 이야기"'],
    ['"茶人列传"', '"차인 열전"'],
    ['"纸上谈茶"', '"종이 위의 차"'],
    ['小红书', '샤오홍슈'],
  ],
};

const d = new DatabaseSync(DB_FILE);
d.exec('PRAGMA busy_timeout = 5000');

// 找出正文里含汉字的行（排除已修的）
const HAN = /[\u4e00-\u9fff]/;
const rows = [];
for (const l of ['en', 'es', 'fr', 'ru', 'ar', 'ko', 'ja']) {
  for (const r of d.prepare(
    `SELECT p.id, p.group_id, p.lang, p.title, p.content, c.title AS zt, c.content AS zc
       FROM poly_contents p JOIN contents c ON c.id = p.group_id
      WHERE p.lang=? AND p.status='publish' AND c.type='post'`
  ).all(l)) {
    if (!HAN.test(r.content || '')) continue;
    rows.push(r);
  }
}

let changed = 0;
const log = [];

for (const r of rows) {
  if (SKIP_GID.has(r.group_id)) continue;
  let ct = r.content;
  const before = ct;

  // A. 图片 alt：中文标题 → 译名
  const zt = (r.zt || '').trim();
  const pt = (r.title || '').trim();
  let altN = 0;
  if (zt && pt && zt !== pt) {
    const needle = `![${zt}](`;
    altN = ct.split(needle).length - 1;
    if (altN) ct = ct.split(needle).join(`![${pt}](`);
  }

  // B. 定点替换
  let spotN = 0;
  for (const [from, to] of (SPOT[`${r.lang}:${r.group_id}`] || [])) {
    const c = ct.split(from).length - 1;
    if (c) { ct = ct.split(from).join(to); spotN += c; }
  }

  if (ct === before) continue;
  changed++;
  const left = (ct.match(/[\u4e00-\u9fff]/g) || []).length;
  log.push(`  ${r.lang} g${r.group_id}  alt ${altN} 处${spotN ? ` + 定点 ${spotN} 处` : ''}  → 残余汉字 ${left}`);

  if (APPLY) {
    d.prepare('UPDATE poly_contents SET content=?, updated_at=?, manual_override=1, stale=0 WHERE id=?')
      .run(ct, now, r.id);
  }
}

console.log(log.join('\n'));
console.log('────────────────────────────');
console.log(`${APPLY ? '已修改' : '将修改'} ${changed} 篇正文`);
if (!APPLY) console.log('（预览。加 --apply 写库）');

// 列一下改完还含中文的（看看还剩什么）
if (APPLY) {
  const left = [];
  for (const r of rows) {
    if (SKIP_GID.has(r.group_id)) continue;
    const cur = d.prepare('SELECT content FROM poly_contents WHERE id=?').get(r.id).content || '';
    const n = (cur.match(/[\u4e00-\u9fff]/g) || []).length;
    if (n >= 3) left.push(`${r.lang} g${r.group_id} 汉字 ${n}`);
  }
  if (left.length) console.log('\n仍含中文（需人看）:\n  ' + left.join('\n  '));
}

#!/usr/bin/env node

const path = require('path');
const { DatabaseSync } = require('node:sqlite');

const DB_FILE = process.env.CONTENT_DB || path.join(__dirname, '..', 'data', 'content.db');
const APPLY = process.argv.includes('--apply');
const SKIP_GID = new Set([153, 237]);
const now = new Date().toISOString().replace('T', ' ').slice(0, 19);


const SPOT = {
  
  'ar:109': [
    ['title="TD茶论坛介绍"', 'title="مقدمة منتدى شاي TD"'],
    ['title="论坛隐私政策"', 'title="سياسة الخصوصية للمنتدى"'],
    ['>关于我们<', '>من نحن<'],
    ['>隐私政策<', '>سياسة الخصوصية<'],
  ],
  
  'ko:122': [['这几年 동안', '요 몇 년 동안']],
  
  'ko:51': [
    ['"老吕谈茶"', '"라오뤼의 차 이야기"'],
    ['"茶人列传"', '"차인 열전"'],
    ['"纸上谈茶"', '"종이 위의 차"'],
    ['小红书', '샤오홍슈'],
  ],
};

const d = new DatabaseSync(DB_FILE);
d.exec('PRAGMA busy_timeout = 5000');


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

  
  const zt = (r.zt || '').trim();
  const pt = (r.title || '').trim();
  let altN = 0;
  if (zt && pt && zt !== pt) {
    const needle = `![${zt}](`;
    altN = ct.split(needle).length - 1;
    if (altN) ct = ct.split(needle).join(`![${pt}](`);
  }

  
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

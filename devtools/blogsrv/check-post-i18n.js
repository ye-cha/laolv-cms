#!/usr/bin/env node
'use strict';


const path = require('path');
const { DatabaseSync } = require('node:sqlite');

const AV = process.argv.slice(2);
function arg(n, dflt) {
  const i = AV.indexOf('--' + n);
  if (i < 0) return dflt;
  const v = AV[i + 1];
  return v && !v.startsWith('--') ? v : true;
}
const DB = String(arg('db', process.env.CONTENT_DB || path.join(__dirname, '..', 'data', 'content.db')));
const ONLY = arg('lang', '');

const ALL_LANGS = ['tw', 'en', 'ja', 'ko', 'fr', 'es', 'ru', 'ar'];
const TARGET = ONLY ? [String(ONLY)] : ALL_LANGS;

let pass = 0, fail = 0;
const fails = [];
function ok(id, cond, msg) {
  if (cond) { pass++; console.log(`  PASS  ${id}  ${msg}`); }
  else { fail++; fails.push(id); console.log(`  FAIL  ${id}  ${msg}`); }
  return cond;
}

const d = new DatabaseSync(DB, { readOnly: true });
const PUB = "status='publish' and deleted_at is null";
console.log(`\n=== 博客文章多语闸门  ${DB} ===\n`);


const totalPost = d.prepare(`select count(*) n from contents where ${PUB} and type='post'`).get().n;
console.log(`已发布 post ${totalPost} 篇；目标语种 ${TARGET.join(',')}`);
const cover = {};
for (const l of ALL_LANGS) {
  cover[l] = d.prepare(`select count(*) n from contents c where ${PUB} and c.type='post'
    and exists(select 1 from poly_contents p where p.group_id=c.id and p.lang=?)`).get(l).n;
}
for (const l of ALL_LANGS) {
  const n = cover[l];
  const pct = totalPost ? (n / totalPost * 100).toFixed(1) : '0.0';
  console.log(`   ${l}  ${n}/${totalPost}  (${pct}%)`);
}
console.log();
for (const l of TARGET) {
  ok('P1.' + l, totalPost > 0 && cover[l] === totalPost,
    `${l} 覆盖 ${cover[l]}/${totalPost}`);
}


const dups = d.prepare(`select group_id, lang, count(*) n from poly_contents
  group by group_id, lang having n > 1`).all();
ok('P2', dups.length === 0, `无重复 (group_id,lang)${dups.length ? '，实得 ' + dups.length + ' 组重复' : ''}`);


const orphan = d.prepare(`select count(*) n from poly_contents p
  where not exists(select 1 from contents c where c.id = p.group_id)`).get().n;
ok('P3', orphan === 0, `译文行都指向存在的内容${orphan ? '，' + orphan + ' 行悬空' : ''}`);


function marks(s) {
  s = String(s || '');
  return [
    (s.match(/```/g) || []).length,
    (s.match(/<img\b/gi) || []).length,
    (s.match(/\/uploads\/[^\s)"']+/g) || []).length,
    (s.match(/https?:\/\/[^\s)"']+/g) || []).length,
    (s.match(/<\/[a-z]+>/gi) || []).length,
  ];
}
let structBad = 0;
const structDetail = [];
for (const l of TARGET) {
  
  const rows = d.prepare(`select p.group_id, p.content tc, c.content zc
    from poly_contents p join contents c on c.id = p.group_id
    where p.lang=? and c.type='post' and c.status='publish' and c.deleted_at is null`).all(l);
  let bad = 0;
  for (const r of rows) {
    const a = marks(r.zc), b = marks(r.tc);
    if (a.join() !== b.join()) {
      bad++; structBad++;
      if (structDetail.length < 8) structDetail.push(`#${r.group_id}[${l}] 围栏${a[0]}/${b[0]} 图${a[1]}/${b[1]} 路径${a[2]}/${b[2]} 链接${a[3]}/${b[3]} 标签${a[4]}/${b[4]}`);
    }
  }
  console.log(`   ${l}: 已发布 ${rows.length} 篇，结构不符 ${bad} 篇`);
}
ok('P4', structBad === 0, `译文结构标记与中文一致${structBad ? '，' + structBad + ' 篇不符' : ''}`);
structDetail.forEach(x => console.log('        ' + x));


const bad5 = d.prepare("select count(*) n from poly_contents where content like '%覆興%'").get().n;
ok('P5', bad5 === 0, `无「覆興」错字${bad5 ? '，实得 ' + bad5 + ' 行' : ''}`);


const emptyTitle = d.prepare("select count(*) n from poly_contents where trim(coalesce(title,''))=''").get().n;
ok('P6', emptyTitle === 0, `title 均非空${emptyTitle ? '，' + emptyTitle + ' 行为空' : ''}`);


const tot = pass + fail;
console.log(`\n================ 多语闸门：${pass}/${tot} 通过 ================`);
if (fail) { console.log('失败项：' + fails.join(', ')); process.exit(1); }
if (pass === 0) { console.log('★ 0 项通过不是通过'); process.exit(1); }
process.exit(0);

#!/usr/bin/env node
'use strict';


const fs = require('fs');
const path = require('path');
const { DatabaseSync } = require('node:sqlite');

const AV = process.argv.slice(2);
function arg(n, d) {
  const i = AV.indexOf('--' + n);
  if (i < 0) return d;
  const v = AV[i + 1];
  return v && !v.startsWith('--') ? v : d;
}
const DB = String(arg('db', process.env.CONTENT_DB || path.join(__dirname, '..', 'data', 'content.db')));
const APPLY = AV.includes('--apply');
const OUT = String(arg('out', ''));


const INSTALL_FROM = String(arg('from', '2026-12-01 18:50:00'));
const INSTALL_TO = String(arg('to', '2026-12-01 19:20:00'));


const SEED_MARK = `(
      lower(coalesce(title,''))   like '%示例%'
   or lower(coalesce(title,''))   like '%演示%'
   or lower(coalesce(title,''))   like '%测试%'
   or lower(coalesce(title,''))   like '%demo%'
   or lower(coalesce(title,''))   like '%example%'
   or lower(coalesce(title,''))   like '%lorem%'
   or lower(coalesce(content,'')) like '%lorem ipsum%'
   or lower(coalesce(content,'')) like '%示例内容%'
   or lower(coalesce(content,'')) like '%这里是示例%'
   or lower(coalesce(excerpt,'')) like '%示例%'
 )`;

const ITEMS = [
  {
    key: 'demo-drafts',
    name: '安装示例草稿',
    sql: `select * from contents
          where status='draft' and created_at >= ? and created_at < ?
            and ${SEED_MARK}
          order by id`,
    args: [INSTALL_FROM, INSTALL_TO],
    
    cascade: (d, row) => {
      d.prepare('delete from poly_contents where group_id=?').run(row.id);
      d.prepare('delete from relationships where content_id=?').run(row.id);
      d.prepare('delete from content_values where content_id=?').run(row.id);
      d.prepare('delete from attachments where content_id=?').run(row.id);
      d.prepare('delete from autosaves where content_id=?').run(row.id);
    },
    del: (d, row) => d.prepare('delete from contents where id=?').run(row.id),
    
    guard: (row) => {
      const blob = [row.title, row.excerpt, row.content].map(v => String(v || '')).join('\n');
      if (!/示例|演示|测试|demo|example|lorem/i.test(blob)) {
        throw new Error('#' + row.id + ' "' + String(row.title).slice(0, 20)
          + '" 不含任何示例标记，拒绝删除（判据可能写松了）');
      }
    },
    show: (r) => `#${r.id} ${r.type}/${r.status} ${String(r.title).slice(0, 30)}`,
  },
  {
    key: 'spam-comments',
    name: '机器人垃圾评论',
    sql: `select * from comments
          where status='spam' and trim(lower(coalesce(body,'')))='spam honeypot'
          order by id`,
    args: [],
    cascade: (d, row) => d.prepare('delete from comment_votes where comment_id=?').run(row.id),
    del: (d, row) => d.prepare('delete from comments where id=?').run(row.id),
    show: (r) => `#${r.id} c=${r.content_id} ${String(r.author_name || '').slice(0, 14)} ${r.created_at}`,
  },
  {
    key: 'autosaves',
    name: '编辑过程自动保存快照',
    sql: `select * from autosaves order by id`,
    args: [],
    cascade: () => {},
    del: (d, row) => d.prepare('delete from autosaves where id=?').run(row.id),
    show: (r) => `#${r.id} c=${r.content_id} L=${r.chars} [${r.reason}] ${r.created_at}`,
  },
  {
    key: 'fake-users',
    name: '测试账号（假域名邮箱 + 零数据）',
    
    sql: `select * from users u
          where u.role <> 'admin'
            and (u.email like '%@example.com' or u.email like '%.local'
                 or u.email like '%-local.%' or u.email like '%@test.%'
                 or u.email like '%example.%' or u.email like '%@localhost')
            and not exists(select 1 from comments c where c.author_id = u.id)
            and not exists(select 1 from contents x where x.author_id = u.id)
            and not exists(select 1 from attachments a where a.user_id = u.id)
          order by u.id`,
    args: [],
    cascade: () => {},
    del: (d, row) => d.prepare('delete from users where id=?').run(row.id),
    show: (r) => `#${r.id} ${r.username} <${r.email}> ${r.created_at}`,
  },
];

function dump(rows) {
  return JSON.stringify(rows, null, 1);
}

const d = new DatabaseSync(DB);
d.exec('PRAGMA busy_timeout = 15000');

console.log(`\n=== 测试/示例数据清理  ${DB} ===`);
console.log(`模式：${APPLY ? '★ APPLY（会真删）' : '预览（不删任何东西）'}\n`);

const plan = [];
for (const it of ITEMS) {
  const rows = d.prepare(it.sql).all(...it.args);
  plan.push({ it, rows });
  console.log(`[${it.key}] ${it.name}：${rows.length} 行`);
  rows.slice(0, 6).forEach(r => console.log('    ' + it.show(r)));
  if (rows.length > 6) console.log(`    …余 ${rows.length - 6} 行`);
}

const total = plan.reduce((a, p) => a + p.rows.length, 0);
console.log(`\n合计待删 ${total} 行`);

if (!total) { console.log('✓ 没有需要清理的数据'); process.exit(0); }
if (!APPLY) {
  console.log('\n预览结束。要执行请加 --apply（会先把这些行完整导出成 JSON）');
  process.exit(0);
}


const outFile = OUT || path.join(require('os').tmpdir(), 'clean-test-data-' + Date.now() + '.json');
const payload = { db: DB, at: new Date().toISOString(), items: {} };
for (const p of plan) payload.items[p.it.key] = { name: p.it.name, rows: p.rows };
fs.writeFileSync(outFile, dump(payload), 'utf8');
console.log(`\n✓ 已导出 ${total} 行到 ${outFile}（恢复用，别删）`);

let deleted = 0;
d.exec('BEGIN');
try {
  for (const p of plan) {
    for (const row of p.rows) {
      if (typeof p.it.guard === 'function') p.it.guard(row);
      p.it.cascade(d, row);
      p.it.del(d, row);
      deleted++;
    }
  }
  d.exec('COMMIT');
} catch (e) {
  try { d.exec('ROLLBACK'); } catch (_) {}
  console.error('✗ 删除失败已回滚：' + e.message);
  console.error('  导出的 JSON 仍在 ' + outFile + '（未删任何行）');
  process.exit(1);
}
console.log(`✓ 已删 ${deleted} 行`);


console.log('\n=== 删后复核');
let bad = 0;
for (const it of ITEMS) {
  const n = d.prepare(it.sql).all(...it.args).length;
  const ok = n === 0;
  if (!ok) bad++;
  console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${it.key} 剩余 ${n}`);
}

const pubs = d.prepare("select count(*) n from contents where type='post' and status='publish' and deleted_at is null").get().n;
const users = d.prepare('select count(*) n from users').get().n;
const trashes = d.prepare("select count(*) n from contents where status='trash'").get().n;
console.log(`  已发布 post ${pubs}（应仍为 333）；用户 ${users}；回收站 ${trashes}（应为 2，未清）`);
if (pubs !== 333) { console.log('  ★ 已发布文章数变化 —— 不该发生，请检查'); bad++; }

console.log(bad ? '\n★ 有判据未归零' : '\n✓ 全部归零');
process.exit(bad ? 1 : 0);

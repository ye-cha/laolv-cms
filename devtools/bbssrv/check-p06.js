#!/usr/bin/env node

const path = require('path');
const { DatabaseSync } = require('node:sqlite');

const argv = process.argv.slice(2);
function arg(name, def) {
  const i = argv.indexOf('--' + name);
  return i >= 0 && argv[i + 1] ? argv[i + 1] : def;
}
const BASE = arg('base', 'http://127.0.0.1:8091').replace(/\/+$/, '');
const DBF = arg('db', path.join(__dirname, '..', 'data', 'bbs.db'));
const KEY = process.env.BBS_ADMIN_KEY || '';
const KEEP = argv.includes('--keep');

if (!KEY) {
  console.error('缺 BBS_ADMIN_KEY：管理接口未启用，闸门无法判定（不是通过）');
  process.exit(2);
}

const db = new DatabaseSync(DBF);
const now = Math.floor(Date.now() / 1000);

const rows = [];   
function check(id, ok, msg) { rows.push({ id, ok: !!ok, msg }); }

async function api(method, url, body) {
  const r = await fetch(BASE + url, {
    method,
    headers: Object.assign({ 'x-bbs-key': KEY }, body ? { 'content-type': 'application/json' } : {}),
    body: body ? JSON.stringify(body) : undefined,
  });
  let j = null;
  try { j = await r.json(); } catch (e) { j = null; }
  return { code: r.status, j };
}

function report(id) {
  return db.prepare('SELECT * FROM reports WHERE id=?').get(Number(id)) || {};
}


function seed() {
  const topics = db.prepare('SELECT id, cat_id FROM topics WHERE deleted_at=0 ORDER BY id DESC LIMIT 2').all();
  if (!topics.length) throw new Error('库里没有主题，先跑 seed');
  db.prepare('DELETE FROM reports').run();
  const ins = db.prepare(`INSERT INTO reports(target_kind,target_id,topic_id,reporter,reason,note,status,created_at)
      VALUES (?,?,?,?,?,?,?,?)`);
  const a = Number(ins.run('topic', topics[0].id, topics[0].id, '验收甲', 'spam', '整帖刷屏', 'pending', now).lastInsertRowid);
  let b;
  if (topics[1]) {
    b = Number(ins.run('topic', topics[1].id, topics[1].id, '验收乙', 'other', '内容无关', 'pending', now).lastInsertRowid);
  } else {
    const p = db.prepare('SELECT id, topic_id FROM posts WHERE deleted_at=0 ORDER BY id DESC LIMIT 1').get();
    b = Number(ins.run('post', p.id, p.topic_id, '验收乙', 'other', '内容无关', 'pending', now).lastInsertRowid);
  }
  return { a, b };
}

(async () => {
  
  const legacy = db.prepare(`SELECT COUNT(*) AS n FROM reports WHERE status IN ('open','handled')`).get();
  check('T1', Number(legacy.n) === 0,
    Number(legacy.n) === 0 ? '库里没有 open/handled 旧口径（迁移生效）' : `还有 ${legacy.n} 条旧口径 status`);

  const { a, b } = seed();

  
  let r = await api('GET', '/api/mod/reports');
  const ids = (r.j && r.j.data || []).map(x => x.id);
  check('T2', r.code === 200 && ids.includes(a) && ids.includes(b),
    `GET /reports 默认列表含新建的 ${a}/${b}（返回 ${ids.length} 条，HTTP ${r.code}）`);

  
  r = await api('POST', '/api/mod/report/handle', { id: a, action: 'pick', by: '版主验收' });
  const st3 = report(a).status;
  check('T3', r.code === 200 && st3 === 'wip',
    `接单后 status=${st3}（期望 wip，HTTP ${r.code}）`);

  
  r = await api('POST', '/api/mod/report/handle', { id: a, action: 'pick', by: '另一个版主' });
  check('T4', r.code === 400 && /接手/.test(String(r.j && r.j.err || '')),
    `被抢时 400 且提示已被接手（HTTP ${r.code}，err=${r.j && r.j.err}）`);

  
  r = await api('POST', '/api/mod/report/handle', { id: a, action: 'resolve', by: '版主验收' });
  const ra = report(a);
  check('T5', r.code === 200 && ra.status === 'resolved' && ra.action === 'resolve',
    `办结后 status=${ra.status} action=${ra.action}（期望 resolved/resolve）`);

  
  r = await api('POST', '/api/mod/report/handle', { id: b, action: 'ignore', by: '版主验收' });
  const rb = report(b);
  check('T6', r.code === 200 && rb.status === 'rejected' && rb.action === 'ignore',
    `驳回后 status=${rb.status} action=${rb.action}（期望 rejected/ignore）`);

  
  r = await api('POST', '/api/mod/report/handle', { id: a, action: 'delete', by: '版主验收' });
  check('T7', r.code === 400,
    `已了结的再办返回 400（HTTP ${r.code}，err=${r.j && r.j.err}）`);

  
  r = await api('GET', '/api/mod/reports');
  const pend = (r.j && r.j.data || []).map(x => x.id);
  check('T8', !pend.includes(a) && !pend.includes(b),
    `默认队列已不含了结的（剩 ${pend.length} 条）`);

  
  const logs = db.prepare(`SELECT action, actor FROM mod_log
      WHERE action IN ('report_pick','report_resolve','report_ignore') ORDER BY id DESC LIMIT 12`).all();
  const acts = new Set(logs.map(x => x.action));
  check('T9',
    acts.has('report_pick') && acts.has('report_resolve') && acts.has('report_ignore'),
    `mod_log 有 ${[...acts].join(' / ')}`);

  
  check('T10', ra.by_name && rb.by_name,
    `办结记录带归属人（${ra.by_name} / ${rb.by_name}）`);

  if (!KEEP) db.prepare('DELETE FROM reports').run();

  
  console.log('\n── G7 / P0-6 举报四态闸门 ──');
  for (const x of rows) console.log(`  ${x.ok ? 'PASS' : 'FAIL'}  ${x.id} ${x.msg}`);
  const bad = rows.filter(x => !x.ok).length;
  console.log(`合计 ${rows.length} 项：通过 ${rows.length - bad}，失败 ${bad}`);
  console.log('判决：' + (bad ? 'FAIL' : 'PASS'));
  process.exit(bad ? 1 : 0);
})().catch(e => {
  console.error('闸门自身出错：', e && e.message);
  process.exit(2);
});

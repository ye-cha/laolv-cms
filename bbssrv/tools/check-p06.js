#!/usr/bin/env node
/* ── G7 / P0-6 举报四态闸门 ────────────────────────────────────────────────
   验收口径（文档 §7.1 P0-6 + §9 G7）：
     「pending → wip → resolved / rejected 全流程走通，写审计」

   这个脚本自己造现场、自己打接口、自己判定，跑完不改线上数据
   （只在 bbs-test 这种测试库里用；带 --keep 才保留造出来的举报）。

   用法：BBS_ADMIN_KEY=xxx node tools/check-p06.js [--base http://127.0.0.1:8091] [--db 路径]
   ★ 断言必须落在"库里/接口回的字段"上，不能靠日志里没报错就判通过。
   ──────────────────────────────────────────────────────────────────────── */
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

const rows = [];   // { id, ok, msg }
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

/* ── 造现场：两条举报，落在两个不同目标上 ──
   ★ 必须不同目标：办结时会「同目标其它未结举报一并了结」，
     同目标测验会把第二条提前了结，看起来像"rejected 档坏了"。 */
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
  /* T1 契约：库里不许再有旧口径的字面量（迁移必须已生效） */
  const legacy = db.prepare(`SELECT COUNT(*) AS n FROM reports WHERE status IN ('open','handled')`).get();
  check('T1', Number(legacy.n) === 0,
    Number(legacy.n) === 0 ? '库里没有 open/handled 旧口径（迁移生效）' : `还有 ${legacy.n} 条旧口径 status`);

  const { a, b } = seed();

  /* T2 列表默认给"还没了结的活" */
  let r = await api('GET', '/api/mod/reports');
  const ids = (r.j && r.j.data || []).map(x => x.id);
  check('T2', r.code === 200 && ids.includes(a) && ids.includes(b),
    `GET /reports 默认列表含新建的 ${a}/${b}（返回 ${ids.length} 条，HTTP ${r.code}）`);

  /* T3 接单 pending → wip */
  r = await api('POST', '/api/mod/report/handle', { id: a, action: 'pick', by: '版主验收' });
  const st3 = report(a).status;
  check('T3', r.code === 200 && st3 === 'wip',
    `接单后 status=${st3}（期望 wip，HTTP ${r.code}）`);

  /* T4 反向对照：别人抢不走 */
  r = await api('POST', '/api/mod/report/handle', { id: a, action: 'pick', by: '另一个版主' });
  check('T4', r.code === 400 && /接手/.test(String(r.j && r.j.err || '')),
    `被抢时 400 且提示已被接手（HTTP ${r.code}，err=${r.j && r.j.err}）`);

  /* T5 wip → resolved（resolve 档：办完了但不删不锁） */
  r = await api('POST', '/api/mod/report/handle', { id: a, action: 'resolve', by: '版主验收' });
  const ra = report(a);
  check('T5', r.code === 200 && ra.status === 'resolved' && ra.action === 'resolve',
    `办结后 status=${ra.status} action=${ra.action}（期望 resolved/resolve）`);

  /* T6 pending → rejected（ignore 档） */
  r = await api('POST', '/api/mod/report/handle', { id: b, action: 'ignore', by: '版主验收' });
  const rb = report(b);
  check('T6', r.code === 200 && rb.status === 'rejected' && rb.action === 'ignore',
    `驳回后 status=${rb.status} action=${rb.action}（期望 rejected/ignore）`);

  /* T7 重复办结必被拒（幂等防线） */
  r = await api('POST', '/api/mod/report/handle', { id: a, action: 'delete', by: '版主验收' });
  check('T7', r.code === 400,
    `已了结的再办返回 400（HTTP ${r.code}，err=${r.j && r.j.err}）`);

  /* T8 已了结的不再进默认队列 */
  r = await api('GET', '/api/mod/reports');
  const pend = (r.j && r.j.data || []).map(x => x.id);
  check('T8', !pend.includes(a) && !pend.includes(b),
    `默认队列已不含了结的（剩 ${pend.length} 条）`);

  /* T9 审计：三个动作都要留痕，且方式名可读 */
  const logs = db.prepare(`SELECT action, actor FROM mod_log
      WHERE action IN ('report_pick','report_resolve','report_ignore') ORDER BY id DESC LIMIT 12`).all();
  const acts = new Set(logs.map(x => x.action));
  check('T9',
    acts.has('report_pick') && acts.has('report_resolve') && acts.has('report_ignore'),
    `mod_log 有 ${[...acts].join(' / ')}`);

  /* T10 有归属人：谁接的、谁办的不能是空 */
  check('T10', ra.by_name && rb.by_name,
    `办结记录带归属人（${ra.by_name} / ${rb.by_name}）`);

  if (!KEEP) db.prepare('DELETE FROM reports').run();

  /* ── 报告 ── */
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

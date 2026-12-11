#!/usr/bin/env node
/* ── G11 / P0-7 软删 + 恢复闸门 ────────────────────────────────────────────
   验收口径（文档 §7.1 P0-7）：「删帖后版主能恢复，用户看到"已被删除"」

   ★ 五件事必须一起过，缺一条这个功能就只是"看起来有"：
     ① 删是**软删**（行还在，deleted_at>0）
     ② 后台「已删除」列表里真能看到它（否则版主根本找不到）
     ③ 恢复后回到正常列表（否则"能删不能救"）
     ④ **用户侧看到的是"已被删除"（410），不是 404** —— 404 等于"没这回事"，
        被删的人会以为站点坏了，反复重发
     ⑤ **回复（楼层）也能在后台找到并恢复** —— 主题页只查 deleted_at=0，
        没有这条路，「举报→删除并处理」命中楼层之后就只能改库
   ──────────────────────────────────────────────────────────────────────── */
const path = require('path');
const { DatabaseSync } = require('node:sqlite');

const argv = process.argv.slice(2);
function arg(n, d) { const i = argv.indexOf('--' + n); return i >= 0 && argv[i + 1] ? argv[i + 1] : d; }
const BASE = arg('base', 'http://127.0.0.1:8091').replace(/\/+$/, '');
const DBF = arg('db', path.join(__dirname, '..', 'data', 'bbs.db'));
const KEEP = argv.includes('--keep');
const KEY = process.env.BBS_ADMIN_KEY || '';
if (!KEY) { console.error('缺 BBS_ADMIN_KEY：管理接口未启用，无法判定（不是通过）'); process.exit(2); }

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

/* ★ 后台列表接口返回的是 { ok, data: { rows, total } } ——
   `r.j.data` 是对象不是数组，写 `.some()` 会直接抛。这种"取错一层"的坑
   每次都要先看一眼真实结构，别照记忆写。 */
const listOf = r => (r && r.j && r.j.data && r.j.data.rows) || [];
const idIn = (list, id) => list.some(x => Number(x.id) === Number(id));

const TAG = 'p7probe' + Date.now().toString(36).slice(-5);
const TITLE = '软删闸门 ' + TAG;

(async () => {
  /* 造一条主题（含一楼） */
  const cat = db.prepare('SELECT id FROM categories ORDER BY id LIMIT 1').get();
  const tid = Number(db.prepare(`INSERT INTO topics(cat_id,user_name,title,last_at,last_user,created_at,approved)
      VALUES (?,?,?,?,?,?,1)`).run(cat.id, TAG, TITLE, now, TAG, now).lastInsertRowid);
  const pid = Number(db.prepare(`INSERT INTO posts(topic_id,user_name,floor,body,created_at) VALUES (?,?,?,?,?)`)
    .run(tid, TAG, 1, '这一楼会被删掉再恢复。', now).lastInsertRowid);

  /* ① 删主题（软删） */
  let r = await api('POST', '/api/mod/topic/act', { id: tid, action: 'delete', by: '版主验收' });
  const t1 = db.prepare('SELECT deleted_at, approved FROM topics WHERE id=?').get(tid);
  check('T1', r.code === 200 && t1 && Number(t1.deleted_at) > 0,
    `删除是软删：行还在，deleted_at=${t1 ? t1.deleted_at : '无'}（HTTP ${r.code}）`);

  /* ② 后台「已删除」列表里能看到 */
  r = await api('GET', '/api/mod/admin/topics?state=deleted&limit=100');
  check('T2', r.code === 200 && idIn(listOf(r), tid),
    `后台「已删除」列表能找到它（HTTP ${r.code}，${listOf(r).length} 条）`);

  /* ④ 用户侧：410 + 「已被删除」，不能是 404 */
  const page = await fetch(BASE + '/topic/' + tid, { headers: { 'accept': 'text/html' } });
  const html = await page.text();
  const saysDeleted = /已被删除/.test(html);
  check('T4', page.status === 410 && saysDeleted,
    `用户侧看到 410 + 「已被删除」（HTTP ${page.status}，含文案=${saysDeleted}）`);

  /* ③ 恢复 → 回到正常列表 */
  r = await api('POST', '/api/mod/topic/act', { id: tid, action: 'restore', by: '版主验收' });
  const t2 = db.prepare('SELECT deleted_at, approved FROM topics WHERE id=?').get(tid);
  check('T3', r.code === 200 && Number(t2.deleted_at) === 0 && Number(t2.approved) === 1,
    `恢复后 deleted_at=${t2 ? t2.deleted_at : '无'}、approved=${t2 ? t2.approved : '无'}（期望 0/1）`);

  r = await api('GET', '/api/mod/admin/topics?state=deleted&limit=100');
  check('T5', !idIn(listOf(r), tid), '恢复后不再出现在「已删除」里');

  const back = await fetch(BASE + '/topic/' + tid, { headers: { 'accept': 'text/html' } });
  check('T6', back.status === 200, `恢复后主题页能打开（HTTP ${back.status}）`);

  /* ⑤ 楼层：删 → 后台能找到 → 恢复 */
  r = await api('POST', '/api/mod/post/act', { id: pid, action: 'delete', by: '版主验收' });
  const p1 = db.prepare('SELECT deleted_at FROM posts WHERE id=?').get(pid);
  r = await api('GET', '/api/mod/admin/posts?limit=100');
  const postFound = idIn(listOf(r), pid);
  check('T7', Number(p1.deleted_at) > 0 && r.code === 200 && postFound,
    `已删回复在后台查得到（HTTP ${r.code}，deleted_at=${p1.deleted_at}，在列表=${postFound}）`);

  r = await api('POST', '/api/mod/post/act', { id: pid, action: 'restore', by: '版主验收' });
  const p2 = db.prepare('SELECT deleted_at FROM posts WHERE id=?').get(pid);
  r = await api('GET', '/api/mod/admin/posts?limit=100');
  check('T8', Number(p2.deleted_at) === 0 && !idIn(listOf(r), pid),
    `恢复后 deleted_at=${p2.deleted_at}，且已从「已删回复」里消失`);

  /* ⑥ 审计留痕：删与恢复都要有记录 */
  const logs = db.prepare(`SELECT action FROM mod_log WHERE target_id IN (?,?)`).all(tid, pid).map(x => x.action);
  const need = ['delete', 'restore', 'delpost', 'restorepost'];
  check('T9', need.every(a => logs.includes(a)),
    `mod_log 四种痕都齐（实际：${[...new Set(logs)].join('、') || '无'}）`);

  /* 清理 */
  if (!KEEP) {
    db.prepare('DELETE FROM posts WHERE topic_id=?').run(tid);
    db.prepare('DELETE FROM topics WHERE id=?').run(tid);
  }

  console.log('\n── G11 / P0-7 软删恢复闸门 ──');
  for (const x of rows) console.log(`  ${x.ok ? 'PASS' : 'FAIL'}  ${x.id} ${x.msg}`);
  const bad = rows.filter(x => !x.ok).length;
  console.log(`合计 ${rows.length} 项：通过 ${rows.length - bad}，失败 ${bad}`);
  console.log('判决：' + (bad ? 'FAIL' : 'PASS'));
  process.exit(bad ? 1 : 0);
})().catch(e => {
  console.error('闸门自身出错：', e && e.message);
  process.exit(2);
});

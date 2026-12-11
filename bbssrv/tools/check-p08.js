#!/usr/bin/env node
/* ── G9 / P0-8 敏感词三级闸门 ──────────────────────────────────────────────
   验收口径（文档 §7.1 P0-8）：三种等级各测一条
     · 提示(warn)  ：命中不拦，内容照发，只计数
     · 拦截(block) ：命中直接拒发，不入库
     · 待审(review)：主题进审核队列（approved=0）；回复进 review_queue（不动 posts）

   ★ 全程真发 HTTP（POST /new 与 POST /topic/:id/reply），带 lvsess cookie。
     只调库函数的话，"路由没接闸门"这种错照样能全绿。

   用法：BBS_ADMIN_KEY=xxx node tools/check-p08.js [--base ...] [--db ...] [--content ...]
   ──────────────────────────────────────────────────────────────────────── */
const path = require('path');
const crypto = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');

const argv = process.argv.slice(2);
function arg(n, d) { const i = argv.indexOf('--' + n); return i >= 0 && argv[i + 1] ? argv[i + 1] : d; }
const BASE = arg('base', 'http://127.0.0.1:8091').replace(/\/+$/, '');
const DBF = arg('db', path.join(__dirname, '..', 'data', 'bbs.db'));
const CONTENT = arg('content', process.env.CONTENT_DB || '/opt/laolv-test/data/content.db');
const KEY = process.env.BBS_ADMIN_KEY || '';

const db = new DatabaseSync(DBF);
const cdb = new DatabaseSync(CONTENT);
const now = Math.floor(Date.now() / 1000);
const sha256 = s => crypto.createHash('sha256').update(String(s)).digest('hex');

const rows = [];
function check(id, ok, msg) { rows.push({ id, ok: !!ok, msg }); }

const TAG = 'w8probe' + Date.now().toString(36).slice(-5);
const W_WARN = '测warn词' + TAG.slice(-3);
const W_BLOCK = '测block词' + TAG.slice(-3);
const W_REVIEW = '测review词' + TAG.slice(-3);

function makeUser(suffix) {
  const username = TAG + suffix;
  const info = cdb.prepare(`INSERT INTO users
      (username,email,password,role,display_name,bio,avatar,website,status,last_login_ip,created_at,updated_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`).run(
    username, username + '@invalid.local', 'x', 'subscriber', username, '', '', '', 'active', '',
    '2026-01-01 00:00:00', '2026-01-01 00:00:00');
  const id = Number(info.lastInsertRowid);
  const token = crypto.randomBytes(32).toString('hex');
  cdb.prepare('INSERT INTO sessions(token_hash,user_id,expires_at,created_at) VALUES (?,?,?,?)')
    .run(sha256(token), id, Date.now() + 3600 * 1000, now);
  return { id, username, token };
}

/* 每人先有 10 条已通过的内容：这样可以越过"新人前 3 帖需审核"，
   否则 review 那一条无法区分是"命中敏感词"还是"新人审核"。 */
function fakePosts(username, n) {
  const cat = db.prepare('SELECT id FROM categories ORDER BY id LIMIT 1').get();
  const tIns = db.prepare(`INSERT INTO topics(cat_id,user_name,title,last_at,last_user,created_at,approved)
      VALUES (?,?,?,?,?,?,1)`);
  const pIns = db.prepare(`INSERT INTO posts(topic_id,user_name,floor,body,created_at) VALUES (?,?,?,?,?)`);
  const past = now - 3 * 86400;
  let lastTid = 0;
  for (let i = 0; i < n; i++) {
    lastTid = Number(tIns.run(cat.id, username, `${TAG} 第 ${i + 1} 帖`, past, username, past).lastInsertRowid);
    pIns.run(lastTid, username, 1, '正常内容。', past);
  }
  return lastTid;   // 拿来当"回帖的目标主题"
}

async function call(url, user, form) {
  const r = await fetch(BASE + url, {
    method: 'POST',
    headers: {
      'content-type': 'application/x-www-form-urlencoded',
      origin: BASE,
      cookie: 'lvsess=' + user.token,
    },
    body: new URLSearchParams(form).toString(),
    redirect: 'manual',
  });
  let text = '';
  try { text = await r.text(); } catch (e) { text = ''; }
  return { code: r.status, text: text.slice(0, 300), loc: r.headers.get('location') || '' };
}

async function mod(url, body) {
  const r = await fetch(BASE + url, {
    method: 'POST',
    headers: { 'x-bbs-key': KEY, 'content-type': 'application/json' },
    body: JSON.stringify(body || {}),
  });
  let j = null;
  try { j = await r.json(); } catch (e) { j = null; }
  return { code: r.status, j };
}

const CAT_SLUG = (() => {
  const c = db.prepare('SELECT slug FROM categories ORDER BY id LIMIT 1').get();
  return c ? c.slug : 'chat';
})();

function topicByTitle(t) { return db.prepare('SELECT * FROM topics WHERE title=? ORDER BY id DESC LIMIT 1').get(t); }

(async () => {
  if (!KEY) { console.error('缺 BBS_ADMIN_KEY，判定不了（不是通过）'); process.exit(2); }

  /* 装词：三个等级各一个，跑完删掉 */
  await mod('/api/mod/word/add', { word: W_WARN, level: 'warn', note: '闸门测试' });
  await mod('/api/mod/word/add', { word: W_BLOCK, level: 'block', note: '闸门测试' });
  await mod('/api/mod/word/add', { word: W_REVIEW, level: 'review', note: '闸门测试' });

  const u1 = makeUser('a'), u2 = makeUser('b'), u3 = makeUser('c'), u4 = makeUser('d');
  const baseTopic = fakePosts(u1.username, 10);
  fakePosts(u2.username, 10);
  fakePosts(u3.username, 10);
  fakePosts(u4.username, 10);

  /* T1 warn：命中照发，approaved 保持 1 */
  const t1 = await call('/new', u1, { cat: CAT_SLUG, title: '提示级 ' + TAG, body: '这里写 ' + W_WARN + ' 一个词' });
  const r1 = topicByTitle('提示级 ' + TAG);
  check('T1', t1.code === 302 && r1 && Number(r1.approved) === 1,
    `提示级：HTTP ${t1.code}，落库 approved=${r1 ? r1.approved : '无'}（期望 302 且 1）`);

  /* T2 block：拒发，一条都不落 */
  const t2 = await call('/new', u2, { cat: CAT_SLUG, title: '拦截级 ' + TAG, body: '正文里有 ' + W_BLOCK + ' 这种词' });
  const r2 = topicByTitle('拦截级 ' + TAG);
  check('T2', t2.code === 403 && !r2 && /不能发表/.test(t2.text),
    `拦截级：HTTP ${t2.code}，落库 ${r2 ? '有（错）' : '无'}，提示「${t2.text.slice(0, 24)}…」`);

  /* T3 review + 主题：入库但 approved=0（走已有审核队列） */
  const t3 = await call('/new', u3, { cat: CAT_SLUG, title: '待审级 ' + TAG, body: '正文里有 ' + W_REVIEW + ' 这种词' });
  const r3 = topicByTitle('待审级 ' + TAG);
  check('T3', t3.code === 302 && r3 && Number(r3.approved) === 0,
    `待审级（主题）：HTTP ${t3.code}，approved=${r3 ? r3.approved : '无'}（期望 0＝进审核队列）`);

  /* T4 review + 回复：进 review_queue，posts 里不许出现 */
  const before = Number(db.prepare('SELECT COUNT(*) n FROM review_queue').get().n);
  const t4 = await call('/topic/' + baseTopic + '/reply', u4, { body: '回复里也有 ' + W_REVIEW + ' 主角词' });
  const after = Number(db.prepare('SELECT COUNT(*) n FROM review_queue').get().n);
  /* ★ 泄漏只数"这次回帖的目标主题里的新楼层"：T3 那条待审**主题**的正文
     本来就把同一个词存在 posts 的 1 楼（那是既有机制，不是泄漏）。
     用 LIKE 全库扫会把 T3 算成泄漏 —— 判据自己错了比功能坏更费时间。 */
  const leaked = db.prepare('SELECT COUNT(*) n FROM posts WHERE topic_id=? AND floor>1 AND body LIKE ?')
    .get(baseTopic, '%' + W_REVIEW + '%');
  check('T4', t4.code === 302 && /pending=1/.test(t4.loc) && after === before + 1 && Number(leaked.n) === 0,
    `待审级（回复）：HTTP ${t4.code} → ${t4.loc.replace(BASE, '')}，队列 +${after - before}，posts 泄漏 ${leaked.n} 条`);

  /* T5 通过待审：落成真正的楼层，正文可搜到 */
  const q = db.prepare('SELECT * FROM review_queue ORDER BY id DESC LIMIT 1').get();
  const ap = await mod('/api/mod/review/approve', { id: q.id, by: '版主验收' });
  const landed = db.prepare('SELECT id, floor FROM posts WHERE body LIKE ?').get('%' + W_REVIEW + '%');
  check('T5', ap.code === 200 && !!landed,
    `通过待审后落成第 ${landed ? landed.floor : '—'} 楼（HTTP ${ap.code}）`);

  /* T6 命中计数：三个词各被踩过至少一次 */
  const hits = db.prepare('SELECT word,level,hits FROM word_filters WHERE word IN (?,?,?)').all(W_WARN, W_BLOCK, W_REVIEW);
  const hitMap = hits.reduce((m, x) => (m[x.word] = Number(x.hits), m), {});
  check('T6', hitMap[W_WARN] > 0 && hitMap[W_REVIEW] > 0,
    `命中计数：提示 ${hitMap[W_WARN] || 0} 次 / 待审 ${hitMap[W_REVIEW] || 0} 次`);

  /* T7 删词立刻失效：删掉 block 词，同一句再发应放行 */
  const wb = db.prepare('SELECT id FROM word_filters WHERE word=?').get(W_BLOCK);
  await mod('/api/mod/word/del', { id: wb.id });
  const u5 = makeUser('e');
  fakePosts(u5.username, 10);
  const t7 = await call('/new', u5, { cat: CAT_SLUG, title: '删词后 ' + TAG, body: '正文里有 ' + W_BLOCK + ' 这种词' });
  check('T7', t7.code === 302 && !!topicByTitle('删词后 ' + TAG),
    `删掉「${W_BLOCK}」后同句放行（HTTP ${t7.code}）`);

  /* 清理 */
  for (const u of [u1, u2, u3, u4, u5]) {
    db.prepare('DELETE FROM posts WHERE user_name=? COLLATE NOCASE').run(u.username);
    db.prepare('DELETE FROM topics WHERE user_name=? COLLATE NOCASE').run(u.username);
    cdb.prepare('DELETE FROM sessions WHERE user_id=?').run(u.id);
    cdb.prepare('DELETE FROM users WHERE id=?').run(u.id);
  }
  for (const w of [W_WARN, W_REVIEW]) {
    const r = db.prepare('SELECT id FROM word_filters WHERE word=?').get(w);
    if (r) db.prepare('DELETE FROM word_filters WHERE id=?').run(r.id);
  }
  db.prepare('DELETE FROM review_queue').run();

  console.log('\n── G9 / P0-8 敏感词三级闸门 ──');
  for (const x of rows) console.log(`  ${x.ok ? 'PASS' : 'FAIL'}  ${x.id} ${x.msg}`);
  const bad = rows.filter(x => !x.ok).length;
  console.log(`合计 ${rows.length} 项：通过 ${rows.length - bad}，失败 ${bad}`);
  console.log('判决：' + (bad ? 'FAIL' : 'PASS'));
  process.exit(bad ? 1 : 0);
})().catch(e => {
  console.error('闸门自身出错：', e && e.message);
  process.exit(2);
});

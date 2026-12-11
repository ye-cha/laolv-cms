#!/usr/bin/env node

const path = require('path');
const crypto = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');

const argv = process.argv.slice(2);
function arg(n, d) { const i = argv.indexOf('--' + n); return i >= 0 && argv[i + 1] ? argv[i + 1] : d; }
const BASE = arg('base', 'http://127.0.0.1:8091').replace(/\/+$/, '');
const DBF = arg('db', path.join(__dirname, '..', 'data', 'bbs.db'));
const CONTENT = arg('content', process.env.CONTENT_DB || '/opt/laolv-test/data/content.db');

const db = new DatabaseSync(DBF);
const cdb = new DatabaseSync(CONTENT);
const now = Math.floor(Date.now() / 1000);

const rows = [];
function check(id, ok, msg) { rows.push({ id, ok: !!ok, msg }); }


const TAG = 'tl0probe' + Date.now().toString(36).slice(-5);
const sha256 = s => crypto.createHash('sha256').update(String(s)).digest('hex');


function makeUser(suffix) {
  const username = TAG + suffix;
  const old = cdb.prepare('SELECT id FROM users WHERE username=?').get(username);
  let id;
  if (old) id = old.id;
  else {
    
    const info = cdb.prepare(`INSERT INTO users
        (username,email,password,role,display_name,bio,avatar,website,status,last_login_ip,created_at,updated_at)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`).run(
      username, username + '@invalid.local', 'x', 'subscriber', username,
      '', '', '', 'active', '', '2026-01-01 00:00:00', '2026-01-01 00:00:00');
    id = Number(info.lastInsertRowid);
  }
  const token = crypto.randomBytes(32).toString('hex');
  cdb.prepare('DELETE FROM sessions WHERE user_id=?').run(id);
  cdb.prepare('INSERT INTO sessions(token_hash,user_id,expires_at,created_at) VALUES (?,?,?,?)')
    .run(sha256(token), id, Date.now() + 3600 * 1000, now);
  return { id, username, token };
}


function fakePosts(username, n) {
  db.prepare(`DELETE FROM posts WHERE user_name=? COLLATE NOCASE`).run(username);
  db.prepare(`DELETE FROM topics WHERE user_name=? COLLATE NOCASE`).run(username);
  const cat = db.prepare('SELECT id FROM categories ORDER BY id LIMIT 1').get();
  const tIns = db.prepare(`INSERT INTO topics(cat_id,user_name,title,last_at,last_user,created_at,approved)
      VALUES (?,?,?,?,?,?,1)`);
  const pIns = db.prepare(`INSERT INTO posts(topic_id,user_name,floor,body,created_at) VALUES (?,?,?,?,?)`);
  
  const past = now - 3 * 86400;
  for (let i = 0; i < n; i++) {
    const tid = Number(tIns.run(cat.id, username, `${TAG} 第 ${i + 1} 帖`, past, username, past).lastInsertRowid);
    pIns.run(tid, username, 1, '没有任何链接的正常内容。', past);
  }
}

async function post(user, body, title) {
  const r = await fetch(BASE + '/new', {
    method: 'POST',
    headers: {
      'content-type': 'application/x-www-form-urlencoded',
      origin: BASE,
      cookie: 'lvsess=' + user.token,
    },
    body: new URLSearchParams({ cat: CAT_SLUG, title: title || '带链接的测试帖投稿', body }).toString(),
    redirect: 'manual',
  });
  let text = '';
  try { text = await r.text(); } catch (e) { text = ''; }
  return { code: r.status, text: text.slice(0, 300) };
}

const CAT_SLUG = (() => {
  const c = db.prepare('SELECT slug FROM categories ORDER BY id LIMIT 1').get();
  return c ? c.slug : 'chat';
})();

(async () => {
  
  const u0 = makeUser('a');    
  const u0b = makeUser('a2');  
  const u1 = makeUser('b');    
  const u2 = makeUser('c');    
  fakePosts(u0.username, 0);
  fakePosts(u0b.username, 0);
  fakePosts(u1.username, 10);
  fakePosts(u2.username, 10);

  
  const baseCnt = u => Number(db.prepare(
    'SELECT COUNT(*) n FROM topics WHERE user_name=? COLLATE NOCASE').get(u.username).n);
  const B = { a: baseCnt(u0), a2: baseCnt(u0b), b: baseCnt(u1), c: baseCnt(u2) };

  
  const TRUST = require('../../bbssrv/lib/trust');
  const p0 = TRUST.profile(u0.username);
  const p1 = TRUST.profile(u1.username);
  check('T1', p0.level === 0 && p0.maxLinks === 0 && p1.level === 1,
    `${u0.username} → TL${p0.level}(上限 ${p0.maxLinks}) ｜ ${u1.username}(10 帖) → TL${p1.level}`);

  
  const r2 = await post(u0, '看这里 https://example.com/a 有好东西');
  check('T2', r2.code === 403 && /TL0/.test(r2.text),
    `新号带链接发帖被拦（HTTP ${r2.code}：${r2.text.replace(/\s+/g, ' ').slice(0, 60)}）`);

  
  const r3 = await post(u0b, '新人报到，想问问统计程序怎么部署。', '新人报到请问统计程序怎么部署');
  check('T3', r3.code === 302,
    `新号发无链接帖放行（HTTP ${r3.code}，期望 302 跳转）`);

  
  const r4 = await post(u1, '补一个参考 https://example.com/doc 里面写得很清楚');
  check('T4', r4.code === 302,
    `TL1（10 帖）带 1 个链接放行（HTTP ${r4.code}，期望 302）`);

  
  const r5 = await post(u2, '一堆链接 ' + ['a', 'b', 'c', 'd', 'e'].map(x => `https://example.com/${x}`).join(' '));
  check('T5', r5.code === 403 && /最多带 3 个链接/.test(r5.text),
    `TL1 超量 5 个链接被拦（HTTP ${r5.code}：${r5.text.replace(/\s+/g, ' ').slice(0, 50)}）`);

  
  const cnt = u => Number(db.prepare(
    'SELECT COUNT(*) n FROM topics WHERE user_name=? COLLATE NOCASE').get(u.username).n);
  const d = { a: cnt(u0) - B.a, a2: cnt(u0b) - B.a2, b: cnt(u1) - B.b, c: cnt(u2) - B.c };
  check('T6', d.a === 0 && d.c === 0 && d.a2 === 1 && d.b === 1,
    `落库增量：被拦 +${d.a}/+${d.c}，放行 +${d.a2}/+${d.b}（期望 0/0 与 1/1）`);

  
  await fetch(BASE + '/api/mod/trust', {
    method: 'POST',
    headers: { 'x-bbs-key': process.env.BBS_ADMIN_KEY || '', 'content-type': 'application/json' },
    body: JSON.stringify({ tl1: 30 }),
  });
  const p1b = TRUST.profile(u1.username);
  await fetch(BASE + '/api/mod/trust', {
    method: 'POST',
    headers: { 'x-bbs-key': process.env.BBS_ADMIN_KEY || '', 'content-type': 'application/json' },
    body: JSON.stringify({ tl1: 10 }),
  });
  check('T7', p1b.level === 0, `门槛改成 30 后 10 帖账号回落 TL${p1b.level}（期望 0）`);

  
  for (const u of [u0, u0b, u1, u2]) {
    db.prepare(`DELETE FROM posts WHERE user_name=? COLLATE NOCASE`).run(u.username);
    db.prepare(`DELETE FROM topics WHERE user_name=? COLLATE NOCASE`).run(u.username);
    cdb.prepare('DELETE FROM sessions WHERE user_id=?').run(u.id);
    cdb.prepare('DELETE FROM users WHERE id=?').run(u.id);
  }
  db.prepare('DELETE FROM settings WHERE k=?').run('trust_tl1');

  console.log('\n── G6 / P0-5 信任等级闸门 ──');
  for (const x of rows) console.log(`  ${x.ok ? 'PASS' : 'FAIL'}  ${x.id} ${x.msg}`);
  const bad = rows.filter(x => !x.ok).length;
  console.log(`合计 ${rows.length} 项：通过 ${rows.length - bad}，失败 ${bad}`);
  console.log('判决：' + (bad ? 'FAIL' : 'PASS'));
  process.exit(bad ? 1 : 0);
})().catch(e => {
  console.error('闸门自身出错：', e && e.message);
  process.exit(2);
});

'use strict';

/**
 * 全部版主/管理动作的端到端回归（2026-11-25）
 *
 * 跑法：node test/admin-actions.test.js
 *
 * ── 为什么要有这一份
 * 老吕点「置顶」得到「不认识的操作」。原因是按钮传 `op=topic`、服务端只认
 * `op=topic_act`。这类"按钮与实现之间对不上"的问题**只跑静态检查不够** ——
 * 得真的把每一个入口、每一个动作都打一遍，看它 200 还是 400。
 *
 * ── 覆盖范围（三层 × 全部动作）
 *   ① 论坛管理接口 `/api/mod/*`（后台按钮走这条）
 *   ② 论坛前台 `POST /topic/N/moderate`（帖子里的版主工具条走这条）
 *   ③ 帖子级 `/api/mod/post/act`、举报处理、禁言、分类、设置
 *
 * ── 判据不是"返回 200"，是"200 且库里的值真的变了"
 * ★ 只断状态码会漏掉"接口接住了但什么都没做"。本项目的口味是：
 *   每个动作都要看**副作用**（字段翻了、删了、留痕写了）。
 */

const os = require('os');
const path = require('path');
const fs = require('fs');
const net = require('net');
const http = require('http');
const { spawn } = require('child_process');

const ROOT = path.join(__dirname, '..');
const ROOTDIR = path.join(ROOT, '..');
const DB = path.join(os.tmpdir(), 'bbs-admin-actions-' + process.pid + '.db');

/* 用真实库的一致快照（VACUUM INTO，不能用 cp —— WAL 下主文件是残的） */
{
  const { DatabaseSync } = require('node:sqlite');
  const src = new DatabaseSync(path.join(ROOTDIR, 'bbssrv', 'data', 'bbs.db'), { readOnly: true });
  src.exec(`VACUUM INTO '${DB.replace(/\\/g, '/')}'`);
  src.close();
}

let pass = 0, fail = 0;
const fails = [];
function ok(name, cond, extra) {
  if (cond) { pass++; console.log('  ✅', name); }
  else { fail++; fails.push(name); console.log('  ❌', name, extra === undefined ? '' : '→ ' + JSON.stringify(extra)); }
}

/* 假账号中心：管理员身份 */
const NOW = Math.floor(Date.now() / 1000);
const USERS = {
  laolv: { id: 1, username: 'laolv', nickname: '老吕', role: 'admin', createdAt: NOW - 86400 * 30 },
  hello: { id: 2, username: 'hello', nickname: 'hello', role: 'user', createdAt: NOW - 86400 * 20 },
};
const acct = http.createServer((req, res) => {
  const j = (o) => { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify(o)); };
  if (req.url.startsWith('/api/session')) return j({ ok: true, user: USERS.laolv });
  if (req.url.startsWith('/api/users/')) return j({ ok: true, user: USERS.laolv });
  if (req.url.startsWith('/api/internal/emails')) return j({ ok: true, users: [] });
  res.writeHead(404, { 'content-type': 'application/json' });
  res.end('{"ok":false}');
});

function call(port, method, p, body, opt) {
  const o = opt || {};
  const buf = body === undefined || body === null ? null : Buffer.from(typeof body === 'string' ? body : JSON.stringify(body));
  return new Promise((resolve) => {
    const headers = Object.assign({}, o.form
      ? { 'content-type': 'application/x-www-form-urlencoded' }
      : { 'content-type': 'application/json' },
      o.headers || {});
    if (buf) headers['content-length'] = buf.length;
    const r = http.request({ host: '127.0.0.1', port, path: p, method, headers }, (s) => {
      let b = ''; s.setEncoding('utf8');
      s.on('data', d => b += d);
      s.on('end', () => {
        let j = null;
        try { j = JSON.parse(b); } catch (e) { /* html */ }
        resolve({ code: s.statusCode, body: b, json: j, headers: s.headers });
      });
    });
    r.on('error', e => resolve({ code: 0, body: 'ERR ' + e.message }));
    if (buf) r.write(buf);
    r.end();
  });
}
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

(async () => {
  await new Promise(r => acct.listen(0, '127.0.0.1', r));
  const acctPort = acct.address().port;
  /* ★★ 端口必须动态取（2026-12-03 踩了两次）：
     原来写死 3491 —— 只要本机碰巧有别的服务占着这个端口（我自己起过一个
     测试站就是 3491），spawn 出来的 blogsrv 会 EADDRINUSE 起不来，
     而测试连到的是**别人的服务**：所有写操作都打进别人的库，
     于是 approve 报 `approved=0`、lastLog() 返回 undefined（别人的库没这张表）。
     表现极像"审核功能坏了"，实际一行代码都没错。
     ⇒ 让系统分配空闲端口，测试与被测服务之间不可能串台。 */
  const PORT = await new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.once('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const pt = srv.address().port;
      srv.close(() => resolve(pt));
    });
  });
  const KEY = 'testkey-actions';

  const child = spawn(process.execPath, ['server.js'], {
    cwd: path.join(ROOTDIR, 'bbssrv'),
    env: Object.assign({}, process.env, {
      BBS_DB: DB, PORT: String(PORT), PUBLIC_ORIGIN: 'http://127.0.0.1:' + PORT,
      ACCOUNTD: 'http://127.0.0.1:' + acctPort,
      BBS_ADMIN_KEY: KEY, CHANNEL_ADMIN_KEY: KEY, NODE_ENV: 'development',
    }),
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let log = '';
  child.stdout.on('data', d => log += d);
  child.stderr.on('data', d => log += d);

  let up = false;
  for (let i = 0; i < 60; i++) {
    await sleep(250);
    const r = await call(PORT, 'GET', '/').catch(() => null);
    if (r && r.code === 200) { up = true; break; }
  }
  if (!up) { console.log('服务没起来:\n' + log); process.exit(1); }

  const K = { 'x-bbs-key': KEY };
  const mod = (act, body, extra) => call(PORT, 'POST', '/api/mod/' + act,
    Object.assign({ by: 'laolv' }, body || {}), { headers: K });
  const modGet = (act) => call(PORT, 'GET', '/api/mod/' + act, null, { headers: K });

  /* 取一个干净的测试主题：自己造一个，别动快照里原有的内容 */
  const { DatabaseSync } = require('node:sqlite');
  const db = new DatabaseSync(DB);
  const cat1 = db.prepare('SELECT id FROM categories ORDER BY sort LIMIT 1').get().id;
  const cat2 = db.prepare('SELECT id FROM categories ORDER BY sort LIMIT 1 OFFSET 1').get().id;

  function mkTopic(title) {
    const t = Math.floor(Date.now() / 1000);
    const id = Number(db.prepare(
      `INSERT INTO topics (cat_id,user_id,user_name,title,replies,last_at,last_user,created_at,approved)
       VALUES (?,2,'hello',?,0,?,'hello',?,1)`
    ).run(cat1, title, t, t).lastInsertRowid);
    db.prepare('INSERT INTO posts (topic_id,user_id,user_name,floor,body,created_at) VALUES (?,2,?,1,?,?)')
      .run(id, 'hello', '正文 ' + title, t);
    return id;
  }
  const tid = mkTopic('端到端动作测试帖');
  const tid2 = mkTopic('端到端动作测试帖 B');
  const postOf = (t) => db.prepare('SELECT id,floor FROM posts WHERE topic_id=? ORDER BY floor').all(t);
  const T = (id) => db.prepare('SELECT * FROM topics WHERE id=?').get(id);
  const logCount = () => db.prepare('SELECT COUNT(*) c FROM mod_log').get().c;
  const lastLog = () => db.prepare('SELECT * FROM mod_log ORDER BY id DESC LIMIT 1').get();

  /* ══ 主题级：每个动作都要 ① 返回 ok ② 字段真变 ③ 写了一条留痕 ══ */
  console.log('\n【1】主题级动作（/api/mod/topic/act）');
  const topicActs = [
    ['pin', 'pinned', 1], ['unpin', 'pinned', 0],
    ['digest', 'digest', 1], ['undigest', 'digest', 0],
    ['lock', 'locked', 1], ['unlock', 'locked', 0],
    ['solved', 'solved', 1], ['unsolved', 'solved', 0],
  ];
  for (const [act, col, want] of topicActs) {
    const before = logCount();
    const r = await mod('topic/act', { id: tid, action: act });
    const got = T(tid)[col];
    ok(`${act.padEnd(9)} → ${col}=${want}`, r.code === 200 && r.json && r.json.ok === true && got === want,
      { code: r.code, col: got, body: r.json });
    ok(`${act.padEnd(9)} 写了一条留痕`, logCount() === before + 1, { before, after: logCount() });
  }

  /* move：换板块 */
  {
    const before = logCount();
    const r = await mod('topic/act', { id: tid, action: 'move', catId: cat2 });
    ok('move      → cat_id 变了', r.code === 200 && T(tid).cat_id === cat2, { got: T(tid).cat_id, want: cat2 });
    ok('move      写了一条留痕且备注里有板块名', logCount() === before + 1 && /→/.test(lastLog().note || ''), lastLog());
    await mod('topic/act', { id: tid, action: 'move', catId: cat1 });   // 换回去
  }
  /* move 到不存在的板块：必须拒绝 */
  {
    const r = await mod('topic/act', { id: tid, action: 'move', catId: 99999 });
    ok('move 到不存在的板块被拒', r.code === 400 && T(tid).cat_id === cat1, { code: r.code, body: r.json });
  }

  /* delete / restore */
  {
    const before = logCount();
    const r1 = await mod('topic/act', { id: tid, action: 'delete' });
    ok('delete    → deleted_at>0', r1.code === 200 && T(tid).deleted_at > 0, { got: T(tid).deleted_at });
    ok('delete    写了一条留痕（含标题）', logCount() === before + 1 && !!lastLog().note, lastLog());
    const r2 = await mod('topic/act', { id: tid, action: 'restore' });
    ok('restore   → deleted_at=0', r2.code === 200 && T(tid).deleted_at === 0, { got: T(tid).deleted_at });
  }
  /* 未知动作：必须 400 且文案说清楚 */
  {
    const r = await mod('topic/act', { id: tid, action: 'totally_unknown' });
    ok('未知动作被拒且回 400', r.code === 400 && r.json && r.json.ok === false, { code: r.code, body: r.json });
    ok('未知动作的文案是「不认识的操作」', /不认识的操作/.test(String((r.json || {}).err || '')), r.json);
  }
  /* 不存在的主题 */
  {
    const r = await mod('topic/act', { id: 999999, action: 'pin' });
    ok('不存在的主题被拒（不是静默成功）', r.code === 400 && /不存在/.test(String((r.json || {}).err || '')), r.json);
  }

  /* ══ 审核 ══ */
  console.log('\n【2】审核（approve / reject）');
  {
    const pend = mkTopic('待审测试帖');
    db.prepare('UPDATE topics SET approved=0 WHERE id=?').run(pend);
    const r = await mod('topic/act', { id: pend, action: 'approve' });
    ok('approve → approved=1', r.code === 200 && T(pend).approved === 1, { got: T(pend).approved });
    ok('approve 写了留痕', lastLog().action === 'approve', lastLog());
    const pend2 = mkTopic('待审测试帖 2');
    db.prepare('UPDATE topics SET approved=0 WHERE id=?').run(pend2);
    const r2 = await mod('topic/act', { id: pend2, action: 'reject' });
    ok('reject  → 被软删', r2.code === 200 && T(pend2).deleted_at > 0, { got: T(pend2).deleted_at });
    ok('reject  写了留痕', lastLog().action === 'reject', lastLog());
  }

  /* ══ 楼层级 ══ */
  console.log('\n【3】楼层级动作（/api/mod/post/act）');
  {
    /* 给 tid2 加两楼 */
    const t = Math.floor(Date.now() / 1000);
    db.prepare('INSERT INTO posts (topic_id,user_id,user_name,floor,body,created_at) VALUES (?,2,?,2,?,?)')
      .run(tid2, 'hello', '第二楼内容', t);
    const rows = postOf(tid2);
    const p2 = rows.find(r => r.floor === 2);
    const before = logCount();
    const r1 = await mod('post/act', { id: p2.id, action: 'delete' });
    const after = db.prepare('SELECT deleted_at FROM posts WHERE id=?').get(p2.id);
    ok('delpost → deleted_at>0', r1.code === 200 && after.deleted_at > 0, { got: after.deleted_at });
    ok('delpost 留痕里带楼层号与前 40 字', logCount() === before + 1
      && /2 楼/.test(lastLog().note || '') && /第二楼/.test(lastLog().note || ''), lastLog());
    const r2 = await mod('post/act', { id: p2.id, action: 'restore' });
    ok('restore → deleted_at=0', r2.code === 200
      && db.prepare('SELECT deleted_at FROM posts WHERE id=?').get(p2.id).deleted_at === 0);
    const r3 = await mod('post/act', { id: 999999, action: 'delete' });
    ok('不存在的楼层被拒', r3.code === 400 && /不存在/.test(String((r3.json || {}).err || '')), r3.json);
    const r4 = await mod('post/act', { id: p2.id, action: 'nonsense' });
    ok('楼层未知动作被拒', r4.code === 400 && /不认识的操作/.test(String((r4.json || {}).err || '')), r4.json);
  }

  /* ══ 禁言 ══ */
  console.log('\n【4】禁言 / 解封');
  {
    const before = logCount();
    const r = await mod('ban', { user: 'hello', hours: 24, reason: '测试' });
    ok('ban   → 200', r.code === 200 && r.json && r.json.ok !== false, { code: r.code, body: r.json });
    const b = db.prepare('SELECT * FROM bans WHERE user_name=? COLLATE NOCASE').get('hello');
    ok('ban   真的写进了 bans 表', !!b && b.until > 0, b);
    ok('ban   留痕里写的是被禁言的人', logCount() === before + 1
      && lastLog().action === 'ban' && /hello/.test(lastLog().note || ''), lastLog());
    const r2 = await mod('unban', { user: 'hello' });
    ok('unban → 200', r2.code === 200);
    ok('unban 记录真的删掉了', !db.prepare('SELECT 1 x FROM bans WHERE user_name=? COLLATE NOCASE').get('hello'));
    ok('unban 写了留痕', lastLog().action === 'unban', lastLog());
  }

  /* ══ 举报处理 ══ */
  console.log('\n【5】举报处理（delete / lock / ignore）');
  {
    for (const action of ['delete', 'lock', 'ignore']) {
      const target = mkTopic('被举报的帖 ' + action);
      const rid = Number(db.prepare(
        `INSERT INTO reports (target_kind,target_id,topic_id,reporter,reason,status,created_at)
         VALUES ('topic',?,?,'hello','ad','open',?)`
      ).run(target, target, Math.floor(Date.now() / 1000)).lastInsertRowid);
      const r = await mod('report/handle', { id: rid, action });
      const rep = db.prepare('SELECT * FROM reports WHERE id=?').get(rid);
      ok(`举报处理 ${action.padEnd(6)} → 200 且状态不是 open`,
        r.code === 200 && rep.status !== 'open', { code: r.code, status: rep.status, body: r.json });
      const t = T(target);
      if (action === 'delete') ok('举报处理 delete 真的删了目标主题', t.deleted_at > 0, { deleted_at: t.deleted_at });
      if (action === 'lock') ok('举报处理 lock   真的锁了目标主题', t.locked === 1, { locked: t.locked });
      if (action === 'ignore') ok('举报处理 ignore 目标没被动过', t.deleted_at === 0 && t.locked === 0, t);
      ok(`举报处理 ${action.padEnd(6)} 记了处理人`, rep.by_name === 'laolv', rep.by_name);
      /* ★ 举报处置必须自己留一条痕。原来它只更新 reports 表，mod_log 里没有 ——
         事后复盘"这条举报判得对不对"时，看不到是谁判的。 */
      const rl = db.prepare('SELECT * FROM mod_log ORDER BY id DESC LIMIT 1').get();
      ok(`举报处置 ${action.padEnd(6)} 在留痕里有一条 report_${action}`,
        rl && rl.action === 'report_' + action && rl.actor === 'laolv', rl);
    }
    const r = await mod('report/handle', { id: 999999, action: 'delete' });
    ok('不存在的举报被拒', r.code === 400 && /不存在/.test(String((r.json || {}).err || '')), r.json);
  }

  /* ══ 设置类（每条都要读得回来）══ */
  console.log('\n【6】设置与开关');
  {
    const r1 = await mod('setting', { reviewFirst: 4 });
    ok('设置 review_first → 4', r1.code === 200 && r1.json && r1.json.reviewFirst === 4, r1.json);
    const r2 = await mod('limit', { topicPerHour: 7, postPerMin: 9, newbieWaitMin: 0 });
    ok('设置三条限流', r2.code === 200 && r2.json && r2.json.limits
      && r2.json.limits.topicPerHour === 7 && r2.json.limits.postPerMin === 9, r2.json);
    const r3 = await mod('mail', { notify_mail: 0, notify_reply: 1, notify_mention: 0 });
    ok('设置邮件三开关', r3.code === 200 && r3.json.ok === true, r3.json);
    const site = db.prepare("SELECT v FROM settings WHERE k='notify_mail'").get();
    ok('邮件总开关真的写进库了（0）', site && site.v === '0', site);
    await mod('mail', { notify_mail: 1, notify_reply: 1, notify_mention: 1 });
    const r4 = await mod('setting', {});
    ok('设置接口在没给任何字段时返回 400（不静默成功）', r4.code === 400, r4.json);
  }

  /* ══ 分类 ══ */
  console.log('\n【7】分类增删改');
  {
    const r1 = await mod('cat/create', { name: '测试板块A', slug: 'test-cat-a', descr: '临时' });
    ok('新建分类', r1.code === 200 && !!db.prepare('SELECT 1 x FROM categories WHERE slug=?').get('test-cat-a'), r1.json);
    const c = db.prepare('SELECT * FROM categories WHERE slug=?').get('test-cat-a');
    const r2 = await mod('cat/update', { id: c.id, name: '测试板块A改', slug: 'test-cat-a', descr: '改过' });
    ok('改分类', r2.code === 200 && db.prepare('SELECT name FROM categories WHERE id=?').get(c.id).name === '测试板块A改', r2.json);
    const r3 = await mod('cat/delete', { id: c.id });
    ok('删分类', r3.code === 200 && !db.prepare('SELECT 1 x FROM categories WHERE id=?').get(c.id), r3.json);
  }

  /* ══ 前台版主工具条（/topic/N/moderate）══ */
  console.log('\n【8】前台版主工具条（帖子页那一排按钮）');
  {
    /* ★ 必须用**真实格式**的 token（64 位十六进制）—— 2026-12-03 修：
       lib/auth.js 的 sessionToken 用 /lvsess=([0-9a-f]{64})/ 取，
       原来这里图省事写 'lvsess=x'，匹配不上 → whoami 认为没登录 →
       前台八个按钮全部 403「需要管理员权限」，而后台 /api/mod/* 走的是
       token 参数那条路，所以后台全绿、前台全红 —— 看着像"前台动作没实现"。
       实现要求 64 hex 是对的（别把垃圾 cookie 转发给账号中心），改测试。 */
    const FAKE_TOKEN = 'a'.repeat(64);
    const ck = { cookie: 'lvsess=' + FAKE_TOKEN, origin: 'http://127.0.0.1:' + PORT };
    const form = (o) => Object.entries(o).map(([k, v]) => k + '=' + encodeURIComponent(String(v))).join('&');
    /* 前台要登录态：假账号中心把所有 token 都当 laolv */
    const feActs = [
      ['pin', 'pinned', 1], ['unpin', 'pinned', 0],
      ['digest', 'digest', 1], ['undigest', 'digest', 0],
      ['lock', 'locked', 1], ['unlock', 'locked', 0],
      ['solved', 'solved', 1], ['unsolved', 'solved', 0],
    ];
    for (const [act, col, want] of feActs) {
      const r = await call(PORT, 'POST', `/topic/${tid2}/moderate`,
        form({ action: act, back: '/topic/' + tid2 }), { form: true, headers: ck });
      ok(`前台 ${act.padEnd(9)} → ${col}=${want}`,
        (r.code === 302 || r.code === 200) && T(tid2)[col] === want,
        { code: r.code, got: T(tid2)[col], body: String(r.body).slice(0, 90) });
    }
    /* 前台移动 */
    {
      const r = await call(PORT, 'POST', `/topic/${tid2}/moderate`,
        form({ action: 'move', cat: cat2, back: '/topic/' + tid2 }), { form: true, headers: ck });
      ok('前台 move      → cat_id 变了', (r.code === 302) && T(tid2).cat_id === cat2, { got: T(tid2).cat_id });
      await call(PORT, 'POST', `/topic/${tid2}/moderate`, form({ action: 'move', cat: cat1 }), { form: true, headers: ck });
    }
    /* 前台未知动作：必须 400 而不是 302（302 会让人以为成功了） */
    {
      const r = await call(PORT, 'POST', `/topic/${tid2}/moderate`,
        form({ action: 'unknown_act_here', back: '/topic/' + tid2 }), { form: true, headers: ck });
      ok('前台未知动作回 400（不是 302 —— 那会让人以为成功）', r.code === 400,
        { code: r.code, body: String(r.body).slice(0, 80) });
      ok('前台未知动作的文案说明白', /不认识的操作/.test(String(r.body)), String(r.body).slice(0, 60));
    }
  }

  /* ══ 一致性：不留痕的动作 ══ */
  console.log('\n【9】留痕完整性');
  {
    const actions = db.prepare('SELECT action, COUNT(*) c FROM mod_log GROUP BY action').all();
    const want = ['pin', 'unpin', 'digest', 'undigest', 'lock', 'unlock', 'solved', 'unsolved',
      'move', 'delete', 'restore', 'delpost', 'restorepost', 'approve', 'reject', 'ban', 'unban'];
    const got = new Set(actions.map(a => a.action));
    const missing = want.filter(w => !got.has(w));
    ok('这一轮跑过的动作都进 mod_log 了', missing.length === 0, missing);
    /* ★ 这条是本次抓到的真 bug：举报处置删帖时 deleteTopic 没传 by →
       留痕 actor 为空 →「谁删的」查不到。修完必须一条都不能空。 */
    const noActor = db.prepare("SELECT id,action,note FROM mod_log WHERE actor='' OR actor IS NULL").all();
    ok('每一条留痕都有操作人', noActor.length === 0, noActor);
    ok('每一条留痕都有时间', db.prepare('SELECT COUNT(*) c FROM mod_log WHERE created_at=0').get().c === 0);
  }

  /* ══ 清理 ══ */
  child.kill();
  acct.close();
  await sleep(200);
  try { db.close(); } catch (e) { }
  for (const f of [DB, DB + '-wal', DB + '-shm']) { try { fs.unlinkSync(f); } catch (e) { } }

  console.log('\n' + (fail ? '❌ 失败 ' + fail + ' 条：\n  - ' + fails.join('\n  - ') : '✅ 全部通过')
    + `（${pass} 通过 / ${fail} 失败）`);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });

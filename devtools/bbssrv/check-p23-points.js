#!/usr/bin/env node

'use strict';

const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const crypto = require('node:crypto');
const { spawn } = require('node:child_process');
const { DatabaseSync } = require('node:sqlite');

const ROOT = path.join(__dirname, '..');
const TAG = 'p23' + Date.now().toString(36).slice(-6);
const TMPBBS = path.join(os.tmpdir(), 'p23-bbs-' + process.pid + '.db');
const TMPCONTENT = path.join(os.tmpdir(), 'p23-content-' + process.pid + '.db');
const PORT = 3443;
const BASE = 'http://127.0.0.1:' + PORT;
const KEY = 'p23-admin-key';

const pass = [];
const fail = [];
const ok = (id, m) => pass.push(id + ' ' + m);
const no = (id, m) => fail.push(id + ' ' + m);
const J = v => JSON.stringify(v);

function rmAll(p) {
  for (const f of [p, p + '-wal', p + '-shm']) {
    try { fs.rmSync(f, { force: true }); } catch (e) {  }
  }
}
rmAll(TMPBBS);
rmAll(TMPCONTENT);


process.env.BBS_DB = TMPBBS;
process.env.CONTENT_DB = TMPCONTENT;
process.env.AUTH_LOCAL = '1';
process.env.BBS_ADMIN_KEY = KEY;


const cdb = new DatabaseSync(TMPCONTENT);
cdb.exec(`
  CREATE TABLE users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    username TEXT NOT NULL UNIQUE,
    email TEXT NOT NULL DEFAULT '',
    password TEXT NOT NULL DEFAULT '',
    role TEXT NOT NULL DEFAULT 'subscriber',
    display_name TEXT NOT NULL DEFAULT '',
    bio TEXT NOT NULL DEFAULT '',
    avatar TEXT NOT NULL DEFAULT '',
    website TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'active',
    last_login_ip TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL DEFAULT '2026-01-01 00:00:00',
    updated_at TEXT NOT NULL DEFAULT '2026-01-01 00:00:00'
  );
  CREATE TABLE sessions (
    token_hash TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL,
    expires_at INTEGER NOT NULL,
    created_at INTEGER NOT NULL DEFAULT 0
  );
`);

const sha256 = s => crypto.createHash('sha256').update(String(s)).digest('hex');
function mkUser(suffix, role) {
  const username = TAG + suffix;
  const info = cdb.prepare(`INSERT INTO users (username,email,password,role,display_name,created_at,updated_at)
    VALUES (?,?,?,?,?,?,?)`).run(username, username + '@invalid.local', 'x',
    role || 'subscriber', username, '2026-01-01 00:00:00', '2026-01-01 00:00:00');
  const id = Number(info.lastInsertRowid);
  const token = crypto.randomBytes(32).toString('hex');
  cdb.prepare('INSERT INTO sessions (token_hash,user_id,expires_at,created_at) VALUES (?,?,?,?)')
    .run(sha256(token), id, Date.now() + 3600 * 1000, Math.floor(Date.now() / 1000));
  return { id, username, token, role: role || 'subscriber' };
}


const writer = mkUser('w');
const fan = mkUser('f');
const owner = mkUser('o');
const admin = mkUser('a', 'admin');


const ENV = Object.assign({}, process.env, {
  BBS_DB: TMPBBS,
  CONTENT_DB: TMPCONTENT,
  AUTH_LOCAL: '1',
  BBS_ADMIN_KEY: KEY,
  PORT: String(PORT),
  HOST: '127.0.0.1',
  BBS_LANG_SWITCH: '0',
  
  BBS_TEST: '1',
});

let child = null;
function boot() {
  child = spawn(process.execPath, [path.join(ROOT, 'server.js')], {
    env: ENV, cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'],
  });
  child.stdout.on('data', () => {});
  child.stderr.on('data', d => {
    const s = String(d);
    if (!/ExperimentalWarning|trace-warnings/.test(s)) process.stderr.write('[srv] ' + s);
  });
}
async function waitUp(ms) {
  const t0 = Date.now();
  while (Date.now() - t0 < (ms || 15000)) {
    try {
      const r = await fetch(BASE + '/healthz');
      if (r.ok) return true;
    } catch (e) {  }
    await new Promise(r => setTimeout(r, 150));
  }
  return false;
}
function stop() {
  if (child && !child.killed) { try { child.kill('SIGKILL'); } catch (e) {  } }
  child = null;
}


let db = null;      
function q(sql, ...args) { return db.prepare(sql).get(...args); }
function all(sql, ...args) { return db.prepare(sql).all(...args); }
function run(sql, ...args) { return db.prepare(sql).run(...args); }

const NOW = () => Math.floor(Date.now() / 1000);


function mkTopic(user, o) {
  const opt = o || {};
  const catId = q('SELECT id FROM categories ORDER BY id LIMIT 1').id;
  const t = NOW() - (opt.ago || 0);
  const tid = Number(run(`INSERT INTO topics (cat_id,user_name,title,excerpt,views,replies,likes,
      last_at,last_user,created_at,approved,deleted_at)
    VALUES (?,?,?,?,0,0,0,?,?,?,?,?)`,
  catId, user, opt.title || (TAG + ' 主题'), 'x', t, user, t,
  opt.approved === undefined ? 1 : opt.approved,
  opt.deleted ? t : 0).lastInsertRowid);
  const pid = Number(run(`INSERT INTO posts (topic_id,user_name,floor,body,body_html,created_at,deleted_at)
    VALUES (?,?,?,?,?,?,?)`, tid, user, 1, opt.body || '正文内容。', '', t, 0).lastInsertRowid);
  return { tid, pid };
}
function mkReply(topicId, user, o) {
  const opt = o || {};
  const maxFloor = q('SELECT COALESCE(MAX(floor),0) m FROM posts WHERE topic_id=?', topicId).m;
  const floor = Number(maxFloor) + 1;
  const t = NOW() - (opt.ago || 0);
  const pid = Number(run(`INSERT INTO posts (topic_id,user_name,floor,body,body_html,created_at,deleted_at)
    VALUES (?,?,?,?,?,?,?)`, topicId, user, floor, opt.body || '回复内容。', '', t, 0).lastInsertRowid);
  run('UPDATE topics SET replies=replies+1 WHERE id=?', topicId);
  return { pid, floor };
}
function mkLike(user, postId, topicId) {
  run('INSERT OR IGNORE INTO likes (user_name,post_id,topic_id,created_at) VALUES (?,?,?,?)',
    user, postId, topicId, NOW());
}

async function http(method, p, o) {
  const opt = o || {};
  const headers = Object.assign({}, opt.headers || {});
  if (opt.cookie) headers.cookie = 'lvsess=' + opt.cookie;
  if (opt.form) {
    headers['content-type'] = 'application/x-www-form-urlencoded';
    headers.origin = BASE;
  }
  const r = await fetch(BASE + p, {
    method, headers, redirect: 'manual',
    body: opt.form ? new URLSearchParams(opt.form).toString() : undefined,
  });
  let text = '';
  try { text = await r.text(); } catch (e) { text = ''; }
  return { code: r.status, text, headers: r.headers };
}
async function api(method, p, body) {
  const r = await fetch(BASE + p, {
    method,
    headers: { 'x-bbs-key': KEY, 'content-type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  });
  let j = null;
  try { j = await r.json(); } catch (e) { j = null; }
  return { code: r.status, j: j || {} };
}


(async () => {
  
  const DBM = require(path.join(ROOT, 'lib', 'db'));
  db = DBM.db;
  const P = require(path.join(ROOT, 'lib', 'points'));

  boot();
  const up = await waitUp(20000);
  if (!up) {
    console.error('论坛服务没起来，闸门无法继续。');
    stop();
    process.exit(2);
  }

  

  
  {
    const r = P.rules();
    const want = { topic: 5, reply: 2, liked: 3, accepted: 10, digest: 20, replyCapPerTopic: 3 };
    const good = Object.keys(want).every(k => r[k] === want[k]);
    good ? ok('P1', `默认分值 ${J(r)}（与文档一致）`)
      : no('P1', `默认分值不对：${J(r)}，期望 ${J(want)}`);
  }

  
  {
    run("INSERT INTO settings (k,v) VALUES ('pt_topic','') ON CONFLICT(k) DO UPDATE SET v=''");
    const r = P.rules();
    
    r.topic === 5 ? ok('P2', '设置存成空串时分值仍是默认 5（没被 Number(\'\')=0 吃掉）')
      : no('P2', `空串被当成了 ${r.topic} 分（应当回落 5）`);
    run("DELETE FROM settings WHERE k='pt_topic'");
  }

  
  let base = P.statsOf(writer.username);
  const t1 = mkTopic(writer.username, { title: TAG + ' 公开主题一' });
  {
    const s = P.statsOf(writer.username);
    s.points === base.points + 5 && s.topics === base.topics + 1
      ? ok('P3', `发一篇公开主题 +5（${base.points} → ${s.points}）`)
      : no('P3', `发主题后 ${J(s)}，期望 ${base.points + 5} 分且主题 +1`);
  }

  
  {
    const before = P.statsOf(writer.username).points;
    mkTopic(writer.username, { title: TAG + ' 待审主题', approved: 0 });
    const mid = P.statsOf(writer.username).points;
    mkTopic(writer.username, { title: TAG + ' 已删主题', deleted: true });
    const after = P.statsOf(writer.username).points;
    (mid === before && after === before)
      ? ok('P4', `待审 / 已删主题都不计分（${before} → ${mid} → ${after}）`)
      : no('P4', `待审或已删被计分了：${before} → ${mid} → ${after}`);
  }

  
  {
    const cap = P.rules().replyCapPerTopic;
    const b = P.statsOf(writer.username);
    
    for (let i = 0; i < 10; i++) mkReply(t1.tid, writer.username, { body: '刷一下 ' + i });
    const afterSpam = P.statsOf(writer.username);
    const counted1 = afterSpam.replies - b.replies;
    
    const t2 = mkTopic(owner.username, { title: TAG + ' 别人的主题' });
    for (let i = 0; i < 2; i++) mkReply(t2.tid, writer.username, { body: '正常回复 ' + i });
    const afterNormal = P.statsOf(writer.username);
    const counted2 = afterNormal.replies - afterSpam.replies;
    (counted1 === cap && counted2 === 2)
      ? ok('P5', `同一主题刷 10 条只计 ${counted1} 条（封顶 ${cap}）；换个主题的 2 条正常计 ${counted2} 条`)
      : no('P5', `封顶失效：同帖 10 条计了 ${counted1}（应当 ${cap}），异帖 2 条计了 ${counted2}（应当 2）`);
    t2.tid = t2.tid;
  }

  
  {
    const b = P.statsOf(writer.username).liked;
    
    mkLike(writer.username, t1.pid, t1.tid);
    const afterSelf = P.statsOf(writer.username).liked;
    mkLike(fan.username, t1.pid, t1.tid);
    const afterOther = P.statsOf(writer.username).liked;
    (afterSelf === b && afterOther === b + 1)
      ? ok('P6', `自赞不算（${b}），别人的赞才算（${afterOther}）`)
      : no('P6', `自赞计分了：${b} → ${afterSelf} → ${afterOther}（自赞应当不变）`);
    
    run("DELETE FROM likes WHERE user_name=? AND post_id=?", fan.username, t1.pid);
    run('UPDATE topics SET likes=0 WHERE id=?', t1.tid);
  }

  
  {
    const before = P.statsOf(writer.username).liked;
    const r1 = await http('POST', '/post/' + t1.pid + '/like', { cookie: fan.token, form: { back: '/topic/' + t1.tid } });
    const afterLike = P.statsOf(writer.username).liked;
    const r2 = await http('POST', '/post/' + t1.pid + '/like', { cookie: fan.token, form: { back: '/topic/' + t1.tid } });
    const afterUn = P.statsOf(writer.username).liked;
    const r3 = await http('POST', '/post/' + t1.pid + '/like', { cookie: fan.token, form: { back: '/topic/' + t1.tid } });
    const afterAgain = P.statsOf(writer.username).liked;
    const codes = [r1.code, r2.code, r3.code].join('/');
    (afterLike === before + 1 && afterUn === before && afterAgain === before + 1)
      ? ok('P7', `赞→取消→赞 三轮后仍是 +1（${before}/${afterLike}/${afterUn}/${afterAgain}，HTTP ${codes}）`)
      : no('P7', `循环刷分有漏洞：${before} → ${afterLike} → ${afterUn} → ${afterAgain}（HTTP ${codes}）`);
  }

  
  {
    const t3 = mkTopic(owner.username, { title: TAG + ' 求助帖' });
    const ans = mkReply(t3.tid, writer.username, { body: '这是答案。' });
    const bw = P.statsOf(writer.username).accepted;
    const bo = P.statsOf(owner.username).accepted;
    run('UPDATE topics SET solved=1, solved_post_id=? WHERE id=?', ans.pid, t3.tid);
    const aw = P.statsOf(writer.username).accepted;
    const ao = P.statsOf(owner.username).accepted;
    (aw === bw + 1 && ao === bo)
      ? ok('P8', `给的是楼层作者（${bw} → ${aw}），操作人没加分（${bo}）`)
      : no('P8', `被采纳记错了人：作者 ${bw} → ${aw}，操作人 ${bo} → ${ao}`);
  }

  
  {
    const t4 = mkTopic(owner.username, { title: TAG + ' 自问自答' });
    const mine = mkReply(t4.tid, owner.username, { body: '自己补一句。' });
    const b = P.statsOf(owner.username).accepted;
    run('UPDATE topics SET solved=1, solved_post_id=? WHERE id=?', mine.pid, t4.tid);
    const a = P.statsOf(owner.username).accepted;
    a === b ? ok('P9', `楼主采纳自己的楼层不计分（${b} → ${a}）`)
      : no('P9', `自采纳被计分了：${b} → ${a}`);
  }

  
  {
    const b = P.statsOf(writer.username).digest;
    run('UPDATE topics SET digest=1 WHERE id=?', t1.tid);
    const a = P.statsOf(writer.username).digest;
    a === b + 1 ? ok('P10', `加精华 +20（digest ${b} → ${a}）`)
      : no('P10', `精华没计分：${b} → ${a}`);
  }

  
  {
    const prof = P.profileOf(writer.username);
    const th = P.thresholds();
    let wantLv = 0;
    for (let i = 1; i < P.LADDER.length; i++) if (prof.points >= th[i]) wantLv = i;
    const lvGood = prof.level === wantLv;
    const hasAccepted = prof.badges.some(x => x.key === 'accepted1');
    const hasTopic = prof.badges.some(x => x.key === 'first_topic');
    (lvGood && hasAccepted && hasTopic)
      ? ok('P11', `${prof.points} 分 → L${prof.level}「${prof.levelName}」；徽章「开口」「有问必答」都在`)
      : no('P11', `等级/徽章不对：level=${prof.level}（期望 ${wantLv}）徽章=${J(prof.badges.map(b => b.key))}`);
  }

  
  {
    const prof = P.profileOf(writer.username);
    const sum = prof.items.reduce((a, b) => a + b.sub, 0);
    
    (sum === prof.points && prof.items.length >= 3)
      ? ok('P12', `构成 ${prof.items.map(x => x.name + '+' + x.sub).join(' ')} = ${sum}，等于总分 ${prof.points}`)
      : no('P12', `构成合计 ${sum} ≠ 总分 ${prof.points}（或构成行数只有 ${prof.items.length}）`);
  }

  
  {
    const r = await http('GET', '/user/' + encodeURIComponent(writer.username));
    const hasScore = r.text.includes('pt-score') && r.text.includes(String(P.statsOf(writer.username).points));
    const hasLvl = /class="lvl lvl-\d"/.test(r.text);
    (r.code === 200 && hasScore && hasLvl)
      ? ok('P13', `GET /user/${writer.username} → 200，页面有分数与等级徽章`)
      : no('P13', `个人页不对：HTTP ${r.code}，分数卡=${hasScore}，徽章=${hasLvl}`);
  }

  
  {
    
    const need = P.thresholds()[1] - P.statsOf(writer.username).points;
    if (need > 0) {
      const n = Math.ceil(need / P.rules().topic);
      for (let i = 0; i < n; i++) mkTopic(writer.username, { title: TAG + ' 补分主题 ' + i });
    }
    const lv = P.badgesOfMany([writer.username]).get(writer.username.toLowerCase());
    const page = await http('GET', '/topic/' + t1.tid + '?all=1');
    const slice = await http('GET', '/api/more?k=floors&id=' + t1.tid + '&after=1&limit=5');
    let sliceHtml = '';
    try { sliceHtml = (JSON.parse(slice.text).html) || ''; } catch (e) { sliceHtml = ''; }
    const inPage = page.code === 200 && page.text.includes('class="lvl lvl-' + lv.level + '"');
    const inSlice = slice.code === 200 && sliceHtml.includes('class="lvl lvl-' + lv.level + '"');
    (lv.level >= 1 && inPage && inSlice)
      ? ok('P14', `L${lv.level}「${lv.name}」徽章：主题页有、分片接口也有（滚下去不会掉）`)
      : no('P14', `徽章不一致：level=${lv.level} 主题页=${inPage} 分片=${inSlice}（分片 HTTP ${slice.code}）`);
  }

  
  {
    const before = P.statsOf(writer.username).points;
    const set = await api('POST', '/api/mod/points', { topic: 7 });
    const applied = set.j && set.j.applied && set.j.applied.topic;
    const mid = P.statsOf(writer.username).points;
    const topics = P.statsOf(writer.username).topics;
    const expectDelta = topics * 2;      
    const back = await api('POST', '/api/mod/points', { topic: 5 });
    const after = P.statsOf(writer.username).points;
    (applied === 7 && mid === before + expectDelta && after === before)
      ? ok('P15', `pt_topic 5→7：${before} → ${mid}（+${expectDelta}，${topics} 篇 × 2），改回 5 复原 ${after}`)
      : no('P15', `改规则没生效：applied=${applied}，${before} → ${mid}（期望 +${expectDelta}）→ ${after}`);
  }

  
  {
    const before = P.statsOf(fan.username).points;
    
    const noKey = await fetch(BASE + '/api/mod/points', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: fan.username, delta: 9999 }),
    }).then(r => r.status).catch(() => 0);
    
    const withKey = await api('POST', '/api/mod/points', {
      name: fan.username, delta: 9999, user: fan.username, points: 9999,
    });
    const after = P.statsOf(fan.username).points;
    (noKey === 401 && after === before && !(withKey.j && withKey.j.applied && Object.keys(withKey.j.applied).length))
      ? ok('P16', `没有改分入口：无密钥 401；带密钥传 name/delta 被忽略（${before} → ${after}）`)
      : no('P16', `越权入口存在：HTTP ${noKey}，分数 ${before} → ${after}，applied=${J(withKey.j && withKey.j.applied)}`);
  }

  
  stop();
  try { db.close(); } catch (e) {  }
  try { cdb.close(); } catch (e) {  }

  console.log('\n── P2-3 积分与徽章 · 闸门 ──');
  for (const x of pass) console.log('PASS  ' + x);
  for (const x of fail) console.log('FAIL  ' + x);
  const bad = fail.length;
  console.log(`\n合计 ${pass.length + fail.length} 项：通过 ${pass.length}，失败 ${bad}`);
  console.log('判决：' + (bad ? 'FAIL' : 'PASS'));

  rmAll(TMPBBS);
  rmAll(TMPCONTENT);
  process.exit(bad ? 1 : 0);
})().catch(e => {
  console.error('闸门自身出错：', e && e.stack || e);
  stop();
  process.exit(2);
});

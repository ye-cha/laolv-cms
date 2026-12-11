#!/usr/bin/env node

'use strict';

const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const net = require('node:net');

const ROOT = path.join(__dirname, '..');
const TMP = path.join(os.tmpdir(), 'p22-paywall-' + process.pid + '.db');
for (const f of [TMP, TMP + '-wal', TMP + '-shm']) {
  try { fs.rmSync(f, { force: true }); } catch (e) {  }
}

const pass = [];
const fail = [];
const ok = (id, m) => pass.push(id + ' ' + m);
const no = (id, m) => fail.push(id + ' ' + m);
const J = (v) => JSON.stringify(v);


const TAIL = 'SECRET-TAIL-MARKER';
const HEAD = '开头这一段是所有人免费能看的。';


function makeBody(nHead, tailWords) {
  const heads = [];
  for (let i = 0; i < nHead; i++) {
    heads.push(`${HEAD}这是第 ${i + 1} 段，用来把免费额度填到差不多满。`
      + '茶要慢慢喝，话要慢慢说，文章也一样，一句一句来。');
  }
  const tail = [];
  for (let i = 0; i < (tailWords || 6); i++) {
    tail.push(`后半篇第 ${i + 1} 段：这一段是付费之后才看得到的，${TAIL}。` + '不订阅的人不该在这里。');
  }
  return heads.join('\n\n') + '\n\n' + tail.join('\n\n');
}


process.env.CONTENT_DB = TMP;
process.env.AUTH_LOCAL = '1';
process.env.SALT = 'p22-salt';
process.env.REPORT_OFFLOAD = '0';

const ADB = require(path.join(ROOT, 'lib', 'admin-db'));
const D = require(path.join(ROOT, 'lib', 'db'));
const PW = require(path.join(ROOT, 'lib', 'paywall'));
const BIL = require(path.join(ROOT, 'lib', 'billing'));
const md = require(path.join(ROOT, 'lib', 'md'));


function bootSchema() {
  const d = ADB.open();
  
  const sql = fs.readFileSync(path.join(ROOT, 'db', 'schema.sql'), 'utf8');
  d.exec(sql);
  
  try {
    d.prepare("INSERT INTO blogs (id,user_id,subdomain,title,desc,status,created_at) VALUES (1,0,'','主站','','open',0)").run();
  } catch (e) {  }
  return d;
}

const d0 = bootSchema();

let SEED = 9000;
function mkPost(title, content, o) {
  const opt = o || {};
  const id = ++SEED;
  d0.prepare(`INSERT INTO contents
    (id,type,status,title,slug,excerpt,description,keywords,content,words,content_format,
     author_id,template,"order",featured,allow_comment,views,password,published_at,pub_y,pub_m,
     created_at,updated_at,deleted_at,blog_id)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
    .run(id, opt.type || 'post', 'publish', title, opt.slug || ('p' + id), '',
      '', '', content, content.length, 'markdown',
      Number(opt.author_id) || 0, 'post', 0, 0, 1, 0, '',
      '2026-12-01 10:00:00', 2026, 12, '2026-12-01 10:00:00', '2026-12-01 10:00:00', null, 1);
  return id;
}

const POST_A = mkPost('付费的长文', makeBody(3, 6));
const POST_B = mkPost('免费的长文', makeBody(3, 6));


const LA = require(path.join(ROOT, 'lib', 'local-auth'));
function mkUser(name) {
  const r = LA.register(LA.db(), name, 'pw123456', '', name);
  if (r && r.err) throw new Error('建用户失败：' + r.err);
  const row = LA.db().prepare('SELECT id FROM users WHERE username=?').get(name);
  return Number(row.id);
}
const U_AUTHOR = mkUser('p22author');
const U_READER = mkUser('p22reader');
const U_ADMIN = mkUser('p22admin');
try {
  d0.prepare("INSERT INTO options (name,value,autoload,updated_at) VALUES ('site.admins',?,1,'2026-12-12')")
    .run(String(U_ADMIN));
} catch (e) {
  d0.prepare("UPDATE options SET value=? WHERE name='site.admins'").run(String(U_ADMIN));
}

d0.prepare('UPDATE contents SET author_id=? WHERE id=?').run(U_AUTHOR, POST_A);

const meOf = (uid, role) => ({ id: uid, name: 'u' + uid, role: role || 'user' });


{
  const item = D.findBySlug('p' + POST_A, 'zh');
  const raw = String(item.content || '');
  const before = md.render(raw);
  const masked = PW.mask(item, null, { lang: 'zh' });
  const same = masked === item;                     
  const after = md.render(String(masked.content || ''));
  if (same && before === after) {
    ok('G1', `没有收费设置时 mask() 原样返回（同一个对象）且 HTML 逐字节不变（${before.length} 字节）`);
  } else {
    no('G1', '默认状态被改动了：' + J({ same, beforeLen: before.length, afterLen: after.length }));
  }
}


const ON = { on: true, free_pct: 35, free_chars: 0, price: 0, note: '' };
PW.setItem(POST_A, 1, ON);


{
  const item = D.findBySlug('p' + POST_A, 'zh');
  const raw = md.render(String(item.content || ''));
  const masked = PW.mask(item, null, { lang: 'zh' });
  const html = md.render(String(masked.content || ''));
  const inRaw = raw.includes(TAIL);
  const inGated = html.includes(TAIL);
  
  const hasHead = html.includes('开头这一段是所有人免费能看的');
  if (inRaw && !inGated && hasHead) {
    ok('G2', `试读真的截断：原文含 ${TAIL}，会员墙后的 HTML 里 grep 不到；免费开头仍在（${masked._pw.chars}/${masked._pw.total} 字）`);
  } else {
    no('G2', '截断不对：' + J({ inRaw, inGated, hasHead }));
  }
}


{
  const item = D.findBySlug('p' + POST_A, 'zh');
  const leak = (me) => md.render(String(PW.mask(item, me, { lang: 'zh' }).content || '')).includes(TAIL);

  const anon = leak(null);
  const reader = leak(meOf(U_READER));
  const author = leak(meOf(U_AUTHOR));
  const admin = leak(meOf(U_ADMIN, 'admin'));

  
  PW.extend(1, U_READER, 12, 'grant', '');
  const readerPaid = leak(meOf(U_READER));
  
  PW.db().prepare('UPDATE paywall_members SET ends_at=? WHERE blog_id=1 AND user_id=?')
    .run(new Date(Date.now() - 1000).toISOString(), U_READER);
  const readerExpired = leak(meOf(U_READER));

  const good = anon === false && reader === false && author === true
    && admin === true && readerPaid === true && readerExpired === false;
  if (good) {
    ok('G3', '六种身份各归各位：未登录 ✗ / 未订阅 ✗ / 作者 ✓ / 超管 ✓ / 会员 ✓ / 过期 ✗');
  } else {
    no('G3', '判定矩阵不对：' + J({ anon, reader, author, admin, readerPaid, readerExpired }));
  }
  if (readerExpired === false) {
    ok('G4', '到期只看服务端时间：ends_at 拨到 1 秒前 → 立刻读不到全文（不等缓存、不看客户端）');
  } else {
    no('G4', '过期了还能读全文 —— 到期判定没生效');
  }
  
  PW.extend(1, U_READER, 12, 'grant', '');
}


{
  
  const big = '这一段没有空行'.repeat(200) + TAIL + '结尾。';
  const id = mkPost('单段超长', big);
  PW.setItem(id, 1, { on: true, free_pct: 35, free_chars: 200, price: 0, note: '' });
  const item = D.findBySlug('p' + id, 'zh');
  const m = PW.mask(item, null, { lang: 'zh' });
  const html = md.render(String(m.content || ''));
  const noTail = !html.includes(TAIL);
  const someFree = m._pw.chars > 50 && m._pw.chars <= 400;
  if (noTail && someFree) {
    ok('G5', `开头就是一大段时按句子切：只露 ${m._pw.chars} 字（预算 200），${TAIL} 没露出去`);
  } else {
    no('G5', '单段超预算没切好：' + J({ noTail, chars: m._pw.chars, total: m._pw.total }));
  }
}


{
  
  const code = '```js\nconst a = 1;\n\nconst b = 2;\nconsole.log(a, b);\n```';
  const headShort = '开头的短句。';
  const body = headShort + '\n\n' + code + '\n\n' + '填充段落'.repeat(80)
    + '\n\n尾部段落，' + TAIL + '。';
  
  const budget = PW.plainLen(headShort) + PW.plainLen(code) + 10;
  const id = mkPost('带代码块', body);
  PW.setItem(id, 1, { on: true, free_pct: 35, free_chars: budget, price: 0, note: '' });
  const item = D.findBySlug('p' + id, 'zh');
  const m = PW.mask(item, null, { lang: 'zh' });
  const src = String(m.content || '');
  const html = md.render(src);
  const fences = (src.match(/```/g) || []).length;
  const preOpen = (html.match(/<pre>/g) || []).length;
  const preClose = (html.match(/<\/pre>/g) || []).length;
  const noTail = !html.includes(TAIL);
  if (fences % 2 === 0 && preOpen === 1 && preClose === 1 && noTail) {
    ok('G6', `围栏代码块整体保留：试读里有 1 个完整 <pre>（\`\`\` 共 ${fences} 个 = 成对），内部空行没把它撕开；后半篇没露`);
  } else {
    no('G6', '代码块被切坏：' + J({ fences, preOpen, preClose, noTail, budget, chars: m._pw.chars }));
  }
}


{
  
  const parts = [];
  for (let i = 0; i < 60; i++) parts.push(`第${i}句有**加粗**和一个[链接](https://example.com/${i})。`);
  const body = parts.join('') + TAIL;
  const id = mkPost('密集行内标记', body);
  PW.setItem(id, 1, { on: true, free_pct: 35, free_chars: 150, price: 0, note: '' });
  const item = D.findBySlug('p' + id, 'zh');
  const m = PW.mask(item, null, { lang: 'zh' });
  const src = String(m.content || '');
  
  const stars = (src.match(/\*\*/g) || []).length;
  const lb = (src.match(/\[/g) || []).length;
  const rb = (src.match(/\]/g) || []).length;
  const bad = (stars % 2 !== 0) || (lb !== rb);
  const html = md.render(src);
  const noTail = !html.includes(TAIL);
  if (!bad && noTail) {
    ok('G7', `截断点不落在行内标记中间：** 成对（${stars}）、[ 与 ] 相等（${lb}/${rb}），后半篇没露`);
  } else {
    no('G7', '截断产生坏标记：' + J({ stars, lb, rb, noTail }));
  }
}


{
  const uid = U_READER;
  const before = PW.memberOf(1, uid);
  const bEnd = Date.parse(String(before.ends_at));
  const r = PW.extend(1, uid, 3, 'grant', '');
  const aEnd = Date.parse(String(r.ends_at));
  
  const diffDays = Math.round((aEnd - bEnd) / 86400000);
  if (diffDays === 90) {
    ok('G8', `续费从原到期日往后加：再来 3 个月 → 到期日 +${diffDays} 天（提前续费不白丢）`);
  } else {
    no('G8', '续费算错了：' + J({ diffDays, before: before.ends_at, after: r.ends_at }));
  }
}


{
  
  const anon = D.search(TAIL, 'zh', 1, { exclude: PW.hiddenIds(null) });
  const member = D.search(TAIL, 'zh', 1, { exclude: PW.hiddenIds(meOf(U_READER)) });
  const anonIds = anon.rows.map(r => Number(r.id));
  const memIds = member.rows.map(r => Number(r.id));
  
  const rawHit = D.search(TAIL, 'zh', 1, {}).rows.map(r => Number(r.id));
  const selfTest = rawHit.includes(POST_A);
  if (!selfTest) {
    no('G9', '前提不成立：不排除时也搜不到，说明这条判据测不到东西（TAIL 没进索引）');
  } else if (!anonIds.includes(POST_A) && memIds.includes(POST_A)) {
    ok('G9', `搜索不泄漏：匿名搜 ${TAIL} → 0 条（不排除时有 ${rawHit.length} 条），会员搜得到`);
  } else {
    no('G9', '搜索排除不对：' + J({ anonIds, memIds, rawHit }));
  }
}


const PORT = 3441;

function waitPort(port) {
  return async () => {
    for (let i = 0; i < 80; i++) {
      const up = await new Promise((res) => {
        const s = net.connect(port, '127.0.0.1');
        s.once('connect', () => { s.destroy(); res(true); });
        s.once('error', () => { s.destroy(); res(false); });
      });
      if (up) return true;
      await new Promise(x => setTimeout(x, 200));
    }
    return false;
  };
}

function startServer() {
  const { spawn } = require('node:child_process');
  const env = {
    ...process.env,
    PORT: String(PORT), HOST: '127.0.0.1', CONTENT_DB: TMP,
    PUBLIC_ORIGIN: 'http://127.0.0.1:' + PORT,
    AUTH_LOCAL: '1', SALT: 'p22-salt', REPORT_OFFLOAD: '0',
  };
  const p = spawn(process.execPath, [path.join(ROOT, 'server.js')],
    { env, stdio: ['ignore', 'pipe', 'pipe'], cwd: ROOT });
  let log = '';
  p.stdout.on('data', c => { log += c.toString(); });
  p.stderr.on('data', c => { log += c.toString(); });
  return { p, getLog: () => log };
}

async function stopServer(srv) {
  try { srv.p.kill('SIGKILL'); } catch (e) {  }
  await new Promise(r => {
    if (srv.p.exitCode !== null || srv.p.signalCode) return r();
    srv.p.once('exit', r);
    setTimeout(r, 2000);
  });
}

const tokenOf = (uid) => {
  const row = LA.db().prepare('SELECT * FROM users WHERE id=?').get(uid);
  return LA.createSession(LA.db(), row);
};

async function http(base, u, o) {
  const opt = o || {};
  const r = await fetch(base + u, {
    method: opt.method || 'GET',
    headers: opt.cookie ? { cookie: 'lvlsess=' + opt.cookie } : {},
    redirect: 'manual',
    signal: AbortSignal.timeout(20000),
  });
  return { status: r.status, loc: r.headers.get('location') || '', body: await r.text() };
}

async function httpChecks() {
  const srv = startServer();
  const base = 'http://127.0.0.1:' + PORT;
  try {
    if (!await waitPort(PORT)()) {
      no('G10', 'server 起不来：' + srv.getLog().slice(-500));
      return;
    }
    const tokR = tokenOf(U_READER);
    const tokA = tokenOf(U_AUTHOR);

    
    const anonPage = await http(base, '/member');
    const hasPrice = /¥\s*99/.test(anonPage.body);
    const hasHow = /怎么订阅/.test(anonPage.body);
    const loginLink = /\/login\?back=%2Fmember/.test(anonPage.body);
    if (anonPage.status === 200 && hasPrice && hasHow && loginLink) {
      ok('G10', 'GET /member：200，显示 ¥99 与「怎么订阅」；未登录时订阅按钮指向登录（带 back 回跳）');
    } else {
      no('G10', '/member 页不对：' + J({
        status: anonPage.status, hasPrice, hasHow, loginLink, len: anonPage.body.length,
      }));
    }

    
    const o1 = await fetch(base + '/member/order', {
      method: 'POST', redirect: 'manual',
      headers: { cookie: 'lvlsess=' + tokR, 'content-type': 'application/x-www-form-urlencoded', origin: base },
      body: '',
    });
    const loc1 = o1.headers.get('location') || '';
    const o2 = await fetch(base + '/member/order', {
      method: 'POST', redirect: 'manual',
      headers: { cookie: 'lvlsess=' + tokR, 'content-type': 'application/x-www-form-urlencoded', origin: base },
      body: '',
    });
    const loc2 = o2.headers.get('location') || '';
    const noLogin = await fetch(base + '/member/order', {
      method: 'POST', redirect: 'manual',
      headers: { 'content-type': 'application/x-www-form-urlencoded', origin: base }, body: '',
    });
    const noLoginLoc = noLogin.headers.get('location') || '';
    const same = loc1 && loc1 === loc2 && /^\/upgrade\/CK/.test(loc1);
    const guard = /\/login\?back=/.test(noLoginLoc);
    if (same && guard) {
      ok('G11', `下单：303 → ${loc1}；再点一次是**同一张单**（幂等）；未登录被送去登录`);
    } else {
      no('G11', '下单不对：' + J({ loc1, loc2, noLoginLoc, same, guard }));
    }

    
    const post = await http(base, '/p' + POST_A + '.html');
    const cardIn = /本文为付费内容/.test(post.body) && /\/member/.test(post.body);
    const tailLeak = post.body.includes(TAIL);
    if (post.status === 200 && cardIn && !tailLeak) {
      ok('G14', '文章页：正文里带「本文为付费内容」+ /member 链接（拼在正文里所以跨主题都在），后半篇没露');
    } else {
      no('G14', '文章页付费提示不对：' + J({ status: post.status, cardIn, tailLeak }));
    }

    
    const orderNo = String(loc1).split('/').pop();
    const o = BIL.byNo(orderNo);
    if (!o) {
      no('G12', '下单后库里查不到这张单：' + orderNo);
      return;
    }
    const planBefore = String((d0.prepare('SELECT plan FROM blogs WHERE id=1').get() || {}).plan || '');
    
    BIL.markProof(Number(o.id), '/uploads/fake-proof.webp', 'p22reader', '');
    const ap = BIL.approve(Number(o.id), U_ADMIN, '闸门通过');
    const planAfter = String((d0.prepare('SELECT plan FROM blogs WHERE id=1').get() || {}).plan || '');
    
    const after = await http(base, '/p' + POST_A + '.html', { cookie: tokR });
    const canRead = after.body.includes(TAIL);
    const noCard = !/本文为付费内容/.test(after.body);
    if (ap.ok && canRead && planBefore === planAfter && noCard) {
      ok('G12', `审核通过立刻生效：会员能读全文、付费卡消失；而且 blogs.plan 一个字没变（${planBefore}→${planAfter}，读者买会员不会把站升级成 pro）`);
    } else {
      no('G12', '审核通过后不对：' + J({ ok: ap.ok, err: ap.err, canRead, noCard, planBefore, planAfter }));
    }

    
    const rj = (() => {
      const c = BIL.create({ blog_id: 1, user_id: U_AUTHOR, kind: 'member' });
      if (!c.ok) return { ok: false, err: c.err };
      BIL.markProof(Number(c.order.id), '/uploads/fake-proof.webp', 'p22author', '');
      BIL.reject(Number(c.order.id), U_ADMIN, '截图看不清');
      return { ok: true, order: c.order };
    })();
    const authorAfterReject = PW.memberActive(PW.memberOf(1, U_AUTHOR));
    
    if (rj.ok && authorAfterReject === false) {
      ok('G12b', '被驳回的单不算会员：reject 之后 paywall_members 里没有这个人（钱没到就不开通）');
    } else {
      no('G12b', '驳回处理不对：' + J({ rj: rj.ok, err: rj.err, authorAfterReject }));
    }
  } catch (err) {
    no('HTTP', '异常：' + (err && err.message));
  } finally {
    await stopServer(srv);
  }
}


async function themeChecks() {
  
  try {
    d0.prepare("INSERT INTO options (name,value,autoload,updated_at) VALUES ('blog.layout','teabook',1,'2026-12-12')")
      .run();
  } catch (e) {
    d0.prepare("UPDATE options SET value='teabook' WHERE name='blog.layout'").run();
  }
  
  PW.revoke(1, U_READER, 'gate');
  const srv = startServer();
  const base = 'http://127.0.0.1:' + PORT;
  try {
    if (!await waitPort(PORT)()) {
      no('G13', '切主题后 server 起不来：' + srv.getLog().slice(-500));
      return;
    }
    const r = await http(base, '/p' + POST_A + '.html');
    const isTeabook = /class="bk-/.test(r.body);
    const tailLeak = r.body.includes(TAIL);
    const cardIn = /本文为付费内容/.test(r.body);
    if (r.status === 200 && isTeabook && !tailLeak && cardIn) {
      ok('G13', '主题覆盖绕不过：切到茶书（bk-* DOM，证明它的 views.js 真的接管了 single），正文仍然只有试读，付费提示也还在');
    } else {
      no('G13', '主题覆盖把付费墙绕过了：' + J({ status: r.status, isTeabook, tailLeak, cardIn }));
    }
  } catch (err) {
    no('G13', '异常：' + (err && err.message));
  } finally {
    await stopServer(srv);
    
    try { d0.prepare("UPDATE options SET value='laolv' WHERE name='blog.layout'").run(); } catch (e) {  }
  }
}


function cleanup() {
  try { ADB.open().close(); } catch (e) {  }
  try { PW.db().close(); } catch (e) {  }
  try { BIL.db().close(); } catch (e) {  }
  try { LA.db().close(); } catch (e) {  }
  const sleepSync = (ms) => {
    try { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); } catch (e) {  }
  };
  for (const f of [TMP + '-wal', TMP + '-shm', TMP]) {
    for (let i = 0; i < 20; i++) {
      try { fs.rmSync(f, { force: true }); break; } catch (e) { sleepSync(100); }
    }
  }
}

async function main() {
  console.log('');
  console.log('P2-2 会员订阅 / 付费墙 · 闸门');
  console.log('─'.repeat(78));

  await httpChecks();
  await themeChecks();

  console.log('');
  for (const m of pass) console.log('PASS  ' + m);
  for (const m of fail) console.log('FAIL  ' + m);
  console.log('');
  console.log(`合计 ${pass.length + fail.length} 项：通过 ${pass.length}，失败 ${fail.length}   判决：${fail.length ? 'FAIL' : 'PASS'}`);

  cleanup();
  process.exit(fail.length ? 1 : 0);
}

main().catch((e) => {
  console.error('闸门自身异常：', (e && e.stack) || e);
  try { cleanup(); } catch (x) {  }
  process.exit(1);
});

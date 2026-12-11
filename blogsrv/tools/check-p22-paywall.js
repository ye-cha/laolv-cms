#!/usr/bin/env node
/**
 * P2-2 / G-P2-2 闸门：会员订阅 / 付费墙
 * ===========================================================================
 * 文档 §7.3 P2-2：「会员订阅 / 付费墙 —— 有付费客户要求」。
 *
 * ★★ 这一项最容易"看起来做了其实没做"，所以每条判据都对着一种具体的漏法：
 *
 *   G1  默认全关：没有任何收费设置时，`mask()` 返回**同一个对象**、
 *       正文一字不改（输出与加这个功能之前逐字节一致）
 *   G2  **试读是真的截断**：把只出现在后半篇的标记词拿去 grep 渲染出的 HTML，
 *       必须找不到（而在原文里找得到）—— 不是 CSS 藏起来
 *   G3  判定矩阵：未登录 / 登录未订阅 / 会员有效 / 会员过期 / 作者本人 /
 *       平台超管，六种身份各自的结论
 *   G4  到期只看**服务端**时间：把 ends_at 拨到 1 秒前，立刻变墙
 *   G5  开头就是一大段（单块超预算）时也只露预算那么多 ——
 *       这是"付费墙对长段文章完全无效"的那种漏法
 *   G6  围栏代码块整体保留，不被空行切坏（切坏后后半篇全变成代码）
 *   G7  截断点不落在行内标记中间（不产生未闭合的 `**` / `[`）
 *   G8  续费从**原到期日**往后加，不是从今天（提前续费白丢几个月是会被算出来的账）
 *   G9  搜索不泄漏：正文后半篇才有的词，搜不到这篇文章；会员搜得到
 *   G10 真 HTTP `/member`：未登录有页面、显示价格；点订阅跳登录
 *   G11 真 HTTP 下单：303 到 `/upgrade/<单号>`；同一个人再点一次 = **同一张单**
 *   G12 审核通过：立刻生效（页面变全文）；而且 **blogs.plan 一个字都没变**
 *       （读者买会员把站升级成 pro = 花 ¥99 白拿一年 pro）
 *   G13 **主题覆盖绕不过**：切到 teabook（它有自己的 views.js single），
 *       正文仍然只有试读 —— 这是本项最核心的架构保证
 *   G14 付费提示在正文里（跨主题可见），且带着去 /member 的链接
 *
 * 跑法：node tools/check-p22-paywall.js
 */
'use strict';

const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const net = require('node:net');

const ROOT = path.join(__dirname, '..');
const TMP = path.join(os.tmpdir(), 'p22-paywall-' + process.pid + '.db');
for (const f of [TMP, TMP + '-wal', TMP + '-shm']) {
  try { fs.rmSync(f, { force: true }); } catch (e) { /* 首次没有 */ }
}

const pass = [];
const fail = [];
const ok = (id, m) => pass.push(id + ' ' + m);
const no = (id, m) => fail.push(id + ' ' + m);
const J = (v) => JSON.stringify(v);

/* 后半篇独有的标记词。G2/G9/G13 都靠它——它**只**出现在被截掉的那部分。 */
const TAIL = 'SECRET-TAIL-MARKER';
const HEAD = '开头这一段是所有人免费能看的。';

/** 造一篇正文：前半 head 若干段（约 200 字），后半带 TAIL */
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

/* ══════════════════════════════════════════════════════════════════════════
   准备临时库
   ══════════════════════════════════════════════════════════════════════════ */
process.env.CONTENT_DB = TMP;
process.env.AUTH_LOCAL = '1';
process.env.SALT = 'p22-salt';
process.env.REPORT_OFFLOAD = '0';

const ADB = require(path.join(ROOT, 'lib', 'admin-db'));
const D = require(path.join(ROOT, 'lib', 'db'));
const PW = require(path.join(ROOT, 'lib', 'paywall'));
const BIL = require(path.join(ROOT, 'lib', 'billing'));
const md = require(path.join(ROOT, 'lib', 'md'));

/* ★ 先用 admin-db 的最小建表把库立起来（server.js 启动时会补全其余）。
   这里只建闸门要用的那几张，避免依赖启动顺序。 */
function bootSchema() {
  const d = ADB.open();
  /* ★ 用仓库里的 db/schema.sql 建库（它是从生产库导出的真 DDL），
     不是闸门里手写一份 —— 手写的那份迟早跟真表结构漂移，
     而漂移的后果是"闸门全绿、线上炸"，这是闸门最没用的那种状态。 */
  const sql = fs.readFileSync(path.join(ROOT, 'db', 'schema.sql'), 'utf8');
  d.exec(sql);
  /* 主站行：billing.approve 会 `SELECT * FROM blogs WHERE id=?`，
     没有这一行会员单审核会报「站点已不存在」。 */
  try {
    d.prepare("INSERT INTO blogs (id,user_id,subdomain,title,desc,status,created_at) VALUES (1,0,'','主站','','open',0)").run();
  } catch (e) { /* 已存在 */ }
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

/* 用户：作者 / 读者 / 超管 */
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
/* 把 POST_A 的署名给作者 */
d0.prepare('UPDATE contents SET author_id=? WHERE id=?').run(U_AUTHOR, POST_A);

const meOf = (uid, role) => ({ id: uid, name: 'u' + uid, role: role || 'user' });

/* ══════════════════════════════════════════════════════════════════════════
   G1 默认全关
   ══════════════════════════════════════════════════════════════════════════ */
{
  const item = D.findBySlug('p' + POST_A, 'zh');
  const raw = String(item.content || '');
  const before = md.render(raw);
  const masked = PW.mask(item, null, { lang: 'zh' });
  const same = masked === item;                     // 同一个对象（不是"内容碰巧一样"）
  const after = md.render(String(masked.content || ''));
  if (same && before === after) {
    ok('G1', `没有收费设置时 mask() 原样返回（同一个对象）且 HTML 逐字节不变（${before.length} 字节）`);
  } else {
    no('G1', '默认状态被改动了：' + J({ same, beforeLen: before.length, afterLen: after.length }));
  }
}

/* 打开收费（后面的判据都用它） */
const ON = { on: true, free_pct: 35, free_chars: 0, price: 0, note: '' };
PW.setItem(POST_A, 1, ON);

/* ══════════════════════════════════════════════════════════════════════════
   G2 试读是真的截断
   ══════════════════════════════════════════════════════════════════════════ */
{
  const item = D.findBySlug('p' + POST_A, 'zh');
  const raw = md.render(String(item.content || ''));
  const masked = PW.mask(item, null, { lang: 'zh' });
  const html = md.render(String(masked.content || ''));
  const inRaw = raw.includes(TAIL);
  const inGated = html.includes(TAIL);
  /* 还必须有免费部分（截断不等于把全文删掉） */
  const hasHead = html.includes('开头这一段是所有人免费能看的');
  if (inRaw && !inGated && hasHead) {
    ok('G2', `试读真的截断：原文含 ${TAIL}，会员墙后的 HTML 里 grep 不到；免费开头仍在（${masked._pw.chars}/${masked._pw.total} 字）`);
  } else {
    no('G2', '截断不对：' + J({ inRaw, inGated, hasHead }));
  }
}

/* ══════════════════════════════════════════════════════════════════════════
   G3 判定矩阵
   ══════════════════════════════════════════════════════════════════════════ */
{
  const item = D.findBySlug('p' + POST_A, 'zh');
  const leak = (me) => md.render(String(PW.mask(item, me, { lang: 'zh' }).content || '')).includes(TAIL);

  const anon = leak(null);
  const reader = leak(meOf(U_READER));
  const author = leak(meOf(U_AUTHOR));
  const admin = leak(meOf(U_ADMIN, 'admin'));

  /* 给读者加会员 → 应该能看 */
  PW.extend(1, U_READER, 12, 'grant', '');
  const readerPaid = leak(meOf(U_READER));
  /* 拨到 1 秒前 → 立刻变墙（G4 一起验） */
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
  /* 复原成有效会员，后面的 HTTP 判据要用 */
  PW.extend(1, U_READER, 12, 'grant', '');
}

/* ══════════════════════════════════════════════════════════════════════════
   G5 开头一大段（单块超预算）
   ══════════════════════════════════════════════════════════════════════════ */
{
  /* 一个 1200 字的单段，free_chars=200 */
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

/* ══════════════════════════════════════════════════════════════════════════
   G6 围栏代码块整体保留
   ══════════════════════════════════════════════════════════════════════════ */
{
  /* 代码块**内部有空行** —— 按空行切块会把它撕成两半，前半截围栏没闭合，
     后半篇的正文全被当成代码（读者看到的是一整页灰底）。 */
  const code = '```js\nconst a = 1;\n\nconst b = 2;\nconsole.log(a, b);\n```';
  const headShort = '开头的短句。';
  const body = headShort + '\n\n' + code + '\n\n' + '填充段落'.repeat(80)
    + '\n\n尾部段落，' + TAIL + '。';
  /* 预算刚好覆盖前两块 → 代码块必须在试读里，而带 TAIL 的那些块进不来 */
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

/* ══════════════════════════════════════════════════════════════════════════
   G7 截断点不落在行内标记中间
   ══════════════════════════════════════════════════════════════════════════ */
{
  /* 一整段里大量加粗与链接，预算设成会落在它们中间的位置 */
  const parts = [];
  for (let i = 0; i < 60; i++) parts.push(`第${i}句有**加粗**和一个[链接](https://example.com/${i})。`);
  const body = parts.join('') + TAIL;
  const id = mkPost('密集行内标记', body);
  PW.setItem(id, 1, { on: true, free_pct: 35, free_chars: 150, price: 0, note: '' });
  const item = D.findBySlug('p' + id, 'zh');
  const m = PW.mask(item, null, { lang: 'zh' });
  const src = String(m.content || '');
  /* 未闭合的 ** 与 [ 都是坏标记：它们会让后面所有文字变成粗体/链接 */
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

/* ══════════════════════════════════════════════════════════════════════════
   G8 续费从原到期日往后加
   ══════════════════════════════════════════════════════════════════════════ */
{
  const uid = U_READER;
  const before = PW.memberOf(1, uid);
  const bEnd = Date.parse(String(before.ends_at));
  const r = PW.extend(1, uid, 3, 'grant', '');
  const aEnd = Date.parse(String(r.ends_at));
  /* 3 个月 = 90 天。从原到期日加 → 差值必须正好 90 天（不是"从现在起 90 天"） */
  const diffDays = Math.round((aEnd - bEnd) / 86400000);
  if (diffDays === 90) {
    ok('G8', `续费从原到期日往后加：再来 3 个月 → 到期日 +${diffDays} 天（提前续费不白丢）`);
  } else {
    no('G8', '续费算错了：' + J({ diffDays, before: before.ends_at, after: r.ends_at }));
  }
}

/* ══════════════════════════════════════════════════════════════════════════
   G9 搜索不泄漏
   ══════════════════════════════════════════════════════════════════════════ */
{
  /* TAIL 只出现在 POST_A / 几篇测试文章的后半篇 */
  const anon = D.search(TAIL, 'zh', 1, { exclude: PW.hiddenIds(null) });
  const member = D.search(TAIL, 'zh', 1, { exclude: PW.hiddenIds(meOf(U_READER)) });
  const anonIds = anon.rows.map(r => Number(r.id));
  const memIds = member.rows.map(r => Number(r.id));
  /* 不排除时必须能搜到（否则这条判据就是在测"关键词打错了"，等于永远绿） */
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

/* ══════════════════════════════════════════════════════════════════════════
   HTTP 部分（G10–G14）
   ══════════════════════════════════════════════════════════════════════════ */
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
  try { srv.p.kill('SIGKILL'); } catch (e) { /* 已退出 */ }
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

    /* ── G10 /member 页 ─────────────────────────────────────────────── */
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

    /* ── G11 下单 + 幂等 ────────────────────────────────────────────── */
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

    /* ── G14 付费卡在正文里 ─────────────────────────────────────────── */
    const post = await http(base, '/p' + POST_A + '.html');
    const cardIn = /本文为付费内容/.test(post.body) && /\/member/.test(post.body);
    const tailLeak = post.body.includes(TAIL);
    if (post.status === 200 && cardIn && !tailLeak) {
      ok('G14', '文章页：正文里带「本文为付费内容」+ /member 链接（拼在正文里所以跨主题都在），后半篇没露');
    } else {
      no('G14', '文章页付费提示不对：' + J({ status: post.status, cardIn, tailLeak }));
    }

    /* ── G12 审核通过 → 立刻生效，且 blogs.plan 不变 ───────────────── */
    const orderNo = String(loc1).split('/').pop();
    const o = BIL.byNo(orderNo);
    if (!o) {
      no('G12', '下单后库里查不到这张单：' + orderNo);
      return;
    }
    const planBefore = String((d0.prepare('SELECT plan FROM blogs WHERE id=1').get() || {}).plan || '');
    /* 先传凭证（状态机要求 review 才能通过） */
    BIL.markProof(Number(o.id), '/uploads/fake-proof.webp', 'p22reader', '');
    const ap = BIL.approve(Number(o.id), U_ADMIN, '闸门通过');
    const planAfter = String((d0.prepare('SELECT plan FROM blogs WHERE id=1').get() || {}).plan || '');
    /* 通过之后再抓一次文章页：应该能读全文了 */
    const after = await http(base, '/p' + POST_A + '.html', { cookie: tokR });
    const canRead = after.body.includes(TAIL);
    const noCard = !/本文为付费内容/.test(after.body);
    if (ap.ok && canRead && planBefore === planAfter && noCard) {
      ok('G12', `审核通过立刻生效：会员能读全文、付费卡消失；而且 blogs.plan 一个字没变（${planBefore}→${planAfter}，读者买会员不会把站升级成 pro）`);
    } else {
      no('G12', '审核通过后不对：' + J({ ok: ap.ok, err: ap.err, canRead, noCard, planBefore, planAfter }));
    }

    /* ── 被驳回的单不算会员 ────────────────────────────────────────── */
    const rj = (() => {
      const c = BIL.create({ blog_id: 1, user_id: U_AUTHOR, kind: 'member' });
      if (!c.ok) return { ok: false, err: c.err };
      BIL.markProof(Number(c.order.id), '/uploads/fake-proof.webp', 'p22author', '');
      BIL.reject(Number(c.order.id), U_ADMIN, '截图看不清');
      return { ok: true, order: c.order };
    })();
    const authorAfterReject = PW.memberActive(PW.memberOf(1, U_AUTHOR));
    /* 作者本来就能看自己的文章，所以这里断言的是"没给他会员"，不是"他看不到" */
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

/* ══════════════════════════════════════════════════════════════════════════
   G13 主题覆盖绕不过去
   ══════════════════════════════════════════════════════════════════════════ */
async function themeChecks() {
  /* 切到 teabook（它有自己的 themes/teabook/views.js 覆盖 single） */
  try {
    d0.prepare("INSERT INTO options (name,value,autoload,updated_at) VALUES ('blog.layout','teabook',1,'2026-12-12')")
      .run();
  } catch (e) {
    d0.prepare("UPDATE options SET value='teabook' WHERE name='blog.layout'").run();
  }
  /* 读者先停掉会员，确保是"墙"状态 */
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
    /* 改回 laolv：临时库反正要删，但保持"留下的库是干净的"这个习惯 */
    try { d0.prepare("UPDATE options SET value='laolv' WHERE name='blog.layout'").run(); } catch (e) { /* ignore */ }
  }
}

/* ══════════════════════════════════════════════════════════════════════════
   收尾
   ══════════════════════════════════════════════════════════════════════════ */
function cleanup() {
  try { ADB.open().close(); } catch (e) { /* 已关 */ }
  try { PW.db().close(); } catch (e) { /* 已关 */ }
  try { BIL.db().close(); } catch (e) { /* 已关 */ }
  try { LA.db().close(); } catch (e) { /* 已关 */ }
  const sleepSync = (ms) => {
    try { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); } catch (e) { /* 退化 */ }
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
  try { cleanup(); } catch (x) { /* ignore */ }
  process.exit(1);
});

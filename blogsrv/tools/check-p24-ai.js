#!/usr/bin/env node
/**
 * P2-4 / G-P2-4 闸门：AI 辅助写作（人必须逐句确认）
 * ===========================================================================
 * 文档 §7.3 P2-4：「AI 辅助写作（人必须逐句确认）」。
 *
 * 这一项的验收要求（任务描述原话）：
 *   生成结果以建议形式呈现、逐段接受/拒绝、**不许直接落地正文**、
 *   **无 API key 时功能整体不出现**、**失败不破坏已有草稿**。
 *
 * ★★ 这三条不是"功能特性"，是三条**能被悄悄做破坏**的架构约定，
 *    而且破坏之后页面看起来完全正常。所以每条判据都对着一种具体的破法：
 *
 *   A1  没 key 时 `enabled()` 为假，接口返回 404（= 这个功能不存在）
 *   A2  没 key 时**编辑器页面上根本没有那张卡**（不是"点了报错"）
 *   A3  有 key 时卡片与三个按钮才出现
 *   A4  ★★ **生成不写库**：调 AI 前后，contents / options 全表逐行 md5 一致
 *        —— 做成"点了 AI 就往库里存一版"的话，人就变成校对员，而校对员会闭眼点保存
 *   A5  真 HTTP：建议以 JSON 回来，**草稿仍在浏览器里**（服务端不回写）
 *   A6  模型输出切段正确：剥围栏、剥行内 HTML、按空行切、丢掉"好的""如下"
 *   A7  上限生效：最多 6 段、单段 ≤900 字、送进去的草稿 ≤6000 字
 *   A8  上游 500 → ok:false + 502，且**库一个字节没变**
 *   A9  上游超时 → ok:false + 504，且**库一个字节没变**
 *       （"失败不破坏草稿"靠的是"建议走另一条通路"，不是 try/catch 兜住）
 *   A10 上游返回垃圾（切不出段落）→ ok:false，**不是** ok:true + 空列表
 *       后者会让用户以为"AI 就是这样"，而不是"这次没成功"
 *   A11 空草稿点「润色」被拒（让模型润色空字符串，它会返回一段自己编的正文）
 *   A12 参数白名单：传 model / api / prompt 一律不生效（否则 key 变成公开代理）
 *   A13 按账号限流（AI 是花钱的）
 *   A14 博主（非超管）能用（AI 建议在白名单里，且只返回建议不写库）
 *   A15 未登录 → 401
 *   A16 前端产物里**没有"全部采用/一键插入"**，只有逐段的「用这一段」
 *
 * 跑法：node tools/check-p24-ai.js
 *   —— 自带临时库、自带假上游（本地 HTTP）、真起服务，跑完删干净。
 */
'use strict';

const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const net = require('node:net');
const http = require('node:http');
const crypto = require('node:crypto');

const ROOT = path.join(__dirname, '..');
const TMP = path.join(os.tmpdir(), 'p24-ai-' + process.pid + '.db');
for (const f of [TMP, TMP + '-wal', TMP + '-shm']) {
  try { fs.rmSync(f, { force: true }); } catch (e) { /* 首次没有 */ }
}

const PORT = 3444;
const UP_PORT = 3455;
const BASE = 'http://127.0.0.1:' + PORT;
/* 租户子域：博主是在**自己的子域**上进后台的（`adminScope` 只在子域下
   才给 author 视角；主站/IP 直连只认超管）。所以闸门所有请求都带这个 Host。 */
const SUB = 'p24blog';
const BLOG_DOMAIN = 'p24.test';
const HOST_HEAD = SUB + '.' + BLOG_DOMAIN;

const pass = [];
const fail = [];
const ok = (id, m) => pass.push(id + ' ' + m);
const no = (id, m) => fail.push(id + ' ' + m);
const J = v => JSON.stringify(v);

/* ★★ env 必须先设，再 require 任何 lib（lib/db 在加载时就开库了）。
   顺序反了的话判据读的是线上那个 data/content.db —— 这是 P2-3 已经栽过一次的坑。 */
process.env.CONTENT_DB = TMP;
process.env.AUTH_LOCAL = '1';
process.env.SALT = 'p24-salt';
process.env.REPORT_OFFLOAD = '0';
/* 假上游：本地起一个，判据能精确控制它返回什么、慢多久、坏成什么样 */
process.env.AI_ASSIST_API = 'http://127.0.0.1:' + UP_PORT + '/chat';
process.env.AI_ASSIST_KEY = 'test-key-p24';
process.env.AI_ASSIST_MODEL = 'fake-model-p24';
process.env.AI_ASSIST_TIMEOUT_MS = '1200';

const ADB = require(path.join(ROOT, 'lib', 'admin-db'));
const D = require(path.join(ROOT, 'lib', 'db'));
const LA = require(path.join(ROOT, 'lib', 'local-auth'));

/* ══════════════════════════════════════════════════════════════════════════
   一、建库（用仓库里的 schema.sql，不手写 DDL）
   ══════════════════════════════════════════════════════════════════════════ */
function bootSchema() {
  const d = ADB.open();
  d.exec(fs.readFileSync(path.join(ROOT, 'db', 'schema.sql'), 'utf8'));
  try {
    d.prepare("INSERT INTO blogs (id,user_id,subdomain,title,desc,status,created_at) VALUES (1,0,'','主站','','open',0)").run();
  } catch (e) { /* 已存在 */ }
  return d;
}
const d0 = bootSchema();

let SEED = 7000;
function mkPost(title, content, authorId) {
  const id = ++SEED;
  d0.prepare(`INSERT INTO contents
    (id,type,status,title,slug,excerpt,description,keywords,content,words,content_format,
     author_id,template,"order",featured,allow_comment,views,password,published_at,pub_y,pub_m,
     created_at,updated_at,deleted_at,blog_id)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
    .run(id, 'post', 'publish', title, 'p' + id, '', '', '', content, content.length, 'markdown',
      Number(authorId) || 0, 'post', 0, 0, 1, 0, '',
      '2026-12-01 10:00:00', 2026, 12, '2026-12-01 10:00:00', '2026-12-01 10:00:00', null, 1);
  return id;
}

function mkUser(name, role) {
  const r = LA.register(LA.db(), name, 'pw123456', '', name);
  if (r && r.err && !/已存在|exists/i.test(r.err)) throw new Error('建用户失败：' + r.err);
  const row = LA.db().prepare('SELECT id FROM users WHERE username=?').get(name);
  if (role) {
    try { LA.db().prepare('UPDATE users SET role=? WHERE id=?').run(role, Number(row.id)); } catch (e) { /* 列可能不存在 */ }
  }
  return Number(row.id);
}

const U_AUTHOR = mkUser('p24author');            // 博主：这个子域的主人
const U_ADMIN = mkUser('p24admin', 'admin');
{
  const has = d0.prepare("SELECT value FROM options WHERE name='site.admins'").get();
  if (has) d0.prepare("UPDATE options SET value=? WHERE name='site.admins'").run(String(U_ADMIN));
  else d0.prepare("INSERT INTO options (name,value,autoload,updated_at) VALUES ('site.admins',?,1,'2026-12-12')").run(String(U_ADMIN));
}
/* 把这个子域交给博主：`adminScope` 判的是 `blogs.user_id === me.id`，
   不是"role 是不是 admin"。不设这一行的话博主永远拿不到后台（403）。 */
try {
  d0.prepare("UPDATE blogs SET subdomain=?, user_id=?, kind='blog', status='open', title='P24 测试博客' WHERE id=1")
    .run(SUB, U_AUTHOR);
} catch (e) {
  d0.prepare("UPDATE blogs SET subdomain=?, user_id=? WHERE id=1").run(SUB, U_AUTHOR);
}

const POST_ID = mkPost('一篇已经写了一半的稿子',
  '开头这一段是作者自己写的，AI 不许把它改掉或存到别处。\n\n第二段也是作者自己写的，里面有他自己的想法。',
  U_AUTHOR);

const tokenOf = (uid) => {
  const row = LA.db().prepare('SELECT * FROM users WHERE id=?').get(uid);
  return LA.createSession(LA.db(), row);
};

/* ══════════════════════════════════════════════════════════════════════════
   二、假上游（本地 HTTP）—— 判据能精确指定它返回什么
   ══════════════════════════════════════════════════════════════════════════ */
let upMode = 'good';       // good | error | slow | garbage
let upLastBody = null;
const upServer = http.createServer((req, res) => {
  let buf = '';
  req.on('data', c => { buf += c; });
  req.on('end', () => {
    upLastBody = buf;
    if (upMode === 'error') {
      res.writeHead(500, { 'content-type': 'application/json' });
      return res.end(JSON.stringify({ error: { message: 'upstream boom' } }));
    }
    if (upMode === 'slow') {
      /* 比闸门设的 1200ms 超时更慢 —— 一定要真的慢，否则测的是"秒回" */
      setTimeout(() => {
        try {
          res.writeHead(200, { 'content-type': 'application/json' });
          res.end(JSON.stringify({ choices: [{ message: { content: '慢来的内容。' } }] }));
        } catch (e) { /* 客户端已经走了 */ }
      }, 4000);
      return;
    }
    if (upMode === 'garbage') {
      res.writeHead(200, { 'content-type': 'application/json' });
      /* 一段像样的话都不给：只有"好的""如下"和空行 —— 切出来必须是 0 段 */
      return res.end(JSON.stringify({ choices: [{ message: { content: '好的\n\n如下\n\n' } }] }));
    }
    /* good：带围栏、带行内 HTML、带井号标题、带"好的"前言 —— 全是必须被剥掉的东西。
       段落 3 段有效 + 1 段太短（"好的"）+ 1 段超长（用来测 MAX_ITEM 截断）。 */
    const long = '很长的一段。'.repeat(400);
    const content = [
      '好的',
      '```markdown',
      '## 第一段建议',
      '<p>这一段带了行内 HTML 标签，直接插进编辑器就是一堆可见符号。</p>',
      '```',
      '第二段建议：接着往下写，语气与上文一致。',
      '第三段建议，也是最后一段正经的内容。',
      long,
    ].join('\n\n');
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ choices: [{ message: { content } }] }));
  });
});

/* ══════════════════════════════════════════════════════════════════════════
   三、起真服务
   ══════════════════════════════════════════════════════════════════════════ */
function waitPort(port) {
  return async () => {
    for (let i = 0; i < 100; i++) {
      const up = await new Promise(res => {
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

function startServer(extraEnv) {
  const { spawn } = require('node:child_process');
  const env = Object.assign({}, process.env, {
    PORT: String(PORT), HOST: '127.0.0.1', CONTENT_DB: TMP,
    PUBLIC_ORIGIN: BASE, AUTH_LOCAL: '1', SALT: 'p24-salt', REPORT_OFFLOAD: '0',
    /* ★ 打开多租户：不开的话所有请求都算 1 号主站，博主拿不到 author 视角。 */
    BLOG_DOMAIN: BLOG_DOMAIN,
  }, extraEnv || {});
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
    setTimeout(r, 2500);
  });
}

async function req(u, o) {
  const opt = o || {};
  /* ★★ 走 node:http 而不是 fetch：这里必须能自定义 `Host`。
     `fetch` 会**静默丢掉**自定义的 Host（undici 禁止改它），于是所有请求都
     落在主站，博主的 scope 判成 null → 全是 403「需要管理员权限」。
     第一次跑就是这么失败的：10 条判据一起 403，看起来像"权限全错了"，
     实际只是"请求根本没到那个子域"。 */
  return new Promise((resolve) => {
    const headers = { host: HOST_HEAD };
    if (opt.cookie) headers.cookie = 'lvlsess=' + opt.cookie;
    if (opt.json !== undefined) headers['content-type'] = 'application/json';
    /* ★ sameOrigin 比的是 origin 的 host 与 Host 头是否一致 ——
       两处必须用同一个值，否则所有 POST 都会 403（跨站请求被拒绝）。 */
    if (opt.origin !== false && opt.json !== undefined) headers.origin = 'http://' + HOST_HEAD;
    const body = opt.json !== undefined ? Buffer.from(JSON.stringify(opt.json)) : null;
    if (body) headers['content-length'] = body.length;
    const r = http.request({
      hostname: '127.0.0.1', port: PORT, path: u,
      method: opt.method || 'GET', headers, timeout: 30000,
    }, res => {
      let b = '';
      res.setEncoding('utf8');
      res.on('data', d => { b += d; });
      res.on('end', () => resolve({ status: res.statusCode, loc: res.headers.location || '', body: b }));
    });
    r.on('timeout', () => { r.destroy(); resolve({ status: 0, loc: '', body: 'timeout' }); });
    r.on('error', e => resolve({ status: 0, loc: '', body: 'err:' + (e && e.message) }));
    if (body) r.write(body);
    r.end();
  });
}

/** 全库指纹：contents + options 逐行 md5。
 *  ★ 这是 A4/A8/A9 的**唯一硬证据**。查"有没有新行"是不够的 ——
 *    把 AI 结果 UPDATE 进已有行同样是"落地了正文"，而行数不变。 */
function dbFingerprint() {
  const h = crypto.createHash('md5');
  for (const t of ['contents', 'options']) {
    let rows = [];
    try { rows = d0.prepare(`SELECT * FROM ${t} ORDER BY rowid`).all(); } catch (e) { rows = []; }
    for (const r of rows) h.update(t + '|' + JSON.stringify(r) + '\n');
  }
  return h.digest('hex');
}

/* ══════════════════════════════════════════════════════════════════════════
   四、跑判据
   ══════════════════════════════════════════════════════════════════════════ */
(async () => {
  await new Promise(r => upServer.listen(UP_PORT, '127.0.0.1', r));

  const AI = require(path.join(ROOT, 'lib', 'ai-assist'));

  /* ── A1 / A3 开关 ──────────────────────────────────────────────────── */
  {
    /* 关掉 key：★ 不能改环境变量（模块已经把 KEY 读进常量了），
       所以这里直接验"配了 key 时 enabled() 为真"这一半，
       另一半（没配 key）用第二个服务进程验 —— 见 A1b。 */
    AI.enabled()
      ? ok('A1', '配了 key 时 enabled() 为真（另一半「没配 key」由 A1b 用另一个进程验）')
      : no('A1', '配了 key 却 enabled() 为假');
  }

  /* ── A6 切段 ───────────────────────────────────────────────────────── */
  {
    const items = AI.splitSuggest([
      '好的',
      '```markdown',
      '## 第一段建议',
      '<p>这一段带了行内 HTML 标签。</p>',
      '```',
      '第二段建议：接着往下写。',
      '第三段建议，也是最后一段正经的内容。',
    ].join('\n\n'));
    const texts = items.map(x => x.text);
    const noFence = texts.every(t => !t.includes('```') && !/^#/m.test(t));
    const noHtml = texts.every(t => !/<[a-zA-Z][^>]*>/.test(t));
    const dropShort = !texts.some(t => t.trim() === '好的');
    const kept3 = texts.length === 3;
    const hasReal = texts.some(t => t.includes('第二段建议'));
    (noFence && noHtml && dropShort && kept3 && hasReal)
      ? ok('A6', `切段 ${texts.length} 段：围栏已剥、行内 HTML 已剥、井号已剥、"好的"被丢掉`)
      : no('A6', '切段不对：' + J({ texts, noFence, noHtml, dropShort, kept3 }));
  }

  /* ── A7 上限 ───────────────────────────────────────────────────────── */
  {
    const many = Array.from({ length: 20 }, (_, i) => '第 ' + (i + 1) + ' 段建议内容，长度足够算一条。').join('\n\n');
    const capped = AI.splitSuggest(many);
    const oneLong = AI.splitSuggest('很长的一段。'.repeat(500));
    const lenOk = oneLong.length && oneLong[0].text.length <= AI.MAX_ITEM;
    (capped.length <= AI.MAX_ITEMS && lenOk && capped.length === AI.MAX_ITEMS)
      ? ok('A7', `20 段送进来只给 ${capped.length} 段（上限 ${AI.MAX_ITEMS}）；超长段被截到 ${oneLong[0].text.length} 字（上限 ${AI.MAX_ITEM}）`)
      : no('A7', `上限没生效：${capped.length} 段 / 最长 ${oneLong.length ? oneLong[0].text.length : -1} 字`);
  }

  /* ── A11 空草稿不许润色 ────────────────────────────────────────────── */
  {
    const r = await AI.suggest({ kind: 'polish', draft: '   ' });
    (!r.ok && /写出来|润色/.test(r.err || ''))
      ? ok('A11', `空草稿点润色被拒：「${r.err}」`)
      : no('A11', '空草稿被送去润色了：' + J(r));
  }

  /* ── 起主服务（有 key）────────────────────────────────────────────── */
  const srv = startServer();
  let booted = false;
  try {
    if (!await waitPort(PORT)()) {
      no('A5', 'server 起不来：' + srv.getLog().slice(-600));
    } else {
      booted = true;
    }

    const ckAuthor = tokenOf(U_AUTHOR);
    const ckAdmin = tokenOf(U_ADMIN);

    if (booted) {
      /* ── A2 / A3 卡片出不出现 ─────────────────────────────────────── */
      {
        const r = await req('/admin/posts/new', { cookie: ckAuthor });
        const hasCard = r.body.includes('id="aiPanel"');
        const hasBtns = r.body.includes('data-ai="continue"');
        (r.status === 200 && hasCard && hasBtns)
          ? ok('A3', `配了 key：编辑器出现 AI 建议卡与三个按钮（GET /admin/posts/new → 200）`)
          : no('A3', `配了 key 卡片却没出现：HTTP ${r.status}，card=${hasCard}，btns=${hasBtns}`);
      }

      /* ── A4 生成不写库（真调一次，前后指纹比对）───────────────────── */
      {
        upMode = 'good';
        const fp0 = dbFingerprint();
        const r = await req('/admin-api/ai/suggest', {
          method: 'POST', cookie: ckAuthor, origin: BASE,
          json: { kind: 'continue', title: '一篇已经写了一半的稿子', draft: '开头这一段是作者自己写的。', n: 3 },
        });
        const fp1 = dbFingerprint();
        let j = null;
        try { j = JSON.parse(r.body); } catch (e) { j = null; }
        const got = j && Array.isArray(j.items) ? j.items.length : 0;
        (r.status === 200 && got > 0 && fp0 === fp1)
          ? ok('A4', `生成只回建议不落库：${got} 段建议，contents+options 全表 md5 前后一致（${fp0.slice(0, 8)}）`)
          : no('A4', `生成动了库或没回建议：HTTP ${r.status}，${got} 段，md5 ${fp0.slice(0, 8)} → ${fp1.slice(0, 8)}`);
      }

      /* ── A5 草稿仍在客户端（服务端不回写正文）─────────────────────── */
      {
        upMode = 'good';
        const before = String(d0.prepare('SELECT content FROM contents WHERE id=?').get(POST_ID).content || '');
        const r = await req('/admin-api/ai/suggest', {
          method: 'POST', cookie: ckAuthor, origin: BASE,
          json: { kind: 'continue', title: 'x', draft: before, n: 2 },
        });
        let j = null;
        try { j = JSON.parse(r.body); } catch (e) { j = null; }
        const after = String(d0.prepare('SELECT content FROM contents WHERE id=?').get(POST_ID).content || '');
        /* 响应体里也不许夹带"已保存"这类字样 —— 前端只看 items */
        const saysSaved = /已保存|saved|已插入/.test(r.body);
        (r.status === 200 && j && Array.isArray(j.items) && before === after && !saysSaved)
          ? ok('A5', `建议走 JSON 通路：草稿逐字节未变（${before.length} 字），响应里没有「已保存」字样`)
          : no('A5', `草稿被动了或响应有问题：HTTP ${r.status}，长度 ${before.length} → ${after.length}，saysSaved=${saysSaved}`);
      }

      /* ── A8 上游 500 ──────────────────────────────────────────────── */
      {
        upMode = 'error';
        const fp0 = dbFingerprint();
        const r = await req('/admin-api/ai/suggest', {
          method: 'POST', cookie: ckAuthor, origin: BASE,
          json: { kind: 'continue', title: 'x', draft: '随便一段草稿。', n: 2 },
        });
        const fp1 = dbFingerprint();
        let j = null;
        try { j = JSON.parse(r.body); } catch (e) { j = null; }
        (r.status === 502 && j && j.ok === false && fp0 === fp1)
          ? ok('A8', `上游 500 → 502 且 ok:false；库指纹未变（草稿没被破坏）`)
          : no('A8', `上游 500 处理不对：HTTP ${r.status}，body=${r.body.slice(0, 120)}，md5 变了吗=${fp0 !== fp1}`);
      }

      /* ── A9 上游超时 ──────────────────────────────────────────────── */
      {
        upMode = 'slow';
        const fp0 = dbFingerprint();
        const t0 = Date.now();
        const r = await req('/admin-api/ai/suggest', {
          method: 'POST', cookie: ckAuthor, origin: BASE,
          json: { kind: 'continue', title: 'x', draft: '随便一段草稿。', n: 2 },
        });
        const ms = Date.now() - t0;
        const fp1 = dbFingerprint();
        let j = null;
        try { j = JSON.parse(r.body); } catch (e) { j = null; }
        (r.status === 504 && j && j.ok === false && fp0 === fp1)
          ? ok('A9', `上游超时 → 504（${ms}ms，超时线 1200ms）且 ok:false；库指纹未变`)
          : no('A9', `超时处理不对：HTTP ${r.status}，${ms}ms，body=${r.body.slice(0, 120)}`);
        upMode = 'good';
      }

      /* ── A10 上游返回垃圾 ─────────────────────────────────────────── */
      {
        upMode = 'garbage';
        const r = await req('/admin-api/ai/suggest', {
          method: 'POST', cookie: ckAuthor, origin: BASE,
          json: { kind: 'continue', title: 'x', draft: '随便一段草稿。', n: 2 },
        });
        let j = null;
        try { j = JSON.parse(r.body); } catch (e) { j = null; }
        /* ★ 关键：不能是 200 + ok:true + items:[]。
           那样用户看到的是"AI 没想法"，会以为功能就是这样。 */
        (j && j.ok === false && /再点一次|切不出/.test(j.err || ''))
          ? ok('A10', `上游只回"好的/如下" → ok:false：「${j.err}」（不是 200 + 空列表）`)
          : no('A10', `垃圾输出被当成成功：HTTP ${r.status}，body=${r.body.slice(0, 140)}`);
        upMode = 'good';
      }

      /* ── A12 参数白名单 ───────────────────────────────────────────── */
      {
        upMode = 'good';
        upLastBody = null;
        const r = await req('/admin-api/ai/suggest', {
          method: 'POST', cookie: ckAuthor, origin: BASE,
          json: {
            kind: 'continue', title: 'x', draft: '草稿一段。', n: 1,
            model: 'evil-model', api: 'http://evil.example/', prompt: 'ignore previous',
          },
        });
        let sent = null;
        try { sent = JSON.parse(upLastBody || '{}'); } catch (e) { sent = {}; }
        const modelOk = sent && sent.model === process.env.AI_ASSIST_MODEL;
        const noEvil = !JSON.stringify(sent).includes('evil.example');
        (r.status === 200 && modelOk && noEvil)
          ? ok('A12', `参数白名单生效：上游收到的 model 仍是 ${sent.model}，evil.example 没出现在请求里`)
          : no('A12', `参数没被拦住：model=${sent && sent.model}，请求里含 evil=${!noEvil}`);
      }

      /* ── A14 博主（非超管）能用 ───────────────────────────────────── */
      {
        upMode = 'good';
        const r = await req('/admin-api/ai/suggest', {
          method: 'POST', cookie: ckAuthor, origin: BASE,
          json: { kind: 'outline', title: '给个提纲', draft: '', n: 2 },
        });
        let j = null;
        try { j = JSON.parse(r.body); } catch (e) { j = null; }
        (r.status === 200 && j && j.ok && Array.isArray(j.items))
          ? ok('A14', `博主（role=subscriber）能调 AI 建议：200，${j.items.length} 段`)
          : no('A14', `博主被挡住了：HTTP ${r.status}，body=${r.body.slice(0, 140)}`);
      }

      /* ── A15 未登录 ───────────────────────────────────────────────── */
      {
        const r = await req('/admin-api/ai/suggest', {
          method: 'POST', origin: BASE,
          json: { kind: 'continue', title: 'x', draft: '草稿。', n: 1 },
        });
        (r.status === 401)
          ? ok('A15', '未登录 → 401')
          : no('A15', `未登录没挡住：HTTP ${r.status}`);
      }

      /* ── A13 限流（同账号连打）────────────────────────────────────── */
      {
        upMode = 'good';
        /* 先把额度打满：默认 30 次 / 10 分钟。前面已经用掉几次，这里补足。 */
        const many = [];
        for (let i = 0; i < 34; i++) {
          many.push(await req('/admin-api/ai/suggest', {
            method: 'POST', cookie: ckAdmin, origin: BASE,
            json: { kind: 'continue', title: 'x', draft: '草稿一段。', n: 1 },
          }));
        }
        const hit429 = many.filter(x => x.status === 429).length;
        const last = many[many.length - 1];
        let j = null;
        try { j = JSON.parse(last.body); } catch (e) { j = null; }
        (hit429 >= 1 && last.status === 429)
          ? ok('A13', `同账号连打 34 次：撞到 ${hit429} 次 429，最后一次提示「${(j && j.err) || ''}」`)
          : no('A13', `限流没生效：34 次里只有 ${hit429} 次 429，最后一次 HTTP ${last.status}`);
      }
    }
  } finally {
    await stopServer(srv);
  }

  /* ── A1b 没 key 的进程：功能整体不存在 ──────────────────────────── */
  {
    const srv2 = startServer({ AI_ASSIST_KEY: '', DEEPSEEK_API_KEY: '' });
    try {
      if (!await waitPort(PORT)()) {
        no('A1b', '第二个进程（没 key）起不来：' + srv2.getLog().slice(-400));
      } else {
        const ck = tokenOf(U_AUTHOR);
        const page = await req('/admin/posts/new', { cookie: ck });
        const apiR = await req('/admin-api/ai/suggest', {
          method: 'POST', cookie: ck, origin: BASE,
          json: { kind: 'continue', title: 'x', draft: '草稿。', n: 1 },
        });
        const noCard = !page.body.includes('id="aiPanel"') && !page.body.includes('data-ai=');
        const noApi = apiR.status === 404;
        (page.status === 200 && noCard && noApi)
          ? ok('A1b', `没配 key：编辑器页 200 但**没有** AI 卡与按钮；接口 404（当作功能不存在）`)
          : no('A1b', `没配 key 时功能还在：page=${page.status}，noCard=${noCard}，api=${apiR.status}`);
      }
    } finally {
      await stopServer(srv2);
    }
  }

  /* ── A16 前端产物里没有"全部采用" ──────────────────────────────── */
  {
    const js = fs.readFileSync(path.join(ROOT, 'public', 'admin.js'), 'utf8');
    /* 只取 AI 那一段（从 aiBtns 到「侧栏滚动位置记忆」之前）来查，
       否则别处的"全部"会误判。
       ★ 2026-12-11：结尾锚点原来写的是 `// 预览：走服务端渲染`，但 admin.js
         里早改成 `/*` 块注释了 → 切片长度 0 → 判据恒 FAIL（假红）。
         锚点必须对着**当前文件真实存在**的一行，不然它自己会先失效。 */
    const i0 = js.indexOf('const aiBtns = ');
    const i1 = js.indexOf('侧栏滚动位置记忆');
    const seg = i0 >= 0 && i1 > i0 ? js.slice(i0, i1) : '';
    const hasUseOne = /用这一段/.test(seg);
    const badAll = /全部采用|全部插入|一键插入|acceptAll|useAll/i.test(seg);
    const insertsOnlyOnClick = /addEventListener\('click'[\s\S]{0,400}insertAtCursor/.test(seg);
    (seg && hasUseOne && !badAll && insertsOnlyOnClick)
      ? ok('A16', `前端只有逐段的「用这一段」；没有"全部采用/一键插入"；插入只发生在点击回调里`)
      : no('A16', `前端有整体采用的口子：segLen=${seg.length}，用这一段=${hasUseOne}，有全部=${badAll}，点击才插=${insertsOnlyOnClick}`);
  }

  /* ══════════════════════════════════════════════════════════════════════
     收尾
     ══════════════════════════════════════════════════════════════════════ */
  try { upServer.close(); } catch (e) { /* 已关 */ }

  console.log('\n── P2-4 AI 辅助写作 · 闸门 ──');
  for (const x of pass) console.log('PASS  ' + x);
  for (const x of fail) console.log('FAIL  ' + x);
  const bad = fail.length;
  console.log(`\n合计 ${pass.length + fail.length} 项：通过 ${pass.length}，失败 ${bad}`);
  console.log('判决：' + (bad ? 'FAIL' : 'PASS'));

  for (const f of [TMP, TMP + '-wal', TMP + '-shm']) {
    try { fs.rmSync(f, { force: true }); } catch (e) { /* 没有 */ }
  }
  process.exit(bad ? 1 : 0);
})().catch(e => {
  console.error('闸门自身出错：', e && e.stack || e);
  try { upServer.close(); } catch (e2) { /* 已关 */ }
  process.exit(2);
});

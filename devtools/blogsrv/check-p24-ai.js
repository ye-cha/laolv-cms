#!/usr/bin/env node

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
  try { fs.rmSync(f, { force: true }); } catch (e) {  }
}

const PORT = 3444;
const UP_PORT = 3455;
const BASE = 'http://127.0.0.1:' + PORT;

const SUB = 'p24blog';
const BLOG_DOMAIN = 'p24.test';
const HOST_HEAD = SUB + '.' + BLOG_DOMAIN;

const pass = [];
const fail = [];
const ok = (id, m) => pass.push(id + ' ' + m);
const no = (id, m) => fail.push(id + ' ' + m);
const J = v => JSON.stringify(v);


process.env.CONTENT_DB = TMP;
process.env.AUTH_LOCAL = '1';
process.env.SALT = 'p24-salt';
process.env.REPORT_OFFLOAD = '0';

process.env.AI_ASSIST_API = 'http://127.0.0.1:' + UP_PORT + '/chat';
process.env.AI_ASSIST_KEY = 'test-key-p24';
process.env.AI_ASSIST_MODEL = 'fake-model-p24';
process.env.AI_ASSIST_TIMEOUT_MS = '1200';

const ADB = require(path.join(ROOT, 'lib', 'admin-db'));
const D = require(path.join(ROOT, 'lib', 'db'));
const LA = require(path.join(ROOT, 'lib', 'local-auth'));


function bootSchema() {
  const d = ADB.open();
  d.exec(fs.readFileSync(path.join(ROOT, 'db', 'schema.sql'), 'utf8'));
  try {
    d.prepare("INSERT INTO blogs (id,user_id,subdomain,title,desc,status,created_at) VALUES (1,0,'','主站','','open',0)").run();
  } catch (e) {  }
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
    try { LA.db().prepare('UPDATE users SET role=? WHERE id=?').run(role, Number(row.id)); } catch (e) {  }
  }
  return Number(row.id);
}

const U_AUTHOR = mkUser('p24author');            
const U_ADMIN = mkUser('p24admin', 'admin');
{
  const has = d0.prepare("SELECT value FROM options WHERE name='site.admins'").get();
  if (has) d0.prepare("UPDATE options SET value=? WHERE name='site.admins'").run(String(U_ADMIN));
  else d0.prepare("INSERT INTO options (name,value,autoload,updated_at) VALUES ('site.admins',?,1,'2026-12-12')").run(String(U_ADMIN));
}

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


let upMode = 'good';       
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
      
      setTimeout(() => {
        try {
          res.writeHead(200, { 'content-type': 'application/json' });
          res.end(JSON.stringify({ choices: [{ message: { content: '慢来的内容。' } }] }));
        } catch (e) {  }
      }, 4000);
      return;
    }
    if (upMode === 'garbage') {
      res.writeHead(200, { 'content-type': 'application/json' });
      
      return res.end(JSON.stringify({ choices: [{ message: { content: '好的\n\n如下\n\n' } }] }));
    }
    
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
  try { srv.p.kill('SIGKILL'); } catch (e) {  }
  await new Promise(r => {
    if (srv.p.exitCode !== null || srv.p.signalCode) return r();
    srv.p.once('exit', r);
    setTimeout(r, 2500);
  });
}

async function req(u, o) {
  const opt = o || {};
  
  return new Promise((resolve) => {
    const headers = { host: HOST_HEAD };
    if (opt.cookie) headers.cookie = 'lvlsess=' + opt.cookie;
    if (opt.json !== undefined) headers['content-type'] = 'application/json';
    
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


function dbFingerprint() {
  const h = crypto.createHash('md5');
  for (const t of ['contents', 'options']) {
    let rows = [];
    try { rows = d0.prepare(`SELECT * FROM ${t} ORDER BY rowid`).all(); } catch (e) { rows = []; }
    for (const r of rows) h.update(t + '|' + JSON.stringify(r) + '\n');
  }
  return h.digest('hex');
}


(async () => {
  await new Promise(r => upServer.listen(UP_PORT, '127.0.0.1', r));

  const AI = require(path.join(ROOT, 'lib', 'ai-assist'));

  
  {
    
    AI.enabled()
      ? ok('A1', '配了 key 时 enabled() 为真（另一半「没配 key」由 A1b 用另一个进程验）')
      : no('A1', '配了 key 却 enabled() 为假');
  }

  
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

  
  {
    const many = Array.from({ length: 20 }, (_, i) => '第 ' + (i + 1) + ' 段建议内容，长度足够算一条。').join('\n\n');
    const capped = AI.splitSuggest(many);
    const oneLong = AI.splitSuggest('很长的一段。'.repeat(500));
    const lenOk = oneLong.length && oneLong[0].text.length <= AI.MAX_ITEM;
    (capped.length <= AI.MAX_ITEMS && lenOk && capped.length === AI.MAX_ITEMS)
      ? ok('A7', `20 段送进来只给 ${capped.length} 段（上限 ${AI.MAX_ITEMS}）；超长段被截到 ${oneLong[0].text.length} 字（上限 ${AI.MAX_ITEM}）`)
      : no('A7', `上限没生效：${capped.length} 段 / 最长 ${oneLong.length ? oneLong[0].text.length : -1} 字`);
  }

  
  {
    const r = await AI.suggest({ kind: 'polish', draft: '   ' });
    (!r.ok && /写出来|润色/.test(r.err || ''))
      ? ok('A11', `空草稿点润色被拒：「${r.err}」`)
      : no('A11', '空草稿被送去润色了：' + J(r));
  }

  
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
      
      {
        const r = await req('/admin/posts/new', { cookie: ckAuthor });
        const hasCard = r.body.includes('id="aiPanel"');
        const hasBtns = r.body.includes('data-ai="continue"');
        (r.status === 200 && hasCard && hasBtns)
          ? ok('A3', `配了 key：编辑器出现 AI 建议卡与三个按钮（GET /admin/posts/new → 200）`)
          : no('A3', `配了 key 卡片却没出现：HTTP ${r.status}，card=${hasCard}，btns=${hasBtns}`);
      }

      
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
        
        const saysSaved = /已保存|saved|已插入/.test(r.body);
        (r.status === 200 && j && Array.isArray(j.items) && before === after && !saysSaved)
          ? ok('A5', `建议走 JSON 通路：草稿逐字节未变（${before.length} 字），响应里没有「已保存」字样`)
          : no('A5', `草稿被动了或响应有问题：HTTP ${r.status}，长度 ${before.length} → ${after.length}，saysSaved=${saysSaved}`);
      }

      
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

      
      {
        upMode = 'garbage';
        const r = await req('/admin-api/ai/suggest', {
          method: 'POST', cookie: ckAuthor, origin: BASE,
          json: { kind: 'continue', title: 'x', draft: '随便一段草稿。', n: 2 },
        });
        let j = null;
        try { j = JSON.parse(r.body); } catch (e) { j = null; }
        
        (j && j.ok === false && /再点一次|切不出/.test(j.err || ''))
          ? ok('A10', `上游只回"好的/如下" → ok:false：「${j.err}」（不是 200 + 空列表）`)
          : no('A10', `垃圾输出被当成成功：HTTP ${r.status}，body=${r.body.slice(0, 140)}`);
        upMode = 'good';
      }

      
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

      
      {
        const r = await req('/admin-api/ai/suggest', {
          method: 'POST', origin: BASE,
          json: { kind: 'continue', title: 'x', draft: '草稿。', n: 1 },
        });
        (r.status === 401)
          ? ok('A15', '未登录 → 401')
          : no('A15', `未登录没挡住：HTTP ${r.status}`);
      }

      
      {
        upMode = 'good';
        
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

  
  {
    const js = fs.readFileSync(path.join(ROOT, 'public', 'admin.js'), 'utf8');
    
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

  
  try { upServer.close(); } catch (e) {  }

  console.log('\n── P2-4 AI 辅助写作 · 闸门 ──');
  for (const x of pass) console.log('PASS  ' + x);
  for (const x of fail) console.log('FAIL  ' + x);
  const bad = fail.length;
  console.log(`\n合计 ${pass.length + fail.length} 项：通过 ${pass.length}，失败 ${bad}`);
  console.log('判决：' + (bad ? 'FAIL' : 'PASS'));

  for (const f of [TMP, TMP + '-wal', TMP + '-shm']) {
    try { fs.rmSync(f, { force: true }); } catch (e) {  }
  }
  process.exit(bad ? 1 : 0);
})().catch(e => {
  console.error('闸门自身出错：', e && e.stack || e);
  try { upServer.close(); } catch (e2) {  }
  process.exit(2);
});

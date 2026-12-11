#!/usr/bin/env node

'use strict';

const path = require('node:path');
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');

const ROOT = path.join(__dirname, '..');
const TMP = path.join(os.tmpdir(), 'p17-sub-' + process.pid + '.db');
for (const f of [TMP, TMP + '-wal', TMP + '-shm']) { try { fs.rmSync(f, { force: true }); } catch (e) {  } }

const pass = [], fail = [];
const ok = (id, m) => pass.push(id + ' ' + m);
const no = (id, m) => fail.push(id + ' ' + m);


function fakeSmtp(opts) {
  const o = opts || {};
  const log = { cmds: [], data: [], rcpt: [] };
  const server = net.createServer((sock) => {
    let buf = '', inData = false, inMsg = '', expectUser = false, expectPass = false;
    sock.write('220 fake.local ESMTP\r\n');
    sock.on('data', (d) => {
      buf += d.toString('utf8');
      let i;
      while ((i = buf.indexOf('\r\n')) >= 0) {
        const line = buf.slice(0, i);
        buf = buf.slice(i + 2);
        if (inData) {
          if (line === '.') { inData = false; log.data.push(inMsg); inMsg = ''; sock.write('250 ok queued\r\n'); continue; }
          
          inMsg += (line.startsWith('..') ? line.slice(1) : line) + '\n';
          continue;
        }
        log.cmds.push(line.split(' ')[0]);
        if (expectUser) { expectUser = false; sock.write('334 UGFzc3dvcmQ6\r\n'); expectPass = true; continue; }
        if (expectPass) { expectPass = false; sock.write('235 auth ok\r\n'); continue; }
        const cmd = line.slice(0, 4).toUpperCase();
        if (cmd === 'EHLO') sock.write('250-fake.local\r\n250-AUTH LOGIN PLAIN\r\n250 OK\r\n');
        else if (cmd === 'HELO') sock.write('250 ok\r\n');
        else if (cmd === 'AUTH') {
          if (/^AUTH LOGIN/i.test(line)) { sock.write('334 VXNlcm5hbWU6\r\n'); expectUser = true; }
          else sock.write('235 auth ok\r\n');
        }
        else if (cmd === 'MAIL') sock.write('250 ok\r\n');
        else if (cmd === 'RCPT') {
          const to = (line.match(/<([^>]+)>/) || [])[1] || '';
          log.rcpt.push(to);
          sock.write(o.rejectRcpt && to.includes(o.rejectRcpt) ? '550 no such user\r\n' : '250 ok\r\n');
        }
        else if (cmd === 'DATA') { inData = true; sock.write('354 go ahead\r\n'); }
        else if (cmd === 'QUIT') { sock.write('221 bye\r\n'); sock.end(); }
        else sock.write('250 ok\r\n');
      }
    });
    sock.on('error', () => {});
  });
  return new Promise((res) => {
    server.listen(0, '127.0.0.1', () => res({
      server, log, port: server.address().port,
      close: () => new Promise(r => server.close(r)),
    }));
  });
}


function b64body(raw, type) {
  const parts = String(raw).split(/--[^\r\n-]+/);
  for (const p of parts) {
    if (!new RegExp('Content-Type: ' + type, 'i').test(p)) continue;
    const body = p.split(/\r?\n\r?\n/).slice(1).join('\n').replace(/[^A-Za-z0-9+/=\s]/g, '');
    try { return Buffer.from(body.replace(/\s+/g, ''), 'base64').toString('utf8'); } catch (e) { return ''; }
  }
  return '';
}

async function main() {
  
  process.env.CONTENT_DB = TMP;
  const { DatabaseSync } = require('node:sqlite');
  const raw = new DatabaseSync(TMP);
  raw.exec(fs.readFileSync(path.join(ROOT, 'db', 'schema.sql'), 'utf8'));
  raw.exec(`INSERT INTO options (name,value,autoload,updated_at)
    VALUES ('blog.name','测试博客',1,'2026-12-12 00:00:00')`);
  raw.close();

  
  {
    const S0 = require(path.join(ROOT, 'lib', 'subscribe'));
    const V0 = require(path.join(ROOT, 'lib', 'subscribe-views'));
    const r = await S0.subscribe(1, 'a@b.com', {});
    const f = await S0.flush({});
    const bar = V0.bar({});
    const good = S0.enabled() === false && r.ok === false && r.state === 'off'
      && f.off === true && bar === '';
    if (good) ok('T1', '没配 SMTP：enabled=false、subscribe→off、flush 不动、前台订阅框是空串');
    else no('T1', '没配 SMTP 时仍表现成可用：' + JSON.stringify({ en: S0.enabled(), r, f, barLen: bar.length }));
    
    delete require.cache[require.resolve(path.join(ROOT, 'lib', 'mail'))];
    delete require.cache[require.resolve(path.join(ROOT, 'lib', 'subscribe'))];
    delete require.cache[require.resolve(path.join(ROOT, 'lib', 'subscribe-views'))];
  }

  
  const smtp = await fakeSmtp({});
  process.env.SMTP_HOST = '127.0.0.1';
  process.env.SMTP_PORT = String(smtp.port);
  process.env.SMTP_SECURE = 'none';
  process.env.SMTP_FROM = 'noreply@test.local';
  process.env.SMTP_FROM_NAME = '测试博客';
  process.env.PUBLIC_ORIGIN = 'https://blog.test.local';
  
  process.env.MAIL_DAILY_CAP = '20';

  const S = require(path.join(ROOT, 'lib', 'subscribe'));
  const V = require(path.join(ROOT, 'lib', 'subscribe-views'));
  const R = require(path.join(ROOT, 'lib', 'route'));
  if (!S.enabled()) { console.log('致命：假 SMTP 没被识别，后面全都没意义'); process.exit(1); }
  S.ensure();
  const d = S.ensure();
  const BID = 1;

  
  {
    const r = await S.subscribe(BID, 'Alice@Example.com', { name: '爱丽丝', ip: '1.2.3.4' });
    const row = d.prepare('SELECT * FROM subscribers WHERE blog_id=?').get(BID);
    const q = d.prepare(`SELECT kind,to_email FROM mail_queue WHERE blog_id=?`).all(BID);
    const good = r.ok && row && row.status === 'pending' && q.length === 1
      && q[0].kind === 'confirm' && !q.some(x => x.kind === 'post');
    if (good) ok('T2', `提交后是 pending，队列里只有 1 封确认信（没有通知信）：token ${String(row.token).slice(0, 8)}…`);
    else no('T2', '双确认第一步不对：' + JSON.stringify({ r, status: row && row.status, q }));
  }

  
  {
    const n = S.notifyPost(BID, { id: 101, title: '未确认测试', slug: 'nope', excerpt: 'x' }, { origin: 'https://blog.test.local' });
    if (n === 0) ok('T3', '名单里只有待确认的人 → 发文通知入队 0 封');
    else no('T3', '给未确认的订阅者发了 ' + n + ' 封通知 —— 双确认等于没做');
  }

  
  const aliceToken = d.prepare(`SELECT token FROM subscribers WHERE email_key='alice@example.com'`).get().token;
  const cfr = S.confirm(aliceToken);

  
  {
    const post = { id: 201, title: '第一篇正式文章', slug: 'first-post', excerpt: '这是摘要一段' };
    const n1 = S.notifyPost(BID, post, { origin: 'https://blog.test.local' });
    const n2 = S.notifyPost(BID, post, { origin: 'https://blog.test.local' });
    const n3 = S.notifyPost(BID, post, { origin: 'https://blog.test.local' });
    const cnt = d.prepare(`SELECT COUNT(*) c FROM mail_queue WHERE kind='post' AND content_id=201`).get().c;
    if (cfr.ok && n1 === 1 && n2 === 0 && n3 === 0 && cnt === 1) {
      ok('T4', `确认后发文入队 1 封；连调 3 次仍是 1 封（幂等唯一索引生效）`);
    } else no('T4', '重复入队没被挡住：' + JSON.stringify({ cfr, n1, n2, n3, cnt }));
  }

  
  {
    const before = smtp.log.data.length;
    const r = await S.flush({ origin: 'https://blog.test.local', limit: 10 });
    const raws = smtp.log.data.slice(before);
    
    const postRaw = raws.find(x => /Subject:/.test(x) && b64body(x, 'text/plain').includes('第一篇正式文章'));
    const postText = postRaw ? b64body(postRaw, 'text/plain') : '';
    const hasUnsub = /\/unsubscribe\?t=[a-f0-9]{16,}/i.test(postText);
    const hasListUnsub = postRaw ? /List-Unsubscribe:/i.test(postRaw) : false;
    const sentOk = d.prepare(`SELECT COUNT(*) c FROM mail_queue WHERE state='sent'`).get().c >= 2;
    if (r.sent >= 2 && sentOk && hasUnsub && hasListUnsub) {
      ok('T5', `假 SMTP 真收到 ${r.sent} 封；正文含退订链接，头里有 List-Unsubscribe（否则进垃圾箱）`);
    } else {
      no('T5', '发送/内容不对：' + JSON.stringify({ r, sentOk, hasUnsub, hasListUnsub, raws: raws.length }));
    }
  }

  
  {
    
    S.notifyPost(BID, { id: 202, title: '排队中被退订', slug: 'queued', excerpt: 'y' }, { origin: 'https://blog.test.local' });
    const waitBefore = d.prepare(`SELECT COUNT(*) c FROM mail_queue WHERE sub_id=1 AND state='wait'`).get().c;
    const u = S.unsubscribe(aliceToken);
    const row = d.prepare(`SELECT status FROM subscribers WHERE id=1`).get();
    const waitAfter = d.prepare(`SELECT COUNT(*) c FROM mail_queue WHERE sub_id=1 AND state='wait'`).get().c;
    const n = S.notifyPost(BID, { id: 203, title: '退订后的新文章', slug: 'after', excerpt: 'z' }, { origin: 'https://blog.test.local' });
    if (u.ok && row.status === 'unsub' && waitBefore > 0 && waitAfter === 0 && n === 0) {
      ok('T6', `退订即时生效；队列里排着的 ${waitBefore} 封被一并取消；之后发文入队 0 封`);
    } else {
      no('T6', '退订没生效或没清队列：' + JSON.stringify({ u, status: row.status, waitBefore, waitAfter, n }));
    }
  }

  
  {
    const before = d.prepare('SELECT COUNT(*) c FROM subscribers').get().c;
    await S.subscribe(BID, '  ALICE@EXAMPLE.COM  ', {});
    const after = d.prepare('SELECT COUNT(*) c FROM subscribers').get().c;
    if (before === after) ok('T7', `大小写 + 前后空格不同仍是同一个人（行数 ${before} → ${after}，不新增）`);
    else no('T7', `同一个邮箱被算成两个人：${before} → ${after}（他会收到两封、退订一封另一封还在发）`);
  }

  
  {
    
    const tk = d.prepare(`SELECT token FROM subscribers WHERE email_key='alice@example.com'`).get().token;
    S.unsubscribe(tk);
    const r = await S.subscribe(BID, 'alice@example.com', {});
    const row = d.prepare(`SELECT status FROM subscribers WHERE email_key='alice@example.com'`).get();
    if (r.ok && r.state === 'back' && row.status === 'pending') {
      ok('T8', '退订的人重新订阅 → 回到 pending、要再确认一次（不直接恢复）');
    } else no('T8', '重新订阅被直接恢复成已确认：' + JSON.stringify({ r, status: row.status }));
  }

  
  {
    const bad = await fakeSmtp({ rejectRcpt: 'dead@example.com' });
    
    const MAIL = require(path.join(ROOT, 'lib', 'mail'));
    MAIL.CFG.port = bad.port;
    MAIL.CFG.host = '127.0.0.1';

    
    const t = new Date().toISOString().replace('T', ' ').slice(0, 19);
    d.prepare(`INSERT INTO subscribers (blog_id,email,email_key,name,token,status,ip,created_at,confirmed_at)
      VALUES (?,?,?,?,?,'confirmed','',?,?)`).run(BID, 'dead@example.com', 'dead@example.com', '坏邮箱',
      require('crypto').randomBytes(16).toString('hex'), t, t);
    const sid = Number(d.prepare(`SELECT id FROM subscribers WHERE email_key='dead@example.com'`).get().id);
    S.notifyPost(BID, { id: 301, title: '会失败的信', slug: 'fail', excerpt: 'q' }, { origin: 'https://blog.test.local' });

    const triesSeen = [];
    let dead = 0;
    for (let i = 0; i < 4; i++) {
      d.prepare(`UPDATE mail_queue SET next_at=0 WHERE sub_id=? AND kind='post'`).run(sid);
      await S.flush({ origin: 'https://blog.test.local', limit: 20 });
      const m = d.prepare(`SELECT state,tries,next_at,last_err FROM mail_queue WHERE sub_id=? AND kind='post' AND content_id=301`)
        .get(sid);
      triesSeen.push(m ? m.tries : -1);
      if (m && m.state === 'dead') { dead = 1; break; }
    }
    const m = d.prepare(`SELECT state,tries,last_err FROM mail_queue WHERE sub_id=? AND kind='post' AND content_id=301`).get(sid);
    if (dead && m.tries === 4 && /550/.test(m.last_err)) {
      ok('T9', `RCPT 被拒 4 次后标 dead（tries 序列 ${triesSeen.join('→')}，末次错误记录："${String(m.last_err).slice(0, 28)}…"）`);
    } else {
      no('T9', '重试/放弃路径不对：' + JSON.stringify({ triesSeen, state: m && m.state, err: m && m.last_err }));
    }
    
    MAIL.CFG.port = smtp.port;
    await bad.close();
  }

  
  {
    const A = require(path.join(ROOT, 'lib', 'admin-db'));
    
    d.prepare(`UPDATE subscribers SET status='confirmed', confirmed_at='2026-12-12 00:00:00'
      WHERE email_key='alice@example.com'`).run();
    
    const ppl = d.prepare(`SELECT COUNT(*) c FROM subscribers WHERE blog_id=? AND status='confirmed'`).get(BID).c;
    const before = d.prepare(`SELECT COUNT(*) c FROM mail_queue WHERE kind='post'`).get().c;

    const id1 = A.createContent({ title: '写完直接发布', slug: 'direct-publish', content: '正文', status: 'publish' });
    const afterPublish = d.prepare(`SELECT COUNT(*) c FROM mail_queue WHERE kind='post'`).get().c;

    
    A.updateContent(id1, { title: '写完直接发布（改了个错字）', content: '正文2' });
    const afterEdit = d.prepare(`SELECT COUNT(*) c FROM mail_queue WHERE kind='post'`).get().c;

    
    const id2 = A.createContent({ title: '先存草稿', slug: 'draft-first', content: '正文', status: 'draft' });
    const afterDraft = d.prepare(`SELECT COUNT(*) c FROM mail_queue WHERE kind='post'`).get().c;
    A.setStatus(id2, 'publish');
    const afterLate = d.prepare(`SELECT COUNT(*) c FROM mail_queue WHERE kind='post'`).get().c;

    const good = ppl > 0 && afterPublish === before + ppl && afterEdit === afterPublish
      && afterDraft === afterEdit && afterLate === afterDraft + ppl;
    if (good) {
      ok('T10', `${ppl} 个已确认订阅者：新建即发布 → +${ppl} 封；改错字 → +0；存草稿 → +0；草稿转发布 → +${ppl}`);
    } else {
      no('T10', '发布挂钩不对：' + JSON.stringify({ ppl, before, afterPublish, afterEdit, afterDraft, afterLate }));
    }
  }

  
  {
    const t = new Date().toISOString().replace('T', ' ').slice(0, 19);
    const insS = d.prepare(`INSERT INTO subscribers (blog_id,email,email_key,name,token,status,ip,created_at,confirmed_at)
      VALUES (1,?,?,'','','confirmed','',?,?)`);
    for (let i = 0; i < 25; i++) {
      insS.run(`cap${i}@example.com`, `cap${i}@example.com`, t, t);
    }
    
    const sid2 = d.prepare(`SELECT id FROM subscribers WHERE email_key='cap0@example.com'`).get().id;
    const insQ = d.prepare(`INSERT INTO mail_queue
      (blog_id,content_id,sub_id,to_email,subject,body_text,body_html,kind,state,tries,next_at,created_at)
      VALUES (1,?,?,?,?,?,'','post','wait',0,0,?)`);
    for (let i = 0; i < 25; i++) {
      insQ.run(900 + i, sid2, `cap${i}@example.com`, '上限测试' + i, 'x', t);
    }
    
    d.prepare(`DELETE FROM mail_queue WHERE state='wait' AND content_id<900`).run();
    const r = await S.flush({ origin: 'https://blog.test.local', limit: 100 });
    const waitLeft = d.prepare(`SELECT COUNT(*) c FROM mail_queue WHERE state='wait'`).get().c;
    const sentToday = d.prepare(`SELECT COUNT(*) c FROM mail_queue WHERE state='sent'
      AND SUBSTR(COALESCE(sent_at,''),1,10)=?`).get(t.slice(0, 10)).c;
    
    if (r.capped === true && waitLeft > 0 && sentToday <= S.DAILY_CAP) {
      ok('T11', `到 ${S.DAILY_CAP} 封/天上限就停（cap=${S.DAILY_CAP}，今天已发 ${sentToday}），还剩 ${waitLeft} 封留在队列里等明天`);
    } else {
      no('T11', '上限没生效或把信丢了：' + JSON.stringify({ capped: r.capped, waitLeft, sentToday, cap: S.DAILY_CAP }));
    }
  }

  
  {
    const p1 = V.page({ done: '', blogName: '测试博客' });
    const p2 = V.page({ done: 'new', blogName: '测试博客' });
    const p3 = V.confirmPage({ token: 'bogus' });
    const p4 = V.unsubPage({ token: 'bogus' });
    const p5 = V.page({ done: 'already', blogName: '测试博客' });
    const good = /<form method="post" action="\/subscribe"/.test(p1.body)
      && /type="email" name="email"/.test(p1.body)
      && /确认信已经发到你的邮箱/.test(p2.body)
      && /确认链接无效/.test(p3.body)
      && /退订链接无效/.test(p4.body)
      && /已经在订阅列表里/.test(p5.body)
      
      && !/<script/i.test(p1.body + p2.body + p3.body + p4.body)
      && p1.noindex === true && p3.noindex === true && p4.noindex === true
      && /sub-wrap/.test(p1.body) && String(p1.css || '').includes('.sub-wrap');
    if (good) ok('T12', '订阅/确认/退订三页全是服务端直出（零 <script>），且都是 noindex');
    else no('T12', '页面渲染不对：' + JSON.stringify({
      form: /<form method="post" action="\/subscribe"/.test(p1.body),
      email: /type="email" name="email"/.test(p1.body),
      newMsg: /确认信已经发到你的邮箱/.test(p2.body),
      cBad: /确认链接无效/.test(p3.body),
      uBad: /退订链接无效/.test(p4.body),
      script: /<script/i.test(p1.body + p2.body + p3.body + p4.body),
      noindex: [p1.noindex, p3.noindex, p4.noindex],
      css: String(p1.css || '').slice(0, 40),
    }));
  }

  
  {
    const t = new Date().toISOString().replace('T', ' ').slice(0, 19);
    d.prepare(`INSERT INTO subscribers (blog_id,email,email_key,name,token,status,ip,created_at,confirmed_at)
      VALUES (1,'=cmd|calc@evil.com','=cmd|calc@evil.com','=1+1','','confirmed','',?,?)`).run(t, t);
    const csv = S.csv(BID);
    const hasBom = csv.charCodeAt(0) === 0xfeff;
    
    const injected = /(^|,)"=cmd/.test(csv) || /(^|,)""=cmd/.test(csv);
    const neutralized = csv.includes(`"'=cmd|calc@evil.com"`) && csv.includes(`"'=1+1"`);
    if (hasBom && neutralized && !injected) {
      ok('T13', 'CSV 带 BOM（Excel 不乱码），`=cmd|…` 与 `=1+1` 都被前导单引号中和');
    } else {
      no('T13', 'CSV 有问题：' + JSON.stringify({ hasBom, injected, neutralized: csv.slice(0, 200) }));
    }
  }

  
  {
    const a = R.resolve('/subscribe', new URLSearchParams());
    const b = R.resolve('/subscribe/confirm', new URLSearchParams());
    const c = R.resolve('/unsubscribe', new URLSearchParams());
    const d2 = R.resolve('/unsubscribe.html', new URLSearchParams());
    const e = R.resolve('/subscribe.html', new URLSearchParams());
    const good = a.kind === 'subscribe' && a.act === ''
      && b.kind === 'subscribe' && b.act === 'confirm'
      && c.kind === 'unsubscribe'
      
      && d2.kind === '404' && e.kind === '404'
      && R.RESERVED.has('subscribe') && R.RESERVED.has('unsubscribe');
    if (good) ok('T14', '路由：/subscribe、/subscribe/confirm、/unsubscribe 都对；两个 slug 已保留，文章抢不走');
    else no('T14', '路由解析不对：' + JSON.stringify({ a, b, c, d2, e }));
  }

  
  await httpChecks(d);

  await smtp.close();

  
  console.log('');
  for (const m of pass) console.log('PASS  ' + m);
  for (const m of fail) console.log('FAIL  ' + m);
  console.log(`\n合计 ${pass.length + fail.length} 项：通过 ${pass.length}，失败 ${fail.length}`
    + `   判决：${fail.length ? 'FAIL' : 'PASS'}`);
  process.exit(fail.length ? 1 : 0);
}


async function httpChecks(db) {
  const { spawn } = require('node:child_process');
  const PORT = 3417;
  const env = { ...process.env, PORT: String(PORT), HOST: '127.0.0.1', CONTENT_DB: TMP, PUBLIC_ORIGIN: 'http://127.0.0.1:' + PORT };
  const p = spawn(process.execPath, [path.join(ROOT, 'server.js')], { env, stdio: ['ignore', 'pipe', 'pipe'], cwd: ROOT });
  let out = '';
  p.stdout.on('data', (c) => { out += c.toString(); });
  p.stderr.on('data', (c) => { out += c.toString(); });

  const waitPort = async () => {
    for (let i = 0; i < 60; i++) {
      const okp = await new Promise((res) => {
        const s = net.connect(PORT, '127.0.0.1');
        s.once('connect', () => { s.destroy(); res(true); });
        s.once('error', () => { s.destroy(); res(false); });
      });
      if (okp) return true;
      await new Promise(r => setTimeout(r, 250));
    }
    return false;
  };

  const get = async (u) => {
    const ctl = AbortSignal.timeout(15000);
    const r = await fetch('http://127.0.0.1:' + PORT + u, { signal: ctl, redirect: 'manual' });
    return { status: r.status, body: await r.text(), headers: r.headers };
  };

  try {
    if (!await waitPort()) {
      no('T15', 'server 起不来：' + out.slice(-400));
      return;
    }
    const a = await get('/subscribe');
    const b = await get('/unsubscribe?t=deadbeefdeadbeefdeadbeefdeadbeef');
    const c = await get('/subscribe/confirm?t=%20bad%20');
    const aOk = a.status === 200 && /name="email"/.test(a.body) && /action="\/subscribe"/.test(a.body);
    const bOk = b.status === 200 && /退订链接无效|已退订/.test(b.body);
    const cOk = c.status === 200 && /确认链接无效/.test(c.body);
    
    if (aOk && bOk && cOk) {
      ok('T15', `真 server：/subscribe 200 有表单；坏 token 退订 200 说"链接无效"；坏 token 确认 200 说"确认链接无效"（都不是 500）`);
    } else {
      no('T15', '真 server 结果不对：' + JSON.stringify({
        a: a.status, b: b.status, c: c.status, aOk, bOk, cOk,
        snippet: a.body.replace(/\s+/g, ' ').slice(0, 160),
      }));
    }
  } catch (e) {
    no('T15', '真 HTTP 检查异常：' + (e && e.message));
  } finally {
    
    try { p.kill('SIGKILL'); } catch (e) {  }
  }
}

main().catch((e) => { console.error('闸门自身异常：', e && e.stack || e); process.exit(1); });

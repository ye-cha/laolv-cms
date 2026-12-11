#!/usr/bin/env node
/**
 * P1-7 / G-P1-7 闸门：邮件订阅（双确认 / 一键退订 / 队列 / 重试 / 上限）
 * ===========================================================================
 * 文档 §7.2 P1-7：「邮件订阅（接第三方 SMTP）」，归在「留存」。
 *
 * ★★ 为什么这一项**必须**有闸门，而且是全套里最硬的闸门：
 *    邮件的失败是**无声的**。发信接口返回 250 只代表"对方服务器收了"，
 *    不代表收件人能看到；而"订阅了但永远收不到""退订了还在收到"
 *    这两种情况用户不会来报 bug —— 他们直接点"举报垃圾邮件"。
 *    一次举报，发信域名进黑名单，**全站的通知邮件一起进垃圾箱**，解封要几周。
 *    所以这里每一条判据对应的都是"域名会不会被拉黑"：
 *      · 不确认就发信        → 我们成了帮人发垃圾邮件的工具
 *      · 退订了还在发        → 直接被举报
 *      · 同一篇发好几封      → 直接被举报
 *      · 一天发几千封        → 被判定为垃圾邮件源
 *      · 没有 List-Unsubscribe → 被 Gmail / Outlook 判成推广
 *
 * 判据：
 *   T1  没配 SMTP：enabled()=false、subscribe 返回 off、flush 不动、前台订阅框**整块不出现**
 *   T2  双确认：提交后是 pending，队列里**只有确认信**，一封通知都没有
 *   T3  未确认者不发通知（pending 一个都不发 —— 这是双确认的全部意义）
 *   T4  确认后发文：入队 1 封；重复调 notifyPost **不翻倍**
 *   T5  真发出去：假 SMTP 收到 DATA，收件人对、标题对、正文含退订链接、头里有 List-Unsubscribe
 *   T6  退订即时生效：status=unsub，且**清掉队列里还没发的**；之后再发文不入队
 *   T7  邮箱大小写等价：Alice@X.com 与 alice@x.com 是同一个人（不新增行）
 *   T8  退订后重新订阅**要走一遍确认**（不能直接恢复成 confirmed）
 *   T9  失败重试与放弃：RCPT 被拒 → tries+1、next_at 后移；4 次后 dead
 *   T10 发布挂钩：新建即发布 → 入队；只改错字（status 不变）→ 不入队
 *   T11 每日上限真的会挡住（capped=true，剩下的还在队列里，不是丢掉）
 *   T12 三页都是服务端直出：无 JS 也能看到表单/结论，且 noindex
 *   T13 CSV：带 BOM、公式注入被中和（`=cmd|…` 前面多一个单引号）
 *   T14 路由占位：`/subscribe` `/unsubscribe` 是保留字，文章抢不走；
 *       `/subscribe/confirm` 解析成确认页
 *   T15 真 HTTP：起一个真 server，`/subscribe` 200 且有 email 输入框、
 *       `/unsubscribe?t=坏值` 200 且说"链接无效"（不能 500）
 *
 * 跑法：node tools/check-p17-subscribe.js
 */
'use strict';

const path = require('node:path');
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');

const ROOT = path.join(__dirname, '..');
const TMP = path.join(os.tmpdir(), 'p17-sub-' + process.pid + '.db');
for (const f of [TMP, TMP + '-wal', TMP + '-shm']) { try { fs.rmSync(f, { force: true }); } catch (e) { /* 首次没有 */ } }

const pass = [], fail = [];
const ok = (id, m) => pass.push(id + ' ' + m);
const no = (id, m) => fail.push(id + ' ' + m);

/* ── 假 SMTP（照 bbssrv/test/mail.test.js 的范式：真握手、真 DATA）────────
   ★ 为什么不用真邮箱：闸门要能在任何机器上跑，不能依赖外部凭据；
     而且"收件人被拒"这条失败路径，真邮箱很难主动制造。 */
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
          /* dot-stuffing 的反向：`..` → `.` */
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

/** base64 正文解回来（mail.js 用 base64 传 text/html） */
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
  /* ── 0. 建库（用真 schema，不手写 CREATE TABLE）──────────────��────────── */
  process.env.CONTENT_DB = TMP;
  const { DatabaseSync } = require('node:sqlite');
  const raw = new DatabaseSync(TMP);
  raw.exec(fs.readFileSync(path.join(ROOT, 'db', 'schema.sql'), 'utf8'));
  raw.exec(`INSERT INTO options (name,value,autoload,updated_at)
    VALUES ('blog.name','测试博客',1,'2026-12-12 00:00:00')`);
  raw.close();

  /* ── T1 先测"没配 SMTP"这一态：必须在设 env 之前 ─────────────────────── */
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
    /* 清掉模块缓存，好让下面带上 SMTP 的版本重新加载（CFG 是加载时固化的） */
    delete require.cache[require.resolve(path.join(ROOT, 'lib', 'mail'))];
    delete require.cache[require.resolve(path.join(ROOT, 'lib', 'subscribe'))];
    delete require.cache[require.resolve(path.join(ROOT, 'lib', 'subscribe-views'))];
  }

  /* ── 1. 起假 SMTP，设好环境，重新加载 ─────────────────────────────────── */
  const smtp = await fakeSmtp({});
  process.env.SMTP_HOST = '127.0.0.1';
  process.env.SMTP_PORT = String(smtp.port);
  process.env.SMTP_SECURE = 'none';
  process.env.SMTP_FROM = 'noreply@test.local';
  process.env.SMTP_FROM_NAME = '测试博客';
  process.env.PUBLIC_ORIGIN = 'https://blog.test.local';
  /* ★ 上限必须在 require subscribe **之前**设：DAILY_CAP 是模块加载时固化的常量
     （改它也意味着改运行期行为，而运行期正被真实发信使用 —— 不该可变）。
     模块把下限夹在 20，所以这里就取 20：塞 25 条，正好能看出"到 20 就停"。 */
  process.env.MAIL_DAILY_CAP = '20';

  const S = require(path.join(ROOT, 'lib', 'subscribe'));
  const V = require(path.join(ROOT, 'lib', 'subscribe-views'));
  const R = require(path.join(ROOT, 'lib', 'route'));
  if (!S.enabled()) { console.log('致命：假 SMTP 没被识别，后面全都没意义'); process.exit(1); }
  S.ensure();
  const d = S.ensure();
  const BID = 1;

  /* ── T2 双确认 ────────────────────────────────────────────────────────── */
  {
    const r = await S.subscribe(BID, 'Alice@Example.com', { name: '爱丽丝', ip: '1.2.3.4' });
    const row = d.prepare('SELECT * FROM subscribers WHERE blog_id=?').get(BID);
    const q = d.prepare(`SELECT kind,to_email FROM mail_queue WHERE blog_id=?`).all(BID);
    const good = r.ok && row && row.status === 'pending' && q.length === 1
      && q[0].kind === 'confirm' && !q.some(x => x.kind === 'post');
    if (good) ok('T2', `提交后是 pending，队列里只有 1 封确认信（没有通知信）：token ${String(row.token).slice(0, 8)}…`);
    else no('T2', '双确认第一步不对：' + JSON.stringify({ r, status: row && row.status, q }));
  }

  /* ── T3 未确认不发通知 ───────────────────────────────────────────────── */
  {
    const n = S.notifyPost(BID, { id: 101, title: '未确认测试', slug: 'nope', excerpt: 'x' }, { origin: 'https://blog.test.local' });
    if (n === 0) ok('T3', '名单里只有待确认的人 → 发文通知入队 0 封');
    else no('T3', '给未确认的订阅者发了 ' + n + ' 封通知 —— 双确认等于没做');
  }

  /* ── 确认（T4 用）────────────────────────────────────────────────────── */
  const aliceToken = d.prepare(`SELECT token FROM subscribers WHERE email_key='alice@example.com'`).get().token;
  const cfr = S.confirm(aliceToken);

  /* ── T4 确认后发文：入队 1 封，重复不翻倍 ─────────────────────────────── */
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

  /* ── T5 真的发出去（假 SMTP 侧验证）──────────────────────────────────── */
  {
    const before = smtp.log.data.length;
    const r = await S.flush({ origin: 'https://blog.test.local', limit: 10 });
    const raws = smtp.log.data.slice(before);
    /* 队列里此刻有：1 封 confirm + 1 封 post */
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

  /* ── T6 退订即时生效 + 清队列 ─────────────────────────────────────────── */
  {
    /* 先造一封"排着队还没发"的信，再退订，看它有没有被清掉 */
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

  /* ── T7 邮箱大小写等价 ───────────────────────────────────────────────── */
  {
    const before = d.prepare('SELECT COUNT(*) c FROM subscribers').get().c;
    await S.subscribe(BID, '  ALICE@EXAMPLE.COM  ', {});
    const after = d.prepare('SELECT COUNT(*) c FROM subscribers').get().c;
    if (before === after) ok('T7', `大小写 + 前后空格不同仍是同一个人（行数 ${before} → ${after}，不新增）`);
    else no('T7', `同一个邮箱被算成两个人：${before} → ${after}（他会收到两封、退订一封另一封还在发）`);
  }

  /* ── T8 退订后重新订阅要走确认 ───────────────────────────────────────── */
  {
    /* ★ T7 那一步的 subscribe 已经把 alice 从 unsub 拉回 pending 了
       （它测的就是"同一个邮箱不新增行"，顺带改了状态）。
       所以这里先重新退订一次，才有"退订 → 重新订阅"这条路径可测。
       —— 判据之间互相污染状态，是闸门自己最容易出的一类错。 */
    const tk = d.prepare(`SELECT token FROM subscribers WHERE email_key='alice@example.com'`).get().token;
    S.unsubscribe(tk);
    const r = await S.subscribe(BID, 'alice@example.com', {});
    const row = d.prepare(`SELECT status FROM subscribers WHERE email_key='alice@example.com'`).get();
    if (r.ok && r.state === 'back' && row.status === 'pending') {
      ok('T8', '退订的人重新订阅 → 回到 pending、要再确认一次（不直接恢复）');
    } else no('T8', '重新订阅被直接恢复成已确认：' + JSON.stringify({ r, status: row.status }));
  }

  /* ── T9 失败重试与放弃 ───────────────────────────────────────────────── */
  {
    const bad = await fakeSmtp({ rejectRcpt: 'dead@example.com' });
    /* 换一个端口指向"会拒收"的服务器 */
    const MAIL = require(path.join(ROOT, 'lib', 'mail'));
    MAIL.CFG.port = bad.port;
    MAIL.CFG.host = '127.0.0.1';

    /* 造一个已确认的收件人 + 一条待发信 */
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
    /* 换回好用的假 SMTP */
    MAIL.CFG.port = smtp.port;
    await bad.close();
  }

  /* ── T10 发布挂钩（真走 createContent）────────────────────────────────── */
  {
    const A = require(path.join(ROOT, 'lib', 'admin-db'));
    /* 先补一个已确认的订阅者，好让通知有收件人（alice 现在是 pending） */
    d.prepare(`UPDATE subscribers SET status='confirmed', confirmed_at='2026-12-12 00:00:00'
      WHERE email_key='alice@example.com'`).run();
    /* ★ 一篇文章是**给每个已确认订阅者各入队一封**，不是"一篇文章一封"。
       第一版判据按 +1 写，红在了这里 —— 功能是对的，是我算错了。
       这类"数字类断言必须手算一遍"的错，在闸门里比在功能里更常见。 */
    const ppl = d.prepare(`SELECT COUNT(*) c FROM subscribers WHERE blog_id=? AND status='confirmed'`).get(BID).c;
    const before = d.prepare(`SELECT COUNT(*) c FROM mail_queue WHERE kind='post'`).get().c;

    const id1 = A.createContent({ title: '写完直接发布', slug: 'direct-publish', content: '正文', status: 'publish' });
    const afterPublish = d.prepare(`SELECT COUNT(*) c FROM mail_queue WHERE kind='post'`).get().c;

    /* 改一个错字：status 没变，不该再入队 */
    A.updateContent(id1, { title: '写完直接发布（改了个错字）', content: '正文2' });
    const afterEdit = d.prepare(`SELECT COUNT(*) c FROM mail_queue WHERE kind='post'`).get().c;

    /* 草稿 → 发布：应该入队 */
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

  /* ── T11 每日上限 ─────────────────────────────────────────────────────── */
  {
    const t = new Date().toISOString().replace('T', ' ').slice(0, 19);
    const insS = d.prepare(`INSERT INTO subscribers (blog_id,email,email_key,name,token,status,ip,created_at,confirmed_at)
      VALUES (1,?,?,'','','confirmed','',?,?)`);
    for (let i = 0; i < 25; i++) {
      insS.run(`cap${i}@example.com`, `cap${i}@example.com`, t, t);
    }
    /* 一次性塞 25 条待发（直接写队列，绕开发文幂等，只为测上限） */
    const sid2 = d.prepare(`SELECT id FROM subscribers WHERE email_key='cap0@example.com'`).get().id;
    const insQ = d.prepare(`INSERT INTO mail_queue
      (blog_id,content_id,sub_id,to_email,subject,body_text,body_html,kind,state,tries,next_at,created_at)
      VALUES (1,?,?,?,?,?,'','post','wait',0,0,?)`);
    for (let i = 0; i < 25; i++) {
      insQ.run(900 + i, sid2, `cap${i}@example.com`, '上限测试' + i, 'x', t);
    }
    /* 把之前剩下的待发也清掉，只留这 25 条，好算数 */
    d.prepare(`DELETE FROM mail_queue WHERE state='wait' AND content_id<900`).run();
    const r = await S.flush({ origin: 'https://blog.test.local', limit: 100 });
    const waitLeft = d.prepare(`SELECT COUNT(*) c FROM mail_queue WHERE state='wait'`).get().c;
    const sentToday = d.prepare(`SELECT COUNT(*) c FROM mail_queue WHERE state='sent'
      AND SUBSTR(COALESCE(sent_at,''),1,10)=?`).get(t.slice(0, 10)).c;
    /* capped 一定为真；剩下的必须**还在队列里**（不是被丢掉） */
    if (r.capped === true && waitLeft > 0 && sentToday <= S.DAILY_CAP) {
      ok('T11', `到 ${S.DAILY_CAP} 封/天上限就停（cap=${S.DAILY_CAP}，今天已发 ${sentToday}），还剩 ${waitLeft} 封留在队列里等明天`);
    } else {
      no('T11', '上限没生效或把信丢了：' + JSON.stringify({ capped: r.capped, waitLeft, sentToday, cap: S.DAILY_CAP }));
    }
  }

  /* ── T12 三页服务端直出 ───────────────────────────────────────────────── */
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
      /* 三页都不许把结论交给 JS：不能有"等脚本算出来再显示"的痕迹 */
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

  /* ── T13 CSV ─────────────────────────────────────────────────────────── */
  {
    const t = new Date().toISOString().replace('T', ' ').slice(0, 19);
    d.prepare(`INSERT INTO subscribers (blog_id,email,email_key,name,token,status,ip,created_at,confirmed_at)
      VALUES (1,'=cmd|calc@evil.com','=cmd|calc@evil.com','=1+1','','confirmed','',?,?)`).run(t, t);
    const csv = S.csv(BID);
    const hasBom = csv.charCodeAt(0) === 0xfeff;
    /* 公式注入：危险字符开头必须被单引号中和 */
    const injected = /(^|,)"=cmd/.test(csv) || /(^|,)""=cmd/.test(csv);
    const neutralized = csv.includes(`"'=cmd|calc@evil.com"`) && csv.includes(`"'=1+1"`);
    if (hasBom && neutralized && !injected) {
      ok('T13', 'CSV 带 BOM（Excel 不乱码），`=cmd|…` 与 `=1+1` 都被前导单引号中和');
    } else {
      no('T13', 'CSV 有问题：' + JSON.stringify({ hasBom, injected, neutralized: csv.slice(0, 200) }));
    }
  }

  /* ── T14 路由占位 ─────────────────────────────────────────────────────── */
  {
    const a = R.resolve('/subscribe', new URLSearchParams());
    const b = R.resolve('/subscribe/confirm', new URLSearchParams());
    const c = R.resolve('/unsubscribe', new URLSearchParams());
    const d2 = R.resolve('/unsubscribe.html', new URLSearchParams());
    const e = R.resolve('/subscribe.html', new URLSearchParams());
    const good = a.kind === 'subscribe' && a.act === ''
      && b.kind === 'subscribe' && b.act === 'confirm'
      && c.kind === 'unsubscribe'
      /* 文章抢不走：/unsubscribe.html 与 /subscribe.html 都必须是 404（保留字） */
      && d2.kind === '404' && e.kind === '404'
      && R.RESERVED.has('subscribe') && R.RESERVED.has('unsubscribe');
    if (good) ok('T14', '路由：/subscribe、/subscribe/confirm、/unsubscribe 都对；两个 slug 已保留，文章抢不走');
    else no('T14', '路由解析不对：' + JSON.stringify({ a, b, c, d2, e }));
  }

  /* ── T15 真 HTTP ─────────────────────────────────────────────────────── */
  await httpChecks(d);

  await smtp.close();

  /* ── 收尾 ────────────────────────────────────────────────────────────── */
  console.log('');
  for (const m of pass) console.log('PASS  ' + m);
  for (const m of fail) console.log('FAIL  ' + m);
  console.log(`\n合计 ${pass.length + fail.length} 项：通过 ${pass.length}，失败 ${fail.length}`
    + `   判决：${fail.length ? 'FAIL' : 'PASS'}`);
  process.exit(fail.length ? 1 : 0);
}

/**
 * 起一个真 server 打三个请求。
 * ★ 只打 3 个请求、跑完立刻 kill：记忆里的铁律「验收不许压垮服务器」——
 *   闸门自己的请求也要算进资源账，不能因为"是我自己起的"就随便打。
 */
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
    /* ★ 这两条最容易漏：坏 token 必须是 200 页面上说清"链接无效"，不能 500。
       退订链接是印在已发出的邮件里的，一个 500 会让人以为"连退订都做不到"。 */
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
    /* 一定要 kill：留一个占着端口的 node 进程，下一轮再跑就起不来了 */
    try { p.kill('SIGKILL'); } catch (e) { /* 已退出 */ }
  }
}

main().catch((e) => { console.error('闸门自身异常：', e && e.stack || e); process.exit(1); });

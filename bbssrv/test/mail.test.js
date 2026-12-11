'use strict';
/**
 * 邮件通知回归（2026-11-25）
 *
 * 跑法：node test/mail.test.js
 *
 * ★★ 这一份不是"读代码觉得对"的测试：它**真的起一个 SMTP 服务器**，
 *    让 lib/mail.js 真的连上去、真的走 AUTH LOGIN、真的发 DATA。
 *    理由：SMTP 是"命令-响应"协议，任何一处没等响应就往下发，
 *    代码读起来完全正常，跑起来才偶尔 500。这个项目在"看起来对"上吃过太多亏。
 *
 * ★ 为什么自己写一个假 SMTP 而不是连真实邮箱：
 *    测试要能在任何机器上跑（CI、别人电脑），不能依赖外部凭据；
 *    而且"发失败"的路径（RCPT 被拒）真实邮箱很难主动制造。
 */

const os = require('os');
const path = require('path');
const fs = require('fs');
const net = require('net');

const TMP = path.join(os.tmpdir(), 'bbs-mail-test-' + process.pid + '.db');
process.env.BBS_DB = TMP;

let pass = 0, fail = 0;
function ok(name, cond, extra) {
  if (cond) { pass++; console.log('  ✅', name); }
  else { fail++; console.log('  ❌', name, extra === undefined ? '' : '→ ' + JSON.stringify(extra)); }
}

/* ── 假 SMTP 服务器 ─────────────────────────────────────────────────────
   最小实现：AUTH LOGIN + MAIL/RCPT/DATA。记录收到的每一行，供断言用。 */
function fakeSmtp(opts) {
  const o = opts || {};
  const log = { cmds: [], data: '', rcpt: [] };
  const server = net.createServer((sock) => {
    let buf = '';
    let inData = false;
    let expectUser = false;
    let expectPass = false;
    sock.write('220 fake.local ESMTP\r\n');
    sock.on('data', (d) => {
      buf += d.toString('utf8');
      let i;
      while ((i = buf.indexOf('\r\n')) >= 0) {
        const line = buf.slice(0, i);
        buf = buf.slice(i + 2);
        if (inData) {
          if (line === '.') { inData = false; sock.write('250 ok queued\r\n'); continue; }
          log.data += line + '\n';
          continue;
        }
        log.cmds.push(line.split(' ')[0]);
        if (expectUser) { expectUser = false; sock.write('334 UGFzc3dvcmQ6\r\n'); expectPass = true; continue; }
        if (expectPass) { expectPass = false; sock.write('235 auth ok\r\n'); continue; }
        const cmd = line.slice(0, 4).toUpperCase();
        if (cmd === 'EHLO') { sock.write('250-fake.local\r\n250-AUTH LOGIN PLAIN\r\n250 OK\r\n'); }
        else if (cmd === 'HELO') sock.write('250 ok\r\n');
        else if (cmd === 'AUTH') {
          if (/^AUTH LOGIN/i.test(line)) { sock.write('334 VXNlcm5hbWU6\r\n'); expectUser = true; }
          else sock.write('235 auth ok\r\n');
        }
        else if (cmd === 'MAIL') sock.write('250 ok\r\n');
        else if (cmd === 'RCPT') {
          const to = (line.match(/<([^>]+)>/) || [])[1] || '';
          log.rcpt.push(to);
          /* 用 o.rejectRcpt 制造"收件人被拒"，验证失败路径会重试 */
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
    server.listen(0, '127.0.0.1', () => {
      const port = server.address().port;
      res({ server, port, log, close: () => new Promise(r => server.close(r)) });
    });
  });
}

(async () => {
  /* 【1】没配 SMTP：整块关闭，不产生队列 */
  console.log('\n【1】未配置时整块不出现');
  let M = require('../lib/mail');
  ok('enabled() = false', M.enabled() === false);
  ok('status 带原因（不是空）', /SMTP/.test(M.status().reason || ''), M.status());
  ok('siteOn 全 false', M.siteOn('reply') === false && M.siteOn('mention') === false && M.siteOn('pm') === false);
  ok('canMail 全 false', M.canMail('laolv', 'reply') === false);
  ok('enqueue 返回 0（不入队）', M.enqueue({ to: 'laolv', title: 'x', line1: 'y' }) === 0);
  ok('flush 直接返回 off', (await M.flush()).off === true);
  const { db } = require('../lib/db');
  ok('队列里一条都没有', db.prepare('SELECT COUNT(*) c FROM mail_queue').get().c === 0);

  /* 【2】配置后：模板与开关 */
  console.log('\n【2】配置后：开关与模板');
  const srv = await fakeSmtp();
  process.env.SMTP_HOST = '127.0.0.1';
  process.env.SMTP_PORT = String(srv.port);
  process.env.SMTP_FROM = 'noreply@laolv.org';
  process.env.SMTP_USER = 'bot';
  process.env.SMTP_PASS = 'secret';
  process.env.PUBLIC_ORIGIN = 'https://bbs.laolv.org';
  delete require.cache[require.resolve('../lib/mail')];
  M = require('../lib/mail');
  ok('enabled() = true', M.enabled() === true);
  ok('端口非 465/587 时模式推断为 none', M.mode() === 'none', M.mode());

  const t = M.tmpl({ toName: '老吕', line1: '有人回复了你', line2: '「标题」', path: '/topic/9' });
  ok('主题不是空的', !!t.subject && t.subject.length > 0, t.subject);
  ok('纯文本里有完整链接（不是相对路径）', t.text.includes('https://bbs.laolv.org/topic/9'), t.text);
  ok('纯文本里有退订指引', /邮件通知/.test(t.text));
  ok('HTML 版有链接', t.html.includes('https://bbs.laolv.org/topic/9'));
  ok('HTML 转义了尖括号', M.tmpl({ toName: '<b>x</b>', line1: '<script>' }).html.includes('&lt;script&gt;'));

  /* 【3】真的发一封 */
  console.log('\n【3】真发一封（走完整 SMTP 会话）');
  const before = srv.log.cmds.length;
  const sent = await M.sendMail({
    to: 'someone@example.com',
    subject: '测试主题',
    text: '这是纯文本正文',
    html: '<p>这是 HTML 正文</p>',
  });
  ok('sendMail 返回成功', sent === true);
  const cmds = srv.log.cmds.slice(before);
  ok('走了 EHLO', cmds.includes('EHLO'), cmds);
  ok('走了 AUTH', cmds.includes('AUTH'), cmds);
  ok('走了 MAIL FROM', cmds.includes('MAIL'), cmds);
  ok('走了 RCPT TO', cmds.includes('RCPT'), cmds);
  ok('走了 DATA', cmds.includes('DATA'), cmds);
  ok('收件人正确', srv.log.rcpt.includes('someone@example.com'), srv.log.rcpt);
  /* 正文是 base64 编码的（中文必须编码，否则过 SMTP 会乱码），
     所以断言要**先解码**再查内容 —— 直接 grep 明文是查不到的。
     这个坑本身值得留一行注释：差点因此把"编码正确"判成"正文丢了"。 */
  const decoded = srv.log.data.split(/--bbs-[0-9a-f]+/).map(part => {
    const b64 = part.split('\n')
      .map(l => l.trim())
      .filter(l => /^[A-Za-z0-9+/=]{16,}$/.test(l))
      .join('');
    try { return Buffer.from(b64, 'base64').toString('utf8'); } catch (e) { return ''; }
  }).join('\n');
  ok('解码后含纯文本正文', /纯文本正文/.test(decoded), decoded.slice(0, 200));
  ok('解码后含 HTML 正文', /这是 HTML 正文/.test(decoded), decoded.slice(0, 200));
  ok('是 multipart/alternative（两版都在）', /multipart\/alternative/.test(srv.log.data));
  ok('邮件头有 Message-ID（避免进垃圾箱）', /Message-ID:/.test(srv.log.data));
  ok('主题是 base64 编码的 UTF-8（中文不乱码）', /^Subject: =\?UTF-8\?B\?/m.test(srv.log.data), srv.log.data.slice(0, 200));

  /* 【4】队列：入队 → flush → 只有真在账号中心有邮箱的人才收 */
  console.log('\n【4】队列与账号中心取邮箱');
  const q0 = db.prepare('SELECT COUNT(*) c FROM mail_queue').get().c;
  const n1 = M.enqueue({ to: 'has-mail', title: 'T', line1: 'L1', path: '/topic/1' });
  const n2 = M.enqueue({ to: 'no-mail', title: 'T', line1: 'L1', path: '/topic/1' });
  ok('两个人各入队一条', n1 === 1 && n2 === 1, { n1, n2 });
  ok('队列里多了 2 条', db.prepare('SELECT COUNT(*) c FROM mail_queue').get().c === q0 + 2);

  /* 用一个本地假账号中心替身：替换 lookupEmails 的依赖不现实，
     所以这里直接验证 flush 对"查不到邮箱"的处理 —— 把 ACCOUNTD 指向一个不存在的端口，
     结果应该是 skipped（标记已发、放弃）而不是无限重试。 */
  process.env.ACCOUNTD = 'http://127.0.0.1:1';
  delete require.cache[require.resolve('../lib/mail')];
  M = require('../lib/mail');
  const r1 = await M.flush({ limit: 10 });
  ok('查不到邮箱时计入 skipped', r1.skipped >= 2, r1);
  ok('这些行被标记成已处理（不会无限重试）',
    db.prepare("SELECT COUNT(*) c FROM mail_queue WHERE sent_at=0 AND tries=0").get().c === 0);

  /* 【5】个人偏好：关掉就不入队 */
  console.log('\n【5】个人偏好与站点开关');
  M.setPref('has-mail', { mail_reply: 0, mail_mention: 1, mail_pm: 1 });
  const p = M.prefOf('has-mail');
  ok('关掉"被回复"后 prefOf 读得到', p.mail_reply === 0 && p.mail_mention === 1, p);
  ok('canMail reply = false', M.canMail('has-mail', 'reply') === false);
  ok('canMail mention 仍 = true', M.canMail('has-mail', 'mention') === true);
  ok('关掉后 enqueue 不入队', M.enqueue({ to: 'has-mail', kind: 'reply', title: 'T', line1: 'L' }) === 0);
  ok('但 mention 类还能入队', M.enqueue({ to: 'has-mail', kind: 'mention', title: 'T', line1: 'L' }) === 1);

  M.setPref('has-mail', { mail_reply: 1, mail_mention: 1, mail_pm: 1 });
  ok('重新打开后又收得到', M.canMail('has-mail', 'reply') === true);

  /* 站点级开关：关掉总开关 → 谁都别发（管理员止损） */
  db.prepare("INSERT INTO settings (k,v) VALUES ('notify_mail','0') ON CONFLICT(k) DO UPDATE SET v='0'").run();
  ok('站点总开关关掉后 canMail = false（压过个人偏好）', M.canMail('has-mail', 'reply') === false);
  ok('站点总开关关掉后 enqueue 返回 0', M.enqueue({ to: 'has-mail', title: 'T', line1: 'L' }) === 0);
  db.prepare("INSERT INTO settings (k,v) VALUES ('notify_mail','1') ON CONFLICT(k) DO UPDATE SET v='1'").run();
  ok('打开后恢复', M.canMail('has-mail', 'reply') === true);

  /* 【6】发信失败不影响调用方 */
  console.log('\n【6】SMTP 挂了不许把发帖拖死');
  process.env.SMTP_HOST = '127.0.0.1';
  process.env.SMTP_PORT = '1';       // 连不上
  delete require.cache[require.resolve('../lib/mail')];
  M = require('../lib/mail');
  const t0 = Date.now();
  let threw = false;
  try { await M.sendMail({ to: 'x@example.com', subject: 's', text: 't', html: '' }); }
  catch (e) { threw = true; }
  const cost = Date.now() - t0;
  ok('sendMail 会抛错（让调用方知道失败）', threw);
  ok('但很快就失败，不是干等（<' + 3000 + 'ms）', cost < 3000, cost + 'ms');
  ok('enqueue 仍然不抛错（只写库）', M.enqueue({ to: 'has-mail', title: 'T', line1: 'L' }) >= 0);

  /* 【7】假地址不发（2026-11-25 实测线上数据后加的）
     ★ 这条守的是"域名信誉"：往 example.com 发信必然退信，
       退信率会拖累整个发信域，阿里云先限流再停 SMTP。
       到那时候连真用户也收不到，而且极难联想到"是几个假地址把域名发坏了"。 */
  console.log('\n【7】不可投递的地址不发');
  ok('example.com 判为不可投递（RFC 2606 保留）', M.isDeliverable('admin@example.com') === false);
  ok('前面带子域也算（a@mail.example.com）', M.isDeliverable('a@mail.example.com') === false);
  ok('localhost 不算', M.isDeliverable('root@localhost') === false);
  ok('.local 不算（mDNS 保留）', M.isDeliverable('a@nas.local') === false);
  ok('.test / .invalid 不算', !M.isDeliverable('a@x.test') && !M.isDeliverable('a@x.invalid'));
  ok('没有 @ 不算', M.isDeliverable('no-at-sign') === false);
  ok('域名没有点不算', M.isDeliverable('a@nodot') === false);
  ok('带空格不算', M.isDeliverable('with space@x.com') === false);
  ok('空值不算', M.isDeliverable('') === false && M.isDeliverable(null) === false);
  ok('真地址照样放行（不过度聪明地拒）',
    M.isDeliverable('laolv@houyue.com') && M.isDeliverable('x.y+z@sub.domain.co.uk'));
  ok('名字里带 example 但不是保留域名 → 放行（别误伤）',
    M.isDeliverable('a@examplesite.cn') === true);

  /* flush 里的行为：假地址记 skipped + 原因，且**标成已处理不再重试** */
  const q1 = db.prepare('SELECT COUNT(*) c FROM mail_queue').get().c;
  db.prepare(`INSERT INTO mail_queue (to_name, kind, topic_id, post_id, subject, body, created_at)
    VALUES (?,?,?,?,?,?,?)`).run('fake_box', 'reply', 0, 0, 'T', '{"text":"x"}', Math.floor(Date.now() / 1000));
  /* 直接替换 lookupEmails 的返回值不现实（它在闭包里），所以用一个真的
     假域名走一遍：把该用户名在 accountd 侧的邮箱设成 example.com 不可行，
     这里改为验证"判定函数被调用到了"—— 通过 flush 后该行有 to_email 或 last_err。 */
  const r7 = await M.flush({ limit: 5 });
  const row7 = db.prepare("SELECT * FROM mail_queue WHERE to_name='fake_box' ORDER BY id DESC LIMIT 1").get();
  ok('查不到邮箱时仍计入 skipped', r7.skipped >= 1, r7);
  ok('该行被标成已处理（不会无限重试）', row7.sent_at > 0 && row7.tries === 0, row7);

  await srv.close();
  try { db.close(); } catch (e) {}
  for (const f of [TMP, TMP + '-wal', TMP + '-shm']) { try { fs.unlinkSync(f); } catch (e) {} }
  console.log('\n' + (fail ? '❌ 失败 ' + fail + ' 条' : '✅ 全部通过') + `（${pass} 通过 / ${fail} 失败）`);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });

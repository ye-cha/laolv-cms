#!/usr/bin/env node
/**
 * 测试用 SMTP 收信器（2026-12-12，P1-7 验收配套）
 * ===========================================================================
 * ★★★ 这不是产品代码，**不要装到生产站**。
 *
 * 存在的理由：验收"邮件订阅"这件事，光看代码/单测不够 ——
 * 真正要命的是"发出去的信长什么样、退订链接能不能点、进了垃圾箱没有"。
 * 而拿真实邮箱测需要凭据、会给真人发信、还不可重复。所以在测试机上起一个
 * 本机 SMTP，把收到的信原样落到磁盘，就能：
 *   · 端到端跑完 提交 → 确认 → 发文 → 通知 → 退订
 *   · 把信原文拿出来看头、看编码、看退订链接（`From:` 中文名有没乱码）
 *   · 反复跑，不发一封真邮件
 *
 * 用法：
 *   SMTP_PORT=2526 MAILDROP_DIR=/opt/laolv-test/data/maildrop node tools/maildrop.js
 *
 * 收到的每封信存成 `<时间>-<收件人>.eml`，标准 RFC822，可以直接丢进
 * 邮件客户端打开，也可以 `grep List-Unsubscribe` 肉眼看头。
 */
'use strict';

const net = require('net');
const fs = require('fs');
const path = require('path');

const PORT = Number(process.env.SMTP_PORT || 2526);
const DIR = process.env.MAILDROP_DIR || path.join(__dirname, '..', 'data', 'maildrop');
const HOST = process.env.SMTP_HOST || '127.0.0.1';

fs.mkdirSync(DIR, { recursive: true });

let seq = 0;

const server = net.createServer((sock) => {
  let buf = '';
  let inData = false;
  let msg = '';
  let rcpt = [];
  let mailFrom = '';
  let expectUser = false;
  let expectPass = false;
  sock.write('220 maildrop.local ESMTP\r\n');

  sock.on('data', (d) => {
    buf += d.toString('utf8');
    let i;
    while ((i = buf.indexOf('\r\n')) >= 0) {
      const line = buf.slice(0, i);
      buf = buf.slice(i + 2);

      if (inData) {
        if (line === '.') {
          inData = false;
          /* dot-stuffing 还原：以 `..` 开头的行去掉一个点（RFC 5321 §4.5.2） */
          const raw = msg.replace(/^\.\./gm, '.');
          const to = rcpt[0] || 'unknown';
          const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
          const safe = to.replace(/[^\w.@-]/g, '_');
          const file = path.join(DIR, `${stamp}-${String(++seq).padStart(3, '0')}-${safe}.eml`);
          try {
            fs.writeFileSync(file, `X-Maildrop-From: ${mailFrom}\r\n` + raw);
            console.log('[maildrop] 收到 %s → %s（%d 字节）', to, path.basename(file), raw.length);
          } catch (e) {
            console.error('[maildrop] 写文件失败：', e.message);
          }
          msg = ''; rcpt = [];
          sock.write('250 ok queued\r\n');
          continue;
        }
        msg += line + '\r\n';
        continue;
      }

      /* ★ AUTH 的两个续行是没有前缀的 base64 —— 必须靠状态位认，
         光看"有没有命令"会把它们当成未知命令回 250，客户端就一直等。 */
      if (expectUser) { expectUser = false; sock.write('334 UGFzc3dvcmQ6\r\n'); expectPass = true; continue; }
      if (expectPass) { expectPass = false; sock.write('235 auth ok\r\n'); continue; }

      const cmd = line.slice(0, 4).toUpperCase();
      /* ★★ 多行响应的中间行必须是 `250-`，**只有最后一行**是 `250 `（空格）。
         第一版把 SIZE 那行也写成 `250 SIZE …`，于是客户端的行读取器在那一行就
         认为响应结束，剩下的 `250 OK` 留在缓冲里 —— 之后每条命令都错位一行，
         表现成"DATA 返回 250 而不是 354"。这种 bug 在真 SMTP 服务器上不会出现，
         但只要你写过一个自己的 EHLO 就会踩，而且错位的报错完全指不到真正的原因。 */
      if (cmd === 'EHLO') sock.write('250-maildrop.local\r\n250-AUTH LOGIN PLAIN\r\n250-SIZE 26214400\r\n250 OK\r\n');
      else if (cmd === 'HELO') sock.write('250 ok\r\n');
      else if (cmd === 'AUTH') {
        if (/^AUTH LOGIN/i.test(line)) { sock.write('334 VXNlcm5hbWU6\r\n'); expectUser = true; }
        else sock.write('235 auth ok\r\n');
      }
      else if (cmd === 'MAIL') { mailFrom = (line.match(/<([^>]+)>/) || [])[1] || ''; sock.write('250 ok\r\n'); }
      else if (cmd === 'RCPT') { rcpt.push((line.match(/<([^>]+)>/) || [])[1] || ''); sock.write('250 ok\r\n'); }
      else if (cmd === 'DATA') { inData = true; sock.write('354 go ahead\r\n'); }
      else if (cmd === 'RSET') { msg = ''; rcpt = []; sock.write('250 ok\r\n'); }
      else if (cmd === 'QUIT') { sock.write('221 bye\r\n'); sock.end(); }
      else sock.write('250 ok\r\n');
    }
  });
  sock.on('error', () => { /* 客户端断开是常态 */ });
});

server.listen(PORT, HOST, () => {
  console.log('[maildrop] 测试收信器在 %s:%d，信件落盘到 %s', HOST, PORT, DIR);
  console.log('[maildrop] ★ 只用于测试，生产站不要配到它上面');
});

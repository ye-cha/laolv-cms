#!/usr/bin/env node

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

      
      if (expectUser) { expectUser = false; sock.write('334 UGFzc3dvcmQ6\r\n'); expectPass = true; continue; }
      if (expectPass) { expectPass = false; sock.write('235 auth ok\r\n'); continue; }

      const cmd = line.slice(0, 4).toUpperCase();
      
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
  sock.on('error', () => {  });
});

server.listen(PORT, HOST, () => {
  console.log('[maildrop] 测试收信器在 %s:%d，信件落盘到 %s', HOST, PORT, DIR);
  console.log('[maildrop] ★ 只用于测试，生产站不要配到它上面');
});

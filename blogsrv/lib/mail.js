'use strict';



const net = require('net');
const tls = require('tls');
const crypto = require('crypto');

const now = () => Math.floor(Date.now() / 1000);


const CFG = {
  host: String(process.env.SMTP_HOST || '').trim(),
  port: Number(process.env.SMTP_PORT || 0),
  user: String(process.env.SMTP_USER || '').trim(),
  pass: String(process.env.SMTP_PASS || ''),
  secure: String(process.env.SMTP_SECURE || '').toLowerCase(),
  from: String(process.env.SMTP_FROM || '').trim(),
  fromName: String(process.env.SMTP_FROM_NAME || '本站').trim(),
};

function enabled() {
  return !!(CFG.host && CFG.port && CFG.from);
}

function mode() {
  if (CFG.secure === 'tls' || CFG.secure === 'starttls' || CFG.secure === 'none') return CFG.secure;
  if (CFG.port === 465) return 'tls';
  if (CFG.port === 587) return 'starttls';
  return 'none';
}

function status() {
  if (!enabled()) return { on: false, reason: '没有配置 SMTP（SMTP_HOST / SMTP_PORT / SMTP_FROM）' };
  return { on: true, host: CFG.host, port: CFG.port, mode: mode(), from: CFG.from, fromName: CFG.fromName };
}

function connect() {
  return new Promise((resolve, reject) => {
    const opt = { host: CFG.host, port: CFG.port, servername: CFG.host };
    const sock = mode() === 'tls'
      ? tls.connect(opt, () => resolve(sock))
      : net.connect(opt, () => resolve(sock));
    sock.setTimeout(12000);
    sock.once('error', reject);
    sock.once('timeout', () => { sock.destroy(); reject(new Error('SMTP 连接超时')); });
  });
}


function reader(sock) {
  let buf = '';
  const lines = [];
  const waiters = [];
  const onData = (d) => {
    buf += d.toString('utf8');
    let i;
    while ((i = buf.indexOf('\r\n')) >= 0) {
      const line = buf.slice(0, i);
      buf = buf.slice(i + 2);
      if (waiters.length) waiters.shift()(line);
      else if (lines.length < 500) lines.push(line);
    }
  };
  sock.on('data', onData);
  return {
    line() {
      if (lines.length) return Promise.resolve(lines.shift());
      return new Promise((res) => { waiters.push(res); });
    },
    detach() { sock.removeListener('data', onData); },
  };
}

async function readResp(rd) {
  const lines = [];
  for (let i = 0; i < 60; i++) {
    const l = await rd.line();
    lines.push(l);
    
    if (/^\d{3} /.test(l)) return { code: Number(l.slice(0, 3)), text: lines.join('\n') };
  }
  return { code: 0, text: lines.join('\n') };
}

const write = (sock, s) => new Promise(res => sock.write(s, () => res()));


async function send(m) {
  if (!enabled()) throw new Error('没有配置 SMTP');
  const to = String(m.to || '').trim();
  if (!/^[^@\s]+@[^@\s.]+\.[^@\s]+$/.test(to)) throw new Error('收件地址不合法');

  let sock = await connect();
  let rd = reader(sock);
  const expect = async (want, what) => {
    const r = await readResp(rd);
    if (r.code !== want) throw new Error(`${what} 失败（${r.code}）${r.text.split('\n')[0]}`);
    return r;
  };

  try {
    await expect(220, '连上');
    await write(sock, 'EHLO site\r\n');
    let r = await readResp(rd);
    if (r.code !== 250) {
      await write(sock, 'HELO site\r\n');
      await expect(250, 'HELO');
    }

    if (mode() === 'starttls') {
      await write(sock, 'STARTTLS\r\n');
      await expect(220, 'STARTTLS');
      rd.detach();
      sock.removeAllListeners('data');
      sock = tls.connect({ socket: sock, servername: CFG.host });
      await new Promise((res, rej) => { sock.once('secureConnect', res); sock.once('error', rej); });
      rd = reader(sock);
      
      await write(sock, 'EHLO site\r\n');
      await expect(250, '重新 EHLO');
    }

    if (CFG.user) {
      
      await write(sock, 'AUTH LOGIN\r\n');
      const a1 = await readResp(rd);
      if (a1.code === 334) {
        await write(sock, Buffer.from(CFG.user, 'utf8').toString('base64') + '\r\n');
        await expect(334, 'AUTH 用户名');
        await write(sock, Buffer.from(CFG.pass, 'utf8').toString('base64') + '\r\n');
        await expect(235, 'AUTH 密码');
      } else {
        const plain = Buffer.from('\u0000' + CFG.user + '\u0000' + CFG.pass, 'utf8').toString('base64');
        await write(sock, 'AUTH PLAIN ' + plain + '\r\n');
        await expect(235, 'AUTH PLAIN');
      }
    }

    await write(sock, `MAIL FROM:<${CFG.from}>\r\n`);
    await expect(250, 'MAIL FROM');
    await write(sock, `RCPT TO:<${to}>\r\n`);
    await expect(250, 'RCPT TO');
    await write(sock, 'DATA\r\n');
    await expect(354, 'DATA');

    const boundary = 'site-' + crypto.randomBytes(8).toString('hex');
    
    const extra = (Array.isArray(m.headers) ? m.headers : [])
      
      .map(h => String(h).replace(/[\r\n]+/g, ' ').trim())
      .filter(Boolean);
    const msg = [
      `From: =?UTF-8?B?${Buffer.from(CFG.fromName, 'utf8').toString('base64')}?= <${CFG.from}>`,
      `To: <${to}>`,
      `Subject: =?UTF-8?B?${Buffer.from(String(m.subject || ''), 'utf8').toString('base64')}?=`,
      `Date: ${new Date().toUTCString()}`,
      
      `Message-ID: <${crypto.randomBytes(12).toString('hex')}@${CFG.host}>`,
      ...extra,
      'MIME-Version: 1.0',
      `Content-Type: multipart/alternative; boundary="${boundary}"`,
      '',
      `--${boundary}`,
      'Content-Type: text/plain; charset=UTF-8',
      'Content-Transfer-Encoding: base64',
      '',
      Buffer.from(String(m.text || ''), 'utf8').toString('base64').replace(/(.{76})/g, '$1\r\n'),
      `--${boundary}`,
      'Content-Type: text/html; charset=UTF-8',
      'Content-Transfer-Encoding: base64',
      '',
      Buffer.from(String(m.html || m.text || ''), 'utf8').toString('base64').replace(/(.{76})/g, '$1\r\n'),
      `--${boundary}--`,
      '',
    ].join('\r\n');
    
    await write(sock, msg.replace(/\r\n\./g, '\r\n..') + '\r\n.\r\n');
    await expect(250, '发送正文');

    await write(sock, 'QUIT\r\n');
    return { ok: true, at: now() };
  } finally {
    try { rd.detach(); } catch (e) {  }
    try { sock.destroy(); } catch (e) {  }
  }
}

module.exports = { enabled, status, send, mode, CFG };

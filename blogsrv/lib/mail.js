'use strict';

/**
 * 发信（2026-12-12，P1-7 邮件订阅的底座）
 * ===========================================================================
 * 零依赖 SMTP：465 直连 TLS / 587 STARTTLS / 25 明文，AUTH LOGIN 或 PLAIN。
 * 为什么手写而不是装 nodemailer：本项目所有服务都是零依赖、容器只挂自己的 /app，
 * 引一个原生依赖就破坏"一条命令跑起来"这个前提；而 SMTP 只需要八条命令。
 *
 * ★ 这一层只做"把一封信发出去"，**不排队、不重试、不读库**。
 *   队列在 `lib/subscribe.js` 里（它知道"这封信对应哪个订阅者"）。
 *   分开的理由：SMTP 会话逻辑要用假服务器才能测，队列逻辑要能纯本地测，
 *   揉在一个文件里就会变成"要测重试就得连真 SMTP"。
 *
 * ★ 没配 SMTP 时 `enabled()` 为 false，调用方必须**让功能整体不出现**
 *   （不是"点了发不出去"）。让用户面对一个必然失败的按钮，比没有这个按钮更糟。
 */

const net = require('net');
const tls = require('tls');
const crypto = require('crypto');

const now = () => Math.floor(Date.now() / 1000);

/* SMTP 凭据是部署级的东西，只从 env 读，不落库：
   落库会有两个后果 —— ① 备份文件里带明文密码 ② 换 SMTP 要改库。 */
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

/**
 * 行读取器。
 * ★★ 服务器可能**一次返回好几行**（EHLO 的能力表），而调用方一次只等一行。
 *   早先那种"没人等就把这行丢掉"的写法会把 `250 OK` 这个结束行也丢掉，
 *   于是下一次等行永远等不到 —— 会话卡死，而读代码完全看不出来。
 *   ⇒ 没人取的行**排队存着**。
 */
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
    /* 多行响应的结束行是 `250 `（空格），中间行是 `250-` */
    if (/^\d{3} /.test(l)) return { code: Number(l.slice(0, 3)), text: lines.join('\n') };
  }
  return { code: 0, text: lines.join('\n') };
}

const write = (sock, s) => new Promise(res => sock.write(s, () => res()));

/**
 * 发一封。抛错表示失败（重试由队列决定）。
 * @param {{to:string, subject:string, text:string, html:string, headers?:string[]}} m
 *
 * ★ headers（2026-12-12）：`List-Unsubscribe` 这类头不是"锦上添花"，是**批量发信的准入条件** ——
 *   没有它，Gmail / Outlook 会直接把「订阅通知」判成推广邮件往垃圾箱塞，
 *   而发信方这边看到的是 `250 OK`（服务器收了、但收件人看不到）。
 *   所以订阅类邮件必须带；普通单封可以不传，默认行为逐字节不变。
 */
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
      /* STARTTLS 之后按 RFC 必须重新 EHLO，很多服务器不重发就拒 AUTH */
      await write(sock, 'EHLO site\r\n');
      await expect(250, '重新 EHLO');
    }

    if (CFG.user) {
      /* AUTH LOGIN 兼容性最好；少数服务器只认 PLAIN。两条都失败才算密钥错。 */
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
    /* 自定义头插在 Message-ID 之后：位置不影响解析，但放在固定几行之后
       以后加头不会和上面那几行挤在一起看漏 */
    const extra = (Array.isArray(m.headers) ? m.headers : [])
      /* 头里的 CR/LF 会把一行变成两行 —— 那就是**邮件头注入**（可伪造收件人、塞正文）。
         外部输入（文章标题、退订地址）进头之前必须在这里被轧平。 */
      .map(h => String(h).replace(/[\r\n]+/g, ' ').trim())
      .filter(Boolean);
    const msg = [
      `From: =?UTF-8?B?${Buffer.from(CFG.fromName, 'utf8').toString('base64')}?= <${CFG.from}>`,
      `To: <${to}>`,
      `Subject: =?UTF-8?B?${Buffer.from(String(m.subject || ''), 'utf8').toString('base64')}?=`,
      `Date: ${new Date().toUTCString()}`,
      /* Message-ID + 正确的 MIME 头：缺了这两样，命中垃圾箱的概率明显变高 */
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
    /* 行首单独一个点会被 SMTP 当成结束符（dot-stuffing） */
    await write(sock, msg.replace(/\r\n\./g, '\r\n..') + '\r\n.\r\n');
    await expect(250, '发送正文');

    await write(sock, 'QUIT\r\n');
    return { ok: true, at: now() };
  } finally {
    try { rd.detach(); } catch (e) { /* 已 detach */ }
    try { sock.destroy(); } catch (e) { /* 已关 */ }
  }
}

module.exports = { enabled, status, send, mode, CFG };

'use strict';


const net = require('net');
const tls = require('tls');
const crypto = require('crypto');
const { db } = require('./db');

const now = () => Math.floor(Date.now() / 1000);


const CFG = {
  host: String(process.env.SMTP_HOST || '').trim(),
  port: Number(process.env.SMTP_PORT || 0),
  user: String(process.env.SMTP_USER || '').trim(),
  pass: String(process.env.SMTP_PASS || ''),
  secure: String(process.env.SMTP_SECURE || '').toLowerCase(),   
  from: String(process.env.SMTP_FROM || '').trim(),
  fromName: String(process.env.SMTP_FROM_NAME || process.env.BBS_SITE_NAME || '论坛').trim(),
  origin: String(process.env.PUBLIC_ORIGIN || 'https://bbs.laolv.org').replace(/\/$/, ''),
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
  return { on: true, host: CFG.host, port: CFG.port, mode: mode(), from: CFG.from };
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

function write(sock, s) {
  return new Promise((res) => sock.write(s, () => res()));
}


async function sendMail(m) {
  if (!enabled()) throw new Error('没有配置 SMTP');
  let sock = await connect();
  let rd = reader(sock);
  const expect = async (want, what) => {
    const r = await readResp(rd);
    if (r.code !== want) throw new Error(`${what} 失败（${r.code}）${r.text.split('\n')[0]}`);
    return r;
  };

  try {
    await expect(220, '连上');

    let hello = 'EHLO laolv-bbs';
    await write(sock, hello + '\r\n');
    let r = await readResp(rd);
    if (r.code !== 250) {
      await write(sock, 'HELO laolv-bbs\r\n');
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
      
      await write(sock, 'EHLO laolv-bbs\r\n');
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
    await write(sock, `RCPT TO:<${m.to}>\r\n`);
    await expect(250, 'RCPT TO');
    await write(sock, 'DATA\r\n');
    await expect(354, 'DATA');

    const boundary = 'bbs-' + crypto.randomBytes(8).toString('hex');
    const msg = [
      `From: =?UTF-8?B?${Buffer.from(CFG.fromName, 'utf8').toString('base64')}?= <${CFG.from}>`,
      `To: <${m.to}>`,
      `Subject: =?UTF-8?B?${Buffer.from(m.subject, 'utf8').toString('base64')}?=`,
      `Date: ${new Date().toUTCString()}`,
      
      `Message-ID: <${crypto.randomBytes(12).toString('hex')}@${CFG.host}>`,
      'MIME-Version: 1.0',
      `Content-Type: multipart/alternative; boundary="${boundary}"`,
      '',
      `--${boundary}`,
      'Content-Type: text/plain; charset=UTF-8',
      'Content-Transfer-Encoding: base64',
      '',
      Buffer.from(m.text || '', 'utf8').toString('base64').replace(/(.{76})/g, '$1\r\n'),
      `--${boundary}`,
      'Content-Type: text/html; charset=UTF-8',
      'Content-Transfer-Encoding: base64',
      '',
      Buffer.from(m.html || '', 'utf8').toString('base64').replace(/(.{76})/g, '$1\r\n'),
      `--${boundary}--`,
      '',
    ].join('\r\n');
    
    await write(sock, msg.replace(/\r\n\./g, '\r\n..') + '\r\n.\r\n');
    await expect(250, '发送正文');

    await write(sock, 'QUIT\r\n');
    return true;
  } finally {
    try { rd.detach(); } catch (e) {  }
    try { sock.destroy(); } catch (e) {  }
  }
}


function setting(k, dflt) {
  try {
    const r = db.prepare('SELECT v FROM settings WHERE k=?').get(k);
    return r ? r.v : dflt;
  } catch (e) { return dflt; }
}


function siteOn(kind) {
  if (!enabled()) return false;
  if (String(setting('notify_mail', '1')) !== '1') return false;
  const key = kind === 'mention' ? 'notify_mention' : kind === 'pm' ? 'notify_pm' : 'notify_reply';
  return String(setting(key, '1')) === '1';
}


function prefOf(name) {
  const u = String(name || '').trim();
  if (!u) return { mail_reply: 1, mail_mention: 1, mail_pm: 1 };
  try {
    const r = db.prepare('SELECT * FROM notify_pref WHERE user_name=? COLLATE NOCASE').get(u);
    return r ? { mail_reply: Number(r.mail_reply), mail_mention: Number(r.mail_mention), mail_pm: Number(r.mail_pm) }
      : { mail_reply: 1, mail_mention: 1, mail_pm: 1 };
  } catch (e) { return { mail_reply: 1, mail_mention: 1, mail_pm: 1 }; }
}

function setPref(name, p) {
  const u = String(name || '').trim();
  if (!u) return false;
  const v = (x) => (Number(x) ? 1 : 0);
  db.prepare(`INSERT INTO notify_pref (user_name,mail_reply,mail_mention,mail_pm,updated_at)
    VALUES (?,?,?,?,?)
    ON CONFLICT(user_name) DO UPDATE SET mail_reply=excluded.mail_reply,
      mail_mention=excluded.mail_mention, mail_pm=excluded.mail_pm, updated_at=excluded.updated_at`)
    .run(u, v(p.mail_reply), v(p.mail_mention), v(p.mail_pm), now());
  return true;
}


function canMail(name, kind) {
  if (!siteOn(kind)) return false;
  const p = prefOf(name);
  if (kind === 'mention') return !!p.mail_mention;
  if (kind === 'pm') return !!p.mail_pm;
  return !!p.mail_reply;
}



const esc = (s) => String(s == null ? '' : s)
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

function tmpl(o) {
  const url = CFG.origin + (o.path || '/');
  const head = o.title || '论坛有新动静';
  const text = [
    `${o.toName || '你好'}：`,
    '',
    o.line1 || '',
    o.line2 ? '' : null,
    o.line2 || null,
    '',
    `去看：${url}`,
    '',
    '——',
    '不想收这类邮件？到「我的 → 邮件通知」关掉即可。',
    '这是一封自动发出的信，不用回复。',
  ].filter(x => x !== null).join('\n');

  const html = `<!doctype html><meta charset="utf-8">
<div style="max-width:560px;margin:0 auto;padding:24px 20px;font:15px/1.75 -apple-system,BlinkMacSystemFont,'Segoe UI','Microsoft YaHei',sans-serif;color:#1f2328">
  <p style="margin:0 0 16px">${esc(o.toName || '你好')}：</p>
  <p style="margin:0 0 12px">${esc(o.line1 || '')}</p>
  ${o.line2 ? `<p style="margin:0 0 12px">${esc(o.line2)}</p>` : ''}
  <p style="margin:20px 0 24px">
    <a href="${esc(url)}" style="display:inline-block;padding:10px 18px;background:#3f81f0;color:#fff;border-radius:4px;text-decoration:none;font-weight:700">去看一眼</a>
  </p>
  <p style="margin:0;color:#626c7a;font-size:13px">链接：<a href="${esc(url)}" style="color:#21759b">${esc(url)}</a></p>
  <hr style="margin:20px 0;border:0;border-top:1px solid #ececec">
  <p style="margin:0;color:#626c7a;font-size:12.5px;line-height:1.7">
    不想收这类邮件？到「我的 → 邮件通知」关掉即可。<br>
    这是一封自动发出的信，不用回复。
  </p>
</div>`;
  return { subject: head, text, html };
}


function enqueue(o) {
  const to = String(o.to || '').trim();
  if (!to) return 0;
  const kind = o.kind === 'mention' ? 'mention' : o.kind === 'pm' ? 'pm' : 'reply';
  if (!canMail(to, kind)) return 0;
  try {
    const m = tmpl(o);
    db.prepare(`INSERT INTO mail_queue
      (to_name,to_email,subject,body,kind,topic_id,post_id,tries,last_err,sent_at,created_at)
      VALUES (?,?,?,?,?,?,?,0,'',0,?)`).run(
      to, '', m.subject, JSON.stringify({ text: m.text, html: m.html }), kind,
      Number(o.topicId) || 0, Number(o.postId) || 0, now()
    );
    return 1;
  } catch (e) {
    console.error('[bbs] 邮件入队失败（不影响发帖）', e && e.message);
    return 0;
  }
}



const ACCOUNTD = (process.env.ACCOUNTD || 'http://127.0.0.1:3200').replace(/\/$/, '');
const LOOKUP_KEY = String(process.env.CHANNEL_ADMIN_KEY || '');
const MAX_TRIES = 3;
const BATCH = 20;



const RESERVED_DOMAIN = /(^|\.)(example\.(com|org|net|edu)|localhost|local|test|invalid|example)$/i;

function isDeliverable(email) {
  const e = String(email || '').trim();
  const at = e.lastIndexOf('@');
  if (at <= 0 || at === e.length - 1) return false;
  if (/\s/.test(e)) return false;
  const domain = e.slice(at + 1).toLowerCase();
  if (!domain.includes('.')) return false;
  if (RESERVED_DOMAIN.test(domain)) return false;
  return true;
}

function lookupEmails(names) {
  return new Promise((resolve) => {
    if (!names.length) return resolve(new Map());
    let u;
    try { u = new URL(ACCOUNTD + '/api/internal/emails'); } catch (e) { return resolve(new Map()); }
    const body = Buffer.from(JSON.stringify({ names }), 'utf8');
    const req = require('http').request({
      method: 'POST', hostname: u.hostname, port: u.port || 80, path: u.pathname,
      timeout: 5000,
      headers: {
        'content-type': 'application/json', 'content-length': body.length,
        'x-channel-key': LOOKUP_KEY, accept: 'application/json',
      },
    }, (res) => {
      let b = '';
      res.setEncoding('utf8');
      res.on('data', d => { b += d; if (b.length > 1024 * 1024) req.destroy(); });
      res.on('end', () => {
        let j = null;
        try { j = JSON.parse(b); } catch (e) {  }
        const map = new Map();
        if (j && j.ok && Array.isArray(j.users)) {
          for (const x of j.users) map.set(String(x.username).toLowerCase(), x.email);
        }
        resolve(map);
      });
    });
    req.on('timeout', () => { req.destroy(); resolve(new Map()); });
    req.on('error', () => resolve(new Map()));
    req.end(body);
  });
}

let running = false;


async function flush(opt) {
  if (!enabled()) return { sent: 0, failed: 0, skipped: 0, off: true };
  if (running) return { sent: 0, failed: 0, skipped: 0, busy: true };
  running = true;
  const limit = Number((opt && opt.limit) || BATCH);
  let sent = 0, failed = 0, skipped = 0;

  try {
    const rows = db.prepare(`SELECT * FROM mail_queue
      WHERE sent_at=0 AND tries<? ORDER BY id LIMIT ?`).all(MAX_TRIES, limit);
    if (!rows.length) return { sent, failed, skipped };

    const uniq = [...new Set(rows.map(r => String(r.to_name).toLowerCase()))];
    const emails = await lookupEmails(uniq);

    for (const r of rows) {
      const email = emails.get(String(r.to_name).toLowerCase()) || '';
      if (!email) {
        db.prepare(`UPDATE mail_queue SET sent_at=?, last_err='账号中心没有邮箱' WHERE id=?`)
          .run(now(), r.id);
        skipped++;
        continue;
      }
      
      if (!isDeliverable(email)) {
        db.prepare(`UPDATE mail_queue SET sent_at=?, to_email=?, last_err='收件地址不可投递（保留域名/格式无效），未发送' WHERE id=?`)
          .run(now(), email, r.id);
        skipped++;
        continue;
      }
      let body = { text: '', html: '' };
      try { body = JSON.parse(r.body || '{}'); } catch (e) {  }
      try {
        await sendMail({ to: email, subject: r.subject, text: body.text || r.subject, html: body.html || '' });
        db.prepare('UPDATE mail_queue SET sent_at=?, to_email=?, last_err=? WHERE id=?')
          .run(now(), email, '', r.id);
        sent++;
      } catch (e) {
        const msg = String(e && e.message || e).slice(0, 180);
        db.prepare('UPDATE mail_queue SET tries=tries+1, to_email=?, last_err=? WHERE id=?')
          .run(email, msg, r.id);
        failed++;
      }
    }
  } catch (e) {
    console.error('[bbs] 邮件队列异常', e && e.message);
  } finally {
    running = false;
  }
  return { sent, failed, skipped };
}


function queueStats() {
  try {
    return {
      pending: db.prepare('SELECT COUNT(*) c FROM mail_queue WHERE sent_at=0 AND tries<3').get().c || 0,
      sent24h: db.prepare('SELECT COUNT(*) c FROM mail_queue WHERE sent_at>?').get(now() - 86400).c || 0,
      failed: db.prepare("SELECT COUNT(*) c FROM mail_queue WHERE sent_at=0 AND tries>=3").get().c || 0,
      gaveUp: db.prepare("SELECT COUNT(*) c FROM mail_queue WHERE sent_at>0 AND last_err<>''").get().c || 0,
    };
  } catch (e) { return { pending: 0, sent24h: 0, failed: 0, gaveUp: 0 }; }
}

let timer = null;


function start(intervalMs) {
  if (!enabled() || timer) return false;
  timer = setInterval(() => {
    flush().catch(e => console.error('[bbs] 邮件 flush', e && e.message));
  }, Number(intervalMs) || 30000);
  if (timer.unref) timer.unref();
  return true;
}

function stop() {
  if (timer) { clearInterval(timer); timer = null; }
}

module.exports = {
  isDeliverable,
  enabled, status, mode, CFG,
  siteOn, prefOf, setPref, canMail,
  enqueue, flush, start, stop, queueStats,
  sendMail, tmpl,
};

'use strict';
/**
 * 邮件通知（2026-11-25）
 * ───────────────────────────────────────────────────────────────────────────
 * 论坛死掉的头号原因是"作者不知道有人回复"。站内通知只有人来才看得到，
 * 所以必须有信 —— 但信是最容易把主流程拖死的东西，所以这一层的设计只有一条铁律：
 *
 *   **发信永远是旁路。** 发帖成功与发信成功必须解耦。
 *   SMTP 挂了、超时了、账号中心连不上 —— 发帖照常成功，只是信没发出去。
 *
 * 结构：
 *   入队 enqueue()   —— 同步写一行到 mail_queue（微秒级），不碰网络
 *   批量 flush()     —— 每 30 秒跑一次，取未发的、查邮箱、逐封发、失败重试
 *   发送 sendMail()  —— 零依赖 SMTP（net/tls + AUTH LOGIN / PLAIN）
 *
 * 为什么零依赖手写 SMTP：本项目六个服务都是零依赖、容器只挂自己的 /app，
 * 装 nodemailer 会破坏"一条命令跑起来"这个前提。SMTP 只需要 8 条命令，
 * 而且要支持的能力就那么点：465 直连 TLS / 587 STARTTLS / 25 明文。
 *
 * ★ 没配 SMTP 时**整个功能不出现**（`enabled()` 返回 false）：
 *   不是"发失败"，是设置页里根本没有这几项。让用户面对一个必然失败的功能，
 *   比没有这个功能更糟。
 */

const net = require('net');
const tls = require('tls');
const crypto = require('crypto');
const { db } = require('./db');

const now = () => Math.floor(Date.now() / 1000);

/* ── 配置 ────────────────────────────────────────────────────────────────
   全从环境变量读，不落库：SMTP 凭据是**部署级**的东西，不是站长在后台填的。
   落库会有两个后果：① 备份文件里带上明文密码 ② 换 SMTP 要改库，比改 env 麻烦。 */
const CFG = {
  host: String(process.env.SMTP_HOST || '').trim(),
  port: Number(process.env.SMTP_PORT || 0),
  user: String(process.env.SMTP_USER || '').trim(),
  pass: String(process.env.SMTP_PASS || ''),
  secure: String(process.env.SMTP_SECURE || '').toLowerCase(),   // 'tls' | 'starttls' | 'none'
  from: String(process.env.SMTP_FROM || '').trim(),
  fromName: String(process.env.SMTP_FROM_NAME || '老吕论坛').trim(),
  origin: String(process.env.PUBLIC_ORIGIN || 'https://bbs.laolv.org').replace(/\/$/, ''),
};

/** 配好了吗。缺任何一项都算没配 —— 半个配置只会得到"发不出去"的失败。 */
function enabled() {
  return !!(CFG.host && CFG.port && CFG.from);
}

/** 端口推默认值：465 → tls，587 → starttls，其它 → none。显式配置优先。 */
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

/* ── SMTP 会话 ───────────────────────────────────────────────────────────
   手写的最小实现。只做"发一封纯文本 + HTML 的 multipart/alternative"。
   ★ 每个命令都等对应的响应码，不等就往下发会得到乱序响应，
     表现是"偶尔发成功、偶尔 500"，极难复现。
   ★ 整个会话有总超时（默认 12 秒）：卡住的连接会占住队列的定时器。 */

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
 * 一个带行缓冲的读取器：SMTP 的响应是多行 `250-xxx` + 结束行 `250 xxx`。
 *
 * ★★ 这里有一个只有跑起来才会暴露的坑（2026-11-25 被 test/mail.test.js 抓到）：
 *   服务器可能**一次返回好几行**（比如 EHLO 的多行能力表），而代码只等一行。
 *   早先的写法是"有人等就直接给他，没人等就把这行丢掉" —— 丢掉的那几行里
 *   往往就有 `250 OK` 这个结束行，于是下一次 line() 永远等不到，会话卡死。
 *   读代码完全看不出来（逻辑像是"多余的不要"），只有真连一次服务器才会挂。
 *   正确做法：没人取的行**排队存着**，谁先来要谁先拿。
 */
function reader(sock) {
  let buf = '';
  const lines = [];        // 已收到但还没人来取的行（关键，不能丢）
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

/** 读到"完整响应"为止：多行响应里最后一行是 `250 `（空格不是减号） */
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

/**
 * 发一封。抛错表示失败（调用方负责重试）。
 *
 * @param {{to:string, subject:string, text:string, html:string}} m
 */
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
      /* 换到 TLS：原来的 rd 必须 detach，否则旧 socket 上的残留数据会和新的混在一起 */
      rd.detach();
      sock.removeAllListeners('data');
      sock = tls.connect({ socket: sock, servername: CFG.host });
      await new Promise((res, rej) => { sock.once('secureConnect', res); sock.once('error', rej); });
      rd = reader(sock);
      /* STARTTLS 之后按 RFC 必须重新 EHLO，很多服务器不重发就拒 AUTH */
      await write(sock, 'EHLO laolv-bbs\r\n');
      await expect(250, '重新 EHLO');
    }

    if (CFG.user) {
      /* AUTH LOGIN 兼容性最好；AUTH PLAIN 更省往返但少数服务器不认。
         先试 LOGIN，失败就用 PLAIN —— 两条都失败才算密钥错。 */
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
      /* 这两行让大多数邮箱不把它当垃圾：一封"你被回复了"的信
         如果没有 Message-ID 和正确的 MIME 头，命中垃圾箱的概率很高。 */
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
    /* 行首的单独一个点会被 SMTP 当成结束符，必须转义（dot-stuffing） */
    await write(sock, msg.replace(/\r\n\./g, '\r\n..') + '\r\n.\r\n');
    await expect(250, '发送正文');

    await write(sock, 'QUIT\r\n');
    return true;
  } finally {
    try { rd.detach(); } catch (e) { /* 已 detach */ }
    try { sock.destroy(); } catch (e) { /* 已关 */ }
  }
}

/* ── 站点开关（settings 表，与「新人审核」同一处） ───────────────────── */
function setting(k, dflt) {
  try {
    const r = db.prepare('SELECT v FROM settings WHERE k=?').get(k);
    return r ? r.v : dflt;
  } catch (e) { return dflt; }
}

/** 站点级三开关。默认全开 —— 但整块的前提是 enabled()。 */
function siteOn(kind) {
  if (!enabled()) return false;
  if (String(setting('notify_mail', '1')) !== '1') return false;
  const key = kind === 'mention' ? 'notify_mention' : kind === 'pm' ? 'notify_pm' : 'notify_reply';
  return String(setting(key, '1')) === '1';
}

/** 个人偏好。没有记录 = 全开（新用户不必先去设置里勾一遍）。 */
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

/**
 * 这个人现在能不能收这一类信。
 * ★ 站点开关与个人偏好是**与**关系：站点关了谁都别发（管理员止损），
 *   站点开了才看个人（用户不想收就关）。只做一层都不对：
 *   只做站点层用户觉得被骚扰，只做个人层管理员没法止血。
 */
function canMail(name, kind) {
  if (!siteOn(kind)) return false;
  const p = prefOf(name);
  if (kind === 'mention') return !!p.mail_mention;
  if (kind === 'pm') return !!p.mail_pm;
  return !!p.mail_reply;
}

/* ── 模板 ───────────────────────────────────────────────────────────────
   ★ 纯文本版必须有：很多客户端默认只显示纯文本，而"只有 HTML"的信
     在部分企业邮箱里会显示空白。两版内容一样，只是形态不同。 */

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

/**
 * 入队。**不发信**，只写一行。
 *
 * ★ 这是唯一该在请求路径里调用的函数。写一行 SQLite 是微秒级，
 *   而发一封信是秒级网络 IO —— 后者绝不能出现在回帖的处理链上。
 *
 * @returns {number} 入队条数（0 = 这个人不该收，或站点关了）
 */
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

/* ── 批量发送 ──────────────────────────────────────────────────────────── */

const ACCOUNTD = (process.env.ACCOUNTD || 'http://127.0.0.1:3200').replace(/\/$/, '');
const LOOKUP_KEY = String(process.env.CHANNEL_ADMIN_KEY || '');
const MAX_TRIES = 3;
const BATCH = 20;

/** 一次问账号中心要一批邮箱（批量接口，最多 200 个名字） */
/**
 * 这个地址值不值得发。
 *
 * ★ 为什么必须挡（2026-11-25 实测线上数据才发现）：
 *   账号表里 laolv 的邮箱是 `admin@example.com` —— 占位值。
 *   21 个账号里只有 4 个填了邮箱，其中好几个是种子数据编的（`alex.morgan@alber-local.ca`）。
 *   往这些地址发信**必然退信**，而退信率会拖累整个发信域（houyue.com）的信誉 ——
 *   阿里云会先限流、再停 SMTP。到那时候连真用户也收不到信，而且极难联想到
 *   "是几个假地址把域名发坏了"。
 *
 * ★ 挡的是 RFC 2606 / 6761 的**保留域名**，这些地址在规范上就不可能有人收：
 *   example.com/.org/.net/.edu、localhost、*.local、*.test、*.invalid、*.example。
 *   不做"格式很怪就拒"这种聪明判断 —— 那会把真地址拒掉（用户没法注册、也没法自查）。
 *
 * ★ 挡下来记 `skipped` + 原因，**不改 ttl**：这不是失败，重试没有意义。
 */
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
        try { j = JSON.parse(b); } catch (e) { /* 非 JSON */ }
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

/**
 * 把队列里没发的发掉。返回 { sent, failed, skipped }。
 *
 * ★ 三种"不发"要分开记：
 *   · skipped —— 这个人账号中心没有邮箱 / 已停用：不算失败，标记 sent_at 直接放弃
 *     （否则每一轮都会重试同一条，队列永远堆着）
 *   · failed  —— 发失败，tries+1，到 3 次放弃
 *   · sent    —— 成功
 *   混在一起统计的话，看日志分不清"SMTP 坏了"和"这人没填邮箱"。
 */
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
      /* ★ 假地址不发（理由见 isDeliverable）。记下原因而不是静默跳过 ——
         以后有人问"为什么他没收到信"，这一列能直接答。
         标记 sent_at（= 已处理，不再重试）：退信不是"暂时失败"，重试只会多伤一次信誉。 */
      if (!isDeliverable(email)) {
        db.prepare(`UPDATE mail_queue SET sent_at=?, to_email=?, last_err='收件地址不可投递（保留域名/格式无效），未发送' WHERE id=?`)
          .run(now(), email, r.id);
        skipped++;
        continue;
      }
      let body = { text: '', html: '' };
      try { body = JSON.parse(r.body || '{}'); } catch (e) { /* 坏 JSON：发纯文本兜底 */ }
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

/** 队列现状（后台设置页显示用） */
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

/**
 * 起定时器。只在 enabled() 时起 —— 没配 SMTP 的部署不该有一个每 30 秒空转的定时器。
 * ★ `unref()` 让这个定时器不阻止进程退出（测试里 require 这个模块不会挂住）。
 */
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

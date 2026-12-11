'use strict';

/**
 * 邮件订阅（2026-12-12，P1-7）
 * ===========================================================================
 * 一张订阅者表 + 一条发信队列。发文时入队，后台一个 30 秒的定时器批量发。
 *
 * ★★★ 六条"不这么做就出事"的决定（每一条都对应一次真事故的模式）
 * ---------------------------------------------------------------------------
 * 1) **双确认**：填了邮箱**不算订阅**，必须点确认信里的链接才算。
 *    理由：表单是公开的，任何人可以填别人的邮箱。如果填完就发信，本站就成了
 *    "帮我给仇人发垃圾邮件"的中转站 —— 而后果不是被骂，是发信域名被拉黑，
 *    一旦拉黑**全站的通知邮件一起进垃圾箱**，且申请解封要几周。
 *
 * 2) **退订即时生效，且是可逆的**：点开退订链接的**那一秒**就算退订，不等二次点击。
 *    理由：退订是安全动作（最坏结果是用户再订一次），退订不掉才是危险动作
 *    （用户点"举报垃圾邮件"，域名被拉黑）。所以宁可容忍邮件客户端预取链接
 *    导致的误退订 —— 页面上给一个"重新订阅"按钮就够了。
 *    ★ 退订同时**清掉队列里还没发的那几封**：不然用户退了订，第二天还收到
 *      "昨天入队的那篇新文章"，他会认为退订按钮是假的。
 *
 * 3) **幂等**：`UNIQUE(blog_id, content_id, sub_id)`。同一篇文章对同一个人
 *    只发一次。理由：一篇文章"发布 → 撤回 → 再发布"很常见，
 *    重复点保存也常见；队列没有唯一约束就会一人收三封一模一样的。
 *
 * 4) **每日上限**（默认 300 封）。理由：新域名/新 IP 一天发几千封，
 *    接收方（尤其 QQ/163）立刻判定为垃圾邮件源。慢慢发反而都能到达。
 *
 * 5) **失败重试有退避**：60s / 300s / 900s / 3600s，4 次后标 dead。
 *    理由：SMTP 失败绝大多数是临时的（对方忙、连接数超限、灰名单）。
 *    立刻重试会加重对方的限流，越重试越不通。
 *
 * 6) **CSV 导出要防公式注入**：以 `=` `+` `-` `@` 开头的值前面加一个单引号。
 *    理由：这个文件是给人在 Excel 里打开的，一个邮箱叫 `=cmd|...` 就是远程命令执行。
 *    订阅者的邮箱是**外部输入**，必须当不可信数据处理。
 *
 * ★ 没配 SMTP 时 `enabled()` 为 false —— 调用方必须让**功能整体不出现**：
 *   一个点了必然失败的订阅按钮，比没有这个按钮更伤。
 */

const path = require('path');
const crypto = require('crypto');
const { DatabaseSync } = require('node:sqlite');
const MAIL = require('./mail');

const DB_FILE = process.env.CONTENT_DB || path.join(__dirname, '..', 'data', 'content.db');

/* 与 user-db.js 同一个时间口径：库里存的就是这个格式的字符串 */
const nowT = () => new Date().toISOString().replace('T', ' ').slice(0, 19);
const nowS = () => Math.floor(Date.now() / 1000);

let wdb = null;
let ready = false;

function open() {
  if (wdb) return wdb;
  wdb = new DatabaseSync(DB_FILE);
  wdb.exec('PRAGMA busy_timeout = 4000');
  return wdb;
}

function ensure() {
  if (ready) return open();
  const d = open();
  d.exec(`
    CREATE TABLE IF NOT EXISTS subscribers (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      blog_id INTEGER NOT NULL DEFAULT 1,
      email TEXT NOT NULL,
      email_key TEXT NOT NULL,
      name TEXT NOT NULL DEFAULT '',
      token TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      ip TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      confirmed_at TEXT,
      unsub_at TEXT,
      last_mail TEXT
    );
    /* 邮箱**小写去空格**后做唯一：Alice@x.com 和 alice@x.com 是一个人。
       直接拿原串做唯一键的结果是同一人收到两份、退订一份另一份还在发。
       ★ 用 email_key 而不是给 email 加 NOCASE —— 只有 email_key 参与唯一性，
         email 保留用户输入时的大小写（显示时的还原度）。*/
    CREATE UNIQUE INDEX IF NOT EXISTS ux_sub_email ON subscribers(blog_id, email_key);
    CREATE INDEX IF NOT EXISTS ix_sub_token ON subscribers(token);
    CREATE INDEX IF NOT EXISTS ix_sub_status ON subscribers(blog_id, status);

    CREATE TABLE IF NOT EXISTS mail_queue (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      blog_id INTEGER NOT NULL DEFAULT 1,
      content_id INTEGER NOT NULL DEFAULT 0,
      sub_id INTEGER NOT NULL DEFAULT 0,
      to_email TEXT NOT NULL,
      subject TEXT NOT NULL DEFAULT '',
      body_text TEXT NOT NULL DEFAULT '',
      body_html TEXT NOT NULL DEFAULT '',
      kind TEXT NOT NULL DEFAULT 'post',
      state TEXT NOT NULL DEFAULT 'wait',
      tries INTEGER NOT NULL DEFAULT 0,
      next_at INTEGER NOT NULL DEFAULT 0,
      last_err TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      sent_at TEXT
    );
    /* ★ 幂等的唯一约束，**只对 kind='post' 生效**（SQLite 部分索引）。
       ------------------------------------------------------------------
       一开始写成不带条件的唯一索引，结果是确认信**一辈子只能发一次**：
       同一个人丢了确认信再点「重新发送」，INSERT OR IGNORE 静默失败 ——
       页面上提示"已发送"，邮箱里永远没有，人只会认为这个网站坏了。
       确认信的重发节流靠下面那个"10 分钟内不再发"的判断，不靠唯一约束。 */
    CREATE UNIQUE INDEX IF NOT EXISTS ux_mail_once ON mail_queue(blog_id, content_id, sub_id, kind)
      WHERE kind = 'post';
    CREATE INDEX IF NOT EXISTS ix_mail_due ON mail_queue(state, next_at);
    CREATE INDEX IF NOT EXISTS ix_mail_blog ON mail_queue(blog_id, state);
  `);
  ready = true;
  return d;
}

function enabled() {
  return MAIL.enabled();
}

function status() {
  return MAIL.status();
}

/* ── 订阅者 ─────────────────────────────────────────────────────────────── */

const EMAIL_RE = /^[^@\s,;<>]{1,64}@[^@\s,;<>.]+\.[^@\s,;<>]{2,}$/;

function normEmail(v) {
  return String(v || '').trim().toLowerCase();
}

/**
 * 订阅（或重新订阅）。返回 { ok, state, mail? }
 *   state: 'new'     刚登记，等确认（已发确认信）
 *         'resent'  之前登记过但没确认，重发确认信
 *         'already' 已经是确认状态，不再发信（但要告诉用户"你已经订过了"）
 *         'back'    之前退订过，重新走一遍确认流程（不直接恢复：那个邮箱可能不是他了）
 *         'bad'     邮箱格式不对
 *         'off'     没配 SMTP
 */
async function subscribe(blogId, email, opt) {
  const o = opt || {};
  if (!enabled()) return { ok: false, state: 'off' };
  if (!EMAIL_RE.test(String(email || '').trim())) return { ok: false, state: 'bad' };

  const d = ensure();
  const bid = Number(blogId) || 1;
  const key = normEmail(email);
  const t = nowT();
  const cur = d.prepare('SELECT * FROM subscribers WHERE blog_id=? AND email_key=?').get(bid, key);

  if (cur && cur.status === 'confirmed') return { ok: true, state: 'already', token: cur.token };

  let token;
  if (cur) {
    /* 重发确认信 / 重新订阅：**换新 token**。
       理由：一个旧 token 可能已经躺在别人的邮件存档、转发链里，
       甚至被贴到网上；重发就是重新签发一张凭证。 */
    token = crypto.randomBytes(16).toString('hex');
    d.prepare(`UPDATE subscribers SET token=?, status='pending', name=?, ip=?, unsub_at=NULL
               WHERE id=?`).run(token, String(o.name || '').slice(0, 60), String(o.ip || ''), cur.id);
  } else {
    token = crypto.randomBytes(16).toString('hex');
    d.prepare(`INSERT INTO subscribers (blog_id,email,email_key,name,token,status,ip,created_at)
               VALUES (?,?,?,?,?,'pending',?,?)`)
      .run(bid, String(email).trim().slice(0, 190), key, String(o.name || '').slice(0, 60), token, String(o.ip || ''), t);
  }

  /* 确认信走队列而不是直接 await send：
     SMTP 一次握手要 1–3 秒，把访客的表单提交卡在那里，人会以为网站坏了。
     ★ kind='confirm' 不参与"一篇文章发一次"的唯一约束 —— content_id 用订阅者自己的 id 占位，
       这样同一个人反复请求确认信只是"重发"，不会撞唯一约束报错。 */
  const sub = d.prepare('SELECT * FROM subscribers WHERE blog_id=? AND email_key=?').get(bid, key);
  if (sub) queueConfirm(bid, sub, o.base);

  return { ok: true, state: cur ? (cur.status === 'unsub' ? 'back' : 'resent') : 'new', token };
}

function confirmText(sub, base) {
  const link = String(base || '') + '/subscribe/confirm?t=' + sub.token;
  const text = [
    '你好' + (sub.name ? ' ' + sub.name : '') + '：',
    '',
    '请打开下面的链接，确认订阅本站的新文章通知：',
    link,
    '',
    '这条链接只对你这一个邮箱有效。如果不是你本人提交的，忽略本信即可，',
    '不会有任何后续邮件（不确认我们就永远不发通知）。',
    '',
    '—— 本站',
  ].join('\n');
  const html = `<div style="max-width:560px;margin:0 auto;font:15px/1.75 -apple-system,BlinkMacSystemFont,'Segoe UI','PingFang SC','Microsoft YaHei',sans-serif;color:#222;padding:24px">
<p>你好${sub.name ? ' ' + esc(sub.name) : ''}：</p>
<p>请点下面的按钮确认订阅本站的新文章通知：</p>
<p style="margin:26px 0"><a href="${esc(link)}" style="display:inline-block;background:#2f6f4f;color:#fff;text-decoration:none;padding:11px 22px;border-radius:6px">确认订阅</a></p>
<p style="color:#666;font-size:13px">按钮点不动就把这个地址复制到浏览器：<br>${esc(link)}</p>
<p style="color:#666;font-size:13px">这条链接只对你这一个邮箱有效。如果不是你本人提交的，忽略本信即可 —— <b>不确认我们就永远不发通知</b>。</p>
</div>`;
  return { text, html, subject: '确认订阅' };
}

function queueConfirm(bid, sub, base) {
  const d = ensure();
  const m = confirmText(sub, base);
  /* 确认信的去重口径：同一个人 10 分钟内只发一封。
     刷表单（或用户狂点"重新发送"）不应该把 SMTP 打爆 —— 这是最常见的滥用方式。 */
  const since = nowS() - 600;
  const recent = d.prepare(`SELECT id FROM mail_queue
    WHERE blog_id=? AND kind='confirm' AND sub_id=? AND next_at>? LIMIT 1`).get(bid, sub.id, since);
  if (recent) return false;
  /* 不用 INSERT OR IGNORE：部分唯一索引不管 confirm 这一行（见建表处的注释），
     这里要真插进去，重发才有效。 */
  d.prepare(`INSERT INTO mail_queue
    (blog_id,content_id,sub_id,to_email,subject,body_text,body_html,kind,state,tries,next_at,created_at)
    VALUES (?,?,?,?,?,?,?,'confirm','wait',0,?,?)`)
    .run(bid, sub.id, sub.id, sub.email, m.subject, m.text, m.html, nowS(), nowT());
  return true;
}

/** 确认令牌：pending → confirmed。返回 { ok, email? } */
function confirm(token) {
  const t = String(token || '').trim();
  if (!/^[a-f0-9]{16,64}$/i.test(t)) return { ok: false, reason: 'bad' };
  const d = ensure();
  const s = d.prepare('SELECT * FROM subscribers WHERE token=?').get(t);
  if (!s) return { ok: false, reason: 'none' };
  if (s.status === 'confirmed') return { ok: true, email: s.email, already: true };
  d.prepare(`UPDATE subscribers SET status='confirmed', confirmed_at=?, unsub_at=NULL WHERE id=?`)
    .run(nowT(), s.id);
  /* 确认之后，之前积压的"未确认就不发"不补发 —— 订阅从这一刻开始，
     补发等于给新订户塞一堆旧文章，第一印象就是"垃圾邮件"。 */
  return { ok: true, email: s.email };
}

/**
 * 退订（GET 打开即生效）。返回 { ok, email?, already? }
 * ★ 同时清掉队列里**还没发**的这一个人的所有信（第 2 条决定）。
 */
function unsubscribe(token) {
  const t = String(token || '').trim();
  if (!/^[a-f0-9]{16,64}$/i.test(t)) return { ok: false, reason: 'bad' };
  const d = ensure();
  const s = d.prepare('SELECT * FROM subscribers WHERE token=?').get(t);
  if (!s) return { ok: false, reason: 'none' };
  const was = s.status;
  d.prepare(`UPDATE subscribers SET status='unsub', unsub_at=? WHERE id=?`).run(nowT(), s.id);
  d.prepare(`DELETE FROM mail_queue WHERE sub_id=? AND state='wait'`).run(s.id);
  return { ok: true, email: s.email, already: was === 'unsub' };
}

/**
 * 发文通知入队。只在**文章真的对外可见**时调用。
 * @param {number} blogId
 * @param {{id:number,title:string,slug:string,excerpt?:string}} item
 * @param {{origin:string}} o
 * @returns {number} 新入队条数
 */
function notifyPost(blogId, item, opt) {
  /* ★★ 这里**故意不看 enabled()** —— 能不能发是 flush 的事，能不能记账是这里的事。
     写成"没配 SMTP 就不入队"的后果很实在：配置临时出问题（改了密码没重启、
     邮件服务挂了）的那几个小时里发布的文章，**永远不会有任何人收到通知**，
     而且没有任何痕迹 —— 事后只能靠"读者说我没收到"才发现。
     现在改完配置重启，积压的信会按顺序补发出去。
     ★ 不会因此堆垃圾：没配 SMTP 的站前台根本没有订阅框，没有订户就没有信可入队。 */
  if (!item || !Number(item.id)) return 0;
  const o = opt || {};
  const d = ensure();
  const bid = Number(blogId) || 1;

  /* 只发给**已确认**的订阅者。pending 一个都不发 —— 这是双确认的全部意义。 */
  const subs = d.prepare(`SELECT id,email,name,token FROM subscribers
    WHERE blog_id=? AND status='confirmed'`).all(bid);
  if (!subs.length) return 0;

  const base = String(o.origin || '').replace(/\/+$/, '');
  const link = base + '/' + encodeURIComponent(item.slug || '') + '.html';
  const title = String(item.title || '(无标题)');
  /* 摘要只取纯文本前 160 字。★ 不塞全文：订阅通知的作用是"回去看"，
     塞全文会让人在邮箱里读完就不点了，而且邮件体积一大更容易进垃圾箱。 */
  const plain = String(item.excerpt || '').replace(/[#*`>\-\[\]\(\)!]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 160);

  const ins = d.prepare(`INSERT OR IGNORE INTO mail_queue
    (blog_id,content_id,sub_id,to_email,subject,body_text,body_html,kind,state,tries,next_at,created_at)
    VALUES (?,?,?,?,?,?,?,'post','wait',0,?,?)`);
  let n = 0;
  const t = nowT();
  const at = nowS();
  for (const s of subs) {
    const unsub = base + '/unsubscribe?t=' + s.token;
    const text = [
      '《' + title + '》',
      '',
      plain || '（新文章已发布）',
      '',
      '继续阅读：' + link,
      '',
      '—— 你订阅了本站的新文章通知。不想再收到，点这里退订：',
      unsub,
    ].join('\n');
    const html = `<div style="max-width:600px;margin:0 auto;font:15px/1.8 -apple-system,BlinkMacSystemFont,'Segoe UI','PingFang SC','Microsoft YaHei',sans-serif;color:#222;padding:24px">
<h2 style="font-size:19px;line-height:1.5;margin:0 0 14px"><a href="${esc(link)}" style="color:#1f5c40;text-decoration:none">${esc(title)}</a></h2>
<p style="margin:0 0 20px;color:#444">${esc(plain || '（新文章已发布）')}</p>
<p style="margin:0 0 26px"><a href="${esc(link)}" style="display:inline-block;background:#2f6f4f;color:#fff;text-decoration:none;padding:10px 20px;border-radius:6px">继续阅读</a></p>
<p style="border-top:1px solid #e6e6e6;padding-top:14px;color:#999;font-size:12.5px;line-height:1.7">
你订阅了本站的新文章通知。<a href="${esc(unsub)}" style="color:#999">退订</a>
</p>
</div>`;
    const r = ins.run(bid, Number(item.id), s.id, s.email, '新文章：' + title, text, html, at, t);
    if (Number(r.changes) > 0) n++;
  }
  return n;
}

/* ── 队列 ───────────────────────────────────────────────────────────────── */

const MAX_TRIES = 4;
const BACKOFF = [60, 300, 900, 3600];
const DAILY_CAP = Math.max(20, Math.min(5000, Number(process.env.MAIL_DAILY_CAP || 300) || 300));

function sentToday(blogId) {
  const d = ensure();
  const day = nowT().slice(0, 10);
  return d.prepare(`SELECT COUNT(*) c FROM mail_queue
    WHERE blog_id=? AND state='sent' AND SUBSTR(COALESCE(sent_at,''),1,10)=?`).get(Number(blogId) || 1, day).c;
}

/**
 * 批量发一批。返回 { sent, failed, dead, left, capped }
 * ★ 默认一批 20 封：一次握手一封，20 封约 20–40 秒，与默认的 30 秒定时器匹配。
 *   一把梭全发会长时间占住事件循环之外的连接池，并且对方的限流会一次性把剩下的全打回。
 */
async function flush(opt) {
  const o = opt || {};
  if (!enabled()) return { sent: 0, failed: 0, dead: 0, left: 0, capped: false, off: true };
  const d = ensure();
  const bid = Number(o.blogId) || 0;
  const lim = Math.max(1, Math.min(100, Number(o.limit) || 20));

  /* 上限按博客分别算：一个站被打爆不该拖累同机的其他站 */
  const blogs = bid ? [bid] : d.prepare(`SELECT DISTINCT blog_id FROM mail_queue WHERE state='wait'`).all().map(r => r.blog_id);
  let sent = 0, failed = 0, dead = 0, capped = false;

  for (const b of blogs) {
    if (sentToday(b) >= DAILY_CAP) { capped = true; continue; }
    const rows = d.prepare(`SELECT * FROM mail_queue
      WHERE blog_id=? AND state='wait' AND next_at<=? ORDER BY next_at, id LIMIT ?`)
      .all(b, nowS(), lim);
    for (const m of rows) {
      if (sentToday(b) >= DAILY_CAP) { capped = true; break; }
      try {
        await MAIL.send({
          to: m.to_email,
          subject: m.subject,
          text: m.body_text,
          html: m.body_html,
          /* 退订头是批量发信的准入条件（见 mail.js 的注释）。
             两个值给两种方式：URL 是"点开去退订页"，mailto 是邮件客户端里的一键按钮。 */
          headers: [
            `List-Unsubscribe: <${String(o.origin || '').replace(/\/+$/, '')}/unsubscribe?t=${subTokenOf(m.sub_id)}>`,
            'List-Unsubscribe-Post: List-Unsubscribe=One-Click',
          ],
        });
        d.prepare(`UPDATE mail_queue SET state='sent', sent_at=?, tries=tries+1, last_err='' WHERE id=?`)
          .run(nowT(), m.id);
        sent++;
      } catch (e) {
        const tries = Number(m.tries) + 1;
        const err = String(e && e.message || e).slice(0, 300);
        if (tries >= MAX_TRIES) {
          d.prepare(`UPDATE mail_queue SET state='dead', tries=?, last_err=? WHERE id=?`).run(tries, err, m.id);
          dead++;
        } else {
          /* 退避：不是"隔 1 秒再试"。对方说 451（临时拒绝）时立刻重连只会被继续拒。 */
          const wait = BACKOFF[Math.min(tries - 1, BACKOFF.length - 1)];
          d.prepare(`UPDATE mail_queue SET tries=?, last_err=?, next_at=? WHERE id=?`)
            .run(tries, err, nowS() + wait, m.id);
          failed++;
        }
      }
    }
  }

  const left = d.prepare(`SELECT COUNT(*) c FROM mail_queue WHERE state='wait'${bid ? ' AND blog_id=' + bid : ''}`).get().c;
  return { sent, failed, dead, left, capped };
}

function subTokenOf(subId) {
  const d = ensure();
  const s = d.prepare('SELECT token FROM subscribers WHERE id=?').get(Number(subId) || 0);
  return s ? s.token : '';
}

/* ── 后台用的读取 ───────────────────────────────────────────────────────── */

function stats(blogId) {
  const d = ensure();
  const bid = Number(blogId) || 1;
  const one = (sql, ...a) => d.prepare(sql).get(...a) || {};
  const g = one(`SELECT
      SUM(CASE WHEN status='confirmed' THEN 1 ELSE 0 END) conf,
      SUM(CASE WHEN status='pending'   THEN 1 ELSE 0 END) pend,
      SUM(CASE WHEN status='unsub'     THEN 1 ELSE 0 END) unsub,
      COUNT(*) total FROM subscribers WHERE blog_id=?`, bid);
  const q = one(`SELECT
      SUM(CASE WHEN state='wait' THEN 1 ELSE 0 END) wait,
      SUM(CASE WHEN state='sent' THEN 1 ELSE 0 END) sent,
      SUM(CASE WHEN state='dead' THEN 1 ELSE 0 END) dead,
      COUNT(*) total FROM mail_queue WHERE blog_id=?`, bid);
  return {
    confirmed: Number(g.conf || 0), pending: Number(g.pend || 0), unsub: Number(g.unsub || 0), total: Number(g.total || 0),
    queueWait: Number(q.wait || 0), queueSent: Number(q.sent || 0), queueDead: Number(q.dead || 0),
    today: sentToday(bid), cap: DAILY_CAP,
  };
}

function list(blogId, opt) {
  const d = ensure();
  const o = opt || {};
  const bid = Number(blogId) || 1;
  const per = Math.max(1, Math.min(200, Number(o.per) || 30));
  const page = Math.max(1, Number(o.page) || 1);
  const where = ['blog_id=?'];
  const args = [bid];
  const st = String(o.status || '');
  if (['pending', 'confirmed', 'unsub'].includes(st)) { where.push('status=?'); args.push(st); }
  const w = where.join(' AND ');
  const total = d.prepare(`SELECT COUNT(*) c FROM subscribers WHERE ${w}`).get(...args).c;
  const rows = d.prepare(`SELECT * FROM subscribers WHERE ${w} ORDER BY id DESC LIMIT ? OFFSET ?`)
    .all(...args, per, (page - 1) * per);
  return { rows, total: Number(total), page, per, pages: Math.max(1, Math.ceil(total / per)) };
}

/** 队列尾部最近 50 条（后台"最近发了什么"用，出问题第一个要看的东西） */
function recentMail(blogId) {
  const d = ensure();
  return d.prepare(`SELECT id,content_id,to_email,subject,state,tries,last_err,created_at,sent_at
    FROM mail_queue WHERE blog_id=? ORDER BY id DESC LIMIT 50`).all(Number(blogId) || 1);
}

/**
 * CSV 导出。
 * ★ 公式注入：Excel 会把 `=` `+` `-` `@` 开头的单元格当公式执行。
 *   邮箱是外部输入，一个 `=cmd|'/c calc'!A1` 就能在打开 CSV 的机器上执行命令。
 *   这些值全部加一个前导单引号 —— Excel 会把它当文本，肉眼看到的还是原来的字。
 */
function csv(blogId) {
  const d = ensure();
  const rows = d.prepare(`SELECT email,name,status,created_at,confirmed_at FROM subscribers
    WHERE blog_id=? ORDER BY id`).all(Number(blogId) || 1);
  const q = (v) => {
    let s = String(v == null ? '' : v);
    if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
    return '"' + s.replace(/"/g, '""') + '"';
  };
  const head = ['邮箱', '称呼', '状态', '订阅时间', '确认时间'].map(q).join(',');
  const body = rows.map(r => [r.email, r.name, STATUS[r.status] || r.status, r.created_at, r.confirmed_at].map(q).join(','));
  /* BOM：没有 BOM 的 UTF-8 CSV 在 Excel 里打开是全屏乱码，
     这一条被投诉过无数次（用户以为导出坏了） */
  return '\ufeff' + [head, ...body].join('\r\n') + '\r\n';
}

const STATUS = { pending: '待确认', confirmed: '已确认', unsub: '已退订' };

/* ── 定时器 ─────────────────────────────────────────────────────────────── */

let timer = null;

/**
 * 启动后台发信循环。★ 放在 server 启动时调用一次。
 * 为什么是"轮询"不是"发文时立刻发"：发文请求要立刻返回（人在等页面跳转），
 * 而 SMTP 一封 1–3 秒、300 个订阅者要十几分钟 —— 只能异步。
 */
function start(opts) {
  if (timer) return;
  if (!enabled()) {
    console.log('[subscribe] 没有配置 SMTP，邮件订阅功能不启用');
    return;
  }
  const o = opts || {};
  const every = Math.max(10, Number(process.env.MAIL_TICK || 30) || 30) * 1000;
  try { ensure(); } catch (e) { console.warn('[subscribe] 建表失败：', e.message); }
  timer = setInterval(() => {
    /* ★ 统一 catch：定时器里抛出的异常会变成 uncaughtException，
       让整个进程退出 —— 一个订阅者邮箱写错就能把博客搞挂。 */
    flush({ origin: o.origin }).then((r) => {
      if (r.sent || r.dead) console.log('[subscribe] 发出 %d 封，失败 %d，废弃 %d，待发 %d', r.sent, r.failed, r.dead, r.left);
    }).catch(e => console.warn('[subscribe] 发信循环出错：', e && e.message));
  }, every);
  timer.unref && timer.unref();
  console.log('[subscribe] 邮件订阅已启用，%ds 轮询一次', every / 1000);
}

function stop() {
  if (timer) { clearInterval(timer); timer = null; }
}

/* 只在这里用到 esc，独立出来避免与 md.js 的循环引用（md.js 不依赖本文件，可以直接引） */
function esc(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

module.exports = {
  enabled, status, ensure,
  subscribe, confirm, unsubscribe,
  notifyPost, flush, start, stop,
  stats, list, recentMail, csv, STATUS,
  normEmail, EMAIL_RE, DAILY_CAP,
  _internal: { nowT, nowS, sentToday, backoff: BACKOFF, maxTries: MAX_TRIES },
};

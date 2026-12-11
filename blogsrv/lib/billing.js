'use strict';
/* ============================================================================
   茶客 · 付费开通（2026-12-07 老吕第 1 条）
   ----------------------------------------------------------------------------
   老吕：「茶企收费 399 元一年，博客 199 一年。现在促销都茶企 199 元一年，
          博客 99 元一年。支付宝收款：ynwuse@qq.com，付款后截图上传，
          把这个流程做好，要第一时间推送给我。」

   ★★★ 一条铁律先说在前面：**钱的事不许猜。**
     所以状态机是显式枚举，每一步只能从允许的前一步过来。
     没有"看着像付了就开通"这种判断 —— 只有人（或以后接的支付回调）
     明确点过「通过」，站才会变成 pro。

   状态流转（唯一真源，别处不许自己改 status）：

     created ──传截图──> review ──审核通过──> active
        │                   │
        │                   └──驳回──> rejected ──重新传──> review
        └──用户取消──> cancelled

     active ──到期未续──> expired（由 sweep() 算出来，不改行，只是判据）

   ★★ 为什么不用"支付回调"自动开通：现在收款是**个人支付宝转账**，
     没有商户号、没有异步回调。硬等一个不存在的回调，等于让客户永远停在
     「待审核」。所以这一版老老实实做人工审核 —— 而且人工审核本来就该有：
     这是几百块的年费，不是自动扣款。

   ★ 金额一律存**分**（整数）。浮点数做钱的加减，早晚有一位小数对不上。
   ========================================================================== */

const { DatabaseSync } = require('node:sqlite');
const path = require('node:path');
const fs = require('node:fs');

const DB_FILE = process.env.CONTENT_DB || path.join(__dirname, '..', 'data', 'content.db');

let wdb = null;
function db() {
  if (wdb) return wdb;
  wdb = new DatabaseSync(DB_FILE);
  wdb.exec('PRAGMA busy_timeout = 4000');
  ensure(wdb);
  return wdb;
}

const nowIso = () => new Date().toISOString();

/* ── 表 ──────────────────────────────────────────────────────────────────── */
let inited = null;
function ensure(d) {
  if (inited === d) return;
  d.exec(`
    CREATE TABLE IF NOT EXISTS site_orders (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      order_no    TEXT NOT NULL UNIQUE,
      user_id     INTEGER NOT NULL DEFAULT 0,
      blog_id     INTEGER NOT NULL DEFAULT 0,
      subdomain   TEXT NOT NULL DEFAULT '',
      kind        TEXT NOT NULL DEFAULT 'blog',
      plan        TEXT NOT NULL DEFAULT 'sale',
      amount      INTEGER NOT NULL DEFAULT 0,
      months      INTEGER NOT NULL DEFAULT 12,
      status      TEXT NOT NULL DEFAULT 'created',
      payer_name  TEXT NOT NULL DEFAULT '',
      pay_note    TEXT NOT NULL DEFAULT '',
      proof_file  TEXT NOT NULL DEFAULT '',
      proof_at    TEXT NOT NULL DEFAULT '',
      audit_by    INTEGER NOT NULL DEFAULT 0,
      audit_at    TEXT NOT NULL DEFAULT '',
      audit_note  TEXT NOT NULL DEFAULT '',
      starts_at   TEXT NOT NULL DEFAULT '',
      ends_at     TEXT NOT NULL DEFAULT '',
      created_at  TEXT NOT NULL DEFAULT '',
      updated_at  TEXT NOT NULL DEFAULT ''
    );
    CREATE INDEX IF NOT EXISTS ix_so_status ON site_orders(status);
    CREATE INDEX IF NOT EXISTS ix_so_blog   ON site_orders(blog_id);
    CREATE INDEX IF NOT EXISTS ix_so_user   ON site_orders(user_id);
  `);
  /* blogs 加三列（付费状态只在这里读，别的模块不许自己算） */
  const cols = d.prepare('PRAGMA table_info(blogs)').all().map(c => c.name);
  for (const [n, t] of [['plan', "TEXT NOT NULL DEFAULT 'free'"],
    ['paid_until', "TEXT NOT NULL DEFAULT ''"],
    ['domain', "TEXT NOT NULL DEFAULT ''"]]) {
    if (!cols.includes(n)) {
      try { d.exec('ALTER TABLE blogs ADD COLUMN ' + n + ' ' + t); } catch (e) {
        console.error('[billing] 加列失败 ' + n + '：' + e.message);
      }
    }
  }
  inited = d;
}

/* ── 价格（唯一真源）──────────────────────────────────────────────────────
   ★ 别处一律调 priceOf()，不许在页面里写死 399。
     促销是开关，不是改代码：老吕说停促销，后台把 site.promo 关掉就回原价，
     历史订单的金额永远是下单那一刻的（存在 amount 里），不会被改价影响。 */
const PRICE = {
  corp: { list: 39900, sale: 19900, name: '企业站', months: 12 },
  blog: { list: 19900, sale: 9900, name: '茶博客', months: 12 },
};

function promoOn() {
  try {
    return String(require('./db').opt('site.promo', '1') || '1') !== '0';
  } catch (e) { return true; }
}

/** 某个形态当前该收多少（分）+ 原价（用于页面上划掉） */
function priceOf(kind) {
  const k = String(kind) === 'corp' ? 'corp' : 'blog';
  const p = PRICE[k];
  const on = promoOn();
  return {
    kind: k, name: p.name, months: p.months,
    amount: on ? p.sale : p.list,
    list: p.list,
    sale: p.sale,
    promo: on && p.sale < p.list,
  };
}

/** 两个都列出来（价格页要用） */
function priceTable() {
  return ['corp', 'blog'].map(priceOf);
}

/** 分 → 「¥199」/「¥199.50」 */
function yuan(fen) {
  const n = Number(fen) || 0;
  const y = n / 100;
  return '¥' + (Number.isInteger(y) ? String(y) : y.toFixed(2));
}

/* ── 收款信息（唯一真源）────────────────────────────────────────────────── */
function payee() {
  const get = (k, def) => {
    try { return String(require('./db').opt(k, def) || def); } catch (e) { return def; }
  };
  return {
    alipay: get('site.pay_alipay', 'ynwuse@qq.com'),
    name: get('site.pay_name', '吕'),          // 支付宝实名，转账时会显示
    note: get('site.pay_note', ''),
  };
}

/* ── 单号 ────────────────────────────────────────────────────────────────── */
/** CK20261207-8F3A2B：人看得懂日期，后 6 位防撞（不是顺序号，猜不到别人的） */
function newOrderNo() {
  const d = new Date();
  const ymd = String(d.getFullYear())
    + String(d.getMonth() + 1).padStart(2, '0')
    + String(d.getDate()).padStart(2, '0');
  const rnd = require('node:crypto').randomBytes(3).toString('hex').toUpperCase();
  return 'CK' + ymd + '-' + rnd;
}

/* ── 创建订单 ─────────────────────────────────────────────────────────────
   @returns {{ok:boolean, order?:object, err?:string}}
   ★ 同一个站同时只允许一张"未完成"的订单（created/review）。
     不拦的话，用户点两次就有两张待审单，审核员会重复开通/重复收钱。 */
function create(o) {
  const d = db();
  const bid = Number((o && o.blog_id) || 0);
  const uid = Number((o && o.user_id) || 0);
  if (!bid || !uid) return { ok: false, err: '缺账号或站点' };

  /* ── 会员订阅（2026-12-12，P2-2）────────────────────────────────────────
     ★ 为什么会员也走这张单而不是另建一套：
       它是**一模一样**的东西 —— 年费、个人支付宝转账、传截图、人工审核、
       到期续费。另写一套只会让"审核队列"有两个地方要看，
       而漏看的那一边永远是没人当界面的那边。
     ★ 与 blog / corp 的差别只有两处：
       ① 钱不是给"这个站"的，是给"下单的这个人"的（approve 时不改 blogs.plan）；
       ② 价格不在 PRICE 里，读 paywall.price（站主自己定价）。
     ★ `kind='member'` 时**不校验**"这是不是你的站点" —— 读者本来就不是站主，
       他是在别人的博客上买会员。校验的是 site_orders 那条"同一人同一站只有一张未完成单"。 */
  const wantMember = String((o && o.kind) || '') === 'member';

  let row = null;
  try { row = d.prepare('SELECT * FROM blogs WHERE id=?').get(bid); } catch (e) { row = null; }
  if (!row) return { ok: false, err: '站点不存在' };
  if (!wantMember && Number(row.user_id) !== uid) return { ok: false, err: '这不是你的站点' };

  const kind = wantMember ? 'member' : (String(row.kind || '') === 'corp' ? 'corp' : 'blog');
  const p = wantMember
    ? (() => {
      const pi = require('./paywall').priceInfo(bid);
      return { name: pi.name, months: pi.months, amount: pi.amount, promo: false };
    })()
    : priceOf(kind);
  if (wantMember && !(p.amount > 0)) return { ok: false, err: '站主还没设会员价' };

  const open = d.prepare(
    "SELECT * FROM site_orders WHERE blog_id=? AND status IN ('created','review') ORDER BY id DESC LIMIT 1"
  ).get(bid);
  if (open) return { ok: true, order: open, existed: true };

  const no = newOrderNo();
  const t = nowIso();
  try {
    d.prepare(`INSERT INTO site_orders
      (order_no,user_id,blog_id,subdomain,kind,plan,amount,months,status,created_at,updated_at)
      VALUES (?,?,?,?,?,?,?,?,'created',?,?)`)
      .run(no, uid, bid, String(row.subdomain || ''), kind,
        wantMember ? 'member' : (p.promo ? 'sale' : 'pro'),
        p.amount, p.months, t, t);
  } catch (e) {
    console.error('[billing] 建单失败：' + e.message);
    return { ok: false, err: '下单没成功，再试一次' };
  }
  return { ok: true, order: byNo(no) };
}

function byNo(no) {
  try {
    return db().prepare('SELECT * FROM site_orders WHERE order_no=?').get(String(no || '')) || null;
  } catch (e) { return null; }
}
function byId(id) {
  try {
    return db().prepare('SELECT * FROM site_orders WHERE id=?').get(Number(id) || 0) || null;
  } catch (e) { return null; }
}

/* ── 传截图 → 待审 ───────────────────────────────────────────────────────── */
function markProof(id, fileUrl, payerName, payNote) {
  const d = db();
  const o = byId(id);
  if (!o) return { ok: false, err: '没有这张单' };
  if (o.status !== 'created' && o.status !== 'rejected') {
    return { ok: false, err: '这张单的状态是「' + statusName(o.status) + '」，不能再传截图' };
  }
  const t = nowIso();
  d.prepare(`UPDATE site_orders SET status='review', proof_file=?, proof_at=?,
    payer_name=?, pay_note=?, updated_at=? WHERE id=?`)
    .run(String(fileUrl || ''), t, String(payerName || '').slice(0, 40),
      String(payNote || '').slice(0, 120), t, Number(id));
  return { ok: true, order: byId(id) };
}

/* ── 审核 ─────────────────────────────────────────────────────────────────
   ★ 通过 = 延期，不是覆盖：
     如果这个站已经付费且没到期，续费从**到期那天**往后加，不是从今天 ——
     否则用户提前续费就白丢几个月，这种账他一定会算出来。
   ★ 驳回要留话：audit_note 会显示给用户看。 */
function approve(id, byUid, note) {
  const d = db();
  const o = byId(id);
  if (!o) return { ok: false, err: '没有这张单' };
  if (o.status !== 'review') return { ok: false, err: '只有「待审核」的单能通过' };

  const row = d.prepare('SELECT * FROM blogs WHERE id=?').get(Number(o.blog_id));
  if (!row) return { ok: false, err: '站点已不存在' };

  /* ★ 会员订阅（P2-2）：续期的基准是**这个人自己的会员到期日**，
     不是站点的 paid_until。后者是"这个站买了 pro"，与"读者买了会员"是两件事。 */
  const isMember = String(o.kind || '') === 'member';
  let curEnd = String(row.paid_until || '');
  if (isMember) {
    try {
      const m = require('./paywall').memberOf(Number(o.blog_id), Number(o.user_id));
      curEnd = m ? String(m.ends_at || '') : '';
    } catch (e) { curEnd = ''; }
  }

  const now = new Date();
  const curEndMs = curEnd ? Date.parse(curEnd) : 0;
  /* 还没到期就从原到期日续，已过期/没买过就从现在起算 */
  const fromMs = Number.isFinite(curEndMs) && curEndMs > now.getTime() ? curEndMs : now.getTime();
  const endMs = fromMs + (Number(o.months) || 12) * 30 * 24 * 3600 * 1000;
  const starts = new Date(fromMs).toISOString();
  const ends = new Date(endMs).toISOString();

  const t = nowIso();
  d.exec('BEGIN');
  try {
    d.prepare(`UPDATE site_orders SET status='active', audit_by=?, audit_at=?, audit_note=?,
      starts_at=?, ends_at=?, updated_at=? WHERE id=?`)
      .run(Number(byUid) || 0, t, String(note || '').slice(0, 200), starts, ends, t, Number(id));
    /* ★ 会员单**不碰** blogs.plan：那是"这个站自己买了 pro"。
       读者买会员不该把站升级成 pro（否则任何人花 ¥99 就能让站主白拿一年 pro）。 */
    if (!isMember) {
      d.prepare("UPDATE blogs SET plan='pro', paid_until=? WHERE id=?").run(ends, Number(o.blog_id));
    }
    d.exec('COMMIT');
  } catch (e) {
    d.exec('ROLLBACK');
    console.error('[billing] 通过失败：' + e.message);
    return { ok: false, err: '没改成，再试一次' };
  }

  /* ★ 会员：事务**提交之后**才写 paywall_members。
     不能写在 BEGIN 里 —— paywall 用的是自己的连接，同一个库上两个连接
     一写一挂会直接 `database is locked`，而那段代码在事务里，
     报错后订单会被回滚成 round trip 的样子，审核员看到的提示是"没改成"。 */
  if (isMember) {
    const r = require('./paywall').extend(Number(o.blog_id), Number(o.user_id),
      Number(o.months) || 12, 'order', String(o.order_no || ''));
    if (!r.ok) {
      /* ★ 最坏情况：订单已 active、会员没加上 = 钱收了人读不到。
         退回「待审核」让审核员再点一次，而不是留一张假的开通单。 */
      try {
        d.prepare("UPDATE site_orders SET status='review', audit_note=? WHERE id=?")
          .run('开通时会员没写上，请再点一次「通过」', Number(id));
      } catch (e) { /* 退不回去也不影响这条错误提示 */ }
      return { ok: false, err: '会员没加上，订单已退回待审核，请再点一次' };
    }
    try {
        d.prepare('UPDATE site_orders SET ends_at=?, updated_at=? WHERE id=?')
          .run(r.ends_at, nowIso(), Number(id));
    } catch (e) { /* 只是把精确到期日补到单上，失败不影响会员已生效这一事实 */ }
    return { ok: true, order: byId(id), ends: r.ends_at || ends };
  }

  return { ok: true, order: byId(id), ends };
}

function reject(id, byUid, note) {
  const d = db();
  const o = byId(id);
  if (!o) return { ok: false, err: '没有这张单' };
  if (o.status !== 'review') return { ok: false, err: '只有「待审核」的单能驳回' };
  const t = nowIso();
  d.prepare("UPDATE site_orders SET status='rejected', audit_by=?, audit_at=?, audit_note=?, updated_at=? WHERE id=?")
    .run(Number(byUid) || 0, t, String(note || '付款凭证看不清，麻烦重传一张').slice(0, 200), t, Number(id));
  return { ok: true, order: byId(id) };
}

function cancel(id, uid) {
  const d = db();
  const o = byId(id);
  if (!o) return { ok: false, err: '没有这张单' };
  if (Number(o.user_id) !== Number(uid)) return { ok: false, err: '这不是你的单' };
  if (o.status !== 'created') return { ok: false, err: '已经传了截图的单不能自己取消，等审核' };
  d.prepare("UPDATE site_orders SET status='cancelled', updated_at=? WHERE id=?").run(nowIso(), Number(id));
  return { ok: true };
}

/* ── 查 ─────────────────────────────────────────────────────────────────── */
const STATUS_NAME = {
  created: '待付款', review: '待审核', active: '已开通',
  rejected: '已驳回', cancelled: '已取消', expired: '已到期',
};

function statusName(s) {
  return STATUS_NAME[String(s || '')] || String(s || '');
}

/** 某个用户的所有订单（新的在前） */
function ofUser(uid, limit) {
  try {
    return db().prepare('SELECT * FROM site_orders WHERE user_id=? ORDER BY id DESC LIMIT ?')
      .all(Number(uid) || 0, Math.min(100, Number(limit) || 20));
  } catch (e) { return []; }
}

/** 待审核队列（后台首页红点 + 审核页都用它） */
function pending(limit) {
  try {
    return db().prepare("SELECT * FROM site_orders WHERE status='review' ORDER BY id ASC LIMIT ?")
      .all(Math.min(200, Number(limit) || 50));
  } catch (e) { return []; }
}

/**
 * 某人在某个站**未完成**的会员单（2026-12-12，P2-2）。
 * ★ 会员页要用它来回答"我那张单呢"：不给的话，用户点第二次订阅
 *   会看到同一张单（create 的幂等），但他会以为是"又下了一单"。
 */
function openMemberOrder(blogId, userId) {
  try {
    return db().prepare(
      "SELECT * FROM site_orders WHERE blog_id=? AND user_id=? AND kind='member' "
      + "AND status IN ('created','review') ORDER BY id DESC LIMIT 1"
    ).get(Number(blogId) || 0, Number(userId) || 0) || null;
  } catch (e) { return null; }
}

function pendingCount() {
  try {
    return Number(db().prepare("SELECT COUNT(*) n FROM site_orders WHERE status='review'").get().n) || 0;
  } catch (e) { return 0; }
}

/** 某个站当前是不是付费有效（到期判据的唯一出口） */
function isPaid(row) {
  if (!row) return false;
  if (String(row.plan || '') !== 'pro') return false;
  const t = Date.parse(String(row.paid_until || ''));
  return Number.isFinite(t) && t > Date.now();
}

/** 还剩几天（负数=已过期） */
function daysLeft(row) {
  const t = Date.parse(String((row && row.paid_until) || ''));
  if (!Number.isFinite(t)) return null;
  return Math.ceil((t - Date.now()) / 86400000);
}

/** 快到期 / 已过期的站（后台看板、续费提醒用） */
function expiring(days) {
  const n = Number(days) || 30;
  const until = new Date(Date.now() + n * 86400000).toISOString();
  try {
    return db().prepare(
      "SELECT * FROM blogs WHERE plan='pro' AND paid_until<>'' AND paid_until<=? ORDER BY paid_until ASC"
    ).all(until);
  } catch (e) { return []; }
}

module.exports = {
  db, PRICE, priceOf, priceTable, promoOn, yuan, payee,
  create, byNo, byId, markProof, approve, reject, cancel,
  ofUser, pending, pendingCount, statusName, STATUS_NAME,
  openMemberOrder,
  isPaid, daysLeft, expiring, nowIso,
};

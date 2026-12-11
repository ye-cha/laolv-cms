'use strict';
/* ============================================================================
   交易内核（2026-12-03 · B5）
   ----------------------------------------------------------------------------
   老吕：「在线交易肯定要做，wordpress 最赚钱的插件和主题都是在线商店，
          这也是我要变现的。」

   ★★★ 一句话架构：**交易内核共用一套，只有"收钱那一步"按渠道分叉。**
     商品 / 库存 / 优惠 / 订单 / 退款 / 对账 —— 全部与渠道无关，只有一份实现。
     支付适配器只负责"把二维码给他 / 跳过去 / 收回调"，不认识订单表以外的东西。

   ★★★ 三条不许破的规矩（每一条都是钱的事）：
     1. **金额一律整数分**。0.1 + 0.2 !== 0.3，浮点在钱上是事故。
     2. **库存三列 + 条件更新**。stock / stock_reserved / 可用 = stock - reserved。
        下单用 `WHERE stock - stock_reserved >= ?` 抢锁，影响行数 0 就是超卖。
     3. **回调先落库再处理**。pay_events 唯一索引挡住重复，
        业务只认 pay_sessions.status 的跃迁。

   ★★ 合规（见文档 4.6）：这一层**只做软件对接**。
     钱从买家直接到部署方的商户号，我们不代收、不代付、不分账。
     所以订单表里**故意没有** settle_to / owner_id / platform_fee 这类字段 ——
     有它们就说明有人在设计"替别人收钱"，那是二清。
     tools/check-shop-tenant.js 会扫这三个名字。
   ========================================================================== */

const ADB = () => require('./admin-db');

let _ready = false;

function ensureSchema() {
  if (_ready) return;
  const d = ADB().open();
  d.exec(`
    /* ── 商品库存（单独一张小表，只放交易需要的三个数）───────────────
       ★ 为什么商品价格在 content_values 而库存在这里：
         价格是"内容的一部分"（前台要展示、要排序、要进列表），
         库存是"交易状态"（会被下单/支付/退款频繁改，而且必须能原子更新）。
         放一起会让"改价格"和"扣库存"抢同一行锁，高峰期直接互相等。 */
    CREATE TABLE IF NOT EXISTS product_stock (
      content_id  INTEGER PRIMARY KEY,
      stock       INTEGER NOT NULL DEFAULT 0,
      reserved    INTEGER NOT NULL DEFAULT 0,
      updated_at  TEXT
    );

    /* ── 订单主表 ───────────────────────────────────────────────────── */
    CREATE TABLE IF NOT EXISTS orders (
      id              INTEGER PRIMARY KEY AUTOINCREMENT,
      order_no        TEXT NOT NULL UNIQUE,
      user_id         INTEGER DEFAULT 0,
      status          TEXT NOT NULL DEFAULT 'pending',
      currency        TEXT NOT NULL DEFAULT 'CNY',
      amount_goods    INTEGER NOT NULL DEFAULT 0,
      amount_ship     INTEGER NOT NULL DEFAULT 0,
      amount_discount INTEGER NOT NULL DEFAULT 0,
      amount_total    INTEGER NOT NULL DEFAULT 0,
      amount_paid     INTEGER NOT NULL DEFAULT 0,
      amount_refunded INTEGER NOT NULL DEFAULT 0,
      channel         TEXT DEFAULT '',
      coupon_code     TEXT DEFAULT '',
      ship_name       TEXT DEFAULT '', ship_tel TEXT DEFAULT '',
      ship_province   TEXT DEFAULT '', ship_city TEXT DEFAULT '',
      ship_district   TEXT DEFAULT '', ship_addr TEXT DEFAULT '',
      ship_status     TEXT DEFAULT 'none',
      ship_company    TEXT DEFAULT '', ship_no TEXT DEFAULT '',
      invoice_kind    TEXT DEFAULT 'none',
      invoice_title   TEXT DEFAULT '', invoice_tax_no TEXT DEFAULT '',
      remark          TEXT DEFAULT '',
      ip              TEXT DEFAULT '', ua TEXT DEFAULT '',
      created_at      TEXT, paid_at TEXT, shipped_at TEXT, closed_at TEXT
    );
    CREATE INDEX IF NOT EXISTS ix_orders_st  ON orders(status, id DESC);
    CREATE INDEX IF NOT EXISTS ix_orders_usr ON orders(user_id, id DESC);

    /* ── 订单项（下单那一刻的快照）─────────────────────────────────────
       ★ 必须存 title 与 price 的快照：商品改价、改名、下架之后，
         历史订单要还原成"当时买的是什么、多少钱"。
         只存 content_id 的话，客户三年前的订单会显示今天的新价格。 */
    CREATE TABLE IF NOT EXISTS order_items (
      id         INTEGER PRIMARY KEY AUTOINCREMENT,
      order_id   INTEGER NOT NULL,
      content_id INTEGER NOT NULL DEFAULT 0,
      title      TEXT NOT NULL DEFAULT '',
      sku        TEXT DEFAULT '',
      spec       TEXT DEFAULT '',
      price      INTEGER NOT NULL DEFAULT 0,
      qty        INTEGER NOT NULL DEFAULT 1,
      subtotal   INTEGER NOT NULL DEFAULT 0,
      kind       TEXT DEFAULT 'goods'
    );
    CREATE INDEX IF NOT EXISTS ix_oi_order ON order_items(order_id);

    /* ── 支付会话（一个订单可以有多条：换渠道、超时重开）─────────────── */
    CREATE TABLE IF NOT EXISTS pay_sessions (
      id               INTEGER PRIMARY KEY AUTOINCREMENT,
      order_id         INTEGER NOT NULL,
      channel          TEXT NOT NULL,
      out_trade_no     TEXT NOT NULL,
      amount           INTEGER NOT NULL DEFAULT 0,
      status           TEXT NOT NULL DEFAULT 'created',
      channel_trade_no TEXT DEFAULT '',
      pay_url          TEXT DEFAULT '',
      expires_at       TEXT,
      raw_create       TEXT DEFAULT '',
      created_at       TEXT, paid_at TEXT
    );
    CREATE UNIQUE INDEX IF NOT EXISTS ux_ps_out ON pay_sessions(channel, out_trade_no);
    CREATE INDEX IF NOT EXISTS ix_ps_order ON pay_sessions(order_id);

    /* ── 回调原文（★ 先落库再处理）──────────────────────────────────── */
    CREATE TABLE IF NOT EXISTS pay_events (
      id         INTEGER PRIMARY KEY AUTOINCREMENT,
      channel    TEXT NOT NULL,
      event_key  TEXT NOT NULL,
      headers    TEXT DEFAULT '',
      body       TEXT NOT NULL DEFAULT '',
      sig_ok     INTEGER DEFAULT 0,
      handled    INTEGER DEFAULT 0,
      note       TEXT DEFAULT '',
      created_at TEXT
    );
    CREATE UNIQUE INDEX IF NOT EXISTS ux_pe ON pay_events(channel, event_key);

    /* ── 退款 ───────────────────────────────────────────────────────── */
    CREATE TABLE IF NOT EXISTS refunds (
      id         INTEGER PRIMARY KEY AUTOINCREMENT,
      order_id   INTEGER NOT NULL,
      session_id INTEGER DEFAULT 0,
      amount     INTEGER NOT NULL DEFAULT 0,
      reason     TEXT DEFAULT '',
      status     TEXT DEFAULT 'pending',
      channel_refund_no TEXT DEFAULT '',
      operator   INTEGER DEFAULT 0,
      created_at TEXT, done_at TEXT
    );
    CREATE INDEX IF NOT EXISTS ix_rf_order ON refunds(order_id);
  `);
  _ready = true;
}

/* ── 状态机（写死，不许扩展）───────────────────────────────────────────
   pending 待付 → paid 已付 → shipped 已发 → done 完成
   pending → closed 关闭（超时/客户取消）
   paid → refunding 退款中 → refunded 已退
   ★ 只有 pending 能关闭；paid 之后只能退款。
     允许"已付直接关闭"就等于允许"付了钱不给货也不退"，那是纠纷。
   ──────────────────────────────────────────────────────────────────── */
const STATUS = {
  pending: { label: '待付款', next: ['paid', 'closed'] },
  paid: { label: '已付款', next: ['shipped', 'refunding'] },
  shipped: { label: '已发货', next: ['done', 'refunding'] },
  done: { label: '已完成', next: ['refunding'] },
  closed: { label: '已关闭', next: [] },
  refunding: { label: '退款中', next: ['refunded', 'paid'] },
  refunded: { label: '已退款', next: [] },
};

function canGo(from, to) {
  const s = STATUS[from];
  return !!(s && s.next.includes(to));
}

/* ── 单号 ─────────────────────────────────────────────────────────────── */

function orderNo() {
  /* 展示给客户的单号：日期 + 6 位随机。不用自增 id —— 客户能据此猜出月销量。 */
  const d = new Date(Date.now() + 8 * 3600 * 1000);
  const ymd = d.toISOString().slice(0, 10).replace(/-/g, '');
  const rnd = String(Math.floor(Math.random() * 900000) + 100000);
  return ymd + '-' + rnd;
}

/* ── 库存 ─────────────────────────────────────────────────────────────── */

function stockOf(contentId) {
  ensureSchema();
  try {
    const r = ADB().open().prepare('SELECT stock,reserved FROM product_stock WHERE content_id=?').get(Number(contentId));
    if (!r) return { stock: 0, reserved: 0, avail: 0, configured: false };
    return {
      stock: Number(r.stock) || 0,
      reserved: Number(r.reserved) || 0,
      avail: Math.max(0, (Number(r.stock) || 0) - (Number(r.reserved) || 0)),
      configured: true,
    };
  } catch (e) { return { stock: 0, reserved: 0, avail: 0, configured: false }; }
}

function setStock(contentId, n) {
  ensureSchema();
  const id = Number(contentId) || 0;
  if (!id) return { ok: false, err: 'content_id 不能空' };
  const v = Math.max(0, Math.floor(Number(n) || 0));
  const d = ADB().open();
  const now = new Date().toISOString().replace('T', ' ').slice(0, 19);
  try {
    const ex = d.prepare('SELECT content_id FROM product_stock WHERE content_id=?').get(id);
    if (ex) d.prepare('UPDATE product_stock SET stock=?, updated_at=? WHERE content_id=?').run(v, now, id);
    else d.prepare('INSERT INTO product_stock (content_id,stock,reserved,updated_at) VALUES (?,?,0,?)').run(id, v, now);
    return { ok: true, stock: v };
  } catch (e) { return { ok: false, err: e && e.message }; }
}

/**
 * 抢库存（下单）。
 *
 * ★★★ 这是整个交易系统里**唯一**必须原子操作的地方。
 *   两个人同时点最后一件：
 *     先查后改 → 两个都查到"还有 1"，两个都下单成功 → **超卖**。
 *     条件更新 → 一条 UPDATE，数据库保证只有一个能改了行 → 另一个影响行数 0。
 *
 * @returns {{ok:boolean, short?:number[]}} ok=false 时 short 是缺货的 content_id
 */
function reserve(items) {
  ensureSchema();
  const d = ADB().open();
  const now = new Date().toISOString().replace('T', ' ').slice(0, 19);
  const short = [];
  try {
    d.exec('BEGIN IMMEDIATE');
    for (const it of (items || [])) {
      const id = Number(it.content_id) || 0;
      const qty = Math.max(1, Math.floor(Number(it.qty) || 1));
      if (!id) continue;
      /* 没有库存行的商品 = 不限库存（虚拟商品/服务）。不建行就当作"管够"。 */
      const has = d.prepare('SELECT content_id FROM product_stock WHERE content_id=?').get(id);
      if (!has) continue;

      /* ★ 条件更新：可用不足就改不动，changes=0 */
      const r = d.prepare(`UPDATE product_stock SET reserved = reserved + ?, updated_at = ?
        WHERE content_id = ? AND stock - reserved >= ?`).run(qty, now, id, qty);
      if (!r.changes) { short.push(id); break; }
    }
    if (short.length) { d.exec('ROLLBACK'); return { ok: false, short }; }
    d.exec('COMMIT');
    return { ok: true };
  } catch (e) {
    try { d.exec('ROLLBACK'); } catch (e2) { /* 已在外 */ }
    return { ok: false, short: [], err: e && e.message };
  }
}

/**
 * 支付成功：reserved 转成实扣（stock 减、reserved 减）。
 *
 * ★★ `inTx`：调用方已经开了事务时必须传 true（2026-12-03 踩到）。
 *   SQLite 不支持嵌套事务，内层再 BEGIN 会报
 *   **"cannot commit - no transaction is active"** —— 而这条错是内层 COMMIT 报的，
 *   外层 ROLLBACK 之后订单状态没改、库存也没动，
 *   表现是"点了发货没反应，日志里一句看不懂的错"。
 */
function commitStock(items, inTx) {
  ensureSchema();
  const d = ADB().open();
  const now = new Date().toISOString().replace('T', ' ').slice(0, 19);
  try {
    if (!inTx) d.exec('BEGIN IMMEDIATE');
    for (const it of (items || [])) {
      const id = Number(it.content_id) || 0;
      const qty = Math.max(1, Math.floor(Number(it.qty) || 1));
      if (!id) continue;
      const has = d.prepare('SELECT content_id FROM product_stock WHERE content_id=?').get(id);
      if (!has) continue;
      /* ★ reserved 可能因为重复回调已经减过，用 MAX(0,…) 兜住，不让它变负数。
         负数会让"可用 = stock - reserved"虚高，等于凭空多出货。 */
      d.prepare(`UPDATE product_stock SET
        stock = MAX(0, stock - ?),
        reserved = MAX(0, reserved - ?),
        updated_at = ? WHERE content_id = ?`).run(qty, qty, now, id);
    }
    if (!inTx) d.exec('COMMIT');
    return { ok: true };
  } catch (e) {
    if (!inTx) { try { d.exec('ROLLBACK'); } catch (e2) { /* 已在外 */ } }
    return { ok: false, err: e && e.message };
  }
}

/** 关闭订单：只释放锁定，不动 stock。`inTx` 同上。 */
function releaseStock(items, inTx) {
  ensureSchema();
  const d = ADB().open();
  const now = new Date().toISOString().replace('T', ' ').slice(0, 19);
  try {
    if (!inTx) d.exec('BEGIN IMMEDIATE');
    for (const it of (items || [])) {
      const id = Number(it.content_id) || 0;
      const qty = Math.max(1, Math.floor(Number(it.qty) || 1));
      if (!id) continue;
      d.prepare('UPDATE product_stock SET reserved = MAX(0, reserved - ?), updated_at = ? WHERE content_id = ?')
        .run(qty, now, id);
    }
    if (!inTx) d.exec('COMMIT');
    return { ok: true };
  } catch (e) {
    if (!inTx) { try { d.exec('ROLLBACK'); } catch (e2) { /* 已在外 */ } }
    return { ok: false, err: e && e.message };
  }
}

/* ── 金额工具（只在这里算钱）─────────────────────────────────────────── */

/** "88.5" / "¥88.5" / 88.5 → 8850 分 */
function yuanToFen(v) {
  const s = String(v == null ? '' : v).replace(/[^\d.\-]/g, '');
  if (!s) return 0;
  const n = parseFloat(s);
  if (!Number.isFinite(n)) return 0;
  return Math.round(n * 100);
}

/** 8850 分 → "88.50" */
function fenToYuan(fen) {
  const n = Number(fen) || 0;
  return (n / 100).toFixed(2);
}

/* ── 订单 ─────────────────────────────────────────────────────────────── */

const now = () => new Date().toISOString().replace('T', ' ').slice(0, 19);

/**
 * 下单。
 *
 * @param {{items:[{content_id,qty,price,title,sku,spec,kind}], ship:{...}, coupon, remark, user_id, ip, ua}} o
 * @returns {{ok, order_no, order_id, short?, err?}}
 *
 * ★ 顺序很重要：先算钱 → 抢库存 → 写订单。任何一步失败都回滚库存。
 *   反过来（先写订单再抢库存）会出现"有订单但没货"的记录，客户投诉时查不清。
 */
function createOrder(o) {
  ensureSchema();
  const opt = o || {};
  const items = (opt.items || []).filter(x => x && Number(x.content_id) && Number(x.qty) > 0);
  if (!items.length) return { ok: false, err: '购物车是空的' };

  const d = ADB().open();
  /* ① 算钱：全部用分 */
  let goods = 0;
  const rows = items.map(x => {
    const price = Math.max(0, Math.floor(Number(x.price) || 0));
    const qty = Math.max(1, Math.floor(Number(x.qty) || 1));
    const sub = price * qty;
    goods += sub;
    return {
      content_id: Number(x.content_id), title: String(x.title || '').slice(0, 200),
      sku: String(x.sku || '').slice(0, 60), spec: String(x.spec || '').slice(0, 200),
      price, qty, subtotal: sub, kind: String(x.kind || 'goods'),
    };
  });
  const ship = Math.max(0, Math.floor(Number(opt.amount_ship) || 0));
  /* 优惠：由 coupons 模块算好传进来（这里只校验不超过商品小计） */
  const discount = Math.min(goods, Math.max(0, Math.floor(Number(opt.amount_discount) || 0)));
  const total = Math.max(0, goods + ship - discount);

  /* ② 抢库存 —— 失败立刻回，不写订单 */
  const r = reserve(rows);
  if (!r.ok) {
    return { ok: false, err: '库存不足', short: r.short || [], err2: r.err };
  }

  /* ③ 写订单 + 订单项（一个事务，缺一条就是脏数据） */
  try {
    d.exec('BEGIN IMMEDIATE');
    const no = orderNo();
    const sh = opt.ship || {};
    const info = d.prepare(`INSERT INTO orders
      (order_no,user_id,status,currency,amount_goods,amount_ship,amount_discount,amount_total,
       coupon_code,ship_name,ship_tel,ship_province,ship_city,ship_district,ship_addr,
       invoice_kind,invoice_title,invoice_tax_no,remark,ip,ua,created_at)
      VALUES (?,?,'pending',?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(
      no, Number(opt.user_id) || 0, String(opt.currency || 'CNY'),
      goods, ship, discount, total,
      String(opt.coupon_code || '').slice(0, 40),
      String(sh.name || '').slice(0, 40), String(sh.tel || '').slice(0, 30),
      String(sh.province || '').slice(0, 30), String(sh.city || '').slice(0, 30),
      String(sh.district || '').slice(0, 30), String(sh.addr || '').slice(0, 200),
      String(opt.invoice_kind || 'none').slice(0, 10),
      String(opt.invoice_title || '').slice(0, 80), String(opt.invoice_tax_no || '').slice(0, 30),
      String(opt.remark || '').slice(0, 500),
      String(opt.ip || '').slice(0, 60), String(opt.ua || '').slice(0, 300), now(),
    );
    const orderId = Number(info.lastInsertRowid);
    const ins = d.prepare(`INSERT INTO order_items
      (order_id,content_id,title,sku,spec,price,qty,subtotal,kind) VALUES (?,?,?,?,?,?,?,?,?)`);
    for (const x of rows) ins.run(orderId, x.content_id, x.title, x.sku, x.spec, x.price, x.qty, x.subtotal, x.kind);
    d.exec('COMMIT');
    return { ok: true, order_id: orderId, order_no: no, amount_total: total };
  } catch (e) {
    try { d.exec('ROLLBACK'); } catch (e2) { /* 已在外 */ }
    /* ★ 订单没写成，库存必须还回去 —— 不然这件货永远卡在"已锁定但没人买" */
    releaseStock(rows);
    return { ok: false, err: '下单失败：' + (e && e.message) };
  }
}

function byNo(orderNoStr) {
  ensureSchema();
  try {
    const o = ADB().open().prepare('SELECT * FROM orders WHERE order_no=?').get(String(orderNoStr));
    if (!o) return null;
    o.items = ADB().open().prepare('SELECT * FROM order_items WHERE order_id=? ORDER BY id').all(o.id);
    o.payments = ADB().open().prepare('SELECT * FROM pay_sessions WHERE order_id=? ORDER BY id').all(o.id);
    o.refunds = ADB().open().prepare('SELECT * FROM refunds WHERE order_id=? ORDER BY id').all(o.id);
    return o;
  } catch (e) { return null; }
}

function byId(id) {
  ensureSchema();
  try {
    const o = ADB().open().prepare('SELECT order_no FROM orders WHERE id=?').get(Number(id));
    return o ? byNo(o.order_no) : null;
  } catch (e) { return null; }
}

function listOrders(q) {
  ensureSchema();
  const o = q || {};
  const per = Math.min(100, Math.max(1, Number(o.per) || 20));
  const page = Math.max(1, Number(o.page) || 1);
  const where = ['1=1'];
  const args = [];
  if (o.status && o.status !== 'all') { where.push('status=?'); args.push(String(o.status)); }
  if (o.kw) {
    where.push('(order_no LIKE ? OR ship_name LIKE ? OR ship_tel LIKE ?)');
    const k = '%' + String(o.kw).trim() + '%';
    args.push(k, k, k);
  }
  if (o.user_id) { where.push('user_id=?'); args.push(Number(o.user_id)); }
  const W = where.join(' AND ');
  const d = ADB().open();
  const total = d.prepare('SELECT COUNT(*) c FROM orders WHERE ' + W).get(...args).c;
  const rows = d.prepare('SELECT * FROM orders WHERE ' + W + ' ORDER BY id DESC LIMIT ? OFFSET ?')
    .all(...args, per, (page - 1) * per);
  return { rows, total, page, per, pages: Math.max(1, Math.ceil(total / per)) };
}

/**
 * 改订单状态。
 *
 * ★★★ 这里是"付了钱没减库存"的唯一防线：
 *   pending → paid 这一个跃迁必须在**一个事务**里同时做完四件事：
 *     ① 改 status ② 减 stock ③ 减 reserved ④ 写 paid_at
 *   缺一项就会出现"钱收了、库存没动"（越卖越多）或"库存动了、状态没改"（重复收钱）。
 */
function setStatus(orderId, to, extra) {
  ensureSchema();
  const id = Number(orderId) || 0;
  if (!id) return { ok: false, err: '订单 id 不能空' };
  const d = ADB().open();
  const cur = d.prepare('SELECT * FROM orders WHERE id=?').get(id);
  if (!cur) return { ok: false, err: '没有这个订单' };
  if (cur.status === to) return { ok: true, noop: 1 };
  if (!canGo(cur.status, to)) {
    return { ok: false, err: '「' + (STATUS[cur.status] || {}).label + '」不能直接变成「' + (STATUS[to] || {}).label + '」' };
  }
  const ex = extra || {};
  const t = now();

  try {
    d.exec('BEGIN IMMEDIATE');
    /* 条件更新：只有当前状态还是 cur.status 才改（防并发：两个人同时点发货） */
    const sets = ['status=?'];
    const args = [to];
    if (to === 'paid') { sets.push('paid_at=?', 'amount_paid=?', 'channel=?'); args.push(t, Number(ex.amount_paid) || cur.amount_total, String(ex.channel || cur.channel || '')); }
    if (to === 'closed') { sets.push('closed_at=?'); args.push(t); }
    if (to === 'shipped') { sets.push('shipped_at=?', 'ship_status=?'); args.push(t, 'shipped'); }
    if (ex.ship_company !== undefined) { sets.push('ship_company=?'); args.push(String(ex.ship_company).slice(0, 40)); }
    if (ex.ship_no !== undefined) { sets.push('ship_no=?'); args.push(String(ex.ship_no).slice(0, 60)); }
    if (to === 'refunded') { sets.push('amount_refunded=?'); args.push(Number(ex.amount_refunded) || cur.amount_total); }
    args.push(id, cur.status);

    const r = d.prepare('UPDATE orders SET ' + sets.join(',') + ' WHERE id=? AND status=?').run(...args);
    if (!r.changes) { d.exec('ROLLBACK'); return { ok: false, err: '订单状态已被改动，请刷新' }; }

    const items = d.prepare('SELECT content_id,qty FROM order_items WHERE order_id=?').all(id);

    /* ★ 传 true：已经在上面 BEGIN IMMEDIATE 里了，内层不能再开事务 */
    if (to === 'paid') commitStock(items, true);
    if (to === 'closed' && cur.status === 'pending') releaseStock(items, true);
    /* 退款：默认不回滚库存（客户可能已经拆封）；要回滚由调用方显式加库存 */

    d.exec('COMMIT');
    return { ok: true };
  } catch (e) {
    try { d.exec('ROLLBACK'); } catch (e2) { /* 已在外 */ }
    return { ok: false, err: e && e.message };
  }
}

module.exports = {
  ensureSchema, STATUS, canGo,
  orderNo, yuanToFen, fenToYuan,
  stockOf, setStock, reserve, commitStock, releaseStock,
  createOrder, byNo, byId, listOrders, setStatus,
};

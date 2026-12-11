'use strict';


const ADB = () => require('./admin-db');

let _ready = false;

function ensureSchema() {
  if (_ready) return;
  const d = ADB().open();
  d.exec(`
    CREATE TABLE IF NOT EXISTS product_stock (
      content_id  INTEGER PRIMARY KEY,
      stock       INTEGER NOT NULL DEFAULT 0,
      reserved    INTEGER NOT NULL DEFAULT 0,
      updated_at  TEXT
    );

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



function orderNo() {
  
  const d = new Date(Date.now() + 8 * 3600 * 1000);
  const ymd = d.toISOString().slice(0, 10).replace(/-/g, '');
  const rnd = String(Math.floor(Math.random() * 900000) + 100000);
  return ymd + '-' + rnd;
}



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
      
      const has = d.prepare('SELECT content_id FROM product_stock WHERE content_id=?').get(id);
      if (!has) continue;

      
      const r = d.prepare(`UPDATE product_stock SET reserved = reserved + ?, updated_at = ?
        WHERE content_id = ? AND stock - reserved >= ?`).run(qty, now, id, qty);
      if (!r.changes) { short.push(id); break; }
    }
    if (short.length) { d.exec('ROLLBACK'); return { ok: false, short }; }
    d.exec('COMMIT');
    return { ok: true };
  } catch (e) {
    try { d.exec('ROLLBACK'); } catch (e2) {  }
    return { ok: false, short: [], err: e && e.message };
  }
}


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
      
      d.prepare(`UPDATE product_stock SET
        stock = MAX(0, stock - ?),
        reserved = MAX(0, reserved - ?),
        updated_at = ? WHERE content_id = ?`).run(qty, qty, now, id);
    }
    if (!inTx) d.exec('COMMIT');
    return { ok: true };
  } catch (e) {
    if (!inTx) { try { d.exec('ROLLBACK'); } catch (e2) {  } }
    return { ok: false, err: e && e.message };
  }
}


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
    if (!inTx) { try { d.exec('ROLLBACK'); } catch (e2) {  } }
    return { ok: false, err: e && e.message };
  }
}




function yuanToFen(v) {
  const s = String(v == null ? '' : v).replace(/[^\d.\-]/g, '');
  if (!s) return 0;
  const n = parseFloat(s);
  if (!Number.isFinite(n)) return 0;
  return Math.round(n * 100);
}


function fenToYuan(fen) {
  const n = Number(fen) || 0;
  return (n / 100).toFixed(2);
}



const now = () => new Date().toISOString().replace('T', ' ').slice(0, 19);


function createOrder(o) {
  ensureSchema();
  const opt = o || {};
  const items = (opt.items || []).filter(x => x && Number(x.content_id) && Number(x.qty) > 0);
  if (!items.length) return { ok: false, err: '购物车是空的' };

  const d = ADB().open();
  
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
  
  const discount = Math.min(goods, Math.max(0, Math.floor(Number(opt.amount_discount) || 0)));
  const total = Math.max(0, goods + ship - discount);

  
  const r = reserve(rows);
  if (!r.ok) {
    return { ok: false, err: '库存不足', short: r.short || [], err2: r.err };
  }

  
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
    try { d.exec('ROLLBACK'); } catch (e2) {  }
    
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

    
    if (to === 'paid') commitStock(items, true);
    if (to === 'closed' && cur.status === 'pending') releaseStock(items, true);
    

    d.exec('COMMIT');
    return { ok: true };
  } catch (e) {
    try { d.exec('ROLLBACK'); } catch (e2) {  }
    return { ok: false, err: e && e.message };
  }
}

module.exports = {
  ensureSchema, STATUS, canGo,
  orderNo, yuanToFen, fenToYuan,
  stockOf, setStock, reserve, commitStock, releaseStock,
  createOrder, byNo, byId, listOrders, setStatus,
};

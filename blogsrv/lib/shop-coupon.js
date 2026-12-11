'use strict';


const ADB = () => require('./admin-db');
const S = require('./shop');

let _ready = false;

function ensureSchema() {
  if (_ready) return;
  const d = ADB().open();
  d.exec(`
    CREATE TABLE IF NOT EXISTS coupons (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      code        TEXT NOT NULL UNIQUE,
      kind        TEXT NOT NULL DEFAULT 'fixed',
      value       INTEGER NOT NULL DEFAULT 0,
      min_amount  INTEGER DEFAULT 0,
      total       INTEGER DEFAULT 0,
      used        INTEGER DEFAULT 0,
      per_user    INTEGER DEFAULT 1,
      scope       TEXT DEFAULT 'all',
      starts_at   TEXT DEFAULT '', ends_at TEXT DEFAULT '',
      enabled     INTEGER DEFAULT 1,
      created_at  TEXT
    );
    CREATE TABLE IF NOT EXISTS coupon_uses (
      id         INTEGER PRIMARY KEY AUTOINCREMENT,
      coupon_id  INTEGER NOT NULL,
      order_id   INTEGER NOT NULL,
      user_id    INTEGER DEFAULT 0,
      amount     INTEGER DEFAULT 0,
      created_at TEXT
    );
    CREATE INDEX IF NOT EXISTS ix_cu ON coupon_uses(coupon_id, order_id);
  `);
  _ready = true;
}

const now = () => new Date().toISOString().replace('T', ' ').slice(0, 19);




function checkCoupon(code, goodsFen, user) {
  ensureSchema();
  const c = String(code || '').trim().toUpperCase();
  if (!c) return { ok: false, err: '' };                 
  const d = ADB().open();
  const row = d.prepare('SELECT * FROM coupons WHERE code=?').get(c);
  if (!row) return { ok: false, err: '这个优惠码不存在' };
  if (!Number(row.enabled)) return { ok: false, err: '这个优惠码已经停用了' };

  const t = now();
  if (row.starts_at && t < row.starts_at) return { ok: false, err: '还没到使用时间' };
  if (row.ends_at && t > row.ends_at) return { ok: false, err: '这个优惠码过期了' };

  if (Number(row.total) > 0 && Number(row.used) >= Number(row.total)) {
    return { ok: false, err: '这个优惠码已经被领完了' };
  }
  if (Number(row.min_amount) > 0 && goodsFen < Number(row.min_amount)) {
    return { ok: false, err: '满 ¥' + (Number(row.min_amount) / 100).toFixed(0) + ' 才能用（还差 ¥'
      + ((Number(row.min_amount) - goodsFen) / 100).toFixed(2) + '）' };
  }

  
  if (row.scope && row.scope !== 'all') {
    
    if (/^cid:/.test(row.scope)) {
      const allow = row.scope.slice(4).split(',').map(Number).filter(Boolean);
      const hit = (user && user.contentIds || []).some(id => allow.includes(Number(id)));
      if (!hit) return { ok: false, err: '这个码只能用于指定商品' };
    }
  }

  
  const per = Number(row.per_user) || 1;
  const uid = Number((user && user.user_id) || 0);
  if (uid && per > 0) {
    const n = d.prepare('SELECT COUNT(*) c FROM coupon_uses WHERE coupon_id=? AND user_id=?').get(row.id, uid).c;
    if (n >= per) return { ok: false, err: '这个码你用过 ' + n + ' 次了（每人限 ' + per + ' 次）' };
  }

  
  let disc = 0;
  if (row.kind === 'percent') {
    
    disc = Math.round(goodsFen * Math.min(100, Math.max(0, Number(row.value))) / 100);
  } else {
    disc = Math.max(0, Number(row.value));
  }
  
  disc = Math.min(disc, goodsFen);

  return { ok: true, discount: disc, coupon: row };
}


function useCoupon(couponId, orderId, userId, amount) {
  ensureSchema();
  const d = ADB().open();
  try {
    d.prepare('INSERT INTO coupon_uses (coupon_id,order_id,user_id,amount,created_at) VALUES (?,?,?,?,?)')
      .run(Number(couponId), Number(orderId), Number(userId) || 0, Number(amount) || 0, now());
    d.prepare('UPDATE coupons SET used = used + 1 WHERE id=?').run(Number(couponId));
    return { ok: true };
  } catch (e) { return { ok: false, err: e && e.message }; }
}

function listCoupons() {
  ensureSchema();
  try { return ADB().open().prepare('SELECT * FROM coupons ORDER BY id DESC').all(); }
  catch (e) { return []; }
}

function saveCoupon(o) {
  ensureSchema();
  const p = o || {};
  const code = String(p.code || '').trim().toUpperCase();
  if (!code) return { ok: false, err: '优惠码不能空' };
  if (!/^[A-Z0-9_-]{2,30}$/.test(code)) return { ok: false, err: '优惠码只能用字母数字（2~30 位）' };

  const kind = p.kind === 'percent' ? 'percent' : 'fixed';
  
  const value = kind === 'percent'
    ? Math.min(100, Math.max(1, Math.floor(Number(p.value) || 0)))
    : Math.max(0, Math.floor(Number(p.value_fen != null ? p.value_fen : S.yuanToFen(p.value))));

  const d = ADB().open();
  const cols = {
    code, kind, value,
    min_amount: Math.max(0, Math.floor(Number(p.min_amount_fen != null ? p.min_amount_fen : S.yuanToFen(p.min_amount)))),
    total: Math.max(0, Math.floor(Number(p.total) || 0)),
    per_user: Math.max(0, Math.floor(Number(p.per_user) || 1)),
    scope: String(p.scope || 'all').slice(0, 200),
    starts_at: String(p.starts_at || '').slice(0, 19),
    ends_at: String(p.ends_at || '').slice(0, 19),
    enabled: p.enabled === 0 || p.enabled === false ? 0 : 1,
  };
  try {
    const ex = d.prepare('SELECT id FROM coupons WHERE code=?').get(code);
    if (ex) {
      d.prepare(`UPDATE coupons SET kind=?,value=?,min_amount=?,total=?,per_user=?,scope=?,starts_at=?,ends_at=?,enabled=? WHERE id=?`)
        .run(cols.kind, cols.value, cols.min_amount, cols.total, cols.per_user, cols.scope,
          cols.starts_at, cols.ends_at, cols.enabled, ex.id);
      return { ok: true, id: ex.id };
    }
    const r = d.prepare(`INSERT INTO coupons (code,kind,value,min_amount,total,per_user,scope,starts_at,ends_at,enabled,created_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?)`).run(cols.code, cols.kind, cols.value, cols.min_amount, cols.total,
      cols.per_user, cols.scope, cols.starts_at, cols.ends_at, cols.enabled, now());
    return { ok: true, id: Number(r.lastInsertRowid) };
  } catch (e) { return { ok: false, err: e && e.message }; }
}

function delCoupon(id) {
  ensureSchema();
  try {
    ADB().open().prepare('DELETE FROM coupons WHERE id=?').run(Number(id) || 0);
    return { ok: true };
  } catch (e) { return { ok: false, err: e && e.message }; }
}




function applyRefund(orderId, amountFen, reason, operator) {
  ensureSchema();
  const d = ADB().open();
  const o = d.prepare('SELECT * FROM orders WHERE id=?').get(Number(orderId));
  if (!o) return { ok: false, err: '没有这个订单' };
  if (!['paid', 'shipped', 'done', 'refunding'].includes(o.status)) {
    return { ok: false, err: '「' + ((S.STATUS[o.status] || {}).label) + '」的订单不能退款' };
  }

  const paid = Number(o.amount_paid) || 0;
  const refunded = Number(o.amount_refunded) || 0;
  const left = Math.max(0, paid - refunded);
  if (left <= 0) return { ok: false, err: '这单已经退完了' };

  let amt = Math.floor(Number(amountFen) || 0);
  if (amt <= 0) return { ok: false, err: '退款金额要大于 0' };
  
  if (amt > left) amt = left;

  try {
    d.prepare('INSERT INTO refunds (order_id,session_id,amount,reason,status,operator,created_at) VALUES (?,?,?,?,?,?,?)')
      .run(Number(orderId), 0, amt, String(reason || '').slice(0, 300), 'pending', Number(operator) || 0, now());
    
    if (o.status !== 'refunding') {
      const r = S.setStatus(Number(orderId), 'refunding');
      if (!r.ok && !r.noop) {  }
    }
    return { ok: true, amount: amt, left: left - amt };
  } catch (e) { return { ok: false, err: e && e.message }; }
}


function settleRefund(orderId, refundChannelNo, note) {
  ensureSchema();
  const d = ADB().open();
  const o = d.prepare('SELECT * FROM orders WHERE id=?').get(Number(orderId));
  if (!o) return { ok: false, err: '没有这个订单' };

  const pending = d.prepare("SELECT * FROM refunds WHERE order_id=? AND status='pending'").all(o.id);
  if (!pending.length) return { ok: false, err: '没有待处理的退款' };

  const total = pending.reduce((s, r) => s + Number(r.amount || 0), 0);
  try {
    d.exec('BEGIN IMMEDIATE');
    for (const r of pending) {
      d.prepare("UPDATE refunds SET status='done', channel_refund_no=?, done_at=? WHERE id=?")
        .run(String(refundChannelNo || '').slice(0, 80), now(), r.id);
    }
    const newRefunded = (Number(o.amount_refunded) || 0) + total;
    d.prepare('UPDATE orders SET amount_refunded=? WHERE id=?').run(newRefunded, o.id);
    d.exec('COMMIT');

    
    const full = newRefunded >= (Number(o.amount_paid) || 0);
    if (full) S.setStatus(o.id, 'refunded', { amount_refunded: newRefunded });
    else if (o.status === 'refunding') {
      
      d.prepare("UPDATE orders SET status='paid' WHERE id=? AND status='refunding'").run(o.id);
    }
    return { ok: true, amount: total, total_refunded: newRefunded, full };
  } catch (e) {
    try { d.exec('ROLLBACK'); } catch (e2) {  }
    return { ok: false, err: e && e.message };
  }
}

function listRefunds(orderId) {
  ensureSchema();
  try { return ADB().open().prepare('SELECT * FROM refunds WHERE order_id=? ORDER BY id DESC').all(Number(orderId)); }
  catch (e) { return []; }
}




function exportCsv(opt) {
  ensureSchema();
  const o = opt || {};
  const d = ADB().open();
  const subject = String(ADB().getOption('corp.company') || ADB().getOption('site.name') || '').trim() || '（未设置）';

  const where = ['1=1'];
  const args = [];
  if (o.from) { where.push('created_at >= ?'); args.push(String(o.from)); }
  if (o.to) { where.push('created_at <= ?'); args.push(String(o.to) + ' 23:59:59'); }
  if (o.status && o.status !== 'all') { where.push('status=?'); args.push(String(o.status)); }

  const rows = d.prepare('SELECT * FROM orders WHERE ' + where.join(' AND ') + ' ORDER BY id DESC').all(...args);

  const head = ['收款主体', '订单号', '状态', '下单时间', '付款时间',
    '商品小计(元)', '运费(元)', '优惠(元)', '应付(元)', '实付(元)', '已退(元)',
    '收货人', '手机', '省', '市', '区', '地址', '快递', '单号', '优惠码', '备注'];
  const lines = [head.join(',')];

  
  const q = v => {
    let s = String(v == null ? '' : v);
    if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
    return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  };
  for (const r of rows) {
    lines.push([
      q(subject), q(r.order_no), q((S.STATUS[r.status] || {}).label || r.status),
      q(r.created_at), q(r.paid_at),
      S.fenToYuan(r.amount_goods), S.fenToYuan(r.amount_ship), S.fenToYuan(r.amount_discount),
      S.fenToYuan(r.amount_total), S.fenToYuan(r.amount_paid), S.fenToYuan(r.amount_refunded),
      q(r.ship_name), q(r.ship_tel), q(r.ship_province), q(r.ship_city), q(r.ship_district), q(r.ship_addr),
      q(r.ship_company), q(r.ship_no), q(r.coupon_code), q(r.remark),
    ].join(','));
  }
  
  return '\uFEFF' + lines.join('\r\n') + '\r\n';
}

module.exports = {
  ensureSchema, checkCoupon, useCoupon, listCoupons, saveCoupon, delCoupon,
  applyRefund, settleRefund, listRefunds, exportCsv,
};

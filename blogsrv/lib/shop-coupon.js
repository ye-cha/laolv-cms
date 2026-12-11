'use strict';
/* ============================================================================
   优惠券与退款（2026-12-03 · B7）
   ----------------------------------------------------------------------------
   ★ 优惠券的三种"看起来一样、算起来不同"：
     · 百分比折扣（9 折 = 减 10%）
     · 固定金额（减 20 元）
     · 自动折扣（不需要码，满足条件自动减）
     三者共用一张表，用 kind 区分。★ 但**金额一律用分**，折扣也算成分。

   ★★ 三条必须守住的边界（每一条都是坑）：
     ① 优惠金额不能超过商品小计 → 否则总价变负，钱倒着走
     ② 用量要在**下单成功之后**才 +1 → 先加后下单失败，券就白白消耗了
     ③ 退款时优惠不退（钱按实付退）→ 客户用了 20 元券，
        退款不能退"原价 - 0"，只能退他真付的那部分

   ★ 退款的一条铁律：**退款金额 ≤ 实付金额 − 已退金额**。
     这条不做，客户能退出一笔比他付的更多的钱。
   ========================================================================== */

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

/* ── 优惠券 ───────────────────────────────────────────────────────────── */

/**
 * 校验一张券能不能用。
 * @returns {{ok, discount?:number, coupon?:object, err?:string}}
 *   ★ err 是**给客户看的话**，不是给开发看的："满 199 才能用" 而不是 "MIN_AMOUNT"
 */
function checkCoupon(code, goodsFen, user) {
  ensureSchema();
  const c = String(code || '').trim().toUpperCase();
  if (!c) return { ok: false, err: '' };                 // 没填券不算错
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

  /* 适用范围：all / cat:<id> / cid:<id>,<id> —— 简化成"含某个关键词即算命中" */
  if (row.scope && row.scope !== 'all') {
    /* 这一层先只做"全部商品"与"指定商品"两种；分类级优惠留到有真实需求再加 */
    if (/^cid:/.test(row.scope)) {
      const allow = row.scope.slice(4).split(',').map(Number).filter(Boolean);
      const hit = (user && user.contentIds || []).some(id => allow.includes(Number(id)));
      if (!hit) return { ok: false, err: '这个码只能用于指定商品' };
    }
  }

  /* 每人限用 */
  const per = Number(row.per_user) || 1;
  const uid = Number((user && user.user_id) || 0);
  if (uid && per > 0) {
    const n = d.prepare('SELECT COUNT(*) c FROM coupon_uses WHERE coupon_id=? AND user_id=?').get(row.id, uid).c;
    if (n >= per) return { ok: false, err: '这个码你用过 ' + n + ' 次了（每人限 ' + per + ' 次）' };
  }

  /* 算折扣 */
  let disc = 0;
  if (row.kind === 'percent') {
    /* value = 折扣百分比：10 表示减 10% */
    disc = Math.round(goodsFen * Math.min(100, Math.max(0, Number(row.value))) / 100);
  } else {
    disc = Math.max(0, Number(row.value));
  }
  /* ★ 边界①：不能超过商品小计 */
  disc = Math.min(disc, goodsFen);

  return { ok: true, discount: disc, coupon: row };
}

/** 记录一次使用（下单成功后调） */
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
  /* ★ 百分比存 10 表示减 10%，固定额存分 */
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

/* ── 退款 ─────────────────────────────────────────────────────────────── */

/**
 * 申请退款。
 *
 * ★★★ 三条硬约束：
 *   ① 只能退 **实付 − 已退** 的额度。多一分都不行。
 *   ② `paid` / `shipped` / `done` 才能退；`pending` 没付过钱没什么可退。
 *   ③ 退款是**两级确认**：先 refunding（申请），渠道真的退成功了才 refunded。
 *      直接改 refunded 等于"我们自己宣布钱退了"，账上没退 —— 客户会来投诉。
 */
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
  /* ★ 边界②：不许超过可退额度 */
  if (amt > left) amt = left;

  try {
    d.prepare('INSERT INTO refunds (order_id,session_id,amount,reason,status,operator,created_at) VALUES (?,?,?,?,?,?,?)')
      .run(Number(orderId), 0, amt, String(reason || '').slice(0, 300), 'pending', Number(operator) || 0, now());
    /* 状态进 refunding（还没真退） */
    if (o.status !== 'refunding') {
      const r = S.setStatus(Number(orderId), 'refunding');
      if (!r.ok && !r.noop) { /* 状态机不允许时照样记账，人工处理 */ }
    }
    return { ok: true, amount: amt, left: left - amt };
  } catch (e) { return { ok: false, err: e && e.message }; }
}

/**
 * 确认退款完成（渠道真退了，或线下退的）。
 * ★ 这里才把 amount_refunded 加上去 —— 申请时不加。
 *   先加的话，客户看到"已退 0 元但额度用完了"，会以为钱丢了。
 */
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

    /* 全额退完 → refunded；部分退 → 回到原来的状态（钱退了但单还在，可以再退） */
    const full = newRefunded >= (Number(o.amount_paid) || 0);
    if (full) S.setStatus(o.id, 'refunded', { amount_refunded: newRefunded });
    else if (o.status === 'refunding') {
      /* 部分退：回到 paid（还能继续发/继续退） */
      d.prepare("UPDATE orders SET status='paid' WHERE id=? AND status='refunding'").run(o.id);
    }
    return { ok: true, amount: total, total_refunded: newRefunded, full };
  } catch (e) {
    try { d.exec('ROLLBACK'); } catch (e2) { /* 已在外 */ }
    return { ok: false, err: e && e.message };
  }
}

function listRefunds(orderId) {
  ensureSchema();
  try { return ADB().open().prepare('SELECT * FROM refunds WHERE order_id=? ORDER BY id DESC').all(Number(orderId)); }
  catch (e) { return []; }
}

/* ── 导出对账（★ 必须带"收款主体"，见合规闸门 ⑤）────────────────────── */

/**
 * 订单导出 CSV。
 * ★★ 表头第一列就是「收款主体」：这份表要能拿去对账、报税、应对纠纷。
 *   没有"钱收到谁的账上"，它在审计面前没有说服力。
 */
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

  /* ★ 单元格转义（2026-12-12 修）。
     原来只处理 `"` `,` `\n`，漏了两件事：
       ① **公式注入**：收货人/备注/地址都是**买家自己填的**，一个
          `=cmd|'/c calc'!A1` 就能在会计打开导出的那台机器上执行命令。
          Excel 对 `= + - @ Tab CR` 开头的单元格一律当公式。
          ★ 与 lib/subscribe.js 的 csv() 同一口径 —— 两份导出各写一套，
            迟早有一份漏掉（这次就是漏在这份）。
       ② 单独一个 `\r` 也会让整行错位（老式 Mac 换行、粘贴带入）。 */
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
  /* ★ UTF-8 BOM：不加的话 Excel 打开是乱码，客户会以为导出坏了 */
  return '\uFEFF' + lines.join('\r\n') + '\r\n';
}

module.exports = {
  ensureSchema, checkCoupon, useCoupon, listCoupons, saveCoupon, delCoupon,
  applyRefund, settleRefund, listRefunds, exportCsv,
};

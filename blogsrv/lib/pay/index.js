'use strict';
/* ============================================================================
   支付适配器注册表（2026-12-03 · B6）
   ----------------------------------------------------------------------------
   ★★★ 与 Halo 的实质差别在这里：
     Halo 的四个渠道写在闭源付费版里，客户改不了也加不了。
     我们把渠道做成**一个文件 + 一条注册**：加第五个（银联/Stripe 分账）
     不用改内核，不用等发版。

   ★★★ 一条红线（文档 4.6.3）：**适配器不许有 split / 分账 / 代收 能力。**
     我们的钱从买家直接到部署方的商户号。一旦某个渠道开始"替别人收钱再分"，
     那就是二清（无证经营支付业务）。所以契约只有五个方法：
       ready / create / notify / ack / query
     没有第六个。tools/check-shop-tenant.js 会扫这些禁用词。

   ★★ 每个渠道的 `ready()` 必须**具体说缺什么**：
     "缺商户号 mchid" 而不是"配置错误"。客户拿着"签名错误"四个字
     只能来问我们；拿到"缺商户号"，他自己就知道去后台填。
     ★ 但**不解释怎么去申请** —— 资质是部署方的事（文档 4.6.5）。
   ========================================================================== */

const fs = require('fs');
const path = require('path');
/* ★ 本文件在 lib/pay/ 下：同级是 lib/ 的东西，要写 ../（2026-12-03 踩） */
const ADB = () => require('../admin-db');

/* ★ __dirname 已经是 lib/pay，再拼 'pay' 会得到 lib/pay/pay/channels（2026-12-03 踩） */
const DIR = path.join(__dirname, 'channels');

/* ── 渠道清单（发版产物，写死在代码里；客户改的是配置不是清单）───────── */
const ORDER = [
  'wechat-native',   // 微信扫码（PC）
  'wechat-jsapi',    // 微信内打开（要 openid）
  'alipay-page',     // 支付宝电脑网站
  'alipay-wap',      // 支付宝手机网站
  'cod',             // 货到付款（不走渠道，但结账时是一个"选项"）
];

let _cache = null;

function load(force) {
  if (_cache && !force) return _cache;
  const out = [];
  for (const k of ORDER) {
    const f = path.join(DIR, k + '.js');
    if (!fs.existsSync(f)) continue;
    try {
      const m = require(f);
      if (!m || m.key !== k) {
        console.error('[pay] 适配器 ' + k + ' 的 key 与文件名不一致，已跳过');
        continue;
      }
      /* ★ 契约校验：有分账能力的渠道一律拒绝加载（合规） */
      if (typeof m.split === 'function' || typeof m.profit_sharing === 'function') {
        console.error('[pay] 适配器 ' + k + ' 带分账能力，已拒绝加载（二清风险）');
        continue;
      }
      out.push(m);
    } catch (e) {
      console.error('[pay] 适配器 ' + k + ' 加载失败：' + (e && e.message));
    }
  }
  _cache = out;
  return out;
}

/* ── 配置读写 ─────────────────────────────────────────────────────────── */

const cfgKey = k => 'pay.' + k;

function cfg(channel) {
  const out = {};
  try { out.enabled = String(ADB().getOption(cfgKey(channel) + '.on') || '') === '1'; } catch (e) { out.enabled = false; }
  const m = load().find(x => x.key === channel);
  for (const f of ((m && m.fields) || [])) {
    try { out[f.k] = String(ADB().getOption(cfgKey(channel) + '.' + f.k) || ''); } catch (e) { out[f.k] = ''; }
  }
  return out;
}

function saveCfg(channel, vals) {
  const m = load().find(x => x.key === channel);
  if (!m) return { ok: false, err: '没有这个渠道' };
  const allow = new Set((m.fields || []).map(f => f.k));
  try {
    for (const [k, v] of Object.entries(vals || {})) {
      if (!allow.has(k)) continue;
      ADB().setOption(cfgKey(channel) + '.' + k, String(v).slice(0, 2000));
    }
    if (vals && vals.on !== undefined) ADB().setOption(cfgKey(channel) + '.on', vals.on ? '1' : '0');
    return { ok: true };
  } catch (e) { return { ok: false, err: e && e.message }; }
}

/** 某个渠道现在能不能用（技术层面），附带缺什么 */
function status(channel) {
  const m = load().find(x => x.key === channel);
  if (!m) return { ok: false, miss: ['没有这个渠道'], channel };
  const c = cfg(channel);
  let r;
  try { r = m.ready(c) || { ok: true, miss: [] }; }
  catch (e) { r = { ok: false, miss: ['检查配置时出错：' + (e && e.message)] }; }
  return { ...r, channel, enabled: !!c.enabled, label: m.label };
}

/** 全部渠道的状态（后台支付设置页用） */
function allStatus() {
  return load().map(m => {
    const s = status(m.key);
    return { ...s, key: m.key, label: m.label, scene: m.scene || '', fields: m.fields || [] };
  });
}

/** 结账页可选的支付方式：已启用 且 技术就绪 */
function available() {
  return load().filter(m => {
    const s = status(m.key);
    return s.enabled && s.ok;
  });
}

/* ── 下单/回调统一入口 ────────────────────────────────────────────────── */

/**
 * 创建支付会话。
 * @returns {{ok, pay_url?, session_id?, err?}}
 */
async function create(order, channel, opts) {
  const m = load().find(x => x.key === channel);
  if (!m) return { ok: false, err: '没有这个支付方式' };
  const st = status(channel);
  if (!st.enabled) return { ok: false, err: '这个支付方式没开' };
  if (!st.ok) return { ok: false, err: '支付配置不完整：' + (st.miss || []).join('、') };

  const SHOP = require('../shop');
  const session = {
    order_id: order.id,
    order_no: order.order_no,
    amount: order.amount_total,
    currency: order.currency || 'CNY',
    subject: '订单 ' + order.order_no,
    out_trade_no: order.order_no + '-' + Date.now().toString(36),
  };

  try {
    const r = await m.create(session, cfg(channel), order, opts || {});
    if (!r || !r.ok) return { ok: false, err: (r && r.err) || '下单失败' };

    /* 落 pay_sessions（一个订单可以多条：换渠道、超时重开） */
    const ADBm = require('../admin-db');
    const d = ADBm.open();
    const now = new Date().toISOString().replace('T', ' ').slice(0, 19);
    const info = d.prepare(`INSERT INTO pay_sessions
      (order_id,channel,out_trade_no,amount,status,pay_url,expires_at,raw_create,created_at)
      VALUES (?,?,?,?,'created',?,?,?,?)`).run(
      order.id, channel, session.out_trade_no, session.amount,
      String(r.pay_url || ''), String(r.expires_at || ''), String(r.raw || '').slice(0, 4000), now,
    );
    return { ok: true, pay_url: r.pay_url || '', session_id: Number(info.lastInsertRowid), out_trade_no: session.out_trade_no };
  } catch (e) {
    return { ok: false, err: '下单失败：' + (e && e.message) };
  }
}

/**
 * 处理回调 —— **全流程只有这一个入口**。
 *
 * ★★★ 顺序是死的（每一步漏了都出过事）：
 *   ① 原文先落 pay_events（唯一索引 = 幂等）—— 处理之前先保命
 *   ② 验签（失败也留着原文，方便查是谁在打）
 *   ③ 找 pay_sessions → 找 orders
 *   ④ 订单状态跃迁（内部有事务 + 条件更新）
 *   ⑤ ack 按渠道要求回
 *
 * @returns {{ok, reply?:{status,body,headers}, note?:string}}
 */
async function notify(channel, headers, rawBody) {
  const m = load().find(x => x.key === channel);
  if (!m) return { ok: false, note: '没有这个渠道', reply: { status: 404 } };

  const ADBm = require('../admin-db');
  const d = ADBm.open();
  const now = new Date().toISOString().replace('T', ' ').slice(0, 19);

  /* ① 先落库（用 event_key 做幂等；拿不到就退化成 hash） */
  let ev = null;
  try { ev = await m.notify(headers, rawBody, cfg(channel)); }
  catch (e) { ev = { ok: false, err: e && e.message, eventKey: '' }; }

  let key = String((ev && ev.eventKey) || '').slice(0, 120);
  if (!key) {
    /* 渠道没给唯一标识：用 body 的 hash 兜（同一个 body 重复推送就挡住） */
    key = 'h:' + require('crypto').createHash('sha1').update(String(rawBody || '')).digest('hex');
  }

  let isNew = false;
  try {
    const r = d.prepare(`INSERT OR IGNORE INTO pay_events (channel,event_key,headers,body,sig_ok,handled,note,created_at)
      VALUES (?,?,?,?,?,0,?,?)`).run(
      channel, key, JSON.stringify(headers || {}).slice(0, 4000), String(rawBody || '').slice(0, 20000),
      ev && ev.ok ? 1 : 0, String((ev && ev.err) || '').slice(0, 200), now,
    );
    isNew = Number(r.changes) > 0;
  } catch (e) {
    console.error('[pay] 落 pay_events 失败：' + (e && e.message));
  }

  /* ② 幂等：见过就回 ack，不重复记账 */
  if (!isNew) {
    return { ok: true, note: '重复回调（已处理过）', reply: m.ack() };
  }

  /* ③④ 验签通过才处理 */
  if (!ev || !ev.ok) {
    try { d.prepare('UPDATE pay_events SET note=? WHERE channel=? AND event_key=?').run('验签失败:' + ((ev && ev.err) || ''), channel, key); } catch (e) { /* 忽略 */ }
    return { ok: false, note: '验签失败：' + ((ev && ev.err) || '原因不明'), reply: { status: 400 } };
  }

  try {
    const ps = d.prepare('SELECT * FROM pay_sessions WHERE channel=? AND out_trade_no=?').get(channel, ev.outTradeNo);
    if (!ps) {
      d.prepare('UPDATE pay_events SET note=? WHERE channel=? AND event_key=?').run('找不到会话:' + ev.outTradeNo, channel, key);
      return { ok: true, note: '找不到会话（可能已关闭）', reply: m.ack() };
    }

    /* 金额核对：渠道说付了多少，与订单应付款必须一致 */
    if (ev.amount !== undefined && ev.amount !== null && Number(ev.amount) !== Number(ps.amount)) {
      d.prepare('UPDATE pay_events SET note=? WHERE channel=? AND event_key=?')
        .run('金额不符:回调' + ev.amount + '/会话' + ps.amount, channel, key);
      console.error('[pay] 金额不符 channel=' + channel + ' ' + ev.amount + ' vs ' + ps.amount);
      return { ok: false, note: '金额不符', reply: { status: 400 } };
    }

    /* 会话状态跃迁（幂等：已经是 paid 就跳过） */
    if (ps.status !== 'paid') {
      d.prepare("UPDATE pay_sessions SET status='paid', channel_trade_no=?, paid_at=? WHERE id=? AND status<>'paid'")
        .run(String(ev.channelTradeNo || ''), now, ps.id);

      const SHOP = require('../shop');
      const r2 = SHOP.setStatus(ps.order_id, 'paid', { amount_paid: ps.amount, channel });
      if (!r2.ok) {
        /* 订单状态改不动（比如已被关闭）：钱收了但单没了 —— 必须留痕，人工处理 */
        d.prepare('UPDATE pay_events SET note=? WHERE channel=? AND event_key=?')
          .run('订单状态跃迁失败:' + r2.err, channel, key);
        console.error('[pay] 收到款项但订单状态改不动 order_id=' + ps.order_id + '：' + r2.err);
      }
    }
    d.prepare('UPDATE pay_events SET handled=1 WHERE channel=? AND event_key=?').run(channel, key);
    return { ok: true, reply: m.ack() };
  } catch (e) {
    d.prepare('UPDATE pay_events SET note=? WHERE channel=? AND event_key=?').run('处理异常:' + (e && e.message), channel, key);
    return { ok: false, note: '处理失败：' + (e && e.message), reply: { status: 500 } };
  }
}

/** 结账/订单页上的"选择支付方式" */
function renderPicker(order, ctx) {
  const list = available();
  if (!list.length) {
    return `<div class="card"><h2>暂时没有可用的支付方式</h2>
      <p class="muted">请联系商家，或选择货到付款（如果支持）。</p></div>`;
  }
  const items = list.map(m => `<form method="post" action="/pay/create" style="margin-bottom:10px">
  <input type="hidden" name="order_no" value="${escAttr(order.order_no)}">
  <input type="hidden" name="channel" value="${escAttr(m.key)}">
  <button class="btn" style="width:100%" type="submit">${escAttr(m.label)}</button>
</form>`).join('');
  return `<div class="card"><h2>选择支付方式</h2>${items}</div>`;
}

function escAttr(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&#38;', '<': '&#60;', '>': '&#62;', '"': '&#34;', "'": '&#39;' }[c]));
}

module.exports = {
  ORDER, load, cfg, saveCfg, status, allStatus, available,
  create, notify, renderPicker, DIR,
};

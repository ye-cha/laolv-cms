'use strict';


const fs = require('fs');
const path = require('path');

const ADB = () => require('../admin-db');


const DIR = path.join(__dirname, 'channels');


const ORDER = [
  'wechat-native',   
  'wechat-jsapi',    
  'alipay-page',     
  'alipay-wap',      
  'cod',             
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


function status(channel) {
  const m = load().find(x => x.key === channel);
  if (!m) return { ok: false, miss: ['没有这个渠道'], channel };
  const c = cfg(channel);
  let r;
  try { r = m.ready(c) || { ok: true, miss: [] }; }
  catch (e) { r = { ok: false, miss: ['检查配置时出错：' + (e && e.message)] }; }
  return { ...r, channel, enabled: !!c.enabled, label: m.label };
}


function allStatus() {
  return load().map(m => {
    const s = status(m.key);
    return { ...s, key: m.key, label: m.label, scene: m.scene || '', fields: m.fields || [] };
  });
}


function available() {
  return load().filter(m => {
    const s = status(m.key);
    return s.enabled && s.ok;
  });
}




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


async function notify(channel, headers, rawBody) {
  const m = load().find(x => x.key === channel);
  if (!m) return { ok: false, note: '没有这个渠道', reply: { status: 404 } };

  const ADBm = require('../admin-db');
  const d = ADBm.open();
  const now = new Date().toISOString().replace('T', ' ').slice(0, 19);

  
  let ev = null;
  try { ev = await m.notify(headers, rawBody, cfg(channel)); }
  catch (e) { ev = { ok: false, err: e && e.message, eventKey: '' }; }

  let key = String((ev && ev.eventKey) || '').slice(0, 120);
  if (!key) {
    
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

  
  if (!isNew) {
    return { ok: true, note: '重复回调（已处理过）', reply: m.ack() };
  }

  
  if (!ev || !ev.ok) {
    try { d.prepare('UPDATE pay_events SET note=? WHERE channel=? AND event_key=?').run('验签失败:' + ((ev && ev.err) || ''), channel, key); } catch (e) {  }
    return { ok: false, note: '验签失败：' + ((ev && ev.err) || '原因不明'), reply: { status: 400 } };
  }

  try {
    const ps = d.prepare('SELECT * FROM pay_sessions WHERE channel=? AND out_trade_no=?').get(channel, ev.outTradeNo);
    if (!ps) {
      d.prepare('UPDATE pay_events SET note=? WHERE channel=? AND event_key=?').run('找不到会话:' + ev.outTradeNo, channel, key);
      return { ok: true, note: '找不到会话（可能已关闭）', reply: m.ack() };
    }

    
    if (ev.amount !== undefined && ev.amount !== null && Number(ev.amount) !== Number(ps.amount)) {
      d.prepare('UPDATE pay_events SET note=? WHERE channel=? AND event_key=?')
        .run('金额不符:回调' + ev.amount + '/会话' + ps.amount, channel, key);
      console.error('[pay] 金额不符 channel=' + channel + ' ' + ev.amount + ' vs ' + ps.amount);
      return { ok: false, note: '金额不符', reply: { status: 400 } };
    }

    
    if (ps.status !== 'paid') {
      d.prepare("UPDATE pay_sessions SET status='paid', channel_trade_no=?, paid_at=? WHERE id=? AND status<>'paid'")
        .run(String(ev.channelTradeNo || ''), now, ps.id);

      const SHOP = require('../shop');
      const r2 = SHOP.setStatus(ps.order_id, 'paid', { amount_paid: ps.amount, channel });
      if (!r2.ok) {
        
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

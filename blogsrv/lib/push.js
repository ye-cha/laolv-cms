'use strict';


const KINDS = {
  
  wecom: (title, md) => ({ msgtype: 'markdown', markdown: { content: '**' + title + '**\n' + md } }),
  dingtalk: (title, md) => ({ msgtype: 'markdown', markdown: { title, text: '### ' + title + '\n' + md } }),
  feishu: (title, md) => ({ msg_type: 'text', content: { text: title + '\n' + md } }),
  generic: (title, md) => ({ title, text: title + '\n\n' + md }),
};


function isServerChan(url) { return /sctapi\.ftqq\.com|sc\.ftqq\.com/.test(url); }
function isPushPlus(url) { return /pushplus\.plus/.test(url); }

async function sendServerChan(c, title, md) {
  const r = await fetch(c.url, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: 'title=' + encodeURIComponent(title.slice(0, 32)) + '&desp=' + encodeURIComponent(md),
    signal: AbortSignal.timeout(6000),
  });
  let j = null;
  try { j = await r.json(); } catch (e) { j = null; }
  
  if (j && Number(j.code) === 0) return { ok: true, kind: 'serverchan' };
  return { ok: false, err: 'serverchan ' + r.status + ' ' + JSON.stringify(j || {}).slice(0, 120) };
}

async function sendPushPlus(c, title, md) {
  
  let token = '';
  try { token = new URL(c.url).searchParams.get('token') || ''; } catch (e) { token = ''; }
  const r = await fetch('https://www.pushplus.plus/send', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ token, title: title.slice(0, 100), content: md, template: 'markdown' }),
    signal: AbortSignal.timeout(6000),
  });
  let j = null;
  try { j = await r.json(); } catch (e) { j = null; }
  if (j && Number(j.code) === 200) return { ok: true, kind: 'pushplus' };
  return { ok: false, err: 'pushplus ' + r.status + ' ' + JSON.stringify(j || {}).slice(0, 120) };
}


let _wxTok = { v: '', at: 0 };
async function wxToken(c) {
  const now = Date.now();
  if (_wxTok.v && now - _wxTok.at < 6600 * 1000) return _wxTok.v;
  const u = 'https://qyapi.weixin.qq.com/cgi-bin/gettoken?corpid='
    + encodeURIComponent(c.url) + '&corpsecret=' + encodeURIComponent(c.secret);
  const r = await fetch(u, { signal: AbortSignal.timeout(6000) });
  const j = await r.json().catch(() => null);
  if (!j || !j.access_token) throw new Error('gettoken ' + JSON.stringify(j || {}).slice(0, 120));
  _wxTok = { v: j.access_token, at: now };
  return _wxTok.v;
}

async function sendWxApp(c, title, md) {
  const tok = await wxToken(c);
  const r = await fetch('https://qyapi.weixin.qq.com/cgi-bin/message/send?access_token=' + encodeURIComponent(tok), {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      touser: c.touser || '@all',
      msgtype: 'markdown',
      agentid: Number(c.agent) || 0,
      markdown: { content: '**' + title + '**\n' + md },
    }),
    signal: AbortSignal.timeout(6000),
  });
  const j = await r.json().catch(() => null);
  
  if (j && Number(j.errcode) === 0) return { ok: true, kind: 'wxapp' };
  return { ok: false, err: 'wxapp ' + r.status + ' ' + JSON.stringify(j || {}).slice(0, 120) };
}

let goodKind = '';   

function cfg() {
  const get = (k, def) => {
    try { return String(require('./db').opt(k, def) || def); } catch (e) { return def; }
  };
  return {
    url: get('site.push_webhook', '').trim(),
    kind: get('site.push_kind', 'auto').trim().toLowerCase(),
    
    secret: get('site.push_secret', '').trim(),
    agent: get('site.push_agent', '').trim(),
    touser: get('site.push_touser', '@all').trim() || '@all',
    
    adminUid: Number(get('site.push_admin_uid', '1')) || 1,
  };
}


async function webhook(title, md) {
  const c = cfg();
  
  if (!c.url && !(c.secret && c.agent)) return { ok: false, err: 'no-webhook' };
  if (typeof fetch !== 'function') return { ok: false, err: 'no-fetch' };

  
  const byUrl = isServerChan(c.url) ? 'serverchan'
    : isPushPlus(c.url) ? 'pushplus'
      : (c.secret && c.agent) ? 'wxapp' : '';
  const want = (c.kind && c.kind !== 'auto') ? c.kind : byUrl;
  if (want === 'serverchan' || want === 'pushplus' || want === 'wxapp') {
    try {
      const r = want === 'serverchan' ? await sendServerChan(c, title, md)
        : want === 'pushplus' ? await sendPushPlus(c, title, md)
          : await sendWxApp(c, title, md);
      if (r.ok) { goodKind = r.kind; return r; }
      console.error('[push] ' + r.err);
      return r;
    } catch (e) {
      console.error('[push] ' + want + ' 异常：' + (e && e.message));
      return { ok: false, err: want + ' ' + (e && e.message) };
    }
  }

  const order = [];
  if (c.kind !== 'auto' && KINDS[c.kind]) order.push(c.kind);
  if (goodKind && !order.includes(goodKind)) order.push(goodKind);
  for (const k of ['wecom', 'dingtalk', 'feishu', 'generic']) if (!order.includes(k)) order.push(k);

  let lastErr = '';
  for (const k of order) {
    try {
      const r = await fetch(c.url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(KINDS[k](title, md)),
        signal: AbortSignal.timeout(5000),
      });
      if (r.ok) {
        goodKind = k;
        return { ok: true, kind: k };
      }
      
      let body = '';
      try { body = (await r.text()).slice(0, 120); } catch (e) {  }
      lastErr = k + ' ' + r.status + ' ' + body;
    } catch (e) {
      lastErr = k + ' ' + (e && e.message);
    }
  }
  console.error('[push] webhook 全部失败：' + lastErr);
  return { ok: false, err: lastErr };
}


function notify(uid, type, body) {
  try {
    const db = require('./db');
    const d = require('./billing').db();
    d.prepare(`INSERT INTO notifications (user_id,type,comment_id,content_id,body,is_read,created_at)
      VALUES (?,?,0,0,?,0,?)`).run(Number(uid) || 0, String(type || 'sys'), String(body || '').slice(0, 500), new Date().toISOString());
    return true;
  } catch (e) {
    console.error('[push] 站内通知写失败：' + (e && e.message));
    return false;
  }
}




function orderReview(order, site, base) {
  const B = require('./billing');
  const host = String((site && site.subdomain) || order.subdomain || '') + (base ? '.' + base : '');
  const title = '💰 有新的付款待审核';
  const md = [
    '**' + (order.kind === 'corp' ? '企业站' : '茶博客') + '** · ' + B.yuan(order.amount),
    '站点：' + host + (site && site.title ? '（' + site.title + '）' : ''),
    '单号：' + order.order_no,
    order.payer_name ? '付款人：' + order.payer_name : '',
    order.pay_note ? '备注：' + order.pay_note : '',
    '',
    '去审核 → https://' + (base || 'chake.org') + '/admin/orders',
  ].filter(Boolean).join('\n');

  
  try { notify(cfg().adminUid, 'order_review', title + '：' + host + ' ' + B.yuan(order.amount) + '（' + order.order_no + '）'); } catch (e) {  }

  
  webhook(title, md).catch(() => {});
  return true;
}


function orderResult(order, site, base, ok, note) {
  const B = require('./billing');
  const host = String((site && site.subdomain) || order.subdomain || '') + (base ? '.' + base : '');
  if (ok) {
    notify(order.user_id, 'order_ok',
      '你的' + (order.kind === 'corp' ? '企业站' : '茶博客') + ' ' + host + ' 已开通，有效期到 '
      + String(order.ends_at || '').slice(0, 10) + '。');
    webhook('✅ 已开通', '**' + host + '** · ' + B.yuan(order.amount) + '\n到期：'
      + String(order.ends_at || '').slice(0, 10)).catch(() => {});
  } else {
    notify(order.user_id, 'order_no',
      '你的付款凭证没通过审核：' + (note || '看不清') + '。可以重新传一张。');
    webhook('⚠️ 已驳回', '**' + host + '** · ' + B.yuan(order.amount) + '\n原因：' + (note || '凭证不清')).catch(() => {});
  }
  return true;
}


async function test() {
  const t = new Date().toLocaleString('zh-CN', { hour12: false });
  return webhook('🔔 茶客推送测试', '如果你在群里看到这条，说明订单通知已经通了。\n时间：' + t);
}

module.exports = { webhook, notify, orderReview, orderResult, test, cfg };

'use strict';
/* ============================================================================
   支付适配器 · 支付宝电脑网站（alipay-page）
   ----------------------------------------------------------------------------
   ★ 与微信的差别（写代码时最容易搞错的地方）：
     · 支付宝电脑网站支付**不用异步下单接口**，是"拼一个 form，让浏览器自己 POST 过去"
     · 签名是 RSA2（SHA256withRSA），但签名串是**参数排序后拼 URL query**（不是 JSON）
     · 回调是**表单 POST**（application/x-www-form-urlencoded），不是 JSON
     · 应答必须是纯文本 `success`（不是 200 + JSON，也不是 204）
       ★ 回了别的，支付宝会一直重发，一天几百次把日志刷满。
   ★ 验签要用**支付宝公钥**（不是商户私钥，也不是应用公钥）。
     这三个概念混了就是"验签失败"，而支付宝不会告诉你混了哪个。
   ========================================================================== */

const crypto = require('crypto');

const GATEWAY = 'https://openapi.alipay.com/gateway.do';

/** 参数排序 + 剔除 sign/空值 → 待签名串 */
function signStr(params) {
  return Object.keys(params)
    .filter(k => k !== 'sign' && k !== 'sign_type' && params[k] !== '' && params[k] != null)
    .sort()
    .map(k => k + '=' + params[k])
    .join('&');
}

function rsa2Sign(privateKeyPem, str) {
  let k = String(privateKeyPem || '').trim().replace(/\\n/g, '\n');
  if (!/BEGIN/.test(k)) {
    k = '-----BEGIN PRIVATE KEY-----\n' + k.replace(/\s+/g, '').replace(/(.{64})/g, '$1\n') + '\n-----END PRIVATE KEY-----';
  }
  return crypto.createSign('RSA-SHA256').update(str, 'utf8').sign(k, 'base64');
}

function rsa2Verify(publicKeyPem, str, sign) {
  let k = String(publicKeyPem || '').trim().replace(/\\n/g, '\n');
  if (!/BEGIN/.test(k)) {
    k = '-----BEGIN PUBLIC KEY-----\n' + k.replace(/\s+/g, '').replace(/(.{64})/g, '$1\n') + '\n-----END PUBLIC KEY-----';
  }
  try {
    return crypto.createVerify('RSA-SHA256').update(str, 'utf8').verify(k, String(sign || ''), 'base64');
  } catch (e) { return false; }
}

function ymdhms() {
  const d = new Date(Date.now() + 8 * 3600 * 1000);
  return d.toISOString().replace('T', ' ').slice(0, 19);
}

function common(cfg, method, biz) {
  /* ★ 这些参数缺一个就报 ISV_MISSING_PARAMETER，而错误信息只说"缺参数"，不说缺哪个 */
  return {
    app_id: cfg.appid,
    method,
    format: 'JSON',
    charset: 'utf-8',
    sign_type: 'RSA2',
    timestamp: ymdhms(),
    version: '1.0',
    notify_url: cfg.notifyUrl,
    biz_content: JSON.stringify(biz),
  };
}

/* ── 电脑网站支付 ─────────────────────────────────────────────────────── */

const page = {
  key: 'alipay-page',
  label: '支付宝',
  scene: 'pc',
  currency: ['CNY'],

  fields: [
    { k: 'appid', label: 'AppID', ph: '2021…', hint: '支付宝开放平台的网页应用 AppID' },
    { k: 'privateKey', label: '应用私钥', type: 'textarea', hint: '应用私钥（不是支付宝公钥）' },
    { k: 'publicKey', label: '支付宝公钥', type: 'textarea', hint: '用于验签回调，在开放平台下载' },
    { k: 'notifyUrl', label: '回调地址', ph: 'https://你的域名/pay/notify/alipay-page' },
    { k: 'gateway', label: '网关', ph: '默认 https://openapi.alipay.com/gateway.do', hint: '用沙箱就填沙箱网关' },
  ],

  ready(cfg) {
    const miss = [];
    if (!String(cfg.appid || '').trim()) miss.push('AppID');
    if (!String(cfg.privateKey || '').trim()) miss.push('应用私钥');
    if (!String(cfg.publicKey || '').trim()) miss.push('支付宝公钥');
    if (!String(cfg.notifyUrl || '').trim()) miss.push('回调地址');
    else if (!/^https:\/\//i.test(String(cfg.notifyUrl).trim())) miss.push('回调地址（必须 https）');
    if (String(cfg.privateKey || '').trim()) {
      try {
        let k = String(cfg.privateKey).trim().replace(/\\n/g, '\n');
        if (!/BEGIN/.test(k)) k = '-----BEGIN PRIVATE KEY-----\n' + k.replace(/\s+/g, '') + '\n-----END PRIVATE KEY-----';
        crypto.createPrivateKey(k);
      } catch (e) { miss.push('应用私钥格式不对（' + (e && e.message) + '）'); }
    }
    return { ok: !miss.length, miss };
  },

  /**
   * 下单：返回一段**自动提交的 form**，浏览器直接 POST 到支付宝。
   * ★ 不用 fetch：支付宝这边本来就是"页面跳转"模型，
   *   我们拿 JSON 再自己拼跳转反而多一层出错机会。
   */
  async create(session, cfg, order) {
    const p = common(cfg, 'alipay.trade.page.pay', {
      out_trade_no: session.out_trade_no,
      product_code: 'FAST_INSTANT_TRADE_PAY',
      total_amount: (Number(session.amount) / 100).toFixed(2),
      subject: String(session.subject || '订单').slice(0, 120),
    });
    const str = signStr(p);
    let sign;
    try { sign = rsa2Sign(cfg.privateKey, str); }
    catch (e) { return { ok: false, err: '签名失败（应用私钥格式？）：' + (e && e.message) }; }
    p.sign = sign;

    const gw = String(cfg.gateway || '').trim() || GATEWAY;
    /* ★ 返回 html 字符串而不是 URL：由前端把这段 form 塞进页面自动提交。
       用 URL 也能拼，但总金额/顺序/编码都可能出岔子，form 最稳。 */
    const inputs = Object.entries(p)
      .map(([k, v]) => `<input type="hidden" name="${k}" value="${String(v).replace(/"/g, '&quot;')}">`)
      .join('');
    const html = `<form id="alipaysubmit" name="alipaysubmit" action="${gw}?charset=utf-8" method="POST">`
      + inputs + '</form><script>document.forms["alipaysubmit"].submit();</script>';

    return { ok: true, pay_url: '', raw: html.slice(0, 4000), form_html: html };
  },

  /** 回调：表单 POST，验签 */
  async notify(headers, rawBody, cfg) {
    /* rawBody 可能是 query 串（表单编码）也可能是 JSON 字符串 */
    let p = {};
    if (String(rawBody || '').trim().startsWith('{')) {
      try { p = JSON.parse(rawBody); } catch (e) { p = {}; }
    } else {
      for (const kv of String(rawBody || '').split('&')) {
        const i = kv.indexOf('=');
        if (i < 0) continue;
        p[decodeURIComponent(kv.slice(0, i))] = decodeURIComponent(kv.slice(i + 1).replace(/\+/g, ' '));
      }
    }
    const sign = p.sign;
    delete p.sign;
    delete p.sign_type;

    const str = signStr(p);
    if (!rsa2Verify(cfg.publicKey, str, sign)) {
      return { ok: false, err: '验签失败（支付宝公钥不对？）' };
    }
    if (p.trade_status !== 'TRADE_SUCCESS' && p.trade_status !== 'TRADE_FINISHED') {
      return { ok: false, err: '不是支付成功状态：' + p.trade_status };
    }
    return {
      ok: true,
      eventKey: String(p.notify_id || p.trade_no || ''),
      outTradeNo: String(p.out_trade_no || ''),
      channelTradeNo: String(p.trade_no || ''),
      amount: Math.round(parseFloat(p.total_amount || '0') * 100),
    };
  },

  /** ★★ 必须回纯文本 success —— 回 JSON 或 204 支付宝都会一直重发 */
  ack() { return { status: 200, body: 'success', type: 'text/plain' }; },

  async query(outTradeNo, cfg) {
    const p = common(cfg, 'alipay.trade.query', { out_trade_no: outTradeNo });
    const str = signStr(p);
    let sign;
    try { sign = rsa2Sign(cfg.privateKey, str); } catch (e) { return { ok: false, err: e && e.message }; }
    p.sign = sign;
    const gw = String(cfg.gateway || '').trim() || GATEWAY;
    try {
      const resp = await fetch(gw + '?charset=utf-8', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded;charset=utf-8' },
        body: new URLSearchParams(p).toString(),
      });
      const t = await resp.text();
      let j = {};
      try { j = JSON.parse(t); } catch (e) { j = {}; }
      const r = j.alipay_trade_query_response || {};
      return { ok: r.code === '10000', status: r.trade_status || '', raw: t.slice(0, 500) };
    } catch (e) { return { ok: false, err: e && e.message }; }
  },
};

/* ── 手机网站支付：与电脑版几乎一样，只是 method 不同，多了 quit_url ───── */

const wap = {
  ...page,
  key: 'alipay-wap',
  label: '支付宝 · 手机',
  scene: 'mobile-browser',
  async create(session, cfg, order) {
    const p = common(cfg, 'alipay.trade.wap.pay', {
      out_trade_no: session.out_trade_no,
      product_code: 'QUICK_WAP_WAY',
      total_amount: (Number(session.amount) / 100).toFixed(2),
      subject: String(session.subject || '订单').slice(0, 120),
      quit_url: String(cfg.quitUrl || '').trim() || undefined,
    });
    const str = signStr(p);
    let sign;
    try { sign = rsa2Sign(cfg.privateKey, str); }
    catch (e) { return { ok: false, err: '签名失败：' + (e && e.message) }; }
    p.sign = sign;
    const gw = String(cfg.gateway || '').trim() || GATEWAY;
    const inputs = Object.entries(p)
      .map(([k, v]) => v === undefined ? '' : `<input type="hidden" name="${k}" value="${String(v).replace(/"/g, '&quot;')}">`)
      .join('');
    const html = `<form id="alipaysubmit" action="${gw}?charset=utf-8" method="POST">${inputs}</form>`
      + '<script>document.forms["alipaysubmit"].submit();</script>';
    return { ok: true, pay_url: '', raw: html.slice(0, 4000), form_html: html };
  },
};

module.exports = page;
module.exports.page = page;
module.exports.wap = wap;
module.exports.rsa2Sign = rsa2Sign;
module.exports.rsa2Verify = rsa2Verify;
module.exports.signStr = signStr;

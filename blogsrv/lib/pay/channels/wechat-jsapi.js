'use strict';
/* ============================================================================
   支付适配器 · 微信内 JSAPI（wechat-jsapi）
   ----------------------------------------------------------------------------
   ★ 与扫码（native）的差别只有三处，但每一处都能让支付失败：
     ① 下单接口不同：/v3/pay/transactions/jsapi
     ② **必须带 payer.openid**（微信内打开才拿得到，要网页授权）
     ③ 返回的不是 code_url 而是 prepay_id，还要再签一次给前端调 WeixinJSBridge
   ★ 没有 openid 就下不了单 —— 所以 ready() 不能只查配置，
     还要让调用方知道"这个渠道需要先拿到 openid"。这里用 scene 声明。
   ========================================================================== */

const base = require('./wechat-native');
const crypto = require('crypto');

const API = 'https://api.mch.weixin.qq.com';

function normKey(pem) {
  let s = String(pem || '').trim().replace(/^["']|["']$/g, '').replace(/\\n/g, '\n');
  if (!/BEGIN/.test(s)) {
    s = '-----BEGIN PRIVATE KEY-----\n' + s.replace(/\s+/g, '').replace(/(.{64})/g, '$1\n') + '\n-----END PRIVATE KEY-----';
  }
  return s;
}

function auth(cfg, method, urlPath, body) {
  const ts = String(Math.floor(Date.now() / 1000));
  const nc = crypto.randomBytes(16).toString('hex');
  const msg = method + '\n' + urlPath + '\n' + ts + '\n' + nc + '\n' + (body || '') + '\n';
  const sig = crypto.createSign('RSA-SHA256').update(msg, 'utf8').sign(normKey(cfg.privateKey), 'base64');
  return 'WECHATPAY2-SHA256-RSA2048 mchid="' + cfg.mchid + '",nonce_str="' + nc
    + '",signature="' + sig + '",timestamp="' + ts + '",serial_no="' + cfg.serial + '"';
}

module.exports = {
  ...base,
  key: 'wechat-jsapi',
  label: '微信支付 · 微信内',
  scene: 'wechat',

  /* 字段与 native 完全一致（同一套商户号与证书），只多一个"网页授权域名"的说明 */
  fields: base.fields.concat([
    { k: 'oauthHint', label: '网页授权域名', ph: '例如 your.site', hint: '要在公众号后台配置，否则拿不到 openid' },
  ]),

  async create(session, cfg, order, opts) {
    const openid = String((opts && opts.openid) || '').trim();
    if (!openid) {
      /* ★ 明确告诉调用方缺 openid，而不是抛一个看不懂的 PARAM_ERROR */
      return { ok: false, err: '需要在微信内打开并完成网页授权（缺 openid）' };
    }
    const body = JSON.stringify({
      appid: cfg.appid, mchid: cfg.mchid,
      description: String(session.subject || '订单').slice(0, 127),
      out_trade_no: session.out_trade_no,
      notify_url: cfg.notifyUrl,
      amount: { total: Number(session.amount), currency: session.currency || 'CNY' },
      payer: { openid },
    });
    const urlPath = '/v3/pay/transactions/jsapi';
    let resp;
    try {
      resp = await fetch(API + urlPath, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json', Accept: 'application/json',
          Authorization: auth(cfg, 'POST', urlPath, body), 'User-Agent': 'laolvcms',
        },
        body,
      });
    } catch (e) { return { ok: false, err: '连不上微信支付：' + (e && e.message) }; }

    const txt = await resp.text();
    let j = {};
    try { j = JSON.parse(txt); } catch (e) { j = {}; }
    if (!resp.ok) {
      const map = {
        NO_AUTH: '这个商户号没有开通「JSAPI 支付」',
        APPID_MCHID_NOT_MATCH: 'AppID 与商户号不匹配',
        PARAM_ERROR: '参数不对（多为 openid 无效或授权域名没配）',
      };
      return { ok: false, err: map[j.code] || ('微信返回：' + (j.message || j.code || resp.status)) };
    }

    /* 第二次签名：给前端调 WeixinJSBridge 用 */
    const prepay = j.prepay_id || '';
    const ts = String(Math.floor(Date.now() / 1000));
    const nc = crypto.randomBytes(16).toString('hex');
    const pkg = 'prepay_id=' + prepay;
    const paySign = crypto.createSign('RSA-SHA256')
      .update([cfg.appid, ts, nc, pkg, ''].join('\n'), 'utf8')
      .sign(normKey(cfg.privateKey), 'base64');

    return {
      ok: true,
      pay_url: '',
      raw: JSON.stringify({ prepay_id: prepay, appId: cfg.appid, timeStamp: ts, nonceStr: nc, package: pkg, signType: 'RSA', paySign }).slice(0, 2000),
      jsapi: { appId: cfg.appid, timeStamp: ts, nonceStr: nc, package: pkg, signType: 'RSA', paySign },
    };
  },
};

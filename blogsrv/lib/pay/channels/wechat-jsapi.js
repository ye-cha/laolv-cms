'use strict';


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

  
  fields: base.fields.concat([
    { k: 'oauthHint', label: '网页授权域名', ph: '例如 your.site', hint: '要在公众号后台配置，否则拿不到 openid' },
  ]),

  async create(session, cfg, order, opts) {
    const openid = String((opts && opts.openid) || '').trim();
    if (!openid) {
      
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

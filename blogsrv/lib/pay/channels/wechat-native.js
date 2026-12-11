'use strict';
/* ============================================================================
   支付适配器 · 微信支付扫码（wechat-native）
   ----------------------------------------------------------------------------
   ★ 实现的是微信支付 API v3 的 Native 下单 + 回调验签。
   ★★ 这份实现**只用部署方自己的商户号**：
     不读我们自己的任何密钥，不从环境变量兜底，不写死任何 mchid。
     资质与密钥由部署方在后台「支付设置」里填（文档 4.6）。
   ★★★ ready() 只检查**技术完整性**（缺哪个字段），
     不判断"你有没有营业执照"——那是部署方的事，我们不查也不代办。

   ★ 签名要点（这部分写错就是"签名错误"，而渠道不会告诉你哪一步错）：
     · 签名串：METHOD\nURL\nTIMESTAMP\nNONCE\nBODY\n（每行都以 \n 结尾）
     · 用商户 API 私钥 SHA256withRSA 签名，Base64 后放进 Authorization
     · 回调验签用**平台证书**公钥，不是商户私钥
     · 应答 body 必须 204 或 200（不是 200 + 一段 JSON）
   ========================================================================== */

const crypto = require('crypto');

/* ── 小工具 ───────────────────────────────────────────────────────────── */

function nonce() {
  return crypto.randomBytes(16).toString('hex');
}

function rfc3339() {
  /* 微信要 RFC3339：2026-12-03T10:00:00+08:00 */
  const d = new Date(Date.now() + 8 * 3600 * 1000);
  return d.toISOString().replace(/\.\d{3}Z$/, '+08:00');
}

/** 规范化私钥：后台粘贴时常带换行/引号/空格 */
function normKey(pem) {
  let s = String(pem || '').trim().replace(/^["']|["']$/g, '');
  s = s.replace(/\\n/g, '\n');
  if (!/BEGIN/.test(s)) {
    /* 没头没尾：当裸 base64，按 PKCS8 包一层 */
    s = '-----BEGIN PRIVATE KEY-----\n'
      + s.replace(/\s+/g, '').replace(/(.{64})/g, '$1\n')
      + '\n-----END PRIVATE KEY-----';
  }
  return s;
}

/** 私钥签名（SHA256withRSA） */
function signWith(privateKeyPem, message) {
  const key = normKey(privateKeyPem);
  return crypto.createSign('RSA-SHA256').update(message, 'utf8').sign(key, 'base64');
}

/** 构造 Authorization 头 */
function authHeader(cfg, method, urlPath, body) {
  const ts = String(Math.floor(Date.now() / 1000));
  const nc = nonce();
  const msg = method + '\n' + urlPath + '\n' + ts + '\n' + nc + '\n' + (body || '') + '\n';
  const sig = signWith(cfg.key, msg);
  return 'WECHATPAY2-SHA256-RSA2048 mchid="' + cfg.mchid + '",nonce_str="' + nc
    + '",signature="' + sig + '",timestamp="' + ts + '",serial_no="' + cfg.serial + '"';
}

/** 平台证书验签（回调） */
function verifyCallback(cfg, headers, body) {
  const ts = String(headers['wechatpay-timestamp'] || '');
  const nc = String(headers['wechatpay-nonce'] || '');
  const sig = String(headers['wechatpay-signature'] || '');
  const serial = String(headers['wechatpay-serial'] || '');
  if (!ts || !nc || !sig) return { ok: false, err: '回调缺签名头' };

  /* 证书序列号要能对上（防止用旧证书伪造） */
  if (cfg.platformSerial && serial && serial !== cfg.platformSerial) {
    return { ok: false, err: '平台证书序列号不符（' + serial + '）' };
  }
  const msg = ts + '\n' + nc + '\n' + (body || '') + '\n';
  const pub = String(cfg.platformCert || '').trim().replace(/\\n/g, '\n');
  if (!pub) return { ok: false, err: '缺平台证书（无法验签）' };

  try {
    const ok = crypto.createVerify('RSA-SHA256').update(msg, 'utf8').verify(pub, sig, 'base64');
    return ok ? { ok: true } : { ok: false, err: '签名不匹配' };
  } catch (e) {
    return { ok: false, err: '验签异常：' + (e && e.message) };
  }
}

/* ── 适配器 ───────────────────────────────────────────────────────────── */

const API = 'https://api.mch.weixin.qq.com';

module.exports = {
  key: 'wechat-native',
  label: '微信支付 · 扫码',
  scene: 'pc',
  currency: ['CNY'],

  fields: [
    { k: 'mchid', label: '商户号 mchid', ph: '16xxxxxxx', hint: '微信支付商户平台的商户号' },
    { k: 'appid', label: 'AppID', ph: 'wx…', hint: '公众号或开放平台应用的 AppID，需与商户号绑定' },
    { k: 'serial', label: '证书序列号', ph: '商户 API 证书的序列号' },
    { k: 'key', label: 'API v3 密钥', ph: '32 位', hint: '用于解密回调 resource' },
    { k: 'privateKey', label: '商户 API 私钥', type: 'textarea', hint: 'apiclient_key.pem 的内容，含 BEGIN/END' },
    { k: 'platformCert', label: '平台证书（公钥）', type: 'textarea', hint: '用于验签回调。可在商户平台下载' },
    { k: 'platformSerial', label: '平台证书序列号', ph: '可留空（留空不校验序列号）' },
    { k: 'notifyUrl', label: '回调地址', ph: 'https://你的域名/pay/notify/wechat-native' },
  ],

  /** ★ 只查技术完整性；不查资质 */
  ready(cfg) {
    const miss = [];
    if (!String(cfg.mchid || '').trim()) miss.push('商户号 mchid');
    if (!String(cfg.appid || '').trim()) miss.push('AppID');
    if (!String(cfg.serial || '').trim()) miss.push('证书序列号');
    if (!String(cfg.key || '').trim()) miss.push('API v3 密钥');
    if (!String(cfg.privateKey || '').trim()) miss.push('商户 API 私钥');
    if (!String(cfg.platformCert || '').trim()) miss.push('平台证书');
    if (!String(cfg.notifyUrl || '').trim()) miss.push('回调地址');
    else if (!/^https:\/\//i.test(String(cfg.notifyUrl).trim())) miss.push('回调地址（必须是 https）');
    /* 私钥能不能用：解析一次，不能解析就提示格式错（比"签名错误"可查得多） */
    if (String(cfg.privateKey || '').trim()) {
      try { crypto.createPrivateKey(normKey(cfg.privateKey)); }
      catch (e) { miss.push('商户私钥格式不对（' + (e && e.message) + '）'); }
    }
    return { ok: !miss.length, miss };
  },

  /** Native 下单：拿 code_url 生成二维码 */
  async create(session, cfg, order) {
    const body = JSON.stringify({
      appid: cfg.appid,
      mchid: cfg.mchid,
      description: String(session.subject || '订单').slice(0, 127),
      out_trade_no: session.out_trade_no,
      notify_url: cfg.notifyUrl,
      amount: { total: Number(session.amount), currency: session.currency || 'CNY' },
    });
    const urlPath = '/v3/pay/transactions/native';

    let resp;
    try {
      resp = await fetch(API + urlPath, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
          Authorization: authHeader(cfg, 'POST', urlPath, body),
          'User-Agent': 'laolvcms',
        },
        body,
      });
    } catch (e) {
      return { ok: false, err: '连不上微信支付：' + (e && e.message) };
    }

    const txt = await resp.text();
    let j = {};
    try { j = JSON.parse(txt); } catch (e) { j = {}; }

    if (!resp.ok) {
      /* ★ 把微信的错误码翻成人话：客户看到"NO_AUTH"会以为是我们坏了 */
      const code = j.code || ('HTTP' + resp.status);
      const map = {
        NO_AUTH: '这个商户号没有开通「扫码支付」这个产品',
        PARAM_ERROR: '下单参数不对（多半是 AppID 与商户号没绑定）',
        APPID_MCHID_NOT_MATCH: 'AppID 与商户号不匹配（要在商户平台绑定）',
        SIGN_ERROR: '签名不通过（检查私钥与证书序列号是不是同一套）',
        ORDERPAID: '这个订单已经付过了',
      };
      return { ok: false, err: (map[code] || ('微信返回：' + (j.message || code))) , raw: txt.slice(0, 500) };
    }
    return { ok: true, pay_url: j.code_url || '', raw: txt.slice(0, 500) };
  },

  /** 回调：验签 + 解密 resource */
  async notify(headers, rawBody, cfg) {
    const v = verifyCallback(cfg, headers, rawBody);
    if (!v.ok) return { ok: false, err: v.err };

    let j = {};
    try { j = JSON.parse(rawBody); } catch (e) { return { ok: false, err: '回调不是 JSON' }; }

    /* 解密 resource（AEAD_AES_256_GCM） */
    let tx = null;
    try {
      const res = j.resource || {};
      const key = String(cfg.key || '');
      const data = Buffer.from(String(res.ciphertext || ''), 'base64');
      const aad = Buffer.from(String(res.associated_data || ''), 'utf8');
      /* 密文尾部 16 字节是 tag */
      const tag = data.slice(data.length - 16);
      const enc = data.slice(0, data.length - 16);
      const decipher = crypto.createDecipheriv('aes-256-gcm', Buffer.from(key, 'utf8'), Buffer.from(String(res.nonce || ''), 'utf8'));
      decipher.setAuthTag(tag);
      decipher.setAAD(aad);
      const plain = Buffer.concat([decipher.update(enc), decipher.final()]).toString('utf8');
      tx = JSON.parse(plain);
    } catch (e) {
      return { ok: false, err: '回调解密失败（API v3 密钥不对？）：' + (e && e.message) };
    }

    if (!tx || tx.trade_state !== 'SUCCESS') {
      return { ok: false, err: '回调不是支付成功（' + ((tx && tx.trade_state) || j.event_type) + '）' };
    }
    return {
      ok: true,
      eventKey: String(j.id || tx.transaction_id || ''),
      outTradeNo: String(tx.out_trade_no || ''),
      channelTradeNo: String(tx.transaction_id || ''),
      amount: Number((tx.amount && tx.amount.total) || 0),
    };
  },

  /** ★ 微信 v3 要求 204 或 200，body 为空 */
  ack() { return { status: 204, body: '' }; },

  /** 主动查单（回调丢了靠它兜底） */
  async query(outTradeNo, cfg) {
    const urlPath = '/v3/pay/transactions/out-trade-no/' + encodeURIComponent(outTradeNo) + '?mchid=' + encodeURIComponent(cfg.mchid);
    try {
      const resp = await fetch(API + urlPath, {
        headers: { Accept: 'application/json', Authorization: authHeader(cfg, 'GET', urlPath, ''), 'User-Agent': 'laolvcms' },
      });
      const j = await resp.json();
      return { ok: resp.ok, status: (j && j.trade_state) || '', raw: JSON.stringify(j).slice(0, 500) };
    } catch (e) { return { ok: false, err: e && e.message }; }
  },
};

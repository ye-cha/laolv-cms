'use strict';
/* ============================================================================
   茶客 · 消息推送（2026-12-07 老吕：「要第一时间推送给我，看怎么推送」）
   ----------------------------------------------------------------------------
   需求拆开是三件事，不能混：

     ① **站长（老吕）要被立刻叫醒** —— 有人传了付款截图，他得马上知道去审。
        渠道：Webhook（企业微信/钉钉/飞书群机器人）+ 后台红点。
     ② **用户要知道结果** —— 审核通过或驳回，写站内通知。
     ③ 两者都不能**拖慢**下单/传图那个请求 —— 推送是"顺手报个信"，
        不是主流程。所以全部 fire-and-forget，超时 5 秒，失败只记日志。

   ★★ 为什么不做 SMTP 邮件当主通道：
     邮件到手机上要拉取，慢则几十分钟；而这是"有人给你打钱了"这种事，
     延迟半小时等于没有。企业微信群机器人是微信里直接弹，秒级。
     SMTP 留作可选（配了 smtp.host 才用），不当默认。

   ★★★ 为什么 webhook 地址存库里而不是环境变量：
     老吕换群、机器人重建，改一行配置就能用，不需要重启服务。
     存 `options.site.push_webhook`。
   ========================================================================== */

const KINDS = {
  /* 群机器人各家的 JSON 形状不一样，但都只要一个 POST。
     ★ 自动识别：先按企业微信发，2xx 就算成功；失败再试另外两种。
       一次性试完并**记住成功的那个**（缓存到进程里），后面不再重复失败。 */
  wecom: (title, md) => ({ msgtype: 'markdown', markdown: { content: '**' + title + '**\n' + md } }),
  dingtalk: (title, md) => ({ msgtype: 'markdown', markdown: { title, text: '### ' + title + '\n' + md } }),
  feishu: (title, md) => ({ msg_type: 'text', content: { text: title + '\n' + md } }),
  generic: (title, md) => ({ title, text: title + '\n\n' + md }),
};

/* ★ Server酱 / PushPlus 不是"POST 一段 JSON 到 webhook"那种形状：
   Server酱把 key 写在路径里，要 form-urlencoded；PushPlus 要 JSON 带 token。
   而且**两家失败都回 HTTP 200**，只有 body 里的 code 能说明到底送没送到。
   所以这两个通道单独一条发送分支，不塞进上面那张表。 */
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
  /* code 0 = 成功；其它值（40001 之类）HTTP 也是 200，必须看 body */
  if (j && Number(j.code) === 0) return { ok: true, kind: 'serverchan' };
  return { ok: false, err: 'serverchan ' + r.status + ' ' + JSON.stringify(j || {}).slice(0, 120) };
}

async function sendPushPlus(c, title, md) {
  /* token 允许写在 query 里（官网给的就是这种链接），body 里也带一份 */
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

/* ── 企业微信自建应用 → 微信插件 ────────────────────────────────────────
   这是**唯一官方**能把消息送到个人微信的通道：企业微信的成员在微信里
   关注了"企业微信插件"之后，应用消息会以一条会话出现在个人微信里。
   ★ access_token 有效期 7200 秒，且**有调用频率限制**（每日 2000 次取 token）。
     所以必须缓存，绝不能每条消息都去换一次。 */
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
  /* errcode 0 = 成功；81013 之类是 touser 不对 */
  if (j && Number(j.errcode) === 0) return { ok: true, kind: 'wxapp' };
  return { ok: false, err: 'wxapp ' + r.status + ' ' + JSON.stringify(j || {}).slice(0, 120) };
}

let goodKind = '';   // 猜成功过的那种，后续优先用它

function cfg() {
  const get = (k, def) => {
    try { return String(require('./db').opt(k, def) || def); } catch (e) { return def; }
  };
  return {
    url: get('site.push_webhook', '').trim(),
    kind: get('site.push_kind', 'auto').trim().toLowerCase(),
    /* 企业微信自建应用（wxapp 通道）三个参数 */
    secret: get('site.push_secret', '').trim(),
    agent: get('site.push_agent', '').trim(),
    touser: get('site.push_touser', '@all').trim() || '@all',
    /* 记录管理员 uid，站内通知要发给它 */
    adminUid: Number(get('site.push_admin_uid', '1')) || 1,
  };
}

/** 发一条到群里。永不抛错、永不阻塞（调用方不必 await）。 */
async function webhook(title, md) {
  const c = cfg();
  /* ★ wxapp 通道不要 URL（corpid 就填在 url 里，secret/agent 另给），
     所以只在"三个都缺"时才判空。判成 no-webhook 的话，配好了也不发。 */
  if (!c.url && !(c.secret && c.agent)) return { ok: false, err: 'no-webhook' };
  if (typeof fetch !== 'function') return { ok: false, err: 'no-fetch' };

  /* ★ 先按 URL 形状判通道（2026-12-07）：Server酱/PushPlus/企微应用
     这三条不是"POST JSON 到 webhook"，走各自的发送函数。
     URL 形状比 kind 配置更可信 —— 人换通道时常常忘了改 kind。 */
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
      /* 群里机器人常见 4xx：关键字不匹配、被限流。把响应体前 120 字带出来，
         不然报错只有一句 "400"，排查要看半天。 */
      let body = '';
      try { body = (await r.text()).slice(0, 120); } catch (e) { /* ignore */ }
      lastErr = k + ' ' + r.status + ' ' + body;
    } catch (e) {
      lastErr = k + ' ' + (e && e.message);
    }
  }
  console.error('[push] webhook 全部失败：' + lastErr);
  return { ok: false, err: lastErr };
}

/** 站内通知（写 notifications 表，用户中心的红点读它） */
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

/* ── 业务事件（这里是"推什么"的唯一出口，别在路由里拼文案）──────────────── */

/** 有人传了付款截图 → 通知站长去审 */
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

  /* 站内：发给管理员 */
  try { notify(cfg().adminUid, 'order_review', title + '：' + host + ' ' + B.yuan(order.amount) + '（' + order.order_no + '）'); } catch (e) { /* ignore */ }

  /* 群机器人：不 await，不让它拖慢上传响应 */
  webhook(title, md).catch(() => {});
  return true;
}

/** 审核结果 → 通知用户 */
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

/** 一条纯文本测试（后台"发条测试消息"按钮用，能立刻验证配好没） */
async function test() {
  const t = new Date().toLocaleString('zh-CN', { hour12: false });
  return webhook('🔔 茶客推送测试', '如果你在群里看到这条，说明订单通知已经通了。\n时间：' + t);
}

module.exports = { webhook, notify, orderReview, orderResult, test, cfg };

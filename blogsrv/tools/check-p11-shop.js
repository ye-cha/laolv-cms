#!/usr/bin/env node
/**
 * P1-1 / G-P1-1 闸门：交易系统全链路（下单 → 预留 → 回调 → 扣减 → 幂等 → 关单 → 退款 → 券 → 对账）
 * ===========================================================================
 * 文档 §7.2 P1-1：「交易系统全链路（下单/支付/退款）」，归在「变现」。
 *
 * ★★ 这一项为什么必须有闸门，而且必须是**端到端**的：
 *    交易系统的 bug 不会报错，它只会**悄悄把钱算错**。而且比"错"更糟的是
 *    "对不上" —— 客户付了钱、后台显示没付；或者付了钱、库存没减，卖出去
 *    十件货手里只有一件。等到发现的时候，账已经错了几个月。
 *
 *    所以这里**不 mock 支付适配器**：真生成 RSA 密钥对当"平台证书"，
 *    真用 AES-256-GCM 加密 resource，真签名，走 `pay.notify()` 那一条
 *    和生产完全相同的代码路径（落库 → 验签 → 金额核对 → 状态跃迁）。
 *    唯一被替换的是"微信的服务器"，因为它不参与我们的逻辑判断。
 *
 * 判据（每条对应一种"钱会错"的方式）：
 *   T1  渠道就绪：缺字段时说清**缺哪个**（不是"配置错误"）；没启用时
 *       `available()` 不含它、`create()` 直接说"这个支付方式没开"
 *   T2  状态机：七条边一条不多一条不少；pending 不能直接 shipped，
 *       paid 不能直接 closed（= 付了钱不给货也不退，那是纠纷）
 *   T3  钱一律整数分：0.10 × 3 = 30 分（不是 30.000000000000004）；
 *       优惠再大也不能把小计打成负数；运费进总额
 *   T4  库存预留：库存 1 件时第二单必须 `short`，且 `stock` 不动、
 *       `reserved` 只加了 1（这是"超卖"的唯一防线）
 *   T5  回调全链路：真验签 + 真解密 → 会话 paid → 订单 paid/paid_at/amount_paid
 *       → **stock 减、reserved 减**（钱收了库存必须跟着动）
 *   T6  重复回调幂等：同一个 event 再推一次 → `pay_events` 仍 1 条、
 *       库存不再减（否则付一次钱扣两次货）
 *   T7  换 event id 重放（渠道重试会换 id）→ 也不重复扣库存
 *   T8  金额不符：回调说 1 分、会话要 100 元 → 400，订单**不能**变 paid
 *   T9  验签失败：400，但原文要留在 `pay_events`（`sig_ok=0`，方便查是谁在打）
 *   T10 超时关单：`reserved` 归 0、`stock` 不变（货还在）；关单后回调
 *       **必须留痕**「订单状态跃迁失败」—— 钱收了单没了，只能人工处理
 *   T11 退款：超额被夹到可退上限；两级确认（先 refunding，渠道退成功才
 *       refunded）；部分退回到 paid 且 `amount_refunded` 只加真退的；
 *       退完再退被拒
 *   T12 优惠券：每人限用、领完、未达门槛（给"还差多少"的人话）、
 *       过期、停用、折扣不超过小计
 *   T13 导出对账：带 BOM（Excel 不乱码）、第一列是收款主体、
 *       **公式注入被中和**（`=cmd|…` 前面多一个单引号）
 *   T14 真 HTTP：`/pay/notify/wechat-native` 真签名 → 204；重复 → 204；
 *       坏签名 → 400；未知渠道 → 404（都不是 500）
 *
 * 跑法：node tools/check-p11-shop.js
 */
'use strict';

const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const net = require('node:net');
const crypto = require('node:crypto');

const ROOT = path.join(__dirname, '..');
const TMP = path.join(os.tmpdir(), 'p11-shop-' + process.pid + '.db');
for (const f of [TMP, TMP + '-wal', TMP + '-shm']) { try { fs.rmSync(f, { force: true }); } catch (e) { /* 首次没有 */ } }

const pass = [], fail = [];
const ok = (id, m) => pass.push(id + ' ' + m);
const no = (id, m) => fail.push(id + ' ' + m);
const J = (v) => JSON.stringify(v);

/* ── 密钥与「假微信服务器」────────────────────────────────────────────────
   ★ 用真 RSA / 真 AES-GCM，不 mock 适配器。
     理由：验签、解密、金额核对这三段是"钱的事"，mock 掉就等于只测了自己
     写的 if 语句。而这三段恰恰是最容易写错、错起来最没有提示的部分 ——
     真服务器只会回一句"签名错误"。 */

const AES_KEY = '0123456789abcdef0123456789abcdef';   // 32 字节 = API v3 密钥
const PLAT_SERIAL = 'PLAT-SERIAL-0001';

function rsaPair() {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', {
    modulusLength: 2048,
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  });
  return { priv: privateKey, pub: publicKey };
}
/* 商户私钥（下单签名用）与平台私钥（回调验签用）是**两把不同的钥匙**。
   ★ 故意用两把：如果代码错把商户私钥拿去验签，这里会当场露出来。 */
const MERCHANT = rsaPair();
const PLATFORM = rsaPair();

let SEQ = 0;

/**
 * 造一条微信 v3 支付成功回调。
 * @param {string} outTradeNo 商户单号
 * @param {number} amountFen 回调里声称的金额（分）
 * @param {{eventId?:string, tradeNo?:string, badSig?:boolean}} o
 */
function wechatNotify(outTradeNo, amountFen, o) {
  const opt = o || {};
  const nonce = crypto.randomBytes(6).toString('hex');       // 12 字节
  const aad = 'transaction';
  const tx = {
    out_trade_no: outTradeNo,
    transaction_id: opt.tradeNo || ('WXTX' + Date.now() + (++SEQ)),
    trade_state: 'SUCCESS',
    amount: { total: amountFen, currency: 'CNY' },
  };

  const c = crypto.createCipheriv('aes-256-gcm', Buffer.from(AES_KEY, 'utf8'), Buffer.from(nonce, 'utf8'));
  c.setAAD(Buffer.from(aad, 'utf8'));
  const enc = Buffer.concat([c.update(JSON.stringify(tx), 'utf8'), c.final()]);
  const ciphertext = Buffer.concat([enc, c.getAuthTag()]).toString('base64');

  const body = JSON.stringify({
    id: opt.eventId || ('EV-' + Date.now() + '-' + (++SEQ)),
    event_type: 'TRANSACTION.SUCCESS',
    resource: { algorithm: 'AEAD_AES_256_GCM', ciphertext, associated_data: aad, nonce },
  });

  const ts = String(Math.floor(Date.now() / 1000));
  const nc = crypto.randomBytes(8).toString('hex');
  const msg = ts + '\n' + nc + '\n' + body + '\n';
  /* ★ badSig：用商户私钥签 —— 结构完全合法，只是"签错了人"。
     这正是真实世界里最容易被放过的一种：格式对、验不过。 */
  const signer = opt.badSig ? MERCHANT.priv : PLATFORM.priv;
  const sig = crypto.createSign('RSA-SHA256').update(msg, 'utf8').sign(signer, 'base64');

  return {
    headers: {
      'wechatpay-timestamp': ts,
      'wechatpay-nonce': nc,
      'wechatpay-signature': sig,
      'wechatpay-serial': PLAT_SERIAL,
      'content-type': 'application/json',
    },
    body,
  };
}

/* ── 主流程 ───────────────────────────────────────────────────────────── */

async function main() {
  /* ── 0. 建库：用真 schema，不手写 CREATE TABLE ──────────────────────────
     ★ 手写建表会悄悄跟真实 schema 分家：闸门里"通过"，线上少一列。
       所有闸门一律吃 db/schema.sql。 */
  process.env.CONTENT_DB = TMP;
  const { DatabaseSync } = require('node:sqlite');
  const raw = new DatabaseSync(TMP);
  raw.exec(fs.readFileSync(path.join(ROOT, 'db', 'schema.sql'), 'utf8'));
  raw.exec("INSERT INTO options (name,value,autoload,updated_at) VALUES ('blog.name','测试博客',1,'2026-12-12 00:00:00')");
  raw.exec("INSERT INTO options (name,value,autoload,updated_at) VALUES ('corp.company','云南后月茶业',1,'2026-12-12 00:00:00')");
  raw.close();

  const ADB = require(path.join(ROOT, 'lib', 'admin-db'));
  const SHOP = require(path.join(ROOT, 'lib', 'shop'));
  const PAY = require(path.join(ROOT, 'lib', 'pay'));
  const CP = require(path.join(ROOT, 'lib', 'shop-coupon'));
  SHOP.ensureSchema();
  CP.ensureSchema();
  const d = ADB.open();

  const order = (id) => d.prepare('SELECT * FROM orders WHERE id=?').get(Number(id));
  const stock = (cid) => SHOP.stockOf(cid);

  /* ── T1 渠道就绪与拒绝 ───────────────────────────────────────────────── */
  {
    const s0 = PAY.status('wechat-native');
    const miss0 = (s0.miss || []).join('、');
    const c0 = await PAY.create({ id: 1, order_no: 'x', amount_total: 100 }, 'wechat-native', {});
    const cBad = await PAY.create({ id: 1, order_no: 'x', amount_total: 100 }, 'nope', {});

    ADB.setOption('pay.wechat-native.on', '1');
    const s1 = PAY.status('wechat-native');
    const c1 = await PAY.create({ id: 1, order_no: 'x', amount_total: 100 }, 'wechat-native', {});
    const av1 = PAY.available().map(x => x.key);

    /* 配齐 */
    const fill = {
      mchid: '1600000001', appid: 'wx0000000000000001', serial: 'MCH-SERIAL',
      key: AES_KEY, privateKey: MERCHANT.priv, platformCert: PLATFORM.pub,
      platformSerial: PLAT_SERIAL, notifyUrl: 'https://shop.test.local/pay/notify/wechat-native',
    };
    for (const [k, v] of Object.entries(fill)) ADB.setOption('pay.wechat-native.' + k, v);
    const s2 = PAY.status('wechat-native');
    const av2 = PAY.available().map(x => x.key);

    /* ★ 三条都要看：缺什么要说清 / 没开不许含糊 / 配齐才出现在结账页 */
    const good = s0.ok === false && /商户号 mchid/.test(miss0)
      && c0.ok === false && c0.err === '这个支付方式没开'
      && cBad.ok === false && cBad.err === '没有这个支付方式'
      && s1.ok === false && /商户号 mchid/.test((s1.miss || []).join('、'))
      && c1.ok === false && /支付配置不完整/.test(c1.err || '') && /商户号 mchid/.test(c1.err || '')
      && !av1.includes('wechat-native')
      && s2.ok === true && av2.includes('wechat-native');
    if (good) ok('T1', '渠道就绪：缺字段说清"缺商户号 mchid"，未启用不进结账页，配齐才出现（不 mock，真 ready()）');
    else no('T1', '渠道就绪判定不对：' + J({ s0, miss0, c0, cBad, s1, c1, av1, s2: s2.ok, av2 }));
  }

  /* ── T2 状态机：一条不多一条不少 ─────────────────────────────────────── */
  {
    const WANT = {
      pending: ['paid', 'closed'],
      paid: ['shipped', 'refunding'],
      shipped: ['done', 'refunding'],
      done: ['refunding'],
      closed: [],
      refunding: ['refunded', 'paid'],
      refunded: [],
    };
    const got = {};
    for (const k of Object.keys(SHOP.STATUS)) got[k] = SHOP.STATUS[k].next;
    const same = J(got) === J(WANT);

    /* 拿真订单撞几条非法边 */
    const r0 = SHOP.createOrder({ items: [{ content_id: 9010, qty: 1, price: 1000, title: '状态机用' }] });
    const e1 = SHOP.setStatus(r0.order_id, 'shipped');       // pending → shipped
    const e2 = SHOP.setStatus(r0.order_id, 'refunded');      // pending → refunded
    const g1 = SHOP.setStatus(r0.order_id, 'paid', { amount_paid: 1000 });
    const e3 = SHOP.setStatus(r0.order_id, 'closed');        // paid → closed（纠纷）
    const e4 = SHOP.setStatus(r0.order_id, 'done');          // paid → done（跳发货）

    const good = same && r0.ok && e1.ok === false && e2.ok === false
      && g1.ok && e3.ok === false && e4.ok === false;
    if (good) ok('T2', '状态机七条边与设计一致；pending→shipped / pending→refunded / paid→closed / paid→done 全被拒');
    else no('T2', '状态机不对：' + J({ same, diff: same ? null : { got, WANT }, r0, e1, e2, g1, e3, e4 }));
  }

  /* ── T3 钱一律整数分 ─────────────────────────────────────────────────── */
  {
    const a = SHOP.yuanToFen('88.5');
    const b = SHOP.yuanToFen('¥88.5');
    const c = SHOP.yuanToFen('');
    const e = SHOP.yuanToFen('abc');

    /* 0.10 元 × 3 —— 浮点会得到 0.30000000000000004 */
    const r = SHOP.createOrder({ items: [{ content_id: 9011, qty: 3, price: 10, title: '碎银子' }] });
    const o1 = order(r.order_id);

    /* 优惠比小计还大：小计 30 分，减 999999 分 → 总额必须是 0，不能是 -999969 */
    const r2 = SHOP.createOrder({
      items: [{ content_id: 9011, qty: 3, price: 10, title: '碎银子' }],
      amount_discount: 999999, amount_ship: 800,
    });
    const o2 = order(r2.order_id);

    const good = a === 8850 && b === 8850 && c === 0 && e === 0
      && r.ok && o1.amount_goods === 30 && Number.isInteger(o1.amount_goods) && o1.amount_total === 30
      && o2.amount_discount === 30 && o2.amount_total === 800 && o2.amount_total >= 0;
    if (good) {
      ok('T3', `钱全是整数分：0.10×3=${o1.amount_goods} 分；优惠被夹到小计 ${o2.amount_discount} 分，总额 ${o2.amount_total} 分（运费 800 计入，不为负）`);
    } else no('T3', '金额算错：' + J({ a, b, c, e, r, o1: { g: o1.amount_goods, t: o1.amount_total }, o2: { d: o2.amount_discount, t: o2.amount_total } }));
  }

  /* ── T4 库存预留 / 超卖 ──────────────────────────────────────────────── */
  {
    SHOP.setStock(9002, 1);
    const r1 = SHOP.createOrder({ items: [{ content_id: 9002, qty: 1, price: 5000, title: '孤品' }] });
    const s1 = stock(9002);
    const r2 = SHOP.createOrder({ items: [{ content_id: 9002, qty: 1, price: 5000, title: '孤品' }] });
    const s2 = stock(9002);

    const good = r1.ok && s1.stock === 1 && s1.reserved === 1 && s1.avail === 0
      && r2.ok === false && r2.err === '库存不足' && (r2.short || []).includes(9002)
      && s2.stock === 1 && s2.reserved === 1;
    if (good) ok('T4', `库存 1 件：第一单锁定（stock 1 / reserved 1 / 可用 0），第二单 short=[9002]，stock 与 reserved 都没被改脏`);
    else no('T4', '库存预留/超卖防线不对：' + J({ r1, s1, r2, s2 }));
  }

  /* ── T5 回调全链路（真验签 + 真解密 + 扣库存）────────────────────────── */
  const cid5 = 9003;
  let ord5 = null, out5 = '';
  {
    SHOP.setStock(cid5, 5);
    const r = SHOP.createOrder({ items: [{ content_id: cid5, qty: 2, price: 5000, title: '易武酸韵' }] });
    ord5 = r;
    out5 = 'OUT-T5-' + Date.now();
    d.prepare(`INSERT INTO pay_sessions (order_id,channel,out_trade_no,amount,status,created_at)
      VALUES (?,?,?,?,'created',?)`).run(r.order_id, 'wechat-native', out5, r.amount_total, '2026-12-12 10:00:00');

    const sBefore = stock(cid5);
    const n = wechatNotify(out5, r.amount_total);
    const res = await PAY.notify('wechat-native', n.headers, n.body);

    const o = order(r.order_id);
    const ps = d.prepare('SELECT * FROM pay_sessions WHERE out_trade_no=?').get(out5);
    const sAfter = stock(cid5);

    const good = res.ok === true && (res.reply || {}).status === 204
      && ps.status === 'paid' && ps.channel_trade_no
      && o.status === 'paid' && !!o.paid_at && o.amount_paid === r.amount_total && o.channel === 'wechat-native'
      && sBefore.stock === 5 && sBefore.reserved === 2
      && sAfter.stock === 3 && sAfter.reserved === 0 && sAfter.avail === 3;
    if (good) {
      ok('T5', `真签名+真 AES-GCM 解密：会话 paid，订单 paid（paid_at/amount_paid=${o.amount_paid} 分/渠道），库存 5→3、reserved 2→0`);
    } else no('T5', '回调全链路不对：' + J({ res, ps: { s: ps.status, t: ps.channel_trade_no }, o: { s: o.status, pa: o.paid_at, ap: o.amount_paid, ch: o.channel }, sBefore, sAfter }));
  }

  /* ── T6 重复回调幂等（同一个 event）──────────────────────────────────── */
  {
    const n = wechatNotify(out5, ord5.amount_total, { eventId: 'EV-DUP-1' });
    const r1 = await PAY.notify('wechat-native', n.headers, n.body);
    const s1 = stock(cid5);
    const r2 = await PAY.notify('wechat-native', n.headers, n.body);   // 一模一样再推
    const s2 = stock(cid5);
    const cnt = d.prepare("SELECT COUNT(*) c FROM pay_events WHERE event_key='EV-DUP-1'").get().c;
    const o = order(ord5.order_id);

    const good = r1.ok && r2.ok && /重复回调/.test(r2.note || '')
      && cnt === 1 && s1.stock === 3 && s2.stock === 3 && s2.reserved === 0
      && o.status === 'paid' && o.amount_paid === ord5.amount_total;
    if (good) ok('T6', `同一 event 再推一次：回 204 且标注"重复回调"，pay_events 仍 1 条，库存仍是 3（付一次钱没扣两次货）`);
    else no('T6', '幂等失效：' + J({ r1, r2, cnt, s1, s2, o: { s: o.status, ap: o.amount_paid } }));
  }

  /* ── T7 换 event id 重放（渠道重试会换 id）────────────────────────────── */
  {
    const s0 = stock(cid5);
    const n = wechatNotify(out5, ord5.amount_total, { eventId: 'EV-RETRY-2' });
    const r = await PAY.notify('wechat-native', n.headers, n.body);
    const s1 = stock(cid5);
    const cnt = d.prepare("SELECT COUNT(*) c FROM pay_events WHERE event_key='EV-RETRY-2'").get().c;

    /* ★ 这一条最容易被漏：只测"同一个 event 重复"，而渠道重试经常换 id。
       若状态跃迁没有 `status<>'paid'` 的保护，这里会把库存再扣一遍。 */
    const good = r.ok && cnt === 1 && s1.stock === s0.stock && s1.reserved === 0;
    if (good) ok('T7', `换 event id 重放同一笔支付：会话已是 paid 就跳过跃迁，库存仍是 ${s1.stock}（没重复扣）`);
    else no('T7', '换 id 重放导致重复扣库存：' + J({ r, cnt, s0, s1 }));
  }

  /* ── T8 金额不符 ─────────────────────────────────────────────────────── */
  {
    const r = SHOP.createOrder({ items: [{ content_id: 9012, qty: 1, price: 10000, title: '百元茶' }] });
    const out = 'OUT-T8-' + Date.now();
    d.prepare(`INSERT INTO pay_sessions (order_id,channel,out_trade_no,amount,status,created_at)
      VALUES (?,?,?,?,'created',?)`).run(r.order_id, 'wechat-native', out, 10000, '2026-12-12 10:00:00');

    /* 只付了 1 分，却想拿走 100 元的货 */
    const n = wechatNotify(out, 1, { eventId: 'EV-AMT-1' });
    const res = await PAY.notify('wechat-native', n.headers, n.body);
    const o = order(r.order_id);
    const pe = d.prepare("SELECT note FROM pay_events WHERE event_key='EV-AMT-1'").get();

    const good = res.ok === false && (res.reply || {}).status === 400
      && o.status === 'pending' && Number(o.amount_paid || 0) === 0
      && pe && /金额不符/.test(pe.note || '');
    if (good) ok('T8', '回调金额 1 分 vs 应付 100 元 → 400 挡住，订单仍是待付款，pay_events 留痕"金额不符"');
    else no('T8', '金额核对失效：' + J({ res, o: { s: o.status, ap: o.amount_paid }, pe }));
  }

  /* ── T9 验签失败 ─────────────────────────────────────────────────────── */
  {
    const r = SHOP.createOrder({ items: [{ content_id: 9013, qty: 1, price: 2000, title: '验签用' }] });
    const out = 'OUT-T9-' + Date.now();
    d.prepare(`INSERT INTO pay_sessions (order_id,channel,out_trade_no,amount,status,created_at)
      VALUES (?,?,?,?,'created',?)`).run(r.order_id, 'wechat-native', out, 2000, '2026-12-12 10:00:00');

    const n = wechatNotify(out, 2000, { eventId: 'EV-SIG-1', badSig: true });
    const res = await PAY.notify('wechat-native', n.headers, n.body);
    const o = order(r.order_id);
    /* ★ 这里**不能**按 event_key='EV-SIG-1' 去找 —— 验签失败时 eventKey 不可信，
       代码会退回用 body 的 sha1 当键（这是对的：未验签的报文里写什么都不能当真）。
       所以按 sig_ok=0 找最近一条。 */
    const pe = d.prepare("SELECT sig_ok,note,body,event_key FROM pay_events WHERE channel='wechat-native' AND sig_ok=0 ORDER BY id DESC LIMIT 1").get();

    const good = res.ok === false && (res.reply || {}).status === 400
      && o.status === 'pending' && pe && Number(pe.sig_ok) === 0
      && /验签失败/.test(pe.note || '') && String(pe.body || '').length > 50
      && /^h:[0-9a-f]{40}$/.test(String(pe.event_key || ''));
    if (good) ok('T9', '签错人的回调 → 400；但原文照旧落进 pay_events（sig_ok=0 留证，方便查是谁在打）');
    else no('T9', '验签失败处理不对：' + J({ res, st: o.status, pe: pe && { s: pe.sig_ok, n: pe.note, bl: String(pe.body || '').length } }));
  }

  /* ── T10 超时关单释放库存 + 关单后回调留痕 ───────────────────────────── */
  {
    const cid = 9004;
    SHOP.setStock(cid, 5);
    const r = SHOP.createOrder({ items: [{ content_id: cid, qty: 1, price: 3000, title: '会过期' }] });
    const s0 = stock(cid);

    /* 模拟"钱在这时候才到"：先关单，再推回调 */
    const out = 'OUT-T10-' + Date.now();
    d.prepare(`INSERT INTO pay_sessions (order_id,channel,out_trade_no,amount,status,created_at)
      VALUES (?,?,?,?,'created',?)`).run(r.order_id, 'wechat-native', out, 3000, '2026-12-12 10:00:00');
    const cl = SHOP.setStatus(r.order_id, 'closed');
    const s1 = stock(cid);

    const n = wechatNotify(out, 3000, { eventId: 'EV-LATE-1' });
    const res = await PAY.notify('wechat-native', n.headers, n.body);
    const o = order(r.order_id);
    const pe = d.prepare("SELECT note FROM pay_events WHERE event_key='EV-LATE-1'").get();
    const s2 = stock(cid);

    const good = r.ok && s0.reserved === 1 && cl.ok && !!order(r.order_id).closed_at
      && s1.stock === 5 && s1.reserved === 0 && s1.avail === 5
      && res.ok === true && o.status === 'closed'
      && pe && /订单状态跃迁失败/.test(pe.note || '') && s2.stock === 5;
    if (good) {
      ok('T10', `超时关单：reserved 1→0、stock 仍 5（货还在）；关单后钱才到 → 订单不变，pay_events 留痕"订单状态跃迁失败"（人工可追）`);
    } else no('T10', '关单/迟到回调处理不对：' + J({ s0, cl, s1, res, st: o.status, pe, s2 }));
  }

  /* ── T11 退款额度与两级确认 ──────────────────────────────────────────── */
  {
    const id = ord5.order_id;      // T5 那单：amount_paid = 10000 分，状态 paid
    const paid = order(id).amount_paid;

    const a1 = CP.applyRefund(id, 3000, '少发一饼', 1);
    const st1 = order(id).status;
    const ref0 = order(id).amount_refunded;
    const s1 = CP.settleRefund(id, 'RF-001', '线下退');
    const st2 = order(id).status;
    const ref1 = order(id).amount_refunded;

    /* 只退「实付 − 已退」—— 要 50000 会退成 7000，不是 50000 */
    const a2 = CP.applyRefund(id, 50000, '剩下全退', 1);
    const s2 = CP.settleRefund(id, 'RF-002', '');
    const st3 = order(id).status;
    const ref2 = order(id).amount_refunded;

    const a3 = CP.applyRefund(id, 100, '再退一次', 1);

    /* 没付过钱的单不能退 */
    const pend = SHOP.createOrder({ items: [{ content_id: 9014, qty: 1, price: 500, title: '没付' }] });
    const a4 = CP.applyRefund(pend.order_id, 100, 'x', 1);

    const good = a1.ok && a1.amount === 3000 && st1 === 'refunding' && ref0 === 0
      && s1.ok && s1.total_refunded === 3000 && s1.full === false && st2 === 'paid'
      && ref1 === 3000
      && a2.ok && a2.amount === (paid - 3000) && s2.ok && s2.full === true && st3 === 'refunded'
      && ref2 === paid
      && a3.ok === false && a4.ok === false;
    if (good) {
      ok('T11', `退款：申请 3000（额度 10000）→ refunding 且 amount_refunded 仍 0；渠道退成功才转 paid 且只加 3000；再要 50000 被夹到 7000 → 全额退完变 refunded；退完再退/未付款单退款都被拒`);
    } else no('T11', '退款额度或两级确认不对：' + J({ a1, st1, ref0, s1, st2, ref1, a2, s2, st3, ref2, a3, a4 }));
  }

  /* ── T12 优惠券 ──────────────────────────────────────────────────────── */
  {
    const A = CP.saveCoupon({ code: 'T10', kind: 'percent', value: 10, min_amount_fen: 5000, total: 2, per_user: 1 });
    const c1 = CP.checkCoupon('t10', 10000);                     // 小写也应命中
    const c2 = CP.checkCoupon('T10', 4000);                      // 未达门槛
    const c3 = CP.checkCoupon('T10', 10000, { user_id: 7 });

    CP.useCoupon(A.id, 1001, 7, 1000);                           // 7 号用掉唯一一次
    const c4 = CP.checkCoupon('T10', 10000, { user_id: 7 });      // 超每人限用
    CP.useCoupon(A.id, 1002, 8, 1000);                           // 总量 2 用完
    const c5 = CP.checkCoupon('T10', 10000, { user_id: 9 });      // 领完

    const B = CP.saveCoupon({ code: 'BIG', kind: 'fixed', value_fen: 999999 });
    const c6 = CP.checkCoupon('BIG', 10000);                     // 折扣不超过小计

    const C = CP.saveCoupon({ code: 'OLD', kind: 'fixed', value_fen: 100, ends_at: '2000-01-01 00:00:00' });
    const c7 = CP.checkCoupon('OLD', 10000);
    const D = CP.saveCoupon({ code: 'OFF', kind: 'fixed', value_fen: 100, enabled: 0 });
    const c8 = CP.checkCoupon('OFF', 10000);
    const c9 = CP.checkCoupon('NOPE', 10000);

    const good = A.ok && c1.ok && c1.discount === 1000
      && c2.ok === false && /满 ¥50/.test(c2.err || '')
      && c3.ok && c4.ok === false && /用过 1 次/.test(c4.err || '')
      && c5.ok === false && /领完/.test(c5.err || '')
      && B.ok && c6.ok && c6.discount === 10000
      && C.ok && c7.ok === false && /过期/.test(c7.err || '')
      && D.ok && c8.ok === false && /停用/.test(c8.err || '')
      && c9.ok === false && /不存在/.test(c9.err || '');
    if (good) {
      ok('T12', `优惠券六道闸：10% 折 1000 分、未达门槛给"满 ¥50（还差 ¥10.00）"、每人限 1 次、领完 2 张即止、折扣夹到小计、过期/停用/不存在各有话说`);
    } else no('T12', '优惠券校验不对：' + J({ A, c1, c2, c3, c4, c5, B, c6, C, c7, D, c8, c9 }));
  }

  /* ── T13 导出对账（BOM / 收款主体 / 公式注入）────────────────────────── */
  {
    /* 买家自己能填的字段故意塞一个公式 */
    const r = SHOP.createOrder({
      items: [{ content_id: 9015, qty: 1, price: 100, title: '导出用' }],
      ship: { name: "=cmd|'/c calc'!A1", tel: '13800000000', addr: '勐海县, 某路 "3" 号' },
      remark: '有,逗号 和 "引号"',
    });
    SHOP.setStatus(r.order_id, 'paid', { amount_paid: 100 });

    const csv = CP.exportCsv({});
    const lines = csv.replace(/^\uFEFF/, '').split('\r\n');
    const head = lines[0].split(',');
    const row = lines.find(x => x.includes('13800000000')) || '';

    const okBom = csv.charCodeAt(0) === 0xFEFF;
    const okSubject = head[0] === '收款主体' && lines[1] && lines[1].startsWith('云南后月茶业');
    const okFormula = row.includes("'=cmd|'/c calc'!A1");
    const okQuote = row.includes('"勐海县, 某路 ""3"" 号"');
    const verdict = okBom && okSubject && okFormula && okQuote;
    if (verdict) {
      ok('T13', `导出对账：带 BOM、第一列是收款主体、收货人里的 =cmd|… 被前导单引号中和、地址里的逗号与引号被正确转义`);
    } else {
      no('T13', '导出 CSV 不对：' + J({ okBom, okSubject, okFormula, okQuote, head: head.slice(0, 3), row: row.slice(0, 160) }));
    }
  }

  /* ── T14 真 HTTP 回调路由 ────────────────────────────────────────────── */
  await httpChecks();

  /* ── 汇总 ────────────────────────────────────────────────────────────── */
  console.log('');
  for (const p of pass) console.log('PASS  ' + p);
  for (const f of fail) console.log('FAIL  ' + f);
  console.log('');
  console.log(`合计 ${pass.length + fail.length} 项：通过 ${pass.length}，失败 ${fail.length}   判决：${fail.length ? 'FAIL' : 'PASS'}`);

  /* ★ 清理（2026-12-12 修）：原来直接 `fs.rmSync(..., {force:true})` 包在 try 里，
     而 Windows 上**句柄没关就删不掉** —— 于是每跑一次都在 %TEMP% 留一个几 MB 的库，
     且失败被 try 静默吞掉，看起来"清干净了"。现在先关连接，再带重试地删。 */
  cleanup(ADB);
  process.exit(fail.length ? 1 : 0);
}

/** 删临时库：关连接 → 最多重试 1.5 秒（子进程刚被 SIGKILL，句柄要一会儿才松） */
function cleanup(ADB) {
  try { ADB.open().close(); } catch (e) { /* 已经关了 */ }
  const sleepSync = (ms) => {
    try { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); } catch (e) { /* 不支持就退化成不停重试 */ }
  };
  for (const f of [TMP + '-wal', TMP + '-shm', TMP]) {
    for (let i = 0; i < 15; i++) {
      try { fs.rmSync(f, { force: true }); break; } catch (e) { sleepSync(100); }
    }
  }
}

/**
 * T14：起真 server，从 HTTP 层打回调。
 *
 * ★ 为什么单元层已经测过还要再测一遍 HTTP：
 *   回调这条路最容易死的地方**不在逻辑里**，在"原始 body 有没有被改写"。
 *   只要 server 在 `PAY.notify` 之前把 body 解析再序列化一次（哪怕只是
 *   `JSON.parse` → `JSON.stringify`），签名立刻对不上，而报错是"验签失败"，
 *   会让人去查密钥 —— 查一天也查不出是 body 被动了。
 */
async function httpChecks() {
  const { spawn } = require('node:child_process');
  const PORT = 3421;
  const TMP2 = TMP;
  const ADB = require(path.join(ROOT, 'lib', 'admin-db'));
  const SHOP = require(path.join(ROOT, 'lib', 'shop'));
  const d = ADB.open();

  /* 在子进程起来之前先造好一单待付款 */
  const r = SHOP.createOrder({ items: [{ content_id: 9016, qty: 1, price: 4200, title: 'HTTP 用' }] });
  const out = 'OUT-HTTP-' + Date.now();
  d.prepare(`INSERT INTO pay_sessions (order_id,channel,out_trade_no,amount,status,created_at)
    VALUES (?,?,?,?,'created',?)`).run(r.order_id, 'wechat-native', out, r.amount_total, '2026-12-12 10:00:00');

  const env = { ...process.env, PORT: String(PORT), HOST: '127.0.0.1', CONTENT_DB: TMP2, PUBLIC_ORIGIN: 'http://127.0.0.1:' + PORT };
  const p = spawn(process.execPath, [path.join(ROOT, 'server.js')], { env, stdio: ['ignore', 'pipe', 'pipe'], cwd: ROOT });
  let outLog = '';
  p.stdout.on('data', (c) => { outLog += c.toString(); });
  p.stderr.on('data', (c) => { outLog += c.toString(); });

  const waitPort = async () => {
    for (let i = 0; i < 60; i++) {
      const up = await new Promise((res) => {
        const s = net.connect(PORT, '127.0.0.1');
        s.once('connect', () => { s.destroy(); res(true); });
        s.once('error', () => { s.destroy(); res(false); });
      });
      if (up) return true;
      await new Promise(x => setTimeout(x, 250));
    }
    return false;
  };

  const post = async (u, headers, body) => {
    const resp = await fetch('http://127.0.0.1:' + PORT + u, {
      method: 'POST', headers, body, signal: AbortSignal.timeout(20000),
    });
    return { status: resp.status, body: await resp.text() };
  };

  try {
    if (!await waitPort()) { no('T14', 'server 起不来：' + outLog.slice(-400)); return; }

    const n = wechatNotify(out, r.amount_total, { eventId: 'EV-HTTP-1' });
    const a = await post('/pay/notify/wechat-native', n.headers, n.body);   // 正常回调
    const b = await post('/pay/notify/wechat-native', n.headers, n.body);   // 重复
    const bad = wechatNotify(out, r.amount_total, { eventId: 'EV-HTTP-2', badSig: true });
    const c = await post('/pay/notify/wechat-native', bad.headers, bad.body);
    const e = await post('/pay/notify/nope-channel', { 'content-type': 'application/json' }, '{}');

    const o = d.prepare('SELECT status,amount_paid FROM orders WHERE id=?').get(r.order_id);
    const good = a.status === 204 && b.status === 204 && c.status === 400 && e.status === 404
      && o.status === 'paid';
    if (good) {
      ok('T14', `真 HTTP：正常回调 204 → 重复回调 204（幂等）→ 坏签名 400 → 未知渠道 404；订单落成 ${o.status}（原始 body 没被改写，否则签名必错）`);
    } else {
      no('T14', 'HTTP 回调层不对：' + J({ a: a.status, b: b.status, c: c.status, e: e.status, o }));
    }
  } catch (err) {
    no('T14', 'HTTP 检查异常：' + (err && err.message));
  } finally {
    /* 一定要 kill：留一个占着端口的 node 进程，下一轮再跑就起不来了。
       而且**要等它真的退出** —— 否则它占着临时库的句柄，后面清理会删不掉。 */
    try { p.kill('SIGKILL'); } catch (e) { /* 已退出 */ }
    await new Promise(r => {
      if (p.exitCode !== null || p.signalCode) return r();
      p.once('exit', r);
      setTimeout(r, 1500);
    });
  }
}

main().catch((e) => { console.error('闸门自身异常：', (e && e.stack) || e); process.exit(1); });

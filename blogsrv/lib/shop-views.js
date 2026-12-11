'use strict';
/* ============================================================================
   购物车与结账（2026-12-03 · B5）
   ----------------------------------------------------------------------------
   ★★ 为什么购物车/结账**不走主题**：
     五个企业站主题各写一遍结账页，必然五个样子、五套 bug，
     而且客户换了主题要重新验一次支付流程 —— 那是灾难。
     结账是"收钱的页面"，它应该只有一个样子：清楚、少干扰、不容易填错。

   ★★★ 不用前端渲染、不用 localStorage 存购物车：
     · 购物车存 **cookie（签名过的）**：关掉 JS 也能用，换设备就没了（可接受）
     · 结账是**纯 SSR 表单 + POST 303 回跳**：没有 JS 也能下单
     · 为什么不用 localStorage：客户在手机上加了购物车，换成电脑打开就没了，
       而"我明明加了"是投诉率最高的一类。

   ★ cookie 格式：`c=<cid>:<qty>,<cid>:<qty>|<签名>`
     签名用 HMAC，防止客户手改成 0.01 元 ——
     ★ 但**价格绝不从 cookie 读**：cookie 只存"买什么、买几件"，
       价格一律回库现查。签名只是防止数量被改成负数刷单。
   ========================================================================== */

const crypto = require('crypto');
const ADB = () => require('./admin-db');
const S = require('./shop');

const esc = s => String(s == null ? '' : s)
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;').replace(/'/g, '&#39;');

const COOKIE = 'lvcart';
const MAXQTY = 999;

function secret() {
  /* 用库里已经存在的密钥（有就复用），没有就用一个稳定的 ——
     ★ 不能每次启动随机生成：那样重启后所有购物车都验签失败，
       客户会看到"购物车空了"，以为我们丢了他的东西。 */
  try {
    const v = ADB().getOption('shop.cart_secret');
    if (v && String(v).length >= 16) return String(v);
  } catch (e) { /* 库还没建 */ }
  const s = crypto.randomBytes(16).toString('hex');
  try { ADB().setOption('shop.cart_secret', s); } catch (e) { /* 写不进去就用临时的 */ }
  return s;
}

function sign(body) {
  return crypto.createHmac('sha256', secret()).update(body).digest('hex').slice(0, 16);
}

/** 解析 cart cookie → [{content_id, qty}] */
function parse(raw) {
  const s = String(raw || '');
  if (!s) return [];
  const i = s.lastIndexOf('|');
  if (i < 0) return [];
  const body = s.slice(0, i);
  const mac = s.slice(i + 1);
  if (sign(body) !== mac) return [];              // 被改过 → 当空车（不报错，不吓客户）
  const out = [];
  for (const part of body.split(',')) {
    const [cid, q] = part.split(':');
    const id = Number(cid);
    const n = Math.max(1, Math.min(MAXQTY, Number(q) || 0));
    if (!id || !n) continue;
    if (out.some(x => x.content_id === id)) continue;
    out.push({ content_id: id, qty: n });
  }
  return out;
}

function serialize(items) {
  const body = (items || []).map(x => x.content_id + ':' + x.qty).join(',');
  if (!body) return '';
  return body + '|' + sign(body);
}

function setCookie(res, items) {
  const v = serialize(items);
  const maxAge = 60 * 60 * 24 * 30;               // 30 天
  res.setHeader('Set-Cookie', COOKIE + '=' + encodeURIComponent(v)
    + '; Path=/; Max-Age=' + maxAge + '; SameSite=Lax' + (process.env.NODE_ENV === 'production' ? '; Secure' : ''));
}

/* ── 取商品真实信息（价格回库查，绝不从 cookie 读）────────────────────── */

function loadItems(items) {
  const d = ADB().open();
  const out = [];
  for (const it of items) {
    let row = null;
    try {
      row = d.prepare("SELECT id,title,slug,status,type FROM contents WHERE id=? AND type='product' AND deleted_at IS NULL").get(it.content_id);
    } catch (e) { row = null; }
    if (!row || row.status !== 'publish') continue;   // 下架的商品不进结算

    let price = 0, sku = '', cover = '';
    try {
      const CM = require('./content-model');
      const vals = CM.readValues(row.id) || {};
      price = S.yuanToFen(vals.price || 0);
      sku = vals.sku || '';
      cover = vals.cover || '';
    } catch (e) { /* 没有字段就读 0 */ }

    const st = S.stockOf(row.id);
    out.push({
      content_id: row.id, title: row.title, slug: row.slug, price, sku, cover,
      qty: it.qty, subtotal: price * it.qty,
      avail: st.configured ? st.avail : null,      // null = 不限库存
      off: st.configured && st.avail <= 0,
    });
  }
  return out;
}

/* ── 页面 ─────────────────────────────────────────────────────────────── */

function money(fen) {
  return '¥' + (Number(fen) / 100).toFixed(2);
}

function page(body, title, extraHead) {
  /* ★ 结账页自己一套极简样式（内联，不依赖主题）：
     主题的 CSS 里有大量装饰，收钱的页面越简单越好。 */
  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)}</title>
<meta name="robots" content="noindex,nofollow">
<style>
:root{--ink:#1f2328;--ink2:#4a5361;--line:#e3e6ea;--bg:#fafaf8;--brand:#1f6ad4;--warn:#c0392b}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--ink);
  font:16px/1.7 -apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif}
.wrap{max-width:880px;margin:0 auto;padding:28px 20px 72px}
h1{font-size:24px;margin:0 0 20px}
h2{font-size:17px;margin:28px 0 12px}
a{color:var(--brand)}
.card{background:#fff;border:1px solid var(--line);border-radius:10px;padding:18px 20px;margin-bottom:16px}
table{width:100%;border-collapse:collapse}
th,td{text-align:left;padding:10px 8px;border-bottom:1px solid var(--line);font-size:15px}
th{font-size:13px;color:var(--ink2);font-weight:400}
td.n,th.n{text-align:right;font-variant-numeric:tabular-nums}
.sum{display:flex;justify-content:space-between;padding:6px 0;font-size:15px}
.sum.total{font-size:19px;font-weight:700;border-top:1px solid var(--line);margin-top:8px;padding-top:12px}
label{display:block;font-size:14px;color:var(--ink2);margin:14px 0 6px}
input,select,textarea{width:100%;padding:11px 12px;font-size:16px;border:1px solid var(--line);
  border-radius:8px;background:#fff;color:var(--ink);font-family:inherit}
input:focus,select:focus,textarea:focus{outline:2px solid var(--brand);outline-offset:-1px}
.btn{display:inline-block;padding:13px 26px;font-size:16px;font-weight:700;border:0;border-radius:8px;
  background:var(--brand);color:#fff;cursor:pointer;text-decoration:none}
.btn.ghost{background:#fff;color:var(--ink);border:1px solid var(--line)}
.row2{display:grid;grid-template-columns:1fr 1fr;gap:12px}
.muted{color:var(--ink2);font-size:14px}
.err{background:#fdecea;border:1px solid #f5c6c0;color:var(--warn);padding:12px 14px;border-radius:8px;margin-bottom:16px}
.empty{text-align:center;padding:48px 0;color:var(--ink2)}
@media(max-width:640px){.row2{grid-template-columns:1fr}.wrap{padding:20px 14px 60px}}
</style>
${extraHead || ''}
</head>
<body><div class="wrap">${body}</div></body>
</html>`;
}

/** 购物车页 */
function cartPage(ctx, items) {
  const rows = loadItems(items);
  if (!rows.length) {
    return page(`<h1>购物车</h1><div class="card empty">
      <p>购物车是空的。</p>
      <p><a class="btn ghost" href="/">回去看看</a></p></div>`, '购物车');
  }
  const goods = rows.reduce((s, x) => s + x.subtotal, 0);

  const trs = rows.map(x => `<tr>
  <td><a href="/product/${esc(x.slug)}.html">${esc(x.title)}</a>
    ${x.off ? '<div class="muted" style="color:#c0392b">暂时缺货</div>' : ''}
    ${x.avail !== null && x.avail > 0 && x.avail < x.qty ? `<div class="muted">只剩 ${x.avail} 件</div>` : ''}</td>
  <td class="n">${money(x.price)}</td>
  <td class="n">
    <form method="post" action="/cart/set" style="display:inline">
      <input type="hidden" name="cid" value="${x.content_id}">
      <input type="number" name="qty" value="${x.qty}" min="1" max="${MAXQTY}"
        style="width:74px;padding:6px 8px;font-size:15px" onchange="this.form.submit()">
    </form>
  </td>
  <td class="n">${money(x.subtotal)}</td>
  <td class="n">
    <form method="post" action="/cart/del" style="display:inline">
      <input type="hidden" name="cid" value="${x.content_id}">
      <button class="btn ghost" style="padding:6px 12px;font-size:13px" type="submit">移除</button>
    </form>
  </td>
</tr>`).join('');

  return page(`<h1>购物车</h1>
<div class="card">
  <table><thead><tr><th>商品</th><th class="n">单价</th><th class="n">数量</th><th class="n">小计</th><th></th></tr></thead>
  <tbody>${trs}</tbody></table>
  <div class="sum total"><span>合计</span><span>${money(goods)}</span></div>
</div>
<p><a class="btn" href="/checkout">去结算</a>
   <a class="btn ghost" href="/" style="margin-left:8px">继续逛逛</a></p>
<p class="muted">运费与优惠在下一步算。</p>`, '购物车');
}

/** 结账页 */
function checkoutPage(ctx, items, err, opt) {
  const o = opt || {};
  const rows = loadItems(items);
  const goods = rows.reduce((s, x) => s + x.subtotal, 0);
  const ship = goods >= Number(ADB().getOption('shop.free_ship_over') || 19900) ? 0
    : Number(ADB().getOption('shop.ship_fee') || 0);
  /* 优惠（2026-12-03 · B7）：码对了才减，减多少由服务端算 */
  const disc = Math.min(goods, Math.max(0, Number(o.discount) || 0));
  const total = goods + ship - disc;

  const trs = rows.map(x => `<tr>
  <td>${esc(x.title)}</td><td class="n">${x.qty}</td><td class="n">${money(x.subtotal)}</td></tr>`).join('');

  return page(`<h1>填收货信息</h1>
${err ? `<div class="err">${esc(err)}</div>` : ''}
<div class="card">
  <table><thead><tr><th>商品</th><th class="n">数量</th><th class="n">小计</th></tr></thead>
  <tbody>${trs}</tbody></table>
  <div class="sum"><span>商品小计</span><span>${money(goods)}</span></div>
  <div class="sum"><span>运费${ship ? '' : '（已满额免运费）'}</span><span>${ship ? money(ship) : '¥0.00'}</span></div>
  ${disc ? `<div class="sum" style="color:#1f6ad4"><span>优惠${o.coupon_code ? '（' + esc(o.coupon_code) + '）' : ''}</span><span>−${money(disc)}</span></div>` : ''}
  <div class="sum total"><span>应付</span><span>${money(total)}</span></div>
  <form method="post" action="/checkout/coupon" style="margin-top:14px;display:flex;gap:8px">
    <input type="text" name="code" value="${esc(o.coupon_code || '')}" placeholder="优惠码（选填）"
      style="flex:1;text-transform:uppercase">
    <button class="btn ghost" type="submit">用这个码</button>
  </form>
  ${o.coupon_msg ? `<p class="muted" style="margin:8px 0 0">${esc(o.coupon_msg)}</p>` : ''}
</div>

<form method="post" action="/checkout/do" class="card">
  <input type="hidden" name="coupon_code" value="${esc(o.coupon_code || '')}">
  <label>收货人</label><input type="text" name="name" required maxlength="40">
  <label>手机号</label><input type="tel" name="tel" required maxlength="30">
  <div class="row2">
    <div><label>省</label><input type="text" name="province" maxlength="30"></div>
    <div><label>市</label><input type="text" name="city" maxlength="30"></div>
  </div>
  <div class="row2">
    <div><label>区/县</label><input type="text" name="district" maxlength="30"></div>
    <div><label>备注<span class="muted">选填</span></label><input type="text" name="remark" maxlength="200"></div>
  </div>
  <label>详细地址</label><input type="text" name="addr" required maxlength="200">
  <p style="margin-top:22px"><button class="btn" type="submit">提交订单</button>
     <a class="btn ghost" href="/cart" style="margin-left:8px">回购物车</a></p>
  <p class="muted" style="margin-top:12px">提交后选支付方式。价格以提交那一刻为准。</p>
</form>`, '结算');
}

/** 下单成功页（尚未支付） */
function orderPage(order, payHtml) {
  const st = S.STATUS[order.status] || { label: order.status };
  return page(`<h1>订单已提交</h1>
<div class="card">
  <div class="sum"><span>订单号</span><b>${esc(order.order_no)}</b></div>
  <div class="sum"><span>状态</span><b>${esc(st.label)}</b></div>
  <div class="sum"><span>应付</span><b>${money(order.amount_total)}</b></div>
  ${order.amount_paid ? `<div class="sum"><span>已付</span><b>${money(order.amount_paid)}</b></div>` : ''}
</div>
${payHtml || ''}
<p class="muted">订单号请记下。付完款后我们会尽快安排发货。</p>`, '订单 ' + order.order_no);
}

module.exports = {
  COOKIE, parse, serialize, setCookie, loadItems,
  cartPage, checkoutPage, orderPage, page, money, esc,
};

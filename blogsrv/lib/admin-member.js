'use strict';
/* ============================================================================
   后台 · 会员与付费墙（2026-12-12 · P2-2）
   ----------------------------------------------------------------------------
   一个页面回答站主四件事：
     ① 我的会员卖多少钱、买多久
     ② 现在有多少会员、谁快到期
     ③ 哪些文章在收费、试读多少
     ④ 有人线下付了钱/我要送一个朋友 → 手动开通

   ★★ 价格存在 `blogs` 表的两列（`member_price` / `member_months`），
     不是全局 options —— 十个子域博客共用一个进程，放全局就是
     "A 站改价把 B 站也改了"，而两个站的主人根本不是一个人（理由同 lib/paywall.js）。

   ★ 手动开通走 `paywall.extend`，与订单审核通过走**同一句**续期逻辑。
     两处各写一份"加 12 个月"= 两处会各算出不同的到期日，
     而用户只认他自己看到的那个日期。
   ========================================================================== */

const U = require('./admin');
const { esc } = require('./md');
const B = require('./billing');

const { fmtDate, notice } = U;

/** 当前博客 id。**只从这里取**，不接受表单/查询串传进来的值 ——
 *  接受的话，一个博主能给自己开别人站的会员，或者把别人停掉。 */
function curBid(ctx) {
  try {
    const fromHost = Number(require('./blog-host').blogId());
    if (fromHost) return fromHost;
  } catch (e) { /* 没有 ALS 上下文（脚本里） */ }
  return Number(ctx && ctx.blogId) || 1;
}

function yuan(fen) {
  const n = Number(fen) || 0;
  const y = n / 100;
  return '¥' + (Number.isInteger(y) ? String(y) : y.toFixed(2));
}

function fmtDay(iso) {
  const t = Date.parse(String(iso || ''));
  if (!Number.isFinite(t)) return '';
  const d = new Date(t);
  return d.getUTCFullYear() + '-'
    + String(d.getUTCMonth() + 1).padStart(2, '0') + '-'
    + String(d.getUTCDate()).padStart(2, '0');
}

function daysLeft(iso) {
  const t = Date.parse(String(iso || ''));
  if (!Number.isFinite(t)) return null;
  return Math.ceil((t - Date.now()) / 86400000);
}

/**
 * @param {object} ctx  { url, me, blogId, platform }
 */
function page(ctx) {
  const PW = require('./paywall');
  const bid = curBid(ctx);
  const money = PW.priceInfo(bid);
  const members = PW.listMembers(bid, 300);
  const items = PW.listItems(bid);
  const activeN = PW.activeMemberCount(bid);
  const paidN = PW.paidCount(bid);

  const msg = ctx.url.searchParams.get('msg') || '';
  const err = ctx.url.searchParams.get('err') || '';
  const note = notice(msg ? 'ok' : 'err', msg || err);

  /* ── 会员列表 ─────────────────────────────────────────────────────────── */
  const nowIso = new Date().toISOString();
  const rows = members.map(m => {
    const live = String(m.ends_at || '') > nowIso;
    const d = daysLeft(m.ends_at);
    const soon = live && Number.isFinite(d) && d <= 7;
    return `<tr>
  <td class="anowrap"><code>${Number(m.user_id) || 0}</code></td>
  <td class="anowrap">${esc(fmtDay(m.ends_at))}</td>
  <td class="anowrap">${live
    ? `<span class="atag publish">还有 ${Number.isFinite(d) ? d : '-'} 天</span>`
    : '<span class="atag draft">已过期</span>'}
    ${soon ? '<span class="atag draft">快到</span>' : ''}</td>
  <td class="anowrap amuted">${esc(String(m.source || ''))}</td>
  <td class="anowrap amuted">${m.order_no ? `<a class="alink" href="/upgrade/${esc(m.order_no)}">${esc(m.order_no)}</a>` : '—'}</td>
  <td class="anowrap">
    <form method="post" action="/admin/member/do" style="display:inline"
          onsubmit="return confirm('确定把这位的会员立即停掉？')">
      <input type="hidden" name="op" value="revoke">
      <input type="hidden" name="user_id" value="${Number(m.user_id) || 0}">
      <button class="abtn ghost sm" type="submit">停掉</button>
    </form>
  </td>
</tr>`;
  }).join('');

  /* ── 收费文章清单 ─────────────────────────────────────────────────────── */
  const itemRows = items.map(it => {
    const len = it.free_chars > 0 ? it.free_chars + ' 字' : (Number(it.free_pct) || 35) + '%';
    return `<tr>
  <td>${it.slug
    ? `<a class="alink" href="/${esc(it.slug)}.html" target="_blank" rel="noopener">${esc(it.title || '(无标题)')}</a>`
    : esc(it.title || '(文章已删除)')}</td>
  <td class="anowrap"><span class="atag ${it.on_ ? 'publish' : 'draft'}">${it.on_ ? '收费' : '停用'}</span></td>
  <td class="anowrap amuted">${esc(len)}</td>
  <td class="anowrap amuted">${it.price > 0 ? esc(yuan(it.price)) : '只对会员'}</td>
  <td class="anowrap">${it.content_id
    ? `<a class="abtn ghost sm" href="/admin/posts/${Number(it.content_id)}">改</a>` : ''}</td>
</tr>`;
  }).join('');

  const body = `
<div class="ahead">
  <h1 class="ah1">会员与付费墙</h1>
  <div class="ahead-act">
    <a class="abtn ghost" href="/member" target="_blank" rel="noopener">看看订阅页</a>
  </div>
</div>
${note}

<section class="acard">
  <div class="acard-h"><h2>会员价</h2></div>
  <div class="acard-b">
    <form method="post" action="/admin/member/do">
      <input type="hidden" name="op" value="price">
      <div class="afield tight">
        <label for="pmPrice">一年多少钱<span class="amuted">— 元。填 0 = 这个站不卖会员</span></label>
        <input id="pmPrice" type="number" name="price" min="0" step="1"
               value="${Number.isInteger(money.amount / 100) ? money.amount / 100 : (money.amount / 100).toFixed(2)}">
      </div>
      <div class="afield tight">
        <label for="pmMonths">一次买几个月</label>
        <input id="pmMonths" type="number" name="months" min="1" max="120" value="${money.months}">
      </div>
      <button class="abtn primary" type="submit">保存</button>
      <span class="amuted" style="margin-left:10px">
        现在：<b>${esc(yuan(money.amount))}</b> / ${money.months} 个月。
        已经是会员的人续费从**到期那天**往后加，不会把剩下的天数冲掉。
      </span>
    </form>
    <p class="amuted ahint" style="margin-top:12px">
      收款方式沿用「设置 → 收款」里的支付宝账号（现在：${esc(B.payee().alipay)}）。
      读者下单 → 转账 → 传截图 → 你在这里审核通过 → 他立刻能读全文。
    </p>
  </div>
</section>

<section class="acard">
  <div class="acard-h"><h2>手动开通一位</h2></div>
  <div class="acard-b">
    <p class="amuted ahint" style="margin:0 0 12px">
      有人在微信上直接付了钱，或者你要送一个朋友，用这里。
      <b>不需要有订单</b>，填账号 ID 就行。
    </p>
    <form method="post" action="/admin/member/do">
      <input type="hidden" name="op" value="grant">
      <div class="afield tight">
        <label for="pmUid">账号 ID<span class="amuted">— 在「用户」里能看到</span></label>
        <input id="pmUid" type="number" name="user_id" min="1" required>
      </div>
      <div class="afield tight">
        <label for="pmGrant">加几个月</label>
        <input id="pmGrant" type="number" name="months" min="1" max="120" value="${money.months}">
      </div>
      <button class="abtn primary" type="submit">开通</button>
    </form>
  </div>
</section>

<section class="acard">
  <div class="acard-h"><h2>会员名单<span class="amuted">— 有效 ${activeN} 位 / 共 ${members.length} 条记录</span></h2></div>
  <div class="acard-b">
    ${members.length ? `
    <table class="atable" style="width:100%;border-collapse:collapse;font-size:13px">
      <thead><tr>
        <th style="text-align:left;padding:8px 6px">账号</th>
        <th style="text-align:left;padding:8px 6px">到期</th>
        <th style="text-align:left;padding:8px 6px">状态</th>
        <th style="text-align:left;padding:8px 6px">来源</th>
        <th style="text-align:left;padding:8px 6px">订单</th>
        <th></th>
      </tr></thead>
      <tbody>${rows}</tbody>
    </table>`
      : '<p class="amuted" style="margin:0;line-height:1.9">还没有会员。把某篇文章设成会员文章之后，读者就能在 <code>/member</code> 订阅。</p>'}
  </div>
</section>

<section class="acard">
  <div class="acard-h"><h2>收费文章<span class="amuted">— 现在 ${paidN} 篇在收（只算已发布）</span></h2></div>
  <div class="acard-b">
    ${items.length ? `
    <table style="width:100%;border-collapse:collapse;font-size:13px">
      <thead><tr>
        <th style="text-align:left;padding:8px 6px">标题</th>
        <th style="text-align:left;padding:8px 6px">状态</th>
        <th style="text-align:left;padding:8px 6px">试读</th>
        <th style="text-align:left;padding:8px 6px">单篇价</th>
        <th></th>
      </tr></thead>
      <tbody>${itemRows}</tbody>
    </table>`
      : `<p class="amuted" style="margin:0;line-height:1.9">
      还没有收费文章。打开任意一篇文章，右栏有「付费墙」卡片 ——
      勾上「会员文章」并保存，读者就只能看到开头了。</p>`}
  </div>
</section>`;

  return { title: '会员与付费墙', active: 'member', body, currentPath: '/admin/member' };
}

/**
 * POST 分派（`/admin/member/do`）。三种 op，全部同一个入口：
 *   price  改价
 *   grant  手动开通
 *   revoke 停掉
 * ★ 全部按当前 blogId 收口 —— 不接受表单里传来的 blog_id，
 *   否则一个博主能给自己开别人站的会员（或反过来把别人停掉）。
 */
async function post(ctx, f) {
  const PW = require('./paywall');
  const bid = curBid(ctx);
  const op = String(f.op || '');
  const back = '/admin/member';

  if (op === 'price') {
    const yuanVal = Number(String(f.price == null ? '' : f.price).trim());
    if (!Number.isFinite(yuanVal) || yuanVal < 0) {
      return { redirect: back + '?err=' + encodeURIComponent('价格填一个不小于 0 的数') };
    }
    /* ★ 元 → 分。`Math.round(199.9 * 100)` 而不是 `199.9 * 100 | 0`：
       浮点乘完可能落在 19989.999999，取整会少一分钱。
       （钱的事一律整数分，见 lib/shop.js 的三条铁律。） */
    const r = PW.setPrice(bid, Math.round(yuanVal * 100), Number(f.months) || 12);
    if (!r.ok) return { redirect: back + '?err=' + encodeURIComponent(r.err || '没存上') };
    return { redirect: back + '?msg=' + encodeURIComponent(
      '价格已保存：' + yuan(r.amount) + ' / ' + r.months + ' 个月') };
  }

  if (op === 'grant') {
    const uid = Number(f.user_id) || 0;
    if (!uid) return { redirect: back + '?err=' + encodeURIComponent('要填账号 ID') };
    const r = PW.extend(bid, uid, Number(f.months) || 12, 'grant', '');
    if (!r.ok) return { redirect: back + '?err=' + encodeURIComponent(r.err || '没加上') };
    return { redirect: back + '?msg=' + encodeURIComponent(
      '账号 ' + uid + ' 已开通，有效期到 ' + fmtDay(r.ends_at)) };
  }

  if (op === 'revoke') {
    const uid = Number(f.user_id) || 0;
    if (!uid) return { redirect: back + '?err=' + encodeURIComponent('没指定账号') };
    const r = PW.revoke(bid, uid, 'admin');
    if (!r.ok) return { redirect: back + '?err=' + encodeURIComponent(r.err || '没停掉') };
    return { redirect: back + '?msg=' + encodeURIComponent('已停掉账号 ' + uid + ' 的会员') };
  }

  return { redirect: back + '?err=' + encodeURIComponent('不认识这个操作') };
}

module.exports = { page, post, yuan, fmtDay };

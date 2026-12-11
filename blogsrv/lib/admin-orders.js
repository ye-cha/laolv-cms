'use strict';
/* ============================================================================
   后台 · 订单审核（2026-12-07 老吕第 1 条）
   ----------------------------------------------------------------------------
   老吕要的是「第一时间推送给我」，落到后台就是这一页：
   打开就是待审队列，每一条都带付款截图，两个按钮（通过/驳回）。

   ★★ 为什么这一页必须显示截图：审核的本质是"钱到底到没到"。
     只给单号金额让人去支付宝翻账单，等于让他每天做一次人工对账 ——
     看一眼截图就能判断的事，不要变成两步。

   ★ 通过以后 **不是** 只改订单状态：blogs.plan/paid_until 要一起改，
     而且是同一个事务（见 billing.approve）。
   ========================================================================== */

const { esc } = require('./md');
const B = require('./billing');
const PUSH = require('./push');

function fmt(s) {
  const t = String(s || '');
  if (!t) return '—';
  return t.slice(0, 16).replace('T', ' ');
}

function ordersPage(ctx) {
  const base = String((ctx && ctx.base) || '');
  const q = String((ctx && ctx.query) || '');
  const msg = String((ctx && ctx.msg) || '');
  const err = String((ctx && ctx.err) || '');

  let rows = [];
  let readErr = '';
  try {
    /* 待审的在最前；其余按新到旧。一次取 200 条足够 —— 这是年费订单，
       不会一天几百张。真到那个量，早就该接支付回调了。 */
    rows = B.db().prepare(`SELECT * FROM site_orders
      ORDER BY CASE status WHEN 'review' THEN 0 ELSE 1 END, id DESC LIMIT 200`).all();
  } catch (e) {
    readErr = String((e && e.message) || e);
    console.error('[admin/orders] 读订单失败：' + readErr);
  }

  const pend = rows.filter(r => String(r.status) === 'review');
  const cfg = PUSH.cfg();

  const pushBox = `<section class="acard">
  <div class="acard-h"><h2>新订单提醒</h2></div>
  <div class="acard-b">
    <p class="amuted" style="margin:0 0 10px;line-height:1.8">
      有人传付款截图时，会往这里配的通道发一条消息 —— 微信直接弹，不用守着后台。
      <br>★ 微信没有给**个人号**开接口，所以到个人微信只有三条合法路径（见下面表格）。
      ${cfg.url || (cfg.secret && cfg.agent) ? '<br><b>当前：' + esc(cfg.kind === 'auto' ? '自动识别' : cfg.kind) + '，已配。</b>' : '<br><b style="color:#8e1f19">还没配，现在只能靠后台红点。</b>'}
    </p>
    <details class="amuted" style="margin:0 0 14px">
      <summary style="cursor:pointer;font-weight:600;color:var(--ink,#14181d)">三条到个人微信的路，怎么选、去哪儿拿</summary>
      <table style="width:100%;border-collapse:collapse;margin:10px 0;font-size:13px">
        <thead><tr style="text-align:left;color:var(--ink3,#616a75)">
          <th style="padding:6px 8px 6px 0">通道</th><th style="padding:6px 8px 6px 0">限额</th>
          <th style="padding:6px 8px 6px 0">你去哪儿拿</th><th style="padding:6px 0">填在哪</th>
        </tr></thead>
        <tbody>
          <tr><td style="padding:6px 8px 6px 0"><b>PushPlus</b><br><span style="color:#616a75">最快</span></td>
            <td style="padding:6px 8px 6px 0">200 条/天</td>
            <td style="padding:6px 8px 6px 0">pushplus.plus 微信扫码登录<br>首页「一对一推送」里的 token</td>
            <td style="padding:6px 0">地址栏填<br><code>https://www.pushplus.plus/send?token=你的token</code><br>类型选 pushplus</td></tr>
          <tr><td style="padding:6px 8px 6px 0"><b>Server酱</b><br><span style="color:#616a75">老牌</span></td>
            <td style="padding:6px 8px 6px 0">5–200 条/天</td>
            <td style="padding:6px 8px 6px 0">sct.ftqq.com 微信扫码<br>「SendKey」页拿 key</td>
            <td style="padding:6px 0">地址栏填<br><code>https://sctapi.ftqq.com/你的KEY.send</code><br>类型选 serverchan</td></tr>
          <tr><td style="padding:6px 8px 6px 0"><b>企业微信应用</b><br><span style="color:#616a75">最稳，不限条数</span></td>
            <td style="padding:6px 8px 6px 0">几乎不限</td>
            <td style="padding:6px 8px 6px 0">work.weixin.qq.com 建个企业（个人免费）<br>应用管理 → 自建 → 拿 corpid / secret / agentid<br>再用**手机微信**扫「微信插件」的邀请码</td>
            <td style="padding:6px 0">地址栏填 <code>corpid</code><br>下面填 secret 和 agentid</td></tr>
        </tbody>
      </table>
      <p style="margin:8px 0 0;font-size:12.5px;line-height:1.8;color:#616a75">
        判定只认结果：点「发条测试消息」之后，消息真的弹在微信里才算配好。
        HTTP 200 不算 —— Server酱和 PushPlus 失败时也回 200，只有 body 里的 code 能说明白。
      </p>
    </details>
    <form method="post" action="/admin/orders/push" class="aform">
      <label class="afield"><span>地址 / corpid</span>
        <input name="webhook" type="text" value="${esc(cfg.url)}"
          placeholder="https://www.pushplus.plus/send?token=... 或 企业微信 corpid" style="width:100%">
      </label>
      <label class="afield"><span>类型</span>
        <select name="kind">
          ${['auto', 'pushplus', 'serverchan', 'wxapp', 'wecom', 'dingtalk', 'feishu', 'generic'].map(k =>
            `<option value="${k}"${cfg.kind === k ? ' selected' : ''}>${({
              auto: '自动识别（推荐）', pushplus: 'PushPlus（个人微信）', serverchan: 'Server酱（个人微信）',
              wxapp: '企业微信应用（个人微信，最稳）', wecom: '企业微信群机器人',
              dingtalk: '钉钉群机器人', feishu: '飞书群机器人', generic: '通用 JSON',
            })[k]}</option>`).join('')}
        </select>
      </label>
      <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:10px;margin-top:10px">
        <label class="afield"><span>secret（只企业微信应用要）</span>
          <input name="secret" type="text" value="${esc(cfg.secret || '')}" placeholder="corpsecret" style="width:100%">
        </label>
        <label class="afield"><span>agentid（只企业微信应用要）</span>
          <input name="agent" type="text" value="${esc(cfg.agent || '')}" placeholder="1000002" style="width:100%">
        </label>
        <label class="afield"><span>发给谁</span>
          <input name="touser" type="text" value="${esc(cfg.touser || '@all')}" placeholder="@all" style="width:100%">
        </label>
      </div>
      <div style="display:flex;gap:10px;flex-wrap:wrap;margin-top:12px">
        <button class="abtn primary" type="submit">保存</button>
        <button class="abtn ghost" type="submit" formaction="/admin/orders/test">发条测试消息</button>
      </div>
    </form>
  </div>
</section>`;

  const trs = rows.map(o => {
    const host = String(o.subdomain) + (base ? '.' + base : '');
    const st = String(o.status);
    const isPend = st === 'review';
    const img = o.proof_file
      ? `<a href="${esc(o.proof_file)}" target="_blank" rel="noopener">
           <img src="${esc(o.proof_file)}" alt="付款截图"
             style="width:88px;height:88px;object-fit:cover;border-radius:6px;border:1px solid var(--line,#dfe3e9)">
         </a>`
      : `<span class="amuted" style="font-size:12px">没有截图</span>`;
    const acts = isPend ? `
<form method="post" action="/admin/orders/act" style="display:flex;gap:6px;flex-wrap:wrap">
  <input type="hidden" name="id" value="${Number(o.id)}">
  <input type="hidden" name="op" value="approve">
  <button class="abtn primary" type="submit">通过并开通</button>
</form>
<form method="post" action="/admin/orders/act" style="display:flex;gap:6px;flex-wrap:wrap;margin-top:6px">
  <input type="hidden" name="id" value="${Number(o.id)}">
  <input type="hidden" name="op" value="reject">
  <input name="note" type="text" placeholder="驳回原因（会显示给用户）" value="凭证看不清，麻烦重传一张"
    style="flex:1 1 120px;min-width:0;height:30px;padding:0 8px;font-size:12.5px;border:1px solid var(--line,#dfe3e9);border-radius:6px">
  <button class="abtn ghost" type="submit">驳回</button>
</form>` : `<span class="amuted" style="font-size:12.5px">${esc(B.statusName(st))}${
      st === 'active' ? '<br>' + esc(String(o.ends_at || '').slice(0, 10)) + ' 到期' : ''}</span>`;

    return `<tr${isPend ? ' style="background:rgba(47,111,220,.035)"' : ''}>
  <td>${img}</td>
  <td>
    <b>${esc(host)}</b>
    <div class="amuted" style="font-size:12.5px;margin-top:2px">
      ${o.kind === 'corp' ? '企业站' : '茶博客'} · ${B.yuan(o.amount)}${o.plan === 'sale' ? '（促销价）' : ''}
    </div>
    <div class="amuted" style="font-size:12px;margin-top:2px">订单 ${esc(o.order_no)}</div>
  </td>
  <td class="anowrap" style="font-size:12.5px">
    ${esc(o.payer_name || '—')}
    ${o.pay_note ? `<div class="amuted" style="font-size:12px">${esc(o.pay_note)}</div>` : ''}
    <div class="amuted" style="font-size:12px">${fmt(o.proof_at || o.created_at)}</div>
  </td>
  <td class="anowrap aright">${acts}</td>
</tr>`;
  }).join('');

  const body = `
<div class="ahead">
  <h1 class="ah1">订单${pend.length ? ` <span class="atag">${pend.length} 待审</span>` : ''}</h1>
</div>
<p class="amuted" style="margin:-8px 0 18px;line-height:1.8">
  线上共 <b>${rows.length}</b> 张单，其中 <b>${pend.length}</b> 张等你审。
  通过之后站点立刻变付费、有效期自动顺延（提前续费从原到期日往后加，不重叠）。
</p>
${msg ? `<div class="anote ok">${esc(msg)}</div>` : ''}
${err ? `<div class="anote err">${esc(err)}</div>` : ''}
${readErr ? `<div class="anote err"><b>读订单失败</b>：${esc(readErr)} —— 这不是"没有订单"，是数据库出错。</div>` : ''}
${pushBox}
${rows.length ? `<section class="acard">
  <div class="acard-h"><h2>${pend.length ? '待审核优先' : '全部订单'}</h2></div>
  <div class="acard-b" style="padding:0;overflow-x:auto">
    <table class="atable">
      <thead><tr><th>凭证</th><th>站点</th><th>付款人</th><th class="aright"></th></tr></thead>
      <tbody>${trs}</tbody>
    </table>
  </div>
</section>` : `<section class="acard"><div class="acard-b">
  <p class="amuted">还没有订单。有人在 /pricing 下单、传了截图之后会出现在这里。</p>
</div></section>`}
`;

  return { title: '订单', active: 'orders', body, currentPath: '/admin/orders' };
}

module.exports = { ordersPage };

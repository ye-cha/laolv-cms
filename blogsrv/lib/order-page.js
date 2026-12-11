'use strict';
/* ============================================================================
   茶客 · 开通/续费页面（2026-12-07 老吕第 1 条）
   ----------------------------------------------------------------------------
   三张页，一条线：

     /pricing              价格页（公开）—— 两档、原价划掉、说清免费与付费的差别
     /order/<单号>         付款页 —— 支付宝账号 + 金额 + 单号 + 上传截图
     /order/<单号>/proof   收图（POST，multipart）

   ★★ 小白原则（老吕定过很多次）：用户拿到的东西必须能直接用。
     所以这里三件事必须做到：
       ① 金额用**大字**，不塞进一句话里让他自己找；
       ② 支付宝账号和单号都带「复制」按钮，复制的是完整内容；
       ③ 传完截图立刻说"收到了，我在审"，不让他猜到底成没成。

   ★ 为什么不把收款二维码画在页面上：
     那需要一张图，而图和账号会对不上（老吕换账号忘了换图 = 客户付给错的人）。
     文字账号 + 复制按钮，永远不会过期，也永远和配置一致。
     以后要贴码，加一张 `site.pay_qr` 就行，不动这里。
   ========================================================================== */

const { esc } = require('./md');
const B = require('./billing');

const CSS = `
.bg-wrap{max-width:var(--wrap,1180px);margin:0 auto;padding:26px var(--pad,20px) 56px}
.bg-h1{margin:0 0 8px;font-size:24px;line-height:1.35;letter-spacing:-.01em;color:var(--ink,#14181d)}
.bg-sub{margin:0 0 24px;font-size:14px;line-height:1.78;color:var(--ink2,#454d57);max-width:38em}

/* ── 价格卡 ─────────────────────────────────────────────────────────── */
.bg-grid{display:grid;gap:16px;grid-template-columns:repeat(2,minmax(0,1fr));max-width:760px}
.bg-card{display:flex;flex-direction:column;background:var(--panel,#fff);border:1px solid var(--line,#dfe3e9);
border-radius:12px;padding:22px 22px 20px}
.bg-card.hot{border-color:var(--brand-line,#c7dbfa);box-shadow:0 2px 14px rgba(0,0,0,.05)}
.bg-kind{display:flex;align-items:center;gap:8px;margin:0 0 4px;font-size:16.5px;font-weight:700;color:var(--ink,#14181d)}
.bg-tag{font-size:11.5px;font-weight:700;padding:2px 7px;border-radius:4px;
background:var(--brand,#2f6fdc);color:#fff;letter-spacing:.02em}
.bg-what{margin:0 0 14px;font-size:13px;line-height:1.7;color:var(--ink3,#616a75)}
.bg-price{display:flex;align-items:baseline;gap:8px;margin:0 0 4px}
.bg-price b{font-size:34px;line-height:1;font-weight:700;color:var(--ink,#14181d);letter-spacing:-.02em}
.bg-price b em{font-style:normal;font-size:15px;font-weight:600;color:var(--ink2,#454d57);margin-left:2px}
.bg-price del{font-size:14px;color:var(--ink4,#98a2ad)}
.bg-per{margin:0 0 14px;font-size:12.5px;color:var(--ink3,#616a75)}
.bg-list{list-style:none;margin:0 0 18px;padding:0;font-size:13px;line-height:1.9;color:var(--ink2,#454d57)}
.bg-list li{position:relative;padding-left:16px}
.bg-list li::before{content:"✓";position:absolute;left:0;color:var(--brand,#2f6fdc);font-weight:700}
.bg-list li.off{color:var(--ink4,#98a2ad)}
.bg-list li.off::before{content:"—";color:var(--ink4,#98a2ad)}
.bg-cta{margin-top:auto;display:inline-flex;align-items:center;justify-content:center;gap:6px;
height:42px;padding:0 18px;border-radius:7px;border:1px solid var(--brand,#2f6fdc);
background:var(--brand,#2f6fdc);color:#fff;font:inherit;font-size:15px;font-weight:700;
text-decoration:none;cursor:pointer}
.bg-cta:hover{background:var(--brand-ink2,#2a63c9);color:#fff;text-decoration:none}
.bg-cta.ghost{background:#fff;color:var(--brand-ink,#1f6ad4)}
.bg-cta.ghost:hover{background:var(--brand-soft,#eef4fe);color:var(--brand-ink,#1f6ad4)}

/* ── 订单页 ─────────────────────────────────────────────────────────── */
.bg-order{max-width:640px}
/* ★ max-width 写在这里而不是行内（2026-12-07）：ordersList 原来用 style=max-width:620px，
   和 /domains 里 640 的卡片列右边缘差 20px。宽度属于栅格，归 CSS 管；
   行内宽度一多，改一次要满文件找。 */
.bg-box{max-width:640px;background:var(--panel,#fff);border:1px solid var(--line,#dfe3e9);
border-radius:12px;padding:20px 22px;margin:0 0 16px}
.bg-box h2{margin:0 0 14px;font-size:15px;line-height:1.4;color:var(--ink,#14181d)}
.bg-amount{font-size:38px;line-height:1.1;font-weight:700;color:var(--ink,#14181d);letter-spacing:-.02em;margin:0 0 4px}
.bg-amount small{font-size:14px;font-weight:600;color:var(--ink2,#454d57);margin-left:6px}
.bg-row{display:flex;align-items:center;gap:10px;padding:11px 0;border-top:1px solid var(--line,#dfe3e9)}
.bg-row:first-of-type{border-top:0}
.bg-row .k{flex:0 0 84px;font-size:13px;color:var(--ink3,#616a75)}
.bg-row .v{flex:1 1 auto;min-width:0;font-size:15px;font-weight:700;color:var(--ink,#14181d);
word-break:break-all;font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace}
.bg-copy{flex:0 0 auto;height:30px;padding:0 11px;border-radius:6px;border:1px solid var(--line,#dfe3e9);
background:#fff;color:var(--ink2,#454d57);font:inherit;font-size:12.5px;font-weight:600;cursor:pointer}
.bg-copy:hover{border-color:var(--brand-line,#c7dbfa);color:var(--brand-ink,#1f6ad4)}
.bg-copy.ok{background:var(--brand-soft,#eef4fe);border-color:var(--brand-line,#c7dbfa);color:var(--brand-ink,#1f6ad4)}
.bg-note{margin:10px 0 0;padding:11px 13px;border-radius:8px;background:#fffaf0;border:1px solid #f2e0bd;
font-size:13px;line-height:1.75;color:#7a5316}
.bg-note b{color:#5d3f0f}

.bg-up{display:flex;flex-wrap:wrap;gap:10px;align-items:center;margin:12px 0 0}
.bg-file{position:relative;flex:1 1 240px;min-width:0}
.bg-file input{position:absolute;inset:0;width:100%;height:100%;opacity:0;cursor:pointer}
.bg-file span{display:flex;align-items:center;justify-content:center;height:44px;border:1px dashed var(--line,#dfe3e9);
border-radius:8px;background:var(--bg2,#f6f8fa);font-size:13.5px;color:var(--ink2,#454d57)}
.bg-file:hover span{border-color:var(--brand-line,#c7dbfa);color:var(--brand-ink,#1f6ad4)}
.bg-file input:focus-visible + span{outline:2px solid var(--brand,#2f6fdc);outline-offset:2px}
.bg-inline{display:flex;flex-wrap:wrap;gap:8px;margin:10px 0 0}
.bg-inline input{flex:1 1 180px;min-width:0;height:40px;padding:0 12px;border:1px solid var(--line,#dfe3e9);
border-radius:7px;background:#fff;font:inherit;font-size:14px;color:var(--ink,#14181d)}
.bg-inline input:focus{outline:none;border-color:var(--brand,#2f6fdc);box-shadow:0 0 0 3px var(--brand-dim2,rgba(47,111,220,.14))}
.bg-btn{height:44px;padding:0 22px;border:0;border-radius:7px;background:var(--brand,#2f6fdc);color:#fff;
font:inherit;font-size:15px;font-weight:700;cursor:pointer;flex:0 0 auto}
.bg-btn:hover{background:var(--brand-ink2,#2a63c9)}
.bg-btn:disabled{opacity:.55;cursor:not-allowed}

/* ── 状态时间线 ─────────────────────────────────────────────────────── */
.bg-steps{list-style:none;margin:0;padding:0}
.bg-step{position:relative;padding:0 0 18px 26px;font-size:13.5px;line-height:1.65;color:var(--ink3,#616a75)}
.bg-step::before{content:"";position:absolute;left:3px;top:5px;width:9px;height:9px;border-radius:50%;
background:var(--line,#dfe3e9);box-shadow:0 0 0 3px #fff}
.bg-step::after{content:"";position:absolute;left:7px;top:16px;bottom:0;width:1px;background:var(--line,#dfe3e9)}
.bg-step:last-child::after{display:none}
.bg-step.done::before{background:var(--brand,#2f6fdc)}
.bg-step.done{color:var(--ink2,#454d57)}
.bg-step.cur::before{background:var(--brand,#2f6fdc);box-shadow:0 0 0 3px var(--brand-soft,#eef4fe)}
.bg-step.cur{color:var(--ink,#14181d);font-weight:600}
.bg-step b{display:block;font-size:14px;color:var(--ink,#14181d);margin-bottom:2px}

.bg-warn{max-width:620px;margin:0 0 16px;padding:11px 14px;border-radius:8px;
background:#fdecea;border:1px solid #f3c9c5;color:#8e1f19;font-size:13.5px;line-height:1.7}
.bg-ok{max-width:620px;margin:0 0 16px;padding:11px 14px;border-radius:8px;
background:#eaf7ee;border:1px solid #c3e4cd;color:#1c5c2e;font-size:13.5px;line-height:1.7}
.bg-shot{max-width:620px;margin:12px 0 0}
.bg-shot img{max-width:100%;border-radius:8px;border:1px solid var(--line,#dfe3e9)}
.bg-foot{max-width:620px;margin:18px 0 0;font-size:13px;line-height:1.8;color:var(--ink3,#616a75)}
.bg-foot a{color:var(--brand-ink,#1f6ad4);border-bottom:1px dashed var(--brand-line,#c7dbfa)}

@media (max-width:760px){
  .bg-grid{grid-template-columns:minmax(0,1fr)}
  .bg-amount{font-size:32px}
  .bg-row .k{flex-basis:72px}
}
`;

function shell(o) {
  return {
    body: o.body, title: o.title, noSide: true, noindex: !o.index,
    pageType: 'billing', css: CSS, desc: o.desc || '',
  };
}

/* ── 价格页 ─────────────────────────────────────────────────────────────── */
function pricingPage(ctx) {
  const base = ctx.base || '';
  const t = B.priceTable();
  const cardOf = (p) => {
    const isCorp = p.kind === 'corp';
    const items = isCorp
      ? ['5 套版式随时换', '产品 / 案例 / 招聘 / 资料 / 专页', '四张表单进同一个收件箱', '无广告、无水印、条数不限', '<b>绑自己的域名</b>']
      : ['分类、标签、归档、搜索', '文章不限篇数', '换配色不动内容', '无广告、无水印', '<b>绑自己的域名</b>'];
    return `<div class="bg-card${isCorp ? ' hot' : ''}">
  <p class="bg-kind">${esc(p.name)}${p.promo ? '<span class="bg-tag">限时价</span>' : ''}</p>
  <p class="bg-what">${isCorp ? '给茶企、茶厂、茶店做一个能自己改的官网' : '一本能翻的茶笔记，写茶评、茶器、泡法'}</p>
  <p class="bg-price"><b>${B.yuan(p.amount)}<em>/年</em></b>${p.promo ? `<del>${B.yuan(p.list)}</del>` : ''}</p>
  <p class="bg-per">${p.promo ? '促销价，随时可能恢复原价' : '一年一付，可随时停'}</p>
  <ul class="bg-list">${items.map(x => `<li>${x}</li>`).join('')}</ul>
  <a class="bg-cta" href="${esc((ctx.me ? '/upgrade?kind=' : '/login?back=%2Fupgrade%3Fkind%3D') + p.kind)}">${
    ctx.me ? '开通' + esc(p.name) : '登录后开通'}</a>
</div>`;
  };

  return shell({
    title: '价格 · 茶客',
    index: true,
    desc: '茶客企业站 399 元/年（现 199），茶博客 199 元/年（现 99）。二级域名免费开，绑自己的域名才收费。',
    body: `
<div class="bg-wrap">
  <h1 class="bg-h1">先免费用，要绑自己的域名再付</h1>
  <p class="bg-sub">二级域名（<b>名字.${esc(base)}</b>）现在就能免费开，功能一样不少 —— 无广告、无水印、条数不限。
    只有想把它挂到<b>自己的域名</b>上（比如 <code>www.你的品牌.com</code>）时才需要付费。</p>
  <div class="bg-grid">${t.map(cardOf).join('')}</div>
  <ul class="bg-list" style="max-width:760px;margin-top:22px">
    <li>免费的：二级域名、全部版式、全部内容类型、全部表单、内容可导出</li>
    <li>付费的：绑自有域名 + 平台帮你办备案指引 + 优先支持</li>
    <li class="off">不做的事：不锁数据、不加水印、不搞"免费版少一半功能"</li>
  </ul>
  <p class="bg-foot">已经开过站了？去 <a href="/domains">我的站点</a> 里点「升级」。
    付款方式：支付宝转账，传截图，人工审核后开通 —— 不自动扣款。</p>
</div>`,
  });
}

/* ── 订单页 ─────────────────────────────────────────────────────────────── */
/* ★ 三种单共用这一页（2026-12-12，P2-2 加了 member）。
   原来只有 `corp ? 企业站 : 茶博客` 两分，会员单会被写成「茶博客」——
   读者付 ¥99 买会员，看到的却是"开通茶博客 ¥99/12 个月"，
   他会以为买错了东西（而且他会去点"取消"）。 */
const KIND_NAME = { corp: '企业站', blog: '茶博客', member: '会员' };
function kindNameOf(o) { return KIND_NAME[String((o && o.kind) || '')] || '茶博客'; }

function orderPage(ctx) {
  const o = ctx.order;
  const base = ctx.base || '';
  const p = B.payee();
  const host = String(o.subdomain) + '.' + base;
  const kindName = kindNameOf(o);
  const warn = ctx.warn ? `<div class="bg-warn">${esc(ctx.warn)}</div>` : '';
  const ok = ctx.ok ? `<div class="bg-ok">${esc(ctx.ok)}</div>` : '';

  const st = String(o.status);
  /* 时间线四步：下单 → 付款传图 → 审核 → 开通 */
  const steps = [
    { k: 'created', t: '下单', d: '单号 ' + o.order_no + '，金额 ' + B.yuan(o.amount) },
    { k: 'proof', t: '付款并上传截图', d: o.proof_at ? '已收到凭证（' + String(o.proof_at).slice(0, 16).replace('T', ' ') + '）' : '用支付宝转下面这笔钱，回传截图' },
    { k: 'review', t: '人工审核', d: '通常当天，最慢 24 小时' },
    { k: 'active', t: '开通', d: o.ends_at ? '有效期到 ' + String(o.ends_at).slice(0, 10) : '审核通过后立即生效' },
  ];
  const curIdx = st === 'created' ? 0 : (st === 'review' ? 2 : (st === 'active' ? 3 : (st === 'rejected' ? 1 : 0)));
  const stepsHtml = steps.map((s, i) => {
    const cls = i < curIdx ? 'done' : (i === curIdx ? 'cur' : '');
    return `<li class="bg-step ${cls}"><b>${esc(s.t)}</b>${esc(s.d)}</li>`;
  }).join('');

  /* 收款信息：只有"待付款/被驳回"才需要他再付 */
  const needPay = st === 'created' || st === 'rejected';
  const payBox = needPay ? `
<div class="bg-box">
  <h2>用支付宝转这笔钱</h2>
  <p class="bg-amount">${B.yuan(o.amount)}<small>${kindName} · ${o.months} 个月</small></p>
  <div class="bg-row">
    <span class="k">收款支付宝</span>
    <span class="v" id="payAcct">${esc(p.alipay)}</span>
    <button type="button" class="bg-copy" data-copy="${esc(p.alipay)}">复制</button>
  </div>
  <div class="bg-row">
    <span class="k">金额</span>
    <span class="v" id="payAmt">${B.yuan(o.amount).replace('¥', '')}</span>
    <button type="button" class="bg-copy" data-copy="${B.yuan(o.amount).replace('¥', '')}">复制</button>
  </div>
  <div class="bg-row">
    <span class="k">备注单号</span>
    <span class="v" id="payNo">${esc(o.order_no)}</span>
    <button type="button" class="bg-copy" data-copy="${esc(o.order_no)}">复制</button>
  </div>
  <p class="bg-note"><b>备注一定要填单号 ${esc(o.order_no)}</b> —— 同一天有几个人付款时，靠它认人。
    忘了填也没关系，把截图传上来，我按时间对。</p>
</div>` : '';

  /* 传图区 */
  const upBox = (st === 'created' || st === 'rejected') ? `
<div class="bg-box">
  <h2>付款后，把截图传上来</h2>
  <form method="post" action="/upgrade/${esc(o.order_no)}/proof" enctype="multipart/form-data">
    <div class="bg-inline">
      <input name="payer" type="text" maxlength="40" placeholder="支付宝上的付款人姓名（方便对账）"
        value="${esc(o.payer_name || (ctx.me && (ctx.me.nickname || ctx.me.username)) || '')}">
      <input name="note" type="text" maxlength="120" placeholder="支付宝交易号（选填）" value="${esc(o.pay_note || '')}">
    </div>
    <div class="bg-up">
      <label class="bg-file">
        <input type="file" name="proof" accept="image/*" required>
        <span>选择付款截图（JPG / PNG，会自动压成 webp）</span>
      </label>
      <button type="submit" class="bg-btn">传上去，等审核</button>
    </div>
  </form>
  <p class="bg-foot" style="margin-top:12px">传完我就收到提醒，审核通过会给你发通知。不用一直守着这一页。</p>
</div>` : '';

  const shotBox = o.proof_file ? `
<div class="bg-shot">
  <p class="bg-per">已上传的凭证</p>
  <img src="${esc(o.proof_file)}" alt="付款凭证">
</div>` : '';

  const activeBox = st === 'active' ? `
<div class="bg-ok">已开通，有效期到 <b>${esc(String(o.ends_at || '').slice(0, 10))}</b>。
  可以 <a href="https://${esc(host)}/admin">进后台</a> 或 <a href="/domains">回我的站点</a>。</div>` : '';

  const rejectBox = st === 'rejected' ? `
<div class="bg-warn"><b>这次没通过：</b>${esc(o.audit_note || '凭证看不清')}<br>重新传一张就行，下面还是原单号。</div>` : '';

  return shell({
    title: '开通 ' + kindName + ' · 茶客',
    body: `
<div class="bg-wrap">
  <h1 class="bg-h1">${st === 'active' ? '已开通' : '开通' + esc(kindName)}</h1>
  <p class="bg-sub">${esc(host)} · 单号 ${esc(o.order_no)}</p>
  ${warn}${ok}${activeBox}${rejectBox}
  <div class="bg-order">
    ${payBox}
    ${upBox}
    ${shotBox}
    <div class="bg-box">
      <h2>进度</h2>
      <ul class="bg-steps">${stepsHtml}</ul>
    </div>
  </div>
  <p class="bg-foot">有问题？<a href="/contact">联系我</a>　·　
    这张单的链接可以收藏，随时回来看状态。</p>
</div>
<script>(function(){
  document.querySelectorAll('.bg-copy').forEach(function(b){
    b.addEventListener('click', function(){
      var v = b.getAttribute('data-copy') || '';
      var done = function(){ b.textContent='已复制'; b.className='bg-copy ok';
        setTimeout(function(){ b.textContent='复制'; b.className='bg-copy'; }, 1600); };
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(v).then(done, function(){ fallback(v); done(); });
      } else { fallback(v); done(); }
      function fallback(t){
        var ta=document.createElement('textarea'); ta.value=t; ta.style.position='fixed';
        ta.style.opacity='0'; document.body.appendChild(ta); ta.select();
        try{document.execCommand('copy');}catch(e){} document.body.removeChild(ta);
      }
    });
  });
})();</script>`,
  });
}

/* ── 我的订单（/domains 里引用）────────────────────────────────────────── */
function ordersList(rows, base) {
  if (!rows.length) return '';
  const trs = rows.map(o => {
    const host = String(o.subdomain) + '.' + base;
    return `<tr>
  <td><a href="/upgrade/${esc(o.order_no)}">${esc(o.order_no)}</a>
    <div style="font-size:12px;color:var(--ink4,#98a2ad);margin-top:2px">${esc(String(o.created_at).slice(0, 10))}</div></td>
  <td>${esc(kindNameOf(o))}<div style="font-size:12px;color:var(--ink4,#98a2ad)">${esc(host)}</div></td>
  <td>${B.yuan(o.amount)}</td>
  <td>${esc(B.statusName(o.status))}</td>
</tr>`;
  }).join('');
  return `<section class="bg-box">
  <h2>我的订单</h2>
  <table style="width:100%;border-collapse:collapse;font-size:13px">
    <thead><tr style="text-align:left;color:var(--ink3,#616a75)">
      <th style="padding:6px 0;font-weight:600">单号</th>
      <th style="padding:6px 0;font-weight:600">开通什么</th>
      <th style="padding:6px 0;font-weight:600">金额</th>
      <th style="padding:6px 0;font-weight:600">状态</th>
    </tr></thead>
    <tbody>${trs}</tbody>
  </table>
</section>`;
}

module.exports = { pricingPage, orderPage, ordersList, CSS };

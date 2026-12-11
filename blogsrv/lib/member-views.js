'use strict';


const { esc } = require('./md');

const CSS = `
.pm-wrap{max-width:720px;margin:0 auto;padding:26px var(--pad,20px) 60px}
.pm-h1{margin:0 0 8px;font-size:24px;line-height:1.35;letter-spacing:-.01em;color:var(--ink,#14181d)}
.pm-sub{margin:0 0 22px;font-size:14px;line-height:1.8;color:var(--ink2,#454d57)}
.pm-state{display:flex;gap:10px;align-items:flex-start;padding:14px 16px;border-radius:10px;
margin:0 0 20px;font-size:13.5px;line-height:1.75;border:1px solid var(--line,#dfe3e9);
background:var(--panel,#fff);color:var(--ink2,#454d57)}
.pm-state.on{border-color:#bfe3c8;background:#f2fbf5;color:#1f6b36}
.pm-state.off{border-color:#f0dcb4;background:#fffbf1;color:#7a5a10}
.pm-state.off b,.pm-state.on b{color:inherit}
.pm-card{border:1px solid var(--line,#dfe3e9);border-radius:12px;padding:22px;
background:var(--panel,#fff);margin:0 0 22px}
.pm-price{display:flex;align-items:baseline;gap:8px;margin:0 0 6px}
.pm-price b{font-size:36px;line-height:1;font-weight:700;color:var(--ink,#14181d);letter-spacing:-.02em}
.pm-price small{font-size:13.5px;color:var(--ink3,#616a75)}
.pm-list{list-style:none;margin:14px 0 20px;padding:0;font-size:13.5px;line-height:1.95;color:var(--ink2,#454d57)}
.pm-list li{position:relative;padding-left:18px}
.pm-list li::before{content:"✓";position:absolute;left:0;color:var(--brand,#2f6fdc);font-weight:700}
.pm-cta{display:inline-flex;align-items:center;justify-content:center;height:44px;padding:0 22px;
border-radius:7px;border:1px solid var(--brand,#2f6fdc);background:var(--brand,#2f6fdc);
color:#fff;font:inherit;font-size:15px;font-weight:700;cursor:pointer;text-decoration:none}
.pm-cta:hover{background:var(--brand-ink2,#2a63c9);color:#fff}
.pm-cta.ghost{background:#fff;color:var(--brand-ink,#1f6ad4)}
.pm-cta.ghost:hover{background:var(--brand-soft,#eef4fe)}
.pm-h2{margin:26px 0 10px;font-size:16px;font-weight:700;color:var(--ink,#14181d)}
.pm-rows{list-style:none;margin:0;padding:0;border-top:1px solid var(--line,#dfe3e9)}
.pm-rows li{display:flex;gap:12px;align-items:baseline;padding:11px 2px;
border-bottom:1px solid var(--line,#dfe3e9);font-size:14px;line-height:1.6}
.pm-rows li a{color:var(--ink,#14181d);text-decoration:none;flex:1}
.pm-rows li a{color:var(--brand-ink,#1f6ad4);text-decoration:underline;
text-decoration-color:rgba(47,111,220,.35);text-underline-offset:2px}
.pm-rows li a:hover{text-decoration-color:currentColor}
.pm-rows li span{font-size:12px;color:var(--ink4,#98a2ad);flex:none}
.pm-how{counter-reset:c;list-style:none;margin:0;padding:0;font-size:13.5px;
line-height:1.8;color:var(--ink2,#454d57)}
.pm-how li{counter-increment:c;position:relative;padding:0 0 12px 30px}
.pm-how li::before{content:counter(c);position:absolute;left:0;top:0;width:20px;height:20px;
border-radius:50%;background:var(--brand-soft,#eef4fe);color:var(--brand-ink,#1f6ad4);
font-size:12px;font-weight:700;display:flex;align-items:center;justify-content:center}
.pm-note{margin:16px 0 0;padding:11px 14px;border-radius:8px;background:#f6f8fa;
font-size:12.5px;line-height:1.75;color:var(--ink3,#616a75)}
.pm-warn{padding:12px 15px;border-radius:9px;background:#fff5f5;border:1px solid #f5c9c9;
color:#a12c2c;font-size:13.5px;line-height:1.7;margin:0 0 18px}
.pm-ok{padding:12px 15px;border-radius:9px;background:#f2fbf5;border:1px solid #bfe3c8;
color:#1f6b36;font-size:13.5px;line-height:1.7;margin:0 0 18px}
`;

function shell(o) {
  return {
    body: o.body, title: o.title, noSide: true, noindex: true,
    pageType: 'member', css: CSS, desc: o.desc || '',
  };
}


function daysLeft(endsAt) {
  const t = Date.parse(String(endsAt || ''));
  if (!Number.isFinite(t)) return null;
  return Math.ceil((t - Date.now()) / 86400000);
}

function fmtDay(iso) {
  const t = Date.parse(String(iso || ''));
  if (!Number.isFinite(t)) return '';
  const d = new Date(t);
  return d.getUTCFullYear() + '-'
    + String(d.getUTCMonth() + 1).padStart(2, '0') + '-'
    + String(d.getUTCDate()).padStart(2, '0');
}


function memberPage(ctx) {
  const me = ctx.me || null;
  const blog = ctx.blog || null;
  const money = ctx.money || { amount: 0, months: 12, name: '会员', on: false };
  const items = ctx.items || [];
  const active = !!ctx.active;
  const member = ctx.member || null;
  const open = ctx.open || null;
  const blogName = String((blog && (blog.title || blog.subdomain)) || '本站');
  const yuan = '¥' + (Number.isInteger(money.amount / 100)
    ? String(money.amount / 100) : (money.amount / 100).toFixed(2));

  const warn = ctx.warn ? `<div class="pm-warn">${esc(ctx.warn)}</div>` : '';
  const ok = ctx.ok ? `<div class="pm-ok">${esc(ctx.ok)}</div>` : '';

  
  let state;
  if (!me) {
    state = `<div class="pm-state off"><b>还没登录。</b>登录后订阅，会员跟着账号走 ——
      换设备、换浏览器都还在（不用重新买）。</div>`;
  } else if (active) {
    const d = daysLeft(member.ends_at);
    state = `<div class="pm-state on"><b>你是会员。</b>有效期到 ${esc(fmtDay(member.ends_at))}`
      + `${Number.isFinite(d) ? `（还剩 ${d} 天）` : ''}。本站的会员文章你现在都能读全文。`
      + `<br>续费从到期那天往后加，不会把剩下的天数冲掉。</div>`;
  } else if (open) {
    state = `<div class="pm-state off"><b>你有一张单在走流程。</b>`
      + `单号 <b>${esc(open.order_no)}</b>，状态「${esc(require('./billing').statusName(open.status))}」。
      <a href="/upgrade/${esc(open.order_no)}">打开这张单</a> —— 上传凭证、看进度都在那儿。</div>`;
  } else if (member && member.ends_at) {
    state = `<div class="pm-state off"><b>你的会员在 ${esc(fmtDay(member.ends_at))} 到期了。</b>
      续费后从今天重新算 ${money.months} 个月。</div>`;
  } else {
    state = `<div class="pm-state off"><b>你还没有订阅。</b>
      下面这些文章现在只能看开头，订阅后读全文。</div>`;
  }

  
  const priceCard = money.on ? `
<div class="pm-card">
  <div class="pm-price"><b>${esc(yuan)}</b><small>/ ${money.months} 个月</small></div>
  <ul class="pm-list">
    <li>「${esc(blogName)}」全部会员文章（现在 ${items.length} 篇）</li>
    <li>以后新发的会员文章自动解锁，不用再付</li>
    <li>有效期跟着账号走，换设备不丢</li>
    <li>到期前 7 天提醒，不自动扣款</li>
  </ul>
  ${me
    ? `<form method="post" action="/member/order">
    <button class="pm-cta" type="submit">${active ? '续费 ' + money.months + ' 个月' : '订阅'}</button>
    <span class="pm-note" style="display:inline-block;margin:0 0 0 12px">点了会生成一张待付单，不用现在付钱。</span>
  </form>`
    : `<a class="pm-cta" href="/login?back=${encodeURIComponent('/member')}">先登录，再订阅</a>`}
</div>` : `
<div class="pm-card">
  <p style="margin:0;font-size:14px;line-height:1.8;color:var(--ink2,#454d57)">
    这个站的主人还没设会员价，所以现在还不能订阅。
    ${items.length ? '下面这些文章的正文只放出开头，等站主开通。' : ''}
  </p>
</div>`;

  
  const rows = items.slice(0, 30).map(it => {
    
    const label = Number(it.free_chars) > 0
      ? Number(it.free_chars) + ' 字'
      : Math.max(1, Math.min(95, Number(it.free_pct) || 35)) + '%';
    
    const href = ctx.postUrl ? ctx.postUrl('zh', it.slug) : '/' + encodeURIComponent(it.slug || '') + '.html';
    return `<li><a href="${esc(href)}">${esc(it.title || '(无标题)')}</a>
      <span>试读 ${label}</span></li>`;
  }).join('');
  const moreN = Math.max(0, items.length - 30);

  const listBox = items.length ? `
<h2 class="pm-h2">本站的会员文章</h2>
<ul class="pm-rows">${rows}</ul>
${moreN ? `<p class="pm-note">还有 ${moreN} 篇没列出来（只列最近 30 篇）。</p>` : ''}` : '';

  
  const how = `
<h2 class="pm-h2">怎么订阅</h2>
<ol class="pm-how">
  <li>点上面的「订阅」，系统生成一张待付单（有单号）。</li>
  <li>按那张页上的支付宝账号转账，<b>备注里填单号</b>。</li>
  <li>把付款截图传上去。</li>
  <li>我看到后人工审核，通常当天开通。开通后这个账号立刻能读全文。</li>
</ol>
<p class="pm-note">钱直接到站主账上，平台不代收、不分账。
  没有自动续费，到期不续就只是读不到会员文章，<b>不会扣你钱</b>。</p>`;

  return shell({
    title: '会员订阅 · ' + blogName,
    desc: '订阅「' + blogName + '」会员，读全部会员文章的全文。',
    body: `
<div class="pm-wrap">
  <h1 class="pm-h1">订阅「${esc(blogName)}」会员</h1>
  <p class="pm-sub">给愿意长期读下去的人一个入口。${items.length
    ? `本站目前有 <b>${items.length}</b> 篇文章只放出开头。` : ''}</p>
  ${warn}${ok}
  ${state}
  ${priceCard}
  ${listBox}
  ${how}
</div>`,
  });
}

module.exports = { memberPage, CSS, fmtDay, daysLeft };

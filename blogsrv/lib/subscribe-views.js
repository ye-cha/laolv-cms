'use strict';

/**
 * 邮件订阅的前台三页（2026-12-12，P1-7）
 * ===========================================================================
 *   /subscribe            订阅表单（GET 显示、POST 提交）
 *   /subscribe/confirm    确认信里的链接落点
 *   /unsubscribe          退订（打开即生效）
 *
 * ★ 三页都是**纯服务端渲染、无 JS 也完整可用**：邮件客户端里点开的链接，
 *   经常在内置浏览器里、甚至预渲染环境里打开，JS 不一定在。
 *   一个"点开一片空白"的确认页，会让订户认为这个站在钓鱼。
 *
 * ★ 三页共用一个 `shell()`：一个标题 + 一段说明 + 一个主体块。
 *   分开写三遍的后果是三个页面长得不一样 —— 而这三页是同一个流程的三步，
 *   读者会连续看到，风格不一致就像被骗到了另一个站。
 */

const S = require('./subscribe');

/* ★ 颜色一律带 fallback：`var(--ink)` 指向未定义变量时**整条声明作废**（不是回落），
   而这个文件要同时服务 laolv / teadoc / kangri / jianbai 四套主题 ——
   它们的变量名不完全一致。写 fallback 之后，变量在就用主题色，不在就是这套灰。 */
const CSS = `
.sub-wrap{max-width:560px;margin:0 auto;padding:8px 0 40px}
.sub-h1{font-size:24px;line-height:1.35;margin:0 0 10px;color:var(--ink,#1f2328)}
.sub-lead{color:var(--ink2,#4a5361);font-size:14.5px;line-height:1.75;margin:0 0 22px}
.sub-card{border:1px solid var(--line,#ddd);border-radius:8px;padding:22px 22px 18px;background:var(--panel,#fff)}
.sub-row{display:block;margin:0 0 14px}
.sub-lab{display:block;font-size:13px;color:var(--ink3,#626c7a);margin:0 0 6px}
.sub-in{width:100%;box-sizing:border-box;padding:9px 11px;font-size:15px;
  border:1px solid var(--line,#ddd);border-radius:6px;background:var(--bg,#fff);color:var(--ink,#1f2328)}
.sub-in:focus{outline:2px solid var(--brand-dim2,#d9eefd);outline-offset:1px;border-color:var(--brand,#3f81f0)}
.sub-btn{display:inline-block;padding:10px 22px;font-size:15px;line-height:1.2;cursor:pointer;
  border:1px solid var(--brand,#3f81f0);border-radius:6px;
  background:var(--brand,#3f81f0);color:#fff;text-decoration:none}
.sub-btn:hover{background:var(--brand-deep,#2f6fdc);border-color:var(--brand-deep,#2f6fdc)}
.sub-btn-2{background:transparent;color:var(--brand-ink,#1f6ad4)}
.sub-btn-2:hover{background:var(--brand-dim,#eaf6fe);color:var(--brand-ink,#1f6ad4)}
.sub-note{font-size:12.5px;color:var(--ink3,#626c7a);line-height:1.7;margin:14px 0 0}
.sub-msg{border-radius:6px;padding:12px 14px;font-size:14px;line-height:1.7;margin:0 0 18px}
.sub-ok{background:var(--brand-dim,#eaf6fe);border:1px solid var(--brand-line,#cfe8fb);color:var(--ink,#1f2328)}
.sub-bad{background:#fdf1ef;border:1px solid #f3cfc8;color:#8a3a2c}
.sub-acts{display:flex;gap:10px;flex-wrap:wrap;margin:18px 0 0}

/* 文章页底部的订阅条（读完的那一刻在，不打断阅读） */
.art-sub{border:1px solid var(--line,#ddd);border-radius:8px;background:var(--box,#f9f9f9);
  padding:16px 18px;margin:26px 0 6px}
.art-sub-t{font-size:15px;font-weight:600;color:var(--ink,#1f2328);margin:0 0 6px}
.art-sub-d{font-size:13.5px;color:var(--ink2,#4a5361);line-height:1.7;margin:0 0 12px}
.art-sub-f{display:flex;gap:8px;flex-wrap:wrap;align-items:center}
.art-sub-f .sub-in{flex:1 1 200px;width:auto;min-width:0}
.art-sub-f .sub-btn{padding:9px 18px;font-size:14px}
@media (max-width:560px){
  .sub-card{padding:18px 16px 14px}
  .art-sub-f .sub-btn{width:100%}
}
`;

function esc(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

/**
 * 三页共用的外壳。
 * @param {{title:string, lead?:string, msg?:string, msgKind?:'ok'|'bad', body:string}} o
 */
function shell(o) {
  const kind = o.msgKind === 'bad' ? 'sub-bad' : 'sub-ok';
  return `<div class="sub-wrap">
  <h1 class="sub-h1">${esc(o.title)}</h1>
  ${o.lead ? `<p class="sub-lead">${o.lead}</p>` : ''}
  ${o.msg ? `<div class="sub-msg ${kind}">${o.msg}</div>` : ''}
  <div class="sub-card">${o.body}</div>
</div>`;
}

/* 提示文案（服务端出，不用 JS 弹） */
const DONE = {
  'new': { k: 'ok', m: '还差一步：确认信已经发到你的邮箱，点开里面的按钮才算订阅成功。' },
  'resent': { k: 'ok', m: '确认信已重新发出。上一封可能进了垃圾箱，翻一下「垃圾邮件」文件夹。' },
  'back': { k: 'ok', m: '已重新发送确认信。点开邮件里的按钮就能恢复订阅。' },
  'already': { k: 'ok', m: '你已经在订阅列表里了，不用再确认一次。' },
  'bad': { k: 'bad', m: '邮箱地址看起来不对，检查一下再提交。' },
  'off': { k: 'bad', m: '本站暂时没有开通邮件通知。' },
  'err': { k: 'bad', m: '提交没成功，请稍后再试一次。' },
};

/**
 * /subscribe
 * @param {{lang:string, me:object|null, done:string, origin:string, blogName:string}} ctx
 */
function page(ctx) {
  const c = ctx || {};
  const done = DONE[String(c.done || '')] || null;
  const who = String(c.blogName || '').trim();
  const body = `
<form method="post" action="/subscribe" class="sub-form">
  <label class="sub-row">
    <span class="sub-lab">邮箱</span>
    <input class="sub-in" type="email" name="email" required maxlength="190"
           autocomplete="email" placeholder="you@example.com"
           value="${esc(c.email || '')}">
  </label>
  <label class="sub-row">
    <span class="sub-lab">怎么称呼你（可选）</span>
    <input class="sub-in" type="text" name="name" maxlength="60" autocomplete="nickname"
           value="${esc(c.name || '')}">
  </label>
  <button class="sub-btn" type="submit">订阅新文章</button>
  <p class="sub-note">提交之后会给你发一封确认信，点开里面的按钮才算订阅成功。
    不发广告、不外借邮箱，随时可以退订。</p>
</form>`;
  return {
    body: shell({
      title: who ? `订阅「${who}」的新文章` : '订阅新文章',
      lead: '有新文章时给你发一封邮件，里面只有标题、一小段摘要和一个「继续阅读」的链接。',
      msg: done ? done.m : '',
      msgKind: done ? done.k : 'ok',
      body,
    }),
    title: who ? `订阅「${who}」的新文章` : '订阅新文章',
    desc: '留下邮箱，有新文章时收到一封通知邮件。可随时退订。',
    pageType: 'subscribe',
    noSide: true,
    css: CSS,
    /* ★ 确认/退订这类页面不进搜索索引：它们是一人一次的凭证页，
       收录进去只会让搜索结果里出现一堆"已退订"。 */
    noindex: true,
  };
}

/** /subscribe/confirm?t= */
function confirmPage(ctx) {
  const r = S.confirm((ctx || {}).token);
  if (r.ok) {
    return {
      body: shell({
        title: '订阅已确认',
        msgKind: 'ok',
        msg: `以后有新文章会发到 <b>${esc(r.email)}</b>。`,
        body: `<p class="sub-lead" style="margin:0">不想再收到的时候，任何一封通知邮件的底部都有退订链接，点一下立即生效。</p>
<div class="sub-acts"><a class="sub-btn" href="/">回首页</a>
<a class="sub-btn sub-btn-2" href="/latest">看看已发布的文章</a></div>`,
      }),
      title: '订阅已确认', desc: '', pageType: 'subscribe', noSide: true, css: CSS, noindex: true,
    };
  }
  const msg = r.reason === 'bad'
    ? '这个确认链接不完整，可能复制的时候被截断了。回到订阅页重新提交一次，会给你一封新的确认信。'
    : '这个确认链接已经失效（可能已经用过，或者邮箱被删掉了）。回到订阅页重新提交一次即可。';
  return {
    body: shell({
      title: '确认链接无效',
      msg, msgKind: 'bad',
      body: `<div class="sub-acts"><a class="sub-btn" href="/subscribe">重新订阅</a></div>`,
    }),
    title: '确认链接无效', desc: '', pageType: 'subscribe', noSide: true, css: CSS, noindex: true,
  };
}

/**
 * /unsubscribe?t=
 * ★ 打开即生效（决定 2）。页面上给「重新订阅」的出口 —— 退订必须是可逆的，
 *   不然手滑点一下就再也没法回来，人只能换个邮箱再订一次，名单里就多一个死地址。
 */
function unsubPage(ctx) {
  const r = S.unsubscribe((ctx || {}).token);
  if (r.ok) {
    return {
      body: shell({
        title: r.already ? '这个邮箱已经是退订状态' : '已退订',
        msgKind: 'ok',
        msg: `<b>${esc(r.email)}</b> 不会再收到新文章通知。`,
        body: `<p class="sub-lead" style="margin:0">之前已经排进队列还没发出去的那几封，也一并取消了。</p>
<p class="sub-note">如果是手滑点到的，下面是重新订阅 —— 会给你发一封确认信，点开就恢复。</p>
<div class="sub-acts"><a class="sub-btn" href="/subscribe">重新订阅</a>
<a class="sub-btn sub-btn-2" href="/">回首页</a></div>`,
      }),
      title: '已退订', desc: '', pageType: 'subscribe', noSide: true, css: CSS, noindex: true,
    };
  }
  return {
    body: shell({
      title: '退订链接无效',
      msg: '这个退订链接不完整或已经失效。如果还在收到邮件，请直接回复任意一封通知邮件，我们手工处理。',
      msgKind: 'bad',
      body: `<div class="sub-acts"><a class="sub-btn sub-btn-2" href="/">回首页</a></div>`,
    }),
    title: '退订链接无效', desc: '', pageType: 'subscribe', noSide: true, css: CSS, noindex: true,
  };
}

/**
 * 文章页底部的订阅条。
 * ★ 只在**真的**能发信时出现（没配 SMTP → 空串）。
 *   理由见 subscribe.js 文件头：一个点了必然失败的按钮比没有更伤。
 * ★ 位置在正文末尾、评论区之前：读者刚读完，是"还想看更多"的唯一时刻。
 */
function bar(ctx) {
  if (!S.enabled()) return '';
  const c = ctx || {};
  const done = String(c.subDone || '');
  if (done === 'new' || done === 'resent' || done === 'already') {
    const m = DONE[done];
    return `<div class="art-sub"><div class="sub-msg ${m.k}" style="margin:0">${m.m}</div></div>`;
  }
  return `<div class="art-sub">
  <p class="art-sub-t">有新文章时通知我</p>
  <p class="art-sub-d">留个邮箱，有新文章发一封，只有标题和摘要。随时退订。</p>
  <form method="post" action="/subscribe" class="art-sub-f">
    <input class="sub-in" type="email" name="email" required maxlength="190"
           autocomplete="email" placeholder="you@example.com" aria-label="邮箱">
    <input type="hidden" name="back" value="${esc(c.back || '')}">
    <button class="sub-btn" type="submit">订阅</button>
  </form>
</div>`;
}

module.exports = { page, confirmPage, unsubPage, bar, shell, CSS, esc, DONE };

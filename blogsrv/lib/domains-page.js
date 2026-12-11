'use strict';
/**
 * /domains —— 我的博客地址（2026-12-04 老吕第 2 条）
 * ===========================================================================
 * 老吕：「登录之后要判断，如果没有开通博客，就提示可以开通博客。
 *        如果已经开通了博客，就应该有管理页面。」
 *
 * 这个页面只做一件事：**把"你现在处在哪一步"说清楚**。所以它只有两种形态，
 * 不存在第三种：
 *
 *   ① 没有博客 → 一个输入框（预填 ?sub=）+ 开通按钮
 *   ② 有博客   → 地址 + 「进后台」大按钮（后台入口 `sub.chake.org/admin`）
 *
 * ★ 为什么不做成"同一页上下两块"（上面永远给表单，下面永远给状态）：
 *   有博客的人看到"再开一个"的表单，第一反应是"我是不是开重了"；
 *   没博客的人看到一块空的"你的地址"，会以为自己已经有了。
 *   两句话互相打架的页面，比少一个功能糟。
 *
 * ★ 为什么地址一律写**完整 URL**（`https://xxx.chake.org/admin` 而不是
 *   `xxx.chake.org/admin`）：老吕的产品观 —— 用户是小白，给他一个能直接
 *   粘进地址栏、能直接发微信的东西。显示可以省略协议，`href` 不能省。
 *   而且后台在**另一个主机**（租户子域），相对路径 `/admin` 会指回当前站 ——
 *   这是本轮最容易出的错：在 `chake.org/domains` 上点"进后台"如果走相对路径，
 *   会打开 chake.org 的主站后台（别人的），而不是他自己的。
 *   ⇒ 所有租户地址都由 `BH.baseDomain()` 拼绝对地址，绝不写相对路径。
 *
 * ★ 不写"以后随时能改地址"这类话：改子域（P2-1）还没做。
 *   落地页承诺了一个做不到的功能，比不承诺更伤。
 */

const { esc } = require('./md');

const CSS = `
.dm-wrap{max-width:var(--wrap,1180px);margin:0 auto;padding:26px var(--pad,20px) 54px}
.dm-h1{margin:0 0 6px;font-size:23px;line-height:1.35;letter-spacing:-.01em;color:var(--ink,#14181d)}
.dm-sub{margin:0 0 22px;font-size:14px;line-height:1.75;color:var(--ink2,#454d57)}
.dm-card{max-width:560px;background:var(--panel,#fff);border:1px solid var(--line,#dfe3e9);
border-radius:10px;padding:22px 22px 20px}
.dm-k{font-size:12.5px;font-weight:700;letter-spacing:.02em;color:var(--ink3,#616a75);margin:0 0 8px}
.dm-addr{font-size:22px;font-weight:700;line-height:1.4;color:var(--brand-ink,#1f6ad4);word-break:break-all}
.dm-addr em{font-style:normal;color:var(--ink3,#616a75);font-weight:400}
.dm-meta{margin:10px 0 0;font-size:13px;line-height:1.7;color:var(--ink2,#454d57)}
.dm-meta code{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:12.5px;
padding:1px 5px;border-radius:4px;background:var(--brand-soft,#eef4fe);color:var(--brand-ink,#1f6ad4)}
.dm-acts{display:flex;flex-wrap:wrap;gap:10px;margin:18px 0 0}
.dm-btn{display:inline-flex;align-items:center;justify-content:center;gap:6px;
height:40px;padding:0 18px;border-radius:6px;border:1px solid var(--line,#dfe3e9);
background:var(--panel,#fff);color:var(--ink,#14181d);font-size:14.5px;font-weight:700;
text-decoration:none}
.dm-btn:hover{border-color:var(--brand-line,#c7dbfa);background:var(--brand-soft,#eef4fe);
color:var(--brand-ink,#1f6ad4);text-decoration:none}
.dm-btn.primary{background:var(--brand,#2f6fdc);border-color:var(--brand,#2f6fdc);color:#fff}
.dm-btn.primary:hover{background:var(--brand-ink2,#2a63c9);border-color:var(--brand-ink2,#2a63c9);color:#fff}

/* 申领表单：输入框 + 后缀 + 按钮排成一行，手机上折成两行 */
.dm-form{display:flex;flex-wrap:wrap;align-items:stretch;gap:8px;max-width:560px;margin:0 0 14px}
.dm-field{display:flex;align-items:center;flex:1 1 260px;min-width:0;
border:1px solid var(--line,#dfe3e9);border-radius:7px;background:#fff;padding:0 2px 0 12px}
.dm-field:focus-within{border-color:var(--brand,#2f6fdc);box-shadow:0 0 0 3px var(--brand-dim2,rgba(47,111,220,.14))}
.dm-field input{flex:1 1 auto;min-width:0;height:42px;border:0;outline:none;background:transparent;
font:inherit;font-size:16px;color:var(--ink,#14181d);padding:0}
.dm-field input::placeholder{color:var(--ink4,#98a2ad)}
.dm-sfx{padding:0 10px 0 0;font-size:14px;color:var(--ink3,#616a75);white-space:nowrap}
.dm-form button{flex:0 0 auto;height:44px;padding:0 24px;border:0;border-radius:7px;
background:var(--brand,#2f6fdc);color:#fff;font:inherit;font-size:15px;font-weight:700;cursor:pointer}
.dm-form button:hover{background:var(--brand-ink2,#2a63c9)}
.dm-warn{max-width:560px;margin:0 0 16px;padding:10px 13px;border-radius:7px;
background:#fdecea;border:1px solid #f3c9c5;color:#8e1f19;font-size:13.5px;line-height:1.7}
.dm-tips{max-width:560px;margin:22px 0 0;padding:16px 18px;border-radius:9px;
background:var(--bg2,#f6f8fa);border:1px solid var(--line,#dfe3e9);list-style:none}
.dm-tips li{position:relative;padding:0 0 0 16px;font-size:13px;line-height:1.85;color:var(--ink2,#454d57)}
.dm-tips li+li{margin-top:4px}
.dm-tips li::before{content:"";position:absolute;left:2px;top:.72em;width:5px;height:5px;
border-radius:50%;background:var(--brand-line,#c7dbfa)}
.dm-tips b{color:var(--ink,#14181d);font-weight:700}
.dm-foot{max-width:560px;margin:20px 0 0;font-size:13px;color:var(--ink3,#616a75)}
.dm-foot a{color:var(--brand-ink,#1f6ad4);border-bottom:1px dashed var(--brand-line,#c7dbfa)}
.dm-foot a:hover{border-bottom-style:solid}
@media (max-width:520px){
  .dm-wrap{padding:20px var(--pad,16px) 40px}
  .dm-h1{font-size:20px}
  .dm-addr{font-size:19px}
  .dm-form button{flex:1 1 100%}
}
`;

/** 子域输入框的 HTML5 约束必须与 subdomain.js 一致（不一致 = 前端放过去、后端拒） */
function subPattern() {
  const S = require('./subdomain');
  return { min: S.MIN, max: S.MAX, re: '[a-z0-9][a-z0-9_-]{' + (S.MIN - 2) + ',' + (S.MAX - 2) + '}[a-z0-9]' };
}

/**
 * @param {{lang?:string, me:object, blog?:object|null, base:string, sub?:string,
 *          warn?:string, back?:string}} o
 * @returns {{body:string,title:string,noSide:boolean,noindex:boolean,pageType:string,css:string}}
 */
function page(o) {
  const me = (o && o.me) || {};
  const base = String((o && o.base) || '');
  const blog = (o && o.blog) || null;

  /* 没有多租户就别开这一页（server 已经拦过，这里再兜一次 —— 直接调本模块时不会出错） */
  if (!base) return null;

  const p = subPattern();
  const pre = String((o && o.sub) || '').trim().toLowerCase().slice(0, p.max);
  const warn = String((o && o.warn) || '').trim().slice(0, 200);
  const nick = String(me.nickname || me.username || '').trim();

  const warnHtml = warn ? `<div class="dm-warn">${esc(warn)}</div>` : '';

  if (blog && blog.subdomain) {
    const sub = String(blog.subdomain);
    const home = 'https://' + sub + '.' + base + '/';
    const admin = home + 'admin';
    /* ★ 标题行给的是"博客名"，不是"用户名" —— 用户认自己的博客靠名字，
       用户名是他登录用的东西，摆在博客地址旁边只会让人以为地址是登录名。 */
    const title = String(blog.title || sub);
    const body = `
<h1 class="dm-h1">我的博客</h1>
<div class="dm-card">
  <p class="dm-k">你的博客</p>
  <div class="dm-addr">${esc(sub)}<em>.${esc(base)}</em></div>
  <p class="dm-meta">${esc(title)} · 已开通。后台就在同一个地址下的 <code>/admin</code>，建议收藏。</p>
  <div class="dm-acts">
    <a class="dm-btn primary" href="${esc(admin)}">进入后台<span aria-hidden="true">→</span></a>
    <a class="dm-btn" href="${esc(home)}">看看博客</a>
  </div>
</div>
<ul class="dm-tips">
  <li>后台地址：<b>${esc(sub)}.${esc(base)}/admin</b> —— 就是这个，不用记别的入口</li>
  <li>写文章、改分类标签、换配色、看评论，都在后台里</li>
  <li>前台首页就是你的博客：<b>${esc(sub)}.${esc(base)}</b></li>
</ul>
<p class="dm-foot">账号资料、密码、通知在<a href="/my">账号中心</a>（那是登录用的账号，不是博客）。</p>`;

    return {
      body,
      title: '我的博客',
      noSide: false,      // 给左侧栏会重复导航；这里内容本身就是一件事
      noindex: true,
      pageType: 'domains',
      css: CSS,
    };
  }

  /* ── 还没开通：一个输入框，别的一概不放 ───────────────────────────────── */
  const body = `
<h1 class="dm-h1">开通你的博客</h1>
<p class="dm-sub">${nick ? esc(nick) + '，' : ''}你还没有自己的博客。填一个名字就能开 ——
地址是 <b>名字.${esc(base)}</b>，独立的一个站，不是本站下面的一个栏目。</p>
${warnHtml}
<form class="dm-form" method="post" action="/domains/claim">
  <label class="dm-field">
    <input name="sub" type="text" value="${esc(pre)}" placeholder="你的名字"
      aria-label="博客地址前缀" autocomplete="off" autocapitalize="none" spellcheck="false"
      minlength="${p.min}" maxlength="${p.max}" pattern="${p.re}"
      title="${p.min}–${p.max} 个字符，只能用小写字母、数字、- 和 _"
      required${pre ? '' : ' autofocus'}>
    <span class="dm-sfx">.${esc(base)}</span>
  </label>
  <button type="submit">开通</button>
</form>
<ul class="dm-tips">
  <li><b>${p.min}–${p.max} 个字符</b>，只能用小写字母、数字、<code>-</code> 和 <code>_</code>，开头结尾要是字母或数字</li>
  <li>一个账号开一个博客，开了就能写</li>
  <li>写完就是一本能翻的书：分类、标签、归档、搜索都有</li>
  <li>文章存在自己的库里，能导出带走</li>
</ul>
<p class="dm-foot">已经有地址了？直接用 <b>名字.${esc(base)}</b> 打开你的博客，右上角就能进后台。<br>
第一次用、不知道后台哪个按钮管什么？<a href="/help">看使用帮助</a>（一步一步，带图说着位置）。</p>`;

  return {
    body,
    title: '开通你的博客',
    noSide: false,
    noindex: true,
    pageType: 'domains',
    css: CSS,
  };
}

/** 「我的博客」这几个字在页头要用的地址（三态共用一份判断，避免两处口径不同） */
function adminUrl(blog, base) {
  const sub = String((blog && blog.subdomain) || '');
  if (!sub || !base) return '';
  return 'https://' + sub + '.' + base + '/admin';
}

module.exports = { page, adminUrl, CSS };

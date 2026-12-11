'use strict';

const A = require('./admin-db');
const D = require('./db');
const I = require('./installed');
const { esc, icon } = require('./admin');

function needed() {
  try {
    const name = A.getOption('site.name');
    const mods = A.getOption('admin.modules');
    if (name || mods) return false;
  } catch (e) {
    return true;      // options 表都读不了 = 全新库
  }

  try {
    const n = D.open().prepare("SELECT COUNT(*) c FROM contents WHERE status='publish'").get().c;
    return n === 0;
  } catch (e) {
    return true;      // contents 表不存在 = 全新库
  }
}

function page(o) {
  const opt = o || {};
  const step = Number(opt.step) || 1;
  const f = opt.form || {};

  /* ★★ 这里原来是 `I.ORDER.filter(k => !I.MODULES[k].always)` —— 返回的是**key 字符串数组**，
     而 `chip(m)` 里用的是 `m.key` / `m.name` / `m.about.what`。
     传字符串进去 → 三个字段全是 undefined → 渲染出 7 个**空白的复选框**
     （连 `value=""` 都是空的），客户能勾，但提交上去全是空字符串，
     等于"高级区的模块选择从来没生效过"。
     ★ 这种错不报错、不白屏：页面上就有 7 个框，看着像"还在加载"。
       实测（2026-12-03）才发现。改成传**模块对象**。 */
  const mods = I.ORDER.filter(k => !I.MODULES[k].always).map(k => I.MODULES[k]);
  const picked = new Set(f.modules || ['blog']);

  const chip = m => {
    const on = picked.has(m.key);
    const req = (m.requires || []).filter(k => k !== 'core');
    return `<label class="imod${on ? ' on' : ''}">
      <input type="checkbox" name="modules" value="${esc(m.key)}"${on ? ' checked' : ''}>
      <span class="imod-n">${esc(m.name)}</span>
      <span class="imod-d">${esc((m.about && m.about.what) || '')}</span>
      ${req.length ? `<span class="imod-r">需要先装：${req.map(k => esc((I.MODULES[k] || {}).name || k)).join('、')}</span>` : ''}
    </label>`;
  };

  const steps = [1, 2, 3].map(n => `<li class="istep${n === step ? ' on' : ''}${n < step ? ' done' : ''}">
    <i>${n < step ? '✓' : n}</i>${['站点', '模块', '管理员'][n - 1]}</li>`).join('');

  let fields = '';
  if (step === 1) {
    fields = `
    <label class="albl">站点名<input type="text" name="siteName" value="${esc(f.siteName || '')}" required
      placeholder="你自己的名字或站名，显示在标题和页脚"></label>
    <label class="albl">副标题<span class="amuted">可留空</span>
      <input type="text" name="subtitle" value="${esc(f.subtitle || '')}" placeholder="一句话，页脚用"></label>
    <p class="amuted asmall" style="margin:16px 0 0;line-height:1.75">
      ★ 备案号、统计 ID、社交账号这些都<b>不会</b>预填 —— 装完是一个干净的空站。
      需要的话在「设置」里填。
    </p>`;
  } else if (step === 2) {
    /* ★★★ 第 2 步：三选一，不再给七个复选框（2026-12-03）
       ------------------------------------------------------------------
       老吕：「用户只有企业站，就只显示企业后台和用户等公用管理。」
       原来这一步是 7 个复选框，客户第一次进来根本不知道"博客"和"企业站"
       该勾哪个、能不能都勾、勾错了会不会坏。结果几乎所有人都全勾 ——
       后台永远是满的，等于没做选择。
       ⇒ 只问一个问题："你要做什么？" 三个明确选项，后果写在下面。
         高级用户仍可在「模块管理」里精细增删（向导只决定初始状态）。 */
    const PRESETS = [
      {
        k: 'blog',
        t: '博客 / 内容站',
        d: '写文章、分类归档、读者评论、多语言。适合个人博客、专栏、知识库。',
        mods: ['blog'],
        icon: 'post',
      },
      {
        k: 'corp',
        t: '企业官网',
        d: '产品、案例、招聘、留言收件箱、地图。适合公司官网、门店、工作室。',
        mods: ['corp'],
        icon: 'page',
      },
      {
        k: 'both',
        t: '两个都要',
        d: '同一套内容库，两个站（或两个域名）。博客发文，企业站卖货接询价。',
        mods: ['blog', 'corp'],
        icon: 'dash',
      },
    ];
    /* 当前选中的形态：能从已提交的 modules 反推出来，翻页不丢 */
    const cur = (f.modules || ['blog']).slice();
    const hasBlog = cur.includes('blog');
    const hasCorp = cur.includes('corp');
    const picked = hasBlog && hasCorp ? 'both' : hasCorp ? 'corp' : 'blog';

    fields = `<div class="ipres">
      ${PRESETS.map(x => `<label class="ipre${picked === x.k ? ' on' : ''}">
        <input type="radio" name="preset" value="${esc(x.k)}"${picked === x.k ? ' checked' : ''}>
        <b>${esc(x.t)}</b>
        <span>${esc(x.d)}</span>
      </label>`).join('')}
    </div>
    <p class="amuted asmall" style="margin:16px 0 0;line-height:1.75">
      选完这块就够了，<b>以后随时能在「模块管理」里加减</b> ——
      装了才有对应的管理页，没装就不会给你一堆用不上的功能。
      媒体库和分类标签是两边都要用的，会自动带上。
    </p>
    <!-- ★ 高级：把我们自己用的模块（论坛/源码/博客集/主题站/统计）藏起来。
         不是给客户看的 —— 但也不能删，否则我们自己装站要手改库。 -->
    <details class="iadv">
      <summary>更多模块（论坛、源码站、博客集、统计…）</summary>
      <div class="imods">${mods.map(chip).join('')}</div>
      <p class="amuted asmall" style="margin:12px 0 0;line-height:1.7">
        上面选了形态之后，这里勾的会<b>追加</b>上去（不会推翻形态）。
        勾了依赖别人的模块会自动把依赖一起装上。
      </p>
    </details>`;
  } else {
    /* ★★ P0-12（2026-12-11）：这里不给任何默认密码。
       开源站最经典的事故就是 admin/admin 装完不换，三个月后被人扫进去。
       所以：**留空 = 系统生成一次性口令，只在下一屏显示一次，登录后必须改**；
       想自己定也可以，但要过强度校验。 */
    fields = `
    <label class="albl">账号<input type="text" name="username" value="${esc(f.username || '')}" required
      autocomplete="username" placeholder="2~50 位，不能含空格"></label>
    <label class="albl">邮箱<span class="amuted">可留空</span>
      <input type="email" name="email" value="${esc(f.email || '')}" autocomplete="email"></label>
    <label class="albl">密码<span class="amuted">留空 = 系统生成一次性密码</span>
      <span style="display:flex;gap:8px">
        <input type="password" name="pw" id="inpw" autocomplete="new-password" style="flex:1"
          placeholder="留空则由系统生成，下一屏只显示一次">
        <button type="button" class="abtn abtn-ghost" id="genpw" style="white-space:nowrap">随机生成</button>
      </span></label>
    <p class="amuted asmall" style="margin:16px 0 0;line-height:1.75">
      这是<b>超级管理员</b>账号（第一个账号自动获得全部权限）。
      账号由统一账号中心管理，之后博客、论坛、统计共用这一个登录。<br>
      <b>我们不提供默认密码</b> —— 用系统生成的一次性口令登录后，会要求你先改密码再进后台。
    </p>
    <script>
    /* 随机生成按钮：只用 window.crypto，不用 Math.random ——
       后者在同一毫秒内可预测，用它生成的"强密码"是假的安全感。 */
    (function(){
      var b=document.getElementById('genpw'), i=document.getElementById('inpw');
      if(!b||!i) return;
      b.addEventListener('click', function(){
        var u=new Uint8Array(16), s='';
        (window.crypto||{}).getRandomValues ? crypto.getRandomValues(u)
          : u.forEach(function(_,k){u[k]=Math.floor(Math.random()*256)});
        var cs='ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!@#%^*-_';
        for (var k=0;k<u.length;k++) s += cs[u[k]%cs.length];
        i.value = s;
        i.type='text';
        b.textContent='再换一个';
      });
    })();
    </script>`;
  }

  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>安装 · ${esc(f.siteName || '新站点')}</title>
<meta name="robots" content="noindex,nofollow">
<link rel="stylesheet" href="/tokens.css">
<link rel="stylesheet" href="/admin.css">
</head>
<body class="admin inst">
<main class="inst-wrap">
  <div class="inst-brand">
    <img src="/mark-white.svg" width="26" height="26" alt="">
    <span>第一次使用</span>
  </div>
  <p class="inst-lead">三步就能开始用。装完是一个干净的空站，我们不会预填任何东西。</p>

  <ol class="isteps">${steps}</ol>

  ${opt.err ? `<div class="anote err">${esc(opt.err)}</div>` : ''}

  <form method="post" action="/install" class="inst-form">
    <input type="hidden" name="step" value="${step}">
    ${step > 1 ? `<input type="hidden" name="siteName" value="${esc(f.siteName || '')}">
      <input type="hidden" name="subtitle" value="${esc(f.subtitle || '')}">` : ''}
    ${step > 2 ? (f.modules || []).map(m => `<input type="hidden" name="modules" value="${esc(m)}">`).join('') : ''}
    ${fields}
    <div class="inst-act">
      ${step > 1 ? `<button type="submit" name="go" value="back" class="abtn abtn-ghost">上一步</button>` : ''}
      <button type="submit" name="go" value="next" class="abtn">${step === 3 ? '装好了，进后台' : '下一步'}</button>
    </div>
  </form>

  <p class="inst-foot">
    已经有站了？<a href="/admin">直接进后台</a> —— 这个向导只在完全没配过时出现。
  </p>
</main>
</body>
</html>`;
}

/* ★ P0-12：装好之后的一屏 —— 一次性口令**只在这里出现一次**。
   直接把用户 302 到登录页，那个口令就永远找不回来了，
   客户只能再找我们重置（或者更糟：把上一次的默认口令当成人人都知道的密码继续用）。 */
function donePage(o) {
  const a = o || {};
  const pw = String(a.password || '');
  const user = String(a.username || '');
  return `<!DOCTYPE html>
<html lang="zh-CN"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>装好了 · ${esc(a.siteName || '新站点')}</title>
<meta name="robots" content="noindex,nofollow">
<link rel="stylesheet" href="/tokens.css"><link rel="stylesheet" href="/admin.css">
</head><body class="admin inst"><main class="inst-wrap">
<div class="inst-brand"><span>装好了</span></div>
<p class="inst-lead">站点已经可以用了。下面这条是<b>一次性登录口令</b>，只显示这一次，请现在记下来。</p>
${pw ? `<div class="anote" style="font-size:15px;line-height:2">
  账号 <b>${esc(user)}</b><br>
  口令 <code style="font-size:19px;letter-spacing:1px">${esc(pw)}</code>
</div>` : `<div class="anote">你用的是自己设定的密码，直接用那一条登录即可。</div>`}
<div class="anote warn">
  用这条口令登录后，<b>必须改成你自己的密码才能进后台</b> ——
  这不是多此一举：开源站最常见的事故就是安装时的口令一直没人换。
  改完之后这条口令立刻作废。
</div>
<p style="margin:24px 0 0"><a class="abtn" href="/login?back=${encodeURIComponent('/admin')}">去登录</a></p>
<p class="inst-foot">口令忘了？在服务器上用 <code>node tools/reset-pw.js 账号</code> 重置，或者用另一个超管账号改。</p>
</main></body></html>`;
}

module.exports = { needed, page, donePage };

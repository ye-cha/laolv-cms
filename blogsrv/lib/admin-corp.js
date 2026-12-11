'use strict';
/* ============================================================================
   企业站功能包 · 后台
   ----------------------------------------------------------------------------
   ★ 与其它后台页一样：返回 `{ title, active, body, currentPath }`，
     外壳（侧栏/顶栏/通知条）由 lib/admin.js 的 shell() 出。
   ★ 不写自己的 CSS 类，全部用后台既有积木（acard / ahead / afilter / abtn / atag）。

   页签：产品 / 案例 / 留言 / 首页区块 / 表单 / 企业信息
   ========================================================================== */

const D = require('./db');
const C = require('./corp');
const A = require('./admin-db');
const R = require('./route');
const { esc } = require('./md');

const o = (k, d) => String(D.opt('corp.' + k, '') || d || '');

/* ★ 原来这里有一张 TABS 表 + 一行横向页签（tabBar），2026-12-02 删掉：
   十个页签平铺在一条滚动条里，客户找不到东西；而且它和侧栏菜单是两套导航，
   同一件事两个入口，早晚不一致。现在导航只有一处 —— `lib/modules.js` 的 corp.menu
   （菜单真源）+ 本文件底部的 `PAGES`（页面真源），两者由闸门对账。 */

/**
 * 主题页签（2026-12-02）。
 * ★ 老吕在外观页栽过一次：「不管选哪个都显示当前」。这里一开始就不走那条路：
 *   非当前的主题**文案直接写「选用这个主题」**，不用 CSS 藏。
 *   卡片本身是 <form>，点按钮即提交（没有 JS 也能用）。
 */
function themeTab(ctx) {
  const CT = require('./corp-theme');
  const cur = CT.current();
  const cards = CT.THEMES.map(t => {
    const on = t.key === cur;
    /* 三个色块：让"这一套长什么样"在点进去之前就有个概念。
       宽度/高度写在这里而不是新增 CSS 类 —— 后台只有这一处用到。 */
    const chips = (t.swatch || []).map(c =>
      `<i style="display:block;width:46px;height:24px;border-radius:4px;background:${esc(c)};box-shadow:inset 0 0 0 1px rgba(0,0,0,.10)"></i>`).join('');
    return `<section class="acard">
  <div class="acard-h">
    <h2>${esc(t.name)} <span class="amuted" style="font-weight:400">${esc(t.en || '')}</span></h2>
    <span class="atag ${on ? 'publish' : 'pick'}"
      style="${on ? '' : 'background:transparent;color:var(--blue-ink);box-shadow:inset 0 0 0 1px rgba(31,106,212,.42);font-weight:400'}">${on ? '当前' : '选用这个主题'}</span>
  </div>
  <div class="acard-b">
    <div style="display:flex;gap:6px;margin-bottom:12px">${chips}</div>
    <p class="amuted" style="margin:0 0 14px">${esc(t.desc)}</p>
    ${on ? '<p class="amuted" style="margin:0">正在使用。改这个主题的文件只影响它自己，别的主题看不到变化。</p>'
      : `<form method="post" action="/admin/corp/do">
      <input type="hidden" name="op" value="theme">
      <input type="hidden" name="key" value="${esc(t.key)}">
      <button class="abtn primary" type="submit">换成「${esc(t.name)}」</button>
      <a class="abtn ghost" href="/" target="_blank" rel="noopener">看现在的样子</a>
    </form>`}
  </div>
</section>`;
  }).join('');

  return `<div class="acols">${cards}</div>
<section class="acard" id="g-demo">
  <div class="acard-h">
    <h2>给客户看效果</h2>
    <span class="amuted">五套主题排成一页，客户自己点，不用我们一台台演示</span>
  </div>
  <div class="acard-b">
    <p class="amuted" style="margin:0 0 6px">演示页用的是本站<b>真实内容</b>——茶品、案例、联系方式都是自己的，
      只是换了一身皮。客户看到的就是"换这套主题后我的站长什么样"。</p>
    <p style="margin:0 0 16px">
      <a class="abtn" href="/demo" target="_blank" rel="noopener">打开主题总览 /demo →</a>
      <a class="abtn ghost" href="/demo/${esc(cur)}/" target="_blank" rel="noopener">看当前主题的演示页</a>
    </p>
    <p class="amuted" style="margin:0 0 18px;font-size:13px">
      演示页里的链接都带着主题前缀，点内页不会跳回正式主题；表单提交被拦住，不会往后台塞假留言。
      演示页标了 noindex，不会被搜索引擎收成重复内容。
    </p>
    <form method="post" action="/admin/corp/do">
      <input type="hidden" name="op" value="profile">
      <input type="hidden" name="group" value="demo">
      <div class="aset-grid">${fieldRow(require('./corp-fields').FIELDS.demo_home)}</div>
      <div class="aset-ft">
        <button class="abtn primary" type="submit">保存</button>
        <span class="amuted">默认关闭：首页仍是品牌首页</span>
      </div>
    </form>
  </div>
</section>
<section class="acard">
  <div class="acard-h"><h2>关于多主题</h2></div>
  <div class="acard-b">
    <p class="amuted" style="margin:0 0 8px">${CT.THEMES.length} 个主题是 ${CT.THEMES.length} 份完整实现，分别在 <code>themes/corp*/</code> 下：各自的 CSS、各自的页面结构、各自的类名前缀（${CT.THEMES.map(t => t.pfx).join(' / ')}）。</p>
    <p class="amuted" style="margin:0">主题只管企业站前台，不影响博客的版式；也不影响别的站。</p>
  </div>
</section>`;
}

/* ══════════════════════════════════════════════════════════════════════════
   后台首页 = 概览（2026-12-02）
   ----------------------------------------------------------------------------
   ★ 为什么要有这一页
     侧栏二级菜单在手机上会被 `@media (max-width:…){.am-sub{display:none}}` 收起，
     如果只靠侧栏，客户在手机上就没有任何入口进二级页。
     概览页把**全部功能按四组列成入口**，手机上也能一路点进去。
   ★ 概览不放"图表"。客户一天进来两次做的事只有三件：
     看有没有新留言 → 看还有几篇草稿 → 点进要改的那一页。
     所以这里是「待办 + 三个数字 + 入口」。
   ══════════════════════════════════════════════════════════════════════════ */
function overviewTab(ctx) {
  const unread = C.unreadCount();
  const nums = {
    product: C.list('product', { per: 1 }).total || 0,
    case: C.list('case', { per: 1 }).total || 0,
    doc: C.list('doc', { per: 1 }).total || 0,
    job: C.list('job', { per: 1 }).total || 0,
  };
  const ct = (() => { try { return require('./corp-theme').current(); } catch (e) { return ''; } })();
  const tname = (() => {
    try { const T = require('./corp-theme').THEMES.find(t => t.key === ct); return T ? T.name : ct; } catch (e) { return ct; }
  })();

  const stat = (n, label, href) => `<a class="acol" href="${href}">
    <b style="font-size:30px;line-height:1.2;font-variant-numeric:tabular-nums">${n}</b>
    <span class="amuted">${label}</span></a>`;

  /* 入口矩阵：与侧栏同一套分类，手机上也走得到 */
  const LINK = (href, label, hint) => `<a href="${href}" style="display:block;padding:12px 14px;border:1px solid var(--line);border-radius:10px;background:var(--card)">
    <b style="display:block;font-size:15px">${label}</b>
    <span class="amuted" style="font-size:13px;line-height:1.6;display:block;margin-top:3px">${hint}</span></a>`;

  const GROUP = [
    ['内容', [
      [PATH_OF.product, '茶品', '加一款茶、改价格与规格'],
      [PATH_OF.case, '案例', '客户怎么用我们的茶'],
      [PATH_OF.doc, '专页', '品牌故事、健康茶、资质这类长文'],
      ['/admin/corp/more', '招聘与资料', '岗位、可下载的文件'],
    ]],
    ['网站', [
      ['/admin/corp/home', '首页', '第一屏到最下面：改顺序、改每段文字'],
      ['/admin/corp/nav', '导航与栏目', '导航上的名字、显不显示、列表页导语'],
      ['/admin/corp/theme', '主题', `现在用的是「${tname}」`],
    ]],
    ['消息', [
      ['/admin/corp/messages', '留言', unread ? `${unread} 条未处理` : '没有未处理的'],
      ['/admin/corp/forms', '表单', '字段、提示语、启停'],
    ]],
    ['设置', [
      ['/admin/corp/settings', '基本信息', '公司名、logo 字、备案号、页脚'],
      ['/admin/corp/contact', '联系方式与地图', '电话、微信、地址、一键导航'],
      ['/admin/corp/seo', '搜索与分享', '搜索结果与微信转发时的标题'],
    ]],
  ];

  return `${unread ? `<div class="anotice warn" style="margin-bottom:16px">
    有 <b>${unread}</b> 条新留言没处理。<a href="/admin/corp/messages?show=todo">去看看 →</a></div>` : ''}
<section class="acard">
  <div class="acard-h">
    <h2>这里能改什么</h2>
    <span class="amuted">前台 <a href="/" target="_blank" rel="noopener">company.laolv.org</a> 上的每一句话都在这里改，保存立刻生效。</span>
  </div>
  <div class="acard-b">
    <div class="acols" style="margin-bottom:18px">
      ${stat(nums.product, '款茶品', PATH_OF.product)}
      ${stat(nums.case, '个案例', PATH_OF.case)}
      ${stat(nums.doc, '篇专页', PATH_OF.doc)}
    </div>
    ${GROUP.map(([g, items]) => `<h3 class="aset-sub" style="margin-top:6px">${g}</h3>
      <div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(230px,1fr));gap:10px;margin-bottom:6px">
        ${items.map(([h, l, d]) => LINK(h, l, d)).join('')}
      </div>`).join('')}
  </div>
</section>
<section class="acard">
  <div class="acard-h"><h2>三个最常做的事</h2></div>
  <div class="acard-b">
    <ol class="amuted" style="margin:0;padding-left:20px;line-height:2">
      <li><b>加一款茶</b>：左边「茶品」→ 右上「＋ 新增茶品」→ 填名称、价格、传封面 → 发布。前台产品页与首页推荐会同时出现。</li>
      <li><b>改首屏那句话</b>：左边「首页」→ 找到「首屏」那一块 → 「改这段文字」→ 改完保存。</li>
      <li><b>看有没有人咨询</b>：左边「留言」。客户在前台填的表单会直接进来，不会漏在某个邮箱里。</li>
    </ol>
  </div>
</section>`;
}

/* ══════════════════════════════════════════════════════════════════════════
   ★★★ 页面表 = 后台"有哪些页"的**唯一真源**（2026-12-02 重规划）
   ----------------------------------------------------------------------------
   闸门 `tools/check-corp-admin.js` 直接 require 这张表，与 `lib/modules.js` 里
   corp 菜单的 sub 逐项对账：菜单里有的页面必须在这里，这里有的必须在菜单里。
   两边任何一边加了东西而另一边没跟，闸门立刻红 —— 这比人工看菜单可靠。
   ══════════════════════════════════════════════════════════════════════════ */
const PAGES = [
  { key: '', title: '概览', lead: '前台每个栏目都在左边有同名的入口。改完保存，前台立刻生效。', render: overviewTab },

  /* ★ lead 要写清"这一页和前台的哪一屏是同一件事"（2026-12-02）
     前台导航的「合作」「茶品」都是首页锚点，落到的是首页的区块；
     而条目本身在案例页 / 茶品页。不写清这一句，客户会去案例页找"合作"那行字。 */
  { key: 'products', title: '茶品', lead: '一款茶一条。首页「当季茶品」那一屏和产品页都从这里取；那一屏的标题与说明在「首页」页改。', render: ctx => listTab(ctx, 'product', '茶品') },
  { key: 'cases', title: '案例', lead: '客户是谁、用了什么、结果如何。首页「合作」那一屏挑前几条展示；那一屏的标题与说明在「首页」页改。', render: ctx => listTab(ctx, 'case', '案例') },
  { key: 'docs', title: '专页', lead: '品牌故事、什么是健康茶、资质这类长文。专页不在导航里，靠文章内的链接或首屏按钮进入。', render: docsTab },

  { key: 'more', title: '招聘与资料', lead: '两段互相独立：上面是岗位，下面是可下载的文件。不用哪个就把哪段清空。', render: moreTab },

  { key: 'home', title: '首页', lead: '前台首页从上到下有九块。这一页既改顺序和显隐，也改每一块的文字——不用再跑到别处找。', render: homeTab },
  { key: 'nav', title: '导航与栏目', lead: '导航上那几个字叫什么、显不显示，以及每个列表页顶部的导语。', render: navTab },
  { key: 'theme', title: '主题', lead: '五套完整实现，换主题不丢内容。主题只管样式，改不了文案。', render: themeTab },

  { key: 'messages', title: '留言', lead: '前台联系表单提交的咨询都会进这里。标「已联系」只是给自己看的，不会通知对方。', render: messagesTab },
  { key: 'forms', title: '表单', lead: '前台用哪个表单收咨询、字段有哪些、提交后说什么。', render: formsTab },

  /* ── 商店（2026-12-03 · B5/B6）────────────────────────────────────────
     ★ 放在「消息」与「设置」之间：它是"把东西卖出去"的一环，
       逻辑上接在"有人来问"后面。 */
  { key: 'shop', title: '商店设置', lead: '开不开在线商店、运费怎么算、满多少免运费。', render: shopTab },
  { key: 'stock', title: '库存', lead: '每款茶的库存与货号。库存填 0 前台显示「缺货」；不填就是不限库存。', render: stockTab },
  { key: 'orders', title: '订单', lead: '下单、付款、发货、退款。付款状态是系统按支付回调自动改的，发货要你手动点。', render: ordersTab },
  { key: 'coupons', title: '优惠券', lead: '折扣码、固定金额券。用量按"下单成功"才算，下了单没付不消耗。', render: couponsTab },
  { key: 'pay', title: '支付方式', lead: '微信、支付宝、货到付款。每个方式单独配置，配不全会告诉你缺哪一项。', render: payTab },

  { key: 'settings', title: '基本信息', lead: '页头、页脚、浏览器标题里出现的那些字。', render: ctx => settingsTab(ctx, ['basic']) },
  { key: 'contact', title: '联系方式与地图', lead: '页头电话、页脚、留言区、联系页都从这里取。填了经纬度，联系页会出现地图和一键导航。', render: ctx => settingsTab(ctx, ['contact', 'loc']) },
  { key: 'seo', title: '搜索与分享', lead: '搜索引擎和微信转发时显示什么。留空会自动用公司名 + 定位。', render: ctx => settingsTab(ctx, ['seo']) },
];

/* 专页 = 列表 + 页脚那句 */
function docsTab(ctx) {
  return listTab(ctx, 'doc', '专页') + settingsTab(ctx, ['doc']);
}

/* 招聘与资料：两段各自独立搜索/分页，所以各带一个参数前缀 */
function moreTab(ctx) {
  return listTab(ctx, 'job', '岗位', { pfx: 'job' })
    + settingsTab(ctx, ['job'])
    + listTab(ctx, 'download', '资料', { pfx: 'dl' });
}

function page(ctx, sub) {
  const q = ctx.url.searchParams;

  /* ★ 旧地址兼容（2026-12-02）：`?tab=xxx` 是重规划前的唯一入口，
     客户的书签、我们发过的截图链接都还是这个样子。老地址一律跳新路径，
     不做"两套并存"—— 并存就等于两套真源，早晚不一致。 */
  const tab = String(q.get('tab') || '');
  const TAB2PATH = {
    products: '/admin/corp/products', cases: '/admin/corp/cases', docs: '/admin/corp/docs',
    jobs: '/admin/corp/more', downloads: '/admin/corp/more',
    messages: '/admin/corp/messages', forms: '/admin/corp/forms', theme: '/admin/corp/theme',
    home: '/admin/corp/home',
    /* settings / profile 两个老名字 → 基本信息（其余组在 contact / seo 两个新页） */
    settings: '/admin/corp/settings', profile: '/admin/corp/settings',
  };
  if (!sub && tab && TAB2PATH[tab]) {
    const rest = new URLSearchParams(q);
    rest.delete('tab');
    const qs = rest.toString();
    return { redirect: TAB2PATH[tab] + (qs ? '?' + qs : '') };
  }

  const key = sub || '';
  /* 认不出的子路径回概览，不要 404 —— 客户手改地址栏很常见 */
  const p = PAGES.find(x => x.key === key) || PAGES[0];

  return {
    title: p.title,
    active: 'corp',
    /* ★ 侧栏高亮靠这个：必须等于真实 pathname（见 admin.js 的 sub 渲染） */
    currentPath: '/admin/corp' + (key ? '/' + key : ''),
    body: `<div class="ahead">
  <h1 class="ah1">企业站 · ${esc(p.title)}</h1>
  <p class="amuted">${esc(p.lead)} <a href="/" target="_blank" rel="noopener">看看现在的前台 →</a></p>
</div>
${p.render(ctx)}`,
  };
}

/* ── 内容列表（产品 / 案例 / 招聘 / 下载 / 专页共用）───────────────────────
 *
 * 老吕：「用户要在后台添加网站内容，要方便快速，做成博客系统一样的。」
 *
 * 客户在这个页面上要做的事，只有五件：
 *   ① 看有哪些、大概什么状态；② 搜一条出来；③ 加一条；④ 改一条；⑤ 下架/删掉一条。
 * 所以每一行都直接给这几个动作，不要让他点进编辑器才能改状态。
 *
 * ★ 草稿必须能看见（原来永远只列 published）：
 *   存了草稿却在列表里找不到 = 客户以为没存上，于是重复建。
 * ★ 删除先移回收站（status=trash），彻底删是第二个动作 —— 误点一次不丢内容。
 */
/* ★ 内容类型 → 后台地址（2026-12-02 重规划）
   原来全靠 `/admin/corp?tab=xxx` 一个地址带 query。改成一个类型一个真实路径：
   ① 地址栏能看出自己在哪；② 侧栏子项靠 pathname 高亮，用 query 的话一项都不亮；
   ③ 客户把链接发给同事，同事打开就是同一页。
   ★ 招聘与资料合并在一页（`more`）—— 大多数企业只用其中一个，单开两个菜单项太占地方，
     但两个列表仍各自独立（各自搜索、各自分页）。 */
const PATH_OF = {
  product: '/admin/corp/products',
  case: '/admin/corp/cases',
  doc: '/admin/corp/docs',
  job: '/admin/corp/more',
  download: '/admin/corp/more',
};

function listTab(ctx, type, label, opt) {
  const q = ctx.url.searchParams;
  /* ★★ 参数前缀必须**读和写用同一个**（2026-12-02 修）
     招聘与资料合在一页，两段各用 `job_` / `dl_` 前缀区分。
     一开始只给"写链接"加了前缀、读取还是裸 `kw`/`page` —— 于是 more 页的
     搜索框提交 `job_kw=xx`，服务端去读 `kw`，读到空，**搜索永远返回全部**，
     而且分页链接 `job_page=2` 也进不去。这类 bug 不报错，只是"点了没反应"。 */
  const pfx = (opt && opt.pfx) || '';
  const pkey = pfx ? pfx + '_' : '';
  const g = k => String(q.get(pkey + k) || '');

  const pageN = Math.max(1, Number(g('page')) || 1);
  const kw = g('kw').trim();
  const st = g('st') || 'all';
  const STATUS_OK = ['all', 'publish', 'draft', 'trash'];
  const status = STATUS_OK.includes(st) ? st : 'all';

  const d = C.list(type, { page: pageN, per: 20, kw, status });
  const base = PATH_OF[type] || '/admin/corp/products';
  const cnt = d.counts || { publish: 0, draft: 0 };
  const p = R.prefix(ctx.lang || 'zh');

  /* 一处拼 URL，列表页、分页、行内回跳全用它 —— 三个地方各拼一次必然走样 */
  const url = (o) => {
    const sp = new URLSearchParams();
    const pick = { kw, st: status !== 'all' ? status : '', page: pageN > 1 ? String(pageN) : '' };
    Object.assign(pick, o || {});
    for (const [k, v] of Object.entries(pick)) {
      if (v === '' || v == null) continue;
      sp.set(pkey + k, String(v));
    }
    const s = sp.toString();
    return base + (s ? '?' + s : '');
  };
  const backQs = url();

  const tabLink = (k, name, n) => `<a class="atab-l${status === k ? ' on' : ''}"
    href="${url({ st: k === 'all' ? '' : k, page: '' })}">${name}<b>${n}</b></a>`;

  const actForm = (id, act, text, cls) => `<form method="post" action="/admin/corp/do" style="display:inline">
    <input type="hidden" name="op" value="item">
    <input type="hidden" name="id" value="${id}">
    <input type="hidden" name="act" value="${act}">
    <input type="hidden" name="back" value="${esc(backQs)}">
    <button class="abtn ghost sm${cls ? ' ' + cls : ''}" type="submit">${text}</button></form>`;

  const rows = d.rows.map(it => {
    const thumb = it.cover
      ? `<img class="athumb" src="${esc(it.cover)}" alt="" loading="lazy">`
      : `<span class="athumb is-empty" aria-hidden="true"></span>`;
    const front = C.segOf(type) + '/' + encodeURIComponent(it.slug) + '.html';
    const sub = type === 'product' ? (it.description || '')
      : type === 'job' ? (it.specs.slice(0, 2).map(x => x.v).join(' · ') || '')
        : (it.excerpt || it.description || '');
    return `<tr data-id="${it.id}">
  <td class="anowrap">${thumb}</td>
  <td>
    <b><a href="/admin/posts/${it.id}">${esc(it.title)}</a></b>
    ${it.featured ? '<span class="atag publish">置顶</span>' : ''}
    ${it.status === 'draft' ? '<span class="atag draft">草稿</span>' : ''}
    ${it.status === 'trash' ? '<span class="atag trash">回收站</span>' : ''}
    <div class="amuted asmall">/${esc(C.segOf(type))}/${esc(it.slug)}.html</div>
  </td>
  <td class="amuted acell-clip">${esc(sub || '—')}</td>
  <td class="anowrap amuted">${esc(it.specs.slice(0, 2).map(x => x.k + ' ' + x.v).join(' · ') || '—')}</td>
  <td class="anowrap amuted">${esc((it.cats[0] || {}).name || '—')}</td>
  <td class="anowrap arow-act">
    <a class="abtn ghost sm" href="/admin/posts/${it.id}">编辑</a>
    ${it.status === 'publish'
      ? `<a class="abtn ghost sm" href="${p}/${front}" target="_blank" rel="noopener">看前台</a>`
      : ''}
    ${it.status === 'trash'
      ? actForm(it.id, 'restore', '恢复')
      : (it.status === 'publish' ? actForm(it.id, 'draft', '下架') : actForm(it.id, 'publish', '发布'))}
    ${actForm(it.id, 'feature', it.featured ? '取消置顶' : '置顶')}
    ${it.status === 'trash'
      ? `<form method="post" action="/admin/corp/do" style="display:inline" onsubmit="return confirm('彻底删除后无法恢复，确定？')">
          <input type="hidden" name="op" value="item"><input type="hidden" name="id" value="${it.id}">
          <input type="hidden" name="act" value="purge"><input type="hidden" name="back" value="${esc(backQs)}">
          <button class="abtn ghost sm adanger" type="submit">彻底删除</button></form>`
      : `<form method="post" action="/admin/corp/do" style="display:inline" onsubmit="return confirm('移到回收站？可以再恢复。')">
          <input type="hidden" name="op" value="item"><input type="hidden" name="id" value="${it.id}">
          <input type="hidden" name="act" value="trash"><input type="hidden" name="back" value="${esc(backQs)}">
          <button class="abtn ghost sm" type="submit">删除</button></form>`}
  </td>
</tr>`;
  }).join('');

  const search = `<form class="afilter" method="get" action="${base}">
    ${status !== 'all' ? `<input type="hidden" name="${pkey}st" value="${status}">` : ''}
    <input type="search" name="${pkey}kw" value="${esc(kw)}" placeholder="搜标题、摘要或正文" aria-label="搜索">
    <button class="abtn" type="submit">搜索</button>
    ${kw ? `<a class="abtn ghost" href="${url({ kw: '', page: '' })}">清除</a>` : ''}
  </form>`;

  /* 锚点：more 页两个列表同页，靠 id 才能定位到"资料"那一段 */
  const headId = ` id="${pfx || type}-list"`;
  return `<section class="acard"${headId}>
  <div class="acard-h">
    <h2>${esc(label)}</h2>
    <span class="amuted">共 ${cnt.publish + cnt.draft + (cnt.private || 0)} 条 · 已发布 ${cnt.publish} · 草稿 ${cnt.draft}</span>
    <a class="abtn primary" href="/admin/posts/new?type=${type}" style="margin-left:auto">＋ 新增${esc(label)}</a>
  </div>
  ${search}
  <div class="atabs">
    ${tabLink('all', '全部', cnt.publish + cnt.draft + (cnt.private || 0))}
    ${tabLink('publish', '已发布', cnt.publish)}
    ${tabLink('draft', '草稿', cnt.draft)}
  </div>
  <div class="acard-b">
    ${d.rows.length ? `<div class="atable-wrap"><table class="atable a-corp-list">
      <thead><tr><th style="width:66px">封面</th><th>名称</th><th>${type === 'product' ? '价格 / 一句话' : '摘要'}</th><th>属性</th><th>分类</th><th></th></tr></thead>
      <tbody>${rows}</tbody>
    </table></div>
    ${d.pages > 1 ? `<div class="apager">${Array.from({ length: d.pages }, (_, i) => i + 1)
      .map(n => n === d.page ? `<b>${n}</b>`
        : `<a href="${esc(url({ page: n > 1 ? String(n) : '' }))}">${n}</a>`).join('')}</div>` : ''}`
      : `<p class="amuted">${kw ? `没有匹配「${esc(kw)}」的${esc(label)}。` : `还没有${esc(label)}。点右上「＋ 新增${esc(label)}」开始。`}</p>`}
  </div>
</section>
${type === 'product' ? `<section class="acard">
  <div class="acard-h"><h2>怎么加一条产品（三步）</h2></div>
  <div class="acard-b">
    <p class="amuted" style="margin:0 0 10px">① 填名称 + 价格 → ② 传一张封面图（横竖都行，自动压成 webp）→
      ③ 想让人一眼看懂，就在「规格参数」里加几行，例如：</p>
    <pre style="background:var(--box);padding:12px;border-radius:8px;font-size:13px;line-height:1.9">规格 | 357g
压法 | 石磨压制
工艺 | 散茶发酵
年份 | 2026 春</pre>
    <p class="amuted" style="margin:10px 0 0">每一行会排成详情页里的参数表。也可以从 Excel 两列直接粘贴过来。</p>
  </div>
</section>` : ''}`;
}

/* ── 留言收件箱 ────────────────────────────────────────────────────────── */
function messagesTab(ctx) {
  const q = ctx.url.searchParams;
  const pageN = Math.max(1, Number(q.get('page')) || 1);
  const show = String(q.get('show') || '');
  const d = C.messages({
    page: pageN, per: 30,
    spam: show === 'spam' ? '1' : (show === 'all' ? '' : '0'),
    handled: show === 'todo' ? '0' : (show === 'done' ? '1' : ''),
  });

  const rows = d.rows.map(m => {
    const f = C.form(m.form_key);
    const fields = (f && f.fields) || C.DEFAULT_FIELDS;
    const detail = fields.map(fd => {
      const v = m.data[fd.k];
      return v ? `<div><span class="amuted">${esc(fd.label)}</span> ${esc(v)}</div>` : '';
    }).join('');
    return `<tr>
  <td class="anowrap"><b>${esc(m.data.name || '—')}</b>
    ${m.spam ? '<span class="atag draft">可疑</span>' : ''}
    ${m.handled ? '<span class="atag publish">已联系</span>' : ''}
    <div class="amuted" style="font-size:13px">${esc(m.data.phone || '')}</div></td>
  <td><div style="font-size:13.5px;line-height:1.85">${detail || '<span class="amuted">—</span>'}</div></td>
  <td class="anowrap amuted">${esc(String(m.created_at || '').slice(0, 16))}
    <div style="font-size:12.5px">${esc(m.page || '')}</div></td>
  <td class="anowrap">
    <form method="post" action="/admin/corp/do" style="display:inline">
      <input type="hidden" name="op" value="msg">
      <input type="hidden" name="id" value="${m.id}">
      <input type="hidden" name="handled" value="${m.handled ? 0 : 1}">
      <button class="abtn ghost sm" type="submit">${m.handled ? '标为未处理' : '标为已联系'}</button>
    </form>
    <form method="post" action="/admin/corp/do" style="display:inline" onsubmit="return confirm('删除这条留言？')">
      <input type="hidden" name="op" value="msg">
      <input type="hidden" name="id" value="${m.id}">
      <input type="hidden" name="del" value="1">
      <button class="abtn ghost sm" type="submit">删除</button>
    </form>
  </td>
</tr>`;
  }).join('');

  return `<section class="acard">
  <div class="acard-h">
    <h2>留言</h2>
    <span class="amuted">共 ${d.total} 条 · 未处理 ${C.unreadCount()}</span>
  </div>
  <div class="afilter" style="padding:0 18px 12px">
    <a class="abtn ghost sm${show === '' ? ' primary' : ''}" href="/admin/corp/messages">正常</a>
    <a class="abtn ghost sm${show === 'todo' ? ' primary' : ''}" href="/admin/corp/messages?show=todo">未处理</a>
    <a class="abtn ghost sm${show === 'done' ? ' primary' : ''}" href="/admin/corp/messages?show=done">已联系</a>
    <a class="abtn ghost sm${show === 'spam' ? ' primary' : ''}" href="/admin/corp/messages?show=spam">可疑</a>
    <a class="abtn ghost sm${show === 'all' ? ' primary' : ''}" href="/admin/corp/messages?show=all">全部</a>
  </div>
  <div class="acard-b">
    ${d.rows.length ? `<div class="atable-wrap"><table class="atable">
      <thead><tr><th>联系人</th><th>内容</th><th>时间 / 来源页</th><th>处理</th></tr></thead>
      <tbody>${rows}</tbody>
    </table></div>` : `<p class="amuted">这里还没有留言。前台提交的咨询会直接进来，不会漏在某个邮箱里。</p>`}
  </div>
</section>
<section class="acard">
  <div class="acard-h"><h2>防垃圾是怎么做的</h2></div>
  <div class="acard-b">
    <p class="amuted">三道，都在服务端，不依赖任何外部服务：① 表单里有一个正常访客看不见的字段，填了就是机器人；
      ② 从打开页面到提交少于 2 秒；③ 内容里有网址却填不出电话。<br>
      命中任一条只**标记为可疑**，不丢弃——误判时你还能在这里捞回来。</p>
  </div>
</section>`;
}

/* ── 首页：区块顺序 + 每块的文字（2026-12-02 合并）───────────────────────
 *
 * 原来这是两页：「首页区块」管顺序和开关，「网站设置 → 首页内容」管 45 个字段。
 * 客户改首屏那句话，要先知道"文字在设置里、顺序在区块里"——没人知道。
 *
 * 现在一页：每块一张卡，卡头是「叫什么 / 在前台哪一屏 / 调整按钮」，
 * 卡里是这块的全部文字（默认折叠，点「改这段文字」展开）。
 * 折叠用原生 <details>，不依赖 JS —— 后台在弱网/老浏览器上也得能用。
 */
const BLOCK_COPY = {
  hero: ['hero_img', 'hero_pic', 'hero_pic_slug', 'hero_tag_l', 'hero_tag_b', 'hero_tag_r',
    'hero_title', 'hero_title_plain', 'hero_desc',
    'hero_p_name', 'hero_p_area', 'hero_p_year', 'hero_p_craft', 'hero_p_note'],
  stats: ['stats'],
  products: ['block_products_desc', 'block_products_n'],
  advantage: ['advantage_title', 'advantage', 'adv_1', 'adv_2', 'adv_3'],
  craft: ['craft_title', 'craft_pic', 'craft'],
  cases: ['case_title', 'case_desc', 'case_lead'],
  about: ['about_title', 'about_p1', 'about_p2', 'facts', 'about_long', 'about_quote', 'quote_text', 'quote_by', 'manifesto'],
  news: ['news_title', 'news_desc'],
  cta: ['cta_title', 'cta_desc', 'form_hint'],
};

/* ★ 「在前台的哪一屏」只有一份真源：lib/corp.js 的 BLOCK_KINDS[k].where（2026-12-02）
   这里原来又抄了一份 BLOCK_WHERE —— 两份描述同一件事，改了一处另一处就成了错的。
   现在直接用 C.BLOCK_KINDS[b.k].where。 */

function homeTab(ctx) {
  const F = require('./corp-fields');
  const saved = ctx.url.searchParams.get('saved');
  const arr = C.blocks();
  const all = C.DEFAULT_BLOCKS.map(x => x.k);
  const cur = arr.map(x => x.k);
  const missing = all.filter(k => !cur.includes(k));

  const blockCard = (b, i) => {
    const meta = C.BLOCK_KINDS[b.k] || { name: b.k };
    const keys = (BLOCK_COPY[b.k] || []).filter(k => F.FIELDS[k]);
    let lastSub = '';
    const rows = keys.map(k => {
      const f = F.FIELDS[k];
      const sep = (f.sub !== lastSub) ? `<h3 class="aset-sub">${esc(f.sub || '')}</h3>` : '';
      lastSub = f.sub;
      return sep + fieldRow(f);
    }).join('');

    const btn = (do_, text, dis) => `<form method="post" action="/admin/corp/do" style="display:inline">
      <input type="hidden" name="op" value="block"><input type="hidden" name="do" value="${do_}">
      <input type="hidden" name="k" value="${esc(b.k)}">
      <button class="abtn ghost sm" type="submit"${dis ? ' disabled' : ''}>${text}</button></form>`;

    return `<section class="acard" id="b-${esc(b.k)}">
  <div class="acard-h">
    <span class="anowrap amuted" style="width:22px">${i + 1}</span>
    <h2>${esc(meta.name)}</h2>
    ${b.on ? '<span class="atag publish">显示</span>' : '<span class="atag draft">隐藏</span>'}
    <span class="amuted">${esc(meta.where || '')}</span>
    <span class="anowrap" style="margin-left:auto">
      ${btn('up', '上移', i === 0)}${btn('down', '下移', i === arr.length - 1)}${btn('toggle', b.on ? '隐藏这块' : '显示这块')}
    </span>
  </div>
  <div class="acard-b">
    ${keys.length ? `<details${saved === b.k ? ' open' : ''}>
      <summary style="cursor:pointer;font-size:14.5px;font-weight:700;color:var(--blue-ink)">改这段文字（${keys.length} 项）</summary>
      <form method="post" action="/admin/corp/do" style="margin-top:14px">
        <input type="hidden" name="op" value="profile">
        <input type="hidden" name="group" value="${esc(b.k)}">
        <div class="aset-grid">${rows}</div>
        <div class="aset-ft">
          <button class="abtn primary" type="submit">保存「${esc(meta.name)}」的文字</button>
          <span class="amuted">留空则用默认文案，不会变成空白</span>
        </div>
      </form>
    </details>`
      : `<p class="amuted" style="margin:0">这一块的内容不在这里改：${
        b.k === 'products' ? `去 <a href="${PATH_OF.product}">茶品</a> 加/改条目`
          : b.k === 'cases' ? `去 <a href="${PATH_OF.case}">案例</a> 加/改条目`
            : b.k === 'news' ? '去「文章」里写，标记为企业站的会出现在这里'
              : '条目在别的内容页里' }。</p>`}
  </div>
</section>`;
  };

  return `<div class="anotice" style="margin-bottom:16px">
    下面九块的顺序就是前台从上到下的顺序。<b>文字在每块里面改</b>，不用换页面。
  </div>
${arr.map(blockCard).join('')}
${missing.length ? `<section class="acard">
  <div class="acard-h"><h2>已隐藏的区块</h2><span class="amuted">加回来就会出现在前台对应位置</span></div>
  <div class="acard-b">
    ${missing.map(k => `<form method="post" action="/admin/corp/do" style="display:inline;margin-right:8px">
      <input type="hidden" name="op" value="block"><input type="hidden" name="do" value="add"><input type="hidden" name="k" value="${esc(k)}">
      <button class="abtn ghost sm" type="submit">+ ${esc((C.BLOCK_KINDS[k] || {}).name || k)}</button>
    </form>`).join('')}
  </div>
</section>` : ''}
<section class="acard">
  <div class="acard-h"><h2>为什么不是拖拽排版</h2></div>
  <div class="acard-b"><p class="amuted" style="margin:0">
    拖拽装修等于把版式交给使用的人，同一套代码会长出七种样子，以后改一处就得改七处。
    这里改的是「放什么、什么顺序、显不显示」，长什么样仍由主题决定。
    要换视觉就去 <a href="/admin/corp/theme">主题</a>。
  </p></div>
</section>`;
}

/* ── 导航与栏目 ──────────────────────────────────────────────────────────
 * ★ 只改名字和开关，不能增删栏目 —— 这一点必须写在页面上，不能让客户以为坏了。
 *   原因：导航那七项对应主题里**写死的锚点与路由**（/product/、/#why、/job/…），
 *   允许随便加一项就等于允许加一个 404。改成"自由栏目"要先做栏目表，
 *   那是下一步的事，现在先把话说明白。
 */
/**
 * 导航与栏目（2026-12-03 · B4 重写）
 *
 * ★ 原来这一页只有一句话："七项固定，加不了新栏目，要加得先给栏目建表"。
 *   现在建表了（nav_items），所以这一页从"只读说明"变成"能增删排序"。
 *
 * ★★ 三条设计取舍：
 *   ① 库里没有导航时**显示主题默认那七项**（灰字标"主题默认"），
 *      客户第一次进来看到的是"现在的样子"，不是一张空表。
 *   ② 保存时才把默认项落成库里的行 —— 客户不点保存，前台一行代码都不变。
 *   ③ 链接只接受本站已知路由/锚点/内容页，外链要显式勾选。
 *      填错一个 href 就是死链，客户不会知道；所以校验在前，报错要具体。
 */
function navTab(ctx) {
  const NAV = require('./nav');
  const q = (ctx && ctx.url && ctx.url.searchParams) || new URLSearchParams();
  const msg = String(q.get('msg') || '');
  const err = String(q.get('err') || '');
  const items = NAV.list('corp:main');
  const o2 = require('./corp-views').api(ctx).o;
  /* 库里有 → 用它；没有 → 用主题默认（与 defHead 的默认完全一致） */
  const rows = items.length ? items : [
    { id: 0, k: 'product', label: String(o2('label_product', '茶品')), href: '/product/', on: 1, external: 0, _def: 1 },
    { id: 0, k: 'why', label: '源头', href: '/#why', on: 1, external: 0, _def: 1 },
    { id: 0, k: 'craft', label: '工艺', href: '/#craft', on: 1, external: 0, _def: 1 },
    { id: 0, k: 'case', label: '合作', href: '/#case', on: 1, external: 0, _def: 1 },
    { id: 0, k: 'about', label: '关于', href: '/#about', on: 1, external: 0, _def: 1 },
    { id: 0, k: 'news', label: '茶事', href: '/#news', on: 1, external: 0, _def: 1 },
  ];

  const trs = rows.map((x, i) => `<tr>
  <td class="anowrap">${i + 1}</td>
  <td><b>${esc(x.label)}</b>${x._def ? ' <span class="atag draft">主题默认</span>' : ''}
    ${x.on ? '' : ' <span class="atag draft">已隐藏</span>'}</td>
  <td><code class="amuted">${esc(x.href)}</code>${x.external ? ' <span class="atag publish">外链</span>' : ''}</td>
  <td class="anowrap aright">
    ${x.id ? `<form method="post" action="/admin/corp/do" class="ainline">
      <input type="hidden" name="op" value="nav-move"><input type="hidden" name="id" value="${x.id}">
      <input type="hidden" name="dir" value="up"><button class="abtn abtn-ghost abtn-sm" type="submit" title="上移">↑</button>
    </form>
    <form method="post" action="/admin/corp/do" class="ainline">
      <input type="hidden" name="op" value="nav-move"><input type="hidden" name="id" value="${x.id}">
      <input type="hidden" name="dir" value="down"><button class="abtn abtn-ghost abtn-sm" type="submit" title="下移">↓</button>
    </form>
    <form method="post" action="/admin/corp/do" class="ainline">
      <input type="hidden" name="op" value="nav-del"><input type="hidden" name="id" value="${x.id}">
      <button class="abtn abtn-ghost abtn-sm" type="submit" onclick="return confirm('删掉这一项？')">删除</button>
    </form>` : '<span class="amuted asmall">点「保存为我的导航」后可编辑</span>'}
  </td>
</tr>`).join('');

  return `${msg ? `<div class="anote">${esc(msg)}</div>` : ''}
${err ? `<div class="anote err">${esc(err)}</div>` : ''}

<section class="acard">
  <div class="acard-h"><h2>导航现在长这样</h2>
    <a class="abtn abtn-ghost abtn-sm" href="/" target="_blank" rel="noopener" style="margin-left:auto">去前台看看</a></div>
  <div class="acard-b">
    ${items.length
      ? `<p class="amuted" style="margin:0 0 12px">改完点保存生效。顺序就是前台从左到右的顺序。</p>`
      : `<p class="amuted" style="margin:0 0 12px">
           下面是<b>主题默认</b>的六项 —— 现在还没存成你自己的导航。
           点「保存为我的导航」之后就能增删、改顺序、加栏目。
         </p>`}
    <div class="atable-wrap"><table class="atable">
      <thead><tr><th style="width:44px">#</th><th>名字</th><th>链接</th><th></th></tr></thead>
      <tbody>${trs}</tbody>
    </table></div>
    ${items.length ? '' : `<form method="post" action="/admin/corp/do" style="margin-top:14px">
      <input type="hidden" name="op" value="nav-seed">
      <button class="abtn primary" type="submit">保存为我的导航（之后可增删）</button>
    </form>`}
  </div>
</section>

${items.length ? `<section class="acard">
  <div class="acard-h"><h2>加一项</h2></div>
  <div class="acard-b">
    <form method="post" action="/admin/corp/do">
      <input type="hidden" name="op" value="nav-add">
      <div class="afield tight"><label>名字<span class="amuted">最多 8 个字比较好看</span></label>
        <input type="text" name="label" placeholder="门店" required maxlength="20"></div>
      <div class="afield tight"><label>链接</label>
        <input type="text" name="href" placeholder="/stores/ 或 /product/ 或 /#news" required>
        <span class="amuted asmall">本站地址有：/product/ /case/ /job/ /download/ /contact
          /stores/ ，或内容页 /<i>地址</i>.html，或首页锚点 /#why</span></div>
      <div class="afield tight"><label class="achk">
        <input type="checkbox" name="external" value="1"> 这是外部网站（新窗口打开）
      </label></div>
      <button class="abtn primary" type="submit">加进导航</button>
    </form>
  </div>
</section>` : ''}

${settingsTab(ctx, ['nav'])}`;
}

/* ══════════════════════════════════════════════════════════════════════════
   商店四页（2026-12-03 · B5/B6）
   --------------------------------------------------------------------------
   ★ 这四页的排版原则：**一屏能看完 + 危险动作要二次确认**。
     订单页最怕"手滑点了退款"，库存页最怕"手滑清了库存"。
   ══════════════════════════════════════════════════════════════════════════ */

/** 商店设置 */
function shopTab(ctx) {
  const ADB = require('./admin-db');
  const on = String(ADB.getOption('shop.on') || '0') === '1';
  const k = n => String(ADB.getOption('shop.' + n) || '');

  /* 只有在"没开"时才显示引导；开着的站不啰嗦 */
  return `<section class="acard">
  <div class="acard-h"><h2>在线商店</h2>
    <span class="atag ${on ? 'publish' : 'draft'}">${on ? '已开启' : '未开启'}</span></div>
  <div class="acard-b">
    <p class="amuted" style="margin:0 0 14px;line-height:1.75">
      ${on
        ? '前台已经出现「加入购物车」与结账入口，商品价格取自各茶品的「价格」字段。'
        : '关着的时候前台只有询价、没有购物车 —— 大多数企业官网不需要卖东西。'}
    </p>
    <form method="post" action="/admin/corp/do">
      <input type="hidden" name="op" value="shop-save">
      <div class="afield tight"><label class="achk">
        <input type="hidden" name="on" value="">
        <input type="checkbox" name="on" value="1"${on ? ' checked' : ''}> 开启在线商店
      </label></div>
      <div class="afield tight"><label>运费（元）</label>
        <input type="text" name="ship_fee" value="${esc(k('ship_fee') || '0')}" placeholder="10"></div>
      <div class="afield tight"><label>满多少免运费（元）</label>
        <input type="text" name="free_ship_over" value="${esc(k('free_ship_over') || '199')}" placeholder="199"></div>
      <button class="abtn primary" type="submit">保存</button>
    </form>
    ${on ? `<p class="amuted asmall" style="margin:16px 0 0;line-height:1.7">
      还没配支付方式的话，客户下单后会看到「暂时没有可用的支付方式」。
      去 <a href="/admin/corp/pay">支付方式</a> 配一个。</p>` : ''}
  </div>
</section>`;
}

/** 库存 */
function stockTab(ctx) {
  const C2 = require('./corp');
  const S = require('./shop');
  const rows = C2.list('product', { per: 200, status: 'all' }).rows;

  const trs = rows.length ? rows.map(x => {
    const st = S.stockOf(x.id);
    const price = (x.specs || []).find(s => s.k === 'price');
    return `<tr>
  <td><b>${esc(x.title)}</b>
    ${x.status === 'publish' ? '' : '<span class="atag draft">草稿</span>'}</td>
  <td class="anowrap">${price ? '¥' + esc(price.v) : '<span class="amuted">未定价</span>'}</td>
  <td class="anowrap">
    <form method="post" action="/admin/corp/do" class="ainline">
      <input type="hidden" name="op" value="stock-set">
      <input type="hidden" name="cid" value="${x.id}">
      <input type="text" name="stock" value="${st.configured ? st.stock : ''}"
        placeholder="不限" style="width:88px;padding:7px 9px">
      <button class="abtn abtn-ghost abtn-sm" type="submit">存</button>
    </form>
  </td>
  <td class="anowrap amuted">${st.configured ? st.reserved + ' 已锁定 / ' + st.avail + ' 可卖' : '不限库存'}</td>
</tr>`;
  }).join('') : `<tr><td colspan="4" class="amuted">还没有茶品。先建茶品。</td></tr>`;

  return `<section class="acard">
  <div class="acard-h"><h2>库存</h2>
    <a class="abtn abtn-ghost abtn-sm" href="/admin/corp/pay" style="margin-left:auto">支付方式 →</a></div>
  <div class="acard-b">
    <p class="amuted" style="margin:0 0 14px;line-height:1.75">
      留空 = 不限库存（虚拟商品、服务就这样）。填了数字就按库卖，卖完前台显示「缺货」。
      <b>「已锁定」是有人下单还没付款的数量</b>，付款成功才会真扣。
    </p>
    <div class="atable-wrap"><table class="atable">
      <thead><tr><th>商品</th><th>价格</th><th>库存</th><th>状态</th></tr></thead>
      <tbody>${trs}</tbody>
    </table></div>
  </div>
</section>`;
}

/** 订单 */
function ordersTab(ctx) {
  const S = require('./shop');
  const q = (ctx && ctx.url && ctx.url.searchParams) || new URLSearchParams();
  const status = String(q.get('status') || 'all');
  const kw = String(q.get('kw') || '');
  const r = S.listOrders({ status, kw, per: 30, page: Number(q.get('page') || 1) });

  const tabs = ['all', 'pending', 'paid', 'shipped', 'done', 'refunding', 'refunded', 'closed'];
  const tabHtml = tabs.map(k => {
    const label = k === 'all' ? '全部' : (S.STATUS[k] || {}).label || k;
    const on = k === status;
    return `<a href="/admin/corp/orders${k === 'all' ? '' : '?status=' + k}"
      class="abtn ${on ? 'primary' : 'abtn-ghost'} abtn-sm" style="margin-right:6px">${esc(label)}</a>`;
  }).join('');

  const trs = r.rows.length ? r.rows.map(o => `<tr>
  <td><a href="/admin/corp/orders?kw=${encodeURIComponent(o.order_no)}"><code>${esc(o.order_no)}</code></a></td>
  <td>${esc(o.ship_name || '—')}</td>
  <td class="anowrap">${(Number(o.amount_total) / 100).toFixed(2)}</td>
  <td><span class="atag ${o.status === 'paid' ? 'publish' : o.status === 'closed' ? 'draft' : ''}">${esc((S.STATUS[o.status] || {}).label || o.status)}</span></td>
  <td class="anowrap amuted">${esc(String(o.created_at || '').slice(0, 16))}</td>
  <td class="anowrap aright">
    ${o.status === 'pending' ? `<form method="post" action="/admin/corp/do" class="ainline">
      <input type="hidden" name="op" value="order-status"><input type="hidden" name="id" value="${o.id}">
      <input type="hidden" name="to" value="closed">
      <button class="abtn abtn-ghost abtn-sm" type="submit" onclick="return confirm('关闭这一单？')">关闭</button></form>` : ''}
    ${o.status === 'paid' ? `<form method="post" action="/admin/corp/do" class="ainline">
      <input type="hidden" name="op" value="order-ship"><input type="hidden" name="id" value="${o.id}">
      <button class="abtn abtn-sm" type="submit">发货</button></form>` : ''}
    ${['paid', 'shipped', 'done'].includes(o.status) ? `<form method="post" action="/admin/corp/do" class="ainline">
      <input type="hidden" name="op" value="order-refund"><input type="hidden" name="id" value="${o.id}">
      <input type="text" name="amount" placeholder="退款金额" style="width:96px;padding:6px 8px">
      <button class="abtn abtn-ghost abtn-sm" type="submit"
        onclick="return confirm('申请退款？确认后还要等渠道真的退成功。')">退款</button></form>` : ''}
    ${o.status === 'refunding' ? `<form method="post" action="/admin/corp/do" class="ainline">
      <input type="hidden" name="op" value="order-refund-done"><input type="hidden" name="id" value="${o.id}">
      <button class="abtn abtn-sm" type="submit">确认已退</button></form>` : ''}
  </td>
</tr>`).join('') : `<tr><td colspan="6" class="amuted">还没有订单。</td></tr>`;

  return `<section class="acard">
  <div class="acard-h"><h2>订单</h2><span class="amuted">共 ${r.total} 单</span>
    <a class="abtn abtn-ghost abtn-sm" href="/admin/corp/orders/export" style="margin-left:auto">导出对账表</a></div>
  <div class="acard-b">
    <div style="margin-bottom:14px">${tabHtml}</div>
    <form method="get" action="/admin/corp/orders" class="ainline" style="margin-bottom:12px">
      <input type="text" name="kw" value="${esc(kw)}" placeholder="单号 / 收货人 / 手机号" style="padding:8px 10px;width:240px">
      <button class="abtn abtn-ghost abtn-sm" type="submit">搜</button>
    </form>
    <div class="atable-wrap"><table class="atable">
      <thead><tr><th>单号</th><th>收货人</th><th>金额</th><th>状态</th><th>下单时间</th><th></th></tr></thead>
      <tbody>${trs}</tbody>
    </table></div>
    ${r.pages > 1 ? `<p class="amuted asmall" style="margin-top:12px">第 ${r.page} / ${r.pages} 页</p>` : ''}
  </div>
</section>`;
}

/** 优惠券 */
function couponsTab(ctx) {
  /* ★ 本文件在 lib/ 下：同级模块写 ./shop-coupon，不是 ./lib/…（2026-12-03 踩） */
  const SC = require('./shop-coupon');
  const S = require('./shop');
  SC.ensureSchema();
  const rows = SC.listCoupons();

  const trs = rows.length ? rows.map(c => `<tr>
  <td><code><b>${esc(c.code)}</b></code></td>
  <td>${c.kind === 'percent' ? '减 ' + c.value + '%' : '减 ¥' + S.fenToYuan(c.value)}</td>
  <td class="anowrap">${Number(c.min_amount) ? '满 ¥' + (Number(c.min_amount) / 100).toFixed(0) : '不限'}</td>
  <td class="anowrap">${Number(c.used)}${Number(c.total) ? ' / ' + Number(c.total) : ''}</td>
  <td class="anowrap amuted">${esc(c.ends_at || '长期')}</td>
  <td>${Number(c.enabled) ? '<span class="atag publish">在用</span>' : '<span class="atag draft">停用</span>'}</td>
  <td class="anowrap aright">
    <form method="post" action="/admin/corp/do" class="ainline">
      <input type="hidden" name="op" value="coupon-del"><input type="hidden" name="id" value="${c.id}">
      <button class="abtn abtn-ghost abtn-sm" type="submit"
        onclick="return confirm('删掉这个优惠码？已用记录保留。')">删除</button>
    </form>
  </td>
</tr>`).join('') : `<tr><td colspan="7" class="amuted">还没有优惠码。</td></tr>`;

  return `<section class="acard">
  <div class="acard-h"><h2>优惠码</h2><span class="amuted">${rows.length} 个</span></div>
  <div class="acard-b">
    <div class="atable-wrap"><table class="atable">
      <thead><tr><th>码</th><th>优惠</th><th>门槛</th><th>已用</th><th>到期</th><th>状态</th><th></th></tr></thead>
      <tbody>${trs}</tbody>
    </table></div>
  </div>
</section>

<section class="acard">
  <div class="acard-h"><h2>新建 / 修改</h2></div>
  <div class="acard-b">
    <form method="post" action="/admin/corp/do">
      <input type="hidden" name="op" value="coupon-save">
      <div class="afield tight"><label>优惠码<span class="amuted">字母数字，客户在结账页输入</span></label>
        <input type="text" name="code" placeholder="CHAYOU10" required style="text-transform:uppercase"></div>
      <div class="afield tight"><label>类型</label>
        <select name="kind">
          <option value="fixed">固定金额（减多少钱）</option>
          <option value="percent">百分比（减百分之几）</option>
        </select></div>
      <div class="afield tight"><label>金额 / 百分比</label>
        <input type="text" name="value" placeholder="固定额填 20（元）；百分比填 10（减 10%）">
        <span class="amuted asmall">百分比：填 10 就是打 9 折</span></div>
      <div class="afield tight"><label>最低消费（元）<span class="amuted">留空不限</span></label>
        <input type="text" name="min_amount" placeholder="199"></div>
      <div class="afield tight"><label>发放总量<span class="amuted">留空不限</span></label>
        <input type="text" name="total" placeholder="100"></div>
      <div class="afield tight"><label>每人限用</label>
        <input type="text" name="per_user" value="1"></div>
      <div class="afield tight"><label>截止时间<span class="amuted">格式 2026-12-31 23:59:59，留空长期</span></label>
        <input type="text" name="ends_at" placeholder="2026-12-31 23:59:59"></div>
      <div class="afield tight"><label class="achk">
        <input type="hidden" name="enabled" value="">
        <input type="checkbox" name="enabled" value="1" checked> 立即启用
      </label></div>
      <button class="abtn primary" type="submit">保存优惠码</button>
    </form>
  </div>
</section>`;
}

/** 支付方式 */
function payTab(ctx) {
  const PAY = require('./pay');
  const list = PAY.allStatus();

  const cards = list.map(s => {
    const miss = s.miss || [];
    return `<section class="acard aplug">
  <div class="acard-h"><h2>${esc(s.label)}</h2>
    <span class="atag ${s.enabled && s.ok ? 'publish' : 'draft'}">${
      !s.enabled ? '未启用' : (s.ok ? '可用' : '配置不完整')}</span></div>
  <div class="acard-b">
    ${miss.length ? `<div class="anote err" style="margin-bottom:14px">
      还缺：<b>${esc(miss.join('、'))}</b>
      <div class="amuted asmall" style="margin-top:6px">商户号与资质由部署方提供，本站只做技术对接。</div>
    </div>` : (s.enabled ? '<p class="amuted" style="margin:0 0 14px">配置完整，结账页会显示这个方式。</p>'
      : '<p class="amuted" style="margin:0 0 14px">配置已完整，勾选启用后客户就能用。</p>')}
    <form method="post" action="/admin/corp/do">
      <input type="hidden" name="op" value="pay-save">
      <input type="hidden" name="channel" value="${esc(s.key)}">
      <div class="afield tight"><label class="achk">
        <input type="hidden" name="on" value="">
        <input type="checkbox" name="on" value="1"${s.enabled ? ' checked' : ''}> 启用
      </label></div>
      ${(s.fields || []).map(f => `<div class="afield tight">
        <label>${esc(f.label)}${f.hint ? `<span class="amuted">${esc(f.hint)}</span>` : ''}</label>
        ${f.type === 'textarea'
          ? `<textarea name="f_${esc(f.k)}" rows="3" placeholder="${esc(f.ph || '')}" style="font-family:var(--mono);font-size:12.5px">${esc(PAY.cfg(s.key)[f.k] || '')}</textarea>`
          : `<input type="text" name="f_${esc(f.k)}" value="${esc(PAY.cfg(s.key)[f.k] || '')}" placeholder="${esc(f.ph || '')}">`}
      </div>`).join('')}
      <button class="abtn primary abtn-sm" type="submit">保存</button>
    </form>
  </div>
</section>`;
  }).join('');

  return `<p class="amuted" style="margin:0 0 16px;line-height:1.75">
    每个方式单独配。配不全的时候上面会写清缺哪一项 ——
    <b>但我们不代办资质、也不判断你有没有资格</b>：商户号、备案、执照由你自己准备。
  </p>
  <div class="acols">${cards}</div>`;
}

/* ── 表单设置 ──────────────────────────────────────────────────────────── */
function formsTab(ctx) {
  const forms = C.forms();
  const saved = String(ctx.url.searchParams.get('saved') || '');
  return forms.map(f => `<section class="acard" id="f-${esc(f.key)}">
  <div class="acard-h">
    <h2>${esc(f.name)}</h2>
    <span class="atag ${f.enabled ? 'publish' : 'draft'}">${f.enabled ? '启用' : '关闭'}</span>
    <code class="amuted" style="margin-left:8px">${esc(f.key)}</code>
    ${saved === f.key ? '<span class="atag publish">已保存</span>' : ''}
  </div>
  <div class="acard-b">
    <form method="post" action="/admin/corp/do">
      <input type="hidden" name="op" value="form">
      <input type="hidden" name="key" value="${esc(f.key)}">
      <div class="afield tight">
        <label>表单名称</label>
        <input type="text" name="name" value="${esc(f.name)}">
      </div>
      <div class="afield tight">
        <label>提交成功的提示语</label>
        <input type="text" name="success_msg" value="${esc(f.success_msg || '')}" placeholder="已收到，我们 1 个工作日内联系你。">
      </div>
      <div class="afield tight">
        <label>字段（一行一个，格式：<code>字段名: 标签: 类型=选项1|选项2</code>）</label>
        <textarea name="fields" rows="${Math.max(4, f.fields.length + 1)}">${f.fields.map(x => {
          /* ★ 选项必须一起显示出来（2026-12-02）：
             原来只回显 `k: 标签: 类型`，把 opts 丢了 —— 客户点一次保存，
             网页上所有下拉选项就被洗成空的，而且他看不出是自己"删"的。 */
          const t = x.type || 'text';
          const opt = Array.isArray(x.opts) && x.opts.length ? '=' + x.opts.join('|') : '';
          return `${x.k}: ${x.label}: ${t}${opt}${x.required ? ' *' : ''}`;
        }).join('\n')}</textarea>
        <p class="amuted" style="font-size:12.5px;margin-top:6px">
          类型：<code>text</code> <code>tel</code> <code>textarea</code>
          <code>select</code> <code>check</code>（多选） <code>file</code>（收简历/照片，只收 PDF 和图片）<br>
          下拉选项写在类型后面：<code>job: 应聘岗位: select=初制所主管|门店茶艺师|学徒</code><br>
          末尾加 <code>*</code> 表示必填。每个表单在 <code>/contact/</code> 下有自己的一页，
          key 就是地址最后一段（<code>contact</code> 的页面是 <code>/contact/message</code>）。</p>
      </div>
      <div class="afield tight">
        <label><input type="checkbox" name="enabled" value="1"${f.enabled ? ' checked' : ''}> 启用这个表单</label>
      </div>
      <button class="abtn primary" type="submit">保存</button>
    </form>
  </div>
</section>`).join('');
}

/* ── 网站设置（按字段注册表生成）──────────────────────────────────────────
 *
 * 老吕：「用户要在后台添加网站内容，要方便快速，做成博客系统一样的，
 *        非常容易管理，所有内容都可以设置。」
 *
 * 所以这一页不是手写的二十个 input，而是**按 lib/corp-fields.js 生成**：
 * 字段表里加一行，这里就多一个框，server.js 的保存白名单也自动认。
 *
 * ★ 2026-12-02 重规划：原来六组 79 项全部挤在一个页面（`?tab=settings`），
 *   客户要在一屏里找"电话在哪"。现在按组拆到三个页面：
 *     基本信息 = basic ｜ 联系方式与地图 = contact + loc ｜ 搜索与分享 = seo
 *   文案组（home）不进这里，它在「首页」页按区块展开（见 homeTab）。
 *
 * @param {string[]} groupKeys 要渲染哪几组（顺序即卡片顺序）
 */
function settingsTab(ctx, groupKeys) {
  const F = require('./corp-fields');
  const q = ctx.url.searchParams;
  const savedKey = String(q.get('saved') || '');
  const err = String(q.get('err') || '');
  const want = Array.isArray(groupKeys) && groupKeys.length ? groupKeys : F.GROUPS.map(g => g.key);

  const head = `${err ? `<div class="anotice warn">${esc(err)}</div>` : ''}`;

  const cards = F.GROUPS.filter(g => want.includes(g.key)).map(g => {
    let lastSub = '';
    const body = g.fields.map(f => {
      const sub = F.subOf(f.k);
      const sep = (sub !== lastSub)
        ? `<h3 class="aset-sub">${esc(sub)}</h3>` : '';
      lastSub = sub;
      return sep + fieldRow(f);
    }).join('');

    /* ★ 只有一个字段的组，卡片标题用字段名（2026-12-02）
       「招聘页」「专页」这类组是拆出来的单字段组，如果拿组名当标题，
       页面上会出现两张都叫「专页」的卡（一张是列表、一张是说明），客户分不清。
       单字段时标题直接写这项叫什么，没有歧义。 */
    const solo = g.fields.length === 1 ? g.fields[0] : null;
    const cardTitle = solo ? solo.label : g.name;
    const cardDesc = solo ? (solo.hint || '') : (g.desc || '');

    return `<section class="acard" id="g-${g.key}">
  <div class="acard-h">
    <h2>${esc(cardTitle)}</h2>
    ${cardDesc ? `<span class="amuted">${esc(cardDesc)}</span>` : ''}
    ${savedKey === g.key ? '<span class="atag publish">已保存</span>' : ''}
  </div>
  <div class="acard-b">
    <form method="post" action="/admin/corp/do">
      <input type="hidden" name="op" value="profile">
      <input type="hidden" name="group" value="${esc(g.key)}">
      <div class="aset-grid">${body}</div>
      <div class="aset-ft">
        <button class="abtn primary" type="submit">保存${solo ? '' : '「' + esc(g.name) + '」'}</button>
        <span class="amuted">保存后前台立刻生效</span>
      </div>
    </form>
  </div>
</section>`;
  }).join('');

  return head + cards;
}

/** 一个输入框。按字段类型出不同控件；image 带上传按钮。 */
function fieldRow(f) {
  const id = 'f_' + f.k;
  const v = o(f.k, '');
  const hint = f.hint ? `<p class="amuted afhint">${f.hint}</p>` : '';

  if (f.t === 'switch') {
    /* ★ 必须先放一个同名 hidden value=""(2026-12-02)：
       复选框不勾选时浏览器**根本不提交这个字段**，服务端收到的表单里没有它，
       于是"关掉"永远存不进去 —— 界面上看着关了，刷新一下又开着。
       hidden 在前、checkbox 在后，勾选时后者覆盖前者（readForm 后者胜）。 */
    return `<div class="afield tight afield-wide">
  <input type="hidden" name="${esc(f.k)}" value="">
  <label class="aswitch"><input id="${id}" type="checkbox" name="${esc(f.k)}" value="1"${v === '1' ? ' checked' : ''}>
    <span>${esc(f.label)}</span></label>
  ${hint}
</div>`;
  }

  let ctrl = '';
  if (f.t === 'textarea' || f.t === 'html' || f.t === 'lines') {
    const mono = f.t === 'lines' ? ' style="font-family:ui-monospace,Menlo,Consolas,monospace;font-size:14px;line-height:1.7"' : '';
    ctrl = `<textarea id="${id}" name="${esc(f.k)}" rows="${f.rows || 3}"
      placeholder="${esc(f.ph || '')}"${mono}>${esc(v)}</textarea>`;
  } else if (f.t === 'image') {
    ctrl = `<div class="aimg-row">
      <input id="${id}" type="text" name="${esc(f.k)}" value="${esc(v)}" placeholder="/uploads/…（或点右边上传）" autocomplete="off">
      <button type="button" class="abtn" data-upload-for="${id}">上传图片</button>
    </div>
    <img class="aimg-prev" id="pv_${id}" src="${esc(v)}" alt=""${v ? '' : ' hidden'}>`;
  } else if (f.t === 'num') {
    ctrl = `<input id="${id}" type="number" name="${esc(f.k)}" value="${esc(v)}" placeholder="${esc(f.ph || '')}" inputmode="numeric">`;
  } else {
    ctrl = `<input id="${id}" type="text" name="${esc(f.k)}" value="${esc(v)}" placeholder="${esc(f.ph || '')}" autocomplete="off">`;
  }

  const wide = (f.t === 'textarea' || f.t === 'html' || f.t === 'lines' || f.t === 'image') ? ' afield-wide' : '';
  return `<div class="afield tight${wide}">
  <label for="${id}">${esc(f.label)}</label>
  ${ctrl}
  ${hint}
</div>`;
}

module.exports = { page, PAGES };

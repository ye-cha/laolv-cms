'use strict';
/* ============================================================================
   企业站功能包 · 路由与入口
   ----------------------------------------------------------------------------
   ★ 为什么要单独一个文件而不是散在 server.js 里：
     server.js 是七站共用的（blogsrv 与 xuecha-blog 的 lib/*.js 字节相同），
     企业站的逻辑全塞进去会让每个站都背一份用不上的代码。
     这里只做两件事：① 判断路径归不归我管 ② 交给 corp-views 渲染。
     server.js 里只有 3 行调用（见文件末尾的注释）。

   ★ 关闭时零影响：isOn() 为 false 时 match() 一律返回 null，
     server.js 那边跟没接过一样。
   ========================================================================== */

const C = require('./corp');
const V = require('./corp-views');
const D = require('./db');
const R = require('./route');

/**
 * 模块是否启用。
 * ★ 必须问 `installed.has('corp')`，**不能自己读 options** ——
 *   模块解析有三个来源（site.config.js → options.admin.modules → env MODULES），
 *   自己读一处就会与后台"模块管理"页显示的状态不一致，
 *   而那种不一致最难查：后台说装了、前台 404。
 */
function isOn() {
  try { return require('./installed').has('corp'); } catch (e) { return false; }
}

/* 企业站路径前缀 → 类型。
   ★ 从 corp.js 的 SEG 派生，不另写一份：加类型时只改一处（曾经是两份，漏改就 404）。 */
const PFX = {};
for (const [type, seg] of Object.entries(C.SEG)) PFX[seg] = type;

/**
 * 解析路径。返回 null = 不归企业站管。
 * @param {string} pathname
 * @param {{company?:boolean}} [opts] company = 这次请求来自绑定的企业站域名
 * @returns {{kind:string, ...}|null}
 */
function match(pathname, opts) {
  if (!isOn()) return null;
  /* ★ 2026-12-02 补：**先决条件**——本请求归不归企业站。
     ① 来自绑定的企业站域名；② 或本站整站就是企业站（blog.layout=corp）。
     两个都不是 → 一律 null，`/product/` 在博客域名上就是普通的 404。
     不补这一条会怎样：博客域名的 /product/ 也会渲出企业站页面，
     同一批内容两个域名都能打开 —— 重复内容，SEO 上是最忌讳的那种。 */
  if (!((opts && opts.company) || isCorpLayout())) return null;

  const segs = String(pathname || '').split('/').filter(s => s !== '');
  /* 首页：两种情况下接管 ——
       ① 本站版式就是企业站（单独部署的企业站，blog.layout=corp）；
       ② 这次请求来自绑定的企业站域名（同一套库两个域名，2026-12-02）。
     ★ ② 必须显式传，不能自己去读请求头：match() 是纯函数，
       拿不到 req 的地方（闸门/预渲染）也要能算出同样的结果。 */
  if (!segs.length) {
    /* ★ 可选：把 `/` 直接开成主题总览页（2026-12-04）。
     *   默认**关**——company.laolv.org 的首页是后月的品牌门面，
     *   换成"选主题"会让人以为走错了站。做招商/卖模板的站才需要它：
     *   后台把 `corp.demo_home` 设成 1，首页立刻变成 `/demo` 那份内容，
     *   正式品牌首页仍在 `/demo/<当前主题>/` 里能打开。
     *   这是一个 option，不用改代码、不用重启。 */
    let demoHome = false;
    try { demoHome = String(D.opt('corp.demo_home', '0') || '0') === '1'; } catch (e) { demoHome = false; }
    if (demoHome) return { kind: 'corp_demo_index' };
    return { kind: 'corp_home' };
  }

  const head = segs[0].toLowerCase();

  /* ── /demo：主题总览与演示（2026-12-04）────────────────────────────────
     老吕：「参考 chinacss，做企业的主页，各个主题进入演示界面」
     · /demo            → 主题总览（选主题）
     · /demo/<key>/     → 用那套主题渲染企业站首页
     · /demo/<key>/xxx  → 同一套主题下的内页（产品/案例/联系…）

     ★ 为什么内页也要带上主题前缀，而不是只做首页：
       只做首页的话，客户在演示里点"产品"，页面会悄悄换回正式主题的样式 ——
       看起来像 bug（"点一下就走样了"）。把剩余路径递归交给同一个 match()，
       内页就自然跟着演示主题，且不用为每个主题各写一遍链接。
     ★ 递归有终止保证：剥掉 'demo' 后剩余路径不会再以 demo 开头，
       且 segs 长度严格递减。 */
  if (head === 'demo') {
    const CT = require('./corp-theme');
    if (segs.length === 1) return { kind: 'corp_demo_index' };

    const want = String(segs[1] || '').toLowerCase();
    /* 只认登记过的主题 key：`/demo/laolv` 之类一律 404，
       否则等于开了个"任意版式预览器"，能把博客版式套进企业站。 */
    if (!CT.THEMES.some(t => t.key === want)) return { kind: '404' };

    const rest = '/' + segs.slice(2).join('/');
    const inner = match(rest, opts);
    if (!inner || String(inner.kind || '') === '404') return { kind: '404' };
    return { ...inner, demoTheme: want };
  }

  if (head === 'contact') {
    /* ★ /contact/<key> 是**每个表单的独立投递页**（2026-12-02）
       老吕：「每个表单都做专门的投递页面，分析每一个表单的个性，都做更适合的独立页面。」
       路径用 /contact/apply 而不是 /form/apply：它和 /contact 同族，
       客户在地址栏一看就知道"这是和企业联系的一类页面"。
       老的 `?p=` 预设入口保留（产品页"就这款，聊聊"会带产品名过来）。 */
    if (segs.length === 1) return { kind: 'corp_contact', preset: '' };
    if (segs.length === 2) {
      const key = String(segs[1] || '').toLowerCase();
      /* `message` 是 /contact/message → 通用留言表单（key 是 contact） */
      const real = key === 'message' ? 'contact' : key;
      if (/^[a-z][a-z0-9_-]{0,20}$/.test(real)) {
        return { kind: 'corp_form', formKey: real, preset: '' };
      }
      return { kind: '404' };
    }
    return { kind: '404' };
  }
  if (head === 'inquiry') return { kind: 'corp_inquiry' };

  const type = PFX[head];
  if (!type) return null;

  /* /product/            列表
     /product/<cat>/      分类列表（cat 是 metas.slug）
     /product/<slug>.html 详情 */
  if (segs.length === 1) return { kind: 'corp_list', corpType: type, page: 1 };

  const last = segs[segs.length - 1];
  if (segs.length === 2 && /\.html$/i.test(last)) {
    return { kind: 'corp_single', corpType: type, slug: last.slice(0, -5) };
  }
  if (segs.length === 2 || (segs.length === 3 && segs[2] === '')) {
    /* 分类：要能查到 id */
    const meta = safe(() => D.metaBySlug('category', segs[1], 'zh'));
    if (meta) return { kind: 'corp_list', corpType: type, catId: meta.id, catSlug: segs[1], page: 1 };
    return { kind: '404' };
  }
  if (segs.length === 4 && segs[2] === 'page') {
    const meta = safe(() => D.metaBySlug('category', segs[1], 'zh'));
    return { kind: 'corp_list', corpType: type, catId: meta ? meta.id : 0, catSlug: segs[1], page: Math.max(1, Number(segs[3]) || 1) };
  }
  return { kind: '404' };
}

function safe(fn) { try { return fn(); } catch (e) { return null; } }

/**
 * 本站是不是"企业站"。
 * ★ 判据用 `blog.layout`（版式）而不是 `site.kind`：
 *   版式是**这个博客自己选的**，一站一值，切换立即生效；
 *   site.kind 是整站身份，改它要重启且影响其它判断（比如 kangri 的专题页）。
 * ★ 同时认 `site.kind === 'corp'`：给"故意不换版式但要走企业站路由"的情况留口子。
 */
function isCorpLayout() {
  try {
    if (String(D.opt('site.kind', '') || '') === 'corp') return true;
    /* ★ 2026-12-02：企业站有四个主题（corp / corp-sujian / corp-huojia / corp-yeshan），
       写死等于 'corp' 会让另外三个主题下的站点首页不被接管 —— 不报错、只是首页变博客。 */
    const lay = String(D.opt('blog.layout', '') || '');
    /* 显式设成某套企业站主题（corp / corp-sujian / corp-huojia / corp-yeshan）→ 就是企业站 */
    if (lay && require('./theme-css').isCorp(lay)) return true;
    /* ★★ 2026-12-11（开源版 G1c 抓到的）：版式不是企业站主题时，看**装了哪些模块**。
       只装 corp、没装 blog 的部署，本站身份就是企业站 —— 这时候还退回博客版式，
       会让 `/` 被博客首页接管：装完企业站看到的是「首页 / 文章分类 / 标签 / 还没有内容」，
       而企业站的路由（/product /case /contact）其实全都在。G1c 抓到的证据是
       "首页 title 是『我的站点』、正文没有产品/案例/关于"，与 modules 里只有 corp 对不上。
       ★ 为什么不能靠"blog.layout 为空"来判断：全新安装时它会被写成 `default`
         （实测库值就是 "default"，不是空串），所以按空串判断永远进不来。
       ★ 为什么加 `!has('blog')`：blog+corp 都装时（向导里的「两个都要」），
         首页给博客还是官网要由用户自己定（blog.layout），不能替他选。 */
    const I = require('./installed');
    if (I.has('corp') && !I.has('blog')) return true;
    return false;
  } catch (e) { return false; }
}

/** 渲染。返回 { body, title, ... } 或 null */
function render(route, lang, url, ctx) {
  if (!route || !String(route.kind || '').startsWith('corp_')) return null;

  /* ★ 统计打点（2026-12-03）：**这里是企业站前台唯一的渲染入口**。
     ------------------------------------------------------------------
     一开始写在 server.js 的 `case 'corp_home'` 里 —— 那是错的：
     企业站前台走 `specialRoute` 分支（server.js 先用 CR.match 命中，
     再由 specialMod.render 渲染），根本不进那个 switch。
     现象：插件页显示"已启用"，但访问量永远是 0，控制台一句错都没有。
     ⇒ 打点必须挂在"真的渲染了企业站页面"的地方，300 行下游写再好也不会被执行。 */
  if (/^corp_(home|contact|form|list|single|demo_index)$/.test(String(route.kind))) {
    try {
      const P = require('./plugins');
      const st = P.state('simple-stat');
      if (st && st.enabled) {
        /* ★ pathname 从 url 取，不指望 ctx 里有（ctx 是 server.js 拼的，
           历史上没有这个字段）。用 url.pathname 才拿得到真实路径。 */
        const p = String((url && url.pathname) || (ctx && ctx.pathname) || '/');
        require('../plugins/simple-stat').hit(p);
      }
    } catch (e) { /* 统计失败绝不影响页面 */ }
  }
  /**
   * 版式由企业站**自己的**选项决定（corp.theme），不是 blog.layout。
   * ★ 两条路都要走这里：
   *   ① 绑定域名（company.*）——server.js 那边也算了，但这里才是最终口径；
   *   ② 整站就是企业站（blog.layout=corp）——此时 blog.layout 只有 'corp' 一个值，
   *      主题选了「素笺」也得靠这一行把 ctx.layout 换成 corp-sujian。
   */
  const T = require('./corp-theme');
  /* ★ 演示模式（2026-12-04）：URL 指定的主题优先于库里的 corp.theme。
   *   `/demo/<key>/` 只覆盖**这次请求**的版式，不改库、不影响正式站 ——
   *   这是"点进去看效果"与"真的换掉"的分界线，必须严格。
   *   layoutOf() 自身会校验 key，非法回落 corp（配合 match 里的白名单，双重保险）。 */
  const lay = route.demoTheme ? T.layoutOf(route.demoTheme) : T.layout();
  const base = { ...ctx, lang, layout: lay };

  /* 演示模式要给页面加一条悬浮提示（否则访客不知道自己在看样板间、也回不去）。
   * 用后处理而不是塞进 ctx：body 已经由主题的 views.js 拼完，
   * 各主题骨架不同，插在内部任何位置都会把某一套的排版顶歪。 */
  const DD = route.demoTheme ? require('./corp-demo') : null;
  const demoBar = DD ? DD.bar(lay) : '';

  /* ★ 收口：**每个返回值都必须带上 layout**（2026-12-04 踩过）。
   *   server.js 是 `L.page({ ...ctx, ...page })` —— page 里没有 layout 时，
   *   ctx.layout 会原样留下（那是 `CO_THEME().layout()`，即库里的主题）。
   *   只在 base 里改 layout 是**不够**的：base 只喂给 views 函数，
   *   返回值里没带出来。现象极其隐蔽：五套演示页的 DOM 各不相同
   *   （views.js 确实生效了），但 CSS 全是 corp 那一份 —— 页面看着
   *   "换了内容没换皮肤"，很难一眼归因。
   *   所以这里统一补 layout，别指望 views 记得透传。 */
  const finish = (r) => {
    if (!r || typeof r !== 'object') return r;
    r.layout = lay;
    if (!DD) return r;
    /* ① 站内链接带上前缀 —— 否则点内页就跳回正式主题 */
    r.body = DD.rebase(r.body, lay);
    /* ② 提示条 + 表单拦截脚本放在最前：fixed 定位，不影响任何主题布局 */
    r.body = demoBar + DD.GUARD + String(r.body || '');
    /* ③ 演示页不进搜索引擎：同内容的五个变体会被当成重复页降权 */
    r.noindex = true;
    return r;
  };

  switch (route.kind) {
    case 'corp_demo_index': {
      const r = require('./corp-demo').indexPage(base);
      /* ★ 首页即总览页时（corp.demo_home=1），canonical 必须指回 `/`：
         indexPage 默认写的是 `/demo`，那是"选主题页自己的地址"。
         同一份内容在 `/` 上返回 200 却把 canonical 指向别处，
         等于自己向搜索引擎举报重复内容（2026-12-04 补）。 */
      if (r && String((url && url.pathname) || (ctx && ctx.pathname) || '') === '/') {
        r.canonical = (ctx && ctx.origin ? ctx.origin : '') + '/';
      }
      return finish(r);
    }
    case 'corp_home':
      return finish(V.home(base));
    case 'corp_contact':
      return finish(V.contactPage({ ...base, preset: url.searchParams.get('p') || '' }));
    case 'corp_form': {
      /* 表单不存在 / 已关闭 → 404（不让客户点进一张空页面） */
      const r = V.formPage({ ...base, url }, route.formKey);
      return finish(r || { kind: '404' });
    }
    case 'corp_list':
      return finish(V.listPage({ ...base, corpType: route.corpType, catId: route.catId || 0, page: route.page || 1 }));
    case 'corp_single': {
      const it = C.bySlug(route.slug, route.corpType);
      if (!it) return { kind: '404' };
      return finish(V.singlePage({ ...base, item: it }));
    }
    default:
      return null;
  }
}

/* ── 表单提交（POST /inquiry） ────────────────────────────────────────────
   ★ 两种编码都要收（2026-12-02）：
     · 纯文字表单 → application/x-www-form-urlencoded（老路径，不变）
     · 含附件的表单（招聘投递的简历/近照）→ multipart/form-data
   文件不落临时目录：解析出来直接按 sniffDoc / sniffImage 判真伪，
   合格才写进 uploads，然后把 URL 当成普通字段值参与 submit ——
   corp_messages.data 里存的仍是 JSON，附件只是其中一个字符串值。
   这样"收件箱"的读取逻辑一行都不用改。 */

/**
 * 从 multipart 里把文件挑出来、验真伪、落盘。
 * ★ 白名单只有 pdf + jpg/png/webp：
 *   前台口连着公网，放开 doc/docx/zip 等于开了个匿名网盘，
 *   而真实的简历/照片用 pdf + 图片完全够（Word 简历可以另存 PDF）。
 * ★ 校验靠**内容头**，不信扩展名（admin-api 里同一份规则，这里只是调用）。
 */
const FORM_FILE_MAX = 5 * 1024 * 1024;      // 单个附件 5MB：简历/照片足够
const FORM_FILE_TOTAL = 3;                  // 一份投递最多 3 个附件

function takeFiles(files, form) {
  const out = {};
  const want = new Set((form.fields || []).filter(fd => fd.type === 'file').map(fd => fd.k));
  if (!files || !files.length) return out;
  const A = require('./admin-api');
  let n = 0;
  for (const fl of files) {
    if (!fl.field || !fl.data || !fl.data.length) continue;
    /* ★★ 表单没声明这个字段 → **报错，不静默丢弃**（2026-12-02）
       静默丢弃的后果：客户在旧页面（或表单字段被改过的页面）上选了简历，
       点提交，服务端把它扔了，却回一个"已收到" —— 他以为简历投出去了，
       我们这里没有附件。这种错法最难查：两边都"成功"。
       ⇒ 直接告诉他"这张表不收附件"，让他刷新重来。 */
    if (!want.has(fl.field)) {
      throw new Error('「' + (fl.filename || '附件') + '」传错地方了：这张表不收附件，请刷新页面重填');
    }
    if (++n > FORM_FILE_TOTAL) break;
    if (fl.data.length > FORM_FILE_MAX) {
      throw new Error((fl.filename || '附件') + ' 超过 5MB');
    }
    const isImg = A.sniffImage(fl.data);
    const isDoc = isImg ? null : A.sniffDoc(fl.data, fl.filename);
    if (!isImg && !isDoc) {
      throw new Error('「' + (fl.filename || '附件') + '」格式不支持，只收 PDF 和图片');
    }
    const saved = isImg ? A.saveImage(fl.data, isImg, '') : A.saveFile(fl.data, isDoc, '');
    out[fl.field] = saved.url;
  }
  return out;
}

/**
 * 提交。既可能来自 urlencoded（纯文字），也可能来自 multipart（带附件）。
 * @param {object} body   普通字段
 * @param {Array}  [files] multipart 解析出的文件
 */
/* 表单 key → 前台页面路径（唯一实现）
   ★ 2026-12-02：通用留言表单的 key 是 `contact`，页面路径却是 `/contact/message`。
     直接拼 `'/contact/' + key` 会得到 `/contact/contact` —— 那是一条 404。
     提交成功/失败后的回跳一律走这里，否则"外站 page 被拒"这条兜底路径本身就是坏的。 */
function formPath(key) {
  const k = String(key || '');
  if (!k) return '/contact';
  return '/contact/' + (k === 'contact' ? 'message' : k);
}

function handleSubmit(req, res, url, body0, files) {
  const body = { ...(body0 || {}) };
  const form = String(body.form || 'inquiry');
  const f = safe(() => require('./corp').form(form));
  if (!f) return { redirect: '/contact?err=' + encodeURIComponent('表单不存在') };

  /* ★ back 来自隐藏字段 = 可控输入，必须校验（2026-12-02）：
     只允许企业站自己的 /contact 路径，否则就是一个开放重定向
     （`page=https://坏站` → 提交完跳到别人家里）。 */
  const rawBack = String(body.page || '');
  const back = /^\/[a-z]{0,3}\/?contact(\/[a-z][a-z0-9_-]{0,20})?(\?[!-~]*)?$/.test(rawBack)
    ? rawBack
    : formPath(form);
  /* 附件：先验真伪再落盘；不合格就把错误带回表单页，别让客户白填一遍 */
  try {
    const got = takeFiles(files, f);
    for (const [k, v] of Object.entries(got)) body[k] = v;
  } catch (e) {
    /* 附件出错时，把**已经填好的文字**也一并丢掉是不对的 ——
       但 urlencoded 里没带回来（multipart 里其实有），所以把文字重新拼进提示不现实。
       折中：错误信息写清是哪个文件，客户换个文件再传，文字还在浏览器里没提交走。 */
    return { redirect: back + (back.includes('?') ? '&' : '?') + 'err=' + encodeURIComponent(e.message || '附件上传失败') };
  }

  const r = C.submit(form, body, {
    page: String(body.page || '').slice(0, 200),
    ip: String((req.headers['x-forwarded-for'] || '').split(',')[0] || req.socket?.remoteAddress || ''),
    ua: String(req.headers['user-agent'] || ''),
  });
  if (!r.ok) {
    return { redirect: back + (back.includes('?') ? '&' : '?') + 'err=' + encodeURIComponent(r.err) };
  }
  /* 回到**同一张表的页面**并显示"收到了"，而不是跳去 /contact ——
     投简历的人不该被丢到通用联系页。 */
  return { redirect: back + (back.includes('?') ? '&' : '?') + 'sent=1' };
}

module.exports = { isOn, match, render, handleSubmit, PFX };

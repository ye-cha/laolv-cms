'use strict';

const H = require('./html');
const { BLOG, STAT: STAT_ORIGIN_RAW } = require('../lib/origins');

/* ── 站名与站点地址（2026-12-11 开源版）───────────────────────────────────
   ★ 原来这一页的 title / description / keywords / canonical / og:url
     全是写死的「老吕统计」+ `https://stat.laolv.org/`。
     别人装了统计站，页面 source 里 canonical 指着我们的域名 ——
     等于告诉搜索引擎"这页的正版在 stat.laolv.org"，是最伤的一种错。
   ★ 默认值保持原样（不改生产行为）：STAT_SITE_NAME 不设 = 仍是「老吕统计」，
     PUBLIC_ORIGIN 不设 = 仍退回 stat.laolv.org。
   ★ 开源版在 compose 里传 STAT_SITE_NAME + PUBLIC_ORIGIN 即可换成自己的。 */
const SITE_NAME = String(process.env.STAT_SITE_NAME || '').trim() || '老吕统计';
const ORIGIN = String(STAT_ORIGIN_RAW || '').replace(/\/+$/, '') || 'https://stat.laolv.org';
const i18n = require('../lib/i18n');
const { t } = i18n;
const esc = H.esc;
const fmt = H.fmt;
const CH = require('../lib/chrome');
const S = require('../lib/shell');   // 前端重构 M2：页脚唯一实现
const T = require('../lib/theme');   // 配色（默认色 + 访客 cookie）
const SK = require('../lib/skins');  // 皮肤表（唯一真源）
const ICONS = require('../lib/icons'); // 图标与品牌标记（四站同一个真源）

function hpNav(o) {
  const opt = o || {};
  const links = opt.links
    ? `<nav class="sh-sub">${opt.links}</nav>`
    : '';

  return S.header({
    skin: { ...SK.skinOf('stat'), name: SITE_NAME, home: '/', mark: '/mark-white.svg' },
    current: 'stat',
    lang: 'zh',
    search: { action: '/search', placeholder: t('搜索站点或页面') },
    slots: { left: links },
    acts: opt.user
      ? `<span class="sh-admin" style="text-decoration:none">${esc(opt.user)}</span>
         <a class="sh-login" href="/admin">${esc(t('进入后台'))}</a>`
      : `<a class="sh-login" href="${BLOG}/login">${esc(t('登录'))}</a>
         <a class="sh-login" href="${BLOG}/register">${esc(t('免费申请'))}</a>`,
    wap: {
      current: 'stat',
      lang: 'zh',
      search: { action: '/search', placeholder: t('搜索站点或页面') },
      items: [
        { href: opt.user ? '/admin' : `${BLOG}/login`, label: opt.user ? t('进入后台') : t('登录'), icon: opt.user ? 'chart' : 'user' },
        { href: `${BLOG}/account`, label: t('用户中心'), icon: 'user' },
        { href: '/', label: t('首页'), icon: 'home' },
        ...(opt.links ? [
          { href: '#features', label: t('功能'), icon: 'chart' },
          { href: '#promise', label: t('为什么选它'), icon: 'shield' },
          { href: '#start', label: t('怎么接入'), icon: 'code' },
          { href: '#faq', label: t('常见问题'), icon: 'book' },
        ] : []),
      ],
    },
  });
}


function bigNum(n) {
  const en = i18n.currentLocale() === 'en';
  if (n >= 1e8) return (n / 1e8).toFixed(en ? 1 : 2) + (en ? 'B' : ' 亿');
  if (n >= 1e4) return (n / 1e4).toFixed(1) + (en ? 'M' : ' 万');
  return fmt(n);
}

function quota(db) {
  try {
    const q = require('../lib/platform-ops').quotaLeft();
    return q;
  } catch (e) { return { quota: 0, used: 0, remain: null }; }
}

function quotaInfo(n) {
  const q = quota();
  if (!q.quota) return { kind: 'open', text: '不限站点数', head: '站点名额不限' };
  if (q.remain === 0) return { kind: 'full', text: '名额已满，可先留联系方式', head: '本期名额已满' };
  return { kind: 'left', text: `还可开通 ${q.remain} 个站点`, head: `本期还可开通 ${q.remain} 个站点` };
}
function quotaText() { return quotaInfo().text; }
function quotaHead() { return quotaInfo().head; }

function realNumbers(db) {
  try {
    const sites = db.prepare('SELECT COUNT(*) c FROM sites').get().c;
    const pv = db.prepare("SELECT COALESCE(SUM(pv),0) pv FROM agg_day WHERE dim='path'").get().pv;
    const days = db.prepare('SELECT COUNT(DISTINCT day) d FROM agg_day').get().d;
    return { sites, pv, days };
  } catch (e) { return { sites: 0, pv: 0, days: 0 }; }
}

const FEATURES = [
  {
    icon: '◷',
    title: '实时在线',
    desc: '谁在看、从哪来、在看哪一页，5 秒刷新。不是"今天有多少"，是"现在有谁"。',
    link: '/admin?p=realtime',
  },
  {
    icon: '◎',
    title: 'AI 来路精确归因',
    desc: 'ChatGPT、Perplexity、Gemini、Claude 的引荐单独归类，AI 爬虫与真人访客分列——不做"其它来源"的糊涂账。',
    link: '/admin?p=src-ai',
  },
  {
    icon: '▦',
    title: '点击热区 + 滚动深度',
    desc: '访客实际点了哪里、滚到第几屏就跑了。底图用访客当时的页面快照，换分辨率也完全对齐。',
    link: '/admin?p=heatmap',
  },
  {
    icon: '▶',
    title: '屏幕录制',
    desc: '把访客操作真实录下来回放，看清他卡在哪一步。默认关闭，开启后自动保留 30 天。',
    link: '/admin?p=record',
  },
  {
    icon: '⇄',
    title: '来路与渠道追踪',
    desc: '搜索引擎、关键词、外部链接、UTM 活动分开统计。站内翻页不算来路，不会把真实来源挤下去。',
    link: '/admin?p=src-overview',
  },
  {
    icon: '☰',
    title: '访问明细与访客轨迹',
    desc: '每一次访问的时间、来源、设备、地域、停留时长、经过的页面，一条不落。',
    link: '/admin?p=visits',
  },
  {
    icon: '◆',
    title: '事件埋点',
    desc: '按钮点击、加购、下载都能记。加个 data-ms 属性就行，不用写代码。',
    link: '/admin?p=events',
  },
  {
    icon: '⬡',
    title: '蜘蛛与爬虫分列',
    desc: '搜索引擎蜘蛛抓了多少、抓了哪些页，和真人访客彻底分开，指标不被污染。',
    link: '/admin?p=bots',
  },
];

const PROMISES = [
  ['不写 Cookie', '不用弹同意框，不影响 LCP、不影响 SEO，也不会被浏览器拦。'],
  ['不存明文访客 IP', '只留加盐哈希与网段前缀，做地域和去重够用，但还原不出具体的人。'],
  ['代码贴一次永不用改', '功能开关全在后台勾选，60 秒生效。你的网站一个字都不用动。'],
  ['整站不到 200KB', '采集脚本 368 字节，异步加载、不阻塞渲染、出错也不影响你的站。'],
  ['数据在自己手里', 'SQLite 单文件，随时能整库导出。没有第三方、没有账号绑定。'],
  ['明细 90 天 · 聚合永久', '明细滚动清理省空间，趋势、UV、来源这些数字永久保留，不会越用越少。'],
];

function layoutHome(db, opt) {
  const ctx = opt || {};
  const n = realNumbers(db);
  const hasData = n.pv > 0;
  const qNow = quota();

  const featureCards = FEATURES.map(f => `<article class="hp-feat">
    <div class="hp-feat-ico">${f.icon}</div>
    <h3>${esc(t(f.title))}</h3>
    <p>${esc(t(f.desc))}</p>
  </article>`).join('');

  const promiseCards = PROMISES.map(([title, d]) => `<div class="hp-promise">
    <h4>${esc(t(title))}</h4><p>${esc(t(d))}</p>
  </div>`).join('');

  const statBar = hasData ? `<section class="hp-stats">
    <div><b>${fmt(n.sites)}</b><span>${esc(t('个站点在统计'))}</span></div>
    <div><b>${bigNum(n.pv)}</b><span>${esc(t('次页面浏览'))}</span></div>
    <div><b>${n.days}</b><span>${esc(t('天数据留存'))}</span></div>
    <div><b>368</b><span>${esc(t('字节采集脚本'))}</span></div>
  </section>` : '';

  /* 配色：这段 head 是手写的（没走 shared/shell.js 的 head），所以要自己接两样东西 ——
   *   T.boot()      首屏前定 <html data-palette>（默认色 + 访客 cookie）
   *   T.inlineCss() 9 套色系，放在本站 CSS **之后** 才盖得住
   * 漏了这两行的表现：这一站永远是默认蓝，其余六站跟着后台变 ——
   * 2026-11-25 就是这么发现的（七站里只有统计首页还是 #3f81f0）。 */
  return `<!DOCTYPE html><html lang="zh-CN"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
${T.boot()}
<title>${esc(SITE_NAME)} · ${esc(t('看得清每一个访客的网站统计'))}</title>
${ICONS.HEAD_LINKS}
<meta name="description" content="${esc(SITE_NAME)}是自建的网站统计系统：实时在线访客、AI 来路精确归因、点击热区、屏幕录制、事件埋点。不写 Cookie、不存明文 IP、代码贴一次永不用改。免费申请，人工审核后开通。">
<meta name="keywords" content="网站统计,流量统计,访问统计,AI来路,热力图,屏幕录制,${esc(SITE_NAME)}">
<link rel="canonical" href="${esc(ORIGIN)}/">
<meta property="og:type" content="website">
<meta property="og:title" content="${esc(SITE_NAME)} · 看得清每一个访客">
<meta property="og:description" content="实时在线、AI 来路归因、点击热区、屏幕录制。不写 Cookie、不存明文 IP。">
<meta property="og:url" content="${esc(ORIGIN)}/">
${ctx.inlineStyle || `<link rel="stylesheet" href="${H.asset('/admin.css')}">
<link rel="stylesheet" href="${H.asset('/home.css')}">`}
<style>${T.inlineCss()}</style>
</head><body class="hp-body">

${hpNav({
    user: ctx.user,
    links: `<a href="#features">${esc(t('功能'))}</a>
    <a href="#quota">${esc(t('免费额度'))}</a>
    <a href="#promise">${esc(t('为什么选它'))}</a>
    <a href="#start">${esc(t('怎么接入'))}</a>
    <a href="#faq">${esc(t('常见问题'))}</a>`,
  })}

<main>
  <!-- hero -->
  <section class="hp-hero">
    <div class="hp-hero-inner">
      <span class="hp-badge">${esc(t('自建 · 数据在自己手里'))}</span>
      <h1>${esc(t('看得清每一个访客'))}<br><em>${esc(t('才算真的懂自己的站'))}</em></h1>
      <p class="hp-hero-sub">
        ${esc(t('实时在线、AI 来路精确归因、点击热区、屏幕录制、事件埋点。'))}<br>
        ${esc(t('不写 Cookie、不存明文 IP，代码贴一次永不用改。'))}
      </p>
      <div class="hp-hero-actions">
        ${ctx.user
          ? `<a class="hp-btn lg" href="/admin">${esc(t('进入后台'))}</a>
        <a class="hp-btn ghost lg" href="/account">${esc(t('账号设置'))}</a>`
          : `<a class="hp-btn lg" href="${BLOG}/register">${esc(t('免费申请使用'))}</a>
        <a class="hp-btn ghost lg" href="${BLOG}/login">${esc(t('已有账号，去登录'))}</a>`}
      </div>
      <p class="hp-hero-note">${esc(t('不绑手机、不填公司、不留信用卡。提交网站名称与网址后人工审核，通过即可开通。'))}</p>
      <p class="hp-hero-quota"><b>${esc(quotaText(n))}</b> ${esc(t('人工审核，通过率取决于网站是否真实在用'))}</p>
    </div>
    <div class="hp-hero-visual" aria-hidden="true">
      <!-- 纯 CSS 画的示意图，不加载图片，首屏不依赖任何外部资源 -->
      <div class="hp-mock">
        <div class="hp-mock-top"><i></i><i></i><i></i><span>${esc(t('实时在线'))}</span></div>
        <div class="hp-mock-kpi">
          <div><b>1,284</b><span>${esc(t('当前在线'))}</span></div>
          <div><b>86.5k</b><span>${esc(t('今日浏览'))}</span></div>
          <div><b>983</b><span>${esc(t('今日访客'))}</span></div>
        </div>
        <div class="hp-mock-chart">
          <svg viewBox="0 0 320 78" preserveAspectRatio="none">
            <defs><linearGradient id="g1" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stop-color="#0093f0" stop-opacity=".28"/>
              <stop offset="100%" stop-color="#0093f0" stop-opacity="0"/>
            </linearGradient></defs>
            <path d="M0,62 L28,54 L56,58 L84,40 L112,46 L140,30 L168,35 L196,20 L224,26 L252,14 L280,20 L308,8 L320,10"
              fill="none" stroke="#0093f0" stroke-width="2"/>
            <path d="M0,62 L28,54 L56,58 L84,40 L112,46 L140,30 L168,35 L196,20 L224,26 L252,14 L280,20 L308,8 L320,10 L320,78 L0,78 Z"
              fill="url(#g1)"/>
          </svg>
        </div>
        <div class="hp-mock-rows">
          <div><span class="dot"></span>${esc(t('来自 {src} · {city} · 正在看', { src: 'ChatGPT', city: 'Shanghai' }))} <b>/pricing</b></div>
          <div><span class="dot g"></span>${esc(t('来自 {src} · {city} · 正在看', { src: 'Baidu', city: 'Kunming' }))} <b>/docs</b></div>
          <div><span class="dot y"></span>${esc(t('直接访问 · {city} · 正在看', { city: 'Beijing' }))} <b>/</b></div>
        </div>
      </div>
    </div>
  </section>

  ${statBar}

  <!-- 功能 -->
  <section class="hp-sec" id="features">
    <div class="hp-sec-head">
      <h2>${esc(t('该有的都有，不该有的不做'))}</h2>
      <p>${esc(t('不是功能列表堆出来的统计，是回答「我的站到底发生了什么」的统计。'))}</p>
    </div>
    <div class="hp-feats">${featureCards}</div>
  </section>

  <!-- 承诺 -->
  <section class="hp-sec hp-sec-alt" id="promise">
    <div class="hp-sec-head">
      <h2>${esc(t('为什么用它，而不是随便找一个免费的'))}</h2>
      <p>${esc(t('统计脚本跑在别人家的网站上，性能和隐私上的每一个取舍都直接落在你的用户身上。'))}</p>
    </div>
    <div class="hp-promises">${promiseCards}</div>
  </section>

  <!-- 接入 -->
  <section class="hp-sec" id="start">
    <div class="hp-sec-head">
      <h2>${esc(t('提交申请，审核通过，贴一行代码'))}</h2>
      <p>${esc(t('统计代码从开户到跑通不到十分钟。不需要装插件、不需要改构建、不需要懂前端。'))}</p>
    </div>
    <ol class="hp-steps">
      <li>
        <b>1</b>
        <h3>${esc(t('提交申请'))}</h3>
        <p>${esc(t('填账号、密码，再加上网站名称和网址。网址填域名就行，不用验证所有权、不用挂文件。'))}</p>
      </li>
      <li>
        <b>2</b>
        <h3>${esc(t('等人工审核'))}</h3>
        <p>${esc(t('看一眼网站是否真实在用，通过后站点自动建好，登录就能拿到代码。'))}</p>
      </li>
      <li>
        <b>3</b>
        <h3>${esc(t('复制代码贴进'))} &lt;/head&gt;</h3>
        <p>${esc(t('就一行'))} <code>&lt;script async src="…/s.js" data-site="…"&gt;</code>。
          ${esc(t('异步加载，不阻塞渲染，出错也不影响你的站。'))}</p>
      </li>
      <li>
        <b>4</b>
        <h3>${esc(t('打开后台看数据'))}</h3>
        <p>${esc(t('几十秒后就有第一个访客。以后想开热区、开录屏、开事件，'))}
          <b>${esc(t('在后台勾一下就行，代码一个字都不用改'))}</b>。</p>
      </li>
    </ol>
  </section>

  <!-- 免费额度（2026-11-25 老吕问：「统计额度免费多少，是只网站统计么？前100名」）-->
  <section class="hp-sec" id="quota">
    <div class="hp-sec-head">
      <h2>${esc(t('免费，前 100 个站点'))}</h2>
      <p>${esc(t('这台服务器有多大能力，就开多少名额 —— 不预售、不超卖、不做到一半改规则。'))}</p>
    </div>
    <div class="hp-promises">
      <div class="hp-promise">
        <h4>${esc(t('名额：前 100 个站点'))}</h4>
        <p>${esc(t('按站点算，不按账号算 —— 一个人有 3 个站就是 3 个名额。现在'))}<b>${esc(qNow.remain === null ? '不限' : String(qNow.remain))}</b>${esc(t('个空位。满了会在这里写明，不会偷偷关掉申请入口。'))}</p>
        <p class="amuted asmall" style="margin:6px 0 0">${esc(t('（我自己的站不占名额 —— 这 100 个位置是留给来申请的人的。）'))}</p>
      </div>
      <div class="hp-promise">
        <h4>${esc(t('只做网站统计'))}</h4>
        <p>${esc(t('统计的是「网页被访问」这件事：PV、UV、来路、停留、热区、事件。'))}<b>${esc(t('不做 App / 小程序 / 服务端的埋点'))}</b>${esc(t('，也不做用户画像、不做广告投放归因、不跨站追踪同一个人。'))}</p>
      </div>
      <div class="hp-promise">
        <h4>${esc(t('免费版含什么'))}</h4>
        <p>${esc(t('实时在线、来路与 AI 归因、点击热区、滚动深度、事件埋点、访问明细、蜘蛛分列、导出 —— 全部都有。明细留 90 天，聚合数字永久。'))}</p>
      </div>
      <div class="hp-promise">
        <h4>${esc(t('只有一项不含：屏幕录制'))}</h4>
        <p>${esc(t('录屏是全系统唯一「体积大、增长快」的采集项，一次开错就能吃满磁盘。'))}<b>${esc(t('它只对 VIP 开放，默认关闭'))}</b>${esc(t(' —— 不是拿它收费，是拿它防事故。'))}</p>
      </div>
    </div>
    <p class="hp-hero-note" style="margin-top:14px">
      ${esc(t('没有付费墙，没有「升级高级版」。这台机器不靠统计挣钱，它的用处是让人看见我们自己也在用的东西。'))}
    </p>
  </section>

  <!-- FAQ -->
  <section class="hp-sec hp-sec-alt" id="faq">
    <div class="hp-sec-head">
      <h2>${esc(t('常见问题'))}</h2>
      <p>${esc(t('这些是被问最多的。没找到答案，登录后看「帮助」页。'))}</p>
    </div>
    <div class="hp-faq">
      <details open>
        <summary>${esc(t('为什么注册了还要审核？多久能通过？'))}</summary>
        <p>${esc(t('整台服务跑在一台服务器上，资源有限，也不接受拿它刷灰产，所以注册后需要人工看一眼。'))}</p>
        <p><b>${esc(quotaHead(n))}</b> ${esc(t('把网站名称和网址填清楚，通常当天就能通过；通过后站点会自动建好，登录就能拿代码。'))}</p>
      </details>
      <details>
        <summary>${esc(t('会影响我的网站速度吗？'))}</summary>
        <p>${esc(t('采集脚本 368 字节，异步加载，不阻塞首屏渲染。它不写 Cookie、不改 DOM、不引外部字体。脚本内部出错会被静默吞掉，不会影响你页面上任何功能。'))}</p>
      </details>
      <details>
        <summary>${esc(t('数据存在哪？我能拿走吗？'))}</summary>
        <p>${esc(t('存在这台服务器上，SQLite 单文件。你可以随时要求导出全量数据，也可以整库打包带走。不锁定、不扣着。'))}</p>
      </details>
      <details>
        <summary>${esc(t('为什么不写 Cookie？那怎么认人？'))}</summary>
        <p>${esc(t('用 localStorage 里的随机 UUID 加指纹兜底识别访客，跨设备场景还可以用你自己传的用户 ID。好处是不会触发「Cookie 同意」弹窗，不需要在欧洲弹一堆提示。'))}</p>
      </details>
      <details>
        <summary>${esc(t('屏幕录制会录到用户密码吗？'))}</summary>
        <p>${esc(t('rrweb 默认会把 input 的值做打码处理，密码框的内容不会进录像。录屏默认'))}<b>${esc(t('关闭'))}</b>${esc(t('，需要你主动开启，且自动保留 30 天后清理。'))}</p>
      </details>
      <details>
        <summary>${esc(t('明细为什么只留 90 天？'))}</summary>
        <p>${esc(t('明细是体积最大、增长最快的部分，留着会吃满磁盘。趋势、UV、来源、设备这些'))}<b>${esc(t('聚合数字永久保留'))}</b>${esc(t('，所以历史曲线不会因为清理而缩水。'))}</p>
      </details>
      <details>
        <summary>${esc(t('免费吗？有什么限制？'))}</summary>
        <p>${esc(t('免费，前 100 个站点，明细留 90 天、聚合永久。没有付费墙，没有「高级版」。'))}
          ${esc(t('详见上面的'))}<a href="#quota">${esc(t('免费额度'))}</a>${esc(t('。'))}</p>
        <p>${esc(t('两条限制：① 只做网站访问统计，不接 App / 小程序 / 服务端埋点；② 别拿它跑灰产，那会连累整台机器。'))}</p>
      </details>
    </div>
  </section>

  <!-- 底部 CTA -->
  <section class="hp-cta">
    <h2>${esc(t('现在提交申请，审核通过就看到你的第一个访客'))}</h2>
    <p>${esc(t('不需要手机号，不需要信用卡，也没有付费墙。需要的是你告诉我要统计哪个站。'))}
      <br>${esc(quotaText(n))}，${esc(t('人工审核后开通。'))}</p>
    <a class="hp-btn lg" href="${BLOG}/register">${esc(t('免费申请使用'))}</a>
  </section>
</main>

${S.footer({
    /* ★ 2026-11-24 M2：落地页页脚改用公用外壳的三栏版。
       统计站的个性全在 shared/skins.js 里（intro / footNote / footCols:3），
       这里只给四个栏目的链接。 */
    skin: SK.skinOf('stat'),
    current: 'stat',
    cols: [
      { title: t('产品'), links: [
        { href: '#features', label: t('功能') },
        ctx.user ? { href: '/admin', label: t('进入后台') } : { href: BLOG + '/register', label: t('免费申请') },
        ctx.user ? null : { href: BLOG + '/login', label: t('登录') },
      ].filter(Boolean) },
      { title: t('文档'), links: [
        { href: '#start', label: t('接入指南') },
        { href: '#faq', label: t('常见问题') },
      ] },
      { title: t('条款'), links: [
        { href: '/terms', label: t('用户协议') },
        { href: '/privacy', label: t('隐私政策') },
      ] },
    ],
    about: { href: BLOG + '/' },
    rights: t('版权所有'),
    year: new Date().getFullYear(),
  })}
${i18n.clientScript(i18n.currentLocale())}
</body></html>`;
}

function legalPage(kind, opt) {
  const ctx = opt || {};
  const isTerms = kind === 'terms';
  const title = isTerms ? t('用户协议') : t('隐私政策');
  const body = isTerms ? `
    <h2>1. 这是什么</h2>
    <p>「${esc(SITE_NAME)}」（${esc(ORIGIN)}）是自建的网站访问统计服务，免费提供给你使用。
    它不是商业产品，没有客服团队，也没有付费版本。</p>

    <h2>2. 你能做什么</h2>
    <ul>
      <li>注册账号，为你拥有或有权统计的网站接入统计代码；</li>
      <li>查看、导出这些网站的统计数据；</li>
      <li>在同一条款下随时停止使用并注销账号。</li>
    </ul>

    <h2>3. 你不能做什么</h2>
    <ul>
      <li>用它统计你不拥有、也没有获得授权的网站；</li>
      <li>伪造流量、刷数据，或用它做任何灰产、欺诈、侵权的事；</li>
      <li>攻击、扫描、尝试绕过服务的安全限制，或对其他用户造成影响；</li>
      <li>把服务转卖、包装成自己的产品对外提供。</li>
    </ul>
    <p>违反上述限制，账号可能被直接停用，数据可能被删除，不另行通知。</p>

    <h2>4. 服务的边界</h2>
    <p>这是自建服务，运行在一台服务器上。我们会尽力保证可用，但<b>不承诺任何 SLA</b>：
    机器会重启、磁盘会满、代码会有 bug。请把统计当作参考数据，
    不要拿它做唯一的结算依据。因服务中断或数据丢失造成的间接损失，不承担责任。</p>

    <h2>5. 数据的归属</h2>
    <p>统计数据的归属是<b>你</b>，不是我们。你可以随时要求导出全量数据（CSV）。
    账号连续 365 天无登录且无数据访问，可能会被清理，清理前不会有额外通知。</p>

    <h2>6. 条款变更</h2>
    <p>条款可能随功能变化调整。重大变更会在登录后的后台提示。
    变更后继续使用即视为接受。</p>
  ` : `
    <h2>1. 一句话总结</h2>
    <p>我们统计的是<b>你网站的访问情况</b>，不是<b>访客这个人</b>。
    不写 Cookie，不存明文 IP，不接入任何第三方广告或追踪。</p>

    <h2>2. 采集了什么</h2>
    <p>访客访问你网站时，采集脚本会上报这些信息：</p>
    <ul>
      <li><b>页面信息</b>：访问的 URL、来源页（Referer）、页面标题；</li>
      <li><b>设备信息</b>：浏览器类型与版本、操作系统、屏幕分辨率、语言、时区；</li>
      <li><b>网络信息</b>：IP 的<b>加盐哈希</b>与网段前缀（用于去重和地域判断，还原不出具体 IP）；</li>
      <li><b>行为信息</b>：点击坐标、滚动深度、停留时长、页面停留路径；</li>
      <li><b>访客标识</b>：浏览器 localStorage 里随机生成的 ID，不是 Cookie，换浏览器会变。</li>
    </ul>
    <p>如果你开启了「屏幕录制」，还会记录页面 DOM 快照与鼠标/滚动动作。
    输入框内容默认打码，密码框不记录。录屏默认关闭，开启后<b>自动 30 天清理</b>。</p>

    <h2>3. 不采集什么</h2>
    <ul>
      <li>不写任何 Cookie，因此不触发 Cookie 同意弹窗；</li>
      <li>不存访客明文 IP（除非站点所有者主动开启「保存明文 IP」）；</li>
      <li>不采集访客在你网站表单里填的内容（录屏中的输入默认打码）；</li>
      <li>不向任何第三方发送数据，没有广告联盟、没有数据买卖。</li>
    </ul>

    <h2>4. 数据保留</h2>
    <ul>
      <li><b>访问明细</b>：90 天后自动清理（按站点可调）；</li>
      <li><b>会话数据</b>：365 天；</li>
      <li><b>日/小时聚合</b>：永久保留（只有数字，不含任何访客标识）；</li>
      <li><b>屏幕录制</b>：30 天或总量 5GB，先到先清。</li>
    </ul>
    <p>清理是每天凌晨自动执行的，删掉的是明细和录像，<b>趋势与 UV 这些聚合数字不会因此变小</b>。</p>

    <h2>5. 你的权利</h2>
    <p>作为站点所有者，你可以随时要求导出全量数据、删除某个站点的全部数据、或注销账号。
    作为访客，如果你不希望被统计，可以开启浏览器的 Do Not Track，
    或使用广告拦截插件屏蔽统计脚本 —— 我们不会对此做任何对抗。</p>

    <h2>6. 账号信息</h2>
    <p>注册只需要一个账号和密码。密码用 scrypt 加盐哈希存储，<b>我们自己也无法还原</b>。
    每次登录会记录时间和 IP，显示在你自己的「登录记录」页，用于发现异常登录。</p>
  `;

  return `<!DOCTYPE html><html lang="zh-CN"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${title} · ${esc(SITE_NAME)}</title>
${ICONS.HEAD_LINKS}
<meta name="robots" content="index">
${ctx.inlineStyle || `<link rel="stylesheet" href="${H.asset('/admin.css')}">
<link rel="stylesheet" href="${H.asset('/home.css')}">`}
<style>
  .legal-wrap{max-width:760px;margin:0 auto;padding:56px 24px 72px}
  .legal-wrap h1{font-size:28px;font-weight:700;margin:0 0 8px;letter-spacing:-.01em;color:var(--ink)}
  .legal-meta{font-size:13px;color:var(--ink3);margin:0 0 36px;padding-bottom:20px;border-bottom:1px dotted var(--line-dot)}
  .legal-wrap h2{font-size:17px;font-weight:700;margin:34px 0 10px;color:var(--ink);padding-left:12px;border-left:3px solid var(--brand)}
  .legal-wrap p{font-size:14.5px;color:var(--ink2);line-height:1.9;margin:0 0 12px}
  .legal-wrap ul{margin:0 0 12px;padding-left:22px}
  .legal-wrap li{font-size:14.5px;color:var(--ink2);line-height:1.9;margin-bottom:6px}
  .legal-wrap b{color:var(--ink)}
  .legal-back{display:inline-block;margin-bottom:26px;font-size:13.5px;color:var(--brand-ink)}
</style>
</head><body class="hp-body">
${hpNav({
    user: ctx.user,
    links: `<a href="/">${esc(t('首页'))}</a><a href="/terms">${esc(t('用户协议'))}</a><a href="/privacy">${esc(t('隐私政策'))}</a>`,
  })}
<main class="legal-wrap">
  <a class="legal-back" href="/">← 回到首页</a>
  <h1>${title}</h1>
  <p class="legal-meta">最后更新：${new Date().toISOString().slice(0, 10)}　适用于 ${esc(ORIGIN)}</p>
  ${body}
</main>
<footer class="hp-foot">
  <div class="hp-foot-bottom" style="border:0">
    <span>© ${new Date().getFullYear()} ${esc(SITE_NAME)} · ${esc(ORIGIN)}</span>
    <span><a href="/terms" style="color:var(--ink3)">用户协议</a> · <a href="/privacy" style="color:var(--ink3)">隐私政策</a></span>
  </div>
</footer>
${i18n.clientScript(i18n.currentLocale())}
</body></html>`;
}

module.exports = { layoutHome, legalPage };

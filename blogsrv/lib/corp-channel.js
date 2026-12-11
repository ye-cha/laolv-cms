'use strict';


const D = require('./db');
const R = require('./route');

function esc(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}
function baseDomain() {
  try { return require('./blog-host').baseDomain() || 'chake.org'; } catch (e) { return 'chake.org'; }
}


function stats() {
  const out = { themes: 0, forms: 0, types: 0, sites: 0 };
  try { out.themes = (require('./corp-theme').THEMES || []).length; } catch (e) { out.themes = 0; }
  try {
    const C = require('./corp');
    const fs = C.forms(true) || [];
    out.forms = fs.filter(f => f && f.key && !String(f.key).startsWith('_')).length;
    
    out.types = Object.keys(C.TYPES || {}).length;
  } catch (e) { out.forms = 0; out.types = 0; }
  
  try {
    const d = D.open();
    out.sites = d.prepare("SELECT COUNT(*) n FROM blogs WHERE kind='corp' AND status='open'").get().n;
  } catch (e) { out.sites = 0; }
  return out;
}


function cov() {
  const out = { product: 0, case: 0, job: 0, page: 0, post: 0 };
  let bid = 0;
  try { bid = Number(D.tenantId && D.tenantId()) || 0; } catch (e) { bid = 0; }
  if (!bid) return out;
  try {
    const d = D.open();
    const rows = d.prepare(`SELECT type, COUNT(*) n FROM contents
      WHERE blog_id=? AND status='publish' AND deleted_at IS NULL GROUP BY type`).all(bid);
    for (const r of rows) if (out[r.type] != null) out[r.type] = Number(r.n) || 0;
  } catch (e) {  }
  return out;
}


const CSS = `
.page-corp-channel .sh-hd{--hd:56px}
.cq-hero{display:grid;grid-template-columns:minmax(0,1fr) 380px;gap:44px;align-items:center;
  padding:26px 0 30px;border-bottom:1px solid var(--line)}
.cq-kicker{margin:0 0 10px;font-size:13px;letter-spacing:.12em;color:var(--brand-ink)}
.cq-hero h1{margin:0 0 12px;font-size:38px;line-height:1.24;font-weight:700;letter-spacing:-.012em;color:var(--ink)}
.cq-sub{margin:0;font-size:16.5px;line-height:1.78;color:var(--ink-2);max-width:30em}
.cq-nums{display:flex;flex-wrap:wrap;gap:6px 22px;margin-top:16px;font-size:13.5px;color:var(--ink-3)}
.cq-nums b{color:var(--ink);font-weight:700;font-size:17px;margin-right:4px;font-variant-numeric:tabular-nums}

.cq-free{margin:12px 0 0;font-size:13px;line-height:1.72;color:var(--ink-3);max-width:32em}
.cq-sub b{color:var(--ink);font-weight:600}

.cq-cta{background:var(--brand-dim);border:1px solid var(--brand-line);
  border-radius:var(--r-lg);padding:18px 18px 15px}
.cq-cta-t{display:flex;align-items:center;gap:8px;font-size:15.5px;font-weight:700;
  line-height:1.3;margin-bottom:6px;color:var(--ink)}
.cq-cta-t em{font-style:normal;font-size:12px;font-weight:600;padding:2px 6px;
  border-radius:2px;background:var(--brand-deep);color:#fff;letter-spacing:.02em}
.cq-cta-s{margin:0 0 12px;font-size:13.5px;line-height:1.68;color:var(--ink-2)}
.cq-form{display:flex;align-items:stretch;height:42px;overflow:hidden;
  border:1px solid var(--brand-line);border-radius:var(--r);background:#fff}
.cq-form:focus-within{border-color:var(--brand);box-shadow:0 0 0 3px var(--brand-dim2)}
.cq-form input{flex:1 1 auto;min-width:0;border:0;background:transparent;outline:none;
  padding:0 12px;font:inherit;font-size:16px;color:var(--ink)}
.cq-form input::placeholder{color:var(--ink-4)}
.cq-form .cq-sfx{display:flex;align-items:center;flex:0 0 auto;padding:0 10px;
  border-left:1px solid var(--line);background:var(--box);font-size:12.5px;color:var(--ink-3);
  font-family:ui-monospace,SFMono-Regular,Menlo,monospace}
.cq-form button{flex:0 0 auto;border:0;border-left:1px solid var(--brand-deep);
  padding:0 16px;background:var(--brand-deep);color:#fff;font:inherit;font-size:14px;
  font-weight:600;cursor:pointer}
.cq-form button:hover{background:var(--brand-ink2)}
.cq-note{display:flex;flex-wrap:wrap;gap:4px 10px;margin-top:10px;font-size:12.5px;color:var(--ink-3)}
.cq-note a{color:var(--brand-ink);border-bottom:1px dashed currentColor}
.cq-note a:hover{border-bottom-style:solid}

.cq-h2{display:flex;align-items:baseline;gap:12px;margin:40px 0 16px;
  font-size:21px;line-height:1.4;font-weight:700;color:var(--ink)}
.cq-h2 .cq-more{margin-left:auto;font-size:13.5px;font-weight:400;
  color:var(--brand-ink);border-bottom:1px dashed currentColor;text-decoration:none}
.cq-h2 .cq-more:hover{border-bottom-style:solid}

.cq-feats{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:16px}
.cq-feat{background:var(--box);border:1px solid var(--box-line);border-radius:var(--r-lg);
  padding:16px 16px 15px}
.cq-feat h3{margin:0 0 7px;font-size:15.5px;line-height:1.45;font-weight:700;color:var(--ink)}
.cq-feat p{margin:0;font-size:13.5px;line-height:1.72;color:var(--ink-2)}
.cq-feat code{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:12.5px;
  padding:1px 5px;border-radius:3px;background:var(--brand-dim);color:var(--brand-ink)}

.cq-cases{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:16px;grid-auto-rows:1fr}
.cq-case{display:flex;flex-direction:column;gap:10px;padding:16px;text-decoration:none;
  background:#fff;border:1px solid var(--box-line);border-radius:var(--r-lg);transition:.16s}
.cq-case:hover{border-color:var(--brand-line);box-shadow:0 2px 12px rgba(0,0,0,.06);text-decoration:none}
.cq-case-t{display:flex;align-items:baseline;gap:8px;font-size:16px;font-weight:700;color:var(--brand-ink);
  border-bottom:1px dashed var(--brand-line);align-self:flex-start}
.cq-case:hover .cq-case-t{border-bottom-style:solid}
.cq-case-u{font-size:12px;color:var(--ink-3);font-family:ui-monospace,SFMono-Regular,Menlo,monospace}
.cq-case p{margin:0;font-size:13.5px;line-height:1.72;color:var(--ink-2)}
.cq-case-m{margin-top:auto;font-size:12.5px;color:var(--ink-3);display:flex;flex-wrap:wrap;gap:4px 12px}

.cq-themes{display:grid;gap:14px;grid-template-columns:repeat(auto-fill,minmax(238px,1fr))}
.cq-theme{display:flex;flex-direction:column;gap:9px;padding:14px;text-decoration:none;
  background:#fff;border:1px solid var(--box-line);border-radius:var(--r-lg);transition:.16s}
.cq-theme:hover{border-color:var(--brand-line);background:var(--brand-soft);text-decoration:none;
  box-shadow:0 2px 10px rgba(0,0,0,.05)}
.cq-sw{display:flex;height:44px;border-radius:7px;overflow:hidden;border:1px solid var(--box-line)}
.cq-sw i{flex:1 1 0}
.cq-theme h3{margin:0;font-size:15px;line-height:1.5;font-weight:700;color:var(--brand-ink);
  border-bottom:1px dashed var(--brand-line);align-self:flex-start}
.cq-theme:hover h3{border-bottom-style:solid}
.cq-theme p{margin:0;font-size:13px;line-height:1.68;color:var(--ink-3);
  display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical;overflow:hidden}
.cq-theme-m{margin-top:auto;font-size:12px;color:var(--ink-4)}

.cq-end{display:flex;align-items:center;gap:16px;flex-wrap:wrap;margin:44px 0 8px;
  padding:20px 22px;border:1px solid var(--brand-line);border-radius:var(--r-lg);
  background:var(--brand-dim)}
.cq-end p{margin:0;font-size:15px;line-height:1.7;color:var(--ink-2);flex:1 1 320px}
.cq-btn{display:inline-flex;align-items:center;gap:8px;padding:11px 20px;border-radius:var(--r);
  background:var(--brand-deep);color:#fff;text-decoration:none;font-size:15px;font-weight:600}
.cq-btn:hover{background:var(--brand-ink2);color:#fff;text-decoration:none}

@media (max-width:1080px){
  .cq-hero{grid-template-columns:minmax(0,1fr) 340px;gap:30px}
  .cq-hero h1{font-size:32px}
  .cq-feats{grid-template-columns:repeat(2,minmax(0,1fr))}
}
@media (max-width:900px){
  .cq-hero{grid-template-columns:minmax(0,1fr);gap:22px;padding:18px 0 24px}
  .cq-hero h1{font-size:28px}
  .cq-sub{font-size:15.5px}
  .cq-h2{margin:32px 0 13px;font-size:19px}
  .cq-cases{grid-template-columns:minmax(0,1fr)}
}
@media (max-width:640px){
  .cq-feats{grid-template-columns:minmax(0,1fr);gap:12px}
  .cq-themes{grid-template-columns:minmax(0,1fr)}
  .cq-end{padding:16px}
  .cq-btn{width:100%;justify-content:center}
}
`;


function indexPage(ctx) {
  const V = require('./corp-views');
  const lang = (ctx && ctx.lang) || 'zh';
  const origin = (ctx && ctx.origin) || '';
  const tenant = baseDomain();

  
  const CH = V.channelPath(lang);
  const HP = V.homePath(lang);
  const p = R.prefix(lang);

  const s = stats();
  const fmt = v => Number(v || 0).toLocaleString('en-US');

  const me = (ctx && ctx.me) || null;
  
  const joinHref = me ? '/domains' : '/register';

  
  const nums = [
    s.themes ? `<span><b>${s.themes}</b>套版式</span>` : '',
    s.types ? `<span><b>${s.types}</b>类内容</span>` : '',
    s.forms ? `<span><b>${s.forms}</b>张行业表单</span>` : '',
    s.sites > 1 ? `<span><b>${fmt(s.sites)}</b>个企业站</span>` : '',
  ].filter(Boolean).join('\n      ');

  const hero = `<section class="cq-hero">
  <div>
    <p class="cq-kicker">茶客 · 企业站</p>
    <h1>免费开一个企业官网，<br>五分钟能发给客户</h1>
    <p class="cq-sub">不是 14 天试用，也不是带水印的阉割版。产品、案例、招聘、专页、四张询价表单，一套后台管完；地址是你的，内容存在自己库里，<b>后台一键导出 JSON / CSV，随时能带走</b>。</p>
    <div class="cq-nums">
      ${nums}
    </div>
    <p class="cq-free">免费版是完整产品，不是缺一块的试用版 —— 无广告、无水印、条数不限，
      五套版式与四张表单全给。只有在绑自有域名时才收费。
      <br><b>而且内容能带走</b>：后台「导出数据」一键导成 JSON / CSV，另出 /llms.txt；
      正文是服务端直出的，搜索引擎和 AI 都读得到 —— 这两条你可以自己验，不用信我们。</p>
  </div>
  <div class="cq-cta">
    <div class="cq-cta-t">开一个企业站<em>免费</em></div>
    <p class="cq-cta-s">地址也是你的：<b>名字.${esc(tenant)}</b>。开通就进后台，先录三个产品就能发出去。</p>
    <form class="cq-form" action="${esc(joinHref)}" method="get">
      <input name="sub" type="text" placeholder="你的店名" aria-label="你的店名"
        minlength="3" maxlength="20" pattern="[a-z0-9][a-z0-9_-]{1,18}[a-z0-9]"
        title="3–20 个字符，只能用小写字母、数字、- 和 _"
        autocomplete="off" autocapitalize="none" spellcheck="false" required>
      <span class="cq-sfx">.${esc(tenant)}</span>
      <input type="hidden" name="preset" value="corp">
      <button type="submit">开通</button>
    </form>
    <div class="cq-note">
      <span>${me ? '你已登录，填个名字就能开' : '先注册账号，再认领地址'}</span>
      <a href="${esc(HP)}">先看这个样板站 →</a>
    </div>
  </div>
</section>`;

  
  const FEATS = [
    {
      t: '五种内容，各有一套页面',
      s: '产品走货架式列表，案例走对照式，招聘带薪资，专页当独立落地页，文章进「茶事」——<code>不是把文章塞进一个页面</code>。',
    },
    {
      t: '四张表单，进同一个收件箱',
      s: '询价、样品、投递、留言。提交直接进后台收件箱，不漏在某个邮箱里；投递还能收 PDF 简历与近照。',
    },
    {
      t: '换版式不动内容',
      s: '五套版式只换一套样式，产品、案例、文章一个字都不用重录。看腻了随时换回去。',
    },
    {
      t: '搜索引擎读得懂',
      s: '产品、案例、文章、面包屑都带结构化数据，sitemap 与 canonical 齐全，正文服务端渲染，不靠 JS 拼出来。',
    },
  ];
  const feats = `<h2 class="cq-h2">做企业官网，麻烦的从来不是"设计"</h2>
    <section class="cq-feats">${FEATS.map(f => `<article class="cq-feat">
  <h3>${f.t}</h3>
  <p>${f.s}</p>
</article>`).join('')}</section>`;

  
  let cases = '';
  {
    
    const c = cov();          
    const bits = [
      c.product ? `产品 ${c.product}` : '',
      c.case ? `案例 ${c.case}` : '',
      c.post ? `茶事 ${c.post}` : '',
      s.forms ? `表单 ${s.forms}` : '',
    ].filter(Boolean).join(' · ');
    const sample = `<a class="cq-case" href="${esc(HP)}">
  <span class="cq-case-t">茶客自己的企业站</span>
  <span class="cq-case-u">company.${esc(tenant)}</span>
  <p>就是你现在看的这套后台做出来的：产品、案例、四张表单、茶事全部在里面跑。点进去看的是成品，不是示意图。</p>
  <span class="cq-case-m"><span>版式：森林茶</span>${bits ? `<span>${esc(bits)}</span>` : ''}</span>
</a>`;
    
    let nameOf = k => k;
    try {
      const CT = require('./corp-theme');
      const CD = require('./corp-demo');
      const mp = {};
      (CT.THEMES || []).forEach(t => { const m = CD.metaOf(t); if (m && m.key) mp[m.key] = m.name || m.key; });
      nameOf = k => mp[k] || k;
    } catch (e) {  }

    const SHAPES = [
      { key: 'corp', t: '只做三款茶的小厂', u: '首屏就摆产品卡',
        d: '产品少、想让客户一进来就看见茶长什么样。分段叙事，往下依次是茶品、工艺、茶山、品牌。' },
      { key: 'corp-huojia', t: '茶品多，要能快翻', u: '四列密排 + 分类筛选',
        d: '几十个 SKU，价格和规格前置，左边按品类筛。适合做批发、或茶品单子拉得很长的店。' },
      { key: 'corp-yeshan', t: '主打高端线、限量茶', u: '全屏大图 + 暗底金字',
        d: '图先说话，字少而慢。适合一条高端线、几款限量茶，五套里视觉冲击最强。' },
    ];
    const more = SHAPES.map(sh => `<a class="cq-case" href="${p}/demo/${esc(sh.key)}/">
  <span class="cq-case-t">${esc(sh.t)}</span>
  <span class="cq-case-u">${esc(sh.u)}</span>
  <p>${esc(sh.d)}</p>
  <span class="cq-case-m"><span>版式：${esc(nameOf(sh.key))}</span><span>点进去是成品 →</span></span>
</a>`).join('\n    ');

    cases = `<h2 class="cq-h2">四种形态，都能点进去看<a class="cq-more" href="${p}/demo">版式总览 →</a></h2>
    <section class="cq-cases">${sample}
    ${more}</section>`;
  }

  
  let themes = '';
  try {
    const CT = require('./corp-theme');
    const CD = require('./corp-demo');
    const cards = (CT.THEMES || []).map(t => {
      const m = CD.metaOf(t);
      const sw = (m.swatch || []).map(c => `<i style="background:${esc(c)}"></i>`).join('');
      return `<a class="cq-theme" href="${p}/demo/${esc(m.key)}/">
  <span class="cq-sw" aria-hidden="true">${sw}</span>
  <h3>${esc(m.name)}${m.en ? ' · ' + esc(m.en) : ''}</h3>
  <p>${esc(m.desc)}</p>
  <span class="cq-theme-m">看这套版式的企业站 →</span>
</a>`;
    }).join('\n');
    if (cards) {
      themes = `<h2 class="cq-h2">五套版式，随便换<a class="cq-more" href="${p}/demo">总览 →</a></h2>
        <section class="cq-themes">${cards}</section>`;
    }
  } catch (e) {
    console.error('[corp-channel] 版式清单取不到：' + (e && e.message));
    themes = '';
  }

  const body = hero + feats + cases + themes
    + `<section class="cq-end">
    <p>不用先想好版面。开完进去，先录三个产品、一段介绍，站就能发给客户了。<b>免费开通，不用信用卡。</b></p>
    <a class="cq-btn" href="${esc(joinHref)}">开一个企业站<span aria-hidden="true">→</span></a>
  </section>`;

  return {
    title: '企业站 · 茶企官网，一套后台管完 · 茶客',
    desc: '免费开一个茶企官网：产品、案例、招聘、专页、四张询价表单进同一个收件箱。五套版式随便换，无广告无水印、条数不限，内容留在自己库里能导出带走。',
    body,
    
    noSide: true,
    pageType: 'corp-channel',
    
    extraCss: CSS,
    canonical: origin + CH,
    jsonld: buildJsonLd(origin, CH, HP),
  };
}


function buildJsonLd(origin, CH, HP) {
  const url = origin + CH;
  return JSON.stringify({
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'WebSite',
        '@id': url + '#website',
        url,
        name: '茶客企业站',
        inLanguage: 'zh-CN',
        publisher: { '@type': 'Organization', name: '茶客', url: origin + HP },
      },
      {
        '@type': 'CollectionPage',
        '@id': url + '#page',
        url,
        name: '企业站 · 茶企官网，一套后台管完',
        isPartOf: { '@id': url + '#website' },
        inLanguage: 'zh-CN',
      },
    ],
  });
}

module.exports = { indexPage, CSS };

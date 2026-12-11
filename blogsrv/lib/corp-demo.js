'use strict';


const CT = require('./corp-theme');


const EXTRA = {
  corp: {
    icon: '🍃',
    pick: '想知道"我们是谁、做什么茶、凭什么"——信息最全的一套。',
  },
  'corp-sujian': {
    icon: '📖',
    pick: '品牌故事比产品清单更重要的时候。',
  },
  'corp-huojia': {
    icon: '🛒',
    pick: '茶品多，要让人快速找到、直接比价下单。',
  },
  'corp-yeshan': {
    icon: '🌙',
    pick: '高端线、限量茶，愿意用视觉换注意力。',
  },
  'corp-zhusha': {
    icon: '🏮',
    pick: '招商、展会、投屏演示，要一眼被记住。',
  },
};

function metaOf(t) {
  const e = EXTRA[t.key] || {};
  return {
    key: t.key,
    name: t.name,
    en: t.en || '',
    desc: t.desc || '',
    swatch: Array.isArray(t.swatch) ? t.swatch : ['#888', '#666', '#eee'],
    icon: e.icon || '◻',
    pick: e.pick || '',
  };
}


const demoUrl = (key) => '/demo/' + encodeURIComponent(key) + '/';


const CSS_TEXT = `
.dm-wrap{max-width:1180px;margin:0 auto;padding:0 20px}
.dm-hero{padding:72px 0 44px;border-bottom:1px solid var(--line)}
.dm-kicker{display:inline-block;font-size:13px;letter-spacing:.14em;color:var(--brand);border:1px solid var(--brand-line);border-radius:999px;padding:5px 14px;margin-bottom:20px}
.dm-h1{font-size:clamp(30px,4.6vw,52px);line-height:1.18;letter-spacing:-.02em;margin:0 0 18px;color:var(--ink)}
.dm-h1 em{font-style:normal;color:var(--brand)}
.dm-sub{font-size:17px;line-height:1.75;color:var(--ink2);max-width:660px;margin:0 0 30px}
.dm-acts{display:flex;flex-wrap:wrap;gap:12px;align-items:center}
.dm-btn{display:inline-block;padding:13px 26px;border-radius:8px;font-size:15px;text-decoration:none;transition:.18s}
.dm-btn-main{background:var(--brand);color:#fff;border:1px solid var(--brand)}
.dm-btn-main:hover{background:var(--brand-deep);border-color:var(--brand-deep);color:#fff}
.dm-btn-ghost{color:var(--ink);border:1px solid var(--line);background:var(--panel)}
.dm-btn-ghost:hover{border-color:var(--brand);color:var(--brand)}
.dm-note{margin-top:16px;font-size:13px;color:var(--ink3)}

.dm-sec{padding:56px 0}
.dm-sec-hd{margin-bottom:30px}
.dm-h2{font-size:clamp(21px,2.4vw,28px);margin:0 0 8px;color:var(--ink)}
.dm-sec-sub{font-size:14.5px;color:var(--ink2);margin:0}
.dm-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(300px,1fr));gap:20px}
.dm-card{display:flex;flex-direction:column;background:var(--card);border:1px solid var(--line);border-radius:12px;padding:24px;transition:.2s}
.dm-card:hover{border-color:var(--brand);transform:translateY(-2px)}
.dm-card-top{display:flex;align-items:center;gap:12px;margin-bottom:14px}
.dm-ico{width:44px;height:44px;border-radius:10px;display:grid;place-items:center;font-size:21px;background:var(--box);border:1px solid var(--line2);flex:0 0 auto}
.dm-cname{font-size:19px;color:var(--ink);margin:0;line-height:1.3}
.dm-cen{font-size:11.5px;letter-spacing:.1em;color:var(--ink3);text-transform:uppercase}
.dm-cdesc{font-size:14.3px;line-height:1.72;color:var(--ink2);margin:0 0 14px;flex:1}
.dm-pick{font-size:13.2px;line-height:1.65;color:var(--ink3);border-left:2px solid var(--line);padding-left:11px;margin:0 0 18px}
.dm-swatch{display:flex;gap:6px;margin-bottom:18px}
.dm-sw{width:26px;height:14px;border-radius:3px;border:1px solid rgba(0,0,0,.08)}
.dm-go{display:inline-flex;align-items:center;gap:6px;font-size:14.5px;color:var(--brand);text-decoration:none;border-top:1px dashed var(--line);padding-top:14px}
.dm-go:hover{color:var(--brand-ink2);border-top-color:var(--brand-line)}
.dm-go span{transition:transform .18s}
.dm-go:hover span{transform:translateX(3px)}

.dm-feat{display:grid;grid-template-columns:repeat(auto-fit,minmax(230px,1fr));gap:18px}
.dm-f{background:var(--box);border:1px solid var(--line2);border-radius:10px;padding:20px}
.dm-f b{display:block;font-size:15px;color:var(--ink);margin-bottom:7px}
.dm-f p{margin:0;font-size:13.6px;line-height:1.7;color:var(--ink2)}

@media(max-width:640px){
  .dm-hero{padding:44px 0 32px}
  .dm-sec{padding:38px 0}
  .dm-grid{grid-template-columns:1fr;gap:16px}
  .dm-card{padding:20px}
}
`;


const SKIP_PREFIX = ['/theme', '/uploads/', '/static/', '/prod/', '/favicon',
  '/apple-touch', '/site.webmanifest', '/robots.txt', '/sitemap', '/account-api', '/admin'];

function rebase(html, key) {
  const base = '/demo/' + encodeURIComponent(key);
  return String(html || '').replace(/href="(\/[^"]*)"/g, (m, p) => {
    
    if (p === '/demo' || p.startsWith('/demo/')) return m;
    if (p === '/') return `href="${base}/"`;
    for (const s of SKIP_PREFIX) if (p === s || p.startsWith(s)) return m;
    
    return `href="${base}${p}"`;
  });
}


const GUARD = `<script>(function(){
document.addEventListener('submit',function(e){
  var f=e.target;
  if(!f||!f.tagName||f.tagName!=='FORM')return;
  e.preventDefault();e.stopPropagation();
  alert('这是演示模式，不接收提交。\\n想测询盘请在正式站操作。');
},true);
})();</script>`;


function bar(activeKey) {
  const items = CT.THEMES.map(t => {
    const m = metaOf(t);
    const on = m.key === activeKey;
    return `<a class="dm-bar-t${on ? ' on' : ''}" href="${demoUrl(m.key)}">${esc(m.name)}</a>`;
  }).join('');

  return `<style>
.dm-bar{position:fixed;left:0;right:0;bottom:0;z-index:9999;background:rgba(28,26,22,.94);color:#fff;
  font:14px/1.5 -apple-system,BlinkMacSystemFont,"PingFang SC","Microsoft YaHei",sans-serif;
  display:flex;align-items:center;gap:14px;padding:10px 16px;flex-wrap:wrap;
  box-shadow:0 -2px 14px rgba(0,0,0,.16);backdrop-filter:blur(6px)}
.dm-bar-l{display:flex;align-items:center;gap:8px;font-weight:600;white-space:nowrap}
.dm-bar-dot{width:7px;height:7px;border-radius:50%;background:#5ad48f;box-shadow:0 0 0 3px rgba(90,212,143,.22)}
.dm-bar-ts{display:flex;gap:6px;flex-wrap:wrap;flex:1}
.dm-bar-t{color:rgba(255,255,255,.72);text-decoration:none;padding:4px 11px;border-radius:6px;border:1px solid rgba(255,255,255,.16)}
.dm-bar-t:hover{color:#fff;border-color:rgba(255,255,255,.45)}
.dm-bar-t.on{background:#fff;color:#1c1a16;border-color:#fff;font-weight:600}
.dm-bar-back{color:#fff;text-decoration:none;border:1px solid rgba(255,255,255,.3);padding:5px 13px;border-radius:6px;white-space:nowrap}
.dm-bar-back:hover{background:rgba(255,255,255,.14)}

body{padding-bottom:58px}
@media(max-width:640px){
  .dm-bar{padding:8px 10px;gap:8px}
  .dm-bar-l{font-size:12.5px}
  .dm-bar-t{padding:3px 8px;font-size:12.5px}
  body{padding-bottom:88px}
}
</style>
<div class="dm-bar">
  <div class="dm-bar-l"><i class="dm-bar-dot"></i>演示模式</div>
  <div class="dm-bar-ts">${items}</div>
  <a class="dm-bar-back" href="/demo">← 全部主题</a>
</div>`;
}


function indexPage(ctx) {
  const themes = CT.THEMES.map(metaOf);
  const cur = CT.current();

  const cards = themes.map(m => `<article class="dm-card">
  <div class="dm-card-top">
    <div class="dm-ico" aria-hidden="true">${m.icon}</div>
    <div>
      <h3 class="dm-cname">${esc(m.name)}</h3>
      <div class="dm-cen">${esc(m.en)}</div>
    </div>
  </div>
  <p class="dm-cdesc">${esc(m.desc)}</p>
  ${m.pick ? `<p class="dm-pick">${esc(m.pick)}</p>` : ''}
  <div class="dm-swatch" aria-label="主色">${m.swatch.map(c =>
    `<i class="dm-sw" style="background:${esc(c)}" title="${esc(c)}"></i>`).join('')}</div>
  <a class="dm-go" href="${demoUrl(m.key)}">进入演示 <span>→</span></a>
</article>`).join('\n');

  const curMeta = themes.find(m => m.key === cur) || themes[0];

  const body = `<style>${CSS_TEXT}</style>
<div class="dm-page">
  <header class="dm-hero">
    <div class="dm-wrap">
      <div class="dm-kicker">企业站 · 五套主题</div>
      <h1 class="dm-h1">同一个后台，<em>五张脸</em>。</h1>
      <p class="dm-sub">内容、产品、询盘表单全在同一个后台维护。换主题只是换一张脸 ——
        文章不会丢、链接不会断、后台不用重学。下面每一套都可以点进去，用真实内容看效果。</p>
      <div class="dm-acts">
        <a class="dm-btn dm-btn-main" href="${demoUrl(cur)}">看当前主题（${esc(curMeta.name)}）</a>
        <a class="dm-btn dm-btn-ghost" href="/">回到博客站</a>
      </div>
      <p class="dm-note">演示页与正式站共用同一批内容，改的是外观，不是数据。</p>
    </div>
  </header>

  <section class="dm-sec">
    <div class="dm-wrap">
      <div class="dm-sec-hd">
        <h2 class="dm-h2">选择一套主题</h2>
        <p class="dm-sec-sub">每套都是独立的样式与版式，互不影响。点进任意一套即可在线浏览。</p>
      </div>
      <div class="dm-grid">
${cards}
      </div>
    </div>
  </section>

  <section class="dm-sec" style="border-top:1px solid var(--line)">
    <div class="dm-wrap">
      <div class="dm-sec-hd">
        <h2 class="dm-h2">为什么能随便换</h2>
      </div>
      <div class="dm-feat">
        <div class="dm-f"><b>内容与外观分离</b><p>文章、产品、案例存在库里；主题只决定怎么排。换主题不搬数据，也不生成新链接。</p></div>
        <div class="dm-f"><b>五套互相隔离</b><p>每套有自己的样式文件和类名前缀，改一套不会波及另外四套 —— 这是可验证的，不是承诺。</p></div>
        <div class="dm-f"><b>一个后台管全部</b><p>发布、询盘、表单、SEO 都在 <code>/admin</code>。企业站没有第二套后台要学。</p></div>
        <div class="dm-f"><b>手机端同步适配</b><p>五套都做了窄屏档，不是"电脑能看、手机凑合"。</p></div>
      </div>
    </div>
  </section>
</div>`;

  return {
    body,
    bare: true,
    noSide: true,
    title: '企业站主题 · 五套可选',
    
    desc: '企业站提供五套独立主题：森林茶、素笺、货架、夜山、朱砂。同一后台维护内容，换主题只换外观。',
    pageType: 'corp-demo-index',
    canonical: (ctx && ctx.origin ? ctx.origin : '') + '/demo',
    noindex: false,
    layout: 'corp',
  };
}

function esc(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

module.exports = { indexPage, bar, rebase, GUARD, demoUrl, metaOf, EXTRA };

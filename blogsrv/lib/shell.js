/* AUTO-GENERATED from shared/shell.js (570f75912b3c) — 不要直接改这个文件，改 shared/shell.js 后跑 node shared/gen-shell.js */
'use strict';

const CH = require('./chrome');
const T = require('./theme');

const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
function esc(s) {
  const v = String(s == null ? '' : s);
  if (!/["'&<>]/.test(v)) return v;
  return v.replace(/["'&<>]/g, c => ESC[c]);
}


function head(o) {
  const opt = o || {};
  const desc = clip(opt.desc || '', 150);
  const og = opt.og || {};
  const out = [];

  out.push('<meta charset="utf-8">');
  out.push('<meta name="viewport" content="width=device-width, initial-scale=1">');
  out.push(`<title>${esc(opt.title || '')}</title>`);
  if (desc) out.push(`<meta name="description" content="${esc(desc)}">`);
  if (opt.canonical) out.push(`<link rel="canonical" href="${esc(opt.canonical)}">`);
  if (opt.noindex) {
    out.push(`<meta name="robots" content="noindex,${opt.noindex === 'nofollow' ? 'nofollow' : 'follow'}">`);
  }

  if (og.title || opt.title) out.push(`<meta property="og:type" content="${esc(og.type || 'website')}">`);
  if (og.title || opt.title) out.push(`<meta property="og:title" content="${esc(og.title || opt.title)}">`);
  if (og.desc || desc) out.push(`<meta property="og:description" content="${esc(og.desc || desc)}">`);
  if (og.url || opt.canonical) out.push(`<meta property="og:url" content="${esc(og.url || opt.canonical)}">`);
  if (og.image) {
    out.push(`<meta property="og:image" content="${esc(og.image)}">`);
    out.push('<meta name="twitter:card" content="summary_large_image">');
  }

  if (opt.rss && opt.rss.href) {
    out.push(`<link rel="alternate" type="application/rss+xml" title="${esc(opt.rss.title || 'RSS')}" href="${esc(opt.rss.href)}">`);
  }
  if (opt.sitemap !== null) {
    out.push(`<link rel="sitemap" type="application/xml" title="Sitemap" href="${esc(opt.sitemap || '/sitemap.xml')}">`);
  }
  if (opt.icons) out.push(opt.icons);
  if (opt.manifest) out.push(`<link rel="manifest" href="${esc(opt.manifest)}">`);
  if (opt.jsonld) out.push(`<script type="application/ld+json">${opt.jsonld}</script>`);

  /* 配色：**顺序不能换**。
   *
   *   ① boot()        —— 在第一次绘制前把 <html data-palette> 定下来
   *                      （默认色来自后台设置，访客 cookie 覆盖）
   *   ② 各站自己的 CSS —— tokens / blocks / shell / 本站样式
   *   ③ palettes.css   —— 9 套色系，用 [data-palette="key"] 覆盖 ② 里的颜色
   *
   * 为什么 ③ 放最后：同特异性（`[data-palette]` 与 `:root` 都是 0,1,0）时后写的胜。
   * 放前面的话各站自己的 :root 会把色系盖掉 —— 就是"只有博客生效"那个病。
   *
   * 为什么 ① 用内联脚本而不是服务端写属性：<html> 标签在 5 个 layout 里各写一份，
   * 改五处还要把 req 传进每个 page()。一段脚本一处实现，七站一起生效。 */
  out.push(T.boot());

  if (opt.css && opt.css.full) out.push(opt.css.full);
  else if (opt.css && opt.css.href) out.push(`<link rel="stylesheet" href="${esc(opt.css.href)}">`);

  const pal = T.inlineCss();
  if (pal) out.push(`<style>${pal}</style>`);

  if (opt.extra) out.push(opt.extra);
  return out.join('\n');
}

function clip(s, n) {
  const v = String(s || '').replace(/\s+/g, ' ').trim();
  return v.length > n ? v.slice(0, n - 1) + '…' : v;
}


function header(o) {
  const opt = o || {};
  const skin = opt.skin || {};
  const current = opt.current || '';
  const lang = opt.lang || 'zh';
  const slots = opt.slots || {};

  const brand = `<a class="sh-brand" href="${esc(skin.home || '/')}" aria-label="${esc(skin.name || '')}">`
    /* ★ `skin.mark` 传 'none' 时**不渲染图标**（2026-11-26，学茶网）。
       老站的页头就是纯文字站名，没有图标（DOM 里 a.docs-brand 只有 span）。
       而 `.sh-mark` 默认指向 mark-white.svg（白色描边），
       压在浅色页头上几乎看不见 —— 那是个 bug 而不是设计。
       ★ 不传 / 传空字符串 = 老行为（用 mark-white.svg），其它站零影响。 */
    + (skin.mark === 'none' ? ''
      : `<img class="sh-mark" src="${esc(skin.mark || '/mark-white.svg')}" alt="" width="28" height="28" decoding="async">`)
    + `<span class="sh-name">${esc(skin.name || '')}</span>`
    + '</a>';

  const search = opt.search && opt.search.action
    ? `<form class="sh-search" action="${esc(opt.search.action)}" method="get" role="search">
      <input type="search" name="q" value="${esc(opt.search.value || '')}"
        placeholder="${esc(opt.search.placeholder || CH.chText(lang).search)}"
        aria-label="${esc(opt.search.placeholder || CH.chText(lang).search)}">
      <button type="submit" aria-label="${esc(CH.chText(lang).search)}">${CH.ICON.search}</button>
    </form>`
    : '';

  /**
   * WAP 三横菜单（2026-12-04 茶客：整屏抽屉 + 金刚区）
   *
   * ★ 这里把 `current` / `lang` 先铺成底、再让 `opt.wap` 覆盖 —— 原来是
   *   `CH.wapMenu(opt.wap || { current, lang })`，只要调用方传了对象，
   *   这两个缺省值就**一个都不生效**（各站 layout 大多没传 lang）。
   *   现在两者都能不写。
   *
   * ★ `grid: true` 不只是"菜单长成网格"，它同时改变页头本身：
   *   抽屉整屏铺开、`.sh-acts` 里除三横外的入口全部收进抽屉（见 shell.css
   *   的 `.sh-hd--wapgrid`）。所以这里要把标记写到 <header> 上，
   *   不能只写在 menu 里 —— 页头是它的父级，CSS 得从父级往下选。
   *   ★ 默认关：六个站的三横菜单还是"右上角 302px 下拉"，一处没测过就
   *     一起换掉等于把六个站的可用性押在一次改动上。
   */
  const wapOpt = opt.wap === false ? null : Object.assign({ current, lang }, opt.wap || {});
  const wapGrid = !!(wapOpt && wapOpt.grid);
  const wap = wapOpt ? CH.wapMenu(wapOpt) : '';

  /**
   * 频道条（第二行：博客 源码 论坛 博客集 WordPress Typecho 统计）。
   *
   * `noChan: true` 时整行不渲染（2026-11-26，学茶网要的）。
   *
   * 为什么做成开关而不是直接删：这七个频道是 laolv 门户的叙事
   * （一个人做了七个站），laolv.org / 论坛 / 源码站都靠它互相导流。
   * 但学茶网是一个**独立的站**，不是门户的子频道 —— 顶栏挂七个别的站名，
   * 读者的第一反应是"这是 laolv 的子页面吧"，而不是"这是学茶网"。
   *
   * ★ 默认 false：不传这个参数时行为与以前完全一样，
   *   所以生成器把新壳铺到五个站也不会改变任何现有页面。
   */
  const navBand = opt.noChan ? '' : `<div class="sh-hd-nav"><div class="sh-hd-nav-in">
      ${CH.bar(current, { lang, class: 'sh-ch', sep: false })}
    </div></div>`;

  return `<header class="sh-hd${wapGrid ? ' sh-hd--wapgrid' : ''}">
<div class="sh-hd-in">
  <div class="sh-hd-l">
    ${brand}
    ${slots.left || ''}
  </div>
  ${search}
  <div class="sh-acts">
    ${slots.right || ''}
    ${wap}
    ${opt.acts || ''}
  </div>
</div>
${navBand}
</header>`;
}



function footer(o) {
  const opt = o || {};
  const skin = opt.skin || {};
  const current = opt.current || '';
  /* ★★★ 2026-11-26 补：`lang` 在本函数里**从来没有定义过**，而下面
     （164 / 224 行）用 `CH.chText(lang).foot` 取页脚 aria-label。
     这是把硬编码的中英文改成 `CH.chText(lang)` 时漏掉的一步 —— header() 里有
     `const lang = opt.lang || 'zh'`，footer() 里没有。
     ★ 为什么线上一直没炸：那两行都写在 `opt.ariaLabel || CH.chText(lang).foot` 里，
       **传了 ariaLabel 就短路求值，右边根本不执行**。laolv / 论坛 / 博客集都传了，
       所以一直"正常"。而 codesrv 的 footer 调用没传 ariaLabel →
       本地一起服务就 `ReferenceError: lang is not defined`（首页全 500）。
     ★ 这类"靠调用方传参才不炸"的 bug 只能靠**每个站都真跑一遍**才发现，
       静态检查看不出 `||` 短路。 */
  const lang = opt.lang || 'zh';
  const year = opt.year || new Date().getFullYear();
  const nav = (opt.nav || []).filter(x => x && x.href);
  const pages = (opt.pages || []).filter(x => x && x.href).slice(0, 4);
  const extra = (skin.footLinks || []).filter(x => x && x.href).slice(0, 4);
  const cols = opt.cols || null;

  /* 站外链接一律新窗口（2026-11-27）。判断绝对 http(s)，不写死域名。
     rel 带 noopener：新窗口不能通过 window.opener 反向操作本页。 */
  const link = (x) => {
    const ext = /^https?:/i.test(String(x.href || ''));
    return `<a href="${esc(x.href)}"${ext ? ' target="_blank" rel="noopener"' : ''}>${esc(x.label)}</a>`;
  };

  const colsHtml = cols && cols.length
    ? `<div class="sh-ft-cols">${cols.map(c => `<div class="sh-ft-col">
      <h5>${esc(c.title || '')}</h5>${(c.links || []).filter(x => x && x.href).map(link).join('')}
    </div>`).join('')}</div>`
    : `<nav class="sh-ft-links" aria-label="${esc(opt.ariaLabel || CH.chText(lang).foot)}">`
      + [...nav, ...pages, ...extra].map(link).join('')
      + '</nav>';

  const about = opt.about && opt.about.href
    ? `<a href="${esc(opt.about.href)}">${esc(skin.name || '')}</a>`
    : esc(skin.name || '');

  const icp = opt.icp && opt.icp.text
    ? `<a href="${esc(opt.icp.href || 'https://beian.miit.gov.cn/')}" target="_blank" rel="noopener nofollow">${esc(opt.icp.text)}</a>`
    : '';

  const sub = skin.tagline ? `<span class="sh-ft-sub">${esc(skin.tagline)}</span>` : '';
  const intro = skin.intro ? `<p class="sh-ft-intro">${esc(skin.intro)}</p>` : '';

  /* 配色选择器：页脚底部一行、右侧。读完文章才有空挑颜色；
   * 放页头会跟导航抢注意力，而"换颜色"不是每次访问都要做的事。 */
  /* ★ 把 lang 传进去：配色切换器的「配色 / 恢复默认」要跟着语言走 */
  const pick = opt.noPalette ? '' : T.switcher(opt.lang || 'zh');

  /**
   * 极简页脚（2026-11-26，学茶网要对齐老站 teadoc）。
   *
   * 老站页脚只有两行，没有品牌块、没有副题：
   *   首页 · 标签 · 分类 · 归档 · 隐私政策 · RSS · Sitemap
   *   © 2026 XueCha – Learn Tea with Old Lu · Powered by YeCha · TeaDoc
   *
   * 而七站通用的页脚是"品牌块 + 链接 + 版权"，品牌块在文档站里是多余的 ——
   * 页头已经有大 logo 和大标题了，页脚再复述一遍站名与副题没有信息量。
   *
   * ★ 默认 false：不传时与以前完全一样，laolv / 论坛 / 源码站都不受影响。
   */
  /**
   * 其它频道的入口（2026-11-26 老吕）：
   *   「学茶网要保持独立性，其他的频道导航都要以链接的方式新窗口打开，放底部，顶部不放。」
   *
   * ★ 为什么单独一行、而不是塞进上面那行站内链接：
   *   站内链接是"这个站还有什么页"（首页/标签/归档），频道是"别的站"。
   *   混在一行里，读者分不清点了会离开本站 —— 这是两件事，必须两行。
   * ★ 为什么放在版权行**上面**：版权是终点，读完就结束；
   *   频道是出口，要放在读者还愿意点的地方。
   * ★ 全部新窗口：跨站跳转不该把当前阅读页顶掉（`link()` 已统一处理，
   *   判据是绝对 http(s)，不写死域名，以后加频道自动生效）。
   */
  const chan = (opt.chanLinks || []).filter(x => x && x.href && x.label);
  /**
   * ★ 只多出这 3 个字节也算"改了"：chanHtml 为空时**连那行缩进都不能留**。
   *   页脚是"其它站不该被改动"的地方，字节基线是唯一可靠的判据 ——
   *   差 3 字节就是差 3 字节，不因为是空白就放过。
   *   所以换行和缩进一起放进条件里，空时输出与改动前**逐字节相同**。
   */
  const chanHtml = chan.length
    ? `\n  <nav class="sh-ft-ch" aria-label="${esc(opt.chanLabel || '')}">`
      + `<span class="sh-ft-ch-t">${esc(opt.chanLabel || '')}</span>`
      + chan.map(link).join('')
      + '</nav>'
    : '';

  /* 技术支持（2026-12-05 老吕第 3 条）：
     「所有的博客底部都要支持链接：技术支持：茶客，链接到博客频道。」
     ★ 由调用方决定给不给（opt.support = {name, href}）。不给时这段是空字符串，
       页脚与改动前**逐字节相同** —— 页脚是"别的站不该被改动"的地方。
       ★ 前导换行与缩进必须**放进字符串里**（不写成模板里的独立一行）：
         写成独立一行时，条件为假还会留下 4 个空格 + 换行，差这几字节就是"改了"。
     ★ 新窗口：目标在另一个主机上（租户 xxx.chake.org ↔ 频道 blog.chake.org），
       跨主机跳转不该把读者正在读的这篇文章顶掉。 */
  const supHtml = opt.support && opt.support.name && opt.support.href
    ? `\n    <span class="sh-ft-sup">技术支持：<a href="${esc(opt.support.href)}"${
      /^https?:/i.test(String(opt.support.href)) ? ' target="_blank" rel="noopener"' : ''
    }>${esc(opt.support.name)}</a></span>`
    : '';

  if (opt.minimal) {
    return `<footer class="sh-ft sh-ft-min"><div class="sh-ft-in">
  <nav class="sh-ft-links" aria-label="${esc(opt.ariaLabel || CH.chText(lang).foot)}">${[...nav, ...pages, ...extra].map(link).join('')}</nav>${chanHtml}
  <div class="sh-ft-bot">
    <span>${esc(opt.minimalNote || ('© ' + year + ' ' + (skin.name || '')))}</span>
    ${icp}${supHtml}
    ${skin.footNote ? `<span class="sh-ft-note">${esc(skin.footNote)}</span>` : ''}
    ${pick}
  </div>
</div></footer>${pick ? T.script() : ''}`;
  }

  return `<footer class="sh-ft"><div class="sh-ft-in">
  <div class="sh-ft-top">
    <div class="sh-ft-brand">
      <span class="sh-ft-name">${esc(skin.name || '')}</span>${sub}
      ${intro}
    </div>
    ${colsHtml}
  </div>${chanHtml}
  <div class="sh-ft-bot">
    <span>© ${year} · ${about} ${esc(opt.rights || '版权所有')}</span>
    ${icp}${supHtml}
    ${skin.footNote ? `<span class="sh-ft-note">${esc(skin.footNote)}</span>` : ''}
    ${pick}
  </div>
</div></footer>${pick ? T.script() : ''}`;
}

module.exports = { head, header, footer, esc, clip };

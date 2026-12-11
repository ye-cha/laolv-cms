'use strict';
/* ============================================================================
   商品「文字化」版式渲染（c-txt-*）· 2026-12-03
   ----------------------------------------------------------------------------
   ★ 为什么要有这一层：后月商品的详情原本是**长图**（一张张 790px 宽的
     desc*.webp，文字全烧在像素里）。长图的问题不是难看，是：
       · 搜不到（搜索引擎读不到一个字）
       · 复制不了（客户想抄一句参数都不行）
       · 手机上要放大再放大
       · 读屏软件与 AI 读出的是空白
     文字化之后这些全部解决，图退回到它该有的位置 —— 证明，而不是载体。

   ★★ 数据真源：`lib/product-data/<slug>.json`，一款一个文件。
     为什么不写在数据库：这些是**随版本走的文案**（不是客户在后台填的内容），
     放在 lib 里跟代码一起发布，改文案 = 改文件 = 过闸门 = 发布，链路清楚。
     客户自己在后台改的（价格、库存、封面）仍然在库里，两者不打架。

   ★ 没有 JSON 的商品 → 返回 '' → 调用方回落到原来的 md.render。
     23 款做完之前，没做的那些页面一个字节都不会变。
   ========================================================================== */

const fs = require('fs');
const path = require('path');

const DIR = path.join(__dirname, 'product-data');
const esc = s => String(s == null ? '' : s)
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;').replace(/'/g, '&#39;');

/** 读一款的数据；没有返回 null */
function data(slug) {
  const s = String(slug || '').trim();
  if (!/^[a-z0-9-]{2,60}$/.test(s)) return null;
  const f = path.join(DIR, s + '.json');
  if (!fs.existsSync(f)) return null;
  try {
    const j = JSON.parse(fs.readFileSync(f, 'utf8'));
    return j && Array.isArray(j.sections) && j.sections.length ? j : null;
  } catch (e) {
    console.error('[product-text] 读 ' + s + '.json 失败：' + e.message);
    return null;
  }
}

/** 有哪些款做了 */
function ready() {
  let list = [];
  try { list = fs.readdirSync(DIR).filter(f => f.endsWith('.json')).map(f => f.replace(/\.json$/, '')); } catch (e) { return []; }
  return list.filter(s => data(s));
}

/* ── 图 ──────────────────────────────────────────────────────────────────
   ★ 每张图必须带 cap（图注）与 alt。图上写的是什么就写什么，不解释、不引申。
     图注错 = 造谣（本项目铁律），所以数据文件里的 cap 由人写，渲染层不加工。
   ★ width/height 必填：浏览器按比例预留空间，图没到时页面不跳（CLS=0）。
     ---------------------------------------------------------------------- */
function fig(f, base) {
  if (!f || !f.src) return '';
  const w = Number(f.w) || 1200;
  const h = Number(f.h) || 800;
  const cap = String(f.cap || '').trim();
  const tag = String(f.tag || '').trim();
  const cls = f.wide ? ' is-wide' : '';
  const abs = /^(\/|https?:)/.test(String(f.src));
  const url = abs ? f.src : base + f.src;
  return `<figure class="c-txt-fig${cls}">
          <img src="${esc(url)}" alt="${esc(cap)}" width="${w}" height="${h}" loading="lazy">
          ${cap || tag ? `<figcaption>${tag ? `<i>${esc(tag)}</i>` : ''}${esc(cap)}</figcaption>` : ''}
        </figure>`;
}

/** 两图并排（同一组，图注各写各的） */
function figs(arr, base) {
  const list = (arr || []).filter(x => x && x.src).slice(0, 2);
  if (!list.length) return '';
  if (list.length === 1) return fig(list[0], base);
  return `<div class="c-txt-figs">
          ${fig(list[0], base)}${fig(list[1], base)}
        </div>`;
}

/* ── 一节 ─────────────────────────────────────────────────────────────── */
function section(sec, base) {
  if (!sec) return '';
  const paras = (sec.paras || []).filter(Boolean).map(t => `<p>${t}</p>`).join('\n        ');
  const dl = Array.isArray(sec.dl) && sec.dl.length
    ? `<dl class="c-txt-taste">${sec.dl.map(([k, v]) =>
      `<div><dt>${esc(k)}</dt><dd>${esc(v)}</dd></div>`).join('')}</dl>` : '';
  const table = Array.isArray(sec.table) && sec.table.length
    ? `<div class="c-txt-brew">${sec.table.map(([k, amt, how, why]) =>
      `<div class="c-txt-brew-row">
            <div class="c-txt-brew-k"><b>${esc(k)}</b><span>${esc(amt)}</span></div>
            <div class="c-txt-brew-v"><p>${esc(how)}</p><em>${esc(why)}</em></div>
          </div>`).join('')}</div>` : '';
  const faq = Array.isArray(sec.faq) && sec.faq.length
    ? sec.faq.map(([q, a]) => `<details class="c-txt-faq">
          <summary>${esc(q)}</summary>
          <p>${esc(a)}</p>
        </details>`).join('') : '';
  const split = Array.isArray(sec.split) && sec.split.length === 2
    ? `<div class="c-txt-split">${sec.split.map(([v, k]) =>
      `<div><b>${esc(v)}</b><span>${esc(k)}</span></div>`).join('')}</div>` : '';
  const sum = sec.sum ? `<p class="c-txt-sum">${sec.sum}</p>` : '';
  const note = sec.note ? `<p class="c-txt-note">${esc(sec.note)}</p>` : '';
  const imgs = sec.imgs ? figs(sec.imgs, base) : (sec.img ? fig(sec.img, base) : '');

  return `<section class="c-txt-sec" id="${esc(sec.id || '')}">
        <h2 class="c-txt-h2"><i>${esc(sec.n || '')}</i>${esc(sec.title || '')}</h2>
        ${paras}${note}${split}${dl}${imgs}${table}${faq}${sum}
      </section>`;
}

/* ── 整块 ─────────────────────────────────────────────────────────────── */
/**
 * @param {string} slug 商品 slug
 * @param {{base?:string}} [opt] base = 图片前缀（默认 /prod/<slug>/）
 * @returns {string} HTML；没有数据返回 ''
 */
function render(slug, opt) {
  const d = data(slug);
  if (!d) return '';
  /* ★ src 以 / 或 http 开头的视为绝对路径，不再拼 base
     （企业站自己的封面图在 /uploads/ 下，没必要为它复制一份） */
  const base = (opt && opt.base) !== undefined ? opt.base : ('/prod/' + slug + '/');
  const facts = Array.isArray(d.facts) && d.facts.length
    ? `<div class="c-txt-facts">${d.facts.map(([v, k]) =>
      `<div class="c-txt-fact"><b>${esc(v)}</b><span>${esc(k)}</span></div>`).join('')}</div>` : '';

  const toc = d.sections.filter(s => s && s.id)
    /* ★ 锚点必须是 `#id`。写成 `/#id` 会跳到首页再滚 —— 点目录整个人离开这一页，
       而且不报错、不白屏，只是"点了目录跑到别处去了"（2026-12-03 闸门抓到）。 */
    .map(s => `<a href="#${esc(s.id)}">${esc(s.toc || s.title || '')}</a>`).join('\n      ');

  const secs = d.sections.map(s => section(s, base)).join('\n\n      ');

  const aside = [];
  if (Array.isArray(d.words) && d.words.length) {
    aside.push(`<div class="c-txt-card">
        <b>${esc(d.wordsTitle || '三个词说完这款茶')}</b>
        ${d.words.map(([w, why]) => `<div class="c-txt-w"><strong>${esc(w)}</strong><span>${esc(why)}</span></div>`).join('\n        ')}
      </div>`);
  }
  if (d.asideImg) aside.push(fig(d.asideImg, base));
  if (Array.isArray(d.quick) && d.quick.length) {
    aside.push(`<div class="c-txt-card">
        <b>冲泡速查</b>
        <dl class="c-txt-quick">
          ${d.quick.map(([k, v]) => `<div><dt>${esc(k)}</dt><dd>${esc(v)}</dd></div>`).join('\n          ')}
        </dl>
      </div>`);
  }
  if (d.cta) {
    aside.push(`<div class="c-txt-cta">
        <b>${esc(d.cta.title || '想先试一饼？')}</b>
        <p>${esc(d.cta.text || '发个询价单，样茶寄给你，喝过再谈。')}</p>
        <a class="c-btn c-btn-p" href="#cta">索取样品</a>
      </div>`);
  }

  const tocHtml = toc ? `<nav class="c-txt-toc" aria-label="本页目录">
      <b>这一页</b>
      ${toc}
    </nav>` : '';

  return `<div class="c-txt">
  ${facts}
  <div class="c-txt-grid${aside.length ? '' : ' no-aside'}">
    ${tocHtml}
    <div class="c-txt-main">
      ${secs}
    </div>
    ${aside.length ? `<aside class="c-txt-aside">${aside.join('\n      ')}</aside>` : ''}
  </div>
</div>`;
}

/* 目录高亮脚本（十几行，不引库） */
function script() {
  return `<script>
(function(){
  var links=[].slice.call(document.querySelectorAll('.c-txt-toc a'));
  if(!links.length)return;
  var map={},ids=[];
  links.forEach(function(a){var id=(a.getAttribute('href')||'').slice(1);if(document.getElementById(id)){map[id]=a;ids.push(id);}});
  if(!ids.length)return;
  var headH=parseInt(getComputedStyle(document.documentElement).getPropertyValue('--hd-all'))||64;
  var io=new IntersectionObserver(function(es){
    es.forEach(function(e){ if(!e.isIntersecting)return;
      links.forEach(function(a){a.classList.remove('on');});
      if(map[e.target.id])map[e.target.id].classList.add('on'); });
  },{rootMargin:'-'+(headH+40)+'px 0px -70% 0px',threshold:0});
  ids.forEach(function(id){io.observe(document.getElementById(id));});
})();
</script>`;
}

module.exports = { render, data, ready, script, DIR };

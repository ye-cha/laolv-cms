'use strict';


const fs = require('fs');
const path = require('path');

const DIR = path.join(__dirname, 'product-data');
const esc = s => String(s == null ? '' : s)
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;').replace(/'/g, '&#39;');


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


function ready() {
  let list = [];
  try { list = fs.readdirSync(DIR).filter(f => f.endsWith('.json')).map(f => f.replace(/\.json$/, '')); } catch (e) { return []; }
  return list.filter(s => data(s));
}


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


function figs(arr, base) {
  const list = (arr || []).filter(x => x && x.src).slice(0, 2);
  if (!list.length) return '';
  if (list.length === 1) return fig(list[0], base);
  return `<div class="c-txt-figs">
          ${fig(list[0], base)}${fig(list[1], base)}
        </div>`;
}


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



function render(slug, opt) {
  const d = data(slug);
  if (!d) return '';
  
  const base = (opt && opt.base) !== undefined ? opt.base : ('/prod/' + slug + '/');
  const facts = Array.isArray(d.facts) && d.facts.length
    ? `<div class="c-txt-facts">${d.facts.map(([v, k]) =>
      `<div class="c-txt-fact"><b>${esc(v)}</b><span>${esc(k)}</span></div>`).join('')}</div>` : '';

  const toc = d.sections.filter(s => s && s.id)
    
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

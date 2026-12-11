'use strict';

function esc(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

function safeHref(h) {
  const s = String(h || '').trim();
  if (/^(https?:\/\/|\/|#|mailto:)/i.test(s)) return s;
  return '#';
}

function inline(s) {
  let t = esc(s);
  const codes = [];
  t = t.replace(/`([^`]+)`/g, (m, c) => { codes.push(c); return '\u0000' + (codes.length - 1) + '\u0000'; });
  t = t.replace(/!\[([^\]]*)\]\(([^)\s]+)\)/g, (m, alt, src) =>
    `<img src="${safeHref(src)}" alt="${alt}" loading="lazy" decoding="async">`);
  t = t.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (m, txt, href) => `<a href="${safeHref(href)}" rel="nofollow noopener">${txt}</a>`);
  t = t.replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>');
  t = t.replace(/(^|[^*])\*([^*\n]+)\*(?!\*)/g, '$1<i>$2</i>');
  t = t.replace(/~~([^~]+)~~/g, '<del>$1</del>');
  t = t.replace(/\u0000(\d+)\u0000/g, (m, i) => '<code>' + codes[Number(i)] + '</code>');
  return t;
}

function cells(line) {
  return String(line).trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map(x => x.trim());
}
function isTableSep(line) {
  return /^\s*\|?[\s:|-]*-[\s:|-]*\|?\s*$/.test(line) && line.indexOf('-') > -1;
}

function render(src) {
  const lines = String(src || '').replace(/\r\n?/g, '\n').split('\n');
  const out = [];
  let i = 0;
  let para = [];
  let list = null;   // { tag:'ul'|'ol', items:[] }
  let quote = [];

  const flushPara = () => {
    if (para.length) { out.push('<p>' + para.map(inline).join('<br>') + '</p>'); para = []; }
  };
  const flushList = () => {
    if (list) {
      out.push(`<${list.tag}>` + list.items.map(x => '<li>' + inline(x) + '</li>').join('') + `</${list.tag}>`);
      list = null;
    }
  };
  const flushQuote = () => {
    if (quote.length) { out.push('<blockquote>' + quote.map(inline).join('<br>') + '</blockquote>'); quote = []; }
  };
  const flushAll = () => { flushPara(); flushList(); flushQuote(); };

  while (i < lines.length) {
    const ln = lines[i];

    if (/^```/.test(ln)) {
      flushAll();
      const buf = [];
      i++;
      while (i < lines.length && !/^```/.test(lines[i])) { buf.push(lines[i]); i++; }
      i++; // 跳过结束 ```
      out.push('<pre><code>' + esc(buf.join('\n')) + '</code></pre>');
      continue;
    }
    if (!ln.trim()) { flushAll(); i++; continue; }
    if (/^\s*\|/.test(ln) && i + 1 < lines.length && isTableSep(lines[i + 1])) {
      flushAll();
      const head = cells(ln);
      i += 2;
      const rows = [];
      while (i < lines.length && /^\s*\|/.test(lines[i])) { rows.push(cells(lines[i])); i++; }
      out.push('<table><thead><tr>' + head.map(c => '<th>' + inline(c) + '</th>').join('') + '</tr></thead><tbody>'
        + rows.map(r => '<tr>' + r.map(c => '<td>' + inline(c) + '</td>').join('') + '</tr>').join('')
        + '</tbody></table>');
      continue;
    }
    const h = ln.match(/^(#{1,4})\s+(.*)$/);
    if (h) { flushAll(); const lv = Math.min(4, h[1].length + 1); out.push(`<h${lv}>` + inline(h[2]) + `</h${lv}>`); i++; continue; }
    if (/^---+$/.test(ln.trim())) { flushAll(); out.push('<hr>'); i++; continue; }
    if (/^>\s?/.test(ln)) { flushPara(); flushList(); quote.push(ln.replace(/^>\s?/, '')); i++; continue; }
    const ol = ln.match(/^\s*(\d+)[.)]\s+(.*)$/);
    if (ol) {
      flushPara(); flushQuote();
      if (!list || list.tag !== 'ol') { flushList(); list = { tag: 'ol', items: [] }; }
      list.items.push(ol[2]); i++; continue;
    }
    const ul = ln.match(/^\s*[-*+]\s+(.*)$/);
    if (ul) {
      flushPara(); flushQuote();
      if (!list || list.tag !== 'ul') { flushList(); list = { tag: 'ul', items: [] }; }
      list.items.push(ul[1]); i++; continue;
    }
    flushList(); flushQuote();
    para.push(ln);
    i++;
  }
  flushAll();
  return out.join('\n');
}

function excerpt(src, n) {
  const s = String(src || '')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/[#>*`_\-]/g, ' ')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
  return s.length > n ? s.slice(0, n) + '…' : s;
}

module.exports = { render, excerpt, esc };

'use strict';

function esc(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, c => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#039;' }[c]
  ));
}

function escUrl(u) {
  return String(u).replace(/[&<>"']/g, c => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#039;' }[c]
  ));
}

function safeUrl(u) {
  const s = String(u == null ? '' : u).trim();
  if (s === '') return '#';
  const m = /^([a-z][a-z0-9+.\-]*):/i.exec(s);
  if (m && !['http', 'https', 'mailto'].includes(m[1].toLowerCase())) return '#';
  return s;
}

function inline(s) {
  let t = String(s);

  t = t.replace(/!\[([^\]]*)\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g, (m0, alt, src) => {
    const u = safeUrl(src);
    if (u === '#') return m0;
    const a = alt === '' ? 'image' : alt;
    return `<img src="${escUrl(u)}" alt="${escUrl(a)}">`;
  });

  t = t.replace(/\[([^\]]+)\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g, (m0, text, href) => {
    const u = safeUrl(href);
    if (u === '#') return m0;
    if (/\.(webp|png|jpe?g|gif|svg)$/i.test(u)) {
      return `<a href="${escUrl(u)}"><img src="${escUrl(u)}" alt="${escUrl(text)}"></a>`;
    }
    const external = /^https?:\/\//i.test(u) ? ' rel="noopener" target="_blank"' : '';
    return `<a href="${escUrl(u)}"${external}>${text}</a>`;
  });

  t = t.replace(/`([^`]+)`/g, '<code>$1</code>');
  t = t.replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');
  t = t.replace(/\*([^*\n]+)\*/g, '<em>$1</em>');
  t = t.replace(/~~(.+?)~~/g, '<del>$1</del>');
  return t;
}

function isBlockStart(t) {
  if (!t) return false;
  return t[0] === '>'
    || t.startsWith('```')
    || t === '---' || t === '***' || t === '___'
    || /^#{1,6}\s+/.test(t)
    || /^\s*([-*+]|\d+[.)])\s+/.test(t)
    || (t.includes('|') && /^\s*\|?[\s:|-]+\|/.test(t) && (t.split('|').length - 1) >= 1);
}

function splitRow(line) {
  let s = phpTrim(line);
  if (s.startsWith('|')) s = s.slice(1);
  if (s.endsWith('|')) s = s.slice(0, -1);
  return s.split('|').map(x => phpTrim(x));
}

const FENCE = '```';

function phpTrim(s) {
  return String(s == null ? '' : s).replace(/^[ \t\n\r\0\x0B]+|[ \t\n\r\0\x0B]+$/g, '');
}

function render(src) {
  const lines = String(src == null ? '' : src).split(/\r\n|\r|\n/);
  const n = lines.length;
  let out = '';
  let i = 0;

  while (i < n) {
    const raw = lines[i];
    const t = phpTrim(raw);

    if (t === '') { i++; continue; }

    if (t.startsWith(FENCE)) {
      const buf = [];
      i++;
      while (i < n && !phpTrim(lines[i]).startsWith(FENCE)) { buf.push(lines[i]); i++; }
      i++;  // 跳过闭合围栏
      out += '<pre><code>' + esc(buf.join('\n')) + '</code></pre>';
      continue;
    }

    if (t === '---' || t === '***' || t === '___') { out += '<hr>'; i++; continue; }

    {
      const m = /^(#{1,6})\s+(.*)$/.exec(t);
      if (m) {
        const lv = m[1].length;
        out += `<h${lv}>` + inline(esc(phpTrim(m[2]))) + `</h${lv}>`;
        i++;
        continue;
      }
    }

    if (t[0] === '>') {
      const q = [];
      while (i < n && phpTrim(lines[i]).startsWith('>')) {
        const s = phpTrim(lines[i]);
        q.push(phpTrim(s.slice(1)));
        i++;
      }
      out += '<blockquote>' + inline(esc(q.join('\n'))) + '</blockquote>';
      continue;
    }

    {
      const lm = /^\s*([-*+]|\d+[.)])\s+(.*)$/.exec(raw);
      if (lm) {
        const ordered = /^\d/.test(lm[1]);
        const items = [phpTrim(lm[2])];
        i++;
        while (i < n && phpTrim(lines[i]) !== '') {
          const nm = /^\s*([-*+]|\d+[.)])\s+(.*)$/.exec(phpTrim(lines[i]));
          if (!nm) break;
          items.push(phpTrim(nm[2]));
          i++;
        }
        const tag = ordered ? 'ol' : 'ul';
        out += `<${tag}>` + items.map(it => '<li>' + inline(esc(it)) + '</li>').join('') + `</${tag}>`;
        continue;
      }
    }

    if (t.includes('|') && i + 1 < n && /^\s*\|?[\s:|-]+\|/.test(lines[i + 1])) {
      const rows = [splitRow(t)];
      i += 2;   // 跳过表头与分隔行
      while (i < n && phpTrim(lines[i]) !== '' && lines[i].includes('|')) {
        rows.push(splitRow(phpTrim(lines[i])));
        i++;
      }
      let html = '<table>';
      rows.forEach((cells, ri) => {
        html += '<tr>';
        for (const cell of cells) {
          const tag = ri === 0 ? 'th' : 'td';
          html += `<${tag}>` + inline(esc(phpTrim(cell))) + `</${tag}>`;
        }
        html += '</tr>';
      });
      out += html + '</table>';
      continue;
    }

    const para = [inline(esc(raw))];
    i++;
    while (i < n && phpTrim(lines[i]) !== '' && !isBlockStart(phpTrim(lines[i]))) {
      para.push(inline(esc(lines[i])));
      i++;
    }
    out += '<p>' + para.join('<br>') + '</p>';
  }

  return out;
}

function plain(html) {
  return String(html || '')
    .replace(/<pre[\s\S]*?<\/pre>/g, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

module.exports = { render, inline, esc, plain };

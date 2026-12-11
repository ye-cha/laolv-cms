'use strict';



const { db } = require('./db');

function escHtml(s) {
  return String(s === null || s === undefined ? '' : s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}


function terms(q) {
  const raw = String(q === null || q === undefined ? '' : q).trim();
  if (!raw) return [];
  const out = [];
  const seen = new Set();
  const push = (s) => {
    const t = s.trim();
    const k = t.toLowerCase();
    if (!t || seen.has(k)) return;
    seen.add(k);
    out.push(t);
  };
  push(raw);
  for (const piece of raw.split(/\s+/)) if (piece.length >= 2) push(piece);
  return out.slice(0, 6);
}


function rangesOf(text, list) {
  const low = String(text).toLowerCase();
  const ranges = [];
  for (const t of list) {
    if (!t) continue;
    const tl = t.toLowerCase();
    let from = 0, i;
    while ((i = low.indexOf(tl, from)) >= 0) {
      ranges.push([i, i + tl.length]);
      from = i + tl.length;
      if (ranges.length > 300) break;
    }
  }
  if (!ranges.length) return [];
  ranges.sort((a, b) => a[0] - b[0]);
  const merged = [ranges[0]];
  for (let k = 1; k < ranges.length; k++) {
    const last = merged[merged.length - 1];
    if (ranges[k][0] <= last[1]) last[1] = Math.max(last[1], ranges[k][1]);
    else merged.push(ranges[k]);
  }
  return merged;
}


function highlight(text, list, tag) {
  const s = String(text === null || text === undefined ? '' : text);
  const t = tag || 'mark';
  const ranges = rangesOf(s, Array.isArray(list) ? list : terms(list));
  if (!ranges.length) return escHtml(s);
  let out = '', pos = 0;
  for (const [a, b] of ranges) {
    out += escHtml(s.slice(pos, a)) + `<${t}>` + escHtml(s.slice(a, b)) + `</${t}>`;
    pos = b;
  }
  return out + escHtml(s.slice(pos));
}


function trimBrokenPair(s) {
  return String(s).replace(/^[\uDC00-\uDFFF]/, '').replace(/[\uD800-\uDBFF]$/, '');
}


function snippet(body, q, opt) {
  const o = opt || {};
  const before = o.before === undefined ? 26 : o.before;
  const after = o.after === undefined ? 80 : o.after;
  const list = terms(q);

  const plain = String(body === null || body === undefined ? '' : body)
    
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/`[^`]*`/g, ' ')
    
    .replace(/^#{1,6}\s*/gm, '')
    .replace(/^>\s*/gm, '')
    .replace(/\*\*|__|~~/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!plain) return '';

  const low = plain.toLowerCase();
  let at = -1, len = 0;
  for (const t of list) {
    const i = low.indexOf(t.toLowerCase());
    if (i >= 0 && (at < 0 || i < at)) { at = i; len = t.length; }
  }
  if (at < 0) return '';

  const from = Math.max(0, at - before);
  const to = Math.min(plain.length, at + len + after);
  const head = from > 0 ? '…' : '';
  const tail = to < plain.length ? '…' : '';
  const mid = trimBrokenPair(plain.slice(from, to));
  return head + highlight(mid, list) + tail;
}


function titleHit(title, q) {
  const low = String(title === null || title === undefined ? '' : title).toLowerCase();
  return terms(q).some(t => low.indexOf(t.toLowerCase()) >= 0);
}


function query(q, limit) {
  const raw = String(q === null || q === undefined ? '' : q).trim();
  if (!raw) return [];
  
  const esc = raw.replace(/[\\%_]/g, (m) => '\\' + m);
  const like = '%' + esc + '%';
  const n = Math.max(1, Math.min(200, Number(limit) || 50));
  try {
    return db.prepare(`SELECT t.*, c.slug cat_slug, c.name cat_name, c.icon cat_icon,
        (SELECT p.body FROM posts p
          WHERE p.topic_id=t.id AND p.deleted_at=0 AND p.body LIKE ? ESCAPE '\\'
          ORDER BY p.floor LIMIT 1) AS hit_body
      FROM topics t JOIN categories c ON c.id=t.cat_id
      WHERE t.deleted_at=0 AND t.approved=1
        AND (t.title LIKE ? ESCAPE '\\' OR t.id IN
          (SELECT topic_id FROM posts WHERE body LIKE ? ESCAPE '\\' AND deleted_at=0))
      ORDER BY CASE WHEN t.title LIKE ? ESCAPE '\\' THEN 0 ELSE 1 END, t.last_at DESC
      LIMIT ${n}`).all(like, like, like, like);
  } catch (e) {
    return [];
  }
}

module.exports = { escHtml, terms, highlight, snippet, titleHit, rangesOf, query };

'use strict';

const path = require('path');
const fs = require('fs');
const IMG = require('./img-size');

const UPLOAD_DIR = process.env.UPLOAD_DIR || path.join(__dirname, '..', 'data', 'uploads');

function localPath(src) {
  const s = String(src || '').trim();
  if (!s) return null;
  if (!s.startsWith('/uploads/')) return null;
  let clean = s.split(/[?#]/)[0];
  try { clean = decodeURIComponent(clean); } catch (e) {  }
  const rel = clean.replace(/^\/+/, '');
  const abs = path.resolve(UPLOAD_DIR, rel.replace(/^uploads\//, ''));
  const base = path.resolve(UPLOAD_DIR);
  if (!abs.startsWith(base + path.sep)) return null;
  try { if (!fs.statSync(abs).isFile()) return null; } catch (e) { return null; }
  return abs;
}

function webpOf(src) {
  const s = String(src || '');
  if (!s || /\.webp(\?|#|$)/i.test(s)) return null;
  if (!/\.(jpe?g|png)(\?|#|$)/i.test(s)) return null;
  const dot = s.search(/\.(jpe?g|png)(\?|#|$)/i);
  if (dot < 0) return null;
  const cand = s.slice(0, dot) + '.webp' + s.slice(dot).replace(/^\.(jpe?g|png)/i, '');
  const abs = localPath(cand);
  return abs ? cand : null;
}


const VARIANT_WIDTHS = [480, 720, 900, 1100];
const _varCache = new Map();      
const VAR_TTL = 10 * 60 * 1000;

function variantsOf(src) {
  const now = Date.now();
  const hit = _varCache.get(src);
  if (hit && now - hit.at < VAR_TTL) return hit.widths;

  const out = [];
  const dot = src.lastIndexOf('.');
  if (dot > 0) {
    const bare = src.slice(0, dot);
    const ext = src.slice(dot);
    for (const w of VARIANT_WIDTHS) {
      if (localPath(bare + '-' + w + ext)) out.push(w);
    }
  }
  if (_varCache.size > 2000) _varCache.clear();
  _varCache.set(src, { at: now, widths: out });
  return out;
}

function decorate(html, opt = {}) {
  if (!html || html.indexOf('<img') === -1) return html;

  let index = 0;

  return html.replace(/<img\b([^>]*)>/gi, (whole, attrs) => {
    const get = (name) => {
      const m = new RegExp('\\b' + name + '\\s*=\\s*("([^"]*)"|\'([^\']*)\'|([^\\s>]+))', 'i').exec(attrs);
      return m ? (m[2] !== undefined ? m[2] : m[3] !== undefined ? m[3] : m[4]) : '';
    };
    let src = get('src');
    const isFirst = index === 0;
    index++;

    let add = '';
    const has = (n) => new RegExp('\\b' + n + '\\s*=', 'i').test(attrs);

    const better = webpOf(src);
    if (better) {
      attrs = attrs.replace(/(\bsrc\s*=\s*)("[^"]*"|'[^']*'|[^\s>]+)/i, `$1"${better}"`);
      src = better;
    }

    if (!has('width') && !has('height')) {
      const abs = localPath(src);
      const dim = abs ? IMG.size(abs) : null;
      if (dim) add += ` width="${dim.w}" height="${dim.h}"`;
    }

    
    if (!has('srcset')) {
      const widths = variantsOf(src);
      if (widths.length) {
        const dot = src.lastIndexOf('.');
        const bare = src.slice(0, dot), ext = src.slice(dot);
        const set = widths.map(w => `${bare}-${w}${ext} ${w}w`).join(', ');
        add += ` srcset="${set}" sizes="(max-width: 900px) calc(100vw - 32px), 680px"`;
      }
    }

    if (!has('decoding')) add += ' decoding="async"';

    if (isFirst && !has('fetchpriority')) add += ' fetchpriority="high"';
    if (!isFirst && !has('loading')) add += ' loading="lazy"';
    if (isFirst && !has('loading')) add += ' loading="eager"';

    return add ? `<img${attrs}${add}>` : `<img${attrs}>`;
  });
}

module.exports = { decorate, localPath, webpOf };

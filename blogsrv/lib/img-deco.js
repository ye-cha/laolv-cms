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
  try { clean = decodeURIComponent(clean); } catch (e) { /* 保留原样 */ }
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

/**
 * 响应式图片：找出同一张图已生成的宽度档（2026-11-26）
 *
 * 为什么要有：正文列 680px、手机 358px，而原图 1500~2560 宽 —— 浏览器下的
 * 是 4 倍于需要的像素。37MB 图库、最大一张 1507KB，单篇能到 3.4MB。
 *
 * ★ 变体由 `tmp/gen-variants.js` 离线生成（容器里没有 cwebp/ImageMagick，
 *   用 Chromium canvas 重采样 + webp 编码），文件与原图同目录，命名 `<原名>-<宽>.webp`。
 * ★ 找不到变体就**不输出 srcset**，浏览器照旧用 src —— 这是刻意的降级：
 *   没跑过生成器的环境（新站、刚导入的图）不会因此坏掉。
 * ★ 加缓存：一页十几张图 × 4 档 = 几十次 statSync，`node:sqlite` 已经是同步的，
 *   没必要再给每页加这种固定开销。缓存 10 分钟，新生成的变体最迟 10 分钟后生效。
 */
const VARIANT_WIDTHS = [480, 720, 900, 1100];
const _varCache = new Map();      // src → { at, widths }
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

    /* ★ 响应式：有变体才输出 srcset。
       sizes 的口径来自实测（2026-11-26）：正文列桌面 680px、手机 390 视口下 358px。
       手机给 `calc(100vw - 32px)` 而不是 100vw —— 正文有左右内边距，
       写 100vw 会让浏览器多选一档（多下 30~50KB），而实际只占 358px。 */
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

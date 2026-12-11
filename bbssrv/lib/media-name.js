'use strict';

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const MAX_BASE = 30;

const MACHINE_EXACT = new RegExp(
  '^(?:' + [
    'img', 'image', 'photo', 'pic', 'picture', 'dsc', 'dscf', 'dscn', 'pxl', 'dji',
    'gopr', 'gopro', 'screenshot', 'screen[-_ ]?shot', 'snipaste', 'untitled',
    'blob', 'download', 'default', 'file', 'tmp', 'temp', 'new',
    '图片', '图像', '截图', '屏幕截图', '截屏', '微信图片', '微信截图', '未命名', '新图片', '下载',
  ].join('|') + ')$',
  'i'
);

const MACHINE_INDEXED = new RegExp(
  '^(?:' + [
    'img', 'image', 'photo', 'pic', 'dsc', 'dscf', 'dscn', 'pxl', 'dji', 'gopr',
    'screenshot', 'screen[-_ ]?shot', 'snipaste', 'untitled', 'blob', 'download',
    '图片', '截图', '屏幕截图', '微信图片', '微信截图',
  ].join('|') + ')[-_ ]?\\d[\\d\\-_ .]*$',
  'i'
);

function slug(input, max) {
  const limit = max || MAX_BASE;
  let t = String(input == null ? '' : input).normalize('NFKC');
  t = t.replace(/\.[A-Za-z0-9]{1,5}$/, '');
  t = t.replace(/[\s_./\\·、，,|+~]+/g, '-');
  t = t.replace(/[^\p{L}\p{N}-]/gu, '');
  t = t.replace(/-+/g, '-').replace(/^-+|-+$/g, '');
  t = t.toLowerCase();
  if (t.length > limit) t = t.slice(0, limit).replace(/-+$/, '');
  return t;
}

function isMachine(input) {
  const s = String(input == null ? '' : input).trim();
  if (!s) return true;
  const bare = s.replace(/\.[A-Za-z0-9]{1,5}$/, '').trim();
  if (!bare) return true;
  if (MACHINE_EXACT.test(bare)) return true;
  if (MACHINE_INDEXED.test(bare)) return true;
  if (/^[\d\-_. ]+$/.test(bare)) return true;
  if (/^[0-9a-f]{8,}$/i.test(bare.replace(/-/g, ''))) return true;
  return false;
}

function contentHash(buf) {
  return crypto.createHash('sha1').update(buf || Buffer.alloc(0)).digest('hex').slice(0, 8);
}

function nameFor(ctx, buf, ext) {
  const c = ctx || {};
  const e = String(ext || 'webp').toLowerCase().replace(/^\./, '');
  let base = '';
  const sources = [c.name, c.title, c.alt, c.fallback];
  for (const raw of sources) {
    if (!raw || isMachine(raw)) continue;
    const s = slug(raw);
    if (s) { base = s; break; }
  }
  if (!base) base = 'image';
  return base + '-' + contentHash(buf) + '.' + e;
}

function place(dir, name, buf) {
  fs.mkdirSync(dir, { recursive: true });
  const same = (p) => {
    try {
      const cur = fs.readFileSync(p);
      return cur.length === buf.length && cur.equals(buf);
    } catch (err) { return false; }
  };

  const hm = /-([0-9a-f]{8})(\.[a-z0-9]+)?$/i.exec(name);
  if (hm) {
    const tail = ('-' + hm[1] + (hm[2] || '')).toLowerCase();
    try {
      const hit = fs.readdirSync(dir).find(n => n.toLowerCase().endsWith(tail));
      if (hit) {
        const p = path.join(dir, hit);
        if (same(p)) return { file: p, name: hit, reused: true };
      }
    } catch (err) { /* 目录读不了就按"没有"处理，后面照常新建 */ }
  }

  let full = path.join(dir, name);
  if (!fs.existsSync(full)) {
    fs.writeFileSync(full, buf);
    return { file: full, name, reused: false };
  }
  if (same(full)) return { file: full, name, reused: true };

  const ext = path.extname(name);
  const stem = name.slice(0, name.length - ext.length);
  for (let i = 2; i <= 99; i++) {
    const alt = stem + '-' + i + ext;
    full = path.join(dir, alt);
    if (!fs.existsSync(full)) {
      fs.writeFileSync(full, buf);
      return { file: full, name: alt, reused: false };
    }
    if (same(full)) return { file: full, name: alt, reused: true };
  }
  const tail = crypto.randomBytes(4).toString('hex');
  const odd = stem + '-' + tail + ext;
  fs.writeFileSync(path.join(dir, odd), buf);
  return { file: path.join(dir, odd), name: odd, reused: false };
}

function humanName(fileName) {
  const bare = String(fileName || '').replace(/\.[A-Za-z0-9]{1,5}$/, '');
  return bare.replace(/-[0-9a-f]{8}(-\d+)?$/i, '');
}

function altFor(ctx) {
  const c = ctx || {};
  const raw = [c.alt, c.title, c.name && humanName(c.name), c.fallback];
  for (const v of raw) {
    const s = cleanAlt(v);
    if (s) return s;
  }
  return '图片';
}

function cleanAlt(input) {
  let s = String(input == null ? '' : input).normalize('NFKC');
  s = s.replace(/!\[[^\]]*\]\([^)]*\)/g, ' ');   // 别把 markdown 图片语法塞进 alt
  s = s.replace(/\[([^\]]*)\]\([^)]*\)/g, '$1'); // 链接只留文字
  s = s.replace(/[*_`#>~|]/g, '');               // 强调、标题、引用、表格符号
  s = s.replace(/<[^>]*>/g, ' ');                // 标签
  s = s.replace(/[\[\]{}]/g, ' ');
  s = s.replace(/\s+/g, ' ').trim();
  s = s.replace(/^[-–—·:：,，.。;；]+|[-–—·:：,，.。;；]+$/g, '');
  if (s.length > 60) s = s.slice(0, 60).replace(/[-–—·:：,，.。;；\s]+$/, '');
  if (!s || isMachine(s)) return '';
  return s;
}

module.exports = { slug, isMachine, contentHash, nameFor, place, humanName, altFor, cleanAlt, MAX_BASE };

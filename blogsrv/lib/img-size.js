'use strict';

const fs = require('fs');

const cache = new Map();   // file → { mtimeMs, size, w, h }

function pngSize(b) {
  if (b.length < 24) return null;
  return { w: b.readUInt32BE(16), h: b.readUInt32BE(20) };
}

function gifSize(b) {
  if (b.length < 10) return null;
  return { w: b.readUInt16LE(6), h: b.readUInt16LE(8) };
}

function jpegSize(b) {
  let i = 2;
  while (i < b.length - 9) {
    if (b[i] !== 0xFF) { i++; continue; }
    const m = b[i + 1];
    if (m === 0xD8 || m === 0x01 || (m >= 0xD0 && m <= 0xD7)) { i += 2; continue; }
    const len = b.readUInt16BE(i + 2);
    if (m >= 0xC0 && m <= 0xCF && m !== 0xC4 && m !== 0xC8 && m !== 0xCC) {
      return { h: b.readUInt16BE(i + 5), w: b.readUInt16BE(i + 7) };
    }
    i += 2 + len;
  }
  return null;
}

function webpSize(b) {
  if (b.length < 30) return null;
  const fmt = b.toString('ascii', 12, 16);
  if (fmt === 'VP8 ') {
    return { w: b.readUInt16LE(26) & 0x3FFF, h: b.readUInt16LE(28) & 0x3FFF };
  }
  if (fmt === 'VP8L') {
    const bits = b.readUInt32LE(21);
    return { w: (bits & 0x3FFF) + 1, h: ((bits >> 14) & 0x3FFF) + 1 };
  }
  if (fmt === 'VP8X') {
    const w = 1 + (b[24] | (b[25] << 8) | (b[26] << 16));
    const h = 1 + (b[27] | (b[28] << 8) | (b[29] << 16));
    return { w, h };
  }
  return null;
}

function size(file) {
  let st;
  try { st = fs.statSync(file); } catch (e) { return null; }
  const hit = cache.get(file);
  if (hit && hit.mtimeMs === st.mtimeMs && hit.size === st.size) return hit.dim;

  let dim = null;
  try {
    const fd = fs.openSync(file, 'r');
    const buf = Buffer.alloc(Math.min(st.size, 65536));
    fs.readSync(fd, buf, 0, buf.length, 0);
    fs.closeSync(fd);

    if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4E && buf[3] === 0x47) dim = pngSize(buf);
    else if (buf[0] === 0xFF && buf[1] === 0xD8) dim = jpegSize(buf);
    else if (buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') dim = webpSize(buf);
    else if (buf.toString('ascii', 0, 3) === 'GIF') dim = gifSize(buf);
  } catch (e) { dim = null; }

  if (dim && (!dim.w || !dim.h || dim.w > 20000 || dim.h > 20000)) dim = null;

  cache.set(file, { mtimeMs: st.mtimeMs, size: st.size, dim });
  return dim;
}

module.exports = { size };

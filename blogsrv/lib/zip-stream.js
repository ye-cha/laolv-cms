'use strict';

const fs = require('fs');
const path = require('path');

const TABLE = (() => {
  const t = new Int32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1;
    t[i] = c;
  }
  return t;
})();

function crc32Update(crc, buf) {
  let c = crc;
  for (let i = 0; i < buf.length; i++) c = TABLE[(c ^ buf[i]) & 0xFF] ^ (c >>> 8);
  return c;
}

function dosTime(d) {
  const t = d || new Date();
  const time = (t.getHours() << 11) | (t.getMinutes() << 5) | (Math.floor(t.getSeconds() / 2));
  const date = ((t.getFullYear() - 1980) << 9) | ((t.getMonth() + 1) << 5) | t.getDate();
  return { time, date };
}

async function streamZip(items, res, opt) {
  const dt = dosTime();
  const centrals = [];
  let offset = 0;

  for (const it of items) {
    const nameBuf = Buffer.from(it.name, 'utf8');
    let st;
    try { st = fs.statSync(it.file); } catch (e) { continue; }   // 中途被删就当没有
    const size = st.size;

    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0);
    lh.writeUInt16LE(20, 4);
    lh.writeUInt16LE(0x0808, 6);        // bit3=有 descriptor, bit11=UTF-8 文件名
    lh.writeUInt16LE(0, 8);             // store
    lh.writeUInt16LE(dt.time, 10);
    lh.writeUInt16LE(dt.date, 12);
    lh.writeUInt32LE(0, 14);            // crc 占位
    lh.writeUInt32LE(0, 18);            // comp size 占位
    lh.writeUInt32LE(0, 22);            // uncomp size 占位
    lh.writeUInt16LE(nameBuf.length, 26);
    lh.writeUInt16LE(0, 28);
    res.write(lh);
    res.write(nameBuf);
    offset += 30 + nameBuf.length;

    let crc = -1;
    let written = 0;
    await new Promise((resolve, reject) => {
      const rs = fs.createReadStream(it.file, { highWaterMark: 256 * 1024 });
      rs.on('data', (chunk) => {
        crc = crc32Update(crc, chunk);
        written += chunk.length;
        if (!res.write(chunk)) {
          rs.pause();
          res.once('drain', () => rs.resume());
        }
      });
      rs.on('end', resolve);
      rs.on('error', reject);
    });
    const crcV = (crc ^ -1) >>> 0;
    offset += written;

    const dd = Buffer.alloc(16);
    dd.writeUInt32LE(0x08074b50, 0);
    dd.writeUInt32LE(crcV, 4);
    dd.writeUInt32LE(written, 8);
    dd.writeUInt32LE(written, 12);
    res.write(dd);
    offset += 16;

    centrals.push({ nameBuf, crc: crcV, size: written, offset: offset - written - 16 - nameBuf.length - 30 });
  }

  const cdStart = offset;
  for (const c of centrals) {
    const ch = Buffer.alloc(46);
    ch.writeUInt32LE(0x02014b50, 0);
    ch.writeUInt16LE(20, 4);
    ch.writeUInt16LE(20, 6);
    ch.writeUInt16LE(0x0808, 8);
    ch.writeUInt16LE(0, 10);
    ch.writeUInt16LE(dt.time, 12);
    ch.writeUInt16LE(dt.date, 14);
    ch.writeUInt32LE(c.crc, 16);
    ch.writeUInt32LE(c.size, 20);
    ch.writeUInt32LE(c.size, 24);
    ch.writeUInt16LE(c.nameBuf.length, 28);
    ch.writeUInt16LE(0, 30);
    ch.writeUInt16LE(0, 32);
    ch.writeUInt16LE(0, 34);
    ch.writeUInt16LE(0, 36);
    ch.writeUInt32LE(0, 38);
    ch.writeUInt32LE(c.offset, 42);
    res.write(ch);
    res.write(c.nameBuf);
    offset += 46 + c.nameBuf.length;
  }

  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(centrals.length, 8);
  eocd.writeUInt16LE(centrals.length, 10);
  eocd.writeUInt32LE(offset - cdStart, 12);
  eocd.writeUInt32LE(cdStart, 16);
  eocd.writeUInt16LE(0, 20);
  res.write(eocd);
  res.end();
}

module.exports = { streamZip, crc32Update };

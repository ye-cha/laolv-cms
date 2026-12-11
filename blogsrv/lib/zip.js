'use strict';

const zlib = require('zlib');

function read(buf) {
  let eocd = -1;
  const min = Math.max(0, buf.length - 22 - 65535);
  for (let i = buf.length - 22; i >= min; i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error('这不是一个 zip 文件');

  const count = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  if (p <= 0 || p >= buf.length) throw new Error('zip 目录位置不对，文件可能损坏了');

  const out = {};
  for (let k = 0; k < count; k++) {
    if (p + 46 > buf.length || buf.readUInt32LE(p) !== 0x02014b50) throw new Error('zip 目录损坏');
    const method = buf.readUInt16LE(p + 10);
    const csize = buf.readUInt32LE(p + 20);
    const nameLen = buf.readUInt16LE(p + 28);
    const extraLen = buf.readUInt16LE(p + 30);
    const cmtLen = buf.readUInt16LE(p + 32);
    const lho = buf.readUInt32LE(p + 42);
    const name = buf.slice(p + 46, p + 46 + nameLen).toString('utf8');

    if (!name.endsWith('/')) {
      const lNameLen = buf.readUInt16LE(lho + 26);
      const lExtra = buf.readUInt16LE(lho + 28);
      const start = lho + 30 + lNameLen + lExtra;
      const body = buf.slice(start, start + csize);
      if (method === 0) out[name] = body;
      else if (method === 8) out[name] = zlib.inflateRawSync(body);
      else throw new Error(`zip 里的 ${name} 用了不支持的压缩方式(${method})`);
    }
    p += 46 + nameLen + extraLen + cmtLen;
  }
  return out;
}

module.exports = { read };

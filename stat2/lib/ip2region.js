const fs = require('fs');

let buf = null;
function load(path) {
  if (!buf) { try { buf = fs.readFileSync(path); } catch { return null; } }
  return buf;
}
function ipToNum(ip) {
  const p = String(ip).split('.');
  if (p.length !== 4) return null;
  const n = p.map(x => parseInt(x, 10));
  if (n.some(x => isNaN(x) || x < 0 || x > 255)) return null;
  return ((n[0] * 256 + n[1]) * 256 + n[2]) * 256 + n[3];
}
function search(ip, path) {
  const b = load(path);
  if (!b) return null;
  const num = ipToNum(ip);
  if (num == null) return null;
  const first = b.readUInt32LE(8), last = b.readUInt32LE(12);
  const bucket = ((num >>> 16) & 0xffff) * 8;
  const vStart = b.readUInt32LE(256 + bucket), vEnd = b.readUInt32LE(256 + bucket + 4);
  if (vStart === 0) return null;
  const stride = 14;
  let lo = 0, hi = (vEnd - vStart) / stride;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1, at = vStart + mid * stride;
    const s = b.readUInt32LE(at), e = b.readUInt32LE(at + 4);
    if (num < s) { hi = mid - 1; continue; }
    if (num > e) { lo = mid + 1; continue; }
    const len = b.readUInt16LE(at + 8), ptr = b.readUInt32LE(at + 10);
    if (len === 0) return null;
    const region = b.toString('utf8', ptr, ptr + len);
    const [country = '', prov = '', city = '', isp = '', code = ''] = region.split('|');
    return { country, region: prov, city, isp, code, raw: region };
  }
  return null;
}
module.exports = { search };

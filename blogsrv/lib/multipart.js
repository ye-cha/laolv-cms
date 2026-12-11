'use strict';

function parse(buf, contentType) {
  const out = { fields: {}, files: [] };
  const m = /boundary=(?:"([^"]+)"|([^;\s]+))/i.exec(String(contentType || ''));
  if (!m) return out;
  const boundary = m[1] || m[2];
  const dash = Buffer.from('--' + boundary, 'latin1');
  const delim = Buffer.from('\r\n--' + boundary, 'latin1');

  let pos = buf.indexOf(dash);
  if (pos < 0) return out;
  pos += dash.length;

  for (;;) {
    if (buf[pos] === 0x2d && buf[pos + 1] === 0x2d) break;
    if (buf[pos] === 0x0d && buf[pos + 1] === 0x0a) pos += 2;

    const headEnd = buf.indexOf('\r\n\r\n', pos);
    if (headEnd < 0) break;
    const head = buf.toString('utf8', pos, headEnd);

    const next = buf.indexOf(delim, headEnd + 4);
    const bodyEnd = next < 0 ? buf.length : next;
    const data = buf.slice(headEnd + 4, bodyEnd);

    const disp = /content-disposition:([^\r\n]*)/i.exec(head);
    const nameM = disp && /name="([^"]*)"/i.exec(disp[1]);
    const fileM = disp && /filename="([^"]*)"/i.exec(disp[1]);
    const typeM = /content-type:\s*([^\r\n;]+)/i.exec(head);

    if (nameM) {
      if (fileM) {
        out.files.push({
          field: nameM[1],
          filename: fileM[1],
          type: typeM ? typeM[1].trim().toLowerCase() : '',
          data,
        });
      } else {
        out.fields[nameM[1]] = data.toString('utf8');
      }
    }

    if (next < 0) break;
    pos = next + delim.length;
  }
  return out;
}

function decodeXml(data) {
  let b = data;
  if (b.length > 3 && b[0] === 0xef && b[1] === 0xbb && b[2] === 0xbf) {
    b = b.slice(3);
  }
  if (b.length > 2 && b[0] === 0xff && b[1] === 0xfe) {
    return { text: new TextDecoder('utf-16le').decode(b.slice(2)), encoding: 'utf-16le' };
  }
  if (b.length > 2 && b[0] === 0xfe && b[1] === 0xff) {
    return { text: new TextDecoder('utf-16be').decode(b.slice(2)), encoding: 'utf-16be' };
  }

  const head = b.slice(0, 200).toString('latin1');
  const declared = /encoding=["']([\w-]+)["']/i.exec(head);
  if (declared && !/^utf-?8$/i.test(declared[1])) {
    try { return { text: new TextDecoder(declared[1].toLowerCase()).decode(b), encoding: declared[1] }; }
    catch (e) { /* 环境不支持这个编码，往下走 */ }
  }

  try {
    return { text: new TextDecoder('utf-8', { fatal: true }).decode(b), encoding: 'utf-8' };
  } catch (e) {
    try { return { text: new TextDecoder('gbk').decode(b), encoding: 'gbk' }; }
    catch (e2) { return { text: b.toString('utf8'), encoding: 'utf-8(lossy)' }; }
  }
}

module.exports = { parse, decodeXml };

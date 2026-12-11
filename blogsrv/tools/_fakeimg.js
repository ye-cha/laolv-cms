'use strict';
// 找出"伪图片"：扩展名是图片，内容其实是 HTML/文本（迁移时把 404 页当图片存了）
const fs = require('fs');
const path = require('path');

const dir = process.argv[2] || '/app/data/uploads';
const bad = [];
let total = 0;
(function walk(d) {
  let list = [];
  try { list = fs.readdirSync(d, { withFileTypes: true }); } catch (e) { return; }
  for (const e of list) {
    const p = path.join(d, e.name);
    if (e.isDirectory()) { walk(p); continue; }
    if (!/\.(jpe?g|png|webp|gif)$/i.test(e.name)) continue;
    total++;
    let fd;
    try {
      fd = fs.openSync(p, 'r');
      const b = Buffer.alloc(16);
      fs.readSync(fd, b, 0, 16, 0);
      const head = b.toString('binary');
      const isImg =
        (b[0] === 0x89 && b[1] === 0x50) ||            // PNG
        (b[0] === 0xFF && b[1] === 0xD8) ||            // JPEG
        head.startsWith('RIFF') ||                      // WEBP
        head.startsWith('GIF');                         // GIF
      if (!isImg) {
        bad.push({ p: p.replace(dir, ''), size: fs.statSync(p).size, head: head.slice(0, 24).replace(/[^\x20-\x7e]/g, '.') });
      }
    } catch (e) { /* 读不到跳过 */ }
    finally { if (fd) try { fs.closeSync(fd); } catch (e) {} }
  }
})(dir);

console.log('扫描图片', total, '个，其中内容不是图片的:', bad.length);
for (const b of bad.slice(0, 20)) console.log('  ', String(b.size).padStart(7), b.p, '|', b.head);
if (bad.length > 20) console.log('  ... 另外', bad.length - 20, '个');

// 这些路径是否被文章内容引用
if (bad.length) {
  const { DatabaseSync } = require('node:sqlite');
  const db = new DatabaseSync(process.env.CONTENT_DB || '/app/data/content.db', { readOnly: true });
  const rows = db.prepare("SELECT id, slug, title, content FROM contents WHERE content IS NOT NULL").all();
  let hit = 0;
  const usedBy = new Map();
  for (const r of rows) {
    for (const b of bad) {
      // 正文里可能写的是完整 URL 或相对路径
      if (r.content.includes(b.p)) {
        hit++;
        if (!usedBy.has(b.p)) usedBy.set(b.p, []);
        usedBy.get(b.p).push(r.slug);
      }
    }
  }
  console.log('\n被文章正文引用的伪图片:', hit, '处');
  for (const [k, v] of usedBy) console.log('  ', k, '←', v.join(', '));
}

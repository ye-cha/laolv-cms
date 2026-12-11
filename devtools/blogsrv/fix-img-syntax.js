#!/usr/bin/env node

'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');

function arg(name, dflt) {
  const i = process.argv.indexOf('--' + name);
  if (i < 0) return dflt;
  const v = process.argv[i + 1];
  return (v && !v.startsWith('--')) ? v : true;
}
const has = (n) => process.argv.includes('--' + n);

const DB = String(arg('db', process.env.CONTENT_DB || path.join(__dirname, '..', 'data', 'content.db')));
const APPLY = !!has('apply');

const IMG_EXT = '(?:webp|jpe?g|png|gif|svg|avif|bmp)';

const RE = new RegExp('(^|[^!\\]\\(])\\[([^\\]\\[!\\n]{1,120})\\]\\((https?:\\/\\/|\\/)([^)\\s]+)\\)', 'gi');
const TXT_EXT = new RegExp('\\.' + IMG_EXT + '$', 'i');
const URL_EXT = new RegExp('\\.' + IMG_EXT + '(?:[?#]|$)', 'i');

const db = new DatabaseSync(DB);
db.exec('PRAGMA busy_timeout = 8000');

const rows = db.prepare("SELECT id, title, content FROM contents WHERE content LIKE '%](http%' OR content LIKE '%](/%'").all() || [];
console.log('库：' + DB);
console.log('模式：' + (APPLY ? '【APPLY 真的改】' : '【dry-run 只报告】'));
console.log('扫描：' + rows.length + ' 篇正文含 markdown 链接');

const hits = [];
for (const r of rows) {
  const s = String(r.content || '');
  let m, n = 0;
  RE.lastIndex = 0;
  while ((m = RE.exec(s))) {
    const txt = m[2] || '';
    const url = m[5] || '';
    const txtIsImg = TXT_EXT.test(txt.trim());
    const urlIsImg = URL_EXT.test(url);
    
    if (txtIsImg || urlIsImg) n++;
  }
  if (n) hits.push({ id: r.id, n, title: r.title, content: s });
}

const total = hits.reduce((a, x) => a + x.n, 0);
console.log('\n命中：' + hits.length + ' 篇 / ' + total + ' 处');
for (const h of hits.slice(0, 20)) console.log('  #' + h.id + '  ' + h.n + ' 处  ' + String(h.title || '').slice(0, 30));
if (hits.length > 20) console.log('  …… 其余 ' + (hits.length - 20) + ' 篇略');

if (!APPLY) {
  console.log('\n（dry-run 结束。加 --apply 才写库）');
  process.exit(0);
}
if (!hits.length) { console.log('\n没有要改的，退出。'); process.exit(0); }

const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14);
const rb = path.join(path.dirname(DB), 'imgfix-' + stamp + '.csv');
const cell = v => {
  const s = (v === null || v === undefined) ? '' : String(v);
  return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
};
fs.writeFileSync(rb, '\ufeffid,old_content\r\n'
  + hits.map(h => [h.id, h.content].map(cell).join(',')).join('\r\n') + '\r\n', 'utf8');
console.log('\n回滚清单：' + rb);

const upd = db.prepare('UPDATE contents SET content=? WHERE id=?');
let changed = 0;
db.exec('BEGIN');
try {
  for (const h of hits) {
    let out = '', last = 0, m;
    RE.lastIndex = 0;
    const s = h.content;
    while ((m = RE.exec(s))) {
      const txt = m[2] || '', url = m[5] || '';
      const isImg = TXT_EXT.test(txt.trim()) || URL_EXT.test(url);
      if (!isImg) continue;
      
      out += s.slice(last, m.index) + m[1] + '![' + txt + '](' + m[3] + m[4] + ')';
      last = m.index + m[0].length;
    }
    out += s.slice(last);
    if (out !== s) {
      upd.run(out, h.id);
      changed++;
    }
  }
  db.exec('COMMIT');
} catch (e) {
  db.exec('ROLLBACK');
  console.error('✗ 失败已回滚：' + e.message);
  process.exit(2);
}
console.log('✓ 已改 ' + changed + ' 篇');

'use strict';


const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const { DatabaseSync } = require('node:sqlite');
const M = require('../../blogsrv/lib/media-name');
const A = require('../../blogsrv/lib/admin-db');

const DB_FILE = process.env.CONTENT_DB || path.join(__dirname, '..', 'data', 'content.db');
const UPLOAD_DIR = process.env.UPLOAD_DIR || A.uploadsDir();
const STRICT = process.argv.includes('--strict');
const SHOW = Number((process.argv.find(a => a.startsWith('--show=')) || '').split('=')[1] || 20) || 20;


function attr(tag, name) {
  const m = new RegExp('\\b' + name + '\\s*=\\s*("([^"]*)"|\'([^\']*)\'|([^\\s>]+))', 'i').exec(tag);
  if (!m) return null;
  return m[2] !== undefined ? m[2] : m[3] !== undefined ? m[3] : m[4];
}


const PLACEHOLDER = /^(?:图片|图像|照片|截图|image|photo|picture|img|pic|untitled|未命名|无|-|—|\.|…)$/i;
function altQuality(alt) {
  if (alt === null) return 'missing';
  const t = String(alt).trim();
  if (!t) return 'empty';
  if (PLACEHOLDER.test(t)) return 'placeholder';
  if (M.isMachine(t)) return 'machine';
  return 'ok';
}

const ALTLABEL = { missing: '没有 alt', empty: 'alt 是空的', placeholder: 'alt 是占位词', machine: 'alt 是机器名' };

const issues = [];
const seen = new Set();
const add = (kind, o) => {
  const key = kind + '|' + (o.id || '') + '|' + (o.url || '') + '|' + (o.alt || '');
  if (seen.has(key)) return;
  seen.add(key);
  issues.push({ kind, ...o });
};


let scanPages = 0;
let htmlImgs = 0, mdImgs = 0, extImgs = 0;
const localUrls = new Set();

function scanBody(id, title, body) {
  scanPages += 1;
  const text = String(body || '');

  
  const re = /<img\b[^>]*>/gi;
  let m;
  while ((m = re.exec(text))) {
    const tag = m[0];
    const src = attr(tag, 'src') || '';
    if (!src) { add('no-src', { id, title, url: '(空 src)' }); continue; }
    htmlImgs += 1;
    if (!/^\/uploads\//.test(src)) { extImgs += 1; continue; }
    localUrls.add(src);
    const q = altQuality(attr(tag, 'alt'));
    if (q !== 'ok') add('alt:' + q, { id, title, url: src, alt: attr(tag, 'alt') || '' });
  }

  
  const mre = /!\[([^\]]*)\]\(\s*([^)\s]+)(?:\s+"[^"]*")?\s*\)/g;
  while ((m = mre.exec(text))) {
    const alt = m[1];
    const src = m[2];
    mdImgs += 1;
    if (!/^\/uploads\//.test(src)) { extImgs += 1; continue; }
    localUrls.add(src);
    const q = altQuality(alt);
    if (q !== 'ok') add('alt:' + q, { id, title, url: src, alt });
  }
}

let db;
try {
  db = new DatabaseSync(DB_FILE, { readOnly: true });
} catch (e) {
  console.error('打不开库：' + DB_FILE + '\n' + e.message);
  process.exit(2);
}

for (const r of db.prepare('SELECT id, title, content FROM contents').all()) {
  scanBody(r.id, r.title, r.content);
}

try {
  for (const r of db.prepare('SELECT group_id AS id, title, lang, content FROM poly_contents').all()) {
    scanBody(r.id, (r.title || '') + ' [' + r.lang + ']', r.content);
  }
} catch (e) {  }


const idx = A.mediaIndex();
const files = [];
(function walk(dir, depth) {
  if (depth > 4) return;
  let ents;
  try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch (e) { return; }
  for (const e of ents) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) { walk(full, depth + 1); continue; }
    if (!/\.(webp|png|jpe?g|gif|avif|svg)$/i.test(e.name)) continue;
    let st;
    try { st = fs.statSync(full); } catch (err) { continue; }
    files.push({
      url: '/uploads/' + path.relative(UPLOAD_DIR, full).split(path.sep).join('/'),
      name: e.name, size: st.size, full,
    });
  }
})(UPLOAD_DIR, 0);


const RANDOM_NAME = /^(?:[0-9a-f]{16,}|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}|IMG_|DSC)/i;
const randomNamed = files.filter(f => {
  const bare = f.name.replace(/\.[^.]+$/, '');
  
  if (/^.+?-[0-9a-f]{8}$/i.test(bare)) return !M.isMachine(M.humanName(f.name));
  return RANDOM_NAME.test(bare) && !/^.+?-[0-9a-f]{8}$/i.test(bare);
});


const byHash = new Map();
for (const f of files) {
  let h;
  try { h = crypto.createHash('sha1').update(fs.readFileSync(f.full)).digest('hex'); } catch (e) { continue; }
  if (!byHash.has(h)) byHash.set(h, []);
  byHash.get(h).push(f);
}
const dupGroups = [...byHash.values()].filter(g => g.length > 1);


const noIndex = files.filter(f => !Object.prototype.hasOwnProperty.call(idx, f.url));


const byKind = {};
for (const it of issues) byKind[it.kind] = (byKind[it.kind] || 0) + 1;
const altBad = Object.keys(byKind).filter(k => k.startsWith('alt:')).reduce((a, k) => a + byKind[k], 0);
const broken = [...localUrls].filter(u => {
  const rel = u.replace(/^\/uploads\//, '');
  let dec = rel;
  try { dec = decodeURIComponent(rel); } catch (e) {  }
  return !fs.existsSync(path.join(UPLOAD_DIR, dec));
});

const line = (s) => console.log(s);
line('');
line('媒体巡检  ' + path.basename(DB_FILE) + '  ·  ' + UPLOAD_DIR);
line('─'.repeat(64));
line(`  正文 ${scanPages} 篇 · 图片 ${htmlImgs + mdImgs} 处（HTML ${htmlImgs} / Markdown ${mdImgs}）· 外部图 ${extImgs}`);
line(`  磁盘 ${files.length} 个文件 · 索引登记 ${Object.keys(idx).length} 条 · 本地引用 ${localUrls.size} 个地址`);
line('');



const flag = (label, n, hard, note) => line(`  ${n === 0 ? '✓' : (hard ? '✗' : '·')} ${label.padEnd(22, ' ')} ${n}${n && note ? '  （' + note + '）' : ''}`);
flag('缺 alt / alt 不合格', altBad, true);
flag('引用不存在的图（破图）', broken.length, true);
flag('文件名认不出内容', randomNamed.length, false, '历史遗留，不改名');
flag('有图未登记 alt', noIndex.length, false, '正文没引用的孤儿图');
flag('同图多个文件名', dupGroups.length, false, '历史遗留，可手工删多余');

const dump = (title, arr, fmt) => {
  if (!arr.length) return;
  line('');
  line('  ' + title + (arr.length > SHOW ? `（前 ${SHOW} 条，共 ${arr.length}）` : ''));
  arr.slice(0, SHOW).forEach((x, i) => line('   ' + String(i + 1).padStart(2, ' ') + '. ' + fmt(x)));
};

dump('缺 alt 的正文图片', issues.filter(i => i.kind.startsWith('alt:')),
  i => `[${i.kind.replace('alt:', '')}] ${i.title ? i.title.slice(0, 34) : ''}  →  ${i.url}`);
dump('破图（地址有、文件没有）', broken, u => u);
dump('文件名认不出内容（建议按「语义词-哈希」重新上传）', randomNamed, f => f.url);
dump('未登记 alt 的文件', noIndex, f => f.url);
dump('同图多个文件名（白占空间，可删多余的那份）', dupGroups,
  g => g.map(f => f.name).join('  ==  '));

if (STRICT && (altBad || broken.length)) {
  line('');
  line(`  --strict：有 ${altBad} 处 alt 问题、${broken.length} 处破图 → 退出码 1`);
  process.exit(1);
}
line('');

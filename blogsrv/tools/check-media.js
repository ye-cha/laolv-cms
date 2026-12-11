'use strict';
/**
 * 媒体巡检 —— 图片命名与 alt 的自检（2026-11-24）
 *
 * 为什么要有这个脚本：
 *   「图片要有意义的文件名、要全部做好 alt」这两条如果只写在文档里，
 *   上线三个月就会退回去 —— 因为没有任何东西会因此报错。读者不会告诉你
 *   "这张图没有 alt"，爬虫也不会。所以必须有机器看：
 *
 *   ① 正文里 <img> 缺 alt / alt 是空串 / alt 是"图片""image"这种占位
 *   ② Markdown 里 ![空](...) —— 也就是老站迁移过来那种只顾着插图的写法
 *   ③ 引用了 /uploads 下并不存在的文件（破图，前台不报错）
 *   ④ 磁盘上的文件名是随机串（`a3f91c2b7e4d.webp`），半年后没人认得出
 *   ⑤ 内容完全相同的两张图挂在不同文件名下（重传产生，白占空间）
 *   ⑥ 有图但索引里没 alt（媒体库里会标红）
 *
 * 用法：
 *   node tools/check-media.js            概览 + 前 20 条
 *   node tools/check-media.js --show=100 多看几条
 *   node tools/check-media.js --strict   有问题就退 1（接进 CI / 发版前跑）
 *   CONTENT_DB=/path/to/content.db  指定库（默认 data/content.db）
 *
 * 只读：不修任何东西。补 alt 是编辑的判断，脚本只负责把问题摆出来。
 */

const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const { DatabaseSync } = require('node:sqlite');
const M = require('../lib/media-name');
const A = require('../lib/admin-db');

const DB_FILE = process.env.CONTENT_DB || path.join(__dirname, '..', 'data', 'content.db');
const UPLOAD_DIR = process.env.UPLOAD_DIR || A.uploadsDir();
const STRICT = process.argv.includes('--strict');
const SHOW = Number((process.argv.find(a => a.startsWith('--show=')) || '').split('=')[1] || 20) || 20;

/** 取 HTML 属性；返回 null 表示"这个属性压根没写"（与 alt="" 不同） */
function attr(tag, name) {
  const m = new RegExp('\\b' + name + '\\s*=\\s*("([^"]*)"|\'([^\']*)\'|([^\\s>]+))', 'i').exec(tag);
  if (!m) return null;
  return m[2] !== undefined ? m[2] : m[3] !== undefined ? m[3] : m[4];
}

/** alt 是不是"写了等于没写" */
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

// ── 扫正文 ─────────────────────────────────────────────
let scanPages = 0;
let htmlImgs = 0, mdImgs = 0, extImgs = 0;
const localUrls = new Set();

function scanBody(id, title, body) {
  scanPages += 1;
  const text = String(body || '');

  // ① HTML 形态（老站正文、导入的 WordPress 内容多是这种）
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

  // ② Markdown 形态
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
// 译文单独扫：同一张图在英文版里也缺 alt，只修中文等于没修
try {
  for (const r of db.prepare('SELECT group_id AS id, title, lang, content FROM poly_contents').all()) {
    scanBody(r.id, (r.title || '') + ' [' + r.lang + ']', r.content);
  }
} catch (e) { /* 没有 poly 表的老库 */ }

// ── 扫磁盘 ─────────────────────────────────────────────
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

// ④ 文件名可读性：新规则是「语义词-8位哈希」，老文件是纯随机串
const RANDOM_NAME = /^(?:[0-9a-f]{16,}|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}|IMG_|DSC)/i;
const randomNamed = files.filter(f => {
  const bare = f.name.replace(/\.[^.]+$/, '');
  // 新规则：尾部有 8 位哈希且前半段有字
  if (/^.+?-[0-9a-f]{8}$/i.test(bare)) return !M.isMachine(M.humanName(f.name));
  return RANDOM_NAME.test(bare) && !/^.+?-[0-9a-f]{8}$/i.test(bare);
});

// ⑤ 同内容多名字：按字节哈希分组
const byHash = new Map();
for (const f of files) {
  let h;
  try { h = crypto.createHash('sha1').update(fs.readFileSync(f.full)).digest('hex'); } catch (e) { continue; }
  if (!byHash.has(h)) byHash.set(h, []);
  byHash.get(h).push(f);
}
const dupGroups = [...byHash.values()].filter(g => g.length > 1);

// ⑥ 未登记 alt
const noIndex = files.filter(f => !Object.prototype.hasOwnProperty.call(idx, f.url));

// ── 汇总 ───────────────────────────────────────────────
const byKind = {};
for (const it of issues) byKind[it.kind] = (byKind[it.kind] || 0) + 1;
const altBad = Object.keys(byKind).filter(k => k.startsWith('alt:')).reduce((a, k) => a + byKind[k], 0);
const broken = [...localUrls].filter(u => {
  const rel = u.replace(/^\/uploads\//, '');
  let dec = rel;
  try { dec = decodeURIComponent(rel); } catch (e) { /* 保持原样 */ }
  return !fs.existsSync(path.join(UPLOAD_DIR, dec));
});

const line = (s) => console.log(s);
line('');
line('媒体巡检  ' + path.basename(DB_FILE) + '  ·  ' + UPLOAD_DIR);
line('─'.repeat(64));
line(`  正文 ${scanPages} 篇 · 图片 ${htmlImgs + mdImgs} 处（HTML ${htmlImgs} / Markdown ${mdImgs}）· 外部图 ${extImgs}`);
line(`  磁盘 ${files.length} 个文件 · 索引登记 ${Object.keys(idx).length} 条 · 本地引用 ${localUrls.size} 个地址`);
line('');

// 前两项是"必须为 0"（--strict 只看这两项）；后三项是历史遗留，只提醒不拦：
// 历史文件名一旦改名就是全站破图，所以它们是"记录在案"而不是"待修"。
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

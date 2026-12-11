'use strict';
/**
 * 把正文里的 alt 回填到媒体索引（`uploads/_index.json`）
 *
 * 为什么需要这个：
 *   正文里写的是"这张图此刻的说明"，媒体库里要的是"这张图是什么" ——
 *   同一张图，两处都该有 alt，但历史文件（371 个）从来没登记过，
 *   媒体库就把它们全标成"缺 alt"，看着像一堆错误，其实图都在正文里
 *   好好写着 alt。
 *
 * 规则：同一张图被多篇引用时，取**最长的那条 alt**（最具体的），
 *       机器名/占位词一律不采信。已经在索引里的**不覆盖**（人写的优先）。
 *
 * 用法：node tools/alt-sync.js [--apply]
 */

const path = require('path');
const fs = require('fs');
const { DatabaseSync } = require('node:sqlite');
const A = require('../lib/admin-db');
const M = require('../lib/media-name');

const DB_FILE = process.env.CONTENT_DB || path.join(__dirname, '..', 'data', 'content.db');
const APPLY = process.argv.includes('--apply');

const PLACE = /^(?:图片|图像|照片|截图|image|photo|picture|img|pic|untitled|未命名|无|-|—|\.|…)$/i;
const good = (a) => {
  const t = String(a == null ? '' : a).trim();
  return t && !PLACE.test(t) && !M.isMachine(t) ? t : '';
};

const db = new DatabaseSync(DB_FILE, { readOnly: true });
/** url → 最好的那条 alt */
const best = new Map();
// 中文优先：同一张图在 9 个语言版本里各有一句 alt，取"最长"通常取到外文
// （外语一句话比中文长一倍）。媒体库是中文后台，默认展示应该是最短的中文那句。
const take = (url, alt, lang) => {
  const a = good(alt);
  if (!a) return;
  const w = lang === 'zh' ? 3 : lang === 'tw' ? 2 : lang === 'en' ? 1 : 0;
  const cur = best.get(url);
  if (!cur) { best.set(url, { a, w }); return; }
  // 语言权重优先；同权重取更长的那句（更具体）
  if (w > cur.w || (w === cur.w && a.length > cur.a.length)) best.set(url, { a, w });
};

for (const r of db.prepare('SELECT content FROM contents').all()) scan(r.content, 'zh');
for (const r of db.prepare('SELECT lang, content FROM poly_contents').all()) scan(r.content, r.lang);

function scan(body, lang) {
  const t = String(body || '');
  let m;
  const md = /!\[([^\]]*)\]\(\s*([^)\s]+)\s*\)/g;
  while ((m = md.exec(t))) if (/^\/uploads\//.test(m[2])) take(m[2], m[1], lang);
  const html = /<img\b[^>]*>/gi;
  while ((m = html.exec(t))) {
    const src = /\bsrc\s*=\s*"([^"]*)"/i.exec(m[0]);
    const alt = /\balt\s*=\s*"([^"]*)"/i.exec(m[0]);
    if (src && /^\/uploads\//.test(src[1])) take(src[1], alt ? alt[1] : '', lang);
  }
}

const idx = A.mediaIndex();
const media = A.listMedia(1000);
let filled = 0, kept = 0, orphan = 0;
const plan = [];

for (const f of media) {
  if (Object.prototype.hasOwnProperty.call(idx, f.url)) { kept += 1; continue; }
  const a = (best.get(f.url) || {}).a;
  if (a) { plan.push([f.url, a]); filled += 1; } else { orphan += 1; }
}

console.log(`正文里能取到 alt 的图片 ${best.size} 个 · 磁盘 ${media.length} 个`);
console.log(`  可回填 ${filled} · 已有记录不覆盖 ${kept} · 没有可回填来源（孤儿图）${orphan}`);
plan.slice(0, 8).forEach(([u, a]) => console.log('   + ' + u.split('/').pop().slice(0, 26) + '  →  ' + a));

if (!APPLY) { console.log('\n（预览。加 --apply 写索引）'); process.exit(0); }
for (const [u, a] of plan) A.setMediaMeta(u, { alt: a, source: 'body' });
console.log(`已写入 ${plan.length} 条`);

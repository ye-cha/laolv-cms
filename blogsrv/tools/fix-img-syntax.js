#!/usr/bin/env node
/**
 * 修「图片写成了链接」：`[1.webp](url)` → `![1.webp](url)`
 * ===========================================================================
 * 现象（2026-12-11 导出验收时发现）：
 *   laolv 老文章正文里，图片是 `[1.webp](https://old/uploads/xxx.webp)` ——
 *   **开头少了那个感叹号**。markdown 于是把它渲染成"一个叫 1.webp 的链接"，
 *   页面上就是一行下标文字「1.webp」，图不出来。
 *
 * 为什么值得单独写工具：
 *   · 这是**内容数据**的错，不是渲染的错。改主题、改导出都治不了它 ——
 *     导出只是忠实地把坏语法搬过去。所以要在数据层修。
 *   · 判定必须**双向**：链接文字像文件名（`x.webp`）**或** URL 像图片，
 *     两者满足其一才改。只看一边会误伤 —— 比如正常的内链
 *     `[封面.webp 的制作过程](/posts/how.html)` 文字像文件名但目标是文章。
 *     （本例就是靠 URL 判定救回来的。）
 *
 * 跑法：
 *   node tools/fix-img-syntax.js                # 只报告（默认）
 *   node tools/fix-img-syntax.js --apply        # 真改，并先写回滚 CSV
 *   node tools/fix-img-syntax.js --db /path/to/content.db
 *
 * ★ 幂等：已经是 `![...]` 的不会再被匹配（正则里排除了前面是 `!` 的情况）。
 * ★ 只扫 `content` 字段，不碰 excerpt/description —— 那两个是纯文本，不放图。
 */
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
/* 组：1=前面的字符（不能是 ! ] ( ），2=链接文字，3=协议或斜杠，4=URL 剩余部分
 *
 * ★ 文字部分**必须排除 `!`、`[`、`]` 和换行**（2026-12-11 踩的假命中）：
 *   一开始写成 `[^\]]{0,120}`，于是在一篇已经有正确图片的文章里，
 *   匹配从 `[老吕茶叶评分系统***` 一路穿过空行、穿过 `![LLCP.png]`
 *   才遇到第一个 `]` —— 把"一段文字 + 一张好图"整体当成一个坏链接。
 *   判据就是文字里出现了 `!` 或 `[` 就说明跨进了别的语法结构，必须停下。 */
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
    /* 双向判定：文字像文件名 **或** 目标像图片。
       两个都不像 = 正常链接，不动。 */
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
      /* 保留 m[1]（前面那个字符），只补感叹号 */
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

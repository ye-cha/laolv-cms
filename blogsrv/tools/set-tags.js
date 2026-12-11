#!/usr/bin/env node
'use strict';
/**
 * 给文章分配标签（博客后台还没做编辑器，先用这个）
 *
 * 用法：
 *   node tools/set-tags.js <slug>                      # 看这篇现在有哪些标签
 *   node tools/set-tags.js <slug> --add 网站统计,建站    # 追加（不删原有的）
 *   node tools/set-tags.js <slug> --set 网站统计,建站    # 覆盖成这几个
 *   node tools/set-tags.js <slug> --del 建站            # 去掉某一个
 *   node tools/set-tags.js --list                       # 列出所有标签及篇数
 *
 * 为什么要有 --add 而不是只有 --set：
 *   老文章标签是当年一条条写的，覆盖式操作一不小心就把它们冲掉。
 *   默认追加，想覆盖得显式写 --set。
 *
 * 标签不存在会自动创建（与老站一致：标签是自由词，不是预定义字典）。
 */

const path = require('path');
const { DatabaseSync } = require('node:sqlite');

const DB_FILE = process.env.CONTENT_DB || path.join(__dirname, '..', 'data', 'content.db');
let _d = null;
function db() {
  if (!_d) {
    _d = new DatabaseSync(DB_FILE);
    _d.exec('PRAGMA busy_timeout = 3000');
    _d.exec('PRAGMA journal_mode = delete');
  }
  return _d;
}
const now = () => new Date().toISOString().replace('T', ' ').slice(0, 19);

/**
 * 找标签，没有就建。返回 meta_id
 *
 * ⚠ metas 表有一堆 NOT NULL 列（name_en / parent / description / count /
 *   created_at / updated_at），少给一个就 1299 constraint failed。
 *   老站的标签 slug 就是中文本身（各语言别名放 slug_i18n），新标签照这个惯例：
 *   slug = 中文名，name_en 先填中文名（后台翻译后会被覆盖）。
 */
function ensureTag(name) {
  const d = db();
  const hit = d.prepare("SELECT id FROM metas WHERE type='tag' AND name=?").get(name);
  if (hit) return hit.id;

  const max = d.prepare("SELECT COALESCE(MAX(\"order\"),0) o FROM metas WHERE type='tag'").get().o;
  const t = now();
  const r = d.prepare(`INSERT INTO metas
      (type, name, name_en, names_i18n, slug_i18n, slug, parent, description, "order", count, created_at, updated_at)
      VALUES ('tag', ?, ?, NULL, NULL, ?, 0, '', ?, 0, ?, ?)`)
    .run(name, name, name, max + 1, t, t);
  console.log('  + 新建标签', name, '(id', r.lastInsertRowid + ')');
  return Number(r.lastInsertRowid);
}

function tagsOf(cid) {
  return db().prepare(`SELECT m.id, m.name FROM relationships r JOIN metas m ON m.id=r.meta_id
    WHERE r.content_id=? AND m.type='tag' ORDER BY m.name`).all(cid);
}

function link(cid, mid) {
  const d = db();
  const has = d.prepare('SELECT 1 FROM relationships WHERE content_id=? AND meta_id=?').get(cid, mid);
  if (has) return false;
  // relationships 有 NOT NULL 的 "order" 列（老站用来排标签顺序），必须给 0
  const o = d.prepare('SELECT COALESCE(MAX("order"),0) o FROM relationships WHERE content_id=?').get(cid).o;
  d.prepare('INSERT INTO relationships (content_id, meta_id, "order") VALUES (?, ?, ?)').run(cid, mid, o + 1);
  return true;
}

function unlink(cid, mid) {
  return db().prepare('DELETE FROM relationships WHERE content_id=? AND meta_id=?').run(cid, mid).changes > 0;
}

// ── 入口 ──
const argv = process.argv.slice(2);
if (!argv.length) {
  console.log('用法：node tools/set-tags.js <slug> [--add|--set|--del 标签1,标签2]');
  console.log('      node tools/set-tags.js --list');
  process.exit(0);
}

if (argv[0] === '--list' || argv[0] === '-l') {
  const rows = db().prepare(`SELECT m.name, COUNT(r.content_id) c FROM metas m
    LEFT JOIN relationships r ON r.meta_id=m.id
    WHERE m.type='tag' GROUP BY m.id ORDER BY c DESC, m.name`).all();
  console.log(`全站 ${rows.length} 个标签：\n`);
  for (const r of rows) console.log(`  ${String(r.c).padStart(3)}  ${r.name}`);
  process.exit(0);
}

const slug = argv[0];
const d = db();
const c = d.prepare("SELECT id, title FROM contents WHERE slug=? AND type='post'").get(slug);
if (!c) {
  console.error('找不到文章:', slug);
  const near = d.prepare("SELECT slug, title FROM contents WHERE type='post' AND slug LIKE ? LIMIT 5").all(`%${slug}%`);
  if (near.length) { console.log('相近的：'); for (const n of near) console.log('  ', n.slug, '|', n.title); }
  process.exit(1);
}

const mode = argv[1];
const list = argv[2] ? argv[2].split(/[,，]/).map(s => s.trim()).filter(Boolean) : [];

console.log('文章:', c.title, '(' + slug + ')');
console.log('现有标签:', tagsOf(c.id).map(t => t.name).join(', ') || '（无）');

if (!mode) { process.exit(0); }

if (mode === '--add') {
  for (const name of list) {
    const mid = ensureTag(name);
    if (link(c.id, mid)) console.log('  ✓ 已加', name);
    else console.log('  · 已有', name);
  }
} else if (mode === '--set') {
  for (const t of tagsOf(c.id)) { unlink(c.id, t.id); console.log('  - 移除', t.name); }
  for (const name of list) {
    const mid = ensureTag(name);
    link(c.id, mid); console.log('  ✓ 已加', name);
  }
} else if (mode === '--del') {
  for (const name of list) {
    const t = tagsOf(c.id).find(x => x.name === name);
    if (t && unlink(c.id, t.id)) console.log('  - 已删', name);
    else console.log('  · 这篇文章没有', name);
  }
} else {
  console.error('看不懂的模式：', mode, '（用 --add / --set / --del）');
  process.exit(1);
}

console.log('\n现在:', tagsOf(c.id).map(t => t.name).join(', ') || '（无）');
console.log('\n提示：博客服务有 30 秒配置缓存，看前台效果需要重启或等半分钟。');

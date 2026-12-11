'use strict';

const fs = require('fs');
const path = require('path');
const A = require('./admin-db');
const ZIP = require('./zip');
const D = require('./db');


function parseFrontMatter(text) {
  const m = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/.exec(text);
  if (!m) return { fm: {}, body: text };
  const fm = {};
  for (const line of m[1].split(/\r?\n/)) {
    const kv = /^([a-zA-Z_]+):\s*(.*)$/.exec(line);
    if (!kv) continue;
    const k = kv[1];
    let v = kv[2].trim();
    if (v.startsWith('[') && v.endsWith(']')) {
      const inner = v.slice(1, -1).trim();
      fm[k] = inner ? splitList(inner) : [];
    } else if (v.startsWith('"') && v.endsWith('"')) {
      fm[k] = v.slice(1, -1).replace(/\\"/g, '"').replace(/\\n/g, '\n').replace(/\\\\/g, '\\');
    } else {
      fm[k] = v;
    }
  }
  return { fm, body: text.slice(m[0].length) };
}

function splitList(s) {
  const out = [];
  let cur = '';
  let q = false;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c === '"') { q = !q; continue; }
    if (c === ',' && !q) { if (cur.trim()) out.push(cur.trim()); cur = ''; continue; }
    cur += c;
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}

function parseCsv(text) {
  const rows = [];
  const lines = String(text).replace(/^\ufeff/, '').split(/\r?\n/);
  for (const line of lines) {
    if (!line.trim()) continue;
    const cells = [];
    let cur = '';
    let q = false;
    for (let i = 0; i < line.length; i++) {
      const c = line[i];
      if (q) {
        if (c === '"' && line[i + 1] === '"') { cur += '"'; i++; }
        else if (c === '"') q = false;
        else cur += c;
      } else if (c === '"') q = true;
      else if (c === ',') { cells.push(cur); cur = ''; }
      else cur += c;
    }
    cells.push(cur);
    rows.push(cells);
  }
  return rows;
}

function read(buffer) {
  const files = ZIP.read(buffer);
  const warnings = [];

  if (!files['meta.json']) {
    throw new Error('这个包里没有 meta.json。需要 laolv.org 搬家工具生成的包（WordPress / Typecho 导出的原始 .xml 请先到 /migrate 转换）。');
  }
  let meta = {};
  try { meta = JSON.parse(files['meta.json'].toString('utf8')); }
  catch (e) { throw new Error('meta.json 不是合法 JSON，包可能坏了。'); }
  if (meta.format !== 'laolvblog-import') throw new Error('这个包不是博客搬家包（format 不对）。');

  const posts = [];
  for (const name of Object.keys(files)) {
    if (!/^posts\/[^/]+\.md$/.test(name)) continue;
    const { fm, body } = parseFrontMatter(files[name].toString('utf8'));
    if (!fm.slug) { warnings.push(`${name} 没有 slug，已跳过`); continue; }
    posts.push({
      slug: String(fm.slug),
      title: String(fm.title || '(无标题)'),
      type: fm.type === 'page' ? 'page' : 'post',
      date: String(fm.date || ''),          // 东八区 'YYYY-MM-DD HH:MM:SS'
      status: ['publish', 'draft', 'private'].includes(fm.status) ? fm.status : 'publish',
      excerpt: String(fm.excerpt || ''),
      cats: Array.isArray(fm.categories) ? fm.categories : [],
      tags: Array.isArray(fm.tags) ? fm.tags : [],
      oldUrl: String(fm.old_url || ''),
      oldPath: String(fm.old_path || ''),
      body: body.replace(/^\s+/, ''),
    });
  }
  if (!posts.length) throw new Error('包里没有任何文章。');

  let comments = [];
  if (files['comments.json']) {
    try { comments = JSON.parse(files['comments.json'].toString('utf8')); }
    catch (e) { warnings.push('comments.json 坏了，评论不导入'); }
  }

  let urls = [];
  if (files['urls.csv']) {
    const rows = parseCsv(files['urls.csv'].toString('utf8'));
    for (const r of rows.slice(1)) {
      if (!r[1] || !r[2]) continue;
      urls.push({ oldPath: r[1], newPath: r[2], oldUrl: r[0] || '', kind: r[3] || 'post' });
    }
  }

  let images = [];
  if (files['images.csv']) {
    const rows = parseCsv(files['images.csv'].toString('utf8'));
    for (const r of rows.slice(1)) if (r[0]) images.push({ url: r[0], usedIn: r[1] || '', kind: r[2] || '' });
  }

  return { meta, posts, comments, urls, images, warnings };
}


function plan(pkg) {
  const db = A.open();
  const warnings = [...(pkg.warnings || [])];

  const slugTaken = new Map();       // slug → id
  for (const r of db.prepare('SELECT id, slug FROM contents WHERE slug IS NOT NULL').all()) {
    slugTaken.set(String(r.slug), r.id);
  }
  const metaByName = { category: new Map(), tag: new Map() };
  for (const r of db.prepare('SELECT id, type, name, slug FROM metas').all()) {
    const t = r.type === 'tag' ? 'tag' : 'category';
    metaByName[t].set(String(r.name), r);
  }

  const usedSlug = new Set();
  const cats = new Map();
  const tags = new Map();
  const items = [];
  const stats = { new: 0, skip: 0, rename: 0, cats: 0, tags: 0, comments: 0, aliases: 0 };

  for (const p of pkg.posts) {
    let slug = A.slugify(p.slug) || A.slugify(p.title) || 'post';
    let action = 'new';
    let note = '';
    let finalSlug = slug;

    const taken = slugTaken.has(slug) || usedSlug.has(slug);
    if (taken) {
      let n = 2;
      while (slugTaken.has(`${slug}-${n}`) || usedSlug.has(`${slug}-${n}`)) n++;
      finalSlug = `${slug}-${n}`;
      action = 'rename';
      note = `地址 ${slug} 已被占用，这篇改用 ${finalSlug}`;
      stats.rename++;
    }
    usedSlug.add(finalSlug);

    /* ★ 不再回落到中文名（2026-12-05）：`A.metaSlug()` 现在只出 ASCII，
       中文标签给空串 → 交给 `createMeta` 回填 `t<id>`。
       原来写 `|| c` 会把中文当 slug 存进去，地址栏又变成 %E9%9A%8F%E7%AC%94。 */
    for (const c of p.cats) if (!metaByName.category.has(c) && !cats.has(c)) cats.set(c, { name: c, slug: A.metaSlug(c) });
    for (const t of p.tags) if (!metaByName.tag.has(t) && !tags.has(t)) tags.set(t, { name: t, slug: A.metaSlug(t) });

    if (!p.date) {
      warnings.push(`《${p.title}》没有日期，导入后会显示为今天`);
    }
    if (action === 'new') stats.new++;
    items.push({ ...p, finalSlug, action, note });
  }

  for (const c of pkg.comments) if (items.some(i => i.slug === c.post)) stats.comments++;
  for (const u of pkg.urls) if (u.oldPath && items.some(i => i.slug === u.newPath.replace(/^\//, '').replace(/\.html$/, ''))) stats.aliases++;
  stats.cats = cats.size;
  stats.tags = tags.size;

  const renamed = items.filter(i => i.action === 'rename');
  if (renamed.length) warnings.push(`有 ${renamed.length} 篇内容的地址已被占用，将自动改名（不影响老链接，301 会兜住）`);

  return { items, cats: [...cats.values()], tags: [...tags.values()], stats, warnings };
}


function apply(pkg, pl, opt) {
  const o = opt || {};
  const db = A.open();
  const authorId = Number(o.authorId) || 1;

  const out = { contents: 0, comments: 0, aliases: 0, cats: 0, tags: 0, notes: [] };

  db.exec('BEGIN IMMEDIATE');
  try {
    const catId = new Map();
    for (const r of db.prepare("SELECT id, name FROM metas WHERE type='category'").all()) catId.set(String(r.name), r.id);
    for (const c of pl.cats) {
      const id = A.createMeta('category', c.name, c.slug);
      catId.set(c.name, id);
      out.cats++;
    }
    const tagId = new Map();
    for (const r of db.prepare("SELECT id, name FROM metas WHERE type='tag'").all()) tagId.set(String(r.name), r.id);
    for (const t of pl.tags) {
      const id = A.createMeta('tag', t.name, t.slug);
      tagId.set(t.name, id);
      out.tags++;
    }

    const idBySlug = new Map();
    for (const it of pl.items) {
      const publishedAt = localToUtc(it.date) || A.now();
      const id = A.createContent({
        type: it.type, status: it.status, title: it.title, slug: it.finalSlug,
        excerpt: it.excerpt, content: it.body, author_id: authorId,
      });
      const ymd = beijingYmd(publishedAt);
      db.prepare('UPDATE contents SET published_at=?, pub_y=?, pub_m=?, created_at=?, updated_at=? WHERE id=?')
        .run(publishedAt, ymd.y, ymd.mo, publishedAt, publishedAt, id);

      A.setMetas(id, it.cats.map(n => catId.get(n)).filter(Boolean), it.tags.map(n => tagId.get(n)).filter(Boolean));
      idBySlug.set(it.slug, id);
      out.contents++;
    }

    const ins = db.prepare(
      `INSERT INTO comments
        (content_id, parent_id, author_id, author_name, author_email, author_url, ip, agent,
         body, kind, status, created_at, updated_at)
       VALUES (?,?,NULL,?,?,?,'','',?,'normal',?,?,?)`
    );
    const cmtId = new Map();
    const pending = [];
    for (const c of pkg.comments) {
      const cid = idBySlug.get(c.post);
      if (!cid) continue;
      const when = localToUtc(c.date) || utcStr(c.ts) || A.now();
      const status = c.approved === false ? 'pending' : 'approved';
      const r = ins.run(cid, null, String(c.author || '匿名'), String(c.email || ''),
        String(c.url || ''), String(c.content || ''), status, when, when);
      cmtId.set(String(c.id || ''), Number(r.lastInsertRowid));
      pending.push({ key: String(c.id || ''), parent: String(c.parent || '0') });
      out.comments++;
    }
    const up = db.prepare('UPDATE comments SET parent_id=? WHERE id=?');
    for (const p of pending) {
      if (p.parent === '0' || !cmtId.has(p.parent)) continue;
      up.run(cmtId.get(p.parent), cmtId.get(p.key));
    }

    ensureAliasTable(db);
    const dupStmt = db.prepare('SELECT 1 AS n FROM url_alias WHERE old_path=?');
    const dup = (p) => !!dupStmt.get(p);
    const insA = db.prepare('INSERT OR IGNORE INTO url_alias (old_path, new_path, old_url, kind, created_at) VALUES (?,?,?,?,?)');
    for (const u of pkg.urls) {
      const slug = u.newPath.replace(/^\//, '').replace(/\.html$/, '');
      const it = pl.items.find(i => i.slug === decodeURIComponent(slug));
      if (!it) continue;
      const newPath = '/' + encodeURIComponent(it.finalSlug) + '.html';
      if (!dup(u.oldPath)) { insA.run(u.oldPath, newPath, u.oldUrl, u.kind, A.now()); out.aliases++; }
    }

    db.exec('COMMIT');
  } catch (e) {
    try { db.exec('ROLLBACK'); } catch (e2) { /* 已经回滚过 */ }
    throw e;
  }
  return out;
}

function localToUtc(s) {
  const m = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[ T](\d{1,2}):(\d{1,2})(?::(\d{1,2}))?)?$/
    .exec(String(s == null ? '' : s).trim());
  if (!m) return '';
  const y = +m[1], mo = +m[2], d = +m[3], h = +(m[4] || 0), mi = +(m[5] || 0), se = +(m[6] || 0);
  if (y < 1970 || y > 2200 || mo < 1 || mo > 12 || d < 1 || d > 31) return '';
  if (h > 23 || mi > 59 || se > 60) return '';
  const t = Date.UTC(y, mo - 1, d, h, mi, se) - 8 * 3600 * 1000;
  return new Date(t).toISOString().slice(0, 19).replace('T', ' ');
}

function utcStr(sec) {
  const n = Number(sec);
  if (!Number.isFinite(n) || n <= 0) return '';
  return new Date(n * 1000).toISOString().slice(0, 19).replace('T', ' ');
}

function beijingYmd(utcString) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(utcString || ''));
  if (!m) return { y: 0, mo: 0 };
  const t = Date.UTC(+m[1], +m[2] - 1, +m[3]) + 8 * 3600 * 1000;
  const d = new Date(t);
  return { y: d.getUTCFullYear(), mo: d.getUTCMonth() + 1 };
}


function ensureAliasTable(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS url_alias (
    old_path   TEXT PRIMARY KEY,
    new_path   TEXT NOT NULL,
    old_url    TEXT NOT NULL DEFAULT '',
    kind       TEXT NOT NULL DEFAULT 'post',
    hits       INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
  )`);
  return db;
}

let ro = null;
function rodb() {
  if (ro) return ro;
  const { DatabaseSync } = require('node:sqlite');
  const file = process.env.CONTENT_DB || path.join(__dirname, '..', 'data', 'content.db');
  ro = new DatabaseSync(file, { readOnly: true });
  ro.exec('PRAGMA busy_timeout = 3000');
  return ro;
}

function resolveAlias(pathname) {
  if (!pathname || pathname === '/') return '';
  const p = pathname.replace(/\/+$/, '') || '/';
  let row = null;
  try {
    const db = rodb();
    row = db.prepare('SELECT new_path FROM url_alias WHERE old_path=?').get(p);
    if (!row && p !== '/') row = db.prepare('SELECT new_path FROM url_alias WHERE old_path=?').get(p + '/');
  } catch (e) {
    return '';        // 表还不存在（没导入过）或库读不了，当作没有
  }
  return row ? row.new_path : '';
}

function aliasCount() {
  const db = A.open();
  ensureAliasTable(db);
  return db.prepare('SELECT COUNT(*) n FROM url_alias').get().n;
}

module.exports = { read, plan, apply, resolveAlias, aliasCount, ensureAliasTable, parseFrontMatter, parseCsv };

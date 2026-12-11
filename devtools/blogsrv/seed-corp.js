#!/usr/bin/env node
'use strict';


const fs = require('fs');
const path = require('path');
const { DatabaseSync } = require('node:sqlite');

const arg = k => {
  const hit = process.argv.find(a => a.startsWith('--' + k + '='));
  return hit ? hit.split('=').slice(1).join('=') : '';
};
const DRY = process.argv.includes('--dry');
const DB = arg('db') || path.join(__dirname, '..', 'data', 'content.db');
const UPLOAD = arg('upload') || path.join(__dirname, '..', 'data', 'uploads');
const SRC = arg('src') || path.join(__dirname, '..', '..', 'tmp', 'hyimg');

const data = require('./corp-seed/houyue');

const now = () => new Date().toISOString().replace('T', ' ').slice(0, 19);
const log = (...a) => console.log(...a);


function copyImages() {
  const dstDir = path.join(UPLOAD, '2026', '12');
  
  if (!fs.existsSync(SRC)) { log('图片：源目录不存在，跳过拷贝（假设已就位）'); return; }
  if (!DRY) fs.mkdirSync(dstDir, { recursive: true });
  let n = 0, skip = 0;
  for (const [to, from] of Object.entries(data.IMAGE_FILES)) {
    const s = path.join(SRC, from);
    const t = path.join(dstDir, to);
    if (!fs.existsSync(s)) { log('  ! 缺图', from); continue; }
    if (fs.existsSync(t) && fs.statSync(t).size === fs.statSync(s).size) { skip++; continue; }
    if (!DRY) fs.copyFileSync(s, t);
    n++;
  }
  log(`图片：拷贝 ${n} · 已存在 ${skip} → ${dstDir}`);
}


function setOption(d, name, value) {
  const v = String(value == null ? '' : value);
  const ex = d.prepare('SELECT 1 FROM options WHERE name=?').get(name);
  if (ex) d.prepare("UPDATE options SET value=?, updated_at=datetime('now') WHERE name=?").run(v, name);
  
  else d.prepare("INSERT INTO options (name,value,autoload,updated_at) VALUES (?,?,0,datetime('now'))").run(name, v);
}


function upsertCat(d, c) {
  const ex = d.prepare("SELECT id FROM metas WHERE type='category' AND slug=?").get(c.slug);
  if (ex) {
    d.prepare('UPDATE metas SET name=?, "order"=?, updated_at=datetime(\'now\') WHERE id=?')
      .run(c.name, c.order, ex.id);
    return ex.id;
  }
  
  const r = d.prepare(`INSERT INTO metas (type,name,name_en,names_i18n,slug_i18n,slug,parent,description,"order",count,created_at,updated_at)
    VALUES ('category',?,?,?,?,?,0,'',?,0,datetime('now'),datetime('now'))`)
    .run(c.name, c.nameEn || '', '', '', c.slug, c.order);
  return Number(r.lastInsertRowid);
}


function firstUserId(d) {
  const u = d.prepare('SELECT id FROM users ORDER BY id LIMIT 1').get();
  return u ? u.id : null;
}

function upsertContent(d, c) {
  const ex = d.prepare('SELECT id FROM contents WHERE type=? AND slug=?').get(c.type, c.slug);
  const base = {
    status: 'publish',
    title: c.title,
    keywords: c.keywords || '',
    excerpt: c.excerpt || '',
    description: c.description || '',
    content: c.body || '',
    words: String(c.body || '').replace(/\s/g, '').length,
    content_format: 'markdown',
    template: '',
    allow_comment: 0,
    published_at: now(),
    updated_at: now(),
    deleted_at: null,
    author_id: c.author_id || firstUserId(d),
  };
  let id;
  if (ex) {
    id = ex.id;
    d.prepare(`UPDATE contents SET status=?, title=?, excerpt=?, description=?, content=?, words=?, keywords=?,
      updated_at=datetime('now') WHERE id=?`)
      .run(base.status, base.title, base.excerpt, base.description, base.content, base.words, base.keywords, id);
  } else {
    const cols = ['type', 'status', 'title', 'slug', 'excerpt', 'description', 'content', 'words', 'keywords',
      'content_format', 'author_id', 'template', '"order"', 'featured', 'allow_comment', 'views', 'password',
      'published_at', 'pub_y', 'pub_m', 'created_at', 'updated_at'];
    const r = d.prepare(`INSERT INTO contents (${cols.join(',')}) VALUES (${cols.map(() => '?').join(',')})`)
      .run(c.type, base.status, base.title, c.slug, base.excerpt, base.description, base.content,
        base.words, base.keywords, base.content_format, base.author_id, '', 0, 0, 0, 0, '',
        base.published_at, 0, 0, base.updated_at, base.updated_at);
    id = Number(r.lastInsertRowid);
  }

  
  d.prepare('DELETE FROM fields WHERE content_id=?').run(id);
  const insF = d.prepare('INSERT INTO fields (content_id,name,value) VALUES (?,?,?)');
  if (c.cover) insF.run(id, 'cover', c.cover);
  for (const [k, v] of Object.entries(c.specs || {})) insF.run(id, 'spec_' + k, String(v));

  
  d.prepare('DELETE FROM relationships WHERE content_id=?').run(id);
  const insR = d.prepare('INSERT INTO relationships (content_id,meta_id,"order") VALUES (?,?,?)');
  (c.catIds || []).forEach((mid, i) => insR.run(id, mid, i + 1));

  return { id, fresh: !ex };
}

function recount(d) {
  for (const m of d.prepare("SELECT id FROM metas WHERE type='category'").all()) {
    const n = d.prepare(`SELECT COUNT(*) n FROM relationships r JOIN contents c ON c.id=r.content_id
      WHERE r.meta_id=? AND c.status='publish' AND c.deleted_at IS NULL`).get(m.id).n;
    d.prepare('UPDATE metas SET count=? WHERE id=?').run(n, m.id);
  }
}


function main() {
  if (!fs.existsSync(DB)) { console.error('找不到库：' + DB); process.exit(2); }
  log(`库：${DB}${DRY ? '（dry-run，不写库）' : ''}`);

  copyImages();

  const d = new DatabaseSync(DB);
  d.exec('PRAGMA busy_timeout = 8000');
  d.exec('BEGIN');
  try {
    
    let no = 0;
    for (const [k, v] of Object.entries(data.OPTIONS)) { setOption(d, 'corp.' + k, v); no++; }
    setOption(d, 'corp.home', JSON.stringify(data.BLOCKS));
    log(`options：${no + 1} 项`);

    
    const catId = {};
    for (const c of data.CATS) catId[c.slug] = upsertCat(d, c);
    log(`分类：${Object.keys(catId).length} 个（${Object.keys(catId).join(' / ')}）`);

    
    const stats = { product: [0, 0], case: [0, 0], doc: [0, 0], job: [0, 0] };
    const put = (type, item) => {
      const r = upsertContent(d, { ...item, type });
      stats[type][r.fresh ? 1 : 0]++;
      return r.id;
    };
    for (const p of data.PRODUCTS) {
      put('product', {
        slug: p.slug, title: p.title, body: p.body, excerpt: p.excerpt,
        description: p.price, cover: p.img, specs: p.specs,
        catIds: (p.cats || []).map(s => catId[s]).filter(Boolean),
      });
    }
    for (const c of data.CASES) put('case', { slug: c.slug, title: c.title, body: c.body, excerpt: c.excerpt, cover: data.IMG + c.img });
    for (const c of data.DOCS) put('doc', { slug: c.slug, title: c.title, body: c.body, excerpt: c.excerpt, cover: c.img ? data.IMG + c.img : '' });
    for (const j of data.JOBS) put('job', { slug: j.slug, title: j.title, body: j.body, excerpt: j.excerpt, description: j.pay, specs: j.specs });

    
    const keep = { product: [], case: [], doc: [], job: [], download: [] };
    for (const p of data.PRODUCTS) keep.product.push(p.slug);
    for (const c of data.CASES) keep.case.push(c.slug);
    for (const c of data.DOCS) keep.doc.push(c.slug);
    for (const j of data.JOBS) keep.job.push(j.slug);
    let retired = 0;
    for (const [type, slugs] of Object.entries(keep)) {
      const rows = d.prepare("SELECT id,slug FROM contents WHERE type=? AND status='publish' AND deleted_at IS NULL").all(type);
      for (const r of rows) {
        if (slugs.includes(r.slug)) continue;
        d.prepare("UPDATE contents SET status='draft', updated_at=datetime('now') WHERE id=?").run(r.id);
        retired++;
      }
    }
    if (retired) log(`退场：${retired} 条旧内容改为草稿`);

    recount(d);
    d.exec('COMMIT');
    log(`内容：产品 新${stats.product[1]}/改${stats.product[0]} · 基地 新${stats.case[1]}/改${stats.case[0]} · 专页 新${stats.doc[1]}/改${stats.doc[0]} · 岗位 新${stats.job[1]}/改${stats.job[0]}`);
  } catch (e) {
    d.exec('ROLLBACK');
    console.error('失败，已回滚：', e && e.message);
    process.exit(1);
  }
  try { d.exec('PRAGMA wal_checkpoint(TRUNCATE)'); } catch (e) {  }
  d.close();
  log('完成。');
}

main();

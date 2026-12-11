'use strict';

const fs = require('fs');
const path = require('path');


const KEEP_DAYS = 30;

const TRASH = '.trash';

function uploadsDir() {
  return process.env.UPLOAD_DIR || path.join(__dirname, '..', 'data', 'uploads');
}

function staticDir() {
  
  return path.join(path.dirname(uploadsDir()), 'static', 'img');
}

function trashDir() {
  return path.join(uploadsDir(), TRASH);
}


function DB() { return require('./db'); }
function W() { return require('./admin-db'); }

function curBlog() {
  try {
    const B = require('./blog-host');
    const id = Number(B.blogId());
    return id || 1;      
  } catch (e) { return 1; }
}


function migrate() {
  const d = W().open();
  const cols = new Set(d.prepare('PRAGMA table_info(attachments)').all().map(c => c.name));
  const add = (name, sql) => {
    if (cols.has(name)) return false;
    d.exec('ALTER TABLE attachments ADD COLUMN ' + sql);
    return true;
  };
  const added = [];
  
  if (add('blog_id', 'blog_id INTEGER NOT NULL DEFAULT 1')) added.push('blog_id');
  if (add('deleted_at', 'deleted_at TEXT')) added.push('deleted_at');
  if (add('note', 'note TEXT')) added.push('note');
  try { d.exec('CREATE INDEX IF NOT EXISTS idx_att_blog ON attachments(blog_id, deleted_at)'); } catch (e) {}
  try { d.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_att_path ON attachments(file_path)'); } catch (e) {}

  
  let fixed = 0;
  try {
    const r = d.prepare(`UPDATE attachments SET file_path = '/uploads/' || file_path
      WHERE file_path NOT LIKE '/%' AND file_path NOT LIKE 'http%'`).run();
    fixed = Number(r.changes) || 0;
  } catch (e) { fixed = 0; }
  if (fixed) added.push('规范化 ' + fixed + ' 条路径');
  return added;
}


function fileOf(url) {
  const u = String(url || '');
  if (!u.startsWith('/uploads/') && !u.startsWith('/static/')) return '';
  if (u.startsWith('/uploads/')) {
    const p = path.join(uploadsDir(), u.slice('/uploads/'.length));
    if (!p.startsWith(uploadsDir() + path.sep)) return '';
    return p;
  }
  
  const base = path.join(path.dirname(uploadsDir()), 'static');
  const p = path.join(base, u.slice('/static/'.length));
  if (!p.startsWith(base + path.sep)) return '';
  return p;
}


function trashPath(id, url) {
  const base = path.basename(fileOf(url) || 'file');
  return path.join(trashDir(), String(id) + '-' + base);
}




function record(url, info) {
  const d = W().open();
  const f = fileOf(url);
  let st = null;
  try { st = fs.statSync(f); } catch (e) {  }
  const o = info || {};
  const row = {
    blog_id: Number(o.blogId || curBlog()) || 1,
    user_id: Number(o.userId || 0) || 0,
    file_path: String(url),
    file_name: String(o.name || path.basename(f || url)),
    file_type: String(o.type || 'image'),
    file_ext: String(o.ext || (path.extname(f || url).slice(1) || '')),
    size: Number(o.size || (st ? st.size : 0)) || 0,
    width: o.width == null ? null : Number(o.width),
    height: o.height == null ? null : Number(o.height),
    md5: o.md5 || null,
    source: String(o.source || 'upload'),
    note: o.note || null,
    created_at: st ? st.mtime.toISOString() : new Date().toISOString(),
  };
  const ex = d.prepare('SELECT id FROM attachments WHERE file_path=?').get(row.file_path);
  if (ex) {
    d.prepare(`UPDATE attachments SET blog_id=?, user_id=?, file_name=?, file_type=?, file_ext=?,
      size=?, width=COALESCE(?,width), height=COALESCE(?,height), md5=COALESCE(?,md5),
      source=?, note=COALESCE(?,note), deleted_at=NULL WHERE id=?`)
      .run(row.blog_id, row.user_id, row.file_name, row.file_type, row.file_ext,
        row.size, row.width, row.height, row.md5, row.source, row.note, ex.id);
    return ex.id;
  }
  const r = d.prepare(`INSERT INTO attachments
    (blog_id, user_id, file_path, file_name, file_type, file_ext, size, width, height, md5, source, note, created_at)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`)
    .run(row.blog_id, row.user_id, row.file_path, row.file_name, row.file_type, row.file_ext,
      row.size, row.width, row.height, row.md5, row.source, row.note, row.created_at);
  return Number(r.lastInsertRowid);
}


function setAlt(url, alt) {
  const idx = require('./admin-db');
  try { idx.setMediaMeta(url, { alt: String(alt || '').slice(0, 300) }); } catch (e) {}
  return true;
}




function list(o) {
  const opt = o || {};
  const bid = Number(opt.blogId || curBlog()) || 1;
  const limit = Math.max(1, Math.min(200000, Number(opt.limit) || 240));
  
  const all = !!opt.all;
  const where = [];
  const args = [];
  if (!all) { where.push('COALESCE(blog_id,1)=?'); args.push(bid); }
  where.push('deleted_at IS NULL');
  if (opt.from === 'site') where.push("source='site'");
  else if (opt.from === 'up') where.push("source<>'site'");

  const d = DB().open();
  let rows = [];
  try {
    rows = d.prepare(`SELECT id, blog_id, user_id, file_path, file_name, file_type, file_ext,
      size, width, height, source, created_at FROM attachments
      WHERE ${where.join(' AND ')} ORDER BY created_at DESC LIMIT ?`).all(...args, limit);
  } catch (e) {
    
    return legacyList(o);
  }

  const idx = (() => { try { return require('./admin-db').mediaIndex(); } catch (e) { return {}; } })();
  const out = [];
  for (const r of rows) {
    const meta = idx[r.file_path] || {};
    
    let exists = true;
    try { fs.statSync(fileOf(r.file_path)); } catch (e) { exists = false; }
    if (!exists && !opt.withMissing) continue;
    out.push({
      id: r.id,
      blogId: Number(r.blog_id) || 1,
      url: r.file_path,
      name: r.file_name,
      size: Number(r.size) || 0,
      mtime: (() => {
        const t = String(r.created_at || '');
        return t.slice(0, 10);
      })(),
      alt: Object.prototype.hasOwnProperty.call(meta, 'alt') ? String(meta.alt) : null,
      original: meta.name || '',
      fromSite: r.source === 'site',
      missing: !exists,
      width: r.width, height: r.height,
    });
  }
  return out;
}


function legacyList(o) {
  try { return require('./admin-db').legacyScan((o && o.limit) || 240); } catch (e) { return []; }
}


function trashList(o) {
  const opt = o || {};
  const bid = Number(opt.blogId || curBlog()) || 1;
  const all = !!opt.all;
  const d = DB().open();
  const where = ['deleted_at IS NOT NULL'];
  const args = [];
  if (!all) { where.push('COALESCE(blog_id,1)=?'); args.push(bid); }
  let rows = [];
  try {
    rows = d.prepare(`SELECT id, blog_id, file_path, file_name, size, source, note, created_at, deleted_at
      FROM attachments WHERE ${where.join(' AND ')} ORDER BY deleted_at DESC LIMIT ?`)
      .all(...args, Math.min(2000, Number(opt.limit) || 500));
  } catch (e) { return []; }
  return rows.map(r => {
    const tp = trashPath(r.id, r.file_path);
    let exists = false;
    try { fs.accessSync(tp); exists = true; } catch (e) { exists = false; }
    return {
      id: r.id, blogId: Number(r.blog_id) || 1, url: r.file_path, name: r.file_name,
      size: Number(r.size) || 0, note: r.note || '', source: r.source,
      createdAt: String(r.created_at || '').slice(0, 10),
      deletedAt: String(r.deleted_at || ''),
      days: Math.max(0, Math.floor((Date.now() - Date.parse(r.deleted_at || 0)) / 86400000)) || 0,
      fileExists: exists,
    };
  });
}

function counts(o) {
  const opt = o || {};
  const bid = Number(opt.blogId || curBlog()) || 1;
  const all = !!opt.all;
  const d = DB().open();
  const out = { live: 0, trash: 0, site: 0, up: 0, noalt: 0, missing: 0, bytes: 0 };
  try {
    const w1 = all ? 'deleted_at IS NULL' : 'deleted_at IS NULL AND COALESCE(blog_id,1)=' + bid;
    const r = d.prepare(`SELECT COUNT(*) n, COALESCE(SUM(size),0) b,
      SUM(CASE WHEN source='site' THEN 1 ELSE 0 END) s
      FROM attachments WHERE ${w1}`).get();
    out.live = Number(r.n) || 0;
    out.bytes = Number(r.b) || 0;
    out.site = Number(r.s) || 0;
    out.up = out.live - out.site;
    const w2 = all ? 'deleted_at IS NOT NULL' : 'deleted_at IS NOT NULL AND COALESCE(blog_id,1)=' + bid;
    out.trash = Number(d.prepare(`SELECT COUNT(*) n FROM attachments WHERE ${w2}`).get().n) || 0;
  } catch (e) {  }
  return out;
}




function moveToTrash(url, o) {
  const opt = o || {};
  const bid = Number(opt.blogId || curBlog()) || 1;
  const d = W().open();
  const row = d.prepare('SELECT * FROM attachments WHERE file_path=?').get(String(url));
  if (!row) {
    
    record(url, { blogId: opt.blogId || bid, note: 'orphan-adopted' });
    return moveToTrash(url, opt);
  }
  if (!opt.force && Number(row.blog_id) !== bid && bid !== 1) {
    return { ok: false, err: '这不是你这个站上传的图，不能在这里删。要用就先用着，它不会消失。' };
  }
  const f = fileOf(url);
  const tp = trashPath(row.id, url);
  try { fs.mkdirSync(trashDir(), { recursive: true }); } catch (e) {}
  let moved = false;
  try { fs.renameSync(f, tp); moved = true; } catch (e) {
    
    try { fs.copyFileSync(f, tp); fs.unlinkSync(f); moved = true; } catch (e2) { moved = false; }
  }
  d.prepare('UPDATE attachments SET deleted_at=? WHERE id=?').run(new Date().toISOString(), row.id);
  return { ok: true, id: row.id, moved, missingFile: !moved };
}


function restore(id, o) {
  const opt = o || {};
  const bid = Number(opt.blogId || curBlog()) || 1;
  const d = W().open();
  const row = d.prepare('SELECT * FROM attachments WHERE id=?').get(Number(id));
  if (!row) return { ok: false, err: '没有这条记录' };
  if (Number(row.blog_id) !== bid && bid !== 1) return { ok: false, err: '不是你这个站的图' };
  const f = fileOf(row.file_path);
  const tp = trashPath(row.id, row.file_path);
  try {
    fs.mkdirSync(path.dirname(f), { recursive: true });
    if (fs.existsSync(tp)) fs.renameSync(tp, f);
  } catch (e) {  }
  d.prepare('UPDATE attachments SET deleted_at=NULL, note=? WHERE id=?').run(null, row.id);
  return { ok: true, id: row.id };
}


function purge(id, o) {
  const opt = o || {};
  const bid = Number(opt.blogId || curBlog()) || 1;
  const d = W().open();
  const row = d.prepare('SELECT * FROM attachments WHERE id=?').get(Number(id));
  if (!row) return { ok: false, err: '没有这条记录' };
  if (Number(row.blog_id) !== bid && bid !== 1) return { ok: false, err: '不是你这个站的图' };
  const tp = trashPath(row.id, row.file_path);
  try { fs.unlinkSync(tp); } catch (e) {}
  
  if (row.deleted_at) { try { fs.unlinkSync(fileOf(row.file_path)); } catch (e) {} }
  d.prepare('DELETE FROM attachments WHERE id=?').run(row.id);
  return { ok: true, id: row.id };
}


function emptyTrash(o) {
  const opt = o || {};
  const list = trashList({ blogId: opt.blogId, all: opt.all, limit: 2000 });
  let n = 0;
  for (const x of list) { if (purge(x.id, { blogId: opt.blogId }).ok) n++; }
  return n;
}


function purgeExpired(days) {
  const dd = Number(days) > 0 ? Number(days) : KEEP_DAYS;
  const cut = new Date(Date.now() - dd * 86400000).toISOString();
  const d = W().open();
  let rows = [];
  try {
    rows = d.prepare('SELECT id, file_path FROM attachments WHERE deleted_at IS NOT NULL AND deleted_at < ?').all(cut);
  } catch (e) { return 0; }
  let n = 0;
  for (const r of rows) {
    try { fs.unlinkSync(trashPath(r.id, r.file_path)); } catch (e) {}
    try { d.prepare('DELETE FROM attachments WHERE id=?').run(r.id); n++; } catch (e) {}
  }
  return n;
}



function walkFiles(root, cb, depth) {
  const d = depth || 0;
  if (d > 6) return;
  let ents;
  try { ents = fs.readdirSync(root, { withFileTypes: true }); } catch (e) { return; }
  for (const e of ents) {
    if (e.name === TRASH) continue;
    const full = path.join(root, e.name);
    if (e.isDirectory()) { walkFiles(full, cb, d + 1); continue; }
    cb(full, e.name);
  }
}

const IMG_RE = /\.(webp|jpe?g|png|gif|avif|svg)$/i;


function backfill(o) {
  const opt = o || {};
  const bid = Number(opt.blogId || 1) || 1;
  const src = opt.source === 'site' ? 'site' : 'upload';
  const root = src === 'site' ? staticDir() : uploadsDir();
  const d = W().open();
  const has = d.prepare('SELECT 1 FROM attachments WHERE file_path=?');
  const idx = (() => { try { return require('./admin-db').mediaIndex(); } catch (e) { return {}; } })();
  const st = { scanned: 0, added: 0, skipped: 0 };
  const list = [];
  walkFiles(root, (full) => {
    if (!IMG_RE.test(full)) return;
    st.scanned++;
    const rel = path.relative(root, full).split(path.sep).join('/');
    const url = (src === 'site' ? '/static/img/' : '/uploads/') + rel;
    if (has.get(url)) { st.skipped++; return; }
    list.push({ full, url });
  });
  if (opt.dry) return { ...st, added: list.length };
  for (const x of list) {
    try {
      const meta = idx[x.url] || {};
      
      record(x.url, {
        blogId: Number(meta.by || bid) || bid,
        source: src,
        note: opt.note || 'backfill',
      });
      st.added++;
    } catch (e) {  }
  }
  return st;
}


function sweepOrphans(o) {
  const opt = o || {};
  const bid = Number(opt.blogId || 1) || 1;
  const st = { scanned: 0, swept: 0 };
  for (const src of ['upload', 'site']) {
    const root = src === 'site' ? staticDir() : uploadsDir();
    if (!fs.existsSync(root)) continue;
    const d = W().open();
    const has = d.prepare('SELECT 1 FROM attachments WHERE file_path=?');
    walkFiles(root, (full) => {
      if (!IMG_RE.test(full)) return;
      st.scanned++;
      const rel = path.relative(root, full).split(path.sep).join('/');
      const url = (src === 'site' ? '/static/img/' : '/uploads/') + rel;
      if (has.get(url)) return;          
      try {
        const id = record(url, { blogId: bid, source: src, note: 'orphan-sweep' });
        const tp = trashPath(id, url);
        fs.mkdirSync(trashDir(), { recursive: true });
        try { fs.renameSync(full, tp); } catch (e) {
          try { fs.copyFileSync(full, tp); fs.unlinkSync(full); } catch (e2) {}
        }
        
        d.prepare('UPDATE attachments SET deleted_at=? WHERE id=?').run(new Date().toISOString(), id);
        st.swept++;
      } catch (e) {  }
    });
  }
  return st;
}

module.exports = {
  KEEP_DAYS, TRASH, uploadsDir, staticDir, trashDir, fileOf, trashPath,
  migrate, record, setAlt, list, trashList, counts,
  moveToTrash, restore, purge, emptyTrash, purgeExpired,
  backfill, sweepOrphans,
};

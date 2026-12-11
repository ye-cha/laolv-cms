'use strict';
/* ============================================================================
   媒体库的唯一真源（2026-12-08 老吕：「全部的媒体都要分开。媒体还要有数据库
   记录制度，如果数据库没有记录的，就自动清除。但要有回收站功能，定期清除。」）
   ----------------------------------------------------------------------------
   ★ 改造前是什么样（必须先说清，否则会以为是"新增"而不是"换掉"）：
     · `attachments` 表**存在但 0 行**，是个死表，谁也没写过它。
     · 媒体列表实际是 **扫目录**（`data/uploads/**`）＋ 一个 JSON 索引
       `uploads/_index.json`，索引里只记了 `by`（上传者）和 `alt`。
     · 后果一：43 上 97 个文件，索引只记了 3 个 → 其余 94 张"没有归属"，
       主站看得到、租户看不到，谁也说不清该归谁。**分不开**。
     · 后果二：目录里有、索引里没有的文件**永远清理不掉**（没有任何地方
       知道它存不存在），磁盘只会越来越满。
     · 后果三：删除是 `fs.unlinkSync` 直接抹掉，删错了没有后悔药。

   ★ 现在：`attachments` 表是真源。规则三条：
     1. **每个文件必须有一行**。上传时写、补录时写；没有行 = 孤儿。
     2. **归属写在 `blog_id`**。列表、删除、回收站全部按它过滤。
     3. **删除不真删**：`deleted_at` 打时间戳 + 文件移到 `uploads/.trash/`。
        回收站保留 `KEEP_DAYS` 天，之后由 `purgeExpired()` 真删。

   ★ 为什么"孤儿"不是直接删而是先进回收站：孤儿判定可能出错
     （比如迁移脚本跑到一半、或者有人手工挪过文件）。直接删是没有后悔药的
     操作；进回收站最多浪费 30 天磁盘，但能捞回来。老吕要"自动清除"，
     要的是磁盘不涨，不是"文件消失得干脆"。
   ========================================================================== */
const fs = require('fs');
const path = require('path');

/** 回收站保留天数（超过就真删） */
const KEEP_DAYS = 30;
/** 回收站目录名（放在 uploads 下面，因为那是唯一可写的挂载点） */
const TRASH = '.trash';

function uploadsDir() {
  return process.env.UPLOAD_DIR || path.join(__dirname, '..', 'data', 'uploads');
}

function staticDir() {
  /* 源站导入的图在 uploads 的兄弟目录 data/static/img（URL 前缀 /static/img/）。
     它们**不改路径**：正文里是写死的 URL，挪一个就破一片。 */
  return path.join(path.dirname(uploadsDir()), 'static', 'img');
}

function trashDir() {
  return path.join(uploadsDir(), TRASH);
}

/* ── 库句柄 ────────────────────────────────────────────────────────────────
   ★ 读用 lib/db（只读句柄，带连接池与缓存），写用 lib/admin-db（可写句柄）。
     这是这个项目的既定分工，不在这里另开一个连接 —— 多开一个连接会让
     WAL 下的写锁更难判，而且 admin-db 已经有 busy_timeout。 */
function DB() { return require('./db'); }
function W() { return require('./admin-db'); }

function curBlog() {
  try {
    const B = require('./blog-host');
    const id = Number(B.blogId());
    return id || 1;      // 0 = 聚合页，按主站处理（同 admin-db 的口径）
  } catch (e) { return 1; }
}

/** 建列 + 索引。幂等：跑几次都一样。 */
function migrate() {
  const d = W().open();
  const cols = new Set(d.prepare('PRAGMA table_info(attachments)').all().map(c => c.name));
  const add = (name, sql) => {
    if (cols.has(name)) return false;
    d.exec('ALTER TABLE attachments ADD COLUMN ' + sql);
    return true;
  };
  const added = [];
  /* ★ blog_id 的默认值必须是 1（主站）：存量行都归主站。
     不能给 NULL —— `WHERE blog_id=?` 会漏掉所有旧行，媒体库一夜变空。 */
  if (add('blog_id', 'blog_id INTEGER NOT NULL DEFAULT 1')) added.push('blog_id');
  if (add('deleted_at', 'deleted_at TEXT')) added.push('deleted_at');
  if (add('note', 'note TEXT')) added.push('note');
  try { d.exec('CREATE INDEX IF NOT EXISTS idx_att_blog ON attachments(blog_id, deleted_at)'); } catch (e) {}
  try { d.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_att_path ON attachments(file_path)'); } catch (e) {}

  /* ★ 规范化历史行的 file_path（2026-12-08）
     ------------------------------------------------------------------
     101（后月）那台的老上传器写的是**相对路径** `2026/09/x.webp`，
     没有 `/uploads/` 前缀；而本模块全按 URL（`/uploads/...`）处理。
     不统一的话，这 7 行会变成"fileOf() 返回空 → stat 失败 → 列表里消失"，
     表现是"库里明明有 7 条，媒体库却少 7 张"。

     ★ 只改不以 `/` 开头、也不是 http 开头的行；已经是 URL 的一个字不动。
       重复跑是安全的（第一次改完就都带 `/` 了）。 */
  let fixed = 0;
  try {
    const r = d.prepare(`UPDATE attachments SET file_path = '/uploads/' || file_path
      WHERE file_path NOT LIKE '/%' AND file_path NOT LIKE 'http%'`).run();
    fixed = Number(r.changes) || 0;
  } catch (e) { fixed = 0; }
  if (fixed) added.push('规范化 ' + fixed + ' 条路径');
  return added;
}

/** 把 URL 还原成绝对路径；不认识的（外部链接）返回 '' */
function fileOf(url) {
  const u = String(url || '');
  if (!u.startsWith('/uploads/') && !u.startsWith('/static/')) return '';
  if (u.startsWith('/uploads/')) {
    const p = path.join(uploadsDir(), u.slice('/uploads/'.length));
    if (!p.startsWith(uploadsDir() + path.sep)) return '';
    return p;
  }
  /* /static/img/x → data/static/img/x */
  const base = path.join(path.dirname(uploadsDir()), 'static');
  const p = path.join(base, u.slice('/static/'.length));
  if (!p.startsWith(base + path.sep)) return '';
  return p;
}

/** URL 对应的回收站路径（用行 id 前缀，避免同名覆盖） */
function trashPath(id, url) {
  const base = path.basename(fileOf(url) || 'file');
  return path.join(trashDir(), String(id) + '-' + base);
}

/* ── 写 ─────────────────────────────────────────────────────────────────── */

/**
 * 记一笔上传。同 URL 重复上传（内容相同、URL 不同不会重）就更新。
 * @returns {number} 行 id
 */
function record(url, info) {
  const d = W().open();
  const f = fileOf(url);
  let st = null;
  try { st = fs.statSync(f); } catch (e) { /* 文件还没落盘也允许记账 */ }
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

/** 改 alt（沿用 `_index.json` 的字段名，前端不用动） */
function setAlt(url, alt) {
  const idx = require('./admin-db');
  try { idx.setMediaMeta(url, { alt: String(alt || '').slice(0, 300) }); } catch (e) {}
  return true;
}

/* ── 读 ─────────────────────────────────────────────────────────────────── */

/**
 * 列表。按 blog_id 隔离，排除回收站。
 * @param {object} o { limit, blogId, from:'site'|'up', withMissing }
 */
function list(o) {
  const opt = o || {};
  const bid = Number(opt.blogId || curBlog()) || 1;
  const limit = Math.max(1, Math.min(200000, Number(opt.limit) || 240));
  /* ★ 主站（1）看得到全部吗？——**不**。老吕这次的要求是"全部的媒体都要分开"，
     上一版为了让主站看到 5482 张无归属老图而放开（`bid===1 || ...`），
     那正是"分不开"的来源。迁移时已把存量全部补录为 blog_id=1，
     所以主站看自己的那批，一张不少；别的租户的图主站虽然"看不见"，
     但**文件还在、前台照常显示** —— 看不见 ≠ 失效。
     ★ 需要总览时用 `?all=1`（平台超管），不是默认行为。 */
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
    /* 表还没建列（迁移没跑）→ 退回旧行为，绝不让媒体库整页 500 */
    return legacyList(o);
  }

  const idx = (() => { try { return require('./admin-db').mediaIndex(); } catch (e) { return {}; } })();
  const out = [];
  for (const r of rows) {
    const meta = idx[r.file_path] || {};
    /* 文件被手工删掉时也要列出来（标 missing），否则"库里说有、盘上没有"
       这件事永远没人发现。 */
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

/** 迁移没跑时的降级：老逻辑（扫目录）。只在极端情况用到，保证不白屏。
 *  ★ 必须调 legacyScan 而不是 listMedia —— 后者就是本函数的调用方，
 *    调它立刻无限递归（栈溢出比白屏更难查）。 */
function legacyList(o) {
  try { return require('./admin-db').legacyScan((o && o.limit) || 240); } catch (e) { return []; }
}

/** 回收站列表 */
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
  } catch (e) { /* 未迁移 */ }
  return out;
}

/* ── 删除 / 恢复 / 彻底删 ──────────────────────────────────────────────── */

/**
 * 移入回收站（不真删）
 * @returns {{ok:boolean, id?:number, err?:string}}
 */
function moveToTrash(url, o) {
  const opt = o || {};
  const bid = Number(opt.blogId || curBlog()) || 1;
  const d = W().open();
  const row = d.prepare('SELECT * FROM attachments WHERE file_path=?').get(String(url));
  if (!row) {
    /* ★ 库里没有这条 —— 可能是老文件（迁移漏了）或手工塞进来的。
       不拒绝、不静默：补一行再移回收站，这样"删掉的东西还能找回来"始终成立。
       ★ 用 return 而不是 `return f() || {ok:true}` —— 后者在 f() 返回
         `{ok:false,err:...}` 时会把错误对象当成成功值传出去（对象恒真）。
         这类"|| 兜底吞掉失败"的写法在这个项目里出过事。 */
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
    /* 跨设备 / 权限问题 → 退回 copy+unlink */
    try { fs.copyFileSync(f, tp); fs.unlinkSync(f); moved = true; } catch (e2) { moved = false; }
  }
  d.prepare('UPDATE attachments SET deleted_at=? WHERE id=?').run(new Date().toISOString(), row.id);
  return { ok: true, id: row.id, moved, missingFile: !moved };
}

/** 从回收站恢复 */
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
  } catch (e) { /* 文件没了也能恢复记录 —— 列表会标 missing，人自己判断 */ }
  d.prepare('UPDATE attachments SET deleted_at=NULL, note=? WHERE id=?').run(null, row.id);
  return { ok: true, id: row.id };
}

/** 彻底删除（不可恢复） */
function purge(id, o) {
  const opt = o || {};
  const bid = Number(opt.blogId || curBlog()) || 1;
  const d = W().open();
  const row = d.prepare('SELECT * FROM attachments WHERE id=?').get(Number(id));
  if (!row) return { ok: false, err: '没有这条记录' };
  if (Number(row.blog_id) !== bid && bid !== 1) return { ok: false, err: '不是你这个站的图' };
  const tp = trashPath(row.id, row.file_path);
  try { fs.unlinkSync(tp); } catch (e) {}
  /* 原位置也抹一下：恢复过又来的记录，避免留下两份 */
  if (row.deleted_at) { try { fs.unlinkSync(fileOf(row.file_path)); } catch (e) {} }
  d.prepare('DELETE FROM attachments WHERE id=?').run(row.id);
  return { ok: true, id: row.id };
}

/** 清空回收站（按站或全站） */
function emptyTrash(o) {
  const opt = o || {};
  const list = trashList({ blogId: opt.blogId, all: opt.all, limit: 2000 });
  let n = 0;
  for (const x of list) { if (purge(x.id, { blogId: opt.blogId }).ok) n++; }
  return n;
}

/** 真删超过 KEEP_DAYS 天的回收站记录（定时任务调） */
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

/* ── 补录与孤儿清扫 ────────────────────────────────────────────────────── */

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

/**
 * 把目录里已有、但库里没记录的文件补录进来。
 * ★ 迁移与"体检"共用这一个函数：迁移时全补，之后它就是"把外部塞进来的
 *   文件收进制度里"。反复跑是安全的（已存在就跳过）。
 * @param {object} o { blogId, source:'upload'|'site', dry }
 * @returns {{scanned:number, added:number, skipped:number}}
 */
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
      /* ★ 归属优先取 `_index.json` 里记的 by（那是当年真实的上传者）；
         没有就归主站 1 —— 绝不猜成"当前跑脚本的人"。 */
      record(x.url, {
        blogId: Number(meta.by || bid) || bid,
        source: src,
        note: opt.note || 'backfill',
      });
      st.added++;
    } catch (e) { /* 单条失败不影响整批 */ }
  }
  return st;
}

/**
 * 孤儿清扫：目录里有、库里**没有记录**的文件 → 补一条 deleted_at=now 的行 + 移回收站。
 * ★ 这是老吕要的"数据库没有记录的，就自动清除"。但走回收站，不直接 unlink。
 * ★ 只在源目录（uploads / static/img）里扫，不碰 .trash。
 * @returns {{scanned:number, swept:number}}
 */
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
      if (has.get(url)) return;          // 有记录 = 不是孤儿
      try {
        const id = record(url, { blogId: bid, source: src, note: 'orphan-sweep' });
        const tp = trashPath(id, url);
        fs.mkdirSync(trashDir(), { recursive: true });
        try { fs.renameSync(full, tp); } catch (e) {
          try { fs.copyFileSync(full, tp); fs.unlinkSync(full); } catch (e2) {}
        }
        /* ★ 顺序关键：**先记账再移文件**。反过来的话，中途崩了会留下
           "文件已进回收站、库里没记录"的孤儿 —— 谁也说不清它是什么。 */
        d.prepare('UPDATE attachments SET deleted_at=? WHERE id=?').run(new Date().toISOString(), id);
        st.swept++;
      } catch (e) { /* 单条失败继续 */ }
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

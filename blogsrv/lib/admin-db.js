'use strict';
/* 内容类型白名单，唯一真源。
   ★ 2026-12-02：原来 createContent / admin-api / 前端 payload 各写一份，
     三份都不一样（两份漏 download 与 doc）。结果：后台点「新增下载」，
     存进去是 post —— 列表按 type 过滤就查不到，看着像"没保存"。
     加类型只改这里（lib/corp.js 的 TYPES 与它保持一致，闸门会比对）。 */
const CONTENT_TYPES = ['page', 'post', 'product', 'case', 'job', 'download', 'doc'];

const path = require('path');
const fs = require('fs');
const { DatabaseSync } = require('node:sqlite');
const TAG = require('./tag-slug');
const TIME = require('./time');        // 库里 UTC → 显示北京时间（唯一真源）

const DB_FILE = process.env.CONTENT_DB || path.join(__dirname, '..', 'data', 'content.db');

/* ── 博客作用域（2026-12-04 老吕第 3 条：博主后台）─────────────────────────
 * 这个文件是**第二条读路径**：前台走 `db.js`（30 处查询都拼了 PUB），
 * 后台上架/改/删走这里，而这里原来一条 blog_id 条件都没有。
 *
 * 后果不是"显示不全"，是**博主能把主站和别人的文章改掉、删掉**：
 *   · 列表页显示全站 143 篇（他只有 3 篇）
 *   · 手改地址栏 `/admin/posts/<主站文章 id>` 就能打开别人的编辑器
 *   · 新建的文章 blog_id 默认 1 → 存进主站，他自己前台一篇都看不到
 *
 * ★ 口径必须与 db.js **完全一致**，所以条件不在这里重写，直接借它的
 *   `blogCond()` / `metaCond()`。两处各写一份，收紧一条规则时必然漏一处，
 *   而漏的那一处永远是后台（没人拿它当"用户能看到的界面"去验）。
 * ★ 用参数化而不是拼字符串：这里全是写操作，拼串迟早拼出注入。
 */
function curBlog() {
  try {
    const B = require('./blog-host');
    const id = Number(B.blogId());
    /* 0 = 聚合页（blog.chake.org）。聚合页没有后台，真进来了按主站处理，
       宁可多看到自己的，也不要把条件写成 `blog_id=0`（那是查不到任何东西）。 */
    return id || 1;
  } catch (e) { return 1; }
}

/* ── 发文通知（2026-12-12，P1-7）───────────────────────────────────────────
 * 文章**真正对外可见**的那一刻给订阅者入队一封通知。
 *
 * ★ 只入队、不发信。SMTP 一封 1–3 秒、300 个订户要十几分钟 ——
 *   在保存文章的这个请求里发，后台点"发布"会转圈转到超时，
 *   而用户会以为"没保存成功"，再点一次。发信在 lib/subscribe.js 的后台循环里。
 * ★ 用 `cur.status !== 'publish'` 判定"刚从非发布变成发布"，不只看 published_at：
 *   一篇文章 发布 → 撤回 → 再发布，published_at 已经存在但确实是一次新的对外发布。
 *   （同一篇对同一个人只发一次这件事由 mail_queue 的唯一索引兜底，不靠这里判。）
 * ★ 任何异常都吞掉并记日志：订阅通知是**附加功能**，
 *   它不许让"保存文章"这个主流程失败。 */
function notifyPublished(id, blogId) {
  try {
    const S = require('./subscribe');
    /* 不判 enabled()（理由见 subscribe.js 的 notifyPost）：入队与发信是两件事 */
    const d = open();
    const it = d.prepare('SELECT id,title,slug,excerpt FROM contents WHERE id=?').get(Number(id));
    if (!it || !it.slug) return;
    S.notifyPost(blogId || curBlog(), it, { origin: siteOrigin() });
  } catch (e) {
    console.error('[subscribe] 发文通知入队失败：', e && e.message);
  }
}

/** 通知邮件里的链接必须是**这个博客自己的域名**（一个程序服务几十个站）。 */
function siteOrigin() {
  try {
    const o = require('./blog-host').currentOrigin();
    if (o) return o;
  } catch (e) { /* 没有 ALS 上下文（脚本/定时任务） */ }
  return (process.env.PUBLIC_ORIGIN || '').replace(/\/+$/, '');
}

/** contents 的隔离条件片段（形如 ` AND c.blog_id=?`），args 由调用方按序 push */
function cCond(alias) {
  const p = alias ? alias + '.' : '';
  return ` AND COALESCE(${p}blog_id,1) = ?`;
}

/** metas 的隔离条件（共享目录 blog_id=0 + 自己的） */
function mCond(alias) {
  const p = alias ? alias + '.' : '';
  return ` AND (COALESCE(${p}blog_id,1) = ? OR COALESCE(${p}blog_id,0) = 0)`;
}

let db = null;

function open() {
  if (db) return db;
  db = new DatabaseSync(DB_FILE);
  db.exec('PRAGMA busy_timeout = 5000');
  return db;
}

const now = () => new Date().toISOString().replace('T', ' ').slice(0, 19);

/**
 * 生成 URL 用的 slug（2026-12-05 改）。
 *
 * ★★ 只允许 ASCII。原来这个函数**明确保留中日韩字符**：
 *    `.replace(/[^\w\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af-]+/g, '-')`
 *    于是标题「测试茶小二的功能：让茶小二给我写一篇文章。」自动生成了
 *    slug = 22 个汉字，线上地址变成
 *      /%E6%B5%8B%E8%AF%95%E8%8C%B6%E5%B0%8F%E4%BA%8C%E7%9A%84...%87%E7%AB%A0.html
 *    老吕：「不能出现这样的链接，要么是ID，要么是slug（用户填入）。」
 *
 * 现在的口径：
 *   · 标题里有拉丁字母/数字（英文标题、或「iPhone 15 评测」）→ 只取 ASCII 部分，
 *     得到 `iphone-15`。这是对的：**URL 只承载可读的 ASCII**，中文留在标题里。
 *   · 标题全是中文 → 返回空串 → 调用方回落到 `p<id>`（见 createContent）。
 *
 * 为什么不用拼音：需要一张几万字的拼音表（或第三方依赖），而本项目的
 * node_modules 只有 sqlite 相关。为了 URL 好看引入一个词库不划算，
 * 而且多音字（"陈" chén / "曾" céng）会让 slug 时对时错 —— 比 ID 更难解释。
 */
function slugify(s) {
  return String(s || '')
    .normalize('NFKC')          // 全角字母数字 → 半角（ＡＢＣ → ABC）
    .trim()
    .toLowerCase()
    .replace(/['"’‘“”`´·]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 120)
    .replace(/-+$/, '');        // 截断后可能留一个尾巴 `-`
}

function metaSlug(s) {
  return TAG.slug(s) || slugify(s) || '';
}


function listContent(q = {}) {
  const d = open();
  const type = q.type === 'page' ? 'page' : 'post';
  const per = Math.min(100, Math.max(5, Number(q.perPage) || 20));
  const page = Math.max(1, Number(q.page) || 1);
  const where = ["c.type = ?"];
  const args = [type];
  /* ★ 博客隔离（2026-12-04）：后台列表必须只看自己那一份。
     条件放在**最前面**，与 type 同级 —— 后面那些 if 都是"筛得更细"，
     隔离是"根本不能越过的边界"，混在筛选里容易在某个分支被短路掉。 */
  where.push('COALESCE(c.blog_id,1) = ?');
  const bid = curBlog();
  args.push(bid);

  if (q.status && q.status !== 'all') { where.push('c.status = ?'); args.push(q.status); }
  else where.push("c.status <> 'trash'");

  if (q.kw) {
    where.push('(c.title LIKE ? OR c.slug LIKE ? OR c.content LIKE ?)');
    const k = '%' + q.kw + '%';
    args.push(k, k, k);
  }
  if (q.cat) {
    where.push('EXISTS (SELECT 1 FROM relationships r WHERE r.content_id=c.id AND r.meta_id=?)');
    args.push(Number(q.cat));
  }
  const W = where.join(' AND ');

  const total = d.prepare(`SELECT COUNT(*) n FROM contents c WHERE ${W}`).get(...args).n;
  const rows = d.prepare(
    `SELECT c.id, c.title, c.slug, c.status, c.type, c.created_at, c.updated_at,
            c.published_at, c.views, c.excerpt, c.words,
            (SELECT GROUP_CONCAT(m.name, '、') FROM relationships r JOIN metas m ON m.id=r.meta_id
              WHERE r.content_id=c.id AND m.type='category') AS cats,
            (SELECT GROUP_CONCAT(m.name, '、') FROM relationships r JOIN metas m ON m.id=r.meta_id
              WHERE r.content_id=c.id AND m.type='tag') AS tags,
            (SELECT COUNT(*) FROM poly_contents p WHERE p.group_id=c.id AND p.status='publish') AS langs
       FROM contents c WHERE ${W}
      ORDER BY COALESCE(c.published_at, c.created_at) DESC, c.id DESC
      LIMIT ? OFFSET ?`
  ).all(...args, per, (page - 1) * per);

  return { rows, total, page, per, pages: Math.max(1, Math.ceil(total / per)) };
}

function counts(type = 'post') {
  const d = open();
  /* ★ 隔离：不隔离的话，博主在「文章」页顶上的「全部/已发布/草稿」会显示
     主站 143 篇的数字，而列表只有他自己的 3 条 —— 数字和列表对不上，
     人会以为是分页坏了，然后去翻根本不存在的第 5 页。 */
  const r = d.prepare(
    `SELECT status, COUNT(*) n FROM contents WHERE type=? AND COALESCE(blog_id,1)=? GROUP BY status`
  ).all(type, curBlog());
  const o = { all: 0, publish: 0, draft: 0, private: 0, trash: 0 };
  for (const x of r) o[x.status] = x.n;
  o.all = r.filter(x => x.status !== 'trash').reduce((a, x) => a + x.n, 0);
  return o;
}


function getContent(id) {
  const d = open();
  /* ★ 隔离（2026-12-04）：这是"手改地址栏就能改别人的文章"那个口子。
     `AND blog_id=?` 之后，别人的 id 直接返回 null → 页面走 404，
     不需要在上层再加一次权限判断（多一层判断就多一处会忘）。 */
  const c = d.prepare('SELECT * FROM contents WHERE id=? AND COALESCE(blog_id,1)=?')
    .get(Number(id), curBlog());
  if (!c) return null;
  const metas = d.prepare(
    `SELECT m.id, m.name, m.type, m.slug FROM relationships r JOIN metas m ON m.id=r.meta_id
      WHERE r.content_id=? ORDER BY m.type, r."order"`
  ).all(c.id);
  const tr = d.prepare(
    `SELECT id, lang, title, slug, excerpt, content, status, manual_override
       FROM poly_contents WHERE group_id=? ORDER BY lang`
  ).all(c.id);
  return { ...c, cats: metas.filter(m => m.type === 'category'), tags: metas.filter(m => m.type === 'tag'), translations: tr };
}

function createContent(f) {
  const d = open();
  const t = now();
  /* ★ slug 可能是空串（2026-12-05）：标题全中文时 slugify() 给不出 ASCII。
     空串不能直接落库 —— 前台的 `/xxx.html` 会变成 `/.html`，多条文章还会撞在一起
     （slug 不是唯一索引，`findBySlug` 取第一条 → 打哪篇看运气）。
     所以先插进去拿到 id，再回填 `p<id>`。同步 SQLite 单线程，中间没有可观测的窗口。 */
  const slug = f.slug || slugify(f.title) || '';
  const status = f.status || 'draft';
  const publishedAt = status === 'publish' ? t : null;
  const y = publishedAt ? Number(publishedAt.slice(0, 4)) : null;
  const m = publishedAt ? Number(publishedAt.slice(5, 7)) : null;
  const body = f.content || '';

  const r = d.prepare(
    `INSERT INTO contents
      (type, status, title, slug, excerpt, description, keywords, content, words,
       content_format, author_id, template, "order", featured, allow_comment,
       views, password, published_at, pub_y, pub_m, created_at, updated_at, blog_id)
     VALUES (?,?,?,?,?,?,?,?,?,'markdown',?,'',0,0,1,0,'',?,?,?,?,?,?)`
  ).run(
    /* ★ 2026-12-02：原来写死 `page ? 'page' : 'post'`，企业站的
       product / case / job 一律被存成 post —— 存进去了、列表却没有，
       因为列表按 type 过滤。改成白名单，认得出就照用，认不出才回落 post。 */
    (CONTENT_TYPES.includes(f.type) ? f.type : 'post'), status,
    f.title || '(无标题)', slug, f.excerpt || '', f.description || '', f.keywords || '',
    body, countWords(body),
    f.author_id || 1,
    publishedAt, y, m, t, t,
    /* ★ 新文章的 blog_id 必须**显式写**（2026-12-04）。
       原来不写，靠列默认值 1 → 博主发的每一篇都存进主站：
       他自己前台一篇都看不到（前台按 blog_id 过滤），
       而主站管理员那边会莫名其妙多出别人的文章。 */
    curBlog()
  );
  const id = Number(r.lastInsertRowid);
  if (!slug) d.prepare('UPDATE contents SET slug=? WHERE id=?').run('p' + id, id);
  /* 新建即发布（"写好了直接发"是最常见的路径）—— 立刻入队通知 */
  if (status === 'publish') notifyPublished(id, curBlog());
  return id;
}

function countWords(s) {
  const txt = String(s || '').replace(/```[\s\S]*?```/g, ' ');
  const han = (txt.match(/[\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af]/g) || []).length;
  const latin = (txt.match(/[A-Za-z0-9][A-Za-z0-9'’-]*/g) || []).length;
  return han + latin;
}

function updateContent(id, f) {
  const d = open();
  const bid = curBlog();
  /* ★ 归属先校验（2026-12-04）：读不到 = 不是本博客的 → 直接 false。
     下层的 UPDATE 也带同样条件（双保险）—— 这里的 SELECT 与 UPDATE 之间
     理论上没有竞态（同步 SQLite、单线程），但两条都带上成本为零。 */
  const cur = d.prepare('SELECT status, published_at, pub_y, pub_m FROM contents WHERE id=? AND COALESCE(blog_id,1)=?')
    .get(Number(id), bid);
  if (!cur) return false;
  const t = now();
  const sets = [];
  const args = [];
  for (const k of ['title', 'slug', 'excerpt', 'content', 'keywords', 'description', 'status', 'featured', 'order']) {
    if (f[k] === undefined) continue;
    sets.push(`${k}=?`); args.push(f[k]);
  }
  if (f.content !== undefined) { sets.push('words=?'); args.push(countWords(f.content)); }
  if (f.status === 'publish' && !cur.published_at) {
    sets.push('published_at=?', 'pub_y=?', 'pub_m=?');
    args.push(t, Number(t.slice(0, 4)), Number(t.slice(5, 7)));
  }
  sets.push('updated_at=?'); args.push(t);
  d.prepare(`UPDATE contents SET ${sets.join(', ')} WHERE id=? AND COALESCE(blog_id,1)=?`)
    .run(...args, Number(id), bid);
  /* ★ 只在**从非发布变成发布**时入队（撤回再发布也算一次新的对外发布）。
     改个错字、调个分类都不会触发 —— 否则订阅者会为一篇文章收到五封信。 */
  if (f.status === 'publish' && cur.status !== 'publish') notifyPublished(Number(id), bid);
  return true;
}

function setStatus(id, status) {
  return updateContent(id, { status });
}

/**
 * 彻底删除（不进回收站）。
 * ★ 2026-12-04 加归属校验：不带的话，博主删掉一个 id 就能把主站文章
 *   连同它的分类关联、多语言版本一起抹掉 —— 而且 `DELETE` 不会报错，
 *   主站那边只会发现"文章不见了"。这是本轮最危险的一处。
 */
function deleteContent(id) {
  const d = open();
  const n = Number(id);
  const own = d.prepare('SELECT id FROM contents WHERE id=? AND COALESCE(blog_id,1)=?').get(n, curBlog());
  if (!own) return false;
  d.prepare('DELETE FROM relationships WHERE content_id=?').run(n);
  d.prepare('DELETE FROM poly_contents WHERE group_id=?').run(n);
  d.prepare('DELETE FROM contents WHERE id=? AND COALESCE(blog_id,1)=?').run(n, curBlog());
  return true;
}


function setMetas(contentId, catIds = [], tagIds = []) {
  const d = open();
  const cid = Number(contentId);
  /* ★ 归属校验（2026-12-04）：关系表没有 blog_id，给它挂分类 = 间接改别人的文章。 */
  const own = d.prepare('SELECT id FROM contents WHERE id=? AND COALESCE(blog_id,1)=?').get(cid, curBlog());
  if (!own) return false;
  /* ★ 分类/标签本身也要校验（2026-12-04）：关系表归属自己的文章还不够 ——
     前端传上来的 meta id 是**表单值**，手改一个数字就等于把自己的文章
     挂到主站的分类下。后果不是"看到别人的文章"，而是**对方的分类页
     永远点不进去**（metaById 按 blog 过滤查不到），变成一条谁也看不懂的脏关系。
     规则与 `metaCond` 完全一致：自己的目录 + 共享目录（blog_id=0）。 */
  const okMeta = d.prepare('SELECT id FROM metas WHERE id=? AND (COALESCE(blog_id,1)=? OR COALESCE(blog_id,0)=0)');
  d.prepare("DELETE FROM relationships WHERE content_id=?").run(cid);
  let o = 0;
  const ins = d.prepare('INSERT INTO relationships (content_id, meta_id, "order") VALUES (?,?,?)');
  for (const mid of [...catIds, ...tagIds]) {
    if (!mid) continue;
    if (!okMeta.get(Number(mid), curBlog())) continue;
    ins.run(cid, Number(mid), ++o);
  }
}

/**
 * 写产品参数（企业站）。
 * ★ 存进 content.db 的 fields 表，name 用 `spec_` 前缀 —— 与 lib/corp.js 的
 *   hydrate() 读法必须一致，否则"后台填了、前台不显示"。
 * ★ 传入 sp（对象，顺序 = 显示顺序）：
 *      { '规格': '357g', '压法': '石磨压制' }
 *   空值会被删掉（不是写成空串），这样前台就不会出现只剩冒号的空行。
 * ★ 只碰 spec_* 前缀，不碰 cover/template 这类别的 field。
 */
function setSpecs(contentId, sp) {
  const d = open();
  const cid = Number(contentId);
  d.prepare("DELETE FROM fields WHERE content_id=? AND name LIKE 'spec_%'").run(cid);
  const ins = d.prepare('INSERT INTO fields (content_id, name, value) VALUES (?,?,?)');
  for (const [k, v] of Object.entries(sp || {})) {
    const key = String(k || '').trim();
    const val = String(v == null ? '' : v).trim();
    if (!key || !val) continue;
    ins.run(cid, 'spec_' + key, val);
  }
  /* ★ 双写（2026-12-03）：写完 fields 立刻同步一份到 content_values。
     读路径此时仍是老表（CONTENT_V2 未开），所以这一步只"多写一份"，不改行为。 */
  syncValues(cid);
}

/**
 * 双写：把一条内容的 fields 全量同步到 content_values（2026-12-03 · B3）
 *
 * ★★ 为什么在这里做，而不是在每个写入点各写一遍：
 *     `fields` 的写入有两个地方（admin-db.setSpecs、admin-api 的批量导入），
 *     各自写一遍必然不一致。这个函数读**已经写好的** fields 行再同步过去，
 *     所以不管谁写的、怎么写，同步结果都一样 —— 只有一份实现。
 *
 * ★ 只读 fields 不读入参：入参有三四种形状（spec 对象、cover 字符串、
 *   批量导入的整包），读库最稳。而且它天然幂等：同一份 fields 同步几次结果一样。
 *
 * ★ 失败不抛出：双写期读路径还在老表，同步失败不能影响"保存成功"。
 *   但要记日志 —— 否则迁移那天才发现新表是空的。
 */
function syncValues(contentId) {
  const cid = Number(contentId) || 0;
  if (!cid) return { ok: false, n: 0 };
  let CM;
  try { CM = require('./content-model'); } catch (e) { return { ok: false, n: 0 }; }
  try {
    CM.ensureSchema();
    const d = open();
    const type = (d.prepare('SELECT type FROM contents WHERE id=?').get(cid) || {}).type || '';
    const model = type ? CM.getModel(type) : null;
    const schema = model ? model.schema : [];
    const rows = d.prepare('SELECT name,value FROM fields WHERE content_id=?').all(cid);
    const vals = {};
    for (const r of rows) {
      const k = String(r.name || '').trim();
      const v = String(r.value == null ? '' : r.value);
      if (k && v) vals[k] = v;
    }
    const r2 = CM.saveValues(cid, schema, vals);
    return { ok: !!r2.ok, n: Object.keys(vals).length };
  } catch (e) {
    console.error('[admin-db] 双写 content_values 失败 cid=' + cid + '：' + (e && e.message));
    return { ok: false, n: 0 };
  }
}

/** 读参数（按 fields.id 顺序 = 写入顺序） */
function getSpecs(contentId) {
  const d = open();
  const out = {};
  for (const r of d.prepare("SELECT name,value FROM fields WHERE content_id=? AND name LIKE 'spec_%' ORDER BY id").all(Number(contentId))) {
    out[String(r.name).slice(5)] = String(r.value || '');
  }
  return out;
}

function allMetas(type) {
  const d = open();
  /* ★ 隔离（2026-12-04）：口径与 db.js 的 `_metaCond` 完全一致 ——
     共享目录（blog_id=0）+ 自己的。
     ★ 这两处口径必须一样：后台少列一个分类，博主就选不到，
       而前台那个分类的页面还在（文章是老数据带的）→「我明明有这个分类，
       后台里找不到」。 */
  return d.prepare(
    `SELECT m.id, m.name, m.slug, m.names_i18n,
            (SELECT COUNT(*) FROM relationships r JOIN contents c ON c.id=r.content_id
              WHERE r.meta_id=m.id AND COALESCE(c.blog_id,1)=?) AS cnt
       FROM metas m WHERE m.type=? AND (COALESCE(m.blog_id,1)=? OR COALESCE(m.blog_id,0)=0)
      ORDER BY m.name`
  ).all(curBlog(), type === 'tag' ? 'tag' : 'category', curBlog());
}

/**
 * 标签/分类的 slug（写库用的身份值）。
 *
 * ★ 2026-12-05：**只留 ASCII**。老吕：「不能出现这样的链接
 *   （/tag/%E9%9A%8F%E7%AC%94/），要么是ID，要么是slug（用户填入）。」
 *   · `green tea` / `C++` → `green-tea` / `cpp`（TAG.slug 负责把符号词化）
 *   · `随笔` / `茶小二` → 空串 → `createMeta` 回填 `t<id>`
 *
 * ★ 为什么不改 `shared/tag-slug.js`：那是三家共用的**标签身份**
 *   （dirsrv 的 `tags.slug` 是 UNIQUE；论坛发帖靠它给中文标签建身份）。
 *   改成 ASCII 会让中文 slug 变空 → `parse()` 直接跳过 → 中文标签建不出来。
 */
function metaSlug(s) {
  return slugify(TAG.slug(s)) || slugify(s) || '';
}

/**
 * 用户一次想建多个标签时用的分隔符（2026-12-05）。
 *
 * ★ 「茶小二,熟茶」曾在线上落成**一个**名叫「茶小二,熟茶」的标签，
 *   前台显示成一个带逗号的怪标签 —— 老吕：「还有这个页面tag也有问题」。
 *   原因：编辑器里的快速新建会按 `[,，]` 拆（`admin.js`），
 *   而「分类与标签」页的手填框直接把整串打到 `meta/save`，没人拆。
 *   把拆分放在 DB 这个唯一入口，两条路都不会漏。
 *   分隔符与 `TAG.parse()` 保持一套，避免"这里拆那里不拆"。
 */
const META_SPLIT = /[,，;；\n]/;

function createMeta(type, name, slug) {
  const d = open();
  const t = now();
  const bid = curBlog();
  const kind = type === 'category' ? 'category' : 'tag';

  const parts = String(name || '')
    .split(META_SPLIT)
    .map(x => TAG.norm(x))
    .filter(Boolean);
  if (!parts.length) return 0;

  const ids = [];
  for (const nm of parts) {
    /* ★ 先查同名，有就复用（2026-12-05）：拆「茶小二,熟茶」时「熟茶」早就在库里，
       不复用就会多出一个同名标签，前台标签云里出现两个「熟茶」。
       可见范围口径与 `allMetas` 一致：共享目录（blog_id=0）+ 自己的。 */
    const hit = d.prepare(
      `SELECT id FROM metas WHERE type=? AND name=?
         AND (COALESCE(blog_id,1)=? OR COALESCE(blog_id,0)=0)
       ORDER BY CASE WHEN COALESCE(blog_id,1)=? THEN 0 ELSE 1 END LIMIT 1`
    ).get(kind, nm, bid, bid);
    if (hit) { ids.push(Number(hit.id)); continue; }

    /* 一次建多个时，用户手填的 slug 说不清是给哪一个的 → 忽略，各自由名字派生。 */
    const given = parts.length > 1 ? '' : String(slug || '').trim();
    const s = given || metaSlug(nm) || '';

    const max = d.prepare('SELECT COALESCE(MAX("order"),0) o FROM metas WHERE type=? AND COALESCE(blog_id,1)=?')
      .get(kind, bid).o;
    /* ★ 新分类必须写 blog_id（2026-12-04）：不写就默认 1 = 主站，
       博主新建的分类会跑进主站目录，他自己反而不见（因为条件只认 0 或自己）。 */
    const r = d.prepare(
      `INSERT INTO metas (type, name, name_en, names_i18n, slug_i18n, slug, parent, description,
                          "order", count, created_at, updated_at, blog_id)
       VALUES (?,?,?,NULL,NULL,?,0,'',?,0,?,?,?)`
    ).run(kind, nm, nm, s, max + 1, t, t, bid);
    const id = Number(r.lastInsertRowid);
    /* slug 列是 NOT NULL，不能留空串（`/tag//` 会变成"所有标签"）。
       先插进去拿到 id，再回填 `t<id>` / `c<id>` —— 与 `createContent` 的 `p<id>` 同一套口径。 */
    if (!s) d.prepare('UPDATE metas SET slug=? WHERE id=?').run((kind === 'category' ? 'c' : 't') + id, id);
    ids.push(id);
  }
  return ids[0] || 0;
}

/**
 * 改名 / 改 slug。
 * ★ 2026-12-04：只许改**自己的**（`blog_id = 本博客`）。
 *   共享目录（blog_id=0）是平台级茶类目，博主改一下就等于改所有人的目录 ——
 *   这类"一处改动波及全站"的操作必须留在主站后台。
 * ★ 返回 false = 不是你的（上层给一句"这个分类不可改"），
 *   不要静默成功：静默成功会让博主以为改好了，刷新又变回去。
 */
function renameMeta(id, name, slug) {
  const d = open();
  const t = now();
  const own = d.prepare('SELECT id FROM metas WHERE id=? AND COALESCE(blog_id,1)=?').get(Number(id), curBlog());
  if (!own) return false;
  const sets = ['name=?', 'updated_at=?'];
  const args = [name, t];
  /* ★ slug 走同一个漏斗（2026-12-05）：手填中文/带符号的 slug 一律化成 ASCII，
     化不出来就**不动**（保留旧 slug），不能写成空串 —— 那会让 `/tag//` 变成"所有标签"。 */
  const s = slug ? metaSlug(slug) : '';
  if (s) { sets.push('slug=?'); args.push(s); }
  d.prepare(`UPDATE metas SET ${sets.join(', ')} WHERE id=? AND COALESCE(blog_id,1)=?`)
    .run(...args, Number(id), curBlog());
  return true;
}

function deleteMeta(id) {
  const d = open();
  const n = Number(id);
  const own = d.prepare('SELECT id FROM metas WHERE id=? AND COALESCE(blog_id,1)=?').get(n, curBlog());
  if (!own) return false;
  d.prepare('DELETE FROM relationships WHERE meta_id=?').run(n);
  d.prepare('DELETE FROM metas WHERE id=? AND COALESCE(blog_id,1)=?').run(n, curBlog());
  return true;
}


function saveTranslation(groupId, lang, f) {
  const d = open();
  const gid = Number(groupId);
  const t = now();
  const row = d.prepare('SELECT id FROM poly_contents WHERE group_id=? AND lang=?').get(gid, lang);
  if (row) {
    const sets = ['updated_at=?', 'manual_override=1', 'stale=0'];
    const args = [t];
    for (const k of ['title', 'slug', 'excerpt', 'content', 'status']) {
      if (f[k] === undefined) continue;
      sets.push(`${k}=?`); args.push(f[k]);
    }
    d.prepare(`UPDATE poly_contents SET ${sets.join(', ')} WHERE id=?`).run(...args, row.id);
    return row.id;
  }
  const r = d.prepare(
    `INSERT INTO poly_contents (group_id, lang, title, slug, excerpt, keywords, description, content,
                                status, ai_generated, source_lang, created_at, updated_at,
                                manual_override, ai_revision, stale)
     VALUES (?,?,?,?,?,'','',?,?,0,'zh',?,?,1,0,0)`
  ).run(
    gid, lang, f.title || '', f.slug || '', f.excerpt || '', f.content || '',
    f.status || 'draft', t, t
  );
  return Number(r.lastInsertRowid);
}


function getOption(name) {
  const r = open().prepare('SELECT value FROM options WHERE name=?').get(name);
  return r ? r.value : null;
}

/**
 * 写一个配置项。
 *
 * ★★ 写完必须清 db 的 options 缓存（2026-12-03 修）
 * ----------------------------------------------------------------------------
 * db.js 的 `options()` 有 **30 秒** 的 TTL 缓存（TTL = 30 * 1000）。
 * 原来这里只写库不清缓存，于是：
 *   · 客户点「强制显示菜单」→ 库里改了 → 页面刷新还是老样子（读的旧缓存）
 *   · 客户以为按钮坏了，连点五次，最后还是 30 秒后才生效
 * 这不是"体验不好"，是**功能看起来失效**。
 * 凡是客户点了按钮就该立刻看到结果的地方，都不能留在缓存里等。
 */
function setOption(name, value) {
  const d = open();
  const t = now();
  const cur = d.prepare('SELECT name FROM options WHERE name=?').get(name);
  if (cur) d.prepare('UPDATE options SET value=?, updated_at=? WHERE name=?').run(String(value), t, name);
  else d.prepare('INSERT INTO options (name, value, autoload, updated_at) VALUES (?,?,1,?)').run(name, String(value), t);
  try { require('./db').reload(); } catch (e) { /* 读缓存清不掉也不至于写失败 */ }
}

function optionsByPrefix(prefix) {
  return open().prepare('SELECT name, value FROM options WHERE name LIKE ? ORDER BY name')
    .all(prefix + '%');
}


/* ── 评论（2026-12-04 加博客隔离）───────────────────────────────────────────
 * ★ `comments` 表**没有 blog_id 列**，只能靠 content_id 反查所属文章。
 *   不能因为"没这列"就放弃隔离：那是 80 条评论全暴露给每个博主。
 * ★ 一律用 EXISTS 子查询而不是 JOIN：JOIN 会把"文章已删、评论还留着"的
 *   孤儿评论整条滤掉 —— 那些评论恰恰是**最该被管理员看见并清理**的。
 *   计数与列表用同一份条件，否则又会出现"显示 5 条、只列出 3 条"。
 */
const CMT_OWN = `EXISTS (SELECT 1 FROM contents cx WHERE cx.id = c.content_id
  AND COALESCE(cx.blog_id,1) = ?)`;

function listComments(q = {}) {
  const d = open();
  const status = ['pending', 'approved', 'spam'].includes(q.status) ? q.status : 'all';
  const kind = ['normal', 'segment'].includes(q.kind) ? q.kind : '';
  const kw = String(q.kw || '').trim().slice(0, 80);
  const perPage = Math.min(100, Math.max(5, Number(q.perPage) || 20));
  const page = Math.max(1, Number(q.page) || 1);

  const where = [CMT_OWN], args = [curBlog()];
  if (status !== 'all') { where.push('c.status = ?'); args.push(status); }
  if (kind) { where.push('c.kind = ?'); args.push(kind); }
  if (kw) {
    where.push('(c.body LIKE ? OR c.author_name LIKE ? OR t.title LIKE ?)');
    const like = '%' + kw + '%';
    args.push(like, like, like);
  }
  const w = 'WHERE ' + where.join(' AND ');

  const total = d.prepare(
    `SELECT COUNT(*) n FROM comments c LEFT JOIN contents t ON t.id=c.content_id ${w}`
  ).get(...args).n;

  const rows = d.prepare(
    `SELECT c.id, c.content_id, c.parent_id, c.author_id, c.author_name, c.author_email,
            c.author_url, c.ip, c.agent, c.body, c.quote, c.kind, c.anchor_ref, c.anchor_quote,
            c.status, c.created_at, t.title, t.slug, t.type AS ctype
       FROM comments c LEFT JOIN contents t ON t.id=c.content_id
       ${w}
      ORDER BY c.created_at DESC, c.id DESC
      LIMIT ? OFFSET ?`
  ).all(...args, perPage, (page - 1) * perPage);

  return { rows, total, page, perPage, pages: Math.max(1, Math.ceil(total / perPage)) };
}

function commentCounts() {
  const out = { all: 0, pending: 0, approved: 0, spam: 0 };
  try {
    /* ★ 与列表同一份隔离条件（2026-12-04）：
       数字用全站、列表用自己的，会出现"待审 12 条"点进去只有 1 条，
       而剩下 11 条永远审不掉 —— 比不显示更糟。 */
    for (const r of open().prepare(
      `SELECT c.status, COUNT(*) n FROM comments c WHERE ${CMT_OWN} GROUP BY c.status`
    ).all(curBlog())) {
      out[r.status] = r.n;
      out.all += r.n;
    }
  } catch (e) { /* 表缺失 → 全 0 */ }
  return out;
}

function getComment(id) {
  return open().prepare(
    `SELECT c.*, t.title, t.slug FROM comments c LEFT JOIN contents t ON t.id=c.content_id
      WHERE c.id=? AND ${CMT_OWN}`
  ).get(Number(id), curBlog()) || null;
}

function childComments(id) {
  return open().prepare(
    `SELECT c.id, c.author_name, c.created_at FROM comments c
      WHERE c.parent_id=? AND ${CMT_OWN}`
  ).all(Number(id), curBlog());
}

function setCommentStatus(id, status) {
  if (!['pending', 'approved', 'spam'].includes(status)) throw new Error('bad status');
  const n = open().prepare(
    `UPDATE comments SET status=?, updated_at=? WHERE id=? AND ${CMT_OWN}`
  ).run(status, now(), Number(id), curBlog());
  return Number(n && n.changes) > 0;
}

function deleteComment(id) {
  const d = open();
  const n = Number(id);
  const own = getComment(n);
  if (!own) return false;
  d.prepare('UPDATE comments SET parent_id=NULL WHERE parent_id=?').run(n);
  d.prepare(`DELETE FROM comments WHERE id=? AND ${CMT_OWN}`).run(n, curBlog());
  return true;
}

function bulkComments(ids, status) {
  const list = (Array.isArray(ids) ? ids : []).map(Number).filter(n => n > 0);
  if (!list.length) return 0;
  /* ★ 批量操作更要隔离（2026-12-04）：一次勾 20 条，只要有一条是别人的，
     整批就跨博客了。先把**自己的**挑出来，只动那些；剩下的忽略（不报错）。 */
  const d = open();
  const bid = curBlog();
  const mine = [];
  const probe = d.prepare(`SELECT 1 FROM comments c WHERE c.id=? AND ${CMT_OWN}`);
  for (const id of list) {
    let hit = null;
    try { hit = probe.get(id, bid); } catch (e) { hit = null; }
    if (hit) mine.push(id);
  }
  if (!mine.length) return 0;
  if (status === 'delete') {
    d.exec('BEGIN');
    try {
      for (const id of mine) {
        d.prepare('UPDATE comments SET parent_id=NULL WHERE parent_id=?').run(id);
        d.prepare(`DELETE FROM comments WHERE id=? AND ${CMT_OWN}`).run(id, bid);
      }
      d.exec('COMMIT');
    } catch (e) { d.exec('ROLLBACK'); throw e; }
    return mine.length;
  }
  if (!['pending', 'approved', 'spam'].includes(status)) throw new Error('bad status');
  const st = d.prepare(`UPDATE comments SET status=?, updated_at=? WHERE id=? AND ${CMT_OWN}`);
  d.exec('BEGIN');
  try {
    for (const id of mine) st.run(status, now(), id, bid);
    d.exec('COMMIT');
  } catch (e) { d.exec('ROLLBACK'); throw e; }
  return mine.length;
}

function uploadsDir() {
  return process.env.UPLOAD_DIR || path.join(__dirname, '..', 'data', 'uploads');
}

const MEDIA_INDEX = '_index.json';

function mediaIndex() {
  const f = path.join(uploadsDir(), MEDIA_INDEX);
  try {
    const o = JSON.parse(fs.readFileSync(f, 'utf8'));
    return o && typeof o === 'object' ? o : {};
  } catch (e) {
    return {};   // 没写过 / 写坏了 / 权限不对 —— 一律当空，不让媒体库整页 500
  }
}

function writeMediaIndex(obj) {
  const dir = uploadsDir();
  fs.mkdirSync(dir, { recursive: true });
  const f = path.join(dir, MEDIA_INDEX);
  const tmp = f + '.' + process.pid + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(obj, null, 1));
  fs.renameSync(tmp, f);
}

function setMediaMeta(url, meta) {
  const idx = mediaIndex();
  const prev = idx[url] || {};
  idx[url] = {
    ...prev,
    ...meta,
    at: new Date().toISOString(),
  };
  writeMediaIndex(idx);
  return idx[url];
}

function dropMediaMeta(url) {
  const idx = mediaIndex();
  if (!Object.prototype.hasOwnProperty.call(idx, url)) return false;
  delete idx[url];
  writeMediaIndex(idx);
  return true;
}

function findRefsTo(url) {
  if (!url) return [];
  const d = open();
  const like = '%' + String(url).replace(/[\\%_]/g, c => '\\' + c) + '%';
  const out = [];
  const push = (row, lang) => {
    if (!row) return;
    if (out.some(x => x.id === row.id && x.lang === lang)) return;
    out.push({ id: row.id, title: row.title || '(无标题)', status: row.status || '', lang: lang || 'zh' });
  };
  try {
    for (const r of d.prepare("SELECT id, title, status FROM contents WHERE content LIKE ? ESCAPE '\\' LIMIT 20").all(like)) push(r, 'zh');
  } catch (e) { /* 库结构异常时宁可不拦，也不要让删除功能整体失效 */ }
  try {
    for (const r of d.prepare("SELECT group_id AS id, title, status, lang FROM poly_contents WHERE content LIKE ? ESCAPE '\\' LIMIT 20").all(like)) push(r, r.lang);
  } catch (e) { /* 同上 */ }
  return out;
}

/**
 * 静态图片目录（`data/static/img`，对外 URL 是 `/static/img/**`）
 * ---------------------------------------------------------------------------
 * 2026-12-01 老吕：「后台有一堆媒体…做全，老站的文件导过来没有？」
 *
 * 这些是**从源站导进来的 5,482 张**（294MB）。它们不在 `uploads/` 下，
 * 所以原来的 `listMedia()` 完全扫不到 —— 后台媒体库只显示自己上传的 27 个 svg，
 * 而正文里 2,464 篇文章引用的正是这些 `/static/img/**`。
 * 数据在、页面在用、后台看不见，是最容易误判成"没导"的情况。
 *
 * ★ 只读进列表，不改它的目录结构（正文里的 URL 是写死的）。
 */
function staticImgDir() {
  return path.join(path.dirname(uploadsDir()), 'static', 'img');
}

/** 把「/static/img/x.webp」还原成绝对路径；越界返回 '' */
function staticPathOf(url) {
  const u = String(url || '');
  if (!u.startsWith('/static/')) return '';
  const base = path.dirname(uploadsDir());
  const rel = u.replace(/^\/static\//, '');
  const full = path.join(base, 'static', rel);
  return full.startsWith(path.join(base, 'static') + path.sep) ? full : '';
}

/**
 * 媒体列表 —— **委托给 lib/media.js**（2026-12-08 媒体改造）
 * ----------------------------------------------------------------------------
 * 老吕：「全部的媒体都要分开。媒体还要有数据库记录制度，如果数据库没有记录的，
 *         就自动清除。但要有回收站功能，定期清除。」
 *
 * 改造前的实现是下面那个 `legacyScan()`：扫目录 + `_index.json` 记 by。
 * 它有三处硬伤（详见 lib/media.js 顶部注释）：分不开、清不掉、删了不能后悔。
 *
 * ★ 为什么保留同名函数而不是把调用点全改掉：`listMedia` 在 6 个地方被调用
 *   （仪表盘计数、最近上传、媒体页、企业站条目数…），逐个改成 media.list()
 *   要动 6 个文件，而**漏一处的后果是"某处还在按老口径算"**，页面上看不出，
 *   只会在某天发现"这里显示 100 张、那里显示 97 张"。改一处、留旧名，是这里
 *   唯一不会分叉的做法。
 * ★ 表还没迁移时 media.list() 内部会自己退回 legacyScan()，不会白屏。
 */
function listMedia(limit = 120) {
  try {
    return require('./media').list({ limit });
  } catch (e) {
    return legacyScan(limit);
  }
}

/** 老实现：扫 uploads 目录 + `_index.json`。迁移未跑时的兜底，别删。 */
function legacyScan(limit = 120) {
  const root = uploadsDir();
  const idx = mediaIndex();
  const bid = curBlog();
  /* ★ 媒体隔离（2026-12-04）：`uploads/` 是**全站共用一个目录**，
     文件名是随机 hex，没有"属于谁"的信息。所以在索引里记 `by`（上传时的博客 id），
     列表按它筛。主站（bid=1）不筛 —— 存量 5,482 张老图没有 by，
     一筛主站媒体库就空了。
     ★ 博主看不到别人的图，但**看得见的都能删**：这是媒体库唯一自洽的口径。
       反过来（都能看、部分不能删）会让删除按钮时灵时不灵，最难解释。 */
  const mine = (url) => bid === 1 || Number((idx[url] || {}).by || 0) === bid;
  const out = [];
  const walk = (dir, depth) => {
    if (depth > 4 || out.length >= limit) return;
    let ents;
    try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch (e) { return; }
    for (const e of ents) {
      if (out.length >= limit) return;
      const full = path.join(dir, e.name);
      if (e.isDirectory()) { walk(full, depth + 1); continue; }
      if (!/\.(webp|jpe?g|png|gif|avif|svg)$/i.test(e.name)) continue;
      let st;
      try { st = fs.statSync(full); } catch (err) { continue; }
      const url = '/uploads/' + path.relative(root, full).split(path.sep).join('/');
      if (!mine(url)) continue;
      const meta = idx[url] || {};
      out.push({
        url,
        name: e.name,
        size: st.size,
        mtime: TIME.day(st.mtime.toISOString()) || st.mtime.toISOString().slice(0, 10),
        alt: Object.prototype.hasOwnProperty.call(meta, 'alt') ? String(meta.alt) : null,
        original: meta.name || '',
      });
    }
  };
  walk(root, 0);

  /* 再把 data/static/img 下的也算进来（源站导入的图片）。
     ★ 这些 URL 前缀是 /static/，与 uploads 的 /uploads/ 分开，
       后台"删除"要走 staticPathOf()，不能按 uploads 拼路径。 */
  const sroot = staticImgDir();
  const walkStatic = (dir, depth) => {
    if (depth > 6 || out.length >= limit) return;
    let ents;
    try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch (e) { return; }
    for (const e of ents) {
      if (out.length >= limit) return;
      const full = path.join(dir, e.name);
      if (e.isDirectory()) { walkStatic(full, depth + 1); continue; }
      if (!/\.(webp|jpe?g|png|gif|avif|svg)$/i.test(e.name)) continue;
      let st;
      try { st = fs.statSync(full); } catch (err) { continue; }
      const url = '/static/img/' + path.relative(sroot, full).split(path.sep).join('/');
      const meta = idx[url] || {};
      out.push({
        url,
        name: e.name,
        size: st.size,
        mtime: TIME.day(st.mtime.toISOString()) || st.mtime.toISOString().slice(0, 10),
        alt: Object.prototype.hasOwnProperty.call(meta, 'alt') ? String(meta.alt) : null,
        original: meta.name || '',
        fromSite: true,             // 标记来源：源站导入，不是本地上传
      });
    }
  };
  /* ★ 源站导入的图（/static/img/**）一律归主站：它们是当年整站导入的，
     不属于任何一个博主。博主这边直接不列 —— 列出来又删不掉，只是噪音。 */
  if (bid === 1) walkStatic(sroot, 0);

  out.sort((a, b) => (a.mtime < b.mtime ? 1 : -1));
  return out;
}

module.exports = {
  open, now, slugify, metaSlug,
  /* 当前博客 id（2026-12-04）：上传要记归属，删图要判归属 —— 两处都用它。 */
  blogId: curBlog,
  countWords, listContent, counts, getContent, createContent, updateContent, setStatus, deleteContent,
  setMetas, allMetas, createMeta, renameMeta, deleteMeta,
  setSpecs, getSpecs, syncValues,
  saveTranslation,
  getOption, setOption, optionsByPrefix,
  listComments, commentCounts, getComment, childComments, setCommentStatus, deleteComment, bulkComments,
  uploadsDir, listMedia, legacyScan, mediaIndex, setMediaMeta, dropMediaMeta, findRefsTo,
  staticImgDir, staticPathOf,
};

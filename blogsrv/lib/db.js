'use strict';

const { DatabaseSync } = require('node:sqlite');
const path = require('path');

const DB_FILE = process.env.CONTENT_DB || path.join(__dirname, '..', 'data', 'content.db');
const PER_PAGE = 10;          // 与老站 core/Front.php 的 PER_PAGE 一致
const DEFAULT_LANG = 'zh';

let db = null;

function open(file) {
  if (db) return db;
  db = new DatabaseSync(file || DB_FILE, { readOnly: true });
  db.exec('PRAGMA busy_timeout = 3000');
  return db;
}

let _optCache = null;
let _optAt = 0;
let _metaCache = null;
let _metaAt = 0;
const TTL = 30 * 1000;

function reload() {
  _optCache = null; _metaCache = null;
  _optAt = 0; _metaAt = 0;
  if (typeof _navCache !== 'undefined') { _navCache = null; _navAt = 0; }
}


function options() {
  const now = Date.now();
  if (_optCache && now - _optAt < TTL) return _optCache;
  const d = open();
  const o = {};
  for (const r of d.prepare('SELECT name, value FROM options').all()) {
    o[r.name] = r.value;
  }
  _optCache = o;
  _optAt = now;
  return o;
}

function opt(name, dflt) {
  const v = options()[name];
  return v === undefined || v === null ? (dflt === undefined ? '' : dflt) : v;
}

function optL(name, lang) {
  if (lang && lang !== DEFAULT_LANG) {
    const v = options()[name + '_' + lang];
    if (v !== undefined && v !== '') return v;
  }
  return opt(name, '');
}

function num(name, dflt) {
  const n = Number(opt(name, dflt));
  return Number.isFinite(n) ? n : dflt;
}

/* ============================================================================
   多语言总闸（2026-12-08 老吕：「博客、茶企等所有的翻译功能先都不要」）
   ----------------------------------------------------------------------------
   这是**唯一出口**：语言切换器、`/en/` 前缀路由、编辑器翻译面板、
   sitemap 的 hreflang、后台「多语言」页，全部读这一个函数。
   关掉之后一律只有中文，库里 `site.languages` 写什么都不再起作用
   （否则客户/脚本改一下库值，界面上又长出一半翻译功能，前后不一致）。

   ★ 为什么用常量而不是 option：老吕说的是"先都不要"，是产品决定，不是配置。
     做成 option 就变成"每个站可能不一样"，而菜单是共用的 ——
     菜单里那个「多语言」入口没法按站隐藏。常量一挡，全站一致。

   ★★ 2026-12-11 已改为 true：laolv.org 换新系统时，老吕确认要「先把老系统的
      翻译移过来再切换」。翻译数据本来就在库里（8 语 × 142 篇，逐行 hash 与旧库
      一致），所以这一步只是**把闸打开**，不是搬数据。
      生产 laolv.org 现在 9 语言全开（/en/ /ja/ /tw/ /ko/ /fr/ /es/ /ru/ /ar/ 均 200，
      sitemap 11647 个 hreflang）。
      ★ 本地这份必须与生产一致，否则从本地部署一次就会把多语悄悄关掉。
   ========================================================================== */
const I18N_ON = true;

function languages() {
  if (!I18N_ON) return [DEFAULT_LANG];
  try {
    const arr = JSON.parse(opt('site.languages', '["zh"]'));
    return Array.isArray(arr) && arr.length ? arr : [DEFAULT_LANG];
  } catch (e) { return [DEFAULT_LANG]; }
}

/** 多语言是否开启（别的模块要判就用这个，别各自读常量） */
function i18nOn() { return I18N_ON; }


/* ============================================================================
   已发布条件 —— 从 2026-12-04 起**同时承担多租户隔离**（茶客 chake.org）
   ----------------------------------------------------------------------------
   原来是普通字符串 `"status='publish' AND deleted_at IS NULL"`，本文件里 30 处查询
   都用 `${PUB()}` / `${PUB('c')}` 把它拼进 SQL。

   多租户要的是"每一条查询都自动只读当前博客的内容"。所以这里做成**函数**：
   拼 SQL 的那一刻才知道"此刻这条请求属于哪个博客"，条件随之生成。

   ★ 为什么不是逐个函数加参数：
     要改 30 处签名 + 所有调用方，漏一处就是内容串站。
     而串站是**静默**的：页面 200、没报错，只有翻到第三页才发现"这文章不是我的"。
     做成公共条件，新写的查询只要用了 PUB 就自动正确。

   ★★★ 必须传别名（2026-12-04 踩过）：`metas` 也补了 `blog_id`，
     只要 JOIN 里同时出现 contents 和 metas，**不带别名的 `blog_id` 就是
     `ambiguous column name: blog_id` → 整页 500**（首页/标签/归档/搜索全挂）。
     所以：`FROM contents WHERE ${PUB()}` 用空别名，`JOIN … c` 时一律 `${PUB('c')}`。

   ★ `blogId()===0` 表示聚合页（blog.chake.org），此时**不加**隔离条件 ——
     那是全站唯一允许跨租户读的地方。
   ========================================================================== */
function _blogCond(alias) {
  let B = null;
  try { B = require('./blog-host'); } catch (e) { return ''; }
  let id = 1;
  try { id = B.blogId(); } catch (e) { id = 1; }
  if (!id) return '';                       // 0 = 聚合页，不隔离
  const p = alias ? alias + '.' : '';
  return ` AND ${p}blog_id=${Number(id) || 1}`;
}

/**
 * 已发布 + 属于当前博客。
 * @param {string} [alias] contents 的别名（`'c'`）；只有 contents 一张表时留空。
 */
function PUB(alias) {
  const p = alias ? alias + '.' : '';
  return `${p}status='publish' AND ${p}deleted_at IS NULL` + _blogCond(alias);
}

/**
 * 分类/标签的隔离条件。
 *
 * ★ 为什么 meta 也要隔离：文章过滤干净了，但 `allTags()` 会把**所有**标签摊开
 *   （包括零引用的）。不隔离的话，A 的博客里能看到 B 自建的标签名 —— 不是文章泄漏，
 *   但同样是"别人家的东西出现在我这儿"。categories() 同理。
 * ★ 用 COALESCE：ALTER TABLE 补的列可能留在 NULL 上（老 SQLite / 手工导入的场景），
 *   而 `blog_id = 1` 匹配不到 NULL，会让分类页突然空掉。
 *
 * ★★ `blog_id = 0` 表示**全站共享目录**（2026-12-04）：
 *   分类与标签在茶客里是平台级中文茶类目（绿茶/白茶/青茶…），
 *   YeCha 当年就是 user_id=0 的公共表。给每个博客复制一份 11 个分类，
 *   等于把平台目录变成"每人一套"，以后改一个类目名要改 10 行、必然改漏。
 *   ⇒ 目录共享、文章严格隔离。这条边界必须写在这里，不能靠"记得"。
 */
function _metaCond(alias) {
  let B = null;
  try { B = require('./blog-host'); } catch (e) { return ''; }
  let id = 1;
  try { id = B.blogId(); } catch (e) { id = 1; }
  if (!id) return '';
  const p = alias ? alias + '.' : '';
  const n = Number(id) || 1;
  return ` AND (COALESCE(${p}blog_id, 1) = ${n} OR COALESCE(${p}blog_id, 0) = 0)`;
}

/**
 * 缓存键前缀：当前博客作用域 + 调用方给的后缀。
 *
 * ★★★★★ 为什么要有它（2026-12-04）：多租户上线后，凡是在**进程内缓存**
 *   又只按 lang / 页码分键的地方，都会变成"串站"来源，而且症状极其隐蔽 ——
 *   页面 200、不报错，只是 A 的博客里出现 B 的链接或数字，**过 30~60 秒自己又好了**。
 *   已经踩过两次：`navCounts()`（数字串站）、`aboutHref()`/`footerPages()`
 *   （页脚的「关于」和自定义页面串站）。同一类错不许犯第三次。
 *   ⇒ 新增任何模块级 Map 缓存，键一律 `${D.cacheKey(x)}`。
 */
function cacheKey(suffix) {
  let B = null, id = 1, agg = false;
  try { B = require('./blog-host'); } catch (e) { B = null; }
  if (B) {
    try { id = B.blogId(); } catch (e) { id = 1; }
    try { agg = !!B.isAgg(); } catch (e) { agg = false; }
  }
  return (agg ? 'agg' : String(Number(id) || 1)) + '|' + String(suffix == null ? '' : suffix);
}

function listPosts(lang, page, opts) {
  opts = opts || {};
  const d = open();

  const per = opts.perPage || PER_PAGE;
  const p = Math.max(1, page | 0);
  const off = (p - 1) * per;

  if (!lang || lang === DEFAULT_LANG) {
    const total = d.prepare(`SELECT COUNT(*) c FROM contents WHERE ${PUB()} AND type='post'`).get().c;
    const rows = d.prepare(`SELECT id, title, slug, excerpt, content, published_at, views, pub_y, pub_m
      FROM contents WHERE ${PUB()} AND type='post'
      ORDER BY published_at DESC, id DESC LIMIT ? OFFSET ?`).all(per, off);
    return { rows: rows.map(r => ({ ...r, lang: DEFAULT_LANG })), total, page: p, perPage: per, pages: Math.max(1, Math.ceil(total / per)) };
  }

  const total = d.prepare(`SELECT COUNT(*) c FROM poly_contents p
    JOIN contents c ON c.id=p.group_id
    WHERE p.lang=? AND p.status='publish' AND ${PUB('c')} AND c.type='post'`).get(lang).c;
  const rows = d.prepare(`SELECT p.group_id AS id, p.title, p.slug, p.excerpt, p.content,
      c.published_at, c.views, c.pub_y, c.pub_m
    FROM poly_contents p JOIN contents c ON c.id=p.group_id
    WHERE p.lang=? AND p.status='publish' AND ${PUB('c')} AND c.type='post'
    ORDER BY c.published_at DESC, c.id DESC LIMIT ? OFFSET ?`).all(lang, per, off);
  return { rows: rows.map(r => ({ ...r, lang })), total, page: p, perPage: per, pages: Math.max(1, Math.ceil(total / per)) };
}

function findBySlug(slug, lang) {
  const d = open();
  if (!lang || lang === DEFAULT_LANG) {
    const c = d.prepare(`SELECT * FROM contents WHERE slug=? AND ${PUB()}`).get(slug);
    if (!c) return null;
    return { ...c, lang: DEFAULT_LANG };
  }
  const row = d.prepare(`SELECT p.*, c.published_at, c.views, c.type AS ctype, c.author_id,
      c.pub_y, c.pub_m, c.allow_comment, c.updated_at AS cupdated
    FROM poly_contents p JOIN contents c ON c.id=p.group_id
    WHERE p.lang=? AND p.slug=? AND p.status='publish' AND ${PUB('c')}`).get(lang, slug);
  if (!row) return null;
  return {
    id: row.group_id, type: row.ctype, title: row.title, slug: row.slug,
    excerpt: row.excerpt, description: row.description, keywords: row.keywords,
    content: row.content, published_at: row.published_at, views: row.views,
    author_id: row.author_id, pub_y: row.pub_y, pub_m: row.pub_m,
    allow_comment: row.allow_comment, updated_at: row.cupdated, lang,
  };
}

function translations(groupId) {
  const d = open();
  const base = d.prepare('SELECT id, slug, title, type FROM contents WHERE id=?').get(groupId);
  if (!base) return [];
  const out = [{ lang: DEFAULT_LANG, slug: base.slug, title: base.title, type: base.type }];
  for (const r of d.prepare(`SELECT lang, slug, title FROM poly_contents
    WHERE group_id=? AND status='publish'`).all(groupId)) {
    out.push({ lang: r.lang, slug: r.slug, title: r.title, type: base.type });
  }
  return out;
}


function metaBySlug(type, slug, lang) {
  const now = Date.now();
  const d = open();
  const exact = d.prepare('SELECT * FROM metas WHERE type=? AND slug=?').get(type, slug);
  if (exact) return exact;

  /* ★ 回落到 ID 形式 `t42` / `c5`（2026-12-05）。
     中文名字的标签拿不出 ASCII slug，它的 URL 就是 `t<id>`。
     ★ 顺序必须是「先原名精确匹配、再认 ID」：反过来的话，一个真叫 `t42`
       的标签会被 ID 抢走（极罕见，但顺序对了就不用解释这件事）。 */
  const m = /^([tc])(\d+)$/.exec(String(slug || ''));
  if (m) {
    const row = d.prepare('SELECT * FROM metas WHERE id=?').get(Number(m[2]));
    if (row && row.type === type) return row;
  }

  if (!lang || lang === DEFAULT_LANG) return null;
  for (const x of d.prepare('SELECT id,type,slug,slug_i18n FROM metas WHERE type=?').all(type)) {
    try {
      const o = JSON.parse(x.slug_i18n || '{}');
      if (o && o[lang] === slug) {
        return d.prepare('SELECT * FROM metas WHERE id=?').get(x.id);
      }
    } catch (e) { /* 坏 JSON 跳过 */ }
  }
  return null;
}

function metaName(meta, lang) {
  if (!meta) return '';
  if (!lang || lang === DEFAULT_LANG) return meta.name || '';
  try {
    const o = JSON.parse(meta.names_i18n || '{}');
    if (o && o[lang]) return o[lang];
  } catch (e) { /* ignore */ }
  return meta.name_en || meta.name || '';
}

/**
 * 标签/分类在**地址栏里**的 slug（2026-12-05 老吕）：
 * 「不能出现这样的链接（/tag/%E9%9A%8F%E7%AC%94/），要么是ID，要么是slug（用户填入）。」
 *
 * ★★ 只在这里做 ASCII 化，**不动 `shared/tag-slug.js`**。那个函数是三家共用的
 *    «标签身份»（dirsrv 的 `tags.slug` 是 UNIQUE，靠它做跨频道同 tag 匹配），
 *    改成 ASCII 会让中文标签 slug 变空 → 论坛那边中文标签直接建不出来。
 *    地址难看是「显示层」的问题，就该在显示层解决。
 *
 * 口径：
 *   · 存的是 ASCII（`greentea`、用户手填的 `my-tag`）→ 原样用
 *   · 存的是中文（老数据 400 多条）→ 回落到 `t<id>` / `c<id>`
 *   · 已经是 `t42` → ASCII 正则放行，原样返回（幂等，不叠前缀）
 *
 * ★ 老数据**不迁移**：老链接 `/tag/%E8%8C%B6.../` 靠 `metaBySlug` 的精确匹配还能开，
 *   新生成的链接一律走 `t<id>`。迁移反而会把老链接变成 404，得再补 301，不划算。
 */
function metaSlug(meta, lang) {
  if (!meta) return '';
  let raw = meta.slug || '';
  if (lang && lang !== DEFAULT_LANG) {
    try {
      const o = JSON.parse(meta.slug_i18n || '{}');
      if (o && o[lang]) raw = o[lang];
    } catch (e) { /* ignore */ }
  }
  const ascii = String(raw)
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 60)
    .replace(/-+$/, '');
  if (ascii) return ascii;
  /* 拿不出 ASCII → ID 形式。`type` 缺省按 tag 处理（调用方几乎都是标签/分类，
     而分类的老数据 slug 本来就已经是 ASCII，走不到这里）。 */
  if (!meta.id) return '';
  return (meta.type === 'category' ? 'c' : 't') + meta.id;
}

function listByMeta(metaId, lang, page) {
  const d = open();
  const p = Math.max(1, page | 0);
  const off = (p - 1) * PER_PAGE;

  if (!lang || lang === DEFAULT_LANG) {
    const cond = `${PUB()} AND type='post' AND id IN (SELECT content_id FROM relationships WHERE meta_id=?)`;
    const total = d.prepare(`SELECT COUNT(*) c FROM contents WHERE ${cond}`).get(metaId).c;
    const rows = d.prepare(`SELECT id,title,slug,excerpt,published_at,views FROM contents
      WHERE ${cond} ORDER BY published_at DESC, id DESC LIMIT ? OFFSET ?`).all(metaId, PER_PAGE, off);
    return { rows: rows.map(r => ({ ...r, lang: DEFAULT_LANG })), total, page: p, perPage: PER_PAGE, pages: Math.max(1, Math.ceil(total / PER_PAGE)) };
  }

  const cond = `p.lang=? AND p.status='publish' AND ${PUB('c')} AND c.type='post'
    AND c.id IN (SELECT content_id FROM relationships WHERE meta_id=?)`;
  const total = d.prepare(`SELECT COUNT(*) c FROM poly_contents p JOIN contents c ON c.id=p.group_id WHERE ${cond}`).get(lang, metaId).c;
  const rows = d.prepare(`SELECT p.group_id AS id, p.title, p.slug, p.excerpt, c.published_at, c.views
    FROM poly_contents p JOIN contents c ON c.id=p.group_id WHERE ${cond}
    ORDER BY c.published_at DESC, c.id DESC LIMIT ? OFFSET ?`).all(lang, metaId, PER_PAGE, off);
  return { rows: rows.map(r => ({ ...r, lang })), total, page: p, perPage: PER_PAGE, pages: Math.max(1, Math.ceil(total / PER_PAGE)) };
}

/**
 * 取某个分类下的文章。
 *
 * `opts.asc` 决定方向（2026-11-26 加）：
 *   · 默认 DESC（最新在前）—— 博客的分类页、侧栏"最新"都是这个语义
 *   · asc=true（最早在前）—— **文档站的目录树**要这个
 *
 * ★ 为什么文档站必须升序：老站的文章不是"随笔"，是**一条教学路径** ——
 *   茶是什么？ → 何为茶艺？ → 怎么看茶艺师？ → 怎么泡茶？ → …
 *   作者写的时候就是按这个顺序发的（published_at 升序恰好等于教学顺序，
 *   实测：1月31 茶是什么 → 2月20 如何学茶）。
 *   用"最新在前"会把它变成一个倒着的目录，读者从"如何学茶"开始读，
 *   第一步就是最后一课 —— 这不是排版问题，是把内容用错了。
 */
function topByMeta(metaId, lang, limit, opts) {
  const d = open();
  /**
   * ★★ 上限从 50 提到 1000（2026-11-26）
   *
   * 原来是 `Math.min(50, …)` —— 调用方传 999（"要全部"）也只拿到 50 条。
   * 现在学茶入门 15 篇看不出问题，但**第 51 篇会被静默吞掉**：
   * 目录树、章节篇数、序号全都会缺，而页面 200、没有任何报错。
   * 这正是"以后加文章序号要自动增加"的隐患 ——
   * 序号本身是 `i+1` 自动生成的，真正会坏的是**超出上限的篇目不显示**。
   *
   * 1000 是防呆上限（不是分页大小）：一章几百篇足够，
   * 同时挡住"传个 1e9 把整个库捞进内存"这种手滑。
   * 需要分页的地方仍然走 listByMeta，不用这个函数。
   */
  const n = Math.max(1, Math.min(1000, limit | 0 || 10));
  const dir = (opts && opts.asc) ? 'ASC' : 'DESC';

  if (!lang || lang === DEFAULT_LANG) {
    return d.prepare(`SELECT id,title,slug,published_at FROM contents
      WHERE ${PUB()} AND type='post' AND id IN (SELECT content_id FROM relationships WHERE meta_id=?)
      ORDER BY published_at ${dir}, id ${dir} LIMIT ?`).all(metaId, n)
      .map(r => ({ ...r, lang: DEFAULT_LANG }));
  }

  return d.prepare(`SELECT p.group_id AS id, p.title, p.slug, c.published_at
    FROM poly_contents p JOIN contents c ON c.id=p.group_id
    WHERE p.lang=? AND p.status='publish' AND ${PUB('c')} AND c.type='post'
      AND c.id IN (SELECT content_id FROM relationships WHERE meta_id=?)
    ORDER BY c.published_at ${dir}, c.id ${dir} LIMIT ?`).all(lang, metaId, n)
    .map(r => ({ ...r, lang }));
}

function categories(lang) {  const d = open();
  return d.prepare(`SELECT m.*, COUNT(c.id) AS cnt
    FROM metas m
    LEFT JOIN relationships r ON r.meta_id = m.id
    LEFT JOIN contents c ON c.id = r.content_id AND ${PUB('c')} AND c.type='post'
    WHERE m.type='category'${_metaCond('m')}
    GROUP BY m.id
    ORDER BY m."order", m.id`).all()
    .map(m => ({ ...m, name: metaName(m, lang), urlSlug: metaSlug(m, lang) }));
}

function tags(lang, limit) {
  const d = open();
  return d.prepare(`SELECT m.*, COUNT(c.id) AS cnt
    FROM metas m
    LEFT JOIN relationships r ON r.meta_id = m.id
    LEFT JOIN contents c ON c.id = r.content_id AND ${PUB('c')} AND c.type='post'
    WHERE m.type='tag'${_metaCond('m')}
    GROUP BY m.id
    HAVING cnt > 0
    ORDER BY cnt DESC, m.id
    LIMIT ?`).all(limit || 60)
    .map(m => ({ ...m, name: metaName(m, lang), urlSlug: metaSlug(m, lang) }));
}

let _navCache = null;
let _navAt = 0;
let _navKey = '';
function navCounts() {
  const now = Date.now();
  /* ★★★ 缓存必须按博客分键（2026-12-04 多租户）。
   * 原来只有一个槽位：A 博客的侧栏数字会被 B 博客读走 ——
   * 症状是"我的博客首页写着别人的文章数"，而且过 30 秒自己又好了。
   * 这是单站改多站最典型的缓存串站，闸门里专门有一项测它。 */
  let key = '1';
  try {
    const B = require('./blog-host');
    key = String(B.isAgg() ? 'agg' : B.blogId());
  } catch (e) { key = '1'; }
  if (_navCache && _navKey === key && now - _navAt < TTL) return _navCache;
  const d = open();
  const one = (sql) => {
    try { return d.prepare(sql).get().n || 0; } catch (e) { return 0; }
  };
  const byType = (type) => one(`SELECT COUNT(DISTINCT r.meta_id) n
    FROM relationships r
    JOIN contents c ON c.id = r.content_id
    JOIN metas m ON m.id = r.meta_id
    WHERE m.type='${type}' AND ${PUB('c')} AND c.type='post'${_metaCond('m')}`);
  _navCache = {
    posts: one(`SELECT COUNT(*) n FROM contents WHERE ${PUB()} AND type='post'`),
    cats: byType('category'),
    tags: byType('tag'),
    years: one(`SELECT COUNT(DISTINCT pub_y) n FROM contents
      WHERE ${PUB()} AND type='post' AND pub_y > 0`),
    months: one(`SELECT COUNT(*) n FROM (SELECT 1 FROM contents
      WHERE ${PUB()} AND type='post' AND pub_y > 0 GROUP BY pub_y, pub_m)`),
  };
  _navAt = now;
  _navKey = key;
  return _navCache;
}


/**
 * 全部标签（标签索引页用）。
 *
 * ★★ 2026-11-27 修正：原来直接调 `tags(lang, 100000)`，而 tags() 带
 *   `HAVING cnt > 0`（那是**侧栏**要的：只列有内容的标签，按热度排）。
 *   结果标签索引页只显示 205 个（还因 type='post' 过滤掉 5 个 → 200 个），
 *   而老站显示 **212 个**（全部，含零引用的 7 个）。
 *
 * ★ 索引页的职责是"把站里所有的标签摊开给你看"，包括那些暂时还没挂文章的
 *   （作者先建好标签、文章还没写）。过滤掉它们会让作者以为"标签没建成"。
 *   零引用的排在最后（cnt=0 自然排尾），不影响热度感。
 */
function allTags(lang) {
  const d = open();
  return d.prepare(`SELECT m.*, COUNT(c.id) AS cnt
    FROM metas m
    LEFT JOIN relationships r ON r.meta_id = m.id
    LEFT JOIN contents c ON c.id = r.content_id AND ${PUB('c')}
    WHERE m.type='tag'${_metaCond('m')}
    GROUP BY m.id
    ORDER BY cnt DESC, m.name
    LIMIT 100000`).all()
    .map(m => ({ ...m, name: metaName(m, lang), urlSlug: metaSlug(m, lang) }));
}

/**
 * 词条的结构化字段（2026-12-01）
 * ---------------------------------------------------------------------------
 * 老吕：「有很多内容都是薄内容，把这些做全」，参考站 krzzjn.com 的人物/战役
 * 都有"生卒、籍贯、职务、参战"这类**结构化字段**，而不是只有一段描述。
 *
 * 存在 fields 表，命名前缀 `fact_`，例如 fact_birth / fact_role。
 * 只返回 fact_ 开头的，其余（orig_slug、category、protected…）不混进来。
 * ★ 字段为空就**不返回**（调用方按"有才渲染"处理），不要留空行占位。
 */
function factsOf(contentId) {
  const out = {};
  try {
    const rows = open().prepare('SELECT name, value FROM fields WHERE content_id=?').all(Number(contentId) || 0);
    for (const r of rows) {
      const n = String(r.name || '');
      const v = String(r.value == null ? '' : r.value).trim();
      if (!n.startsWith('fact_') || !v) continue;
      out[n.slice(5)] = v;
    }
  } catch (e) { /* 没有 fields 表（非 kangri 站）→ 返回空 */ }
  return out;
}

function metasOf(contentId, lang) {
  const d = open();
  const rows = d.prepare(`SELECT m.* FROM relationships r JOIN metas m ON m.id=r.meta_id
    WHERE r.content_id=? ORDER BY m.type, m."order", m.id`).all(contentId);
  return {
    cats: rows.filter(m => m.type === 'category').map(m => ({ ...m, name: metaName(m, lang), urlSlug: metaSlug(m, lang) })),
    tags: rows.filter(m => m.type === 'tag').map(m => ({ ...m, name: metaName(m, lang), urlSlug: metaSlug(m, lang) })),
  };
}


/**
 * 同一批文章里的上一篇 / 下一篇（2026-11-26，为 teadoc 对齐老站而加）。
 *
 * 老站的文章页底部有 `← 上一篇 / 下一篇 →`，读者靠它顺着读下去 ——
 * 这是文档站的核心用法（文档是**一条路径**，不是一堆散篇）。
 *
 * 排序基准：同一个主分类内按 `published_at` 升序。
 * ★ 不用全站顺序：跨分类的前后篇没有意义（"杂文"的上一篇跑到"纸上谈茶"
 *   读起来是断的）。只在一个分类内才有"顺着读"这件事。
 * ★ 没有分类的文章（page 或未归类）返回空，前端就不渲染那一条。
 */
function adjacentOf(contentId, lang) {
  const d = open();
  const id = Number(contentId) || 0;
  if (!id) return { prev: null, next: null };

  // 取这篇的主分类（`order` 最小的那个 —— 与侧栏文章树的分组一致）
  const cat = d.prepare(`SELECT m.id, m.slug FROM relationships r JOIN metas m ON m.id=r.meta_id
    WHERE r.content_id=? AND m.type='category' ORDER BY m."order", m.id LIMIT 1`).get(id);
  if (!cat) return { prev: null, next: null };

  const L = (!lang || lang === DEFAULT_LANG) ? DEFAULT_LANG : lang;

  if (L === DEFAULT_LANG) {
    const rows = d.prepare(`SELECT c.id, c.title, c.slug, c.published_at FROM contents c
      JOIN relationships r ON r.content_id=c.id
      WHERE ${PUB()} AND c.type='post' AND r.meta_id=?
      ORDER BY c.published_at ASC, c.id ASC`).all(cat.id);
    const i = rows.findIndex(r => Number(r.id) === id);
    if (i < 0) return { prev: null, next: null };
    const map = r => ({ id: r.id, title: r.title, slug: r.slug });
    return { prev: rows[i - 1] ? map(rows[i - 1]) : null, next: rows[i + 1] ? map(rows[i + 1]) : null };
  }

  /* 外语页：标题取 poly_contents 的译文，顺序仍按中文主表的发布时间
     （译文之间没有独立的时间线，用主表排才稳定） */
  /* ★★ `${PUB()}` 是裸的（`status='publish' AND deleted_at IS NULL`），
     这里 **JOIN 了 poly_contents，它也有 status 列** → SQLite 报
     `ambiguous column name: status`，整页 500。

     2026-11-26 真踩了这一次：中文分支没 JOIN 就没事，我测中文过了、
     外语路径没测 → 上线后 198 个外语 URL 全 500。
     和上一轮"部署漏文件"是同一类错：**改了共用路径，只验了其中一条分支**。

     凡是 JOIN 了带 status 的表，一律写 `${PUB('c')}`（本文件其它地方就是这么写的，
     我这一处漏了）。 */
  const rows = d.prepare(`SELECT c.id, c.published_at, p.title, p.slug
    FROM contents c
    JOIN relationships r ON r.content_id=c.id
    LEFT JOIN poly_contents p ON p.group_id=c.id AND p.lang=?
    WHERE ${PUB('c')} AND c.type='post' AND r.meta_id=?
    ORDER BY c.published_at ASC, c.id ASC`).all(L, cat.id);
  const i = rows.findIndex(r => Number(r.id) === id);
  if (i < 0) return { prev: null, next: null };
  const map = r => (r.title ? { id: r.id, title: r.title, slug: r.slug } : null);
  return { prev: rows[i - 1] ? map(rows[i - 1]) : null, next: rows[i + 1] ? map(rows[i + 1]) : null };
}

function archiveMonths() {
  const d = open();
  return d.prepare(`SELECT pub_y y, pub_m m, COUNT(*) n FROM contents
    WHERE ${PUB()} AND type='post' AND pub_y>0 GROUP BY pub_y, pub_m ORDER BY pub_y DESC, pub_m DESC`).all();
}

function listByArchive(y, m, lang, page) {
  const d = open();
  const p = Math.max(1, page | 0);
  const off = (p - 1) * PER_PAGE;
  const w = m ? 'c.pub_y=? AND c.pub_m=?' : 'c.pub_y=?';
  const args = m ? [y, m] : [y];

  if (!lang || lang === DEFAULT_LANG) {
    const total = d.prepare(`SELECT COUNT(*) c FROM contents c WHERE ${PUB('c')} AND c.type='post' AND ${w}`).get(...args).c;
    const rows = d.prepare(`SELECT id,title,slug,excerpt,published_at,views FROM contents c
      WHERE ${PUB('c')} AND c.type='post' AND ${w}
      ORDER BY published_at DESC, id DESC LIMIT ? OFFSET ?`).all(...args, PER_PAGE, off);
    return { rows: rows.map(r => ({ ...r, lang: DEFAULT_LANG })), total, page: p, perPage: PER_PAGE, pages: Math.max(1, Math.ceil(total / PER_PAGE)) };
  }

  const cond = `p.lang=? AND p.status='publish' AND ${PUB('c')} AND c.type='post' AND ${w}`;
  const total = d.prepare(`SELECT COUNT(*) c FROM poly_contents p JOIN contents c ON c.id=p.group_id WHERE ${cond}`).get(lang, ...args).c;
  const rows = d.prepare(`SELECT p.group_id AS id, p.title, p.slug, p.excerpt, c.published_at, c.views
    FROM poly_contents p JOIN contents c ON c.id=p.group_id WHERE ${cond}
    ORDER BY c.published_at DESC, c.id DESC LIMIT ? OFFSET ?`).all(lang, ...args, PER_PAGE, off);
  return { rows: rows.map(r => ({ ...r, lang })), total, page: p, perPage: PER_PAGE, pages: Math.max(1, Math.ceil(total / PER_PAGE)) };
}


function search(q, lang, page, opts) {
  const d = open();
  const kw = String(q || '').trim().slice(0, 80);
  if (!kw) return { rows: [], total: 0, page: 1, perPage: PER_PAGE, pages: 1, q: '', plan: null };
  const p = Math.max(1, page | 0);
  const off = (p - 1) * PER_PAGE;

  const A = require('./search');
  const { phrases, grams } = A.analyze(kw);
  const termsL1 = phrases.length ? phrases : [kw];
  const termsL2 = grams.length ? grams : [];

  const isDefault = !lang || lang === DEFAULT_LANG;
  const T = isDefault ? 'contents' : 'poly_contents p JOIN contents c ON c.id=p.group_id';
  const fTitle = isDefault ? 'title' : 'p.title';
  const fExcerpt = isDefault ? 'excerpt' : 'p.excerpt';
  const fContent = isDefault ? 'content' : 'p.content';
  const where0 = isDefault
    ? `${PUB()} AND type='post'`
    : `p.lang=? AND p.status='publish' AND ${PUB('c')} AND c.type='post'`;
  const baseArgs = isDefault ? [] : [lang];

  const esc = v => v.replace(/[\\%_]/g, ch => '\\' + ch);
  const like = v => '%' + esc(v) + '%';

  function layer(terms) {
    const conds = [];
    const args = [];
    const score = [];
    for (const t of terms) {
      const L = like(t);
      conds.push(`(${fTitle} LIKE ? ESCAPE '\\' OR ${fExcerpt} LIKE ? ESCAPE '\\' OR ${fContent} LIKE ? ESCAPE '\\')`);
      args.push(L, L, L);
      score.push(`(CASE WHEN ${fTitle} LIKE ? ESCAPE '\\' THEN 10 ELSE 0 END`
        + ` + CASE WHEN ${fExcerpt} LIKE ? ESCAPE '\\' THEN 4 ELSE 0 END`
        + ` + CASE WHEN ${fContent} LIKE ? ESCAPE '\\' THEN 1 ELSE 0 END)`);
    }
    return { conds, score };
  }

  function build(terms, mode) {
    const scoreExpr = [];
    const scoreArgs = [];
    const conds = [];
    const whereArgs = [];
    const hitExpr = [];
    const hitArgs = [];
    for (const t of terms) {
      const L = like(t);
      scoreExpr.push(`(CASE WHEN ${fTitle} LIKE ? ESCAPE '\\' THEN 10 ELSE 0 END`
        + ` + CASE WHEN ${fExcerpt} LIKE ? ESCAPE '\\' THEN 4 ELSE 0 END`
        + ` + CASE WHEN ${fContent} LIKE ? ESCAPE '\\' THEN 1 ELSE 0 END)`);
      scoreArgs.push(L, L, L);
      const one = `(${fTitle} LIKE ? ESCAPE '\\' OR ${fExcerpt} LIKE ? ESCAPE '\\' OR ${fContent} LIKE ? ESCAPE '\\')`;
      conds.push(one);
      whereArgs.push(L, L, L);
      hitExpr.push(`(CASE WHEN ${one} THEN 1 ELSE 0 END)`);
      hitArgs.push(L, L, L);
    }
    return {
      score: scoreExpr.join(' + '), scoreArgs,
      cond: conds.join(mode === 'and' ? ' AND ' : ' OR '), whereArgs,
      hit: hitExpr.join(' + '), hitArgs,
    };
  }

  const wholeL = like(kw);
  const wholeScore = `(CASE WHEN ${fTitle} LIKE ? ESCAPE '\\' THEN 30 ELSE 0 END)`;
  const wholeArgs = [wholeL];

  const l1 = build(termsL1, 'and');
  const l2 = termsL2.length ? build(termsL2, 'any') : null;
  const needHits = termsL2.length ? Math.max(1, Math.ceil(termsL2.length * 0.6)) : 0;

  const cols = isDefault
    ? 'id, title, slug, excerpt, published_at, views'
    : 'p.group_id AS id, p.title, p.slug, p.excerpt, c.published_at, c.views';

  function runLayer(L, extraScore, extraArgs) {
    const hitSel = L.hit ? `, (${L.hit}) AS hits` : ', 0 AS hits';
    const sql = `SELECT ${cols}, (${L.score}${extraScore ? ' + ' + extraScore : ''}) AS score${hitSel}
      FROM ${T} WHERE ${where0} AND (${L.cond})
      ORDER BY score DESC, published_at DESC, id DESC`;
    const args = [...L.scoreArgs, ...extraArgs, ...(L.hitArgs || []), ...baseArgs, ...L.whereArgs];
    const rows = d.prepare(sql).all(...args);
    return new Map(rows.map(r => [r.id, r]));
  }

  let merged = runLayer(l1, wholeScore, wholeArgs);
  const n1 = merged.size;
  let n2 = 0;

  if (merged.size < 3 && l2) {
    const raw = runLayer(l2, wholeScore, wholeArgs);
    const m2 = new Map([...raw].filter(([, row]) => (row.hits || 0) >= needHits));
    n2 = m2.size;
    for (const [id, row] of m2) {
      const old = merged.get(id);
      if (old) old.score = old.score + row.score;
      else { row.score = row.score - 5; merged.set(id, row); }
    }
  }
  const plan = n1 && n2 ? 'phrase+gram' : n1 ? 'phrase' : n2 ? 'gram' : 'none';

  /* ★ 付费墙排除（2026-12-12，P2-2）。
     搜索是在 `content` 上做 LIKE 的 —— 也就是说，**正文里的词能命中**。
     不排掉的话，搜一个只出现在付费墙内的词，这篇文章会出现在结果里：
     等于把"某篇付费文章提到了 X"这件事免费送出去。
     ★ 在内存里过滤而不是拼进 SQL：这里本来就 `ORDER BY score DESC` 全量取，
       再拼一段 `NOT IN (?,?,…)` 会随文章数增长把 SQL 撑爆。
       total 用的是过滤后的长度，所以"共 N 条结果"不会把看不见的算进去。 */
  const ban = new Set(((opts && opts.exclude) || []).map(Number));
  const all = [...merged.values()]
    .filter(r => !ban.has(Number(r.id)))
    .sort((a, b) => (b.score - a.score) || String(b.published_at).localeCompare(String(a.published_at)));
  const total = all.length;
  const rows = all.slice(off, off + PER_PAGE).map(r => ({ ...r, lang: isDefault ? DEFAULT_LANG : lang }));

  return {
    rows, total, page: p, perPage: PER_PAGE,
    pages: Math.max(1, Math.ceil(total / PER_PAGE)),
    q: kw,
    terms: { phrases: termsL1, grams: termsL2 },
    plan,
  };
}

function siteCounts() {
  const d = open();
  return {
    posts: d.prepare(`SELECT COUNT(*) c FROM contents WHERE ${PUB()} AND type='post'`).get().c,
    pages: d.prepare(`SELECT COUNT(*) c FROM contents WHERE ${PUB()} AND type='page'`).get().c,
    views: d.prepare(`SELECT COALESCE(SUM(views),0) v FROM contents WHERE ${PUB()}`).get().v,
  };
}

function latest(lang, n) {
  return listPosts(lang, 1, { perPage: n || 8 }).rows;
}

module.exports = {
  open, reload, options, opt, optL, num, languages, i18nOn,
  /* ★ PUB 必须导出（2026-12-04）：`feed.js` / `layout.js` / `views.js` 里有十几处
     手写 SQL 直接查 contents，绕过了本文件的 30 处改造 —— 那些地方就是内容串站的口子。
     导出之后，凡是查 contents 的地方都该拼 `D.PUB()`，不许再手写
     `status='publish' AND deleted_at IS NULL`。 */
  PUB,
  /* ★ blogCond / metaCond 也导出（2026-12-04 博主后台）：
     `admin-db.js` 是**另一条读路径**（写操作也走它），它不经过 PUB。
     后台不加隔离的后果比前台严重得多：博主在「文章」里看见主站 266 篇，
     点进去还能改、能删。所以后台必须拼**同一份**条件 —— 各写一份必然分叉。 */
  blogCond: _blogCond,
  metaCond: _metaCond,
  /* ★ cacheKey 必须导出（2026-12-04）：任何模块级 Map 缓存都要按博客分键，
     否则就是"串站且自愈"的隐蔽 bug。详见上面 cacheKey 的注释。 */
  cacheKey,
  listPosts, findBySlug, translations,
  metaBySlug, metaName, metaSlug, listByMeta, topByMeta, categories, tags, allTags, metasOf, factsOf,
  archiveMonths, listByArchive, adjacentOf,
  search, latest, siteCounts, navCounts,
  PER_PAGE, DEFAULT_LANG,
};

'use strict';
/* ============================================================================
   多租户博客：一个进程、一份库、N 个子域博客（2026-12-04，茶客 chake.org）
   ----------------------------------------------------------------------------
   老吕要的：chake 每个注册用户自动得到一个 `<名字>.chake.org` 的独立茶博客。

   ★ 为什么不做「一人一实例」：
     10 个子域 = 10 个容器 × ~40MB + 10 份备份 + 10 次升级。
     43 那台只有 2G 内存，跑不动；而且 266 篇文章要维护 10 套库，分久必合必然出事。
     所以：**一份库，内容表加 `blog_id`，按请求的 Host 决定"这一条请求算哪个博客"**。

   ★★ 隔离的唯一正确位置是**查询层**，不是视图层。
     视图里写 `if (row.blog_id === cur) return ''` 是这类改造最经典的翻车方式：
     二十个页面里总有一个忘了加 → "别人家的文章出现在我博客里"，
     而页面 200、没有报错、肉眼要翻到第三页才发现。

     所以这里的做法是：把过滤条件做成**动态常量** `D.PUB`。
     `db.js` 里 30 处查询全都写的是 `${PUB}` 或 `c.${PUB}`，
     于是只要 `blogId()` 返回当前博客，**所有查询自动带上隔离条件**，
     新增查询也不可能漏 —— 除非有人手动绕过 `PUB`（闸门会抓）。

   ★★★ 为什么用 AsyncLocalStorage 而不是模块级变量：
     模块级 `currentBlog = 1` 在并发请求下会被别的请求覆盖
     （A 查着文章，B 进来了，A 的后续查询就带上 B 的 blog_id）。
     症状是"偶发串内容"，最难复现。ALS 按异步调用链隔离，天然正确。

   ★ 回滚开关：环境变量 `BLOG_DOMAIN` 留空 = **完全关闭多租户**，
     行为与改造前逐字节一致（所有请求都算 1 号博客 = 主站）。
     出问题清一个环境变量重启即可，不用改代码。
   ========================================================================== */

const { DatabaseSync } = require('node:sqlite');
const { AsyncLocalStorage } = require('node:async_hooks');
const path = require('path');

const DB_FILE = process.env.CONTENT_DB || path.join(__dirname, '..', 'data', 'content.db');

/** 主域，例 `chake.org`。留空 = 关闭多租户（主站单博客模式）。 */
function baseDomain() {
  return String(process.env.BLOG_DOMAIN || '')
    .trim().toLowerCase()
    .replace(/^https?:\/\//, '').replace(/\/.*$/, '').replace(/:\d+$/, '');
}

/** 聚合页子域（跨博客取精选，全站唯一允许跨租户读的地方） */
const AGG_SUB = 'blog';

/**
 * 保留子域：这些**不当博客用**。
 * ★ 必须是白名单式的"先查保留再查库"：如果反过来先查库，
 *   哪天有人在后台把博客子域改成 `admin`，就把后台整个顶掉了。
 */
const RESERVED = new Set([
  'www', 'wap', 'm', 'v', 'api', 'admin', 'blog', 'stat', 'static', 'assets',
  'img', 'img1', 'mail', 'smtp', 'pop', 'imap', 'ns', 'ns1', 'ns2', 'mx',
  'ftp', 'ssh', 'dev', 'test', 'staging', 'demo', 'cdn', 'download', 'docs',
]);

/* ── 库连接 ────────────────────────────────────────────────────────────────
   ★ 这里必须自带一个**可写**连接：db.js 是 readOnly 打开的，
     ALTER TABLE 会直接抛错。各模块各开各的写连接是本项目既有做法
     （local-auth / comments / user-db 都这么干）。 */
let wdb = null;
function w() {
  if (wdb) return wdb;
  wdb = new DatabaseSync(DB_FILE);
  wdb.exec('PRAGMA busy_timeout = 5000');
  return wdb;
}

let _ensured = false;

/**
 * 建表 + 补列。幂等，只真跑一次。
 *
 * ★ `contents.blog_id` 与 `metas.blog_id` 都给 DEFAULT 1：
 *   存量内容全部归 1 号博客。主站（laolv.org 等）永远是 1 号，
 *   所以这个 DEFAULT 让**没设 BLOG_DOMAIN 的站行为完全不变** —— 这才是能上生产的前提。
 */
function ensure() {
  if (_ensured) return true;
  try {
    const d = w();
    d.exec(`CREATE TABLE IF NOT EXISTS blogs (
      id         INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id    INTEGER NOT NULL DEFAULT 0,
      subdomain  TEXT    NOT NULL UNIQUE,
      title      TEXT    NOT NULL DEFAULT '',
      desc       TEXT    NOT NULL DEFAULT '',
      status     TEXT    NOT NULL DEFAULT 'open',
      created_at INTEGER NOT NULL DEFAULT 0
    )`);
    d.exec(`CREATE INDEX IF NOT EXISTS idx_blogs_sub ON blogs(subdomain)`);

    const cols = (t) => {
      try { return d.prepare(`PRAGMA table_info(${t})`).all().map(c => c.name); }
      catch (e) { return []; }
    };
    for (const t of ['contents', 'metas']) {
      const cs = cols(t);
      if (!cs.length) continue;                       // 表还没建（空库首次启动）
      if (!cs.includes('blog_id')) {
        /* ★ 不能写 `NOT NULL`：SQLite 的 ALTER TABLE ADD COLUMN 加 NOT NULL
           必须带常量默认值，而这里就要 DEFAULT 1 —— 带上没问题，
           但更稳妥的是允许 NULL 再回填，避免老版本 SQLite 的限制。 */
        d.exec(`ALTER TABLE ${t} ADD COLUMN blog_id INTEGER DEFAULT 1`);
      }
      d.exec(`UPDATE ${t} SET blog_id = 1 WHERE blog_id IS NULL`);
      d.exec(`CREATE INDEX IF NOT EXISTS idx_${t}_blog ON ${t}(blog_id)`);
    }

    /* 1 号博客 = 主站。没有它的话所有 `blog_id=1` 的内容没有归属记录。 */
    d.prepare(`INSERT OR IGNORE INTO blogs (id, user_id, subdomain, title, desc, status, created_at)
      VALUES (1, 0, '', ?, ?, 'open', ?)`)
      .run('主站', '', Math.floor(Date.now() / 1000));

    _ensured = true;
    return true;
  } catch (e) {
    console.error('[blog-host] 建表失败:', e && e.message);
    return false;
  }
}
ensure();

/* ── Host 解析 ─────────────────────────────────────────────────────────── */

function hostOf(req) {
  const raw = String((req && req.headers
    && (req.headers['x-forwarded-host'] || req.headers.host)) || '');
  return raw.split(',')[0].trim().toLowerCase()
    .replace(/:\d+$/, '');
}

/**
 * Host → 期望的博客子域。返回：
 *   { kind:'tenant', sub }  某个子域博客
 *   { kind:'agg' }          聚合页
 *   null                    不是本域的子域（主站 / IP 直连 / 健康检查）
 */
function shape(host) {
  const base = baseDomain();
  if (!base || !host || host === base) return null;
  if (host === 'www.' + base || host === 'v.' + base) return null;
  if (!host.endsWith('.' + base)) return null;             // 别的域名，不管
  const sub = host.slice(0, -(base.length + 1));
  if (!sub || sub.includes('.')) return null;              // a.b.chake.org 不算
  if (sub === AGG_SUB) return { kind: 'agg' };
  if (RESERVED.has(sub)) return null;
  return { kind: 'tenant', sub };
}

/* ── blog 查询（带 60 秒缓存）──────────────────────────────────────────────
   ★ 为什么要缓存：每个请求都要按子域查一次库，而子域几乎不变。
     缓存键是 subdomain，命中率接近 100%。TTL 60 秒 —— 后台改标题后最多一分钟生效，
     比"重启才生效"好，也不会让缓存变成一致性陷阱。 */
const _cache = new Map();
const CACHE_TTL = 60 * 1000;

function blogBySub(sub) {
  const k = String(sub || '').toLowerCase();
  if (!k) return null;
  const hit = _cache.get(k);
  if (hit && Date.now() - hit.at < CACHE_TTL) return hit.row;
  let row = null;
  try {
    row = w().prepare('SELECT * FROM blogs WHERE subdomain = ?').get(k) || null;
  } catch (e) { row = null; }
  _cache.set(k, { row, at: Date.now() });
  return row;
}

function blogById(id) {
  try { return w().prepare('SELECT * FROM blogs WHERE id = ?').get(Number(id) || 0) || null; }
  catch (e) { return null; }
}

/* ── 按账号查博客（2026-12-04 老吕第 2 条）─────────────────────────────────
   「登录之后要判断，如果没有开通博客，就提示可以开通博客。
     如果已经开通了博客，就应该有管理页面。」

   ★ 为什么带缓存：这个函数会被**每一次页面渲染**调用 —— 页头右上角那颗
     按钮要显示「开通博客」还是「我的博客」。不做缓存等于每个 PV 多一次库查询。
   ★ TTL 只有 30 秒（比 blogBySub 的 60 秒短）：开通是一个**用户正在等着看
     结果**的动作，他提交完就要看到「我的博客」，不能等一分钟。
     创建路径里还会主动清缓存（见 createBlog），所以正常情况根本用不到 TTL。
   ★ 只认 status='open'：关掉的博客对用户等于没有，回去让他重新挑名字
     比带他进一个 404 的后台好。 */
const _ucache = new Map();
const UCACHE_TTL = 30 * 1000;

function blogOfUser(uid) {
  const id = Number(uid) || 0;
  if (!id) return null;                       // 匿名/主站账号 → 没有博客
  const hit = _ucache.get(id);
  if (hit && Date.now() - hit.at < UCACHE_TTL) return hit.row;
  let row = null;
  try {
    row = w().prepare("SELECT * FROM blogs WHERE user_id = ? AND status = 'open' ORDER BY id LIMIT 1")
      .get(id) || null;
  } catch (e) { row = null; }
  _ucache.set(id, { row, at: Date.now() });
  return row;
}

/** 全部博客（聚合页 / 后台列表用） */
function listBlogs(limit) {
  const n = Math.max(1, Math.min(1000, (limit | 0) || 200));
  try {
    return w().prepare(`SELECT b.*, COUNT(c.id) AS posts
      FROM blogs b LEFT JOIN contents c ON c.blog_id = b.id AND c.status='publish' AND c.deleted_at IS NULL
      GROUP BY b.id HAVING posts > 0 OR b.id = 1
      ORDER BY posts DESC, b.id LIMIT ?`).all(n);
  } catch (e) { return []; }
}

/* 子域格式：小写字母数字开头结尾，中间允许 - 和 _，总长 3~30。
   ★ 允许下划线是因为老站的实际子域就是 `banshan_tea` 这种 —— 迁就存量数据，
     不去改人家的地址（改了就是对所有老用户一次链接失效）。 */
const SUB_RE = /^[a-z0-9][a-z0-9_-]{1,28}[a-z0-9]$/;

/**
 * 跨博客的最近更新（**全站唯一允许跨租户读内容的地方**，聚合页专用）。
 *
 * ★ 单独开一个函数而不是"把 blogId 置 0 再调 db.js"：
 *   置 0 是全局副作用，一旦某个路径忘了复位，后面所有查询都不隔离了。
 *   显式一行 SQL 反而更安全 —— 它自带 `TOP` 语义，不可能被复用成列表页。
 */
function recentAcrossBlogs(limit) {
  const n = Math.max(1, Math.min(100, (limit | 0) || 20));
  try {
    return w().prepare(`SELECT c.id, c.title, c.slug, c.excerpt, c.published_at,
        c.blog_id, COALESCE(b.subdomain,'') AS sub
      FROM contents c LEFT JOIN blogs b ON b.id = c.blog_id
      WHERE c.status='publish' AND c.deleted_at IS NULL AND c.type='post'
        AND COALESCE(b.status,'open')='open'
      ORDER BY c.published_at DESC, c.id DESC LIMIT ?`).all(n);
  } catch (e) { return []; }
}

/** 子域合法性（建博客 / 改子域都要过这一关） */
function validSub(sub) {
  const s = String(sub || '').toLowerCase();
  if (!SUB_RE.test(s)) return false;
  if (RESERVED.has(s)) return false;
  return true;
}

function forget(sub) { _cache.delete(String(sub || '').toLowerCase()); }

/**
 * 建博客。已存在就返回原行（幂等）。
 * ★ 子域小写归一：`Banshan_Tea` 和 `banshan_tea` 在 Host 里是同一个，不归一会撞唯一键。
 */
function createBlog(o) {
  const d = w();
  const sub = String((o && o.subdomain) || '').toLowerCase().trim();
  if (!validSub(sub)) return { ok: false, err: 'invalid-subdomain' };
  const cur = blogBySub(sub);
  if (cur) return { ok: true, row: cur, existed: true };
  const now = Math.floor(Date.now() / 1000);
  try {
    d.prepare(`INSERT INTO blogs (user_id, subdomain, title, desc, status, created_at)
      VALUES (?,?,?,?, 'open', ?)`)
      .run(Number(o.user_id) || 0, sub, String(o.title || sub), String(o.desc || ''), now);
  } catch (e) { return { ok: false, err: e && e.message }; }
  forget(sub);
  /* ★ 按用户的缓存也要清（2026-12-04）：不清的话，注册/申领那一刻
     页头还在说「开通博客」，而库里明明已经有了 —— 用户会以为没成功。 */
  _ucache.clear();
  return { ok: true, row: blogBySub(sub), existed: false };
}

/* ── 请求作用域 ────────────────────────────────────────────────────────── */

const als = new AsyncLocalStorage();
const DEFAULT_ID = 1;

/** 当前请求的 blog_id（没进作用域 = 主站 1）。db.js 的 PUB 就吃这个。 */
function blogId() {
  const s = als.getStore();
  return s && s.id ? s.id : DEFAULT_ID;
}

/** 聚合页模式：不按博客过滤（全站唯一跨租户读的入口） */
function isAgg() {
  const s = als.getStore();
  return !!(s && s.agg);
}

/** 当前请求的博客行（主站模式下返回 1 号行，可能为 null） */
function current() {
  const s = als.getStore();
  return s ? s.blog : null;
}

/** 当前博客的对外基址，例 `https://banshan_tea.chake.org`；主站返回 ''（调用方用 ORIGIN） */
function currentOrigin() {
  const s = als.getStore();
  if (!s || !s.sub) return '';
  const base = baseDomain();
  if (!base) return '';
  return 'https://' + s.sub + '.' + base;
}

/**
 * 在博客作用域里跑 fn。
 * `resolved` 由 `resolve()` 给出；`resolved.miss` 为真表示"子域指向一个不存在的博客"。
 */
function runWith(resolved, fn) {
  const store = {
    id: resolved.id || DEFAULT_ID,
    sub: resolved.sub || '',
    blog: resolved.blog || null,
    agg: !!resolved.agg,
    miss: !!resolved.miss,
  };
  return als.run(store, fn);
}

/** 解析请求属于哪个博客（不查账号中心，纯本地判断，快） */
function resolve(req) {
  if (!baseDomain()) return { id: DEFAULT_ID };       // 多租户关闭
  const sh = shape(hostOf(req));
  if (!sh) return { id: DEFAULT_ID };                  // 主站
  if (sh.kind === 'agg') return { id: 0, agg: true };
  const row = blogBySub(sh.sub);
  if (!row) return { id: DEFAULT_ID, sub: sh.sub, miss: true };
  if (String(row.status) === 'closed') return { id: DEFAULT_ID, sub: sh.sub, miss: true };
  return { id: row.id, sub: sh.sub, blog: row };
}

/* ── 懒开通（"注册即自动开通博客"）──────────────────────────────────────────
   ★ 为什么不做"注册时回调建博客"：
     注册发生在 accountd（论坛和博客共用一套账号），让它反过来调博客服务，
     就多了一条"注册成功但建博客失败"的中间态 —— 用户注册了却没有博客，
     还要人来补。懒开通没有这个中间态：**第一次访问就是创建时机**，
     成功即有、失败则下次访问再试，永远不会留下半成品。

   ★★ 但必须**在进入作用域之前**完成（所以是 async 函数，且只能在
     `http.createServer` 里 await）。进了作用域再 await 就晚了 ——
     那之前的查询已经按错博客读过一遍。 */
async function lookupUser(name) {
  const base = String(process.env.ACCOUNTD || '').replace(/\/$/, '');
  if (!base) return null;
  const url = base + '/api/users/by-name/' + encodeURIComponent(name);
  try {
    const r = await fetch(url, { signal: AbortSignal.timeout(4000) });
    if (!r.ok) return null;
    const j = await r.json();
    return (j && j.ok && j.user) ? j.user : null;
  } catch (e) { return null; }        // 账号中心不可达 → 当作"不存在"，走 404
}

/**
 * 解析 + 懒开通。有网络调用，所以只能在请求入口 await。
 * 开通出来的博客名默认用账号昵称，没有昵称就用子域。
 */
async function resolveAsync(req) {
  const r = resolve(req);
  if (!r.miss || !r.sub) return r;
  if (!validSub(r.sub)) return r;                       // 子域本身就不合法，别去打扰账号中心
  /* ★ 懒开通也要过业务的四条闸（2026-12-04，docs/茶客-主题重构说明.md §5.2）。
     不设这一关的话，「1–4 位禁注」就是个摆设：一个叫 `abcd` 的账号注册完，
     只要访问 abcd.chake.org 就自动把 4 位地址占掉了 —— 而这正是那道闸要防的事。
     ★ 只拦长度与品牌/系统词，**不查库**（下面 createBlog 自己会查）：
       这里每多一次查询，就多一次"域名解析路径依赖数据库"的耦合。
     ★ 被拦下时返回 miss（404），不是抛错：这类账号需要先自己挑一个名字，
       而那件事在 /domains 里做（P1-2）。 */
  const SUBC = require('./subdomain');
  const fm = SUBC.format(r.sub, { RESERVED });
  if (!fm.ok) {
    if (fm.code === 'too-short' || fm.code === 'brand' || fm.code === 'reserved') {
      console.error('[blog-host] 不自动开通（' + fm.code + '）：' + r.sub + ' —— ' + fm.msg);
    }
    return r;
  }
  const u = await lookupUser(r.sub);
  if (!u) return r;                                     // 真没这个人 → 保持 miss
  const c = createBlog({
    user_id: u.id, subdomain: r.sub,
    title: String(u.nickname || u.username || r.sub),
    desc: String(u.bio || ''),
  });
  if (!c.ok || !c.row) return r;
  return { id: c.row.id, sub: r.sub, blog: c.row };
}

module.exports = {
  baseDomain, AGG_SUB, RESERVED, validSub,
  ensure, hostOf, shape, resolve, resolveAsync, lookupUser,
  blogBySub, blogById, blogOfUser, listBlogs, createBlog, forget, recentAcrossBlogs,
  blogId, isAgg, current, currentOrigin, runWith,
  DB_FILE,
};

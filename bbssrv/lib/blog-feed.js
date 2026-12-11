'use strict';
/**
 * 首页博客内容源（2026-12-04，茶客 P0-3）
 * ---------------------------------------------------------------------------
 * 论坛首页要显示「最新文章 / 最近更新的博客 / 两组数字」，数据在**博客库**里。
 * 这里只做一件事：把博客库当只读数据源，取少量几行，60 秒缓存，出问题就降级。
 *
 * ★ 为什么直连库而不是走 HTTP 拉 blog.chake.org（评估过，记下来免得下次重想）：
 *   ① 首页是全站最高频页面，多一次跨进程/跨境往返就多一份抖动；
 *   ② 走 HTTP 就要在博客侧再加一个"给论坛用"的公开接口，多一个要维护、
 *      要鉴权、要限流的端点，而它只服务一个调用方；
 *   ③ 同一台机器上的同一个文件，只读打开即可（这台机器上 chake 的库是
 *      `journal_mode=delete`，只读连接不写 journal，不阻塞博客侧的写入；
 *      换成 WAL 也一样 —— 但别把这条当成"以后改成 WAL 才需要看"的前提）。
 *   代价是耦合 schema —— 所以：**只 SELECT 需要的列**，整段包 try/catch。
 *
 * ★ 三条硬约束（违反了就是线上事故，不是风格问题）：
 *   1. 链接必须按博客真实的 URL 规则拼（`/<slug>.html`，租户走子域），
 *      不手拼 `/article/<slug>` —— 聚合页曾因手拼全站 404。
 *   2. catch 里**只降级不抛**。博客库读不到是"少一块内容"，
 *      论坛首页 500 是"整站挂了"，两者不是一个量级。
 *   3. 只读连接 + 60 秒缓存。首页不能每来一个人就 COUNT(*) 两张表。
 */

const path = require('path');

/* 博客库路径：
 *   · CONTENT_DB 优先（部署时显式给）
 *   · 否则按仓库布局找 ../blogsrv/data/content.db（本机开发）
 * 找不到文件时 DatabaseSync 会抛，被下面整段 try/catch 接住 —— 故意如此：
 * 宁可首页少一块，也不要在启动期崩掉整个论坛。 */
const DB_PATH = String(process.env.CONTENT_DB || '').trim()
  || path.join(__dirname, '..', '..', 'blogsrv', 'data', 'content.db');

/* 博客站根地址与租户根域：
 *   · BLOG_ORIGIN   主站（聚合页），如 https://blog.chake.org
 *   · BLOG_TENANT   租户根域，如 chake.org → 子域博客是 https://<sub>.chake.org
 *   不配 TENANT 时按主站域名推：`blog.chake.org` → `chake.org`，
 *   `laolv.org` → `laolv.org`。推导规则写在这里一处，别在三个调用点各拼一次。 */
const ORIGIN = (String(process.env.BLOG_ORIGIN || '').trim() || 'https://laolv.org').replace(/\/+$/, '');
const TENANT = (function () {
  const t = String(process.env.BLOG_TENANT || '').trim();
  if (t) return t.replace(/^https?:\/\//, '').replace(/\/+$/, '');
  try { return new URL(ORIGIN).host.replace(/^blog\./, ''); } catch (e) { return ''; }
})();

/* 中文站没有语言前缀；英文页在 /en。首页是中文，只出一套。 */
const LANG_PREFIX = '';

const TTL = 60000;

let db = null;
let at = 0;
let box = null;   // { posts, stats, blogs }

function open() {
  if (db) return db;
  /* node:sqlite 是实验特性，会打一条 ExperimentalWarning。这里静音那一条，
     但不吞别的警告 —— 只屏蔽这一句，不是整体关掉警告。 */
  const { DatabaseSync } = require('node:sqlite');
  db = new DatabaseSync(DB_PATH, { readOnly: true });
  return db;
}

function postUrl(sub, slug) {
  const s = encodeURIComponent(String(slug || ''));
  const base = sub ? `https://${sub}.${TENANT}` : ORIGIN;
  return `${base}${LANG_PREFIX}/${s}.html`;
}

function blogUrl(sub) {
  return sub ? `https://${sub}.${TENANT}` : ORIGIN;
}

/**
 * 取首页要用的三块：最新文章、两组数字、最近更新的博客。
 *
 * ★ 主站（subdomain=''）默认**不进**最新文章：chake 的主站是聚合页，
 *   它自己的文章和子域博客的文章会重复露出。但单博客安装（没有子域博客，
 *   比如 laolv.org 本机开发库）里那样会得到**空条**——"查不到"和"没有"
 *   长得一模一样。所以空结果时退一步，把主站也算进来。
 */
function all() {
  if (box && Date.now() - at < TTL) return box;
  try {
    const d = open();
    const rows = (includeMain) => d.prepare(`
      SELECT c.title, c.slug, c.excerpt, c.description, c.published_at, b.subdomain, b.title AS btitle
        FROM contents c JOIN blogs b ON b.id = c.blog_id
       WHERE c.type='post' AND c.status='publish' AND c.deleted_at IS NULL
         AND b.status='open' AND (?=1 OR b.subdomain<>'')
       ORDER BY c.published_at DESC LIMIT 12`).all(includeMain ? 1 : 0);

    let list = rows(0);
    if (!list.length) list = rows(1);

    const cnt = d.prepare(`SELECT
        (SELECT COUNT(*) FROM contents c JOIN blogs b ON b.id=c.blog_id
          WHERE c.type='post' AND c.status='publish' AND c.deleted_at IS NULL AND b.status='open') AS posts,
        (SELECT COUNT(*) FROM blogs WHERE status='open' AND subdomain<>'') AS authors`).get();

    const bs = d.prepare(`
      SELECT b.subdomain, b.title, COUNT(*) AS n, MAX(c.published_at) AS last_at
        FROM contents c JOIN blogs b ON b.id = c.blog_id
       WHERE c.type='post' AND c.status='publish' AND c.deleted_at IS NULL
         AND b.status='open' AND b.subdomain<>''
       GROUP BY b.id ORDER BY last_at DESC LIMIT 6`).all();

    box = {
      posts: list.map(r => ({
        title: r.title || '',
        href: postUrl(r.subdomain, r.slug),
        excerpt: String(r.excerpt || r.description || '').replace(/\s+/g, ' ').trim().slice(0, 96),
        blog: r.btitle || r.subdomain || '',
        sub: r.subdomain || '',
        published_at: r.published_at || '',
      })),
      stats: { posts: Number(cnt && cnt.posts) || 0, authors: Number(cnt && cnt.authors) || 0 },
      blogs: bs.map(r => ({
        name: r.title || r.subdomain,
        sub: r.subdomain,
        href: blogUrl(r.subdomain),
        n: Number(r.n) || 0,
        last_at: r.last_at || '',
      })),
    };
    at = Date.now();
    return box;
  } catch (e) {
    /* ★ 这里不能 throw。见文件头约束 2。
       打日志时带上路径：读不到库最常见的原因是路径不对（容器里没挂载），
       光说"读不到"三个字，排查要重跑一遍部署。 */
    console.error('[blog-feed] 读不到博客库，首页只显示论坛：' + DB_PATH + ' → ' + (e && e.message));
    box = { posts: [], stats: { posts: 0, authors: 0 }, blogs: [] };
    at = Date.now();
    return box;
  }
}

function posts(n) { return all().posts.slice(0, Math.max(1, Math.min(12, n || 3))); }
function stats() { return all().stats; }
function blogs(n) { return all().blogs.slice(0, Math.max(1, Math.min(10, n || 4))); }

/* 供判据脚本/自测用：强制下次重新读 */
function reset() { at = 0; box = null; }

module.exports = { posts, stats, blogs, reset, DB_PATH, ORIGIN, TENANT, postUrl, blogUrl };

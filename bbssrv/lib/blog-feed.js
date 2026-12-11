'use strict';


const path = require('path');


const DB_PATH = String(process.env.CONTENT_DB || '').trim()
  || path.join(__dirname, '..', '..', 'blogsrv', 'data', 'content.db');


const ORIGIN = (String(process.env.BLOG_ORIGIN || '').trim() || String(process.env.PUBLIC_ORIGIN || '').trim()).replace(/\/+$/, '');
const TENANT = (function () {
  const t = String(process.env.BLOG_TENANT || '').trim();
  if (t) return t.replace(/^https?:\/\//, '').replace(/\/+$/, '');
  try { return new URL(ORIGIN).host.replace(/^blog\./, ''); } catch (e) { return ''; }
})();


const LANG_PREFIX = '';

const TTL = 60000;

let db = null;
let at = 0;
let box = null;   

function open() {
  if (db) return db;
  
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
    
    console.error('[blog-feed] 读不到博客库，首页只显示论坛：' + DB_PATH + ' → ' + (e && e.message));
    box = { posts: [], stats: { posts: 0, authors: 0 }, blogs: [] };
    at = Date.now();
    return box;
  }
}

function posts(n) { return all().posts.slice(0, Math.max(1, Math.min(12, n || 3))); }
function stats() { return all().stats; }
function blogs(n) { return all().blogs.slice(0, Math.max(1, Math.min(10, n || 4))); }


function reset() { at = 0; box = null; }

module.exports = { posts, stats, blogs, reset, DB_PATH, ORIGIN, TENANT, postUrl, blogUrl };

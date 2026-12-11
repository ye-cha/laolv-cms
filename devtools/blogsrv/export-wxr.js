'use strict';


const fs = require('fs');
const path = require('path');
const D = require('../../blogsrv/lib/db');
const MD = require('../../blogsrv/lib/md');


const argv = process.argv.slice(2);
const arg = (name, dflt) => {
  const i = argv.indexOf('--' + name);
  return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : dflt;
};
const OUT_DIR = arg('out', path.join(__dirname, '..', '..', 'tmp', 'laolv-export'));
const LANG = arg('lang', 'zh');                       
const SITE = (arg('site', '') || '').replace(/\/+$/, '');
const ORIGIN = 'https://laolv.org';

function esc(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&apos;');
}

function cdata(s) {
  return '<![CDATA[' + String(s == null ? '' : s).replace(/]]>/g, ']]]]><![CDATA[>') + ']]>';
}

function rfc822(v) {
  const d = v ? new Date(String(v).replace(' ', 'T') + (String(v).length <= 19 ? 'Z' : '')) : new Date(0);
  if (isNaN(d.getTime())) return new Date(0).toUTCString();
  return d.toUTCString();
}

function wpDate(v) {
  if (!v) return '1970-01-01 00:00:00';
  return String(v).replace('T', ' ').slice(0, 19);
}


function wpDateBj(v) {
  if (!v) return '1970-01-01 00:00:00';
  const raw = String(v).trim();
  const iso = raw.length <= 19 ? raw.replace(' ', 'T') + 'Z' : raw;
  const d = new Date(iso);
  if (isNaN(d.getTime())) return wpDate(v);
  return new Date(d.getTime() + 8 * 3600 * 1000).toISOString().slice(0, 19).replace('T', ' ');
}


const IMG_BASE = (process.env.IMG_BASE || ORIGIN).replace(/\/$/, '');

function absolutize(html) {
  return String(html || '')
    
    .replace(/(\s(?:src|href|data-src)=)(["'])\/(uploads\/[^"']*)/g, (m, a, q, rest) => a + q + IMG_BASE + '/' + rest)
    
    .replace(/\]\(\/(uploads\/[^)\s]*)/g, '](' + IMG_BASE + '/$1');
}


function rewrite(html) {
  let out = absolutize(html);
  if (!SITE) return out;
  return out
    .replace(new RegExp('https?://' + ORIGIN.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'g'), SITE)
    .replace(new RegExp('https?://(?:www\\.)?laolv\\.org', 'g'), SITE);
}

function jsonArr(v) {
  if (!v) return [];
  try { const a = JSON.parse(v); return Array.isArray(a) ? a : []; } catch (e) { return []; }
}

function main() {
  const db = D.open();
  fs.mkdirSync(OUT_DIR, { recursive: true });

  
  
  
  
  
  const rows = [];

  
  const zhRows = db.prepare(`
    SELECT id AS group_id, 'zh' AS lang, title, slug, excerpt, content,
           type, author_id, published_at, created_at, description, keywords
    FROM contents
    WHERE status = 'publish' AND deleted_at IS NULL
    ORDER BY published_at ASC, id ASC
  `).all();
  for (const r of zhRows) {
    const rel = db.prepare('SELECT meta_id FROM relationships WHERE content_id = ? ORDER BY `order`, meta_id').all(r.group_id);
    r.cat_ids = JSON.stringify(rel.map(x => x.meta_id));
    r.tag_ids = '[]';      
    rows.push(r);
  }

  
  const trRows = db.prepare(`
    SELECT group_id, lang, title, slug, excerpt, content, cat_ids, tag_ids,
           created_at, updated_at, status
    FROM poly_contents
    ${LANG === 'all' ? '' : 'WHERE lang = ?'}
    ORDER BY group_id ASC
  `).all(...(LANG === 'all' ? [] : [LANG]));

  const zhById = new Map(zhRows.map(r => [r.group_id, r]));
  for (const t of trRows) {
    const zh = zhById.get(t.group_id);
    if (!zh) continue;                       
    rows.push(Object.assign({}, t, {
      type: zh.type, author_id: zh.author_id,
      published_at: zh.published_at, description: '', keywords: '',
    }));
  }

  
  const metas = db.prepare('SELECT * FROM metas ORDER BY type, id').all();
  const metaById = new Map(metas.map(m => [m.id, m]));

  
  const users = db.prepare('SELECT * FROM users').all();
  const userById = new Map(users.map(u => [u.id, u]));

  
  const comments = db.prepare(`
    SELECT * FROM comments WHERE status = 'approved' ORDER BY content_id, id
  `).all();
  const cmByPost = new Map();
  for (const c of comments) {
    if (!cmByPost.has(c.content_id)) cmByPost.set(c.content_id, []);
    cmByPost.get(c.content_id).push(c);
  }

  const lines = [];
  const W = (s) => lines.push(s);

  W('<?xml version="1.0" encoding="UTF-8" ?>');
  W('<!-- laolv.org 导出包 · WXR 1.2 · 由 blogsrv/tools/export-wxr.js 生成 -->');
  W('<!-- 导入方式：WordPress 后台 → 工具 → 导入 → WordPress；Typecho 装「从 WordPress 导入」插件后同法 -->');
  W('<rss version="2.0"');
  W('  xmlns:excerpt="http://wordpress.org/export/1.2/excerpt/"');
  W('  xmlns:content="http://purl.org/rss/1.0/modules/content/"');
  W('  xmlns:wfw="http://wellformedweb.org/CommentAPI/"');
  W('  xmlns:dc="http://purl.org/dc/elements/1.1/"');
  W('  xmlns:wp="http://wordpress.org/export/1.2/">');
  W('<channel>');
  W('  <title>' + esc(D.opt('site.name', '老吕')) + '</title>');
  W('  <link>' + esc(SITE || ORIGIN) + '</link>');
  W('  <description>' + esc(D.opt('site.sub', '记录老吕茶生活！')) + '</description>');
  W('  <pubDate>' + rfc822(rows.length ? rows[rows.length - 1].published_at : null) + '</pubDate>');
  W('  <language>zh-CN</language>');
  W('  <wp:wxr_version>1.2</wp:wxr_version>');
  W('  <wp:base_site_url>' + esc(SITE || ORIGIN) + '</wp:base_site_url>');
  W('  <wp:base_blog_url>' + esc(SITE || ORIGIN) + '</wp:base_blog_url>');
  W('  <generator>https://laolv.org/</generator>');

  
  for (const u of users) {
    if (!rows.some(r => r.author_id === u.id)) continue;
    W('  <wp:author>');
    W('    <wp:author_id>' + u.id + '</wp:author_id>');
    W('    <wp:author_login>' + cdata(u.username) + '</wp:author_login>');
    W('    <wp:author_email>' + cdata(u.email || '') + '</wp:author_email>');
    W('    <wp:author_display_name>' + cdata(u.display_name || u.username) + '</wp:author_display_name>');
    W('    <wp:author_first_name>' + cdata('') + '</wp:author_first_name>');
    W('    <wp:author_last_name>' + cdata('') + '</wp:author_last_name>');
    W('  </wp:author>');
  }

  
  for (const m of metas.filter(m => m.type === 'category')) {
    W('  <wp:category>');
    W('    <wp:term_id>' + m.id + '</wp:term_id>');
    W('    <wp:category_nicename>' + cdata(m.slug) + '</wp:category_nicename>');
    W('    <wp:category_parent>' + cdata(m.parent ? ((metaById.get(m.parent) || {}).slug || '') : '') + '</wp:category_parent>');
    W('    <wp:cat_name>' + cdata(m.name) + '</wp:cat_name>');
    if (m.description) W('    <wp:category_description>' + cdata(m.description) + '</wp:category_description>');
    W('  </wp:category>');
  }
  for (const m of metas.filter(m => m.type === 'tag')) {
    W('  <wp:tag>');
    W('    <wp:term_id>' + m.id + '</wp:term_id>');
    W('    <wp:tag_slug>' + cdata(m.slug) + '</wp:tag_slug>');
    W('    <wp:tag_name>' + cdata(m.name) + '</wp:tag_name>');
    W('  </wp:tag>');
  }

  
  const urls = [];   
  for (const r of rows) {
    const author = userById.get(r.author_id) || {};
    const base = r.type === 'page' ? '' : ('/' + (r.lang === 'zh' ? '' : r.lang + '/'));
    const oldPath = base + r.slug + '.html';
    const isPage = r.type === 'page';

    W('  <item>');
    W('    <title>' + cdata(r.title) + '</title>');
    W('    <link>' + esc((SITE || ORIGIN) + oldPath) + '</link>');
    W('    <pubDate>' + rfc822(r.published_at || r.created_at) + '</pubDate>');
    W('    <dc:creator>' + cdata(author.username || 'laolv') + '</dc:creator>');
    W('    <guid isPermaLink="false">' + esc(ORIGIN + oldPath) + '</guid>');
    W('    <description>' + cdata('') + '</description>');
    W('    <content:encoded>' + cdata(rewrite(MD.render(r.content))) + '</content:encoded>');
    W('    <excerpt:encoded>' + cdata(r.excerpt || '') + '</excerpt:encoded>');
    W('    <wp:post_id>' + r.group_id + '</wp:post_id>');
    W('    <wp:post_date>' + cdata(wpDateBj(r.published_at || r.created_at)) + '</wp:post_date>');
    W('    <wp:post_date_gmt>' + cdata(wpDate(r.published_at || r.created_at)) + '</wp:post_date_gmt>');
    W('    <wp:comment_status>' + cdata('open') + '</wp:comment_status>');
    W('    <wp:ping_status>' + cdata('closed') + '</wp:ping_status>');
    W('    <wp:post_name>' + cdata(r.slug) + '</wp:post_name>');
    W('    <wp:status>' + cdata('publish') + '</wp:status>');
    W('    <wp:post_parent>0</wp:post_parent>');
    W('    <wp:menu_order>0</wp:menu_order>');
    W('    <wp:post_type>' + cdata(isPage ? 'page' : 'post') + '</wp:post_type>');
    W('    <wp:post_password>' + cdata('') + '</wp:post_password>');
    W('    <wp:is_sticky>0</wp:is_sticky>');

    
    const seenTerm = new Set();
    const pushTerm = (m) => {
      if (!m) return;
      const domain = m.type === 'category' ? 'category' : (m.type === 'tag' ? 'post_tag' : '');
      if (!domain) return;
      const key = domain + ':' + m.slug;
      if (seenTerm.has(key)) return;
      seenTerm.add(key);
      W('    <category domain="' + domain + '" nicename="' + esc(m.slug) + '">' + cdata(m.name) + '</category>');
    };
    for (const id of jsonArr(r.cat_ids)) pushTerm(metaById.get(Number(id)));
    for (const id of jsonArr(r.tag_ids)) pushTerm(metaById.get(Number(id)));

    
    W('    <wp:postmeta><wp:meta_key>' + cdata('_laolv_group') + '</wp:meta_key><wp:meta_value>' + cdata(r.group_id) + '</wp:meta_value></wp:postmeta>');
    W('    <wp:postmeta><wp:meta_key>' + cdata('_laolv_lang') + '</wp:meta_key><wp:meta_value>' + cdata(r.lang) + '</wp:meta_value></wp:postmeta>');
    W('    <wp:postmeta><wp:meta_key>' + cdata('_laolv_old_url') + '</wp:meta_key><wp:meta_value>' + cdata(ORIGIN + oldPath) + '</wp:meta_value></wp:postmeta>');

    
    for (const c of (cmByPost.get(r.group_id) || [])) {
      W('    <wp:comment>');
      W('      <wp:comment_id>' + c.id + '</wp:comment_id>');
      W('      <wp:comment_author>' + cdata(c.author_name || '访客') + '</wp:comment_author>');
      W('      <wp:comment_author_email>' + cdata(c.author_email || '') + '</wp:comment_author_email>');
      W('      <wp:comment_author_url>' + cdata(c.author_url || '') + '</wp:comment_author_url>');
      W('      <wp:comment_author_IP>' + cdata('') + '</wp:comment_author_IP>');   
      W('      <wp:comment_date>' + cdata(wpDateBj(c.created_at)) + '</wp:comment_date>');
      W('      <wp:comment_date_gmt>' + cdata(wpDate(c.created_at)) + '</wp:comment_date_gmt>');
      W('      <wp:comment_content>' + cdata(c.body) + '</wp:comment_content>');
      W('      <wp:comment_approved>' + cdata('1') + '</wp:comment_approved>');
      W('      <wp:comment_type>' + cdata('') + '</wp:comment_type>');
      W('      <wp:comment_parent>' + (c.parent_id || 0) + '</wp:comment_parent>');
      W('      <wp:comment_user_id>0</wp:comment_user_id>');
      W('    </wp:comment>');
    }

    W('  </item>');
    urls.push([oldPath, ('/' + r.slug + '/'), r.title, r.type, r.lang].map(x => '"' + String(x).replace(/"/g, '""') + '"').join(','));
  }

  W('</channel>');
  W('</rss>');

  const xmlFile = path.join(OUT_DIR, 'laolv-export.xml');
  fs.writeFileSync(xmlFile, lines.join('\n'), 'utf8');

  const csvFile = path.join(OUT_DIR, 'urls.csv');
  fs.writeFileSync(csvFile,
    'old_path,new_path,title,type,lang\n' + urls.join('\n') + '\n', 'utf8');

  const kb = (fs.statSync(xmlFile).size / 1024).toFixed(1);
  console.log('导出完成');
  console.log('  文件：' + xmlFile + '  ' + kb + ' KB');
  console.log('  清单：' + csvFile + '  ' + urls.length + ' 条（配 301 用）');
  console.log('  内容：' + rows.filter(r => r.type === 'post').length + ' 篇 · ' +
    rows.filter(r => r.type === 'page').length + ' 页 · ' +
    comments.length + ' 条评论 · 语言 ' + (LANG === 'all' ? '全部' : LANG));
  console.log('\n下一步：');
  console.log('  WordPress → 后台 → 工具 → 导入 → WordPress，上传这个 xml');
  console.log('  Typecho  → 装「从 WordPress 导入」插件，同样上传这个 xml');
  console.log('  旧链接   → 用 urls.csv 配 Redirection（WP）/ 插件或 .htaccess（Typecho）做 301');
}

if (require.main === module) main();
module.exports = { esc, cdata, rewrite };

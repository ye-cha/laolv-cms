'use strict';



const fs = require('fs');
const path = require('path');
const { db } = require('./db');
const MD = require('./md');



const SCHEMA = `
CREATE TABLE IF NOT EXISTS redirects (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  src        TEXT NOT NULL,
  dst        TEXT NOT NULL,
  code       INTEGER NOT NULL DEFAULT 301,
  note       TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_redirect_src ON redirects(src);

CREATE TABLE IF NOT EXISTS import_map (
  src       TEXT NOT NULL,
  kind      TEXT NOT NULL,
  legacy_id TEXT NOT NULL,
  local_id  INTEGER NOT NULL DEFAULT 0,
  at        INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (src, kind, legacy_id)
);

CREATE TABLE IF NOT EXISTS import_users (
  src       TEXT NOT NULL,
  legacy_id TEXT NOT NULL,
  username  TEXT NOT NULL DEFAULT '',
  email     TEXT NOT NULL DEFAULT '',
  joined_at INTEGER NOT NULL DEFAULT 0,
  posts     INTEGER NOT NULL DEFAULT 0,
  at        INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (src, legacy_id)
);
CREATE INDEX IF NOT EXISTS idx_import_users_name ON import_users(username COLLATE NOCASE);
`;

let _inited = false;
function ensure() {
  if (_inited) return;
  db.exec(SCHEMA);
  _inited = true;
}
try { ensure(); } catch (e) {  }

const now = () => Math.floor(Date.now() / 1000);



const ESC = { n: '\n', r: '\r', t: '\t', 0: '\0', b: '\b', Z: '\x1a' };

function readTuple(s, start) {
  let i = start + 1;
  let cur = '';
  let inStr = false;
  let depth = 0;
  const vals = [];
  const flush = () => {
    const raw = cur.trim();
    if (raw.toUpperCase() === 'NULL') vals.push(null);
    else if (/^-?\d+(\.\d+)?$/.test(raw)) vals.push(Number(raw));
    else vals.push(cur);
    cur = '';
  };
  for (; i < s.length; i++) {
    const c = s[i];
    if (inStr) {
      if (c === '\\') {
        const e = s[i + 1];
        cur += (ESC[e] !== undefined ? ESC[e] : e);
        i++;
        continue;
      }
      if (c === "'") {
        if (s[i + 1] === "'") { cur += "'"; i++; continue; }
        inStr = false;
        continue;
      }
      cur += c;
      continue;
    }
    if (c === "'") { inStr = true; cur = ''; continue; }
    if (c === '(') { depth++; cur += c; continue; }
    if (c === ')') {
      if (!depth) { flush(); return { vals, end: i + 1 }; }
      depth--;
      cur += c;
      continue;
    }
    if (c === ',' && !depth) { flush(); continue; }
    cur += c;
  }
  flush();
  return { vals, end: i };
}


function parseInserts(sql) {
  const out = [];
  const re = /INSERT\s+(?:IGNORE\s+)?INTO\s+[`"[]?([A-Za-z0-9_$.]+)[`"\]]?\s*\(([^)]*)\)\s*VALUES\s*/gi;
  let m;
  while ((m = re.exec(sql))) {
    const table = String(m[1]).replace(/^.*\./, '').replace(/[`"[\]]/g, '');
    const cols = String(m[2]).split(',').map(c => c.trim().replace(/[`"[\]]/g, ''));
    let i = re.lastIndex;
    const rows = [];
    for (;;) {
      while (i < sql.length && /[\s,]/.test(sql[i])) i++;
      if (sql[i] !== '(') break;
      const t = readTuple(sql, i);
      rows.push(t.vals);
      i = t.end;
      if (sql[i] === ',') { i++; continue; }
      break;
    }
    out.push({ table, cols, rows });
    re.lastIndex = i;
  }
  return out;
}


function table(inserts, base) {
  const want = String(base).toLowerCase();
  const hits = inserts.filter(x => {
    const t = x.table.toLowerCase();
    return t === want || t.endsWith('_' + want);
  });
  const rows = [];
  for (const h of hits) {
    for (const r of h.rows) {
      const o = {};
      h.cols.forEach((c, i) => { o[c] = r[i] === undefined ? null : r[i]; });
      rows.push(o);
    }
  }
  return rows;
}


const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', '#39': "'" };

function decodeEnt(s) {
  return String(s || '')
    
    .replace(/&#x([0-9a-f]+);/gi, (m, h) => {
      const n = parseInt(h, 16);
      return n >= 32 && n < 0x10000 ? String.fromCharCode(n) : m;
    })
    .replace(/&#(\d+);/g, (m, d) => {
      const n = Number(d);
      return n >= 32 && n < 0x10000 ? String.fromCharCode(n) : m;
    })
    .replace(/&([a-z]+|#39);/gi, (m, k) => (ENT[k.toLowerCase()] !== undefined ? ENT[k.toLowerCase()] : m));
}


function safeUrl(u) {
  const s = String(u || '').trim().replace(/^["']|["']$/g, '');
  return /^https?:\/\//i.test(s) ? s : '';
}

function bbcodeToMd(src) {
  let s = decodeEnt(src);
  
  s = s.replace(/\[(\/?[a-z*]+)(?:=[^\]]*)?:([0-9a-z]{5,16})\]/gi,
    (m, tag, uid) => m.replace(':' + uid, ''));

  s = s.replace(/\r\n?/g, '\n');

  
  const codes = [];
  s = s.replace(/\[code(?:=[^\]]*)?\]([\s\S]*?)\[\/code\]/gi, (m, body) => {
    codes.push(body.replace(/^\n/, '').replace(/\n$/, ''));
    return '\u0001CODE' + (codes.length - 1) + '\u0001';
  });

  
  for (let i = 0; i < 3; i++) {
    s = s.replace(/\[quote(?:=&quot;([^&]*)&quot;|="([^"]*)")?\]([\s\S]*?)\[\/quote\]/gi, (m, a, b, body) => {
      const who = String(a || b || '').trim();
      const lines = String(body).trim().split('\n').map(l => '> ' + l);
      return (who ? '> **' + who + '**\n' : '') + lines.join('\n');
    });
  }

  s = s.replace(/\[b\]([\s\S]*?)\[\/b\]/gi, '**$1**')
    .replace(/\[i\]([\s\S]*?)\[\/i\]/gi, '*$1*')
    .replace(/\[u\]([\s\S]*?)\[\/u\]/gi, '__$1__')
    .replace(/\[s\]([\s\S]*?)\[\/s\]/gi, '~~$1~~')
    .replace(/\[h\]([\s\S]*?)\[\/h\]/gi, '#### $1');

  s = s.replace(/\[url=([^\]]+)\]([\s\S]*?)\[\/url\]/gi, (m, href, txt) => {
    const u = safeUrl(href);
    return u ? '[' + txt + '](' + u + ')' : txt;
  });
  s = s.replace(/\[url\]([\s\S]*?)\[\/url\]/gi, (m, txt) => {
    const u = safeUrl(txt);
    return u ? '<' + u + '>' : txt;
  });
  s = s.replace(/\[img\]([\s\S]*?)\[\/img\]/gi, (m, src2) => {
    const u = safeUrl(src2);
    return u ? '![](' + u + ')' : '';
  });
  s = s.replace(/\[email(?:=[^\]]*)?\]([\s\S]*?)\[\/email\]/gi, '$1');

  
  s = s.replace(/\[list(?:=[^\]]*)?\]([\s\S]*?)\[\/list\]/gi, (m, body) => {
    const items = String(body).split(/\[\*\]/).map(x => x.trim()).filter(Boolean);
    return '\n' + items.map(x => '- ' + x.replace(/\[\/?(?:li|\*)\]/gi, '').trim()).join('\n') + '\n';
  });

  
  s = s.replace(/\[\/?(?:size|color|font|center|left|right|attachment|flash|media|spoiler|table|tr|td|th|sup|sub|highlight|mention|url|img|email)(?:=[^\]]*)?\]/gi, '');

  s = s.replace(/\u0001CODE(\d+)\u0001/g, (m, i) => '\n```\n' + codes[Number(i)] + '\n```\n');
  return s.replace(/\n{3,}/g, '\n\n').trim();
}


function htmlToMd(src) {
  let s = String(src || '');
  s = s.replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|h[1-6]|blockquote|tr)>/gi, '\n\n')
    .replace(/<li[^>]*>/gi, '- ')
    .replace(/<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi, (m, href, txt) => {
      const u = safeUrl(href);
      const t = String(txt).replace(/<[^>]*>/g, '');
      return u ? '[' + t + '](' + u + ')' : t;
    })
    .replace(/<img\b[^>]*src=["']([^"']+)["'][^>]*>/gi, (m, src2) => {
      const u = safeUrl(src2);
      return u ? '![](' + u + ')' : '';
    })
    .replace(/<(b|strong)>([\s\S]*?)<\/\1>/gi, '**$2**')
    .replace(/<(i|em)>([\s\S]*?)<\/\1>/gi, '*$2*')
    .replace(/<code[^>]*>([\s\S]*?)<\/code>/gi, '`$1`')
    .replace(/<[^>]+>/g, '');
  return decodeEnt(s).replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}


function toUnix(v) {
  if (v === null || v === undefined || v === '') return 0;
  if (typeof v === 'number') return v > 1e11 ? Math.floor(v / 1000) : Math.floor(v);
  const s = String(v).trim();
  if (/^-?\d+$/.test(s)) {
    const n = Number(s);
    return n > 1e11 ? Math.floor(n / 1000) : n;
  }
  const m = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2}):(\d{2})/.exec(s);
  if (m) return Math.floor(Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]) / 1000);
  const t = Date.parse(s);
  return Number.isNaN(t) ? 0 : Math.floor(t / 1000);
}



function detect(text) {
  const s = String(text || '').slice(0, 400000);
  if (/^\s*\{/.test(s)) {
    try {
      const j = JSON.parse(text);
      if (j && (j.data || j.included)) return 'flarum-json';
    } catch (e) {  }
  }
  const has = re => re.test(s);
  if (has(/\bdiscussions\b/i) && has(/\bposts\b/i)) return 'flarum';
  if (has(/\bphpbb_/i) || (has(/\btopics\b/i) && has(/\bpost_text\b/i))) return 'phpbb';
  if (has(/\bposts\b/i) && has(/\btopics\b/i)) return 'phpbb';
  return '';
}



function asciiSlug(name, fallback) {
  const s = String(name || '').toLowerCase()
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);
  return s || ('c' + fallback);
}

function normFlarumSql(inserts) {
  const users = table(inserts, 'users').map(u => ({
    id: String(u.id), username: String(u.username || '').trim(),
    email: String(u.email || ''), joined_at: toUnix(u.joined_at),
  }));
  const userName = new Map(users.map(u => [u.id, u.username]));

  const cats = table(inserts, 'tags').map(t => ({
    id: String(t.id), name: String(t.name || '未命名').trim(),
    descr: String(t.description || '').trim(),
    slug: String(t.slug || '').trim() || asciiSlug(t.name, t.id),
  }));

  const postRows = table(inserts, 'posts');
  const byTopic = new Map();
  for (const p of postRows) {
    if (p.hide_time && toUnix(p.hide_time) > 0) continue;      
    const tid = String(p.discussion_id || '');
    if (!tid) continue;
    const md = bbcodeToMd(p.content);
    if (!md) continue;
    (byTopic.get(tid) || byTopic.set(tid, []).get(tid)).push({
      id: String(p.id), number: Number(p.number) || 0,
      userName: userName.get(String(p.user_id)) || ('legacy-' + p.user_id),
      body: md, createdAt: toUnix(p.created_at),
    });
  }
  for (const list of byTopic.values()) {
    list.sort((a, b) => (a.number - b.number) || (a.createdAt - b.createdAt));
    list.forEach((p, i) => { if (!p.number) p.number = i + 1; });
  }

  const topics = table(inserts, 'discussions').map(d => {
    const id = String(d.id);
    const posts = byTopic.get(id) || [];
    const catId = firstTagId(inserts, id);
    const cat = cats.find(c => c.id === catId) || cats[0] || null;
    return {
      id, catId: cat ? cat.id : '',
      title: String(d.title || '（无标题）').trim(),
      userName: userName.get(String(d.user_id)) || ('legacy-' + d.user_id),
      createdAt: toUnix(d.created_at),
      lastAt: toUnix(d.last_posted_at) || (posts.length ? posts[posts.length - 1].createdAt : 0),
      views: Number(d.views) || 0,
      pinned: d.is_sticky ? 1 : 0, locked: d.is_locked ? 1 : 0,
      approved: (d.hide_time && toUnix(d.hide_time) > 0) ? 0 : 1,
      posts,
    };
  }).filter(t => t.posts.length);

  return { from: 'flarum', users, cats, topics };
}


function firstTagId(inserts, discussionId) {
  const rows = table(inserts, 'discussion_tag');
  const hit = rows.find(r => String(r.discussion_id) === String(discussionId));
  return hit ? String(hit.tag_id) : '';
}

function normFlarumJson(text) {
  const j = JSON.parse(String(text));
  const all = [].concat(j.data || [], j.included || []);
  const of = t => all.filter(x => x && x.type === t).map(x => Object.assign({ id: x.id }, x.attributes || {}, { _rel: x.relationships || {} }));
  const relId = (o, k) => {
    const r = o._rel && o._rel[k] && o._rel[k].data;
    return r && r.id !== undefined ? String(r.id) : '';
  };

  const users = of('users').map(u => ({
    id: String(u.id), username: String(u.username || '').trim(),
    email: String(u.email || ''), joined_at: toUnix(u.joinedAt),
  }));
  const userName = new Map(users.map(u => [u.id, u.username]));

  const tags = of('tags').map(t => ({
    id: String(t.id), name: String(t.name || '未命名').trim(),
    descr: String(t.description || '').trim(),
    slug: String(t.slug || '').trim() || asciiSlug(t.name, t.id),
  }));

  const byTopic = new Map();
  for (const p of of('posts')) {
    const tid = relId(p, 'discussion');
    if (!tid) continue;
    const body = p.contentHtml ? htmlToMd(p.contentHtml) : bbcodeToMd(p.content);
    if (!body) continue;
    (byTopic.get(tid) || byTopic.set(tid, []).get(tid)).push({
      id: String(p.id), number: Number(p.number) || 0,
      userName: userName.get(relId(p, 'user')) || 'legacy',
      body, createdAt: toUnix(p.createdAt),
    });
  }
  for (const list of byTopic.values()) {
    list.sort((a, b) => (a.number - b.number) || (a.createdAt - b.createdAt));
    list.forEach((p, i) => { if (!p.number) p.number = i + 1; });
  }

  const topics = of('discussions').map(d => {
    const id = String(d.id);
    const posts = byTopic.get(id) || [];
    const t0 = (d._rel && d._rel.tags && d._rel.tags.data) || [];
    const catId = t0.length ? String(t0[0].id) : '';
    return {
      id, catId,
      title: String(d.title || '（无标题）').trim(),
      userName: userName.get(relId(d, 'user')) || 'legacy',
      createdAt: toUnix(d.createdAt),
      lastAt: toUnix(d.lastPostedAt) || (posts.length ? posts[posts.length - 1].createdAt : 0),
      views: Number(d.views) || 0,
      pinned: d.isSticky ? 1 : 0, locked: d.isLocked ? 1 : 0, approved: 1,
      posts,
    };
  }).filter(t => t.posts.length);

  return { from: 'flarum', users, cats: tags, topics };
}

function normPhpbb(inserts) {
  const users = table(inserts, 'users').map(u => ({
    id: String(u.user_id), username: String(u.username || '').trim(),
    email: String(u.user_email || ''), joined_at: toUnix(u.user_regdate),
    posts: Number(u.user_posts) || 0,
  }));
  const userName = new Map(users.map(u => [u.id, u.username]));

  const cats = table(inserts, 'forums')
    .filter(f => !Number(f.forum_type))          
    .map(f => ({
      id: String(f.forum_id), name: String(f.forum_name || '未命名').trim(),
      descr: String(f.forum_desc || '').replace(/<[^>]*>/g, '').trim(),
      slug: asciiSlug(f.forum_name, f.forum_id),
    }));

  const byTopic = new Map();
  for (const p of table(inserts, 'posts')) {
    const tid = String(p.topic_id || '');
    if (!tid) continue;
    if (Number(p.post_visibility) === 0) continue;   
    const md = bbcodeToMd(p.post_text);
    if (!md && !Number(p.post_approved)) continue;
    (byTopic.get(tid) || byTopic.set(tid, []).get(tid)).push({
      id: String(p.post_id),
      number: 0,
      userName: userName.get(String(p.poster_id)) || String(p.poster_name || 'guest'),
      body: md, createdAt: toUnix(p.post_time),
    });
  }
  for (const list of byTopic.values()) {
    list.sort((a, b) => (a.createdAt - b.createdAt) || (Number(a.id) - Number(b.id)));
    list.forEach((p, i) => { p.number = i + 1; });
  }

  const topics = table(inserts, 'topics').map(t => {
    const id = String(t.topic_id);
    const posts = byTopic.get(id) || [];
    return {
      id, catId: String(t.forum_id || ''),
      title: String(t.topic_title || '（无标题）').trim(),
      userName: String(t.topic_first_poster_name || '').trim()
        || userName.get(String(t.topic_poster)) || 'guest',
      createdAt: toUnix(t.topic_time),
      lastAt: toUnix(t.topic_last_post_time) || (posts.length ? posts[posts.length - 1].createdAt : 0),
      views: Number(t.topic_views) || 0,
      pinned: Number(t.topic_type) === 2 ? 1 : 0,          
      locked: Number(t.topic_status) === 1 ? 1 : 0,
      approved: Number(t.topic_approved === undefined ? 1 : t.topic_approved) ? 1 : 0,
      posts,
    };
  }).filter(t => t.posts.length);

  return { from: 'phpbb', users, cats, topics };
}


function parse(text, opt) {
  const o = opt || {};
  const s = String(text || '');
  const from = o.from && o.from !== 'auto' ? o.from : detect(s);
  if (!from) return { from: '', users: [], cats: [], topics: [], err: '认不出这是哪个程序的导出（既不像 Flarum，也不像 phpBB）' };
  if (from === 'flarum-json') return normFlarumJson(s);
  if (from === 'flarum') return normFlarumSql(parseInserts(s));
  if (from === 'phpbb') return normPhpbb(parseInserts(s));
  return { from: '', users: [], cats: [], topics: [], err: '不支持的来源：' + from };
}

function parseFile(file, opt) {
  return parse(fs.readFileSync(file, 'utf8'), opt);
}



function plan(text, opt) {
  const m = parse(text, opt);
  if (m.err) return { ok: false, err: m.err };
  const posts = m.topics.reduce((n, t) => n + t.posts.length, 0);

  
  const seen = new Set();
  const dupSlug = [];
  for (const c of m.cats) {
    if (seen.has(c.slug)) dupSlug.push(c.slug);
    seen.add(c.slug);
  }
  const mapped = new Set(
    db.prepare('SELECT legacy_id FROM import_map WHERE src=? AND kind=?').all(m.from, 'topic')
      .map(r => String(r.legacy_id))
  );
  const already = m.topics.filter(t => mapped.has(String(t.id))).length;

  return {
    ok: true,
    from: m.from,
    counts: {
      users: m.users.length, cats: m.cats.length,
      topics: m.topics.length, posts,
      skippedTopics: already,
      newTopics: m.topics.length - already,
    },
    
    samples: m.topics.slice(0, 8).map(t => ({
      title: t.title.slice(0, 60), user: t.userName, floors: t.posts.length,
      at: t.createdAt ? new Date(t.createdAt * 1000).toISOString().slice(0, 19).replace('T', ' ') : '',
    })),
    cats: m.cats.map(c => c.name),
    dupSlug,
    usersWithoutAccount: m.users.length,
    notes: [
      '用户不导入密码（算法不同，搬过来也登录不了）。账号中心建同名账号后，帖子自动归他。',
      '外来 HTML 一律转成 Markdown 再用本站渲染 —— 不把别人的 XSS 一起搬进来。',
      '每个导入的主题会写一条原地址跳转（' + (m.from === 'phpbb' ? '/viewtopic.php?t=N' : '/d/N') + ' → /topic/N）。',
    ],
    model: m,
  };
}



function upsertCat(cat, src, stat) {
  const key = String(cat.id);
  const hit = stat.cats.get(key);
  if (hit) return hit;
  
  let slug = cat.slug || asciiSlug(cat.name, key);
  let n = 2;
  while (db.prepare('SELECT 1 x FROM categories WHERE slug=?').get(slug)) slug = (cat.slug || 'c') + '-' + (n++);
  const id = Number(db.prepare(`INSERT INTO categories (slug,name,descr,icon,sort,closed,topic_count,post_count,last_at)
    VALUES (?,?,?,'',?,0,0,0,0)`).run(slug, cat.name.slice(0, 60), cat.descr.slice(0, 300),
    (stat.catSort++) * 10).lastInsertRowid);
  const rec = { id, slug };
  stat.cats.set(key, rec);
  db.prepare('INSERT OR REPLACE INTO import_map (src,kind,legacy_id,local_id,at) VALUES (?,?,?,?,?)')
    .run(src, 'cat', key, id, now());
  return rec;
}

function apply(text, opt) {
  const o = opt || {};
  const p = plan(text, opt);
  if (!p.ok) return { ok: false, err: p.err };
  if (o.dryRun) return Object.assign({ ok: true, dryRun: true }, { counts: p.counts, from: p.from });

  const m = p.model;
  const src = m.from;
  const t0 = now();
  const stat = { cats: new Map(), catSort: 1, topics: 0, posts: 0, skipped: 0, users: 0, redirects: 0 };

  db.exec('BEGIN');
  try {
    
    const iu = db.prepare(`INSERT OR REPLACE INTO import_users (src,legacy_id,username,email,joined_at,posts,at)
      VALUES (?,?,?,?,?,?,?)`);
    for (const u of m.users) {
      if (!u.username) continue;
      iu.run(src, String(u.id), u.username.slice(0, 60), String(u.email || '').slice(0, 120),
        u.joined_at || 0, u.posts || 0, t0);
      stat.users++;
    }

    
    for (const c of m.cats) upsertCat(c, src, stat);

    
    const hasMap = db.prepare('SELECT local_id FROM import_map WHERE src=? AND kind=? AND legacy_id=?');
    const putMap = db.prepare('INSERT OR REPLACE INTO import_map (src,kind,legacy_id,local_id,at) VALUES (?,?,?,?,?)');
    const insTopic = db.prepare(`INSERT INTO topics
      (cat_id,user_id,user_name,title,pinned,digest,locked,solved,views,replies,likes,last_at,last_user,created_at,deleted_at,approved)
      VALUES (?,0,?,?,?,0,?,0,?,?,0,?,?,?,0,?)`);
    const insPost = db.prepare(`INSERT INTO posts
      (topic_id,user_id,user_name,floor,body,body_html,quote_id,created_at,deleted_at)
      VALUES (?,0,?,?,?,?,0,?,0)`);
    const insRedir = db.prepare('INSERT INTO redirects (src,dst,code,note,created_at) VALUES (?,?,301,?,?)');

    for (const t of m.topics) {
      const already = hasMap.get(src, 'topic', String(t.id));
      if (already) { stat.skipped++; continue; }
      const cat = stat.cats.get(String(t.catId)) || [...stat.cats.values()][0];
      if (!cat) { stat.skipped++; continue; }          
      const posts = t.posts.slice().sort((a, b) => a.number - b.number);
      const last = posts[posts.length - 1] || null;
      const tid = Number(insTopic.run(
        cat.id, t.userName.slice(0, 60), t.title.slice(0, 200),
        t.pinned ? 1 : 0, t.locked ? 1 : 0, t.views || 0,
        Math.max(0, posts.length - 1),
        t.lastAt || (last ? last.createdAt : t.createdAt), last ? last.userName.slice(0, 60) : t.userName.slice(0, 60),
        t.createdAt || (last ? last.createdAt : t0), t.approved === 0 ? 0 : 1
      ).lastInsertRowid);

      for (const p of posts) {
        
        insPost.run(tid, p.userName.slice(0, 60), p.number || 1,
          String(p.body || '').slice(0, 200000), MD.render(p.body), p.createdAt || t.createdAt || t0);
        stat.posts++;
      }
      putMap.run(src, 'topic', String(t.id), tid, t0);
      stat.topics++;

      
      const legacy = src === 'phpbb'
        ? '/viewtopic.php?t=' + t.id
        : '/d/' + t.id;
      insRedir.run(legacy, '/topic/' + tid, '从 ' + src + ' 导入', t0);
      stat.redirects++;
    }

    
    db.exec(`UPDATE categories SET
      topic_count = (SELECT COUNT(*) FROM topics t WHERE t.cat_id=categories.id AND t.deleted_at=0 AND t.approved=1),
      post_count  = (SELECT COUNT(*) FROM posts p JOIN topics t ON t.id=p.topic_id
                      WHERE t.cat_id=categories.id AND p.deleted_at=0),
      last_at     = COALESCE((SELECT MAX(t.last_at) FROM topics t WHERE t.cat_id=categories.id), 0)`);

    db.exec('COMMIT');
  } catch (e) {
    try { db.exec('ROLLBACK'); } catch (e2) {  }
    return { ok: false, err: '写库失败（已回滚，库里没有任何变化）：' + (e && e.message) };
  }

  require('./stats-cache').clear && require('./stats-cache').clear();
  return Object.assign({ ok: true, from: src }, stat);
}




function lookupRedirect(p, search) {
  try {
    ensure();
    const path_ = String(p || '');
    const qs = String(search || '');
    if (qs && qs !== '?') {
      const exact = db.prepare('SELECT dst,code FROM redirects WHERE src=? LIMIT 1').get(path_ + qs);
      if (exact) return exact;
    }
    const exact = db.prepare('SELECT dst,code FROM redirects WHERE src=? LIMIT 1').get(path_);
    if (exact) return exact;
    
    const pref = db.prepare(`SELECT dst,code FROM redirects
      WHERE LENGTH(src) <= LENGTH(?) AND SUBSTR(?, 1, LENGTH(src)) = src
      ORDER BY LENGTH(src) DESC LIMIT 1`).get(path_, path_);
    return pref || null;
  } catch (e) { return null; }
}

module.exports = {
  ensure, detect, parse, parseFile, plan, apply, lookupRedirect,
  bbcodeToMd, htmlToMd, toUnix, parseInserts, table, asciiSlug,
};

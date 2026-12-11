'use strict';


const path = require('path');
const crypto = require('crypto');

const DB = require('../../bbssrv/lib/db');
const MD = require('../../bbssrv/lib/md');
const { THREADS } = require('./seed/threads');
const { known } = require('./seed/personas');

const dry = process.argv.includes('--dry');
const db = DB.db;
const now = Math.floor(Date.now() / 1000);
const H = 3600;



const OWNER = ['laolv'];
const bad = [];
for (const t of THREADS) {
  if (!known(t.user) && !OWNER.includes(t.user)) bad.push(`主题作者 ${t.user}（${t.title}）`);
  for (const r of t.replies || []) {
    if (!known(r[0]) && !OWNER.includes(r[0])) bad.push(`回复作者 ${r[0]}（${t.title}）`);
  }
}
if (bad.length) {
  console.error('人设表里没有这些人：\n  ' + [...new Set(bad)].join('\n  '));
  process.exit(1);
}


const insTopic = db.prepare(`INSERT INTO topics
  (cat_id,user_id,user_name,title,excerpt,pinned,digest,views,replies,likes,last_at,last_user,created_at,approved,is_demo)
  VALUES (?,0,?,?,?,?,?,?,?,?,?,?,?,1,0)`);
const insPost = db.prepare('INSERT INTO posts (topic_id,user_id,user_name,floor,body,body_html,created_at,is_demo) VALUES (?,0,?,?,?,?,?,0)');
const exists = db.prepare('SELECT id FROM topics WHERE title=? AND deleted_at=0');
const getCat = db.prepare('SELECT * FROM categories WHERE slug=?');

let added = 0, skipped = 0, posts = 0;
const perCat = {};

for (const t of THREADS) {
  const cat = getCat.get(t.cat);
  if (!cat) { console.error(`版块不存在：${t.cat}（${t.title}）`); process.exit(1); }
  if (exists.get(t.title)) { skipped++; continue; }

  const created = Math.round(now - t.ago * H);
  const replies = t.replies || [];
  const last = replies.length ? Math.round(now - replies[replies.length - 1][1] * H) : created;

  perCat[cat.name] = (perCat[cat.name] || 0) + 1;
  if (dry) { added++; posts += 1 + replies.length; continue; }

  const tid = Number(insTopic.run(
    cat.id, t.user, t.title, DB.stripMd(t.body),
    t.pinned ? 1 : 0, t.digest ? 1 : 0,
    t.views || 0, replies.length, t.likes || 0,
    last, replies.length ? replies[replies.length - 1][0] : t.user, created
  ).lastInsertRowid);

  insPost.run(tid, t.user, 1, t.body, MD.render(t.body), created);
  replies.forEach((r, i) => insPost.run(tid, r[0], i + 2, r[2], MD.render(r[2]), Math.round(now - r[1] * H)));

  
  const tagSlug = t.tag || t.cat;
  db.prepare('INSERT OR IGNORE INTO tags (slug,name,count) VALUES (?,?,0)').run(tagSlug, cat.name.split(' · ')[0]);
  const tg = db.prepare('SELECT id FROM tags WHERE slug=?').get(tagSlug);
  if (tg) db.prepare('INSERT OR IGNORE INTO topic_tags (topic_id,tag_id) VALUES (?,?)').run(tid, tg.id);

  added++;
  posts += 1 + replies.length;
}

if (!dry) {
  db.exec(`UPDATE categories SET
      topic_count = (SELECT COUNT(*) FROM topics WHERE cat_id = categories.id AND deleted_at = 0),
      post_count  = (SELECT COUNT(*) FROM posts p JOIN topics t ON t.id=p.topic_id WHERE t.cat_id=categories.id AND p.deleted_at=0),
      last_at     = COALESCE((SELECT MAX(last_at) FROM topics WHERE cat_id=categories.id AND deleted_at=0),0)`);
  db.exec('UPDATE tags SET count = (SELECT COUNT(*) FROM topic_tags tt WHERE tt.tag_id = tags.id)');
}

console.log(`${dry ? '[dry] ' : ''}新增主题 ${added}，跳过已存在 ${skipped}，新增楼层 ${posts}`);
for (const [k, v] of Object.entries(perCat)) console.log(`  ${k}: +${v}`);
console.log('--- 版块现状 ---');
for (const c of db.prepare('SELECT c.name, c.topic_count, c.post_count FROM categories c ORDER BY c.sort').all()) {
  console.log(`  ${c.name}  主题 ${c.topic_count}  楼层 ${c.post_count}`);
}


if (!dry && added > 0) {
  console.log('');
  console.log('⚠ 还需要一步，否则新帖的作者没有账号：');
  console.log('    node tools/bbs-seed-users.js --apply');
  console.log('  （它在 accountd 里给每个署名建真账号，再回填 user_id）');
}

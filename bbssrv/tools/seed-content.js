'use strict';
/**
 * 灌入社区种子内容（只在 laolv.org 这个实例跑；下载版不含这些帖）
 *
 * 用法：
 *   node tools/seed-content.js                 → 写库
 *   node tools/seed-content.js --dry           → 只打印，不写
 *   BBS_DB=/path/x.db node tools/seed-content.js
 *
 * 幂等：按**标题**判重，重复运行不会灌两遍（跑一次是"补"，跑十次还是那些帖）。
 * 这一点很重要——部署脚本里带上它，重启容器不该长出第二份社区。
 *
 * ★ 为什么不写进 lib/db.js 的迁移：迁移是"结构"，要在每个人拿到的下载版上跑；
 *   这些是**这一个站的社区内容**，跟产品的 schema 无关。混在一起，别人装
 *   laolvforum 会莫名多出十几个不认识的人在聊天。
 *
 * ★ 时间：ago 是"距今多少小时"，灌入时换算成绝对时间戳。
 *   所以这个脚本**跑得越晚，帖子的日期越晚**——如果隔几个月才补内容，
 *   上一批帖会显得很旧。要重排时间，删掉后重灌（或直接改库），不要指望它自己平移。
 */

const path = require('path');
const crypto = require('crypto');

const DB = require('../lib/db');
const MD = require('../lib/md');
const { THREADS } = require('./seed/threads');
const { known } = require('./seed/personas');

const dry = process.argv.includes('--dry');
const db = DB.db;
const now = Math.floor(Date.now() / 1000);
const H = 3600;

// ── 前置校验：作者必须都在人设表里，否则会凭空长出一个"查无此人"的 ID ──
// 站长本人不算人设（他是真账号），放行。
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

/* ★★ 2026-11-25 二改：种子内容**不再打 is_demo=1**（老吕当天下午拍板）
 *
 * 上午的做法是给种子帖打 is_demo=1、统计分两组报。老吕看了说：
 * 「论坛演示贴不要撤，把这些用户做成真正的用户，那些贴做成真实的用户发帖。」
 *
 * 所以现在的高质量做法是：
 *   ① 这里仍然只写帖子（user_id 先留 0）
 *   ② 造完**必须**接着跑 `node tools/bbs-seed-users.js --apply`
 *      它把每个署名在 accountd 里建成真账号，再回填 user_id、is_demo 归 0
 *
 * 为什么不在这个脚本里直接建账号：账号在**另一个库、另一个服务**（accountd），
 * 跨库写会话/哈希/审计是它的职责。这个脚本只管内容，分工不混。
 * 跑完脚本末尾会把这一步打印出来提醒，别只跑一半。
 *
 * is_demo 列保留（迁移 v8 建的），但从此恒为 0 —— 留着是为了不动表结构，
 * 不是因为还有"演示"这个概念。 */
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

  // 标签：默认挂版块 slug，让 /tag/gust 有内容（源码频道那个 tag 参数也落到这里）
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

/* ★ 这一步不能忘：种子帖的 user_id 全是 0，不跑下面那条，帖子的作者在账号中心
   就没有账号，"17 个发言人 vs 5 个用户"那个问题会立刻复现。 */
if (!dry && added > 0) {
  console.log('');
  console.log('⚠ 还需要一步，否则新帖的作者没有账号：');
  console.log('    node tools/bbs-seed-users.js --apply');
  console.log('  （它在 accountd 里给每个署名建真账号，再回填 user_id）');
}

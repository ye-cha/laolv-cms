#!/usr/bin/env node
/* 给 P0-6 四态验收造现场：一个主题 + 一楼 + 三条举报（含一条老口径 status='open'）。
   用法：node tools/seed-report.js [db路径]
   ★ 故意把第三条写成 'open' —— 迁移是在 lib/mod.js 加载时跑的，
     所以这条必须还没被迁移，才能证明"老库升级后旧值真的变了"。 */
const path = require('path');
const { DatabaseSync } = require('node:sqlite');

const file = process.argv[2] || path.join(__dirname, '..', 'data', 'bbs.db');
const db = new DatabaseSync(file);
const now = Math.floor(Date.now() / 1000);

function table(sql) { db.exec(sql); }

// 主题与楼层：表结构由 lib/db.js 建，这里只补最小可用的行
const t = db.prepare('SELECT id FROM topics ORDER BY id LIMIT 1').get();
let topicId;
if (t) topicId = t.id;
else {
  const c = db.prepare('SELECT id FROM categories ORDER BY id LIMIT 1').get();
  const catId = c ? c.id : 1;
  const info = db.prepare(`INSERT INTO topics(cat_id,user_id,user_name,title,last_at,last_user,created_at)
      VALUES (?,?,?,?,?,?,?)`)
    .run(catId, 1, '验收员', 'P0-6 四态验收帖', now, '验收员', now);
  topicId = Number(info.lastInsertRowid);
}

const p = db.prepare('SELECT id FROM posts WHERE topic_id=? ORDER BY id LIMIT 1').get(topicId);
let postId;
if (p) postId = p.id;
else {
  const info = db.prepare(`INSERT INTO posts(topic_id,user_id,user_name,floor,body,created_at)
      VALUES (?,?,?,?,?,?)`).run(topicId, 2, '灌水君', 2, '这一楼会被举报。', now);
  postId = Number(info.lastInsertRowid);
}

db.prepare('DELETE FROM reports').run();
const ins = db.prepare(`INSERT INTO reports(target_kind,target_id,topic_id,reporter,reason,note,status,created_at)
    VALUES (?,?,?,?,?,?,?,?)`);
ins.run('post', postId, topicId, '路人甲', 'ad', '广告嫌疑', 'pending', now);
ins.run('post', postId, topicId, '路人乙', 'abuse', '人身攻击', 'pending', now);
/* 老口径 —— 等着被 migrateReportStatus() 改掉 */
ins.run('topic', topicId, topicId, '路人丙', 'spam', '整帖刷屏', 'open', now);

const rows = db.prepare('SELECT id,target_kind,status,reporter FROM reports ORDER BY id').all();
console.log(JSON.stringify({ file, topicId, postId, reports: rows }, null, 2));

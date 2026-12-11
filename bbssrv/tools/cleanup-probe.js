// 清理验收痕迹：删测试回复 + 测试账号。计数一起回滚。
const { DatabaseSync } = require('node:sqlite');
const db = new DatabaseSync('/app/data/bbs.db');
db.exec('PRAGMA busy_timeout = 3000');

const MARK = '这是一条验收用的回复：验证发帖链路';
const del = db.prepare('SELECT id, topic_id FROM posts WHERE body LIKE ?').all(MARK + '%');
console.log('待删回复:', del.length);
for (const p of del) {
  db.prepare('DELETE FROM posts WHERE id=?').run(p.id);
  db.prepare('UPDATE topics SET replies = MAX(0, replies-1) WHERE id=?').run(p.topic_id);
  db.prepare(`UPDATE categories SET post_count = (
      SELECT COUNT(*) FROM posts pp JOIN topics t ON t.id=pp.topic_id
      WHERE t.cat_id=categories.id AND pp.deleted_at=0) WHERE id IN
      (SELECT cat_id FROM topics WHERE id=?)`).run(p.topic_id);
}
const t1 = db.prepare('SELECT id,replies,(SELECT COUNT(*) FROM posts WHERE topic_id=topics.id) real_n FROM topics WHERE id=1').get();
console.log('主题1: replies=', t1.replies, ' 实际楼层=', t1.real_n);
const maxFloor = db.prepare('SELECT MAX(floor) m FROM posts WHERE topic_id=1').get().m;
console.log('主题1 最大楼层:', maxFloor);
console.log('分类计数:', JSON.stringify(db.prepare('SELECT slug,topic_count,post_count FROM categories').all()));

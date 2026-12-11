// 修残留：删掉回复后，topics.last_user / last_at 还指着那个测试账号
const { DatabaseSync } = require('node:sqlite');
const db = new DatabaseSync('/app/data/bbs.db');
db.exec('PRAGMA busy_timeout = 3000');

const bad = db.prepare(`SELECT id,title,last_user FROM topics WHERE last_user='sso_probe'`).all();
console.log('受影响主题:', bad.length);

db.exec(`UPDATE topics SET
  last_user = COALESCE((SELECT user_name FROM posts WHERE topic_id=topics.id AND deleted_at=0 ORDER BY floor DESC LIMIT 1), user_name),
  last_at   = COALESCE((SELECT MAX(created_at) FROM posts WHERE topic_id=topics.id AND deleted_at=0), last_at)
  WHERE last_user='sso_probe'`);

db.exec(`UPDATE posts SET user_name='laolv' WHERE user_name='sso_probe'`);   // 保险：不该有，有就归位
db.exec(`DELETE FROM user_ext WHERE username='sso_probe'`);

console.log('修后:', JSON.stringify(db.prepare(`SELECT id,last_user FROM topics ORDER BY id`).all()));
console.log('残留检查:', db.prepare(`SELECT COUNT(*) c FROM topics WHERE last_user='sso_probe'`).get().c,
  db.prepare(`SELECT COUNT(*) c FROM posts WHERE user_name='sso_probe'`).get().c);

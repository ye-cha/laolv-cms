

const { openDb } = require('/opt/accountd/lib/db');
const P = require('/opt/accountd/lib/pass');

const hash = process.argv[2];
const plain = process.argv[3] || 'bcrypt-test-9Xa';
if (!hash) { console.error('缺少 hash 参数'); process.exit(1); }

const db = openDb();
const t = Math.floor(Date.now() / 1000);


const v = P.verifyPassword(plain, hash, 'bcrypt');
console.log('离线验证:', JSON.stringify({ ok: v.ok, needUpgrade: v.needUpgrade, reason: v.reason || null }));


db.prepare('DELETE FROM users WHERE username=?').run('bctest');
db.prepare(`INSERT INTO users (username,pw_hash,pw_algo,nickname,role,status,approved,created_at,updated_at)
  VALUES (?,?,?,?,?,?,?,?,?)`)
  .run('bctest', hash, 'bcrypt', 'bcrypt测试', 'user', 'active', 1, t, t);
console.log('已插入 bctest 账号（pw_algo=bcrypt）');

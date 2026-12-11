// 临时测试账号：验证跨站 SSO 用，验完用 delete-test-user.js 删掉
// 只在线上容器里跑，不落任何密码到日志
const { openDb } = require('/app/lib/db');
const P = require('/app/lib/pass');

const NAME = process.env.T_NAME || 'sso_probe';
const PW = process.env.T_PW || ('Probe-' + Math.random().toString(36).slice(2, 10));

const db = openDb();
const old = db.prepare('SELECT id FROM users WHERE lower(username)=lower(?)').get(NAME);
if (old) db.prepare('DELETE FROM users WHERE id=?').run(old.id);

const now = Math.floor(Date.now() / 1000);
const info = db.prepare(`INSERT INTO users
  (username,email,pw_hash,pw_algo,nickname,role,status,approved,approved_at,tier,created_at,updated_at)
  VALUES (?,?,?,?,?,'user','active',1,?,'free',?,?)`)
  .run(NAME, NAME + '@example.invalid', P.hashPassword(PW).hash, 'scrypt', NAME, now, now, now);

console.log(JSON.stringify({ id: Number(info.lastInsertRowid), username: NAME, password: PW }));

// 一次性验证脚本：造一个 bcrypt 密码的账号，验证「PHP 校验 → 自动升级 scrypt」这条链路
// 用法：node _mk-bcrypt.js '<bcrypt hash>' '<明文密码>'
const { openDb } = require('/opt/accountd/lib/db');
const P = require('/opt/accountd/lib/pass');

const hash = process.argv[2];
const plain = process.argv[3] || 'bcrypt-test-9Xa';
if (!hash) { console.error('缺少 hash 参数'); process.exit(1); }

const db = openDb();
const t = Math.floor(Date.now() / 1000);

// 1) 离线直接验证一次（不经过 HTTP），确认 PHP 那条路本身通
const v = P.verifyPassword(plain, hash, 'bcrypt');
console.log('离线验证:', JSON.stringify({ ok: v.ok, needUpgrade: v.needUpgrade, reason: v.reason || null }));

// 2) 写进库，供 HTTP 登录测试
db.prepare('DELETE FROM users WHERE username=?').run('bctest');
db.prepare(`INSERT INTO users (username,pw_hash,pw_algo,nickname,role,status,approved,created_at,updated_at)
  VALUES (?,?,?,?,?,?,?,?,?)`)
  .run('bctest', hash, 'bcrypt', 'bcrypt测试', 'user', 'active', 1, t, t);
console.log('已插入 bctest 账号（pw_algo=bcrypt）');

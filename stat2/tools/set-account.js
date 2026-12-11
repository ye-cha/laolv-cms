// 把平台超管账号改成指定账号 + 密码
// 用法: node set-account.js <新账号> <新密码>
const crypto = require('crypto');
const { DatabaseSync } = require('node:sqlite');

function hashPassword(pw) {
  const salt = crypto.randomBytes(16).toString('hex');
  return salt + ':' + crypto.scryptSync(String(pw), salt, 32).toString('hex');
}

const newAcc = String(process.argv[2] || '').trim().toLowerCase();
const newPw = String(process.argv[3] || '');
if (!/^[a-z0-9][a-z0-9._@-]{2,119}$/.test(newAcc)) {
  console.error('账号格式不合法:', newAcc);
  process.exit(1);
}
if (newPw.length < 8 || newPw.length > 128) {
  console.error('密码长度必须是 8~128');
  process.exit(1);
}

const db = new DatabaseSync('/app/data/stats.db');
const admins = db.prepare("SELECT id,email,role FROM users WHERE role='admin' ORDER BY id").all();
console.log('现有超管:', JSON.stringify(admins));
if (admins.length !== 1) {
  console.error('超管数量不是 1，停下来人工确认（避免改错账号）');
  process.exit(1);
}
const target = admins[0];

const clash = db.prepare('SELECT id,email FROM users WHERE email=?').get(newAcc);
if (clash && clash.id !== target.id) {
  console.error('账号已被占用:', clash);
  process.exit(1);
}

const now = Math.floor(Date.now() / 1000);
// 同时把 pw_changed_at 推到当前时间：这会让所有旧登录会话立即失效
db.prepare(`UPDATE users SET email=?, pw_hash=?, pw_changed_at=?,
    approved=1, tier='vip', nickname=CASE WHEN nickname='' THEN ? ELSE nickname END
  WHERE id=?`).run(newAcc, hashPassword(newPw), now, newAcc, target.id);

// 旧会话全部清掉（改密后本来就该踢下线，这里显式清一遍，不留悬空 token）
const killed = db.prepare('DELETE FROM auth_sessions WHERE user_id=?').run(target.id).changes;
// 该账号名下站点的录屏权限保持 VIP
db.prepare(`UPDATE sites SET vip=1 WHERE id IN (SELECT site_id FROM members WHERE user_id=?)`).run(target.id);

const after = db.prepare('SELECT id,email,role,approved,tier,status FROM users WHERE id=?').get(target.id);
console.log('改后:', JSON.stringify(after));
console.log('清掉旧会话:', killed, '个');
db.close();

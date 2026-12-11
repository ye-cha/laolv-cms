'use strict';
/**
 * 设备凭证的救援命令（只能在服务器上跑）
 *
 *   node tools/device-cli.js list
 *   node tools/device-cli.js list --user laolv
 *   node tools/device-cli.js revoke-all --user laolv
 *   node tools/device-cli.js revoke --id <设备id>
 *
 * 为什么必须有这条命令：所有设备都丢了（换电脑、手机重置、硬盘坏）时，
 * Web 面已经进不去了 —— 而"重新登记设备"这个动作本身要求先登录并且有设备。
 * 唯一的带外通道是 SSH。这不是漏洞，是设计的一部分：
 * 有 SSH 就等于有 root，本来就能改库；凭证保护的是 Web 面，不是服务器。
 *
 * 线上跑法（容器 /app 是只读挂载，不能 docker cp 进去）：
 *   scp tools/device-cli.js root@host:/opt/accountd/tools/
 *   docker exec accountd node /app/tools/device-cli.js revoke-all --user laolv
 */

const { DatabaseSync } = require('node:sqlite');
const path = require('path');
const fs = require('fs');

const argv = process.argv.slice(2);
const cmd = argv[0] || 'list';
const argOf = (f) => {
  const i = argv.indexOf(f);
  return i > -1 && argv[i + 1] ? argv[i + 1] : '';
};
const DB = process.env.DB_FILE || path.join(__dirname, '..', 'data', 'account.db');

if (!fs.existsSync(DB)) {
  console.error('找不到账号库：' + DB);
  process.exit(1);
}

const db = new DatabaseSync(DB);
db.exec('PRAGMA busy_timeout = 5000');

const now = () => Math.floor(Date.now() / 1000);
const fmt = t => (t ? new Date(t * 1000).toISOString().slice(0, 16).replace('T', ' ') : '—');

function findUser(name) {
  if (!name) return null;
  return db.prepare('SELECT id, username, role FROM users WHERE lower(username)=lower(?)').get(name);
}

if (cmd === 'list') {
  const u = argOf('--user');
  let rows;
  if (u) {
    const user = findUser(u);
    if (!user) { console.error('没有这个账号：' + u); process.exit(1); }
    rows = db.prepare('SELECT d.*, u.username FROM devices d JOIN users u ON u.id=d.user_id WHERE d.user_id=? ORDER BY d.revoked_at, d.created_at DESC').all(user.id);
  } else {
    rows = db.prepare('SELECT d.*, u.username FROM devices d JOIN users u ON u.id=d.user_id ORDER BY u.username, d.created_at DESC').all();
  }
  if (!rows.length) { console.log('（没有已登记的设备）'); process.exit(0); }
  console.log('账号'.padEnd(14) + '设备'.padEnd(24) + '级别  最后使用            状态');
  for (const r of rows) {
    console.log(
      String(r.username).padEnd(14) +
      String(r.label || '未命名').slice(0, 22).padEnd(24) +
      String('L' + r.level).padEnd(5) +
      fmt(r.last_used_at).padEnd(21) +
      (r.revoked_at ? '已停用' : '正常')
    );
  }
  process.exit(0);
}

if (cmd === 'revoke-all') {
  const u = argOf('--user');
  const user = findUser(u);
  if (!user) { console.error('用法：revoke-all --user <账号名>'); process.exit(1); }
  const n = db.prepare('SELECT COUNT(*) c FROM devices WHERE user_id=? AND revoked_at=0').get(user.id).c;
  if (!n) { console.log(`${user.username} 没有在用中的设备，不用做什么`); process.exit(0); }
  db.prepare('UPDATE devices SET revoked_at=? WHERE user_id=? AND revoked_at=0').run(now(), user.id);
  db.prepare('INSERT INTO audit (at,actor_id,actor,action,target_id,note) VALUES (?,?,?,?,?,?)')
    .run(now(), 0, 'device-cli', 'device_revoke_all', user.id, `命令行停用 ${n} 台`);
  console.log(`已停用 ${user.username} 的 ${n} 台设备。`);
  console.log('现在用密码登录 → 后台「安全」页 → 重新登记这台设备。');
  process.exit(0);
}

if (cmd === 'revoke') {
  const id = argOf('--id');
  if (!id) { console.error('用法：revoke --id <设备id>'); process.exit(1); }
  const r = db.prepare('UPDATE devices SET revoked_at=? WHERE id=? AND revoked_at=0').run(now(), id);
  if (!r.changes) { console.error('没有这台设备（或已停用）：' + id); process.exit(1); }
  console.log('已停用 ' + id);
  process.exit(0);
}

console.log(`用法：
  node tools/device-cli.js list [--user 账号名]
  node tools/device-cli.js revoke-all --user 账号名
  node tools/device-cli.js revoke --id 设备id`);

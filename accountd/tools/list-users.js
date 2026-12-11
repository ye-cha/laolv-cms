
const { openDb } = require('/app/lib/db');
const db = openDb();
const rows = db.prepare(`SELECT id,username,email,role,status,approved,tier,pw_algo,
  datetime(last_login_at,'unixepoch','+8 hours') last_login, length(pw_hash) hlen
  FROM users ORDER BY id`).all();
console.log('账号数:', rows.length);
rows.forEach(r => console.log(
  [String(r.id).padStart(3), (r.username || '').padEnd(14), (r.role || '').padEnd(6),
   (r.status || '').padEnd(9), 'approved=' + r.approved, r.tier,
   r.pw_algo + '(' + r.hlen + ')', 'last=' + (r.last_login || '-')].join(' ')
));

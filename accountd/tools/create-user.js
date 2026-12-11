#!/usr/bin/env node
'use strict';
/**
 * 账号中心命令行工具 —— 服务器上没有浏览器时的后路。
 *
 * 为什么必须有这个：
 *   1. 老站 bcrypt 密码在「没有 PHP 的机器」上验不了，唯一解法是重置密码
 *   2. 把自己锁在外面（忘了超管密码 / 超管账号停用）时，得有个不经过 HTTP 的入口
 *   3. 新机器初始化，需要造第一个超管
 *
 * 用法：
 *   node tools/create-user.js --list
 *   node tools/create-user.js --new boss --pw 'xxx' --role admin
 *   node tools/create-user.js --reset laolv            # 自动生成强密码并打印一次
 *   node tools/create-user.js --reset laolv --pw 'xxx'
 *   node tools/create-user.js --approve 5
 *   node tools/create-user.js --role 5 admin
 *   node tools/create-user.js --disable 5   /  --enable 5
 *   node tools/create-user.js --delete 5
 */

const crypto = require('crypto');
const { openDb } = require('../lib/db');
const P = require('../lib/pass');

const db = openDb();
const args = process.argv.slice(2);
const has = n => args.includes('--' + n);
const val = (n, d) => { const i = args.indexOf('--' + n); return i >= 0 && args[i + 1] ? args[i + 1] : d; };
const now = () => Math.floor(Date.now() / 1000);

function fail(msg) { console.error('✗ ' + msg); process.exit(1); }

function findUser(key) {
  const k = String(key);
  const byId = /^\d+$/.test(k) ? db.prepare('SELECT * FROM users WHERE id=?').get(Number(k)) : null;
  if (byId) return byId;
  return db.prepare('SELECT * FROM users WHERE lower(username)=lower(?)').get(k)
    || db.prepare("SELECT * FROM users WHERE email<>'' AND lower(email)=lower(?)").get(k);
}

function list() {
  const rows = db.prepare(`SELECT id,username,email,nickname,role,tier,pw_algo,status,approved,
    legacy_id,created_at,last_login_at FROM users ORDER BY id`).all();
  if (!rows.length) { console.log('（还没有任何账号）'); return; }
  console.log('ID  账号                  邮箱                        角色   等级  密码     审核    状态      老站ID');
  for (const r of rows) {
    console.log([
      String(r.id).padEnd(3),
      String(r.username).padEnd(20),
      String(r.email || '-').slice(0, 26).padEnd(27),
      r.role.padEnd(5),
      r.tier.padEnd(4),
      r.pw_algo.padEnd(7),
      (r.approved ? '已通过' : '待审核').padEnd(7),
      (r.status === 'active' ? '正常' : '停用').padEnd(8),
      r.legacy_id || '-',
    ].join(' '));
  }
  const b = rows.filter(r => r.pw_algo === 'bcrypt').length;
  console.log(`\n共 ${rows.length} 个账号，其中 ${b} 个仍是老站 bcrypt 密码（登录一次自动升级）`);
  console.log('PHP 校验器:', P.PHP_AVAILABLE() ? '可用' : '不可用 —— bcrypt 账号必须重置密码才能登录');
}

// ── 列表 ──
if (has('list') || args.length === 0) { list(); process.exit(0); }

// ── 新建 ──
if (has('new')) {
  const username = val('new');
  if (!username) fail('--new 后面跟账号名');
  if (!/^[^\s\u0000-\u001f]{2,50}$/.test(username)) fail('账号 2~50 位，不能含空格');
  if (db.prepare('SELECT id FROM users WHERE lower(username)=lower(?)').get(username)) fail('账号已存在');

  const role = val('role', 'user') === 'admin' ? 'admin' : 'user';
  const email = String(val('email', '')).trim().toLowerCase();
  let pw = val('pw', '');
  if (!pw) {
    pw = crypto.randomBytes(9).toString('base64').replace(/[+/=]/g, '').slice(0, 12) + 'aA1';
    console.log('自动生成密码（只显示这一次）:', pw);
  }
  const weak = P.checkStrength(pw);
  if (weak) fail(weak);

  const h = P.hashPassword(pw);
  const t = now();
  const info = db.prepare(`INSERT INTO users
    (username,email,pw_hash,pw_algo,nickname,role,status,approved,approved_at,audit_note,tier,created_at,updated_at)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`)
    .run(username, email, h.hash, h.algo, username, role, 'active', 1, t, '命令行创建',
      role === 'admin' ? 'vip' : 'free', t, t);
  db.prepare('INSERT INTO audit (at,actor_id,actor,action,target_id,note) VALUES (?,?,?,?,?,?)')
    .run(t, 0, 'cli', 'cli_create_user', Number(info.lastInsertRowid), username);
  console.log(`✓ 已创建 #${info.lastInsertRowid} ${username}（${role}）`);
  process.exit(0);
}

// ── 重置密码 ──
if (has('reset')) {
  const u = findUser(val('reset'));
  if (!u) fail('找不到这个账号');
  let pw = val('pw', '');
  if (!pw) {
    pw = crypto.randomBytes(9).toString('base64').replace(/[+/=]/g, '').slice(0, 12) + 'aA1';
    console.log('新密码（只显示这一次，请立刻记下）:');
    console.log('  ' + pw);
  }
  const weak = P.checkStrength(pw);
  if (weak) fail(weak);
  const h = P.hashPassword(pw);
  const t = now();
  db.prepare('UPDATE users SET pw_hash=?, pw_algo=?, updated_at=?, approved=1 WHERE id=?')
    .run(h.hash, h.algo, t, u.id);
  // 重置密码后把所有旧会话踢掉
  db.prepare('DELETE FROM sessions WHERE user_id=?').run(u.id);
  db.prepare('INSERT INTO audit (at,actor_id,actor,action,target_id,note) VALUES (?,?,?,?,?,?)')
    .run(t, 0, 'cli', 'cli_reset_password', u.id, u.username);
  console.log(`✓ ${u.username} 的密码已重置（算法 ${h.algo}），旧登录已全部失效`);
  process.exit(0);
}

// ── 改角色 ──
if (has('role')) {
  const u = findUser(val('role'));
  if (!u) fail('找不到这个账号');
  const r = val('role2', args[args.indexOf('--role') + 2] || '');
  const want = r === 'admin' || r === 'user' ? r : null;
  if (!want) fail('用法: --role <账号|id> admin|user');
  if (want === 'user' && u.role === 'admin') {
    const left = db.prepare("SELECT COUNT(*) c FROM users WHERE role='admin' AND id<>?").get(u.id).c;
    if (left === 0) fail('这是最后一个超管，不能降级');
  }
  db.prepare('UPDATE users SET role=?, updated_at=? WHERE id=?').run(want, now(), u.id);
  console.log(`✓ ${u.username} 现在是 ${want}`);
  process.exit(0);
}

// ── 审核 / 停用 / 启用 / 删除 ──
for (const [flag, field, value, label] of [
  ['approve', 'approved', 1, '已通过审核'],
  ['unapprove', 'approved', 0, '已驳回'],
  ['enable', 'status', 'active', '已启用'],
  ['disable', 'status', 'disabled', '已停用'],
]) {
  if (!has(flag)) continue;
  const u = findUser(val(flag));
  if (!u) fail('找不到这个账号');
  if (field === 'status' && value === 'disabled' && u.role === 'admin') {
    const left = db.prepare("SELECT COUNT(*) c FROM users WHERE role='admin' AND status='active' AND id<>?").get(u.id).c;
    if (left === 0) fail('这是最后一个可用的超管，停用就没人能管了');
  }
  db.prepare(`UPDATE users SET ${field}=?, updated_at=? WHERE id=?`).run(value, now(), u.id);
  if (field === 'status' || value === 0) db.prepare('DELETE FROM sessions WHERE user_id=?').run(u.id);
  console.log(`✓ ${u.username} ${label}`);
  process.exit(0);
}

if (has('delete')) {
  const u = findUser(val('delete'));
  if (!u) fail('找不到这个账号');
  if (u.role === 'admin') {
    const left = db.prepare("SELECT COUNT(*) c FROM users WHERE role='admin' AND id<>?").get(u.id).c;
    if (left === 0) fail('这是最后一个超管，不能删除');
  }
  db.prepare('DELETE FROM users WHERE id=?').run(u.id);
  console.log(`✓ 已删除 ${u.username}（会话与站点归属一起删）`);
  process.exit(0);
}

console.log(`用法:
  node tools/create-user.js --list
  node tools/create-user.js --new <账号> [--pw <密码>] [--email <邮箱>] [--role admin|user]
  node tools/create-user.js --reset <账号|id> [--pw <新密码>]
  node tools/create-user.js --role <账号|id> admin|user
  node tools/create-user.js --approve|--unapprove <账号|id>
  node tools/create-user.js --enable|--disable <账号|id>
  node tools/create-user.js --delete <账号|id>`);

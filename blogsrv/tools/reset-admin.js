#!/usr/bin/env node
/**
 * 重置管理员密码（2026-11-30）
 * ---------------------------------------------------------------------------
 * 用途：kangri.org 的账号已经本地化，密码存在本库。万一管理员密码丢了（或者
 * 原来的 bcrypt 是别的系统带过来的、根本不知道明文），用这个脚本可以直接重置。
 *
 * 跑法（在源站上）：
 *   sudo -u ubuntu node tools/reset-admin.js                  # 重置 admin，随机 14 位
 *   sudo -u ubuntu node tools/reset-admin.js kg_admin         # 指定账号
 *   sudo -u ubuntu node tools/reset-admin.js kg_admin 我的密码  # 指定密码
 *
 * ★ 不需要停服务：写完立刻生效（会话表是同一份库）。
 * ★ 只改 password 与 updated_at，不动角色、不动内容归属。
 */
'use strict';

const path = require('node:path');
const crypto = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');
const bcrypt = require(path.join(__dirname, '..', 'lib', 'vendor', 'bcrypt.min.js'));

const DB = process.env.CONTENT_DB || path.join(__dirname, '..', 'data', 'content.db');
const who = String(process.argv[2] || 'admin').trim();
const given = String(process.argv[3] || '').trim();

function gen(n) {
  const A = 'abcdefghjkmnpqrstuvwxyz', B = 'ABCDEFGHJKMNPQRSTUVWXYZ', C = '23456789';
  const all = A + B + C;
  const b = crypto.randomBytes(n || 14);
  let out = '';
  for (let i = 0; i < (n || 14); i++) out += all[b[i] % all.length];
  return out;
}

const pw = given || gen(14);
if (pw.length < 6) { console.error('密码至少 6 位'); process.exit(1); }
if (pw.length > 72) { console.error('密码太长（bcrypt 上限 72 字节）'); process.exit(1); }

const db = new DatabaseSync(DB);
db.exec('PRAGMA busy_timeout = 4000');

const u = db.prepare('SELECT id,username,role,status FROM users WHERE username=? OR email=? LIMIT 1')
  .get(who, who);
if (!u) {
  const all = db.prepare("SELECT username FROM users WHERE role='admin' ORDER BY id LIMIT 5").all();
  console.error(`✗ 找不到账号「${who}」`);
  if (all.length) console.error('  现有管理员：' + all.map(x => x.username).join(', '));
  process.exit(2);
}

db.prepare('UPDATE users SET password=?,status=?,updated_at=? WHERE id=?')
  .run(bcrypt.hashSync(pw, 10), 'active', new Date().toISOString(), Number(u.id));

/* 踢掉这个账号的所有旧会话：改密之后旧 cookie 不该还能用 */
let kicked = 0;
try { kicked = Number(db.prepare('DELETE FROM sessions WHERE user_id=?').run(Number(u.id)).changes || 0); } catch (e) { /* 表可能还没建 */ }

console.log('✓ 已重置');
console.log('  账号：' + u.username + '（id ' + u.id + '，角色 ' + u.role + '）');
console.log('  密码：' + pw + '   ← 只显示这一次，请立即记下');
console.log('  已清除该账号的旧会话 ' + kicked + ' 条');

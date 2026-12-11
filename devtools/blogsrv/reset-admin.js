#!/usr/bin/env node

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


let kicked = 0;
try { kicked = Number(db.prepare('DELETE FROM sessions WHERE user_id=?').run(Number(u.id)).changes || 0); } catch (e) {  }

console.log('✓ 已重置');
console.log('  账号：' + u.username + '（id ' + u.id + '，角色 ' + u.role + '）');
console.log('  密码：' + pw + '   ← 只显示这一次，请立即记下');
console.log('  已清除该账号的旧会话 ' + kicked + ' 条');

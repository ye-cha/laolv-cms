#!/usr/bin/env node
'use strict';


const fs = require('fs');
const path = require('path');
const { openDb } = require('../lib/db');

const args = process.argv.slice(2);
const file = args.find(a => !a.startsWith('--'));
const APPLY = args.includes('--apply');
const FORCE = args.includes('--force');

if (!file) {
  console.error('用法: node tools/import-users.js <users.tsv> [--apply] [--force]');
  process.exit(1);
}
if (!fs.existsSync(file)) {
  console.error('找不到文件:', file);
  process.exit(1);
}

const raw = fs.readFileSync(file, 'utf8').replace(/\r/g, '');
const lines = raw.split('\n').filter(l => l.trim() !== '');
const head = lines[0].split('\t');
const idx = name => head.indexOf(name);


const NEED = ['id', 'username', 'email', 'password', 'role', 'display_name', 'bio', 'avatar',
  'website', 'social', 'status', 'created_at', 'last_login_at'];
const missing = NEED.filter(n => idx(n) < 0);
if (missing.length) {
  console.error('导出文件缺少列:', missing.join(', '));
  console.error('实际列:', head.join(' | '));
  process.exit(1);
}

const db = openDb();
const now = Math.floor(Date.now() / 1000);


function ts(s) {
  if (!s || s === 'NULL' || s.startsWith('0000')) return 0;
  const t = Date.parse(String(s).replace(' ', 'T') + 'Z');   
  return Number.isFinite(t) ? Math.floor(t / 1000) : 0;
}

const stat = { total: 0, created: 0, updated: 0, skipped: 0, upgradedRole: 0 };

for (const line of lines.slice(1)) {
  const c = line.split('\t');
  const get = n => c[idx(n)] === undefined || c[idx(n)] === 'NULL' ? '' : c[idx(n)];

  const legacyId = Number(get('id')) || 0;
  const username = get('username').trim();
  const email = get('email').trim().toLowerCase();
  const pwHash = get('password').trim();
  if (!username || !pwHash) { stat.skipped++; continue; }
  stat.total++;

  
  const role = get('role') === 'admin' ? 'admin' : 'user';
  const status = get('status') === 'disabled' ? 'disabled' : 'active';
  const nickname = get('display_name').trim().slice(0, 20) || username;
  const bio = get('bio').trim().slice(0, 500);
  const avatar = get('avatar').trim().slice(0, 300);
  const website = get('website').trim().slice(0, 300);
  let social = get('social').trim();
  if (social && social !== 'null') { try { JSON.parse(social); } catch (e) { social = ''; } } else social = '';
  const created = ts(get('created_at')) || now;
  const lastLogin = ts(get('last_login_at'));

  
  let exist = legacyId ? db.prepare('SELECT * FROM users WHERE legacy_id=?').get(legacyId) : null;
  if (!exist) exist = db.prepare('SELECT * FROM users WHERE lower(username)=lower(?)').get(username);
  if (!exist && email) exist = db.prepare("SELECT * FROM users WHERE email<>'' AND lower(email)=lower(?)").get(email);

  
  const algo = /^\$2[aby]\$/.test(pwHash) ? 'bcrypt' : 'scrypt';

  if (exist) {
    if (!APPLY) { stat.skipped++; continue; }
    if (FORCE) {
      db.prepare(`UPDATE users SET pw_hash=?, pw_algo=?, legacy_id=?, legacy_src='laolv', updated_at=?
        WHERE id=?`).run(pwHash, algo, legacyId, now, exist.id);
      stat.updated++;
    } else {
      
      db.prepare(`UPDATE users SET legacy_id=?, legacy_src='laolv' WHERE id=? AND legacy_id=0`)
        .run(legacyId, exist.id);
      stat.skipped++;
    }
    continue;
  }

  if (!APPLY) { stat.created++; continue; }

  db.prepare(`INSERT INTO users
    (username,email,pw_hash,pw_algo,nickname,bio,avatar,website,social,
     role,status,approved,approved_at,audit_note,tier,
     created_at,updated_at,last_login_at,legacy_id,legacy_src)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
    .run(username, email, pwHash, algo, nickname, bio, avatar, website, social,
      role, status,
      
      
      1, created, '从老站 laolv.org 迁移',
      role === 'admin' ? 'vip' : 'free',
      created, now, lastLogin, legacyId, 'laolv');
  stat.created++;
}

console.log(APPLY ? '=== 已写入 ===' : '=== 预演（加 --apply 才写库）===');
console.log('  老站用户    ', stat.total);
console.log('  新建        ', stat.created);
console.log('  覆盖        ', stat.updated);
console.log('  跳过(已存在)', stat.skipped);

if (APPLY) {
  const rows = db.prepare(`SELECT id,username,email,role,tier,pw_algo,status,approved,legacy_id
    FROM users ORDER BY id`).all();
  console.log('\n当前账号中心:');
  for (const r of rows) {
    console.log(`  #${String(r.id).padStart(2)} ${r.username.padEnd(18)} ${r.role.padEnd(6)} ${r.tier.padEnd(4)} ${r.pw_algo.padEnd(7)} ${r.approved ? '已审核' : '待审核'} ${r.status.padEnd(8)} legacy=${r.legacy_id || '-'}`);
  }
  const bcrypt = rows.filter(r => r.pw_algo === 'bcrypt').length;
  if (bcrypt) {
    console.log(`\n⚠ 有 ${bcrypt} 个账号还是老站 bcrypt 密码：`);
    console.log('  他们首次登录时由系统 PHP 校验一次，通过后自动升级为 scrypt，之后不依赖 PHP。');
    console.log('  若这台机器没有 PHP，请立刻用 tools/create-user.js --reset 给他们设新密码。');
  }
}

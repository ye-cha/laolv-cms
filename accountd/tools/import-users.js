#!/usr/bin/env node
'use strict';
/**
 * 从老站（laolv.org / MySQL ye_users）导入账号到账号中心。
 *
 * 设计取舍：
 *   老站密码是 bcrypt（$2y$10$…），Node 内置 crypto 不支持。
 *   这里**原样保留**哈希并把 pw_algo 标成 bcrypt，等用户登录时由 lib/pass.js
 *   调系统 PHP 验一次，验过立刻升级成 scrypt。用户完全无感、不用改密码。
 *
 *   代价必须说清楚：如果老站连 PHP 运行时都删了，
 *   「迁移后一次都没登录过」的账号就验不了 —— 需要管理员重置密码。
 *
 * 用法：
 *   node tools/import-users.js users.tsv            # 预演（只报告，不写库）
 *   node tools/import-users.js users.tsv --apply    # 真写
 *   node tools/import-users.js users.tsv --apply --force   # 已存在的也覆盖密码哈希
 */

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

// 需要的列：老站的字段名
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

/** MySQL datetime → unix 秒；空值给 0 */
function ts(s) {
  if (!s || s === 'NULL' || s.startsWith('0000')) return 0;
  const t = Date.parse(String(s).replace(' ', 'T') + 'Z');   // MySQL DATETIME 按 UTC 存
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

  // 老站角色 admin | subscriber → 这里 admin | user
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

  // 是否已存在：按 legacy_id → 用户名 → 邮箱 依次找
  let exist = legacyId ? db.prepare('SELECT * FROM users WHERE legacy_id=?').get(legacyId) : null;
  if (!exist) exist = db.prepare('SELECT * FROM users WHERE lower(username)=lower(?)').get(username);
  if (!exist && email) exist = db.prepare("SELECT * FROM users WHERE email<>'' AND lower(email)=lower(?)").get(email);

  // 老站用户已存在过 → 默认不动他的密码（他可能已经在新站改过密码了）
  const algo = /^\$2[aby]\$/.test(pwHash) ? 'bcrypt' : 'scrypt';

  if (exist) {
    if (!APPLY) { stat.skipped++; continue; }
    if (FORCE) {
      db.prepare(`UPDATE users SET pw_hash=?, pw_algo=?, legacy_id=?, legacy_src='laolv', updated_at=?
        WHERE id=?`).run(pwHash, algo, legacyId, now, exist.id);
      stat.updated++;
    } else {
      // 只补齐迁移元信息，绝不动密码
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
      // ★ approved=1：老用户不该因为"升级"被卡进审核队列，
      //   他们本来就是合法用户，审核是新申请制才需要的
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

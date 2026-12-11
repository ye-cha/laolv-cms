#!/usr/bin/env node
/**
 * 最小统计样本（只为验收 export.csv / 公开仪表盘，**不灌几十万行**）
 * ---------------------------------------------------------------------------
 * `seed.js` 是演示站用的，会写 40 万行量级的会话与明细 —— 在线上机器跑一次
 * 光 WAL 就 400MB+，违反「验收不许压垮服务器」。这里只要 60 条会话，
 * 目的是把「路由存在、被调用、输出格式对、IP 脱敏对」这四件事验证掉。
 *
 * 跑法：DB_FILE=/opt/stat-test/data/stats.db node tools/seed-min.js
 */
'use strict';

const path = require('node:path');
const crypto = require('node:crypto');
const dbm = require(path.join(__dirname, '..', 'lib', 'db'));

const DB = process.env.DB_FILE || path.join(__dirname, '..', 'data', 'stats.db');
const db = dbm.openDb(DB);

const TZ = 480;
const now = Math.floor(Date.now() / 1000);
const SITE = 'testexport';

/* 管理员账号：新库没有超管，而 /api/sites/** 有登录闸门（匿名 401），
   不建一个就验不到导出。密码用参数给，默认随机并打印一次。
   ★ 这套只用于测试实例；生产用 tools/set-account.js。 */
const ADMIN = String(process.env.SEED_ADMIN || 'stat-test').toLowerCase();
const ADMIN_PW = String(process.env.SEED_PW || crypto.randomBytes(9).toString('base64url'));
{
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = salt + ':' + crypto.scryptSync(ADMIN_PW, salt, 32).toString('hex');
  const old = db.prepare('SELECT id FROM users WHERE email=?').get(ADMIN);
  if (old) {
    db.prepare(`UPDATE users SET pw_hash=?, role='admin', status='active', approved=1,
      tier='vip', pw_changed_at=? WHERE id=?`).run(hash, now, old.id);
  } else {
    db.prepare(`INSERT INTO users(email,pw_hash,created_at,nickname,role,status,pw_changed_at,approved,approved_at,tier)
      VALUES (?,?,?,?, 'admin','active',?,1,?, 'vip')`)
      .run(ADMIN, hash, now, '测试超管', now, now);
  }
  console.log('✓ 超管 ' + ADMIN + ' / ' + ADMIN_PW + '   ← 只打印这一次');
}

db.prepare(`INSERT OR REPLACE INTO sites
  (id,name,domain,base_url,tz_offset,retention_days,store_ip,features,record_rate,enabled,vip,archived,created_at)
  VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`)
  .run(SITE, '导出验收站', 'demo.example.com', 'https://demo.example.com', TZ, 90, 0,
    'depth', 0, 1, 0, 0, now - 86400 * 40);

const hosts = ['demo.example.com', 'www.demo.example.com'];
const devices = ['desktop', 'mobile', 'tablet'];
const cats = ['direct', 'search', 'social', 'ai'];
const paths = ['/', '/p/1.html', '/p/2.html', '/about.html'];
const cities = ['昆明', '勐海', '北京', '上海'];

const ins = db.prepare(`INSERT OR REPLACE INTO sessions
  (id,site_id,vid,start_ts,end_ts,pv,dur,entry_path,exit_path,host,scroll_avg,
   src_category,src_name,src_term,device,os,browser,lang,tz,
   geo_country,geo_region,geo_city,geo_isp,ip,ip_prefix,ip_hash,is_new,bounce)
  VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`);

let n = 0;
db.exec('BEGIN');
for (let i = 0; i < 60; i++) {
  const ts = now - i * 1800;
  const host = hosts[i % 2];
  const dev = devices[i % 3];
  const cat = cats[i % 4];
  const ip = '203.0.113.' + (10 + (i % 40));
  ins.run(
    's' + i + '-' + crypto.randomBytes(3).toString('hex'), SITE, 'v' + (i % 23),
    ts, ts + 120 + i, 1 + (i % 5), 60 + i * 3,
    paths[i % 4], paths[(i + 1) % 4], host, 30 + (i % 60),
    cat, cat === 'search' ? 'baidu' : (cat === 'ai' ? 'chatgpt' : ''),
    cat === 'search' ? ('普洱 山头 ' + (i % 3)) : '',
    dev, ['Windows', 'Android', 'iOS'][i % 3], ['Edge', 'Chrome', 'Safari'][i % 3],
    'zh-CN', 'Asia/Shanghai',
    '中国', '云南省', cities[i % 4], '电信',
    /* store_ip=0 → 明文 IP 不该出现在导出里，只留前缀。
       这里故意把明文写进去，用来验证导出时真的按 store_ip 脱敏。 */
    ip, ip.split('.').slice(0, 3).join('.') + '.0',
    crypto.createHash('sha256').update(ip + 'salt').digest('hex').slice(0, 16),
    i % 3 === 0 ? 1 : 0, i % 4 === 0 ? 1 : 0
  );
  n++;
}
db.exec('COMMIT');

const tot = db.prepare('SELECT COUNT(*) n FROM sessions WHERE site_id=?').get(SITE).n;
console.log('✓ 站点 ' + SITE + '，会话写入 ' + n + ' 条，库内合计 ' + tot + ' 条');
console.log('  库文件：' + DB);
console.log('  导出地址：/api/sites/' + SITE + '/export.csv?r=30d');

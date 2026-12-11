#!/usr/bin/env node
'use strict';
/**
 * 博主信息卡配置器（博客后台还没做编辑器，先用这个填）
 *
 * 用法：
 *   node tools/set-blogger.js                      # 看当前全部配置
 *   node tools/set-blogger.js --list               # 同上
 *   node tools/set-blogger.js role="茶人 · 写作者"
 *   node tools/set-blogger.js role_en="Tea maker & writer" avatar=/uploads/av.jpg
 *   node tools/set-blogger.js weibo=https://weibo.com/xxx email=hi@laolv.org
 *   node tools/set-blogger.js cover=/uploads/cover.jpg qr=/uploads/qr.png
 *   node tools/set-blogger.js --del weibo          # 清掉某一项
 *
 * 可配的键（都支持 _en/_tw/_ja/_ko/_fr/_es/_ru/_ar 语言后缀，语言版优先）：
 *   nick   博主名（不填用站点名）
 *   role   身份/一句话（例：茶人 · 写作者）
 *   bio    介绍（2~3 行）
 *   avatar 头像（方形图；不填用品牌图标）
 *   cover  封面背景图（不填用品牌渐变+点阵）
 *   email / wechat / weibo / github / bilibili   社交链接（配了才显示）
 *   qr     公众号二维码图片
 *
 * 为什么要写这个脚本：blogger.* 是纯粹的展示数据，为它做一个完整后台页面
 * 不划算；而直接手写 SQL 又容易漏掉语言后缀、把值写成 NULL。
 */

const path = require('path');
const { DatabaseSync } = require('node:sqlite');

/**
 * 自己开**可写**连接，不复用 lib/db.js。
 * 那个模块是 readOnly:true —— 博客服务本身不该有写权限（这是硬约束）。
 * 配置工具是另一回事：它是"运维动作"，必须能写。
 */
const DB_FILE = process.env.CONTENT_DB || path.join(__dirname, '..', 'data', 'content.db');
let _d = null;
function db() {
  if (!_d) {
    _d = new DatabaseSync(DB_FILE);
    _d.exec('PRAGMA busy_timeout = 3000');
    _d.exec('PRAGMA journal_mode = delete');   // 与线上容器一致（readonly 挂载下 WAL 不可用）
  }
  return _d;
}

const KEYS = ['nick', 'role', 'bio', 'avatar', 'cover', 'email', 'wechat', 'weibo', 'github', 'bilibili', 'qr'];
const LANGS = ['', '_tw', '_en', '_ja', '_ko', '_fr', '_es', '_ru', '_ar'];

function show() {
  const d = db();
  const rows = d.prepare("SELECT name, value FROM options WHERE name LIKE 'blogger.%' ORDER BY name").all();
  if (!rows.length) { console.log('（还没有任何 blogger.* 配置）'); return; }
  const map = new Map(rows.map(r => [r.name, r.value]));
  console.log('当前博主卡配置：\n');
  for (const k of KEYS) {
    const base = map.get('blogger.' + k);
    const locals = LANGS.slice(1).filter(l => map.has(`blogger.${k}${l}`));
    const mark = base ? '●' : '○';
    console.log(`  ${mark} ${('blogger.' + k).padEnd(22)} ${base ? JSON.stringify(String(base).slice(0, 70)) : '(未设置)'}`);
    if (locals.length) {
      for (const l of locals) {
        console.log(`      ${('  ' + l).padEnd(20)} ${JSON.stringify(String(map.get(`blogger.${k}${l}`)).slice(0, 60))}`);
      }
    }
  }
  // 其它非标准键也列出来，避免"设了但看不到"
  const extra = rows.filter(r => !KEYS.some(k => r.name === 'blogger.' + k || LANGS.slice(1).some(l => r.name === `blogger.${k}${l}`)));
  if (extra.length) {
    console.log('\n额外键：');
    for (const r of extra) console.log('  ·', r.name, '=', String(r.value).slice(0, 60));
  }
}

function setOne(name, value) {
  const d = db();
  const exists = d.prepare('SELECT 1 FROM options WHERE name=?').get(name);
  if (value === null) {
    if (exists) { d.prepare('DELETE FROM options WHERE name=?').run(name); console.log('  已删除', name); }
    else console.log('  本来就没有', name);
    return;
  }
  // 表结构照抄老站 Typecho：autoload / updated_at 都是 NOT NULL，必须一起给
  const now = new Date().toISOString().replace('T', ' ').slice(0, 19);
  if (exists) {
    d.prepare('UPDATE options SET value=?, updated_at=? WHERE name=?').run(value, now, name);
  } else {
    d.prepare('INSERT INTO options (name, value, autoload, updated_at) VALUES (?, ?, ?, ?)')
      .run(name, value, 1, now);
  }
  console.log('  ✓', name, '=', JSON.stringify(value).slice(0, 70));
}

// ── 参数解析 ──
const args = process.argv.slice(2);
if (!args.length || args[0] === '--list' || args[0] === '-l') { show(); process.exit(0); }

let del = false;
const pairs = [];
for (const a of args) {
  if (a === '--del' || a === '--delete') { del = true; continue; }
  const i = a.indexOf('=');
  if (i < 0) { console.error('看不懂这个参数：', a); process.exit(1); }
  pairs.push([a.slice(0, i), a.slice(i + 1)]);
}

console.log(del ? '删除：' : '写入：');
for (const [k, v] of pairs) {
  const base = k.replace(/_(tw|en|ja|ko|fr|es|ru|ar)$/, '');
  if (!KEYS.includes(base)) {
    console.error(`  跳过 ${k}：不认识的键（可用：${KEYS.join(', ')}）`);
    continue;
  }
  const name = k.startsWith('blogger.') ? k : 'blogger.' + k;
  setOne(name, del ? null : v);
}

console.log('\n现在：');
show();

'use strict';
/**
 * 线上库的正确备份方式：VACUUM INTO
 *
 * ★ 为什么不能直接 cp bbs.db：
 *   WAL 模式下数据主要在 bbs.db-wal 里，主库文件可能只有 4 KB。
 *   只 cp 主库会得到一个"看起来成功、其实是空的"备份 —— 这是最危险的一种失败。
 *   VACUUM INTO 会把 WAL 内容合并进新文件，产出一个自洽的单文件快照。
 */
const { DatabaseSync } = require('node:sqlite');
const fs = require('fs');
const path = require('path');

const SRC = process.env.BBS_DB || path.join(__dirname, '..', 'data', 'bbs.db');
const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 12);
const OUT = path.join(path.dirname(SRC), `snapshot-${stamp}.db`);

const db = new DatabaseSync(SRC);
const rows = db.prepare('SELECT COUNT(*) c FROM topics').get().c;
const posts = db.prepare('SELECT COUNT(*) c FROM posts').get().c;
db.exec(`VACUUM INTO '${OUT.replace(/'/g, "''")}'`);
const check = new DatabaseSync(OUT, { readOnly: true });
const okTopics = check.prepare('SELECT COUNT(*) c FROM topics').get().c;
const integrity = check.prepare('PRAGMA integrity_check').get();
check.close();
db.close();

console.log('源库:', SRC);
console.log('源库 topics/posts:', rows, '/', posts);
console.log('快照:', OUT, '(', (fs.statSync(OUT).size / 1024).toFixed(0), 'KB )');
console.log('快照 topics:', okTopics, '| integrity:', integrity.integrity_check);
if (okTopics !== rows) {
  console.error('✗ 快照行数不一致，备份不可信');
  process.exit(1);
}
console.log('✓ 备份完成');

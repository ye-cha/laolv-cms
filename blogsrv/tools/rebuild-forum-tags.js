#!/usr/bin/env node
/**
 * 重建论坛标签（2026-11-30）
 * ---------------------------------------------------------------------------
 * 从帖子内容里重新提取标签。帖子新增/编辑多了以后跑一次即可。
 *
 *   sudo -u ubuntu node tools/rebuild-forum-tags.js
 *
 * ★ 幂等：全量重建，重复跑结果一致。
 * ★ 不需要停服务（写的是同一张库，busy_timeout 已设）。
 */
'use strict';

const path = require('node:path');
const T = require(path.join(__dirname, '..', 'lib', 'kangri-forum-tags'));

try {
  const r = T.rebuild();
  console.log('✓ 论坛标签已重建');
  console.log('  帖子 ' + r.topics + ' 篇 → 标签 ' + r.tags + ' 个，关系 ' + r.pairs + ' 条');
  const top = T.topTags(12);
  if (top.length) {
    console.log('  前 12 个：' + top.map(x => x.name + '(' + x.count + ')').join('  '));
  }
} catch (e) {
  console.error('✗ 重建失败：' + e.message);
  process.exit(1);
}

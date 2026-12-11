#!/usr/bin/env node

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

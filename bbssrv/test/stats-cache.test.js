'use strict';
/*
 * 页头四数的缓存：只在真该重算的时候重算。
 *
 * 用假句柄数「prepare 调了几次」，比测耗时可复现得多 ——
 * 耗时受机器影响，而"有没有再查库"是确定的。
 */
const assert = require('assert');
const STATS = require('../lib/stats-cache');

let prepares = 0;
const sql = {
  prepare() {
    prepares++;
    return { get: () => ({ c: 7 }) };
  },
};

const DAY = Math.floor(Date.now() / 1000);
const OUT = [];
const ok = m => OUT.push('  ✔ ' + m);

STATS.clear();
prepares = 0;

// 1. 第一次：四条 COUNT 都要发出去
const a = STATS.counts(sql, DAY);
assert.strictEqual(prepares, 4, `首次应查 4 次，实际 ${prepares}`);
assert.deepStrictEqual(a, { topics: 7, posts: 7, people: 7, today: 7 });
ok('首次渲染: 4 条 COUNT 都执行');

// 2. 第二次：一条都不该发
prepares = 0;
const b = STATS.counts(sql, DAY);
assert.strictEqual(prepares, 0, `命中缓存时不该再查库，实际查了 ${prepares} 次`);
assert.strictEqual(b, a, '命中缓存应返回同一个对象');
ok('60 秒内: 一条查询都不发');

// 3. 跨天：dayStart 变了必须重算（否则「今日新增」用的是昨天的边界）
prepares = 0;
STATS.counts(sql, DAY + 86400);
assert.strictEqual(prepares, 4, `跨天必须重算，实际查了 ${prepares} 次`);
ok('跨天: dayStart 变了就重算');

// 4. 写入后清：发帖立刻能看见数字变化
prepares = 0;
STATS.clear();
STATS.counts(sql, DAY + 86400);
assert.strictEqual(prepares, 4, `clear 之后必须重算，实际查了 ${prepares} 次`);
ok('clear(): 写入后下一次渲染立刻重算');

// 5. TTL 是 60 秒（写下来，将来改这里要知道文档里的数字跟着变）
assert.strictEqual(STATS.TTL, 60000);
ok('TTL 60 秒');

console.log(OUT.join('\n'));
console.log(`\n全部通过: ${OUT.length} 组页头计数缓存断言`);

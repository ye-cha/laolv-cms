'use strict';

/*
 * 页头页脚那四个数字的缓存（主题数 / 楼层数 / 发言人数 / 今日新增）。
 *
 * 为什么单独抽一个文件：这四句话在每个页面都要算一遍，而它们一分钟内不会变。
 * 放大库实测（topics 10 万 / posts 50 万）：
 *
 *   主题数   8.4 ms
 *   楼层数  108.9 ms   ← COUNT(*) FROM posts WHERE floor>1 AND deleted_at=0，全表扫
 *   发言人数 8.9 ms     ← COUNT(DISTINCT user_name)
 *   今日新增 0.3 ms
 *   ────────────────
 *   合计   126 ms/页
 *
 * 而 node:sqlite 是**同步**的 —— 这 126ms 期间整站（含 /collect 上报）在排队。
 * 加索引也只能把 108.9 降到 49.5（实测），因为 COUNT 天生 O(n)，索引救不了。
 * 唯一有效的做法是不每次都算。
 *
 * 为什么用进程内缓存而不是数据库表：
 *   存数据库要多一次 IO，收益被吃掉大半；而进程重启后重建的成本
 *   只是第一次请求多 126ms（且只在有大表时）。将来真需要跨进程一致再换存储，
 *   那时判据是 TTL 能不能满足，而不是"能不能存下来"。
 */

let cache = null;
let at = 0;
let day = 0;

const TTL = 60 * 1000;

/** 有写入时调一次。不清的话表现为「自己刚发的帖，数字要等一分钟才动」。 */
function clear() {
  cache = null;
  at = 0;
}

/**
 * @param {object} sql  DB 句柄（只要有 prepare）
 * @param {number} dayStart 今天 0 点的时间戳（东八区）。它变了就必须重算 ——
 *         「今日新增」依赖它，跨天还用昨天的边界会算错。
 */
function counts(sql, dayStart) {
  const now = Date.now();
  if (cache && now - at < TTL && day === dayStart) return cache;
  cache = {
    topics: sql.prepare('SELECT COUNT(*) c FROM topics WHERE deleted_at=0 AND approved=1').get().c,
    posts: sql.prepare('SELECT COUNT(*) c FROM posts WHERE floor>1 AND deleted_at=0').get().c,
    people: sql.prepare("SELECT COUNT(DISTINCT user_name) c FROM posts WHERE user_name<>'' AND deleted_at=0").get().c,
    today: sql.prepare('SELECT COUNT(*) c FROM topics WHERE deleted_at=0 AND approved=1 AND created_at>=?').get(dayStart).c,
  };
  at = now;
  day = dayStart;
  return cache;
}

module.exports = { counts, clear, TTL };

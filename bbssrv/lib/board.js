'use strict';

/**
 * 「论坛活没活」看板（P0-7，2026-11-25）
 *
 * ── 要回答的两个问题
 *   ① **今天有人在说话吗？** —— 概览原来的 6 个数字全是累计值，
 *      累计值只增不减，冷清到一个帖子都没有的那天，页面上的数字看起来也很繁荣。
 *   ② **哪些帖没人理？** —— 零回复的帖是论坛最该去捞的东西：作者在等，等到第三天就不来了。
 *
 * ── 为什么单独一个文件
 * "按东八区切日"这件事在本项目已经出过事故（见 docs/时间与时区-唯一口径.md）：
 * 容器跑 UTC，就地写 `now - 86400` 得到的"今天"是 UTC 今天，
 * 于是北京时间每天 08:00 之前的统计全部错位一整天。
 * 这里所有时间边界都走 `time.dayStart()`，并且自测里**用跨时区的固定时间戳**验，
 * 不用 `Date.now()` —— 用当前时间测时区问题的断言，在别的时区跑就是绿的。
 */

const { db } = require('./db');
const T = require('./time');

const DAY = 86400;

function one(sql, ...args) {
  try { return Number(db.prepare(sql).get(...args).c) || 0; } catch (e) { return 0; }
}

/** 零回复的定义：**超过 24 小时**还没有除楼主以外的楼层。刚发的不算 —— 人家才发 5 分钟。 */
const NO_REPLY_SQL = `SELECT COUNT(*) c FROM topics t
  WHERE t.deleted_at=0 AND t.approved=1 AND t.created_at < ?
    AND NOT EXISTS (SELECT 1 FROM posts p
      WHERE p.topic_id=t.id AND p.floor>1 AND p.deleted_at=0)`;

/**
 * 看板数据。
 *
 * @param {number} [nowTs] 只给自测用：固定"现在"，才能验日切
 */
function stats(nowTs) {
  const now = Number(nowTs) || Math.floor(Date.now() / 1000);
  const d0 = T.dayStart(now);          // 东八区今天 0 点（UTC 秒）
  const d0idx = T.dayIndex(now);

  const todayTopics = one('SELECT COUNT(*) c FROM topics WHERE deleted_at=0 AND approved=1 AND created_at>=?', d0);
  const todayPosts = one('SELECT COUNT(*) c FROM posts WHERE deleted_at=0 AND created_at>=?', d0);
  const todayLikes = one('SELECT COUNT(*) c FROM likes WHERE created_at>=?', d0);
  const todayActive = one(`SELECT COUNT(*) c FROM (
      SELECT user_name FROM topics WHERE deleted_at=0 AND created_at>=?
      UNION SELECT user_name FROM posts WHERE deleted_at=0 AND created_at>=?
      UNION SELECT user_name FROM likes WHERE created_at>=?
    )`, d0, d0, d0);

  /* 近 7 天：**一条 SQL 按天分组**，不是 7 次循环查询。
   * ★ 口径必须与上面的 todayActive **完全相同**（发帖 + 回帖 + 点赞），
   *   否则"今天 4 人"和折线最后一点"3 人"会在同一屏上打架，看板立刻失去信任。
   * 日序号用 `(created_at + 28800) / 86400` 取整 —— SQLite 的整数除法是向下取整，
   * 与 time.dayIndex() 同一套口径（两边都用同一个偏移量，不各写一份）。 */
  const d7 = d0 - 6 * DAY;
  let rows = [];
  try {
    rows = db.prepare(`SELECT d, COUNT(*) c FROM (
        SELECT CAST((created_at + ${T.OFF}) / ${DAY} AS INTEGER) d, user_name
          FROM topics WHERE deleted_at=0 AND approved=1 AND created_at>=?
        UNION ALL
        SELECT CAST((created_at + ${T.OFF}) / ${DAY} AS INTEGER), user_name
          FROM posts WHERE deleted_at=0 AND created_at>=?
        UNION ALL
        SELECT CAST((created_at + ${T.OFF}) / ${DAY} AS INTEGER), user_name
          FROM likes WHERE created_at>=?
      ) GROUP BY d`).all(d7, d7, d7);
  } catch (e) { rows = []; }
  const byIdx = new Map(rows.map(r => [Number(r.d), Number(r.c)]));

  const series = [];
  for (let i = 6; i >= 0; i--) {
    const start = d0 - i * DAY;
    const idx = d0idx - i;
    series.push({
      start,
      /* 标签用"月-日"，不写"周三"：一周里正好 7 天，写星期几和写日期一样长，
         但日期不会让人误会"这是上周三还是这周三"。 */
      label: T.day(start).slice(5),
      active: byIdx.get(idx) || 0,
      isToday: i === 0,
    });
  }
  const maxActive = series.reduce((m, s) => Math.max(m, s.active), 0);

  return {
    now, dayStart: d0,
    todayTopics, todayPosts, todayLikes, todayActive,
    zeroReply: one(NO_REPLY_SQL, now - DAY),
    series, maxActive,
    /* 概览页要显示的"7 天合计"，省得管理员自己把折线上的数字加一遍 */
    weekActive: series.reduce((s, x) => s + x.active, 0),
  };
}

/**
 * 零回复主题列表（后台"零回复"tab 用）。按发布时间正序：等得最久的排最前。
 *
 * @param {number} [limit] 最多几条（1~200）
 * @param {number} [nowTs] 只给自测用：固定"现在"。**必须与 `stats(nowTs)` 传同一个值**。
 *
 * ★★ 2026-11-26 补 `nowTs`：原来这里写死 `Date.now()`，而同一屏上的
 *   `stats.zeroReply`（卡上的数字）走的是可注入的 `nowTs`。
 *   后果不是"算错"，而是**测试没法验**：`board.test.js` 固定了 NOW 之后，
 *   卡上按"固定时间"算、列表按"真实时间"算，两个数字永远对不上
 *   （实测卡上 2 条 / 列表 4 条）。
 *   这是"卡上的数字 = 列表条数"那条判据失败的真正原因 —— 判据没错，是缺注入点。
 *   两处必须共用同一个时间源，否则同一屏上的数字会互相打架。
 */
function orphanList(limit, nowTs) {
  const n = Math.max(1, Math.min(200, Number(limit) || 50));
  const now = Number(nowTs) || Math.floor(Date.now() / 1000);
  try {
    return db.prepare(`SELECT t.id, t.title, t.user_name, t.created_at, t.views,
        c.slug cat_slug, c.name cat_name
      FROM topics t JOIN categories c ON c.id=t.cat_id
      WHERE t.deleted_at=0 AND t.approved=1 AND t.created_at < ?
        AND NOT EXISTS (SELECT 1 FROM posts p
          WHERE p.topic_id=t.id AND p.floor>1 AND p.deleted_at=0)
      ORDER BY t.created_at ASC
      LIMIT ${n}`).all(now - DAY);
  } catch (e) {
    return [];
  }
}

/**
 * 把 7 天折线画成 SVG。
 *
 * ★ 不引图表库：六个服务都是零依赖、容器只挂自己的 `/app`（铁律 8），
 *   为了一个小折线引入 200KB 的库，代价与收益完全不成比例。
 * ★ 全是 0 的时候不画平线 —— 一条贴底的直线看起来像"数据坏了"，
 *   直接说"这 7 天没有人发帖"更诚实。
 */
function sparkline(series, opt) {
  const o = opt || {};
  const W = Number(o.width) || 420;
  const H = Number(o.height) || 68;
  const pad = 4;
  const list = Array.isArray(series) ? series : [];
  if (!list.length) return '';
  const max = list.reduce((m, s) => Math.max(m, Number(s.active) || 0), 0);
  if (!max) {
    return `<p class="amuted asmall" style="margin:0">这 7 天没有人发帖或回帖。</p>`;
  }
  const stepX = (W - pad * 2) / Math.max(1, list.length - 1);
  const yOf = (v) => H - pad - (Number(v) || 0) / max * (H - pad * 2);
  const pts = list.map((s, i) => [pad + i * stepX, yOf(s.active)]);
  const d = pts.map((p, i) => (i ? 'L' : 'M') + p[0].toFixed(1) + ' ' + p[1].toFixed(1)).join(' ');
  /* 面积用同一条线闭合到底边，颜色走品牌色但很淡 —— 折线本身要能看清 */
  const area = d + ` L${(pad + (list.length - 1) * stepX).toFixed(1)} ${H - pad} L${pad} ${H - pad} Z`;
  const dots = pts.map((p, i) =>
    `<circle cx="${p[0].toFixed(1)}" cy="${p[1].toFixed(1)}" r="${list[i].isToday ? 3 : 2}" fill="var(--brand,#3f81f0)"/>`).join('');
  const labels = list.map((s, i) =>
    `<text x="${(pad + i * stepX).toFixed(1)}" y="${H - 0.5}" font-size="9" fill="var(--ink-3,#8a94a6)" text-anchor="middle">${s.label.replace('-', '/')}</text>`).join('');
  return `<svg class="board-spark" viewBox="0 0 ${W} ${H + 12}" width="100%" height="${H + 12}" role="img"
    aria-label="近 7 天每天活跃人数：${list.map(s => s.label + ' ' + s.active).join('，')}">
    <path d="${area}" fill="var(--brand,#3f81f0)" opacity="0.10"/>
    <path d="${d}" fill="none" stroke="var(--brand,#3f81f0)" stroke-width="1.6" stroke-linejoin="round" stroke-linecap="round"/>
    ${dots}${labels}
  </svg>`;
}

module.exports = { stats, orphanList, sparkline, NO_REPLY_SQL };

'use strict';

/**
 * 发帖配额与冷却（P0-6，2026-11-25）
 *
 * ── 为什么单独一个文件
 * 规则要能被自测**逐条点名验**。写在 doNew() 里的限额只能靠"起服务 + 换时间"验，
 * 而这里最需要验的恰恰是「第 N+1 次被拒」和「提示里有剩余时间」这两件事。
 *
 * ── 三层，各自独立可关（关 = 设成 0）
 *   ① 账号配额：每小时发主题 N、每分钟回帖 N。**按账号不按 IP** —— 按 IP 的话
 *      换代理就绕过，而同一个办公室（NAT）两个人会互相误伤，两头都不对。
 *   ② 注册冷却：注册后 N 分钟内只能回帖、不能发主题。新人第一件事应该是
 *      回一句话，而不是开新帖 —— 开新帖没人答，他就不来了。
 *   ③ IP 最短间隔：保留，但只作兜底（10 秒），专挡"连点两下提交"。
 *      阈值必须比账号配额宽松，否则它抢在配额之前拒绝，用户看不到有信息量的提示。
 *
 * ── 被拒时**必须给得出剩余时间**
 * "发得太快了" 这种提示等于没说：用户不知道是等 5 秒还是等 1 小时，
 * 只会反复点。所以这里一律返回 `waitSec`，由调用方渲染成"还差 X 分钟"。
 * 剩余时间的算法是真的算，不是估：滑动窗口里，第 N+1 次能发的那一刻 =
 * **最早那条掉出窗口的时刻**。
 */

const { db } = require('./db');

function setting(k, dflt) {
  try {
    const r = db.prepare('SELECT v FROM settings WHERE k=?').get(k);
    return r && r.v !== null && r.v !== undefined ? r.v : dflt;
  } catch (e) { return dflt; }
}

/** 读一个整数设置并夹到范围内；负值/非数字一律按默认值（不要按 0，0 在这里意味着"关闭"） */
function num(k, dflt, min, max) {
  const v = Number(setting(k, dflt));
  if (!isFinite(v) || v < 0) return dflt;
  return Math.max(min, Math.min(max, Math.floor(v)));
}

const rules = {
  topicPerHour: () => num('rl_topic_per_hour', 3, 0, 50),
  postPerMin: () => num('rl_post_per_min', 5, 0, 60),
  newbieWaitMin: () => num('newbie_wait_min', 10, 0, 1440),
};

/**
 * 把秒数说成一句人话。
 *
 * ★ 不显示"还剩 0 分钟"：不足 1 分钟时说秒。说 0 分钟等于说"马上就行"，
 *   而实际上还要等 40 秒 —— 用户会立刻再点一次，然后又被拒。
 */
function humanWait(sec) {
  const s = Math.max(1, Math.ceil(Number(sec) || 0));
  if (s < 60) return s + ' 秒';
  const m = Math.ceil(s / 60);
  if (m < 60) return m + ' 分钟';
  const h = Math.floor(m / 60), mm = m % 60;
  return mm ? `${h} 小时 ${mm} 分钟` : `${h} 小时`;
}

/**
 * 发主题前的检查。
 *
 * @param {string} name 用户名
 * @param {object} opt  { createdAt: 账号注册时间（秒）, isAdmin: 超管豁免 }
 * @returns {{ok:true}|{ok:false, code:string, waitSec:number, msg:string}}
 */
function checkTopic(name, opt) {
  const o = opt || {};
  const u = String(name || '').trim();
  if (!u) return { ok: true };

  /* 超管豁免：他要是被自己的配额挡住，就没人能改配额了（设置页在后台，但
     后台也可能因为一次误设全锁死）。豁免范围只到超管，版主不豁免 —— 版主该受同样约束。 */
  if (o.isAdmin) return { ok: true };

  /* ② 注册冷却。拿不到注册时间就放行：拦错了的后果（新人发不了帖）比放过一个灌水的重。 */
  const waitMin = rules.newbieWaitMin();
  const born = Number(o.createdAt) || 0;
  if (waitMin > 0 && born > 0) {
    const nowSec = Math.floor(Date.now() / 1000);
    const left = born + waitMin * 60 - nowSec;
    if (left > 0) {
      return {
        ok: false, code: 'newbie', waitSec: left,
        msg: `新注册的账号 ${waitMin} 分钟内可以先回帖，暂时不能发主题。还要等 ${humanWait(left)}。`,
      };
    }
  }

  /* ① 每小时主题配额。窗口内**含未审核的**（灌水的人不会等审核通过再发下一篇）。 */
  const limit = rules.topicPerHour();
  if (limit > 0) {
    const nowSec = Math.floor(Date.now() / 1000);
    const since = nowSec - 3600;
    let rows;
    try {
      rows = db.prepare(
        `SELECT created_at FROM topics
         WHERE user_name=? COLLATE NOCASE AND created_at>? AND deleted_at=0
         ORDER BY created_at ASC`).all(u, since);
    } catch (e) { return { ok: true }; }
    if (rows.length >= limit) {
      /* 最早那条掉出窗口 = 第 N+1 次能发的时刻 */
      const freeAt = Number(rows[0].created_at) + 3600;
      const wait = freeAt - nowSec;
      return {
        ok: false, code: 'quota', waitSec: wait,
        msg: `每小时最多发 ${limit} 个主题（这一小时已经发了 ${rows.length} 个）。还要等 ${humanWait(wait)}。`,
      };
    }
  }

  return { ok: true };
}

/**
 * 回帖前的检查。只有"每分钟 N 条"这一层 —— 回帖不该有注册冷却（新人第一件事就是回帖）。
 */
function checkReply(name, opt) {
  const o = opt || {};
  const u = String(name || '').trim();
  if (!u || o.isAdmin) return { ok: true };

  const limit = rules.postPerMin();
  if (limit <= 0) return { ok: true };

  const nowSec = Math.floor(Date.now() / 1000);
  let rows;
  try {
    rows = db.prepare(
      `SELECT created_at FROM posts
       WHERE user_name=? COLLATE NOCASE AND created_at>? AND deleted_at=0
       ORDER BY created_at ASC`).all(u, nowSec - 60);
  } catch (e) { return { ok: true }; }
  if (rows.length >= limit) {
    const freeAt = Number(rows[0].created_at) + 60;
    const wait = freeAt - nowSec;
    return {
      ok: false, code: 'quota', waitSec: wait,
      msg: `每分钟最多回 ${limit} 条（这一分钟已经回了 ${rows.length} 条）。还要等 ${humanWait(wait)}。`,
    };
  }
  return { ok: true };
}

/** 后台显示用：当前生效的三条规则（让管理员看到"现在是什么值"，而不是猜默认值） */
function snapshot() {
  return {
    topicPerHour: rules.topicPerHour(),
    postPerMin: rules.postPerMin(),
    newbieWaitMin: rules.newbieWaitMin(),
  };
}

module.exports = { checkTopic, checkReply, snapshot, humanWait, rules };

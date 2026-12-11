'use strict';

/**
 * 新人第一屏引导（P0-8，2026-11-25）
 *
 * ── 解决什么
 * 注册完落在首页，看到一堆版块和帖子，**不知道从哪下手**。
 * 这一步流失掉的人不会回来，而且他不会告诉你为什么走的。
 *
 * ── 判据（三条都要，少一条就会变成骚扰）
 *   ① 新账号第一次进首页看得到
 *   ② 点关闭后不再出现（**换设备也不再出现** —— 所以必须有服务端标记，
 *      只靠 localStorage 的话用户会认为"这站记不住我说的话"）
 *   ③ 老账号看不到 —— 注册超过 7 天的人早就自己摸清了，
 *      这时候再给他一张"第一次来从这里开始"只会显得这个站在敷衍
 *
 * ── 拿不到注册时间怎么办
 * **不显示**。拦错了的代价（老用户被当新人）比漏提示（新人少一张卡）重。
 * 新人自己会点版块，老用户被冒犯一次就会觉得这站不懂事。
 */

const { db } = require('./db');

const WINDOW_DAYS = 7;
const FLAG = 'guide_off';

function setting(k, dflt) {
  try {
    const r = db.prepare('SELECT v FROM settings WHERE k=?').get(k);
    return r && r.v !== null && r.v !== undefined ? r.v : dflt;
  } catch (e) { return dflt; }
}

/** 这个人关过了吗 */
function off(name) {
  const u = String(name || '').trim();
  if (!u) return false;
  try {
    return !!db.prepare('SELECT 1 x FROM user_flags WHERE user_name=? COLLATE NOCASE AND flag=?').get(u, FLAG);
  } catch (e) {
    /* 查不到按"没关过"处理？不 —— 查不到就打不开卡片，宁可少打扰 */
    return true;
  }
}

/** 关掉（幂等：点两次不会报错，也不会重复写） */
function setOff(name) {
  const u = String(name || '').trim();
  if (!u) return false;
  try {
    db.prepare(`INSERT INTO user_flags (user_name, flag, at) VALUES (?,?,?)
      ON CONFLICT(user_name, flag) DO UPDATE SET at=excluded.at`).run(u, FLAG, Math.floor(Date.now() / 1000));
    return true;
  } catch (e) { return false; }
}

/**
 * 该不该给他看这张卡。
 * @param {string} name 用户名
 * @param {number} createdAt 账号注册时间（**秒**）。0 = 不知道 → 不显示。
 */
function shouldShow(name, createdAt) {
  const u = String(name || '').trim();
  if (!u) return false;
  const born = Number(createdAt) || 0;
  if (!born) return false;
  if (Date.now() / 1000 - born > WINDOW_DAYS * 86400) return false;
  return !off(u);
}

/** 「自我介绍」帖的 id。0 = 站长还没指定，这一项就不出现在卡片里。 */
function introTopicId() {
  const n = Number(setting('intro_topic', '0'));
  return isFinite(n) && n > 0 ? Math.floor(n) : 0;
}

/** 卡片里那 5 个版块（带主题数，让新人知道哪个热闹） */
function cats(limit) {
  try {
    return db.prepare(`SELECT slug, name, descr, topic_count FROM categories
      WHERE closed=0 ORDER BY sort LIMIT ?`).all(Math.max(1, Math.min(10, Number(limit) || 5)));
  } catch (e) {
    return [];
  }
}

module.exports = { shouldShow, off, setOff, introTopicId, cats, WINDOW_DAYS, FLAG };

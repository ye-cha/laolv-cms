'use strict';



const { db } = require('./db');

function setting(k, dflt) {
  try {
    const r = db.prepare('SELECT v FROM settings WHERE k=?').get(k);
    return r && r.v !== null && r.v !== undefined ? r.v : dflt;
  } catch (e) { return dflt; }
}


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


function humanWait(sec) {
  const s = Math.max(1, Math.ceil(Number(sec) || 0));
  if (s < 60) return s + ' 秒';
  const m = Math.ceil(s / 60);
  if (m < 60) return m + ' 分钟';
  const h = Math.floor(m / 60), mm = m % 60;
  return mm ? `${h} 小时 ${mm} 分钟` : `${h} 小时`;
}


function checkTopic(name, opt) {
  const o = opt || {};
  const u = String(name || '').trim();
  if (!u) return { ok: true };

  
  if (o.isAdmin) return { ok: true };

  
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


function snapshot() {
  return {
    topicPerHour: rules.topicPerHour(),
    postPerMin: rules.postPerMin(),
    newbieWaitMin: rules.newbieWaitMin(),
  };
}

module.exports = { checkTopic, checkReply, snapshot, humanWait, rules };

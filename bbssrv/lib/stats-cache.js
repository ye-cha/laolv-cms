'use strict';



let cache = null;
let at = 0;
let day = 0;

const TTL = 60 * 1000;


function clear() {
  cache = null;
  at = 0;
}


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

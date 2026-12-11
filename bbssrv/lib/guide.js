'use strict';



const { db } = require('./db');

const WINDOW_DAYS = 7;
const FLAG = 'guide_off';

function setting(k, dflt) {
  try {
    const r = db.prepare('SELECT v FROM settings WHERE k=?').get(k);
    return r && r.v !== null && r.v !== undefined ? r.v : dflt;
  } catch (e) { return dflt; }
}


function off(name) {
  const u = String(name || '').trim();
  if (!u) return false;
  try {
    return !!db.prepare('SELECT 1 x FROM user_flags WHERE user_name=? COLLATE NOCASE AND flag=?').get(u, FLAG);
  } catch (e) {
    
    return true;
  }
}


function setOff(name) {
  const u = String(name || '').trim();
  if (!u) return false;
  try {
    db.prepare(`INSERT INTO user_flags (user_name, flag, at) VALUES (?,?,?)
      ON CONFLICT(user_name, flag) DO UPDATE SET at=excluded.at`).run(u, FLAG, Math.floor(Date.now() / 1000));
    return true;
  } catch (e) { return false; }
}


function shouldShow(name, createdAt) {
  const u = String(name || '').trim();
  if (!u) return false;
  const born = Number(createdAt) || 0;
  if (!born) return false;
  if (Date.now() / 1000 - born > WINDOW_DAYS * 86400) return false;
  return !off(u);
}


function introTopicId() {
  const n = Number(setting('intro_topic', '0'));
  return isFinite(n) && n > 0 ? Math.floor(n) : 0;
}


function cats(limit) {
  try {
    return db.prepare(`SELECT slug, name, descr, topic_count FROM categories
      WHERE closed=0 ORDER BY sort LIMIT ?`).all(Math.max(1, Math.min(10, Number(limit) || 5)));
  } catch (e) {
    return [];
  }
}

module.exports = { shouldShow, off, setOff, introTopicId, cats, WINDOW_DAYS, FLAG };

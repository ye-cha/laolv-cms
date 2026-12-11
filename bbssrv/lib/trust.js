


const { db } = require('./db');


function setting(k, dflt) {
  try {
    const r = db.prepare('SELECT v FROM settings WHERE k=?').get(k);
    return r ? r.v : dflt;
  } catch (e) { return dflt; }
}

const LADDER = [
  { lv: 0, key: 'new',    name: '新手', min: 0,   links: 0,   note: '还不能发链接' },
  { lv: 1, key: 'basic',  name: '常客', min: 10,  links: 3,   note: '可以发链接了' },
  { lv: 2, key: 'member', name: '熟人', min: 50,  links: 10,  note: '' },
  { lv: 3, key: 'regular',name: '老友', min: 200, links: 30,  note: '' },
  { lv: 4, key: 'leader', name: '主事', min: 500, links: 999, note: '版主级' },
];

const LADDER_BY_LV = LADDER.reduce((m, x) => (m[x.lv] = x, m), {});


function countLinks(text) {
  const s = String(text || '');
  const re = /(?:https?:\/\/|www\.)[^\s<>"'）)】」]+/gi;
  const m = s.match(re);
  return m ? m.length : 0;
}


function countOf(name) {
  const n = String(name || '').trim();
  if (!n) return 0;
  try {
    const r = db.prepare(`SELECT COUNT(*) c FROM posts p
        JOIN topics t ON t.id = p.topic_id
      WHERE p.user_name = ? COLLATE NOCASE
        AND p.deleted_at = 0 AND t.deleted_at = 0 AND t.approved = 1`).get(n);
    return Number(r && r.c) || 0;
  } catch (e) {
    console.error('[trust] 计数失败', e && e.message);
    return 0;
  }
}

function thresholds() {
  
  const pick = (k, dflt) => {
    const raw = setting(k, '');
    if (raw === '' || raw === null || raw === undefined) return dflt;
    const v = Number(raw);
    return isFinite(v) && v >= 0 ? v : dflt;
  };
  return {
    1: pick('trust_tl1', LADDER[1].min),
    2: pick('trust_tl2', LADDER[2].min),
    3: pick('trust_tl3', LADDER[3].min),
    4: pick('trust_tl4', LADDER[4].min),
  };
}


function levelOf(name, isAdmin) {
  if (isAdmin) return 4;
  const n = countOf(name);
  const th = thresholds();
  let lv = 0;
  for (let i = 1; i < LADDER.length; i++) if (n >= th[i]) lv = i;
  return lv;
}


function profile(name, isAdmin) {
  const lv = levelOf(name, isAdmin);
  const cur = LADDER_BY_LV[lv] || LADDER[0];
  const n = countOf(name);
  const th = thresholds();
  const next = LADDER_BY_LV[lv + 1] || null;
  return {
    level: lv,
    key: cur.key,
    name: cur.name,
    note: cur.note,
    count: n,
    maxLinks: cur.links,
    nextLevel: next ? next.lv : null,
    nextName: next ? next.name : '',
    need: next ? Math.max(0, (th[next.lv] || next.min) - n) : 0,
    isStaff: lv >= 4,
  };
}


function checkLinks(name, text, isAdmin) {
  const links = countLinks(text);
  const p = profile(name, isAdmin);
  if (links <= p.maxLinks) return { ok: true, links, level: p.level, maxLinks: p.maxLinks };
  if (p.maxLinks === 0) {
    return {
      ok: false, links, level: p.level, maxLinks: 0,
      msg: `你目前的信任等级是 TL0 ${p.name}，还不能发带链接的内容。`
        + `再发 ${p.need} 帖（回复也算）会自动升到 TL1，链接就放行了。`
        + `如果确实需要贴链接，可以先把内容发出来，请版主帮你补。`,
    };
  }
  return {
    ok: false, links, level: p.level, maxLinks: p.maxLinks,
    msg: `TL${p.level} ${p.name} 一帖最多带 ${p.maxLinks} 个链接，这条有 ${links} 个。`
      + (p.nextLevel != null ? `再发 ${p.need} 帖升到 TL${p.nextLevel}，上限会放宽。` : ''),
  };
}


function distribution() {
  const rows = db.prepare(`SELECT p.user_name AS u, COUNT(*) AS c FROM posts p
      JOIN topics t ON t.id = p.topic_id
    WHERE p.deleted_at = 0 AND t.deleted_at = 0 AND t.approved = 1
    GROUP BY p.user_name COLLATE NOCASE`).all();
  const th = thresholds();
  const buckets = [0, 0, 0, 0, 0];
  for (const r of rows) {
    let lv = 0;
    for (let i = 1; i < LADDER.length; i++) if (Number(r.c) >= th[i]) lv = i;
    buckets[lv] += 1;
  }
  return LADDER.map(x => ({ level: x.lv, name: x.name, users: buckets[x.lv] }));
}

module.exports = {
  LADDER, LADDER_BY_LV, countLinks, countOf, levelOf, profile, checkLinks,
  thresholds, distribution,
};

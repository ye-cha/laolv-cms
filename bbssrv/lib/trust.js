/* ── P0-5 信任等级 TL0–TL4（2026-12-11）────────────────────────────────────
   为什么要等级：论坛最容易被脚本糟蹋的地方就是「新号 + 带链接」。手工审核挡不住量，
   全放行挡不住垃圾。等级制的做法是——**只对新人收紧，且自动放宽**，
   于是好人几乎感觉不到，坏人得先付出十帖的成本。

   ★ 三个设计决定，写下来免得以后被"优化"掉：
   1. **算出来的，不是存下来的。** 没有 users 表（身份在 accountd），
      存一份等级就得管它跟真实发帖数同步；算一次一条 SQL 就够，
      也就不会出现"明明发了 20 帖还是 TL0"这种对不上的账。
   2. **门槛写在一个地方（LADDER），判定只有一个出口（check）。**
      历史上同一件事分两三处写、漏一处的事已经发生过很多次。
   3. **管理员永远按 TL4 算**，不看发帖数 —— 否则新开的站管理员自己贴不了链接。
   ──────────────────────────────────────────────────────────────────────── */

/* 每档：lv 等级号 / name 展示名 / min 进入门槛（内容条数）/ links 单帖最多几个链接
   ★ 门槛可以按站点改（settings 里 trust_tl1..trust_tl4），但默认值写在这里当唯一真源。 */
const { db } = require('./db');

/* 读设置直接查库，不 require('./mod') —— mod 已经 require 了本模块，
   反向 require 会变成循环依赖，加载顺序一变就 undefined。 */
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

/* 链接计数：http(s):// 与 www. 都算，markdown 的裸链接一并计入。
   ★ 只数"能点出去的东西"，不数裸域名（laolv.org 这种在中文里常作名词用，
     拦它会把"我在 laolv.org 上看到的"这类正常发言也拒掉 —— 误伤比漏放更伤）。 */
function countLinks(text) {
  const s = String(text || '');
  const re = /(?:https?:\/\/|www\.)[^\s<>"'）)】」]+/gi;
  const m = s.match(re);
  return m ? m.length : 0;
}

/* 内容条数：楼层 1 就是主题本身，所以 COUNT(posts) 天然 = 主题数 + 回复数，
   不用两张表相加（相加会把每个主题算两次）。 */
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
  /* ★ 空串必须先判掉：Number('') === 0 而且 0 是"合法"的，于是默认值永远拿不到 ——
     实测后果是全站阈值变成 0，所有人一上来就是 TL4，闸门等于没装。
     这就是「静默通过」比报错更危险的地方，所以这里显式挡空值。 */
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

/* 等级判定：唯一出口。传 isAdmin 直接给 TL4。 */
function levelOf(name, isAdmin) {
  if (isAdmin) return 4;
  const n = countOf(name);
  const th = thresholds();
  let lv = 0;
  for (let i = 1; i < LADDER.length; i++) if (n >= th[i]) lv = i;
  return lv;
}

/* 完整档案：等级 + 名字 + 名额 + 下一档还差多少（前端要展示就必须一次给全，
   分几次问就会看到"TL0 但说已经够了"这种自相矛盾的界面）。 */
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

/* 发帖前的链接闸门。
   返回 { ok:true, links } 或 { ok:false, msg, level, maxLinks }。
   ★ msg 里必须写清"差多少、怎么升" —— 只说"不允许发链接"等于让人猜。 */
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

/* 全站等级分布：管理后台要看"卡在 TL0 的人多不多"，那说明门槛定高了。 */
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

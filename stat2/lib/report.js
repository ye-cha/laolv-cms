'use strict';

const T = require('./time');

/* ★ 必须与 `isBot` 的口径完全一致（server.js: `category.startsWith('bot')`）：
 *   少一类，那一类就会被当成真人算进 UV / 会话，而 PV 那边已经按 isBot 分走了 ——
 *   结果是「PV 里没它、UV 里有它」，两套口径互相矛盾。
 *   bot_masked（伪装流量）2026-12-03 新增时就在这里踩过：不补这一条，
 *   /browse 那 817 个假 UV 会继续留在真人榜上。 */
const BOT_CATS = ['bot', 'bot_ai', 'bot_search', 'bot_fake', 'bot_masked'];
const isBotCat = c => BOT_CATS.includes(c) || /^bot/.test(String(c || ''));

function prevWindow(w) {
  const spanDays = Math.max(1, Math.round((w.to - w.from) / T.DAY));
  const shift = spanDays * T.DAY;
  const p = {
    from: w.from - shift,
    to: w.to - shift,
    tz: w.tz,
    days: w.days,
    now: w.now - shift,
    isPrev: true,
  };
  if (w.f && w.f.active && w._db) {
    require('./filter').attachTo(w._db, w._site, p, { ...w.f });
  }
  return p;
}

function delta(cur, prev) {
  const c = Number(cur) || 0;
  const p = Number(prev) || 0;
  const diff = c - p;
  let rate = null;
  if (p > 0) rate = diff / p;
  else if (c > 0) rate = null;   // 从 0 变有：算不出百分比，显示"新增"
  return { diff, rate, prev: p, cur: c };
}

function windowOf(site, q, nowSec) {
  const now = nowSec || Math.floor(Date.now() / 1000);
  const tz = site.tz_offset | 0;
  const rq = q.range !== undefined && q.range !== '' ? q.range : q.r;
  let from, to;
  const fq = parseInt(q.from, 10), tq = parseInt(q.to, 10);
  if (Number.isFinite(fq) && Number.isFinite(tq) && tq > fq) {
    from = fq; to = Math.min(tq, fq + 400 * T.DAY);
  } else if (rq === 'today' || rq === 'yesterday' || rq === 'd2' || rq === 'week' || rq === 'month') {
    const today = T.localDay(now, tz);
    const todayStart = T.dayStartUtc(today, tz);
    if (rq === 'today') {
      from = todayStart;
      to = Math.max(now + 1, from + 3600);
    } else if (rq === 'yesterday') {
      from = todayStart - T.DAY;
      to = todayStart;
    } else if (rq === 'd2') {
      from = todayStart - 2 * T.DAY;
      to = todayStart - T.DAY;
    } else if (rq === 'week') {
      const dow = new Date(todayStart * 1000 + tz * 60000).getUTCDay(); // 0=周日
      const back = (dow + 6) % 7;
      from = todayStart - back * T.DAY;
      to = Math.max(now + 1, from + 3600);
    } else {
      from = T.monthStartUtc(T.localYm(now, tz), tz);
      to = Math.max(now + 1, from + 3600);
    }
  } else {
    const days = Math.max(1, Math.min(400, parseInt(rq, 10) || 7));
    const today = T.localDay(now, tz);
    from = T.dayStartUtc(T.lastDays(days, now, tz)[0], tz);
    to = Math.max(T.dayEndUtc(today, tz), now + 1);
    if (from >= to) from = to - T.DAY;
  }
  const days = Math.max(1, Math.round((to - from) / T.DAY));
  return { from, to, tz, days, now };
}


function kpi(db, site, w) {
  return memo(w, 'kpi', () => kpiRaw(db, site, w));
}

function kpiRaw(db, site, w) {
  const { from, to, tz } = w;
  const days = T.monthsInRange(db, from, to, tz);
  const F = require('./filter');
  const SW = F.sessWhere(w);
  const extraSess = SW.sql.length ? ' AND ' + SW.sql.join(' AND ') : '';
  const filtered = !!(w.f && w.f.active);

  let pv, bot;
  if (!filtered) {
    const pvRow = db.prepare(`SELECT COALESCE(sum(pv),0) pv, COALESCE(sum(pv_bot),0) bot
      FROM agg_day WHERE site_id=? AND dim='category'
        AND day>=? AND day<=?`).get(site.id,
        T.localDay(from, tz), T.localDay(to - 1, tz));
    pv = pvRow.pv; bot = pvRow.bot;
  } else {
    pv = 0; bot = 0;
  }

  const s = db.prepare(`SELECT
      COUNT(*) sessions,
      COALESCE(SUM(pv),0) spv,
      COALESCE(SUM(CASE WHEN is_new=1 THEN 1 ELSE 0 END),0) new_sessions,
      COALESCE(SUM(bounce),0) bounce,
      COALESCE(SUM(dur),0) durSum,
      COALESCE(SUM(CASE WHEN end_ts > ? THEN 1 ELSE 0 END),0) live
    FROM sessions WHERE site_id=? AND start_ts>=? AND start_ts<?${extraSess}`)
    .get(w.now - 300, site.id, from, to, ...SW.args);

  if (filtered) pv = s.spv;

  const uv = db.prepare(`SELECT COUNT(DISTINCT vid) n FROM sessions
    WHERE site_id=? AND start_ts>=? AND start_ts<?${extraSess}`)
    .get(site.id, from, to, ...SW.args).n;

  let ip = null;
  if (w.days <= 1 && days.length) {
    const sub = T.unionOf(days);
    if (sub) {
      const DW = F.detailWhere(w, 'v');
      const extraD = DW.sql.length ? ' AND ' + DW.sql.join(' AND ') : '';
      ip = db.prepare(`SELECT COUNT(DISTINCT ip_hash) n FROM ${sub} v
        WHERE v.site_id=? AND v.event='pv' AND v.ts>=? AND v.ts<? AND v.ip_hash<>''${extraD}`)
        .get(site.id, from, to, ...DW.args).n;
    }
  }

  const finished = s.sessions - s.live; // 排除正在进行的会话，避免时长/跳出被拉偏
  return {
    pv,
    pvBot: bot,
    uv,
    sessions: s.sessions,
    newSessions: s.new_sessions,
    newRatio: s.sessions ? +(s.new_sessions / s.sessions).toFixed(4) : 0,
    bounceRate: finished > 0 ? +(s.bounce / finished).toFixed(4) : 0,
    avgDur: finished > 0 ? Math.round(s.durSum / s.sessions) : 0,
    live: s.live,
    ip,
    ipNote: ip === null ? '跨天范围不统计 IP 数（日盐哈希每天变化）' : '',
    pagesPerSession: s.sessions ? +(s.spv / s.sessions).toFixed(2) : 0,
  };
}


function trend(db, site, w, q = {}) {
  return memo(w, 'trend', () => trendRaw(db, site, w, q));
}

function trendRaw(db, site, w, q = {}) {
  const { from, to, tz } = w;
  const hourly = (to - from) <= 1.5 * T.DAY;
  const bucket = hourly ? 'hour' : 'day';
  const F = require('./filter');
  const SW = F.sessWhere(w);
  const extraSess = SW.sql.length ? ' AND ' + SW.sql.join(' AND ') : '';
  const filtered = !!(w.f && w.f.active);

  const pvMap = new Map();
  const aggSes = new Map();
  if (filtered) {
    const expr0 = hourly ? T.hourExpr(tz, 'start_ts') : T.dayExpr(tz, 'start_ts');
    for (const r of db.prepare(`SELECT ${expr0} k, COALESCE(SUM(pv),0) pv FROM sessions
      WHERE site_id=? AND start_ts>=? AND start_ts<?${extraSess} GROUP BY 1`).all(site.id, from, to, ...SW.args)) {
      pvMap.set(r.k, { pv: r.pv, bot: 0 });
    }
  } else if (hourly) {
    for (const r of db.prepare(`SELECT hour k, pv, pv_bot FROM agg_hour
      WHERE site_id=? AND hour>=? AND hour<=? ORDER BY hour`).all(
      site.id, T.localHour(from, tz), T.localHour(to - 1, tz))) {
      pvMap.set(r.k, { pv: r.pv, bot: r.pv_bot });
    }
  } else {
    /* 按天的趋势整条读汇总表：一天一行，100 天就 100 行。
     * 原来是 `GROUP BY day` 扫这 N 天的全部会话（并临时分组），
     * 100 天要扫 10 万行 —— 数据长起来之后这是趋势页最贵的一句。
     *
     * ★ 两件事必须分开取，因为它们的**可加性不同**：
     *
     *   PV / 爬虫量：可加。每次上报都精确累加进 dim='category' 各行，
     *              所以这里 GROUP BY day 求和就是准的，不受 UV 重算的节流影响。
     *
     *   UV / 会话数 / 新访客：UV **不可加**（同一个人来三天只能算一天一个人），
     *              只能由 refreshDayTotal 按天重算。重算有 30 秒节流，
     *              所以当天这一桶可能略滞后 —— 因此 labels 里“今天”那一点
     *              仍然走 sessions 实测（见下面的 missing 判据）。
     *
     * 分开取的另一个好处：万一某天 all 行缺失（新加的维度、回填没跑到），
     * PV 照样是对的，只有 UV/会话数回落 sessions，不会整条线变 0。 */
    for (const r of db.prepare(`SELECT day k, SUM(pv) pv, SUM(pv_bot) bot FROM agg_day
        WHERE site_id=? AND dim='category' AND day>=? AND day<=?
        GROUP BY 1 ORDER BY 1`).all(site.id, T.localDay(from, tz), T.localDay(to - 1, tz))) {
      pvMap.set(r.k, { pv: r.pv, bot: r.bot });
    }
    for (const r of db.prepare(`SELECT day k, uv, sessions, new_sessions FROM agg_day
        WHERE site_id=? AND dim='all' AND day>=? AND day<=?`)
        .all(site.id, T.localDay(from, tz), T.localDay(to - 1, tz))) {
      aggSes.set(r.k, { sessions: r.sessions, uv: r.uv, nu: r.new_sessions });
    }
  }

  const labels = [];
  if (hourly) {
    const n = Math.max(1, Math.ceil((to - from) / 3600));
    const base = from - (from % 3600);
    for (let i = 0; i < n; i++) labels.push(T.localHour(base + i * 3600, tz));
  } else {
    const days = Math.max(1, Math.round((to - from) / T.DAY));
    const base = T.dayStartUtc(T.localDay(from, tz), tz);
    for (let i = 0; i < days; i++) labels.push(T.localDay(base + i * T.DAY, tz));
  }

  const sesMap = new Map();
  // 今天那一桶走实测：汇总表的当日行有 30 秒节流，实时数字不能靠它
  const todayKey = hourly ? T.localHour(w.now, tz) : T.localDay(w.now, tz);
  const missing = labels.filter(k => !aggSes.has(k) || k === todayKey);
  if (missing.length) {
    let sFrom = from, sTo = to;
    if (!filtered && !hourly && missing.length < labels.length) {
      const ds = missing.slice().sort();
      sFrom = Math.max(from, T.dayStartUtc(ds[0], tz));
      sTo = Math.min(to, T.dayStartUtc(ds[ds.length - 1], tz) + T.DAY);
    }
    const expr = hourly ? T.hourExpr(tz, 'start_ts') : T.dayExpr(tz, 'start_ts');
    for (const r of db.prepare(`SELECT ${expr} k, COUNT(*) sessions,
        COUNT(DISTINCT vid) uv, SUM(CASE WHEN is_new=1 THEN 1 ELSE 0 END) nu
      FROM sessions WHERE site_id=? AND start_ts>=? AND start_ts<?${extraSess}
      GROUP BY 1 ORDER BY 1`).all(site.id, sFrom, sTo, ...SW.args)) {
      sesMap.set(r.k, r);
    }
  }

  const series = labels.map(k => {
    const p = pvMap.get(k) || { pv: 0, bot: 0 };
    const s = sesMap.get(k) || aggSes.get(k) || { sessions: 0, uv: 0, nu: 0 };
    return {
      k,
      label: hourly ? k.slice(11) + ':00' : k.slice(5),
      pv: p.pv, pvBot: p.bot,
      sessions: s.sessions, uv: s.uv, newVisitors: s.nu,
    };
  });

  return { bucket, labels: series.map(s => s.label), series };
}


const DIM_CACHE_CAP = 500;

function dimMetrics(db, site, w, dim, opt = {}) {
  const limit = Math.max(1, Math.min(DIM_CACHE_CAP, opt.limit || 100));
  const offset = Math.max(0, parseInt(opt.offset, 10) || 0);
  const ck = `dim|${dim}|${opt.skipIp ? 1 : 0}|${opt.where || ''}`;

  if (offset + limit <= DIM_CACHE_CAP) {
    const all = memo(w, ck, () => dimMetricsRaw(db, site, w, dim, { ...opt, limit: DIM_CACHE_CAP, offset: 0 }));
    const out = all.slice(offset, offset + limit);
    out.total = all.total;
    return out;
  }
  return memo(w, ck + `|${offset}|${limit}`,
    () => dimMetricsRaw(db, site, w, dim, { ...opt, limit, offset }));
}

function dimMetricsRaw(db, site, w, dim, opt = {}) {
  const { from, to } = w;
  const F = require('./filter');
  const SW = F.sessWhere(w);
  const where = ['site_id=?', 'start_ts>=?', 'start_ts<?', ...SW.sql];
  const args = [site.id, from, to, ...SW.args];
  if (opt.where) { where.push(opt.where); args.push(...(opt.whereArgs || [])); }
  const limit = Math.max(1, Math.min(500, opt.limit || 100));
  const offset = Math.max(0, parseInt(opt.offset, 10) || 0);
  const HV = F.havingClause(w);

  const baseSql = `SELECT ${dim} AS key,
      COUNT(*) AS sessions,
      COALESCE(SUM(pv),0) AS pv,
      COUNT(DISTINCT vid) AS uv,
      COALESCE(SUM(CASE WHEN is_new=1 THEN 1 ELSE 0 END),0) AS nu,
      COALESCE(SUM(bounce),0) AS bounceN,
      COALESCE(SUM(dur),0) AS durSum
    FROM sessions
    WHERE ${where.join(' AND ')} AND ${dim} IS NOT NULL AND ${dim}<>''
    GROUP BY 1${HV.sql} ORDER BY pv DESC`;

  const rows = db.prepare(`${baseSql} LIMIT ${limit} OFFSET ${offset}`).all(...args, ...HV.args);

  let total = rows.length;
  try {
    total = db.prepare(`SELECT COUNT(*) c FROM (${baseSql}) t`).get(...args, ...HV.args).c;
  } catch { /* 老 SQLite 不支持子查询套 HAVING 时退回当前页行数 */ }

  const ipMap = new Map();
  const ipUsable = w.days <= 1;
  if (!opt.skipIp && ipUsable) {
  const tables = T.monthsInRange(db, from, to, w.tz);
  const sub = T.unionOf(tables);
  if (sub) {
    const dcol = { src_name: 'src_name', entry_path: 'path', path: 'path', browser: 'browser',
      os: 'os', device: 'device', geo_city: 'geo_city', geo_region: 'geo_region',
      geo_country: 'geo_country', geo_isp: 'geo_isp', lang: 'lang', sr: 'sr' }[dim];
    if (dcol) {
      const DW = F.detailWhere(w, 'v');
      const extraD = DW.sql.length ? ' AND ' + DW.sql.join(' AND ') : '';
      try {
        for (const r of db.prepare(`SELECT ${dcol} AS k, COUNT(DISTINCT ip_hash) n FROM ${sub} v
            WHERE v.site_id=? AND v.event='pv' AND v.ts>=? AND v.ts<? AND v.ip_hash<>''${extraD}
            GROUP BY 1`).all(site.id, from, to, ...DW.args)) {
          ipMap.set(r.k, r.n);
        }
      } catch {}
    }
  }

  }   // end if (!opt.skipIp)

  const out = rows.map(r => ({
    key: r.key,
    ip: ipMap.get(r.key) || 0,
    pv: r.pv,
    uv: r.uv,
    nu: r.nu,
    sessions: r.sessions,
    bounceRate: r.sessions ? r.bounceN / r.sessions : 0,
    avgDur: r.sessions ? Math.round(r.durSum / r.sessions) : 0,
    avgPv: r.sessions ? +(r.pv / r.sessions).toFixed(2) : 0,
  }));
  out.total = total;
  return out;
}

function memo(w, key, fn) {
  if (!w._memo) w._memo = new Map();
  if (w._memo.has(key)) return w._memo.get(key);
  const v = fn();
  w._memo.set(key, v);
  return v;
}

function makeWindow(db, site, q, nowSec) {
  const w = windowOf(site, q || {}, nowSec);
  require('./filter').attach(db, site, w, q || {});
  return w;
}

function refUrls(db, site, w, opt = {}) {
  const dim = opt.dim === 'src_term' ? 'src_term' : 'src_name';
  return memo(w, `ref|${dim}|${opt.where || ''}`, () => refUrlsRaw(db, site, w, dim, opt));
}

function refRank(ref) {
  try {
    const u = new URL(String(ref || ''));
    return u.pathname.split('/').filter(Boolean).length > 0 ? 1 : 0;
  } catch (e) { return 0; }
}

function refUrlsRaw(db, site, w, dim, opt) {
  const out = new Map();
  const sub = T.unionOf(T.monthsInRange(db, w.from, w.to, w.tz));
  if (!sub) return out;
  const F = require('./filter');
  const DW = F.detailWhere(w, 'v');
  const extra = DW.sql.length ? ' AND ' + DW.sql.join(' AND ') : '';
  const own = opt.where ? ' AND (' + opt.where + ')' : '';
  try {
    const rows = db.prepare(`SELECT ${dim} AS k, src_category AS cat, ref, COUNT(*) n FROM ${sub} v
        WHERE v.site_id=? AND v.event='pv' AND v.ts>=? AND v.ts<?
          AND v.ref<>'' AND v.${dim}<>''${extra}${own}
        GROUP BY 1, 2, 3 ORDER BY n DESC LIMIT 3000`)
      .all(site.id, w.from, w.to, ...DW.args);
    for (const r of rows) {
      const cur = out.get(r.k);
      if (!cur) { out.set(r.k, { ref: r.ref, cat: r.cat, n: r.n, pages: 1 }); continue; }
      cur.pages += 1;   // 每个分组行 = 一个不同的 ref
      const d = refRank(r.ref) - refRank(cur.ref);
      if (d > 0 || (d === 0 && r.n > cur.n)) { cur.ref = r.ref; cur.cat = r.cat; cur.n = r.n; }
    }
  } catch (e) { /* 明细表缺失/已过期就当没有，不能让来路页面整体报错 */ }
  return out;
}

/** 两个区间同维度的环比映射：Map(key -> 上期指标) */function dimPrevMap(db, site, pw, dim, opt = {}) {
  const m = new Map();
  for (const r of dimMetrics(db, site, pw, dim, { ...opt, limit: 500, skipIp: true })) m.set(r.key, r);
  return m;
}

function sources(db, site, w) {
  return memo(w, 'sources', () => sourcesRaw(db, site, w));
}

function sourcesRaw(db, site, w) {
  const { from, to, tz } = w;
  const d1 = T.localDay(from, tz), d2 = T.localDay(to - 1, tz);
  const F = require('./filter');
  const SW = F.sessWhere(w);
  const DW = F.detailWhere(w, 'v');
  const extraD = DW.sql.length ? ' AND ' + DW.sql.join(' AND ') : '';
  const filtered = !!(w.f && w.f.active);

  let rows;
  if (filtered) {
    const e = SW.sql.length ? ' AND ' + SW.sql.join(' AND ') : '';
    rows = [
      ...db.prepare(`SELECT 'category' dim, src_category key, COALESCE(SUM(pv),0) pv FROM sessions
        WHERE site_id=? AND start_ts>=? AND start_ts<? AND src_category<>''${e}
        GROUP BY 2`).all(site.id, from, to, ...SW.args),
      ...db.prepare(`SELECT 'src' dim, src_name key, COALESCE(SUM(pv),0) pv FROM sessions
        WHERE site_id=? AND start_ts>=? AND start_ts<? AND src_name<>''${e}
        GROUP BY 2`).all(site.id, from, to, ...SW.args),
    ].filter(r => r.pv > 0).sort((a, b) => b.pv - a.pv);
  } else {
    rows = db.prepare(`SELECT dim, key, SUM(pv) pv FROM agg_day
      WHERE site_id=? AND dim IN ('category','src') AND day>=? AND day<=?
      GROUP BY dim,key HAVING SUM(pv)>0 ORDER BY pv DESC`).all(site.id, d1, d2);
  }

  const allCat = rows.filter(r => r.dim === 'category');
  const allSrc = rows.filter(r => r.dim === 'src');

  const internalPv = (allCat.find(r => r.key === 'internal') || {}).pv || 0;
  /* ★ 2026-12-05 把 internal 加回饼图（老吕「我在浏览网页，怎么统计看不到」）。
     原来这里 `filter(r => r.key !== 'internal')`，只在返回值里单独给一个 internal 字段。
     后果：饼图各块相加 = 233，而 KPI 的 PV = 379，差的 146（38%）**没有任何说明**，
     站主只会得出"统计漏了"这个结论 —— 而真实原因是"你自己从站内点链接过来的"。
     internal 是真实访问，只是同站内的跳转，该在饼图里占一块「站内跳转」。

     ★ 但 `sourcedPv` 仍然不含 internal：它是「有词占比」的分母，
       语义是"有搜索词/有明确外链的 PV"，站内跳转不算有来路。 */
  const cat = allCat;
  const src = allSrc;
  const total = cat.reduce((a, r) => a + r.pv, 0) || 1;
  const sourcedPv = allCat.filter(r => r.key !== 'internal').reduce((a, r) => a + r.pv, 0) || 1;

  const tables = T.monthsInRange(db, from, to, tz);
  let keywords = [], searchEngines = [];
  const sub = T.unionOf(tables);
  if (sub) {
    searchEngines = db.prepare(`SELECT src_name name, COUNT(*) pv, COUNT(DISTINCT vid) uv
      FROM ${sub} v WHERE v.event='pv' AND v.site_id=? AND v.ts>=? AND v.ts<?
        AND v.src_category='search'${extraD} GROUP BY 1 ORDER BY pv DESC LIMIT 50`)
      .all(site.id, from, to, ...DW.args);
    keywords = db.prepare(`SELECT src_name engine, src_term term, COUNT(*) n, COUNT(DISTINCT vid) uv, MAX(ref) ref
      FROM ${sub} v WHERE v.event='pv' AND v.site_id=? AND v.ts>=? AND v.ts<?
        AND v.src_category='search' AND src_term<>''${extraD} GROUP BY 1,2 ORDER BY n DESC LIMIT 100`)
      .all(site.id, from, to, ...DW.args);
  }

  return {
    category: cat.map(r => ({ name: r.key, pv: r.pv, ratio: +(r.pv / total).toFixed(4) })),
    detail: src.map(r => ({ name: r.key, pv: r.pv, ratio: +(r.pv / total).toFixed(4) })),
    internal: internalPv,
    /* 有词占比的分母：不含 internal（站内跳转不算"有来路"） */
    sourcedPv,
    external: src.filter(r => r.key.includes('.') && !isBotCat(r.key)).map(r => ({ domain: r.key, pv: r.pv })),
    searchEngines,
    keywords,
  };
}


function pages(db, site, w, limit = 50) {
  return memo(w, 'pages|' + limit, () => pagesRaw(db, site, w, limit));
}

function pagesRaw(db, site, w, limit = 50) {
  const { from, to, tz } = w;
  const d1 = T.localDay(from, tz), d2 = T.localDay(to - 1, tz);
  const F = require('./filter');
  const SW = F.sessWhere(w);
  const DW = F.detailWhere(w, 'v');
  const extraD = DW.sql.length ? ' AND ' + DW.sql.join(' AND ') : '';
  const filtered = !!(w.f && w.f.active);
  const tables = T.monthsInRange(db, from, to, tz);
  const sub = T.unionOf(tables);

  let paths;
  if (filtered && sub) {
    paths = db.prepare(`SELECT v.path AS path, COUNT(*) pv FROM ${sub} v
      WHERE v.event='pv' AND v.site_id=? AND v.ts>=? AND v.ts<?${extraD}
      GROUP BY 1 ORDER BY pv DESC LIMIT ?`).all(site.id, from, to, ...DW.args, limit);
  } else {
    paths = db.prepare(`SELECT key path, SUM(pv) pv FROM agg_day
      WHERE site_id=? AND dim='path' AND day>=? AND day<=? GROUP BY 1 HAVING SUM(pv)>0 ORDER BY pv DESC LIMIT ?`)
      .all(site.id, d1, d2, limit);
  }

  const e = SW.sql.length ? ' AND ' + SW.sql.join(' AND ') : '';
  const meta = new Map();
  for (const r of db.prepare(`SELECT entry_path p, COUNT(*) entries, COUNT(DISTINCT vid) uv,
      ROUND(AVG(dur)) avg_dur, ROUND(AVG(bounce)*100) bounce_pct,
      ROUND(AVG(scroll_avg)) scroll
    FROM sessions WHERE site_id=? AND start_ts>=? AND start_ts<? AND entry_path IS NOT NULL${e}
    GROUP BY 1`).all(site.id, from, to, ...SW.args)) {
    meta.set(r.p, r);
  }

  let hosts;
  if (filtered && sub) {
    hosts = db.prepare(`SELECT v.host AS host, COUNT(*) pv FROM ${sub} v
      WHERE v.event='pv' AND v.site_id=? AND v.ts>=? AND v.ts<? AND v.host<>''${extraD}
      GROUP BY 1 ORDER BY pv DESC LIMIT 20`).all(site.id, from, to, ...DW.args);
  } else {
    hosts = db.prepare(`SELECT key host, SUM(pv) pv FROM agg_day
      WHERE site_id=? AND dim='host' AND day>=? AND day<=? GROUP BY 1 HAVING SUM(pv)>0 ORDER BY pv DESC LIMIT 20`)
      .all(site.id, d1, d2);
  }

  return {
    pages: paths.map(p => {
      const m = meta.get(p.path) || {};
      return {
        path: p.path, pv: p.pv,
        uv: m.uv || 0, entries: m.entries || 0,
        avgDur: m.avg_dur || 0, bounceRate: (m.bounce_pct || 0) / 100,
        scroll: m.scroll || 0,
      };
    }),
    hosts,
  };
}


function audience(db, site, w) {
  return memo(w, 'audience', () => audienceRaw(db, site, w));
}

function audienceRaw(db, site, w) {
  const { from, to, tz } = w;
  const d1 = T.localDay(from, tz), d2 = T.localDay(to - 1, tz);
  const dims = ['device', 'os', 'browser', 'sr', 'lang', 'country', 'region', 'city', 'isp', 'utm'];
  const out = {};
  const F = require('./filter');
  const filtered = !!(w.f && w.f.active);
  const DCOL = {
    device: 'device', os: 'os', browser: 'browser', sr: 'sr', lang: 'lang',
    country: 'geo_country', region: 'geo_region', city: 'geo_city', isp: 'geo_isp', utm: 'utm_source',
  };
  const DW = F.detailWhere(w, 'v');
  const extraD = DW.sql.length ? ' AND ' + DW.sql.join(' AND ') : '';
  const sub = filtered ? T.unionOf(T.monthsInRange(db, from, to, tz)) : null;

  if (filtered && sub) {
    const cols = dims.map(d => DCOL[d]);
    const raw = db.prepare(`SELECT ${cols.join(',')} FROM ${sub} v
      WHERE v.event='pv' AND v.site_id=? AND v.ts>=? AND v.ts<?${extraD}
      LIMIT 300000`).all(site.id, from, to, ...DW.args);

    for (const dim of dims) {
      const col = DCOL[dim];
      const m = new Map();
      for (const r of raw) {
        const k = r[col];
        if (k) m.set(k, (m.get(k) || 0) + 1);
      }
      const rows = [...m.entries()]
        .map(([k, pv]) => ({ k, pv }))
        .sort((a, b) => b.pv - a.pv)
        .slice(0, 50);
      const total = rows.reduce((a, r) => a + r.pv, 0) || 1;
      out[dim] = rows.map(r => ({ k: r.k, pv: r.pv, ratio: +(r.pv / total).toFixed(4) }));
    }
  } else {
    for (const dim of dims) {
      const rows = db.prepare(`SELECT key k, SUM(pv) pv FROM agg_day
        WHERE site_id=? AND dim=? AND day>=? AND day<=? GROUP BY 1 HAVING SUM(pv)>0 ORDER BY pv DESC LIMIT 50`)
        .all(site.id, dim, d1, d2);
      const total = rows.reduce((a, r) => a + r.pv, 0) || 1;
      out[dim] = rows.map(r => ({ k: r.k, pv: r.pv, ratio: +(r.pv / total).toFixed(4) }));
    }
  }

  const SW = F.sessWhere(w);
  const eS = SW.sql.length ? ' AND ' + SW.sql.join(' AND ') : '';
  const nw = db.prepare(`SELECT
      SUM(CASE WHEN is_new=1 THEN 1 ELSE 0 END) newS,
      SUM(CASE WHEN is_new=1 THEN pv ELSE 0 END) newPv,
      SUM(CASE WHEN is_new=0 THEN 1 ELSE 0 END) oldS,
      SUM(CASE WHEN is_new=0 THEN pv ELSE 0 END) oldPv,
      COUNT(*) total, SUM(pv) pv
    FROM sessions WHERE site_id=? AND start_ts>=? AND start_ts<?${eS}`)
    .get(site.id, from, to, ...SW.args);

  const uvSplit = db.prepare(`SELECT
      COALESCE(SUM(is_new),0) newUv, COALESCE(SUM(1-is_new),0) oldUv
    FROM (
      SELECT is_new, ROW_NUMBER() OVER (PARTITION BY vid ORDER BY start_ts) rn
      FROM sessions WHERE site_id=? AND start_ts>=? AND start_ts<?${eS}
    ) WHERE rn=1`).get(site.id, from, to, ...SW.args);
  const newUv = uvSplit.newUv || 0;
  const oldUv = uvSplit.oldUv || 0;

  const DUR = [[0, 0, '0秒'], [1, 5, '1-5秒'], [6, 10, '6-10秒'], [11, 30, '11-30秒'], [31, 60, '31-60秒'],
    [61, 180, '1-3分钟'], [181, 600, '3-10分钟'], [601, 1800, '10-30分钟'], [1801, 1e9, '30分钟以上']];
  const DEP = [[1, 1, '1页'], [2, 2, '2页'], [3, 3, '3页'], [4, 4, '4页'], [5, 5, '5页'],
    [6, 10, '6-10页'], [11, 20, '11-20页'], [21, 1e9, '20页以上']];
  const finishTo = Math.min(to, w.now - 300); // T-1 精神：排除正在进行中的会话
  const rows = db.prepare(`SELECT pv, dur FROM sessions
    WHERE site_id=? AND start_ts>=? AND start_ts<? AND end_ts<?${eS}`)
    .all(site.id, from, Math.max(from, finishTo), finishTo, ...SW.args);
  const mk = arr => arr.map(([a, b, k]) => ({ k, sessions: 0, pv: 0 }));
  const durB = mk(DUR), depB = mk(DEP);
  for (const r of rows) {
    const di = DUR.findIndex(([a, b]) => r.dur >= a && r.dur <= b);
    if (di >= 0) { durB[di].sessions++; durB[di].pv += r.pv; }
    const pi = DEP.findIndex(([a, b]) => r.pv >= a && r.pv <= b);
    if (pi >= 0) { depB[pi].sessions++; depB[pi].pv += r.pv; }
  }

  return {
    ...out,
    visitorType: {
      all: { sessions: nw.total || 0, pv: nw.pv || 0, uv: newUv + oldUv },
      new: { sessions: nw.newS || 0, pv: nw.newPv || 0, uv: newUv },
      old: { sessions: nw.oldS || 0, pv: nw.oldPv || 0, uv: oldUv },
    },
    duration: durB,
    depth: depB,
    durationNote: '仅统计已结束的会话（不含最近 5 分钟仍活跃的）',
  };
}


function realtime(db, site, nowSec) {
  const now = nowSec || Math.floor(Date.now() / 1000);
  const online = db.prepare(`SELECT s.id, s.vid, s.exit_path, s.entry_path, s.pv, s.dur,
      s.src_name, s.device, s.os, s.browser, s.geo_city, s.is_new, s.start_ts, s.end_ts
    FROM sessions s WHERE s.site_id=? AND s.end_ts>? ORDER BY s.end_ts DESC LIMIT 100`)
    .all(site.id, now - 300);

  const tz = site.tz_offset | 0;
  const today = T.localDay(now, tz);
  const pvToday = db.prepare(`SELECT COALESCE(SUM(pv),0) pv FROM agg_day
    WHERE site_id=? AND dim='category' AND day=?`).get(site.id, today).pv;
  const dayStart = T.dayStartUtc(today, tz);
  const uvToday = db.prepare('SELECT COUNT(DISTINCT vid) n FROM sessions WHERE site_id=? AND start_ts>=?')
    .get(site.id, dayStart).n;

  const tables = T.monthsInRange(db, now - 3600, now + 60, tz);
  let minute = [];
  const sub = T.unionOf(tables);
  if (sub) {
    minute = db.prepare(`SELECT (ts/60)*60 m, COUNT(*) pv FROM ${sub} v
      WHERE v.event='pv' AND v.site_id=? AND v.ts>=? AND v.src_category NOT LIKE 'bot%'
      GROUP BY 1 ORDER BY 1`).all(site.id, now - 1800);
  }

  return {
    onlineCount: online.length,
    online: online.map(o => ({
      sid: o.vid, sessionId: o.id,
      current: o.exit_path, entry: o.entry_path,
      pv: o.pv, dur: o.end_ts - o.start_ts,
      idleSec: now - o.end_ts,
      src: o.src_name, device: o.device, os: o.os, browser: o.browser,
      city: o.geo_city, isNew: !!o.is_new,
      time: T.fmtDT(o.end_ts, tz).slice(11),
    })),
    pvToday, uvToday,
    minute,
  };
}

function realtimeBoard(db, site, minutes, nowSec) {
  const now = nowSec || Math.floor(Date.now() / 1000);
  const mins = [5, 15, 30].includes(minutes | 0) ? (minutes | 0) : 30;
  const from = now - mins * 60;

  const list = (sql, args) => { try { return db.prepare(sql).all(...args); } catch (e) { return []; } };

  const base = `FROM sessions WHERE site_id=? AND end_ts>?`;
  const arg = [site.id, from];

  const active = list(`SELECT COUNT(DISTINCT vid) n, COUNT(*) sessions ${base}`, arg)[0] || { n: 0, sessions: 0 };

  const devices = list(`SELECT COALESCE(NULLIF(device,''),'未知') k, COUNT(DISTINCT vid) n ${base}
    GROUP BY 1 ORDER BY n DESC`, arg);

  const entries = list(`SELECT entry_path k, COUNT(*) n ${base} GROUP BY 1 ORDER BY n DESC LIMIT 10`, arg);

  const sources = list(`SELECT COALESCE(NULLIF(src_name,''),'直接访问') k, src_category c,
      COUNT(DISTINCT vid) n ${base} GROUP BY 1,2 ORDER BY n DESC LIMIT 10`, arg);

  const browsers = list(`SELECT COALESCE(NULLIF(browser,''),'未知') k, COUNT(DISTINCT vid) n ${base}
    GROUP BY 1 ORDER BY n DESC LIMIT 10`, arg);

  const cities = list(`SELECT COALESCE(NULLIF(geo_city,''),'未知') k, COUNT(DISTINCT vid) n ${base}
    GROUP BY 1 ORDER BY n DESC LIMIT 10`, arg);

  let pages = [];
  try {
    const tables = T.monthsInRange(db, from, now + 60, site.tz_offset | 0);
    const sub = T.unionOf(tables);
    if (sub) {
      pages = db.prepare(`SELECT v.path k, COUNT(*) views, COUNT(DISTINCT v.vid) vids, MAX(v.title) title
        FROM ${sub} v WHERE v.event='pv' AND v.site_id=? AND v.ts>=? AND v.src_category NOT LIKE 'bot%'
        GROUP BY 1 ORDER BY views DESC LIMIT 10`).all(site.id, from);
    }
  } catch (e) { pages = []; }

  return { minutes: mins, active: active.n || 0, sessions: active.sessions || 0, devices, entries, sources, browsers, cities, pages };
}

/* 频道分布（2026-12-03）：laolv.org 七频道共用同一个 site_id，
   靠 host 分出每个域名自己的 PV / UV / 会话。
   ★ 必须和其他指标同口径：只算 event='pv' 且排除 bot ——
     否则频道之和会大于总 PV，"分部加起来比总体还多"是没人会信的报表。
   ★ 直接查明细而不是读 agg_day：agg 的 host 维度只累加 PV，
     UV/会话在 dim='all' 里才有，按 host 拆不出来。
     实测 12 月全月扫一次 7ms，可以承受。 */
function channelSplit(db, site, w) {
  const { from, to } = w;
  const tables = T.monthsInRange(db, from, to, w.tz);
  const sub = T.unionOf(tables);
  if (!sub) return { rows: [], total: 0, multi: false };

  /* ★ 不丢弃 host 为空的 PV（2026-12-03）：实测这类约占 PV 的 0.7%，
     来源是老版本采集或上报里没带页面 URL。丢掉它们会让「各频道之和 < 总 PV」，
     报表一对账就不可信。单独列成「(未上报域名)」，不猜它是哪个频道。 */
  const rows = db.prepare(`SELECT CASE WHEN host IS NULL OR host='' THEN '(未上报域名)' ELSE host END AS key,
      COUNT(*) pv,
      COUNT(DISTINCT vid) uv,
      COUNT(DISTINCT session_id) sessions
    FROM ${sub} v
    WHERE v.event='pv' AND v.site_id=? AND v.ts>=? AND v.ts<?
      AND COALESCE(v.src_category,'') NOT LIKE 'bot%'
    GROUP BY 1 ORDER BY pv DESC`).all(site.id, from, to);

  const total = rows.reduce((a, r) => a + r.pv, 0);
  /* 只有 1 个域名就不必单列一张表 —— 单站用户看到"频道分布"只有一行会困惑 */
  return { rows, total, multi: rows.length > 1 };
}

function bots(db, site, w) {
  const { from, to, tz } = w;
  const d1 = T.localDay(from, tz), d2 = T.localDay(to - 1, tz);
  const rows = db.prepare(`SELECT key name, SUM(pv_bot) hits FROM agg_day
    WHERE site_id=? AND dim='bot' AND day>=? AND day<=? GROUP BY 1 ORDER BY hits DESC LIMIT 200`)
    .all(site.id, d1, d2);

  /* ★ 五类，不是三类（2026-12-03）：老吕要「AI 访问单独统计」，只分「AI 爬虫」太粗。
     AI 训练型（GPTBot/Bytespider）抓走就没了，永远不带来一个访客；
     AI 引用型（OAI-SearchBot/PerplexityBot）是为了在回答里引用你 —— **这才是要盯的**。
     再加一类「伪造」：冒名顶替的（UA 恰好等于引擎名），量最大、最会污染报表。
     kind 从 sources.json 读，不在代码里写死名单。 */
  /* ★ 名单只从 sources.json 读，**不在代码里再抄一份**
     （2026-12-03 踩）：原来这里写了一条引擎正则 `/googlebot|baiduspider|...|sogou/`，
     漏了 yisou —— 真神马蜘蛛于是被归到「其他爬虫」。
     同一个名单在两处写死必然不一致，这是老坑。 */
  const kindOf = {};       // AI 爬虫 → training / search
  const searchBotNames = new Set();
  try {
    const S = require('./sources.json');
    for (const b of S.aiBots) kindOf[b.name] = b.kind || 'training';
    for (const b of S.searchBots || []) searchBotNames.add(b.name);
  } catch (e) {}

  const list = rows.map(r => {
    const fake = String(r.name).startsWith('FAKE:');
    const name = fake ? String(r.name).slice(5) : r.name;
    let cls;
    if (fake) cls = '伪造蜘蛛';
    else if (name === 'masked') cls = '伪装流量';               // bot_masked：冒充真人的刷量
    else if (kindOf[name] === 'search') cls = 'AI 引用爬虫';   // 会带来真实访问
    else if (kindOf[name]) cls = 'AI 训练爬虫';                // 抓走训练，不回访
    else if (searchBotNames.has(name)) cls = '搜索引擎蜘蛛';
    else cls = '其他爬虫';
    return { name: name === 'masked' ? '伪装真人流量' : name, hits: r.hits, cls, fake };
  }).filter(r => r.hits > 0);

  const sum = cls => list.filter(r => r.cls === cls).reduce((a, r) => a + r.hits, 0);
  const counts = {
    'AI 引用爬虫': sum('AI 引用爬虫'),
    'AI 训练爬虫': sum('AI 训练爬虫'),
    '搜索引擎蜘蛛': sum('搜索引擎蜘蛛'),
    '其他爬虫': sum('其他爬虫'),
    '伪造蜘蛛': sum('伪造蜘蛛'),
    '伪装流量': sum('伪装流量'),
  };
  return {
    total: list.reduce((a, r) => a + r.hits, 0),
    /* realTotal 是「真蜘蛛」的量：伪造的、伪装成真人的都不算 —— 它们不是爬虫 */
    realTotal: list.filter(r => !r.fake && r.cls !== '伪装流量').reduce((a, r) => a + r.hits, 0),
    fakeTotal: sum('伪造蜘蛛'),
    maskedTotal: sum('伪装流量'),
    counts,
    list,
  };
}

function aiVsSearch(db, site, w) {
  const d1 = T.localDay(w.from, w.tz), d2 = T.localDay(w.to - 1, w.tz);
  const map = new Map();
  try {
    for (const r of db.prepare(`SELECT day, key, SUM(pv) pv FROM agg_day
        WHERE site_id=? AND dim='category' AND key IN ('ai','search') AND day>=? AND day<=?
        GROUP BY 1,2`).all(site.id, d1, d2)) {
      const e = map.get(r.day) || { ai: 0, search: 0 };
      e[r.key] = r.pv;
      map.set(r.day, e);
    }
  } catch (e) { /* 空库时给空序列 */ }

  const days = [];
  const cur = new Date(d1 + 'T00:00:00Z');
  const end = new Date(d2 + 'T00:00:00Z');
  for (let i = 0; i < 400 && cur <= end; i++) {
    days.push(cur.toISOString().slice(0, 10));
    cur.setUTCDate(cur.getUTCDate() + 1);
  }
  const series = days.map(d => ({ day: d, ai: (map.get(d) || {}).ai || 0, search: (map.get(d) || {}).search || 0 }));
  const ai = series.reduce((a, r) => a + r.ai, 0);
  const search = series.reduce((a, r) => a + r.search, 0);
  return { series, ai, search, rate: search ? ai / search : (ai ? Infinity : 0) };
}

function aiReport(db, site, w) {
  const { from, to, tz } = w;
  const d1 = T.localDay(from, tz), d2 = T.localDay(to - 1, tz);
  const referral = db.prepare(`SELECT key name, SUM(pv) pv FROM agg_day
    WHERE site_id=? AND dim='src' AND day>=? AND day<=? AND key IN (
      SELECT key FROM agg_day WHERE site_id=? AND dim='category' AND key='ai')
    GROUP BY 1 ORDER BY pv DESC`).all(site.id, d1, d2, site.id);

  const AI_NAMES = (require('./sources.json').ai || []).map(e => e.name);
  const aiRef = db.prepare(`SELECT key name, SUM(pv) pv FROM agg_day
    WHERE site_id=? AND dim='src' AND day>=? AND day<=?
    GROUP BY 1 ORDER BY pv DESC`).all(site.id, d1, d2)
    .filter(r => AI_NAMES.includes(r.name));

  const botsRows = db.prepare(`SELECT key name, SUM(pv_bot) hits FROM agg_day
    WHERE site_id=? AND dim='bot' AND day>=? AND day<=? GROUP BY 1 ORDER BY hits DESC`)
    .all(site.id, d1, d2);
  const aiBotNames = new Set((require('./sources.json').aiBots || []).map(b => b.name));

  return {
    referral: aiRef,
    referalNote: referral.length ? '' : '',
    bots: botsRows.filter(r => aiBotNames.has(r.name)),
    allSources: referral,
  };
}


function visits(db, site, w, q = {}) {
  const { from, to, tz } = w;
  const F = require('./filter');
  const SW = F.sessWhere(w);
  const where = ['site_id=?', 'start_ts>=?', 'start_ts<?', ...SW.sql];
  const args = [site.id, from, to, ...SW.args];

  if (q.cat) { where.push('src_category=?'); args.push(q.cat); }
  if (q.device === 'desktop') { where.push("device='desktop'"); }
  else if (q.device === 'mobile') { where.push("device IN ('mobile','tablet')"); }
  if (q.path) { where.push('(entry_path LIKE ? OR exit_path LIKE ?)'); args.push('%' + q.path + '%', '%' + q.path + '%'); }
  if (q.city) { where.push('geo_city LIKE ?'); args.push('%' + q.city + '%'); }
  if (q.browser) { where.push('browser LIKE ?'); args.push(q.browser + '%'); }
  if (q.vtype === 'new') where.push('is_new=1');
  if (q.vtype === 'old') where.push('is_new=0');
  if (q.vid) { where.push('vid=?'); args.push(String(q.vid).slice(0, 60)); }
  if (q.ip) {
    const ip = String(q.ip).trim().slice(0, 45);
    if (/[.]x?$/.test(ip) || ip.includes('/')) { where.push('ip LIKE ?'); args.push(ip.replace(/x$/, '') + '%'); }
    else { where.push('ip=?'); args.push(ip); }
  }
  if (q.term) { where.push('src_term LIKE ?'); args.push('%' + String(q.term).slice(0, 60) + '%'); }
  if (q.nospam !== '0') where.push("src_category<>'spam'");
  /* 按入口域名筛（2026-12-10 老吕：「分 www 和不带 www，要区分开」）。
     ★ 精确匹配，不做 www 归并 —— 归并正是老吕要取消的那个行为。
     ★ 用 = 不用 LIKE：host 是规范化后的小写域名，用户从下拉里选，不会有通配。 */
  if (q.host) { where.push('host=?'); args.push(String(q.host).slice(0, 100)); }

  const limit = Math.max(1, Math.min(200, parseInt(q.limit, 10) || 50));
  const offset = Math.max(0, parseInt(q.offset, 10) || 0);

  /* 翻页用**游标**（keyset），不用 OFFSET。
   *
   * OFFSET 的代价是线性的：SQLite 要把前 offset 行读出来再丢掉。
   * 一页 50 条、翻到第 2000 页就是先读 10 万行 —— 而这一页只需要 50 行。
   * 会话表按天涨，这条迟早会变成后台最慢的一页（实测 OFFSET 100000 要 9.6ms，
   * 单看不吓人，但 node:sqlite 是**同步**的，这 9.6ms 整站都在等）。
   *
   * 游标就是"上一页最后一条是谁"，下一句从它后面接着取：
   *   WHERE (start_ts < ? OR (start_ts = ? AND id < ?))
   * 走 idx_ses_site_start 直接定位，翻到第几页都是 1 行索引seek + 50 行读。
   *
   * ★ 为什么要带 id：同一秒可能有多个会话（start_ts 相同），
   *   只比 start_ts 会漏行或重行。id 只是用来稳定排序，不做范围条件。
   *
   * ★ offset 仍然保留：老书签（?offset=200）和直接拼 URL 的场景还要能用。
   *   两者同时出现时游标优先。 */
  const cursor = String(q.cursor || '').trim();
  let curTs = 0, curId = '';
  if (cursor) {
    const i = cursor.indexOf('|');
    if (i > 0) { curTs = parseInt(cursor.slice(0, i), 10) || 0; curId = cursor.slice(i + 1); }
  }

  const total = db.prepare(`SELECT COUNT(*) c FROM sessions WHERE ${where.join(' AND ')}`).get(...args).c;

  const whereList = where.slice();
  const argsList = args.slice();
  if (curTs) {
    whereList.push('(start_ts < ? OR (start_ts = ? AND id < ?))');
    argsList.push(curTs, curTs, curId);
  }
  const pageSql = curTs
    ? `SELECT id, vid, start_ts, end_ts, pv, dur, entry_path, exit_path, host,
        src_category, src_name, src_term, device, os, browser, geo_city, geo_isp, is_new, bounce,
        ip, ip_prefix
      FROM sessions WHERE ${whereList.join(' AND ')}
      ORDER BY start_ts DESC, id DESC LIMIT ${limit}`
    : `SELECT id, vid, start_ts, end_ts, pv, dur, entry_path, exit_path, host,
        src_category, src_name, src_term, device, os, browser, geo_city, geo_isp, is_new, bounce,
        ip, ip_prefix
      FROM sessions WHERE ${where.join(' AND ')}
      ORDER BY start_ts DESC, id DESC LIMIT ${limit} OFFSET ${offset}`;
  const list = db.prepare(pageSql).all(...argsList);

  const vids = [...new Set(list.map(r => r.vid))];
  const cnt = new Map();
  for (let i = 0; i < vids.length; i += 400) {
    const chunk = vids.slice(i, i + 400);
    for (const r of db.prepare(`SELECT vid, COUNT(*) n FROM sessions
        WHERE site_id=? AND vid IN (${chunk.map(() => '?').join(',')}) GROUP BY vid`).all(site.id, ...chunk)) {
      cnt.set(r.vid, r.n);
    }
  }

  const ipMap = new Map();
  for (const r of list) {
    if (r.ip || r.ip_prefix) ipMap.set(r.id, r.ip || (r.ip_prefix ? r.ip_prefix + 'x' : ''));
  }
  const miss = list.filter(r => !r.ip && !r.ip_prefix).map(r => r.id);
  if (miss.length) {
    const tables = T.monthsInRange(db, from, to, tz);
    const sub = T.unionOf(tables);
    if (sub) {
      for (let i = 0; i < miss.length; i += 200) {
        const chunk = miss.slice(i, i + 200);
        for (const r of db.prepare(`SELECT session_id, ip, ip_prefix, MIN(ts) t FROM ${sub} v
            WHERE v.event='pv' AND v.site_id=? AND v.ts>=? AND v.ts<?
              AND v.session_id IN (${chunk.map(() => '?').join(',')})
            GROUP BY session_id`).all(site.id, from, to + T.DAY, ...chunk)) {
          ipMap.set(r.session_id, r.ip || (r.ip_prefix ? r.ip_prefix + 'x' : ''));
        }
      }
    }
  }

  /* 该站出现过的入口域名，给「访问明细」的域名下拉用（2026-12-10）。
     ★ 故意**不带**时间窗：用户切到"今天"时，也得能选到只有上个月出现过的域名，
       否则下拉会莫名其妙地少一项，"分不出来"的毛病换个形式回来。
     ★ 走 idx_ses_site_start 的 site_id 前缀，39k 行小表，成本可忽略。 */
  let hosts = [];
  try {
    hosts = db.prepare(`SELECT host, COUNT(*) n FROM sessions
        WHERE site_id=? AND host<>'' GROUP BY 1 ORDER BY n DESC`).all(site.id).map(r => r.host);
  } catch (e) { hosts = []; }

  const last = list[list.length - 1];
  return {
    list: list.map(r => ({
      ...r,
      visits: cnt.get(r.vid) || 1,
      ip: ipMap.get(r.id) || '',
      time: T.fmtMD(r.start_ts, tz),
    })),
    total, limit, offset, cursor, hosts,
    nextCursor: last ? `${last.start_ts}|${last.id}` : '',
    hasMore: list.length === limit,
  };
}


function snapshotRenderable(snapEvent, opt) {
  const needBodyContent = opt && opt.needBodyContent;
  const root = snapEvent && snapEvent.data && snapEvent.data.node;
  if (!root) return false;
  let seen = 0, hasHtml = false, bodyKids = -1;
  const stack = [root];
  while (stack.length && seen < 4000) {
    const n = stack.pop();
    if (!n) continue;
    seen++;
    if (n.tagName === 'html') hasHtml = true;
    if (n.tagName === 'body') bodyKids = (n.childNodes || []).length;
    const kids = n.childNodes;
    if (kids) for (let i = kids.length - 1; i >= 0; i--) stack.push(kids[i]);
  }
  if (!hasHtml) return false;
  return needBodyContent ? bodyKids > 0 : true;
}

function pageSnapshot(db, site, pagePath) {
  const rows = db.prepare(`SELECT id, ts, data FROM recordings
    WHERE site_id=? AND path=? ORDER BY ts DESC LIMIT 5`).all(site.id, pagePath || '/');
  if (!rows.length) return null;

  const zlib = require('zlib');
  for (const row of rows) {
    if (!row.data) continue;
    let ev;
    try { ev = JSON.parse(zlib.gunzipSync(row.data).toString('utf8')); } catch (e) { continue; }
    if (!Array.isArray(ev)) continue;

    const meta = ev.find(e => e && e.type === 4);
    const snap = ev.find(e => e && e.type === 2);
    if (!meta || !snap) continue;
    if (!snapshotRenderable(snap, { needBodyContent: true })) continue;   // 残缺/空白快照跳过，找下一条

    return {
      events: [meta, snap],
      width: (meta.data && meta.data.width) || 0,
      height: (meta.data && meta.data.height) || 0,
      ts: row.ts,
      recId: row.id,
    };
  }
  return null;
}

function hasSnapshot(db, site, pagePath) {
  return !!pageSnapshot(db, site, pagePath);
}

function recordings(db, site, limit = 50) {
  const raw = db.prepare(`SELECT id, session_id, ts, path, ua, LENGTH(data) sz, data
    FROM recordings WHERE site_id=? ORDER BY ts DESC LIMIT ?`).all(site.id, Math.min(200, limit));

  const zlib = require('zlib');
  return raw.map((r, i) => {
    const out = {
      id: r.id, session_id: r.session_id, ts: r.ts, path: r.path, ua: r.ua, sz: r.sz,
      time: T.fmtMD(r.ts, site.tz_offset | 0),
      dur: null, evCount: null, scrolls: null, clicks: null, inputs: null, broken: false,
    };
    if (i < 40 && r.data) {
      try {
        const ev = JSON.parse(zlib.gunzipSync(r.data).toString('utf8'));
        out.evCount = ev.length;
        const hasMeta = ev.some(e => e && e.type === 4);
        const snapEv = ev.find(e => e && e.type === 2);
        if (!hasMeta || !snapEv || !snapshotRenderable(snapEv)) out.broken = true;
        const ts = ev.map(e => e.timestamp || 0).filter(Boolean);
        if (ts.length > 1) out.dur = Math.round((Math.max(...ts) - Math.min(...ts)) / 100) / 10;
        out.scrolls = ev.filter(e => e.type === 3 && e.data && e.data.source === 3).length;
        out.clicks = ev.filter(e => e.type === 3 && e.data && e.data.source === 2).length;
        out.inputs = ev.filter(e => e.type === 3 && e.data && e.data.source === 5).length;
      } catch (e) { out.broken = true; }
    }
    delete out.data;
    return out;
  });
}

function events(db, site, w) {
  const { from, to, tz } = w;
  const d1 = T.localDay(from, tz), d2 = T.localDay(to - 1, tz);
  const list = db.prepare(`SELECT ev name, SUM(n) n, SUM(uv) uv FROM events
    WHERE site_id=? AND day>=? AND day<=? GROUP BY 1 ORDER BY n DESC`).all(site.id, d1, d2);
  const detail = db.prepare(`SELECT ev name, path, SUM(n) n FROM events
    WHERE site_id=? AND day>=? AND day<=? GROUP BY 1,2 ORDER BY n DESC LIMIT 200`).all(site.id, d1, d2);
  return { total: list.reduce((a, r) => a + r.n, 0), list, detail };
}

function heat(db, site, w, pagePath) {
  const { from, to, tz } = w;
  const tables = T.monthsInRange(db, from, to, tz);
  const sub = T.unionOf(tables);
  const empty = { total: 0, pw: 0, ph: 0, clicks: [], scroll: [], pv: 0 };
  if (!sub) return empty;

  const F = require('./filter');
  const DW = F.detailWhere(w, 'v');
  const extraD = DW.sql.length ? ' AND ' + DW.sql.join(' AND ') : '';

  const rows = db.prepare(`SELECT x,y,pw,ph FROM ${sub} v
    WHERE v.event='click' AND v.site_id=? AND v.ts>=? AND v.ts<? AND v.path=?${extraD}
    LIMIT 5000`).all(site.id, from, to, pagePath || '/', ...DW.args);

  const withSize = rows.filter(r => r.pw);
  const pw = withSize.length ? Math.round(withSize.reduce((a, r) => a + r.pw, 0) / withSize.length) : 0;
  const ph = withSize.length ? Math.round(withSize.reduce((a, r) => a + r.ph, 0) / withSize.length) : 0;

  const sv = db.prepare(`SELECT v.scroll_max sm FROM ${sub} v
    WHERE v.event='leave' AND v.site_id=? AND v.ts>=? AND v.ts<? AND v.path=?
      AND v.scroll_max IS NOT NULL${extraD}`)
    .all(site.id, from, to, pagePath || '/', ...DW.args);
  const bands = new Array(10).fill(0);
  for (const r of sv) {
    const i = Math.min(9, Math.max(0, Math.floor((Number(r.sm) || 0) / 10)));
    bands[i]++;
  }
  const pvTotal = sv.length;
  const scroll = bands.map((n, i) => ({
    from: i * 10, to: i === 9 ? 100 : i * 10 + 10, n,
    ratio: pvTotal ? +(n / pvTotal).toFixed(4) : 0,
    reached: bands.slice(i).reduce((a, b) => a + b, 0),
  }));

  const clicks = rows.map(r => ({
    x: r.x, y: r.y, pw: r.pw, ph: r.ph,
    xr: r.pw ? +(r.x / r.pw).toFixed(4) : null,
    yr: r.ph ? +(r.y / r.ph).toFixed(4) : null,
  }));

  return { total: rows.length, pw, ph, clicks, scroll, pv: pvTotal };
}

function visitor(db, site, w, vid) {
  if (!vid) return null;
  const { from, to, tz } = w;

  const hist = db.prepare(`SELECT COUNT(*) sessions, COALESCE(SUM(pv),0) pv,
      MIN(start_ts) firstEver, MAX(end_ts) lastEver
    FROM sessions WHERE site_id=? AND vid=?`).get(site.id, vid);

  const inRange = db.prepare(`SELECT COUNT(*) sessions, COALESCE(SUM(pv),0) pv,
      MIN(start_ts) first, MAX(end_ts) last
    FROM sessions WHERE site_id=? AND vid=? AND start_ts>=? AND start_ts<?`)
    .get(site.id, vid, from, to);

  if (!hist || !hist.sessions) return null;

  const first = db.prepare(`SELECT src_name, src_category, src_term, device, os, browser,
      geo_country, geo_region, geo_city, geo_isp, lang, tz, entry_path
    FROM sessions WHERE site_id=? AND vid=? ORDER BY start_ts LIMIT 1`).get(site.id, vid);

  const visitList = db.prepare(`SELECT id, start_ts, end_ts, pv, dur, entry_path, exit_path,
      src_name, src_category, device, browser, geo_city, is_new, bounce
    FROM sessions WHERE site_id=? AND vid=? AND start_ts>=? AND start_ts<?
    ORDER BY start_ts DESC LIMIT 100`).all(site.id, vid, from, to);

  const tables = T.monthsInRange(db, from, to, tz);
  const sub = T.unionOf(tables);
  let trail = [];
  if (sub) {
    trail = db.prepare(`SELECT ts, path, src_category FROM ${sub} v
      WHERE v.event='pv' AND v.site_id=? AND v.vid=? AND v.ts>=? AND v.ts<?
      ORDER BY v.ts LIMIT 300`).all(site.id, vid, from, to)
      .map(r => ({
        time: T.fmtMD(r.ts, tz),
        path: r.path,
        src: r.src_category,
      }));
  }

  const fmtT = ts => T.fmtDT(ts, tz);
  const spanDays = (a, b) => (a && b) ? Math.max(1, Math.round((b - a) / T.DAY) + 1) : 0;

  let identity = 'ls';
  if (sub) {
    try {
      const r = db.prepare(`SELECT idm FROM ${sub} v WHERE v.site_id=? AND v.vid=? AND v.idm IS NOT NULL
        AND v.idm<>'' ORDER BY v.ts DESC LIMIT 1`).get(site.id, vid);
      if (r && r.idm) identity = r.idm;
    } catch {}
  }

  return {
    vid,
    identity,
    totalSessions: hist.sessions,
    totalPv: hist.pv,
    firstEver: fmtT(hist.firstEver),
    lastEver: fmtT(hist.lastEver),
    activeDays: spanDays(hist.firstEver, hist.lastEver),
    sessions: inRange.sessions || 0,
    pv: inRange.pv || 0,
    first: fmtT(inRange.first),
    last: fmtT(inRange.last),
    src: first ? first.src_name : '-',
    srcCategory: first ? first.src_category : '-',
    term: first ? first.src_term : '',
    device: first ? first.device : '-',
    os: first ? first.os : '-',
    browser: first ? first.browser : '-',
    country: first ? first.geo_country : '',
    region: first ? first.geo_region : '',
    city: first ? first.geo_city : '',
    isp: first ? first.geo_isp : '',
    lang: first ? first.lang : '',
    entry: first ? first.entry_path : '',
    visits: visitList.map(v => ({
      id: v.id,
      start: fmtT(v.start_ts),
      end: fmtT(v.end_ts),
      pv: v.pv,
      dur: v.dur,
      entry: v.entry_path,
      exit: v.exit_path,
      src: v.src_name,
      device: v.device,
      browser: v.browser,
      city: v.geo_city,
      isNew: !!v.is_new,
      bounce: !!v.bounce,
    })),
    trail,
  };
}

function monthReport(db, site, nowSec, months = 24) {
  const tz = site.tz_offset | 0;
  const n = Math.max(1, Math.min(36, months));
  const cur = T.localYm(nowSec, tz);

  const keys = [];
  let k = cur;
  for (let i = 0; i < n; i++) { keys.push(k); k = T.prevYm(k); }
  keys.reverse();

  const pvMap = new Map();
  for (const r of db.prepare(`SELECT substr(day,1,7) ym, SUM(pv) pv, SUM(pv_bot) bot
      FROM agg_day WHERE site_id=? AND dim='category' GROUP BY 1`).all(site.id)) {
    pvMap.set(String(r.ym).replace('-', ''), r);
  }

  const sesMap = new Map();
  const ymExpr = T.ymExpr(tz, 'start_ts');
  for (const r of db.prepare(`SELECT ${ymExpr} ym,
      COUNT(*) sessions, COUNT(DISTINCT vid) uv,
      SUM(CASE WHEN is_new=1 THEN 1 ELSE 0 END) nu
    FROM sessions WHERE site_id=? GROUP BY 1`).all(site.id)) {
    sesMap.set(String(r.ym), r);
  }

  const ipMap = new Map();
  for (const tbl of T.existingTables(db)) {
    const ym = tbl.slice(7);
    if (!keys.includes(ym)) continue;          // 只要当前窗口内的月份
    try {
      const r = db.prepare(`SELECT COUNT(DISTINCT ip_hash) n FROM ${tbl}
        WHERE site_id=? AND event='pv' AND ip_hash IS NOT NULL AND ip_hash<>''`).get(site.id);
      if (r) ipMap.set(ym, r.n);
    } catch {}
  }

  return keys.map(ym => {
    const p = pvMap.get(ym) || { pv: 0, bot: 0 };
    const s = sesMap.get(ym) || { sessions: 0, uv: 0, nu: 0 };
    return {
      ym: T.dashYm(ym),
      ip: ipMap.get(ym) || 0,
      ipExpired: !ipMap.has(ym) && (s.uv > 0),
      pv: p.pv || 0,
      pvBot: p.bot || 0,
      uv: s.uv || 0,
      newUv: s.nu || 0,
      sessions: s.sessions || 0,
    };
  });
}

module.exports = {
  channelSplit,
  windowOf, makeWindow, kpi, trend, sources, pages, audience, realtime, realtimeBoard,
  bots, aiReport, aiVsSearch,
  visits, recordings, events, heat, visitor, monthReport, isBotCat, pageSnapshot, hasSnapshot,
  prevWindow, delta, dimMetrics, dimPrevMap, refUrls,
};

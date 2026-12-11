'use strict';

const T = require('./time');

const DIMS = ['category', 'src', 'path', 'host', 'device', 'os', 'browser', 'sr', 'lang', 'country', 'region', 'city', 'isp', 'utm', 'bot'];

function dimValues(v) {
  const o = [];
  if (v.src_category) o.push(['category', v.src_category]);
  if (v.src_name) o.push(['src', v.src_name]);
  if (v.path) o.push(['path', v.path]);
  if (v.host) o.push(['host', v.host]);
  if (v.device) o.push(['device', v.device]);
  if (v.os) o.push(['os', v.os]);
  if (v.browser) o.push(['browser', v.browser]);
  if (v.sr) o.push(['sr', v.sr]);
  if (v.lang) o.push(['lang', v.lang]);
  if (v.geo_country) o.push(['country', v.geo_country]);
  if (v.geo_region) o.push(['region', v.geo_region]);
  if (v.geo_city) o.push(['city', v.geo_city]);
  if (v.geo_isp) o.push(['isp', v.geo_isp]);
  if (v.utm_source || v.utm_medium || v.utm_campaign) {
    o.push(['utm', [v.utm_source || '-', v.utm_medium || '-', v.utm_campaign || '-'].join('/')]);
  }
  /* ★ 伪造爬虫的 key 加 `FAKE:` 前缀（2026-12-03）：
     聚合表 dim='bot' 是按 src_name 累加的，而伪造的神马蜘蛛与真蜘蛛同名
     （都叫 YisouSpider(神马)）—— 不加前缀，两边会合并成一行，
     面板就没法把「29 万次伪造」从「真蜘蛛」里拆出来。
     用 ASCII 前缀而不是中文，避免编码与排序问题；面板负责翻译成人话。 */
  if (v.isBot && v.src_name) o.push(['bot', (v.botFake ? 'FAKE:' : '') + v.src_name]);
  return o;
}

/* 「全站每日汇总」那一行的重算间隔（秒）。
 *
 * 为什么是重算而不是累加：UV 是**去重计数，不可加**。
 * 同一个人今天来三次，UV 只能是 1；分三批上报各算 1 再相加就是 3。
 * 会话数和新访客数其实可加，但它们和 UV 来自同一张表同一批条件，
 * 分开维护迟早会算出「uv 比 sessions 还大」这种自相矛盾的数字，所以一起重算。
 *
 * 节流是为了不让上报把 CPU 吃满：重算一次要扫当天该站的会话（1000 条约 1ms），
 * 每批上报都扫一遍不值得，30 秒一次足够 —— 而且这行只服务趋势图，
 * 单日 KPI 仍然直接查 sessions（那边的数字必须实时且精确）。 */
const REFRESH_GAP = 30;
const lastRefresh = new Map();

function refreshDayTotal(db, siteId, day, tz, force) {
  const k = siteId + '|' + day;
  const now = Math.floor(Date.now() / 1000);
  if (!force && now - (lastRefresh.get(k) || 0) < REFRESH_GAP) return false;
  lastRefresh.set(k, now);

  const from = T.dayStartUtc(day, tz);
  const r = db.prepare(`SELECT COALESCE(SUM(pv),0) pv,
      COUNT(*) sessions,
      COALESCE(SUM(CASE WHEN is_new=1 THEN 1 ELSE 0 END),0) new_sessions,
      COUNT(DISTINCT vid) uv
    FROM sessions WHERE site_id=? AND start_ts>=? AND start_ts<?`)
    .get(siteId, from, from + T.DAY);

  db.prepare(`INSERT INTO agg_day (day, site_id, dim, key, pv, pv_bot, uv, sessions, new_sessions)
    VALUES (?,?,?,?,?,0,?,?,?)
    ON CONFLICT(day, site_id, dim, key) DO UPDATE SET
      pv=excluded.pv, uv=excluded.uv, sessions=excluded.sessions, new_sessions=excluded.new_sessions`)
    .run(day, siteId, 'all', 'all', r.pv, r.uv, r.sessions, r.new_sessions);
  return true;
}

function accumulate(db, rows, tz) {
  const dayAgg = new Map();  // `${day}|${site}|${dim}|${key}` -> [pv, pv_bot]
  const hourAgg = new Map(); // `${hour}|${site}` -> [pv, pv_bot]
  const botTotal = new Map(); // `${day}|${site}` -> pv_bot（all 行的爬虫量，可加）
  const touched = new Map();  // `${site}|${day}` -> siteId

  for (const v of rows) {
    const day = T.localDay(v.ts, tz);
    const hour = T.localHour(v.ts, tz);
    const bot = v.isBot ? 1 : 0;

    const hk = `${hour}|${v.site_id}`;
    const h = hourAgg.get(hk) || hourAgg.set(hk, [0, 0]).get(hk);
    if (bot) h[1]++; else h[0]++;

    if (!touched.has(`${v.site_id}|${day}`)) touched.set(`${v.site_id}|${day}`, v.site_id);
    if (bot) {
      const bk = `${day}|${v.site_id}`;
      botTotal.set(bk, (botTotal.get(bk) || 0) + 1);
    }

    for (const [dim, key] of dimValues(v)) {
      const k = `${day}|${v.site_id}|${dim}|${key}`;
      let e = dayAgg.get(k);
      if (!e) { e = [0, 0]; dayAgg.set(k, e); }
      if (bot) e[1]++; else e[0]++;
    }
  }

  const upDay = db.prepare(`INSERT INTO agg_day (day, site_id, dim, key, pv, pv_bot)
    VALUES (?,?,?,?,?,?)
    ON CONFLICT(day, site_id, dim, key) DO UPDATE SET pv=pv+excluded.pv, pv_bot=pv_bot+excluded.pv_bot`);
  for (const [k, [pv, bot]] of dayAgg) {
    const [day, site, dim, ...rest] = k.split('|');
    upDay.run(day, site, dim, rest.join('|'), pv, bot);
  }

  const upBot = db.prepare(`INSERT INTO agg_day (day, site_id, dim, key, pv, pv_bot, uv)
    VALUES (?,?,'all','all',0,?,0)
    ON CONFLICT(day, site_id, dim, key) DO UPDATE SET pv_bot=pv_bot+excluded.pv_bot`);
  for (const [k, n] of botTotal) {
    const [day, site] = k.split('|');
    upBot.run(day, site, n);
  }

  const upHour = db.prepare(`INSERT INTO agg_hour (hour, site_id, pv, pv_bot)
    VALUES (?,?,?,?)
    ON CONFLICT(hour, site_id) DO UPDATE SET pv=pv+excluded.pv, pv_bot=pv_bot+excluded.pv_bot`);
  for (const [k, [pv, bot]] of hourAgg) {
    const [hour, site] = k.split('|');
    upHour.run(hour, site, pv, bot);
  }

  for (const k of touched.keys()) {
    const [site, day] = k.split('|');
    refreshDayTotal(db, site, day, tz, false);
  }

  return { dayKeys: dayAgg.size, hourKeys: hourAgg.size, dayTotals: touched.size };
}

function accumulateEvents(db, rows, tz) {
  const m = new Map();
  for (const v of rows) {
    if (v.event !== 'ev' || !v.ev) continue;
    const day = T.localDay(v.ts, tz);
    const k = `${v.site_id}|${v.ev}|${v.path}|${day}`;
    const e = m.get(k) || m.set(k, { site: v.site_id, ev: v.ev, path: v.path, day, n: 0, vids: new Set() }).get(k);
    e.n++; e.vids.add(v.vid);
  }
  const st = db.prepare(`INSERT INTO events (site_id, ev, path, day, n, uv) VALUES (?,?,?,?,?,?)
    ON CONFLICT(site_id, ev, path, day) DO UPDATE SET n=n+excluded.n, uv=uv+excluded.uv`);
  for (const e of m.values()) st.run(e.site, e.ev, e.path, e.day, e.n, e.vids.size);
  return m.size;
}

module.exports = { DIMS, accumulate, accumulateEvents, dimValues, refreshDayTotal };

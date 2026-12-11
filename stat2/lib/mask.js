'use strict';

/*
 * 伪装真人流量判定（2026-12-03）
 *
 * ── 起因 ────────────────────────────────────────────────────────────────
 * laolv.org 的 /browse 三天 821 PV / 817 "UV"，一度是「页面排行」第一名。
 * 但拆开看全是同一个模子：
 *   · 817 个 UV 只用了 **13 个 UA**（Chrome 118/119/120、Firefox 120/121、
 *     Edge 119/120 —— 全是 2023~2024 的固定旧版本，加一条 Chrome 92）
 *   · 98.3% 的 lang 是 en-US（站点主流量是 zh-CN）
 *   · 96.3% 的 sr 是 1920x1080（无头浏览器默认）
 *   · **tz 全为空**（真实浏览器只要有 Intl 就有值）
 *   · 100% direct、referer 全空
 *   · 89% 只访问一个页面，站内条目一次都没点（click 事件为 0）
 *   · IP 散在 743 个 /24、54 个 A 段 —— 住宅代理池
 * 这是刷量，不是人。
 *
 * ── 为什么必须用「簇」判而不是「单条」判 ────────────────────────────────
 * 上面任何一条单独看都能在真人身上出现：英文用户、没设时区、1920x1080、
 * Chrome 120 直连，全都有可能。**只有组合与比例**才不可辩驳 ——
 * 一千个真人不可能总共只掏出 13 种 UA。所以判定单位是
 * 「同一站点、同一 (lang, sr, tz) 指纹组」而不是一行记录。
 *
 * ── 判据（全部满足才命中，宁可漏判不可误伤）────────────────────────────
 *   ① tz 为空                     —— 唯一一条硬筛子；浏览器默认会报时区
 *   ② uv >= minUv(50)             —— 样本够大才谈统计
 *   ③ uas <= maxUa(15)            —— UA 池被固定
 *   ④ uv / uas >= 8               —— 真人一人一 UA 不可能到这个倍数
 *   ⑤ 最大单页占比 >= 0.8          —— 只灌一个落地页，不进站内
 *   ⑥ desktop 占比 >= 0.95         —— 无头池基本都是桌面壳
 *   ⑦ 组内不含微信/QQ/UC/微博等内置浏览器
 *                                  —— 它们 UA 天然一致，判了必误伤
 * 再对 vid 复核：该 vid 记录数 >= 3，且 >= 80% 落在命中组内。
 * （防止误伤「一台设备偶尔也直连过一次」的真实用户）
 *
 * 判定结果只用来改 src_category='bot_masked'，明细一行不删；
 * 会话表里这些 vid 的会话会删掉（它们本来就不该在 sessions 里 ——
 * ingest 对 isBot 的 PV 根本不建会话，这些是采集时误判成 direct 才漏进来的）。
 */

const BUILTIN_RE = /MicroMessenger|QQBrowser|UCBrowser|Weibo|DingTalk|AlipayClient|baiduboxapp/i;

const DEFAULTS = {
  minUv: 50,           // 组内去重访客下限
  maxUa: 15,           // 组内 UA 种类上限
  minUvPerUa: 8,       // 去重访客 / UA 种类 下限
  minTopPathShare: 0.8,
  minDesktopShare: 0.95,
  minVidRows: 1,       // 单个 vid 至少这么多条记录才参与判定
                       /* ★ 只能是 1（2026-12-03 实测）：这批刷量是「一个 vid 只来一次」，
                          836 个 UV 对应 838 条记录 —— 门槛设 3 会把 99% 全筛掉，
                          最后只命中 1 个 vid，看着像"没刷量"，其实是判据自废。
                          精度不靠这个门槛，靠组级判据 + 下面的 80% 占比。 */
  minHitShare: 0.8,    // 该 vid 落在命中组内的记录占比下限
};

const SEP = '\u0000';

/**
 * @param {Array} rows 已过滤为 event='pv' 的明细，字段：
 *        site_id, vid, lang, sr, tz, ua, device, path
 * @param {Object} options 覆盖 DEFAULTS
 * @returns {{vids:Set<string>, groups:Array, stats:Object}}
 *          vids 是命中 vid 的 `site_id\0vid` 集合
 */
function detect(rows, options) {
  const O = { ...DEFAULTS, ...(options || {}) };
  const groups = new Map();
  const vidTotal = new Map();

  for (const r of rows) {
    const vk = r.site_id + SEP + r.vid;
    vidTotal.set(vk, (vidTotal.get(vk) || 0) + 1);
    if (String(r.tz || '') !== '') continue;   // ① 硬筛子：有时区的直接放行

    /* ★ 分组键必须带 device（2026-12-03 实测踩到）：
     *   只按 (lang, sr, tz) 分组时，laolv 的 `en-US + 1920x1080` 组冒出 3097 个 UV、
     *   桌面占比只有 0.27 —— 移动端也会上报 1920x1080，把桌面刷量池和移动真人
     *   混成了一坨，结果谁都不像刷量（UA 36 种、单页 26%），一条都判不出来。
     *   刷量池是桌面壳，真人手机是另一回事，必须拆开看。 */
    const key = [r.site_id, r.device || '', r.lang || '', r.sr || '', r.tz || ''].join(SEP);
    let g = groups.get(key);
    if (!g) {
      g = {
        site: r.site_id, device: r.device || '', lang: r.lang || '', sr: r.sr || '', tz: r.tz || '',
        vids: new Set(), uas: new Set(), vidN: new Map(),
        paths: new Map(), n: 0, desktop: 0,
      };
      groups.set(key, g);
    }
    g.vids.add(r.vid);
    g.uas.add(r.ua || '');
    g.vidN.set(r.vid, (g.vidN.get(r.vid) || 0) + 1);
    g.paths.set(r.path, (g.paths.get(r.path) || 0) + 1);
    g.n++;
    if (r.device === 'desktop') g.desktop++;
  }

  const hitGroups = [];
  const skipped = [];
  for (const g of groups.values()) {
    const uv = g.vids.size;
    const uas = g.uas.size;
    /* ★ 不要写 Math.max(...g.paths.values())：
     *   路径种类上百就会抛 Maximum call stack size exceeded，
     *   而且这个异常发生在 scan 里，会被上层当成"没有命中"，静默失败。
     *   （同一个坑 2026-12-03 在 rows.push(...) 上已经踩过一次） */
    let topPathN = 0, topPathName = '';
    for (const [p, n] of g.paths) if (n > topPathN) { topPathN = n; topPathName = p; }
    const topPath = g.n ? topPathN / g.n : 0;
    const desktopShare = g.n ? g.desktop / g.n : 0;
    const uasArr = [...g.uas];
    const builtin = uasArr.some(u => BUILTIN_RE.test(u));

    const fail = [];
    if (builtin) fail.push('内含微信/QQ/UC 等内置浏览器');
    if (uv < O.minUv) fail.push(`uv ${uv}<${O.minUv}`);
    if (uas > O.maxUa) fail.push(`UA 种类 ${uas}>${O.maxUa}`);
    if (uv < uas * O.minUvPerUa) fail.push(`uv/UA ${(uv / Math.max(1, uas)).toFixed(1)}<${O.minUvPerUa}`);
    if (topPath < O.minTopPathShare) fail.push(`单页占比 ${topPath.toFixed(2)}<${O.minTopPathShare}`);
    if (desktopShare < O.minDesktopShare) fail.push(`桌面占比 ${desktopShare.toFixed(2)}<${O.minDesktopShare}`);

    const brief = {
      site: g.site, device: g.device, lang: g.lang, sr: g.sr, tz: g.tz,
      uv, uas, rows: g.n, topPath: +topPath.toFixed(3), desktopShare: +desktopShare.toFixed(3),
      topPathName, sampleUa: uasArr.slice(0, 3),
    };
    if (fail.length) skipped.push({ ...brief, why: fail.join('；') });
    else hitGroups.push({ ...brief, g });
  }

  // vid 级复核：只标「绝大部分记录都在命中组里」的 vid
  const vids = new Set();
  let approved = 0;
  for (const hg of hitGroups) {
    for (const vid of hg.g.vids) {
      const vk = hg.site + SEP + vid;
      const total = vidTotal.get(vk) || 0;
      const inGroup = hg.g.vidN.get(vid) || 0;
      if (total < O.minVidRows) continue;
      if (inGroup / total < O.minHitShare) continue;
      vids.add(vk);
      approved++;
    }
  }

  return {
    vids,
    groups: hitGroups.map(({ g, ...rest }) => rest),
    skipped,
    stats: {
      scanned: rows.length,
      groups: groups.size,
      hitGroups: hitGroups.length,
      approvedVids: approved,
      option: O,
    },
  };
}

/** 从库里扫明细并判定。返回 detect() 的结果。 */
function scan(db, opts = {}) {
  const where = ["event='pv'", "COALESCE(tz,'')=''"];
  const args = [];
  if (opts.site) { where.push('site_id=?'); args.push(opts.site); }
  if (opts.since) { where.push('ts>=?'); args.push(opts.since); }

  const tables = opts.tables || require('./time').existingTables(db);
  const rows = [];
  for (const t of tables) {
    let list;
    try {
      list = db.prepare(`SELECT site_id, vid, lang, sr, tz, ua, device, path
        FROM "${t}" WHERE ${where.join(' AND ')}`).all(...args);
    } catch (e) {
      continue; // 月表结构差异不该让整轮失败
    }
    for (const r of list) rows.push(r);
  }
  return detect(rows, opts.options);
}

/** 把命中结果展开成 `vid -> Set(site)` 方便回写时按站分组 */
function bySite(result) {
  const m = new Map();
  for (const vk of result.vids) {
    const i = vk.indexOf(SEP);
    const site = vk.slice(0, i);
    const vid = vk.slice(i + 1);
    if (!m.has(site)) m.set(site, []);
    m.get(site).push(vid);
  }
  return m;
}

module.exports = { detect, scan, bySite, DEFAULTS, BUILTIN_RE, SEP };

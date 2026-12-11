'use strict';



const BUILTIN_RE = /MicroMessenger|QQBrowser|UCBrowser|Weibo|DingTalk|AlipayClient|baiduboxapp/i;

const DEFAULTS = {
  minUv: 50,           
  maxUa: 15,           
  minUvPerUa: 8,       
  minTopPathShare: 0.8,
  minDesktopShare: 0.95,
  minVidRows: 1,       
                       
  minHitShare: 0.8,    
};

const SEP = '\u0000';


function detect(rows, options) {
  const O = { ...DEFAULTS, ...(options || {}) };
  const groups = new Map();
  const vidTotal = new Map();

  for (const r of rows) {
    const vk = r.site_id + SEP + r.vid;
    vidTotal.set(vk, (vidTotal.get(vk) || 0) + 1);
    if (String(r.tz || '') !== '') continue;   

    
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
      continue; 
    }
    for (const r of list) rows.push(r);
  }
  return detect(rows, opts.options);
}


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

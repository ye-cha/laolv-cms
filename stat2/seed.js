'use strict';
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');

const DB = process.env.DB_FILE || path.join(__dirname, 'data', 'stats.db');
if (process.env.RESET !== '0') {
  for (const f of [DB, DB + '-wal', DB + '-shm']) {
    try { fs.rmSync(f, { force: true }); }
    catch (e) {
      console.error(`\n无法删除 ${f}：${e.code}\n`);
      console.error('原因：统计服务正占用这个数据库文件。');
      console.error('请先停掉正在运行的 node server.js，再重新执行 node seed.js。\n');
      process.exit(1);
    }
  }
}

const dbm = require('./lib/db');
const auth = require('./lib/auth');
const T = require('./lib/time');
const { ingest } = require('./lib/ingest');

const db = dbm.openDb(DB);
auth.init(db);

const now = Math.floor(Date.now() / 1000);
const TZ = 480;
const TODAY = T.localDay(now, TZ);
const DAY_START = T.dayStartUtc(TODAY, TZ);
const DAYS = Math.max(1, Math.min(400, parseInt(process.env.SEED_DAYS, 10) || 90));

const email = 'laolv@local';
let uid;
const ex = db.prepare('SELECT id FROM users WHERE email=?').get(email);
if (ex) uid = ex.id;
else {
  db.prepare('INSERT INTO users (email,pw_hash,created_at) VALUES (?,?,?)')
    .run(email, auth.hashPassword('password123'), now);
  uid = db.prepare('SELECT id FROM users WHERE email=?').get(email).id;
}

const sites = [
  { id: 'eb92d72f', name: 'liulanqi.com', domain: 'liulanqi.com', tz_offset: TZ },
  { id: 'cd4df9c5', name: '老吕网', domain: 'laolv.org', tz_offset: TZ },
];
for (const s of sites) {
  if (!db.prepare('SELECT id FROM sites WHERE id=?').get(s.id)) {
    db.prepare(`INSERT INTO sites (id,name,domain,tz_offset,retention_days,store_ip,features,record_rate,enabled,created_at)
      VALUES (?,?,?,?,90,0,'ev,heat,depth',0,1,?)`).run(s.id, s.name, s.domain, s.tz_offset, now - 86400 * 30);
  }
  if (!db.prepare('SELECT 1 FROM members WHERE site_id=? AND user_id=?').get(s.id, uid)) {
    db.prepare('INSERT INTO members (site_id,user_id,role,created_at) VALUES (?,?,?,?)').run(s.id, uid, 'owner', now);
  }
}

const SITE = sites[0];

const HOSTS = [['liulanqi.com', 70], ['www.liulanqi.com', 25], ['m.liulanqi.com', 5]];
function pickHost() {
  const r = Math.random() * 100;
  let acc = 0;
  for (const [h, w] of HOSTS) { acc += w; if (r <= acc) return h; }
  return HOSTS[0][0];
}

const UTMS = [
  { s: 'wechat', m: 'qrcode', c: 'shuang11', w: 30 },
  { s: 'wechat', m: 'article', c: 'gust-2-0', w: 22 },
  { s: 'weibo', m: 'social', c: 'shuang11', w: 14 },
  { s: 'douyin', m: 'video', c: 'launch', w: 12 },
  { s: 'newsletter', m: 'email', c: 'weekly-46', w: 10 },
  { s: 'zhihu', m: 'answer', c: 'gust-vs-chrome', w: 8 },
  { s: 'bilibili', m: 'video', c: 'launch', w: 4 },
];
function pickUtm() {
  const r = Math.random() * 100;
  let acc = 0;
  for (const u of UTMS) { acc += u.w; if (r <= acc) return u; }
  return null;
}

const PATHS = [
  { p: '/', w: 34 }, { p: '/gustwriter', w: 18 }, { p: '/download', w: 14 },
  { p: '/notes', w: 11 }, { p: '/forum', w: 9 }, { p: '/gustwriter/beta', w: 8 },
  { p: '/about', w: 6 },
];
const SRC = [
  { cat: 'ai', name: 'chatgpt', w: 22 }, { cat: 'ai', name: 'perplexity', w: 7 },
  { cat: 'ai', name: 'gemini', w: 5 }, { cat: 'ai', name: 'claude', w: 3 },
  { cat: 'ai', name: 'deepseek', w: 6 }, { cat: 'ai', name: 'doubao', w: 4 },
  { cat: 'search', name: 'baidu', term: '疾风浏览器', w: 18 },
  { cat: 'search', name: 'google', term: '', w: 6 },
  { cat: 'search', name: 'bing', term: 'gust browser', w: 4 },
  { cat: 'search', name: 'sogou', term: '浏览器下载', w: 3 },
  { cat: 'search', name: 'so', term: '疾风 下载', w: 2 },
  { cat: 'search', name: 'sm', term: '浏览器推荐', w: 2 },
  { cat: 'referral', name: 'zhihu.com', w: 8 }, { cat: 'referral', name: 'juejin.cn', w: 5 },
  { cat: 'social', name: 'wechat', w: 7 }, { cat: 'social', name: 'weibo', w: 2 },
  { cat: 'direct', name: 'direct', w: 16 },
];
const DEVICES = [
  { device: 'desktop', os: 'Windows 10/11', browser: 'Chrome 145', sr: '1920x1080', w: 46, ua: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/145.0.0.0 Safari/537.36' },
  { device: 'desktop', os: 'macOS 15.2', browser: 'Safari 18', sr: '2560x1440', w: 12, ua: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15' },
  { device: 'desktop', os: 'Windows 10/11', browser: 'Edge 157', sr: '1920x1080', w: 9, ua: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/157.0.0.0 Safari/537.36 Edg/157.0.0.0' },
  { device: 'mobile', os: 'Android 14', browser: 'Chrome 145', sr: '393x873', w: 18, ua: 'Mozilla/5.0 (Linux; Android 14; PJD110) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/145.0.0.0 Mobile Safari/537.36' },
  { device: 'mobile', os: 'iOS 18.2', browser: 'Safari 18', sr: '390x844', w: 9, ua: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1' },
  { device: 'mobile', os: 'HarmonyOS 4', browser: '微信内置 8', sr: '412x915', w: 5, ua: 'Mozilla/5.0 (Linux; Android 12; HarmonyOS) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/114.0.0.0 Mobile Safari/537.36 MicroMessenger/8.0.47' },
  { device: 'tablet', os: 'iPadOS 18.2', browser: 'Safari 18', sr: '820x1180', w: 2, ua: 'Mozilla/5.0 (iPad; CPU OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1' },
];
const CITIES = [
  { country: '中国', region: '云南', city: '西双版纳', isp: '电信', w: 12, net: '116.52.10.' },
  { country: '中国', region: '广东', city: '深圳', isp: '电信', w: 18, net: '113.108.20.' },
  { country: '中国', region: '北京', city: '北京', isp: '联通', w: 17, net: '123.125.30.' },
  { country: '中国', region: '浙江', city: '杭州', isp: '阿里云', w: 13, net: '47.96.40.' },
  { country: '中国', region: '上海', city: '上海', isp: '电信', w: 11, net: '101.226.50.' },
  { country: '中国', region: '四川', city: '成都', isp: '移动', w: 8, net: '117.139.60.' },
  { country: '中国', region: '广东', city: '广州', isp: '移动', w: 7, net: '120.196.70.' },
  { country: '中国', region: '江苏', city: '南京', isp: '电信', w: 5, net: '58.213.80.' },
  { country: '美国', region: '', city: 'San Jose', isp: 'Cloudflare', w: 5, net: '104.28.90.' },
  { country: '中国香港', region: '', city: '香港', isp: 'HKT', w: 3, net: '203.198.100.' },
];
const LANGS = [{ k: 'zh-CN', w: 78 }, { k: 'zh-TW', w: 7 }, { k: 'en-US', w: 12 }, { k: 'ja-JP', w: 3 }];

const HOUR_W = [
  0.10, 0.05, 0.03, 0.02, 0.02, 0.03, 0.06, 0.18,
  0.42, 0.72, 0.86, 0.80, 0.62, 0.58, 0.72, 0.84,
  0.88, 0.82, 0.70, 0.66, 0.84, 0.92, 0.78, 0.44,
];

function pick(arr) {
  const total = arr.reduce((a, x) => a + (x.w || 1), 0);
  let r = Math.random() * total;
  for (const x of arr) { r -= (x.w || 1); if (r <= 0) return x; }
  return arr[arr.length - 1];
}

const RETURNING = Array.from({ length: 65 }, () => crypto.randomUUID());
const ONCE = Array.from({ length: 900 }, () => crypto.randomUUID());

let seq = 0;

function hoursOfDay(dayStart, isToday) {
  const curHour = isToday ? Math.floor((now - DAY_START) / 3600) : 23;
  const hours = [];
  for (let h = 0; h <= Math.min(23, curHour); h++) hours.push(h);
  const wSum = hours.reduce((a, h) => a + HOUR_W[h], 0) || 1;
  const span = h => {
    const start = dayStart + h * 3600;
    const end = Math.min(start + 3600, isToday ? now - 30 : start + 3600);
    return { start, end: Math.max(start + 1, end) };
  };
  return { hours, wSum, span };
}

function genDay(dayOffset, opt) {
  opt = opt || {};
  const dayStart = DAY_START - dayOffset * 86400;
  const isToday = dayOffset === 0;
  const o = hoursOfDay(dayStart, isToday);
  const scale = opt.scale || 1;
  const nSessions = Math.round(Math.round(3600 * scale) / 2.8);
  let madePv = 0;

  for (const h of o.hours) {
    const share = HOUR_W[h] / o.wSum;
    const cnt = Math.max(1, Math.round(nSessions * share));
    const sp = o.span(h);

    for (let i = 0; i < cnt; i++) {
      const src = pick(SRC);
      const dv = pick(DEVICES);
      const ct = pick(CITIES);
      const lang = pick(LANGS).k;
      const vid = Math.random() < 0.4
        ? RETURNING[Math.floor(Math.random() * RETURNING.length)]
        : ONCE[Math.floor(Math.random() * ONCE.length)];

      const utmAct = Math.random() < 0.12 ? pickUtm() : null;
      const nPages = Math.min(5, 1 + Math.floor(Math.random() * 4));
      const maxSpan = Math.min(1200, sp.end - sp.start - 10);
      let t = sp.start + Math.floor(Math.random() * Math.max(1, maxSpan - 120));
      let budget = sp.end - t;

      for (let k = 0; k < nPages; k++) {
        if (t > sp.end - 5) break;
        const pg = Object.assign({}, pick(PATHS), { host: pickHost() });
        ingest(db, [{
          ts: t, vid: vid, event: 'pv', path: pg.p,
          title: pg.p === '/' ? '疾风浏览器 · 快，是因为干净' : ('页面 ' + pg.p),
          url: 'https://' + (pg.host || SITE.domain) + pg.p, host: pg.host || SITE.domain,
          dur: null, ref: '',
          src_category: k === 0 ? (utmAct ? 'campaign' : src.cat) : 'internal',
          src_name: k === 0 ? (utmAct ? utmAct.s : src.name) : 'internal',
          src_term: k === 0 ? (src.term || '') : '',
          ua: dv.ua, device: dv.device, os: dv.os, browser: dv.browser,
          lang: lang, tz: 'Asia/Shanghai', sr: dv.sr, scroll_max: null,
          ip_hash: 'h' + (seq++ % 600), ip_prefix: ct.net, ip: ct.net + (1 + (seq % 250)),
          geo_country: ct.country, geo_region: ct.region, geo_city: ct.city, geo_isp: ct.isp,
          utm_source: (k === 0 && utmAct) ? utmAct.s : '',
          utm_medium: (k === 0 && utmAct) ? utmAct.m : '',
          utm_campaign: (k === 0 && utmAct) ? utmAct.c : '',
          ev: null, x: null, y: null, pw: null, ph: null, isBot: false, idm: 'ls',
        }], SITE);
        madePv++;

        const gap = 35 + Math.floor(Math.random() * 180);
        if (gap > budget) break;
        const dwell = 8 + Math.floor(Math.random() * 200);
        if (t + dwell < sp.end) {
          ingest(db, [{
            ts: t + dwell, vid: vid, event: 'leave', path: pg.p, title: '', url: '', host: SITE.domain,
            dur: dwell, ref: '', src_category: 'internal', src_name: 'internal', src_term: '',
            ua: dv.ua, device: dv.device, os: dv.os, browser: dv.browser,
            lang: lang, tz: 'Asia/Shanghai', sr: dv.sr,
            scroll_max: pg.p === '/' ? 30 + Math.floor(Math.random() * 55) : 40 + Math.floor(Math.random() * 60),
            ip_hash: 'h' + (seq % 600), ip_prefix: ct.net, ip: ct.net + (1 + (seq % 250)),
            geo_country: ct.country, geo_region: ct.region, geo_city: ct.city, geo_isp: ct.isp,
            utm_source: '', utm_medium: '', utm_campaign: '',
            ev: null, x: null, y: null, pw: null, ph: null, isBot: false, idm: 'ls',
          }], SITE);
        }
        t += gap;
        budget -= gap;
      }
    }
  }
  return madePv;
}

const BOTS = [
  { name: 'GPTBot', cat: 'bot_ai', w: 34 }, { name: 'ClaudeBot', cat: 'bot_ai', w: 14 },
  { name: 'PerplexityBot', cat: 'bot_ai', w: 9 }, { name: 'Googlebot', cat: 'bot_search', w: 22 },
  { name: 'Baiduspider', cat: 'bot_search', w: 15 }, { name: 'bingbot', cat: 'bot_search', w: 6 },
];
function genBots(dayOffset) {
  const dayStart = DAY_START - dayOffset * 86400;
  const o = hoursOfDay(dayStart, dayOffset === 0);
  let n = 0;
  for (const h of o.hours) {
    const cnt = Math.max(0, Math.round(90 * (HOUR_W[h] / o.wSum)));
    const sp = o.span(h);
    for (let i = 0; i < cnt; i++) {
      const b = pick(BOTS);
      ingest(db, [{
        ts: sp.start + Math.floor(Math.random() * Math.max(1, sp.end - sp.start)),
        vid: 'bot' + (seq++), event: 'pv', path: pick(PATHS).p,
        title: '', url: '', host: SITE.domain, dur: null, ref: '',
        src_category: b.cat, src_name: b.name, src_term: '',
        ua: b.name + '/1.0 (+http://www.google.com/bot.html)', device: 'bot',
        os: '其他', browser: '爬虫', lang: '', tz: '', sr: '', scroll_max: null,
        ip_hash: 'b' + (i % 20), ip_prefix: '66.249.66.', ip: '',
        geo_country: '美国', geo_region: '', geo_city: '', geo_isp: 'Google',
        utm_source: '', utm_medium: '', utm_campaign: '',
        ev: null, x: null, y: null, pw: null, ph: null, isBot: true, idm: 'ls',
      }], SITE);
      n++;
    }
  }
  return n;
}

function genInteraction() {
  const o = hoursOfDay(DAY_START, true);
  const CHROME = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/145.0.0.0 Safari/537.36';

  for (const h of o.hours.slice(-8)) {
    const sp = o.span(h);
    for (let i = 0; i < 30; i++) {
      ingest(db, [{
        ts: sp.start + Math.floor(Math.random() * Math.max(1, sp.end - sp.start)),
        vid: RETURNING[Math.floor(Math.random() * RETURNING.length)], event: 'click',
        path: '/', title: '', url: '', host: SITE.domain, dur: null, ref: '',
        src_category: 'internal', src_name: 'click', src_term: '',
        ua: CHROME, device: 'desktop', os: 'Windows 10/11', browser: 'Chrome 145',
        lang: 'zh-CN', tz: 'Asia/Shanghai', sr: '1920x1080', scroll_max: null,
        ip_hash: 'c' + i, ip_prefix: '116.52.10.', ip: '116.52.10.' + (1 + (i % 250)),
        geo_country: '中国', geo_region: '云南', geo_city: '西双版纳', geo_isp: '电信',
        utm_source: '', utm_medium: '', utm_campaign: '',
        ev: null,
        x: (i % 10 < 6
          ? [180, 260, 420, 760, 1040][i % 5] + Math.floor(Math.random() * 60)
          : Math.floor(Math.random() * 1400)),
        y: (i % 10 < 6
          ? [60, 120, 380, 420, 640][i % 5] + Math.floor(Math.random() * 50)
          : Math.floor(Math.random() * 2400)),
        pw: 1440, ph: 2600, isBot: false, idm: 'ls',
      }], SITE);
    }
  }

  const EVENTS = [
    { name: '下载 Windows 版', path: '/download', w: 42 },
    { name: '下载 macOS 版', path: '/download', w: 18 },
    { name: '复制安装命令', path: '/download', w: 14 },
    { name: '立即体验', path: '/', w: 16 },
    { name: '切换到深色模式', path: '/gustwriter', w: 10 },
  ];
  for (const h of o.hours.slice(-10)) {
    const sp = o.span(h);
    for (let i = 0; i < 12; i++) {
      const e = pick(EVENTS);
      ingest(db, [{
        ts: sp.start + Math.floor(Math.random() * Math.max(1, sp.end - sp.start)),
        vid: RETURNING[Math.floor(Math.random() * RETURNING.length)], event: 'ev',
        path: e.path, title: '', url: '', host: SITE.domain, dur: null, ref: '',
        src_category: 'internal', src_name: e.name, src_term: '',
        ua: CHROME, device: 'desktop', os: 'Windows 10/11', browser: 'Chrome 145',
        lang: 'zh-CN', tz: 'Asia/Shanghai', sr: '1920x1080', scroll_max: null,
        ip_hash: 'e' + i, ip_prefix: '1.2.3.', ip: '',
        geo_country: '中国', geo_region: '云南', geo_city: '西双版纳', geo_isp: '电信',
        utm_source: '', utm_medium: '', utm_campaign: '',
        ev: e.name, x: null, y: null, pw: null, ph: null, isBot: false, idm: 'ls',
      }], SITE);
    }
  }
}

function genLive() {
  for (let i = 0; i < 3; i++) {
    const dv = pick(DEVICES), ct = pick(CITIES);
    const p = ['/', '/gustwriter', '/download'][i];
    ingest(db, [{
      ts: now - 20 - i * 45, vid: RETURNING[i], event: 'pv',
      path: p, title: '页面 ' + p, url: 'https://' + SITE.domain + p, host: SITE.domain,
      dur: null, ref: '', src_category: 'ai', src_name: 'chatgpt', src_term: '',
      ua: dv.ua, device: dv.device, os: dv.os, browser: dv.browser,
      lang: 'zh-CN', tz: 'Asia/Shanghai', sr: dv.sr, scroll_max: null,
      ip_hash: 'lv' + i, ip_prefix: '1.2.3.', ip: '',
      geo_country: ct.country, geo_region: ct.region, geo_city: ct.city, geo_isp: ct.isp,
      utm_source: '', utm_medium: '', utm_campaign: '',
      ev: null, x: null, y: null, pw: null, ph: null, isBot: false, idm: 'ls',
    }], SITE);
  }
}

function genRecordings() {
  const n = db.prepare('SELECT COUNT(*) c FROM recordings WHERE site_id=?').get(SITE.id).c;
  if (!n) {
    console.log('  提示：还没有录屏。想看回放请运行：node tools/record-demo.js ' + SITE.id);
  }
}

db.exec('BEGIN');
let totalPv = 0, totalBot = 0;
for (let off = DAYS - 1; off >= 0; off--) {
  const scale = off === 0 ? 1 : 0.75 + Math.random() * 0.3;
  totalPv += genDay(off, { scale: scale });
  totalBot += genBots(off);
}
genInteraction();
genLive();
genRecordings();
db.exec('COMMIT');

const st = {
  '今日': TODAY,
  '数据日期': db.prepare("SELECT group_concat(d, ',') v FROM (SELECT DISTINCT day d FROM agg_day ORDER BY d)").get().v,
  '总 PV': db.prepare("SELECT COALESCE(SUM(pv),0) v FROM agg_day WHERE dim='category'").get().v,
  '爬虫': db.prepare("SELECT COALESCE(SUM(pv_bot),0) v FROM agg_day WHERE dim='bot'").get().v,
  '会话': db.prepare('SELECT COUNT(*) v FROM sessions').get().v,
  'UV': db.prepare('SELECT COUNT(DISTINCT vid) v FROM sessions').get().v,
  '回头客(>1次)': db.prepare('SELECT COUNT(*) c FROM (SELECT vid FROM sessions GROUP BY vid HAVING COUNT(*)>1)').get().c,
};
console.log(`演示数据已生成（今天是 ${TODAY}，共 ${DAYS} 天）`);
for (const k of Object.keys(st)) console.log('  ' + k + ':', st[k]);

console.log('\n最近 3 天逐日 PV（环比就靠这个对比）：');
for (const r of db.prepare("SELECT day, SUM(pv) pv FROM agg_day WHERE dim='category' GROUP BY day ORDER BY day DESC LIMIT 3").all()) {
  console.log('  ' + r.day + '  ' + String(r.pv).padStart(5) + '  ' + '█'.repeat(Math.round(r.pv / 25)));
}

console.log('\n今日逐小时 PV：');
for (const r of db.prepare('SELECT hour, pv FROM agg_hour WHERE site_id=? AND hour>=? ORDER BY hour').all(SITE.id, TODAY)) {
  console.log('  ' + r.hour.slice(11) + ':00  ' + String(r.pv).padStart(4) + '  ' + '█'.repeat(Math.round(r.pv / 12)));
}

console.log('\n账号: laolv@local / password123');
console.log('站点: ' + sites.map(s => s.id + ' ' + s.domain).join(' | '));
console.log('生成 PV ' + totalPv + ' / 爬虫 ' + totalBot);
db.close();

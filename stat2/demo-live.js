'use strict';
const path = require('path');
const dbm = require('./lib/db');
const { ingest } = require('./lib/ingest');

const DB = process.env.DB_FILE || path.join(__dirname, 'data', 'stats.db');
const db = dbm.openDb(DB);
const site = process.env.SITE_ID
  ? db.prepare('SELECT * FROM sites WHERE id=?').get(process.env.SITE_ID)
  : db.prepare("SELECT * FROM sites WHERE domain<>'127.0.0.1' ORDER BY created_at DESC LIMIT 1").get();
if (!site) { console.error('没有找到站点，先跑 node seed.js'); process.exit(1); }

const now = Math.floor(Date.now() / 1000);
const sid = () => Math.random().toString(36).slice(2, 10);
const uuid = () => require('crypto').randomUUID();

const SRC = [
  { cat: 'ai', name: 'chatgpt' },
  { cat: 'search', name: 'baidu' },
  { cat: 'direct', name: 'direct' },
  { cat: 'social', name: 'wechat' },
  { cat: 'ai', name: 'perplexity' },
  { cat: 'referral', name: 'zhihu.com' },
];
const DEV = [
  { device: 'desktop', os: 'Windows 10/11', browser: 'Chrome 145', sr: '1920x1080' },
  { device: 'mobile', os: 'iOS 18', browser: 'Safari 18', sr: '393x873' },
  { device: 'desktop', os: 'macOS 15', browser: 'Edge 145', sr: '1680x1050' },
];
const CITY = [
  { region: '云南', city: '西双版纳', isp: '电信', net: '116.52.10.' },
  { region: '广东', city: '深圳', isp: '电信', net: '113.108.20.' },
  { region: '北京', city: '北京', isp: '联通', net: '123.125.30.' },
  { region: '浙江', city: '杭州', isp: '阿里云', net: '47.96.40.' },
];
const PATHS = ['/', '/download', '/gustwriter', '/about'];

const pick = a => a[Math.floor(Math.random() * a.length)];
const rows = [];

for (let i = 0; i < 6; i++) {
  const s = pick(SRC), d = pick(DEV), ct = pick(CITY);
  const p = PATHS[i % PATHS.length];
  rows.push({
    ts: now - 8 - i * 26,
    vid: uuid(), session_id: null, site_id: site.id, event: 'pv',
    path: p, title: '页面 ' + p, url: 'https://' + site.domain + p, host: site.domain,
    dur: null, ref: '', src_category: s.cat, src_name: s.name, src_term: '',
    ua: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/145.0.0.0 Safari/537.36',
    device: d.device, os: d.os, browser: d.browser,
    lang: 'zh-CN', tz: 'Asia/Shanghai', sr: d.sr, scroll_max: null,
    ip_hash: 'lv' + sid(), ip_prefix: ct.net, ip: ct.net + (1 + i),
    geo_country: '中国', geo_region: ct.region, geo_city: ct.city, geo_isp: ct.isp,
    utm_source: '', utm_medium: '', utm_campaign: '',
    ev: null, x: null, y: null, pw: null, ph: null, isBot: false, idm: 'ls',
  });
}

ingest(db, rows, site);
console.log(`已刷新 ${rows.length} 位访客的时间到此刻（站点 ${site.domain}）`);
console.log('打开「实时」页应能看到他们在线。');
db.close();

'use strict';
// 功能覆盖回归：确保「目标站有的页面与列」我们都有
// 数据来源：tools/51la-inventory.json（从 51.la DEMO 抓取）
// 这个测试的意义：以后改代码漏了某个列、某个页面，这里会直接红
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const INV = path.join(__dirname, '..', '..', 'tools', '51la-inventory.json');
const P = require('../views/panels');
const L = require('../views/layout');
const R = require('../lib/report');
const dbm = require('../lib/db');

const OUT = [];
const ok = m => OUT.push('  ✔ ' + m);

// 清单文件可能不在（干净检出时）—— 那就跳过，不误报失败
if (!fs.existsSync(INV)) {
  console.log('  ⚠ 跳过：未找到 51la-inventory.json（先跑 tools/crawl51la.js）');
  process.exit(0);
}
const inv = JSON.parse(fs.readFileSync(INV, 'utf8'));

// 目标菜单名 -> 我们的 panel key
const KEY = {
  '概况': 'overview', '实时': 'realtime', '访问明细': 'visits',
  '趋势分析': 'trend', '周月分析': 'weekmonth',
  '来路概览': 'src-overview', '来路汇总': 'src-detail', '搜索引擎': 'src-search',
  '外部链接': 'src-external', '关键词': 'src-keywords',
  '受访页面': 'content-pages', '入口页面': 'content-entry',
  '目录分析': 'content-dir', '受访域名': 'content-hosts',
  '新老访客': 'aud-vtype', '互动度': 'aud-engage',
  '系统环境': 'aud-sys', '环境详情': 'aud-env', '地域分布': 'aud-geo',
  '运营商': 'aud-isp', '访问IP': 'aud-ip',
  '渠道分析': 'utm-analysis', '渠道设置': 'utm-setup',
  '热力图': 'heatmap', '屏幕录制': 'record', '事件分析': 'events', '蜘蛛统计': 'bots',
};
const GROUP = ['概况 概况  数据日报', '流量分析', '来路分析', '内容分析',
  '吸引力分析', '访问者信息', '渠道追踪', '用户行为分析'];

// 建一个内存库造少量数据，让每个面板都能真渲染
const db = dbm.openDb(':memory:');
const { ingest } = require('../lib/ingest');
db.prepare('INSERT INTO users (id,email,pw_hash,created_at) VALUES (1,?,?,?)').run('t@x.com', 'x', 1);
db.prepare('INSERT INTO sites (id,name,domain,tz_offset,created_at) VALUES (?,?,?,?,?)')
  .run('audit001', '审计站', 'example.com', 480, 1);
const site = db.prepare("SELECT * FROM sites WHERE id='audit001'").get();
const now = Math.floor(Date.now() / 1000);
for (let i = 0; i < 30; i++) {
  ingest(db, [{
    ts: now - i * 600, vid: 'v' + (i % 6), event: 'pv', path: '/p' + (i % 3),
    title: 'T', url: 'https://example.com/p' + (i % 3), host: 'example.com',
    dur: null, ref: '',
    // 覆盖所有来源类别，否则「外部链接」等页面会渲染空态，测不出列名
    src_category: i % 6 === 0 ? 'search' : i % 7 === 0 ? 'ai'
      : i % 5 === 0 ? 'referral' : i % 4 === 0 ? 'social' : 'direct',
    src_name: i % 6 === 0 ? 'baidu' : i % 7 === 0 ? 'chatgpt'
      : i % 5 === 0 ? 'someblog.org' : i % 4 === 0 ? 'wechat' : 'direct',
    src_term: i % 3 === 0 ? '测试词' : '',
    ua: 'Mozilla/5.0 (Windows NT 10.0) Chrome/145.0', device: 'desktop',
    os: 'Windows 10/11', browser: 'Chrome 145', lang: 'zh-CN', tz: 'Asia/Shanghai',
    sr: '1920x1080', scroll_max: null, ip_hash: 'h' + i, ip_prefix: '1.2.3.', ip: '',
    geo_country: '中国', geo_region: '云南', geo_city: '勐海', geo_isp: '电信',
    utm_source: '', utm_medium: '', utm_campaign: '',
    ev: null, x: null, y: null, pw: null, ph: null, isBot: false,
  }], site);
}
// 造一条爬虫抓取，让蜘蛛统计页有数据可渲染
ingest(db, [{
  ts: now - 60, vid: 'bot1', event: 'pv', path: '/p0', title: '', url: '',
  host: 'example.com', dur: null, ref: '',
  src_category: 'bot_ai', src_name: 'GPTBot', src_term: '',
  ua: 'GPTBot/1.0', device: 'bot', os: '其他', browser: '爬虫',
  lang: '', tz: '', sr: '', scroll_max: null, ip_hash: 'b1', ip_prefix: '8.8.8.', ip: '',
  geo_country: '', geo_region: '', geo_city: '', geo_isp: '',
  utm_source: '', utm_medium: '', utm_campaign: '',
  ev: null, x: null, y: null, pw: null, ph: null, isBot: true,
}], site);

const w = R.windowOf(site, { r: '30' });

// 逐页核对
let checked = 0, partial = [];
for (const pg of inv.pages) {
  if (GROUP.includes(pg.name)) continue;
  const key = KEY[pg.name];
  assert.ok(key, `目标站页面「${pg.name}」没有对应的 panel key，说明我们漏了这个页面`);
  assert.ok(P.MAP[key], `panel「${key}」未实现`);

  const html = P.render(key, db, site, w, { r: '30' }, { role: 'owner' });
  assert.ok(html.length > 50, `${key} 渲染结果太少（${html.length}B），可能是空面板`);
  assert.ok(!/这个面板加载失败/.test(html), `${key} 渲染失败: ${html.slice(0, 120)}`);

  const th = [...html.matchAll(/<th[^>]*>([^<]*)<\/th>/g)].map(m => m[1].trim())
    .filter(t => t !== '变化值' && t !== '变化率');
  const their = (pg.th || []).map(t => t.replace(/\s+/g, ' ').trim())
    .filter(t => !/^[~]/.test(t) && t !== '变化值' && t !== '变化率');
  const miss = [];
  for (const t of their) {
    const base = t.split(/\s/)[0];
    if (!base) continue;
    if (!th.some(c => c.includes(base) || base.includes(c.replace(/\s/g, '')))) miss.push(base);
  }
  // 目标站抓下来是空的（需登录）-> 不要求列对齐
  const theirEmpty = their.length === 0 && th.length > 0;
  if (miss.length && !theirEmpty) partial.push(`${pg.name}: 缺 ${[...new Set(miss)].join(',')}`);
  checked++;
}

assert.deepStrictEqual(partial, [], '以下页面列不齐:\n    ' + partial.join('\n    '));
ok(`覆盖目标站 ${checked} 个页面，列名全部对齐`);

// 菜单完整性
const flat = L.flatPanels();
for (const pg of inv.pages) {
  if (GROUP.includes(pg.name)) continue;
  const key = KEY[pg.name];
  assert.ok(flat.includes(key), `菜单里缺少「${pg.name}」(${key})`);
}
ok(`菜单包含目标站全部 ${Object.keys(KEY).length} 项`);

// 每个面板都要有统一筛选栏（说明型页面除外）
const noFilter = [];
for (const key of flat) {
  const html = P.render(key, db, site, w, { r: '30' }, { role: 'owner' });
  if (!/ms-filters/.test(html)) noFilter.push(key);
}
// 允许没有筛选栏的：配置页、说明型页
const allow = new Set(['config', 'utm-setup', 'heatmap', 'record']);
const bad = noFilter.filter(k => !allow.has(k));
assert.deepStrictEqual(bad, [], `以下面板缺少统一筛选栏: ${bad.join(', ')}`);
ok(`统一筛选栏覆盖 ${flat.length - noFilter.length}/${flat.length} 个面板（配置/说明页除外）`);

// 环比：这些页面必须有
const needCompare = ['src-overview', 'src-detail', 'src-search', 'src-external',
  'content-pages', 'content-entry', 'content-hosts', 'trend'];
const noCmp = needCompare.filter(k => !/变化率/.test(P.render(k, db, site, w, { r: '30' }, { role: 'owner' })));
assert.deepStrictEqual(noCmp, [], `以下页面缺少环比列: ${noCmp.join(', ')}`);
ok(`环比覆盖 ${needCompare.length} 个关键页面`);

db.close();
console.log(OUT.join('\n'));
console.log(`\n全部通过: 4 组功能覆盖断言`);

'use strict';







const assert = require('assert');
const fs = require('fs');
const path = require('path');

const DB = path.join(__dirname, '..', 'data', 'srclink.test.db');
for (const f of [DB, DB + '-wal', DB + '-shm']) fs.rmSync(f, { force: true });

const dbm = require('../lib/db');
const rep = require('../lib/report');
const H = require('../views/html');
const P = require('../views/panels');
const { ingest } = require('../lib/ingest');

const db = dbm.openDb(DB);
const TZ = 480;
const SITE = { id: 'lnk00001', tz_offset: TZ, domain: 'liulanqi.com' };
db.prepare('INSERT INTO users (id,email,pw_hash,created_at) VALUES (1,?,?,?)').run('l@x.com', 'x', 1);
db.prepare('INSERT INTO sites (id,name,domain,tz_offset,created_at) VALUES (?,?,?,?,?)')
  .run(SITE.id, '浏览器站', SITE.domain, TZ, 1);

const OUT = [];
const ok = m => OUT.push('  ✔ ' + m);
const L = s => Date.parse(s + '+08:00') / 1000;

let n = 0;
function row(ts, o = {}) {
  return {
    ts, vid: o.vid || ('v' + (++n % 9)), event: 'pv',
    path: o.path || '/', title: 'T', url: 'https://liulanqi.com/', host: 'liulanqi.com',
    dur: null, ref: o.ref || '',
    src_category: o.cat || 'direct', src_name: o.name || 'direct', src_term: o.term || '',
    ua: 'Mozilla/5.0 (Windows NT 10.0) Chrome/145.0', device: 'desktop',
    os: 'Windows 10/11', browser: 'Chrome 145', lang: 'zh-CN', tz: 'Asia/Shanghai', sr: '1920x1080',
    scroll_max: null, ip_hash: 'h' + (n % 7), ip_prefix: '1.2.3.', ip: '',
    geo_country: '中国', geo_region: '云南', geo_city: '昆明', geo_isp: '电信',
    utm_source: '', utm_medium: '', utm_campaign: '',
    ev: null, x: null, y: null, pw: null, ph: null, isBot: false,
  };
}



const KW = '文件中转站';
const BAIDU_REF = 'https://www.baidu.com/s?ie=utf-8&wd=%E6%96%87%E4%BB%B6%E4%B8%AD%E8%BD%AC%E7%AB%99&rsv_bp=1';

const IM_REF = 'https://www.im286.net/thread-12345-1-1.html';
const IM_REF2 = 'https://www.im286.net/forum.php';
const IM_HOME = 'https://www.im286.net/';
const now = L('2026-11-20 18:00');
{
  const base = now - 3 * 3600;
  for (let i = 0; i < 4; i++) {
    ingest(db, [row(base + i * 60, { cat: 'search', name: 'baidu', term: KW, ref: BAIDU_REF })], SITE);
  }
  for (let i = 0; i < 2; i++) {
    ingest(db, [row(base + 600 + i * 60, { cat: 'referral', name: 'im286.net', ref: IM_REF })], SITE);
  }
  ingest(db, [row(base + 800, { cat: 'referral', name: 'im286.net', ref: IM_REF2 })], SITE);
  
  
  for (let i = 0; i < 5; i++) {
    ingest(db, [row(base + 820 + i * 10, { cat: 'referral', name: 'im286.net', ref: IM_HOME })], SITE);
  }
  
  ingest(db, [row(base + 900, { cat: 'spam', name: 'x9.72.chat', ref: 'https://x9.72.chat/' })], SITE);
  
  ingest(db, [row(base + 960, { cat: 'referral', name: 'evil.test', ref: 'javascript:alert(1)' })], SITE);
  ingest(db, [row(base + 1020, {}, {})], SITE);
  ok('造数: 百度关键词 4 次 / im286 外链 8 次(首页 5 + 帖子页 2 + 论坛页 1) / 垃圾来路 / javascript: ref / 直接访问');
}


{
  db.prepare(`INSERT INTO sessions (id,site_id,vid,start_ts,end_ts,pv,dur,entry_path,
      src_category,src_name,src_term,is_new,bounce,ip,ip_prefix,ip_hash)
      VALUES (?,?,?,?,?,?,?,?,'referral','oldblog.example.org','',1,1,'','','h1')`)
    .run('expired-s1', SITE.id, 'vx', now - 600, now - 500, 2, 40, '/');
  ok('造数: 一条明细已过期的外链会话（oldblog.example.org）');
}

const w = rep.windowOf(SITE, { range: '7' }, now);
const refs = rep.refUrls(db, SITE, w, { dim: 'src_name' });

const SRCS = rep.sources(db, SITE, w);
const kwRefs = new Map();
for (const x of SRCS.keywords) if (x.ref && !kwRefs.has(x.term)) kwRefs.set(x.term, { ref: x.ref });


{
  const im = refs.get('im286.net');
  assert.ok(im, 'im286.net 必须有一份来路');
  assert.strictEqual(im.ref, IM_REF,
    `im286 的代表来路应是那个帖子页（尽管首页来了 5 次更多），实际 ${im.ref}`);
  assert.strictEqual(im.cat, 'referral');
  assert.strictEqual(im.pages, 3, `im286.net 有 3 个不同来路页面，实际 ${im.pages}`);
  const kw = kwRefs.get(KW);
  assert.ok(kw, '关键词必须有来路');
  assert.strictEqual(kw.ref, BAIDU_REF, '关键词的来路应是访客真实点的那个结果页');
  ok('取数: 具体页面优先于站根（首页更多也不选首页）；关键词来路随 sources 一起带出');
}


{
  const withRef = P.kwCell(KW, 'baidu', kwRefs);
  assert.ok(withRef.includes(`href="${BAIDU_REF.replace(/&/g, '&amp;')}"`),
    '关键词必须直接链到访客真实来路（含参数）');
  assert.ok(withRef.includes(`>${KW}<`), '显示文本是关键词本身');

  
  const built = P.kwCell('备份 文件', 'sogou', new Map());
  assert.ok(built.includes('https://www.sogou.com/web?query=' + encodeURIComponent('备份 文件')),
    `没 ref 时应按引擎拼结果页，实际 ${built}`);
  const unknown = P.kwCell('什么引擎', 'unknown-engine', new Map());
  assert.ok(!unknown.includes('<a '), '引擎不认识且没有 ref 时退回纯文本，不画假链接');
  ok('关键词: 真实来路优先；无 ref 按引擎拼结果页（中文编码）；认不出的引擎不画链接');

  
  
  const sogouTx = 'https://www.sogou.com/tx?ie=utf-8&bddn=7003097432556110&query=' + encodeURIComponent('文件中转站') + '&sourceid=15_01_07';
  const fromTx = P.kwCell('文件中转站', 'sogou', new Map([['文件中转站', { ref: sogouTx }]]));
  assert.ok(fromTx.includes(`href="${sogouTx.replace(/&/g, '&amp;')}"`),
    `搜狗 /tx 是那条真实来路，必须原样给用户点，实际 ${fromTx}`);
  
  assert.ok(fromTx.includes('ms-link-sub'), `真实来路旁边要留"重搜"退路，实际 ${fromTx}`);
  assert.ok(fromTx.includes('https://www.sogou.com/web?query=' + encodeURIComponent('文件中转站')),
    '重搜落到搜狗的结果页');

  
  const baiduLink = 'https://www.baidu.com/link?url=7HPLHAsY7EIq2Mdk&wd=' + encodeURIComponent('文件中转站');
  assert.strictEqual(H.serpLink('baidu', '文件中转站', baiduLink),
    'https://www.baidu.com/s?wd=' + encodeURIComponent('文件中转站'),
    '百度 /link 打开是空白，必须退回结果页');
  assert.strictEqual(H.serpLink('bing', 'x', 'https://www.bing.com/ck/a?!&&p=abc'),
    'https://www.bing.com/search?q=x', 'Bing 的 /ck/a 同样要换成结果页模板');

  
  const wrongRef = P.kwCell('文件中转站', 'baidu',
    new Map([['文件中转站', { ref: 'https://www.baidu.com/s?wd=' + encodeURIComponent('别的词') }]]));
  assert.ok(wrongRef.includes('https://www.baidu.com/s?wd=' + encodeURIComponent('文件中转站')),
    `ref 不含关键词时应退回模板，实际 ${wrongRef}`);

  assert.ok(H.serpLink('baidu', '文件中转站', BAIDU_REF) === BAIDU_REF, '百度的 /s?wd= 是结果页本身，应原样使用');
  assert.strictEqual(H.serpLink('未知引擎', 'x', 'https://who.knows/redirect?to=x'), '',
    '引擎不认识、ref 又是死跳转时返回空串（调用方显示纯文本）');
  ok('关键词: 真实来路（含搜狗 /tx）原样可点；只有空白跳转(/link、/ck/a)才退回模板');
}


{
  const im = P.extCell('im286.net', refs);
  assert.ok(im.includes(`href="${IM_REF}"`), `外链必须链到对方那个具体页面，实际 ${im}`);
  assert.ok(im.includes('>im286.net<'), '显示文本仍是域名，一眼看出是哪个站');
  
  assert.ok(im.includes('/thread-12345-1-1.html'), `域名后要显示具体路径，实际 ${im}`);
  assert.ok(im.includes('3 个不同页面'), `多个来路页面时提示共几个，实际 ${im}`);

  const old = P.extCell('oldblog.example.org', refs);
  assert.ok(old.includes('href="https://oldblog.example.org/"'), '明细过期时退到站点根，不能空白');

  const notHost = P.extCell('newsletter-wechat', refs);
  assert.ok(!notHost.includes('<a '), '不是域名形态（utm_source 这类名字）不拼首页，退回纯文本');
  ok('外链: 有 ref 直达对方具体页面并标出路径；过期退站点根；非域名不瞎拼地址');
}


{
  assert.ok(!P.srcCell('x9.72.chat', refs).includes('<a '), '垃圾来路（伪造域名）不给链接');
  assert.ok(!P.srcCell('direct', refs, 'direct').includes('<a '), '直接访问没有来路页面');
  assert.ok(!P.srcCell('internal', refs, 'internal').includes('<a '), '站内翻页没有来路页面');
  assert.ok(!P.srcCell('baidu', refs, 'search').includes('<a '),
    '引擎名本身不点（点"百度"会跳到某个词的任意结果页，误导）');
  const evil = P.extCell('evil.test', refs);
  assert.ok(!/href="javascript:/i.test(evil), 'javascript: 的 ref 绝不能进 href');
  assert.ok(evil.includes('>evil.test<'), '该来源仍要显示出来（只是不可点）');
  ok('禁链: 垃圾来路/直接访问/站内/引擎名不画链接；javascript: 协议被拦');
}


{
  for (const bad of ['javascript:alert(1)', 'data:text/html,<script>', 'javascript:void(0)',
    ' //evil.com', 'ftp://a.b/c', '']) {
    assert.strictEqual(H.safeExternal(bad), '', `不该放行: ${bad}`);
  }
  assert.strictEqual(H.safeExternal('HTTPS://www.baidu.com/s?wd=x'), 'https://www.baidu.com/s?wd=x');
  assert.ok(!H.searchUrl('baidu', '  '), '没词就不给搜索地址');
  ok('白名单: 只认 http/https，javascript:/data:/ftp: 一律拒绝');
}




{
  const tokenUrl = 'https://chat-scsp.quickservice.lydaas.com/index.html?instanceId=MjIx&token=eyJhbGciOiJIUzI1NiJ9.abc&preview=1';
  assert.strictEqual(H.cleanRef(tokenUrl), 'https://chat-scsp.quickservice.lydaas.com/index.html',
    '带 token 的地址要去掉整个查询串（页面还是那个页面）');
  assert.strictEqual(H.cleanRef('https://www.im286.net/thread-1-1.html?id=8'),
    'https://www.im286.net/thread-1-1.html?id=8', '普通参数（id/翻页）必须保留');
  const cell = P.extCell('chat-scsp.quickservice.lydaas.com',
    new Map([['chat-scsp.quickservice.lydaas.com', { ref: tokenUrl }]]));
  assert.ok(!/token=|eyJhbGci/i.test(cell), `页面里不能出现凭据，实际 ${cell}`);
  assert.ok(cell.includes('/index.html'), '仍然是对方那个页面，不能退成站点根');
  
  const long = 'https://a.example.com/' + 'x'.repeat(400);
  const tip = /title="([^"]*)"/.exec(H.srcLink(long, 'a.example.com'))[1];
  assert.ok(tip.length <= 160, `title 要截到 160 以内，实际 ${tip.length}`);
  ok('凭据保护: 带 token/sig/session 的来路去掉查询串；普通参数保留；title 截断');
}


{
  const cases = [
    ['src-keywords', h => {
      assert.ok(h.includes('href="https://www.baidu.com/s?'), '关键词页必须出现可点的百度结果页');
      assert.ok(h.includes(KW), '关键词本身要显示');
    }],
    ['src-external', h => {
      assert.ok(h.includes(`href="${IM_REF}"`), '外部链接页必须链到对方那个页面');
      assert.ok(h.includes('href="https://oldblog.example.org/"'), '过期外链要退到站点根');
    }],
    ['src-detail', h => assert.ok(h.includes('im286.net'), '来路汇总要列出外链')],
    ['overview', h => assert.ok(h.includes(KW), '概况的关键词 Top 要能显示并可点')],
    ['src-overview', h => assert.ok(!h.includes('这个面板加载失败'), '来路概览要能渲染')],
    ['visits', h => assert.ok(h.includes('href="https://www.sogou.com') ||
      h.includes('href="https://www.baidu.com/'), '访问明细的来路要能点')],
  ];
  for (const [panel, check] of cases) {
    const h = P.render(panel, db, SITE, w, {}, { site: SITE });
    assert.ok(!h.includes('这个面板加载失败'), `${panel} 渲染失败: ${h.slice(0, 200)}`);
    assert.ok(!/href="javascript:/i.test(h), `${panel} 出现了 javascript: 链接`);
    check(h);
  }
  ok('渲染: 关键词/外链/来路汇总/概况/访问明细五页都正常输出可点链接');
}




{
  const spec = (html, id) => {
    const m = new RegExp(`id="${id}"[\\s\\S]{0,4000}?data-spec="([^"]*)"`).exec(html);
    assert.ok(m, `${id} 图表没渲染出来`);
    return JSON.parse(m[1].replace(/&quot;/g, '"').replace(/&amp;/g, '&'));
  };
  const h = P.render('src-external', db, SITE, w, {}, { site: SITE });
  const labels = spec(h, 'cvExtPie').labels.join(',');
  assert.ok(!/direct|baidu|人工智能/.test(labels), `外链占比里不该出现直接访问/搜索引擎，实际 ${labels}`);
  assert.ok(/im286\.net/.test(labels), `外链占比里必须有 im286.net，实际 ${labels}`);

  const hs = P.render('src-search', db, SITE, w, {}, { site: SITE });
  const sl = spec(hs, 'cvSearchPie').labels.join(',');
  assert.ok(!/direct|im286\.net/.test(sl), `搜索引擎占比里不该出现直接访问/外链，实际 ${sl}`);
  assert.ok(/baidu/.test(sl), `搜索引擎占比里必须有 baidu，实际 ${sl}`);
  ok('占比口径: 外链页/搜索页的环形图只算自己那一类（不再把 direct/百度 混进去）');
}




{
  
  const base = now - 1800;
  for (let i = 0; i < 2; i++) {
    ingest(db, [row(base + i * 30, { cat: 'search', name: 'so', term: 'PDF 合并', ref: '' })], SITE);
  }
  const w2 = rep.windowOf(SITE, { range: '7' }, now);
  const h = P.render('src-keywords', db, SITE, w2, {}, { site: SITE });
  const card = h.slice(h.indexOf('搜索词与来源引擎'));
  assert.ok(card, '关键词页要有搜索词表');
  const heads = [...card.matchAll(/<th[^>]*>([^<]*)<\/th>/g)].map(m => m[1]);
  const bi = heads.indexOf('百度');
  const si = heads.indexOf('360搜索');
  assert.ok(bi > 0 && si > 0, `关键词表要有百度/360搜索列，实际表头 ${heads.join(',')}`);
  const rowOf = term => {
    const tr = [...card.matchAll(/<tbody>([\s\S]*?)<\/tbody>/g)][0][1]
      .split('</tr>').find(x => x.includes(term));
    assert.ok(tr, `关键词表里应有「${term}」这一行`);
    return [...tr.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].map(m => m[1].trim());
  };
  assert.strictEqual(rowOf(KW)[bi], '4', `「${KW}」的百度列应是 4，实际 ${rowOf(KW)[bi]}`);
  assert.strictEqual(rowOf('PDF 合并')[si], '2',
    `「PDF 合并」的 360搜索列应认历史别名 so 的 2 次，实际 ${rowOf('PDF 合并')[si]}`);
  ok('引擎列: 归一化名（baidu）与历史别名（so）都能统计到同一列');
}

console.log(OUT.join('\n'));
console.log(`\n全部通过: ${OUT.length} 组来路链接断言`);

db.close();
for (const f of [DB, DB + '-wal', DB + '-shm']) { try { fs.rmSync(f, { force: true }); } catch {} }

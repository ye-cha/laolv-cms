'use strict';
const D = require('../../lib/db');
const R = require('../../lib/route');
const T = require('../../lib/time');
const md = require('../../lib/md');
const { esc } = md;

const N = x => (Number.isFinite(Number(x)) ? Number(x) : 0);
const P = lang => R.pre/* ── 词条信息卡（2026-12-01）──────────────────────────────────────────────
   参考 krzzjn.com 的人物/战役词条：先给一张"生卒、籍贯、职务、殉国"的信息卡，
   再读正文。读者三秒内就能定位"这是谁、做什么的、结果如何"。

   ★ 数据在 fields 表（name 前缀 fact_），见 db.factsOf()。
   ★ **为空的字段整行不渲染** —— 不摆"籍贯：—"这种占位，
     那会让"确实不知道"看起来像"我们不填"。
   ★ 顺序是固定的（不按字典序）：人物先看生卒籍贯，事件先看时间地点。
   ──────────────────────────────────────────────────────────────────── */
const FACT_ORDER = ['life', 'birth', 'death', 'home', 'role', 'rank', 'unit', 'org',
  'battle', 'time', 'place', 'force', 'result', 'died', 'founded', 'alias', 'note'];
const FACT_LABEL = {
  life: '生卒', birth: '生年', death: '卒年', home: '籍贯', role: '主要职务',
  rank: '军衔', unit: '所属部队', org: '所属', battle: '参与战役', time: '时间',
  place: '地点', force: '兵力', result: '结果', died: '殉国', founded: '成立',
  alias: '别称', note: '备注',
};

function factCard(item) {
  let f = {};
  try { f = require('../../lib/db').factsOf(item.id) || {}; } catch (e) { return ''; }
  const keys = FACT_ORDER.filter(k => f[k]);
  /* 表里可能有 FACT_ORDER 没列到的自定义键，兜底接在后面（别丢数据） */
  for (const k of Object.keys(f)) if (!FACT_ORDER.includes(k) && f[k]) keys.push(k);
  if (!keys.length) return '';
  const rows = keys.map(k => `<div class="kg-fact-r"><dt>${esc(FACT_LABEL[k] || k)}</dt><dd>${esc(f[k])}</dd></div>`).join('');
  return `<dl class="kg-fact">${rows}</dl>`;
}

fix(lang || 'zh');
const SKIN = '/theme/kangri/';

const KG_STATS = { docs: 115, wiki: 5143, topics: 55, events: 83 };
const KG_EVENTS_RAW = [
[2,'1931-09-18',1931,'九一八事变','事变'],[64,'1931-11-04',1931,'江桥抗战','战役'],
[65,'1932-01-25',1932,'哈尔滨保卫战','战役'],[19,'1932-01-28',1932,'一二八事变','事变'],
[63,'1932-03-01',1932,'伪满洲国成立','政策'],[16,'1932-09-16',1932,'平顶山惨案','其他'],
[17,'1933-01-01',1933,'长城抗战','战役'],[66,'1933-01-02',1933,'山海关抗战','战役'],
[32,'1933-02-21',1933,'热河抗战','战役'],[68,'1933-03-10',1933,'古北口战役','战役'],
[67,'1933-03-12',1933,'喜峰口战役','战役'],[69,'1933-05-26',1933,'察哈尔抗战','战役'],
[1,'1933-05-31',1933,'塘沽协定','政策'],[33,'1935-01-15',1935,'察东事件','战役'],
[61,'1935-06-27',1935,'华北事变','政策'],[29,'1935-12-09',1935,'一二九运动','其他'],
[70,'1936-11-01',1936,'绥远抗战','战役'],[34,'1936-11-13',1936,'红格尔图战役','战役'],
[35,'1936-11-20',1936,'百灵庙战役','战役'],[20,'1936-12-12',1936,'西安事变','事变'],
[3,'1937-07-07',1937,'七七事变','事变'],[71,'1937-08-08',1937,'南口战役','战役'],
[4,'1937-08-13',1937,'淞沪会战','战役'],[72,'1937-09-11',1937,'太原会战','战役'],
[5,'1937-09-25',1937,'平型关大捷','战役'],[73,'1937-10-06',1937,'娘子关战役','战役'],
[6,'1937-10-13',1937,'忻口会战','战役'],[36,'1937-10-26',1937,'四行仓库保卫战','战役'],
[7,'1937-12-01',1937,'南京保卫战','战役'],[8,'1937-12-13',1937,'南京大屠杀','其他'],
[18,'1938-01-01',1938,'徐州会战','战役'],[9,'1938-04-07',1938,'台儿庄战役','战役'],
[62,'1938-05-20',1938,'兰封会战','战役'],[10,'1938-06-09',1938,'花园口决堤','其他'],
[11,'1938-06-11',1938,'武汉会战','战役'],[45,'1938-10-01',1938,'万家岭战役','战役'],
[12,'1938-10-12',1938,'广州战役 (1938年)','战役'],[46,'1939-03-17',1939,'南昌会战','战役'],
[47,'1939-05-01',1939,'随枣会战','战役'],[13,'1939-09-14',1939,'第一次长沙会战','战役'],
[74,'1939-11-07',1939,'黄土岭战斗','战役'],[48,'1939-11-15',1939,'桂南会战','战役'],
[14,'1939-12-18',1939,'昆仑关战役','战役'],[15,'1940-03-30',1940,'汪伪国民政府成立','政策'],
[49,'1940-05-01',1940,'枣宜会战','战役'],[31,'1940-08-20',1940,'百团大战','战役'],
[21,'1941-01-06',1941,'皖南事变','事变'],[75,'1941-01-30',1941,'豫南会战','战役'],
[50,'1941-03-14',1941,'上高会战','战役'],[51,'1941-05-07',1941,'晋南会战(中条山战役)','战役'],
[76,'1941-09-07',1941,'第二次长沙会战','战役'],[22,'1941-12-07',1941,'太平洋战争爆发','国际'],
[23,'1941-12-08',1941,'香港保卫战','战役'],[24,'1941-12-24',1941,'第三次长沙会战','战役'],
[25,'1942-03-01',1942,'中国远征军入缅作战','战役'],[26,'1942-04-18',1942,'仁安羌大捷','战役'],
[52,'1942-05-15',1942,'浙赣会战','战役'],[53,'1943-05-12',1943,'鄂西会战','战役'],
[27,'1943-11-02',1943,'常德会战','战役'],[28,'1943-12-01',1943,'开罗宣言','国际'],
[37,'1944-04-17',1944,'豫湘桂会战','战役'],[44,'1944-05-11',1944,'滇西缅北反攻','战役'],
[56,'1944-05-11',1944,'腾冲战役','战役'],[54,'1944-05-17',1944,'密支那战役','战役'],
[55,'1944-05-27',1944,'长衡会战','战役'],[77,'1944-05-27',1944,'第四次长沙会战','战役'],
[57,'1944-06-04',1944,'松山战役','战役'],[58,'1944-06-06',1944,'龙陵战役','战役'],
[59,'1944-06-22',1944,'衡阳保卫战','战役'],[60,'1944-08-16',1944,'桂柳会战','战役'],
[38,'1945-02-04',1945,'雅尔塔会议','国际'],[83,'1945-04-01',1945,'桂柳反攻作战','战役'],
[82,'1945-04-09',1945,'湘西会战','战役'],[39,'1945-07-26',1945,'波茨坦公告','国际'],
[40,'1945-08-06',1945,'广岛原子弹','国际'],[41,'1945-08-08',1945,'苏军出兵中国东北','国际'],
[42,'1945-08-09',1945,'长崎原子弹','国际'],[30,'1945-08-15',1945,'日本宣布无条件投降','胜利'],
[78,'1945-09-02',1945,'日本投降签字','胜利'],[79,'1945-09-03',1945,'抗战胜利纪念','胜利'],
[80,'1945-10-25',1945,'台湾光复','胜利'],[43,'1946-05-03',1946,'东京审判','国际'],
[81,'1947-03-10',1947,'南京审判','国际'],
];
const KG_EVENTS = KG_EVENTS_RAW.map(x => ({ id: x[0], date: x[1], year: x[2], title: x[3], cat: x[4] }));
const KG_TOPICS = [
['nanjing','南京大屠杀','1937 年 12 月 · 南京','1937 年 12 月 13 日日军攻占南京后，对放下武器的中国军人与平民实施大规模屠杀、强奸、纵火与劫掠，持续六周以上。'],
['731','细菌战与七三一部队','哈尔滨平房 · 1936–1945','侵华日军第七三一部队以「防疫给水部」为掩护，在哈尔滨平房用被俘人员做人体实验，研制鼠疫、霍乱等细菌武器，并在浙江、江西等地实施细菌战。'],
['comfort','慰安妇制度','制度性性暴力','「慰安妇」是二战期间日本军队以「慰安所」为形式，系统性强迫中国、朝鲜半岛、菲律宾等地妇女提供性服务的制度。'],
['labor','强制劳工与三光暴行','强征劳工 · 万人坑 · 无人区','日军在占领区强掳平民与战俘从事矿山、军事工程等强制劳动，条件恶劣，大量劳工死于饥饿与虐待，留下多处万人坑。'],
['bombing','战时大轰炸','重庆 · 成都 · 无差别轰炸','1938 年起日军对重庆等大后方城市实施长期无差别轰炸，旨在摧毁抗战意志。'],
['yunnan','滇缅战场与驼峰航线','1942–1945 · 中国远征军','1942 年中国远征军入缅与盟军并肩作战，滇缅公路被切断后开辟驼峰航线，以极高代价维持空中补给。'],
['international','国际援助与并肩作战','苏联 · 美国 · 各国友人','中国抗战得到国际社会广泛支援：苏联援华志愿航空队、美国飞虎队与租借法案物资、各国医疗队与记者。'],
['trials','战后审判','东京 · 南京 · 沈阳 · 伯力','战后同盟国对日本战犯展开系列审判：远东国际军事法庭（东京审判）、南京审判与沈阳审判，以及苏联主持的伯力审判。'],
];

// NEVER Date.parse on timezone-less historical dates.
function histDate(s) { return String(s == null ? '' : s).trim().slice(0, 10); }
function fullDate(s) {
  const d = String(s == null ? '' : s).trim();
  const y = d.slice(0, 4), m = d.slice(5, 7), day = d.slice(8, 10);
  return /^\d{4}$/.test(y) && /^\d{2}$/.test(m) && /^\d{2}$/.test(day)
    ? `${y}年${Number(m)}月${Number(day)}日` : d;
}
/* 源站正文目录：h2/h3 逐条编 sec-N，目录项与锚点一一对应。 */
function tocFromHtml(html) {
  let i = 0;
  const items = [];
  const out = String(html || '').replace(/<h([23])([^>]*)>([\s\S]*?)<\/h\1>/gi, (all, lv, attrs, inner) => {
    const id = 'sec-' + (i++);
    items.push({ lv: Number(lv), id, text: plain(inner) });
    return `<h${lv}${attrs} id="${id}">${inner}</h${lv}>`;
  });
  const nav = items.length ? `<nav class="article-toc" aria-label="目录"><span class="toc-cap">目录</span><ul>${items.map(it => `<li${it.lv === 3 ? ' class="l3"' : ''}><a href="#${it.id}">${esc(it.text)}</a></li>`).join('')}</ul></nav>` : '';
  return { html: out, nav };
}
function histYear(s) { return String(s == null ? '' : s).trim().slice(0, 4); }
function badgeCls(c) {
  return ({ '事变': 'b-shibian', '战役': 'b-zhanyi', '政策': 'b-zhengce', '国际': 'b-guoji', '胜利': 'b-shengli' })[c] || 'b-qita';
}
function plain(s) {
  return String(s == null ? '' : s)
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/<[^>]+>/g, ' ')
    .replace(/[#>*_`~|]/g, ' ')
    .replace(/\s+/g, ' ').trim();
}
function excerpt(s, n) { return plain(s).slice(0, n || 120); }
function safeHref(u) {
  const s = String(u == null ? '' : u).trim();
  if (!s || s === '#') return '#';
  if (/^(https?:|mailto:)/i.test(s)) return s;
  if (/^\/(?!\/)/.test(s)) return s;
  if (/^[a-z][a-z0-9+.-]*:/i.test(s)) return '#';
  return s;
}
function optJson(name) {
  try { const v = JSON.parse(String(D.opt(name, '') || '')); return v; } catch (e) { return null; }
}
function navItems(zone) {
  const raw = optJson('nav.custom');
  if (!Array.isArray(raw)) return [];
  return raw.filter(x => {
    if (!x || !x.uri) return false;
    const z = x.zone == null ? 'top' : x.zone;
    return Array.isArray(z) ? z.includes(zone) : String(z) === zone;
  }).map(x => ({ href: safeHref(x.uri), label: String(x.label || x.uri), children: Array.isArray(x.children) ? x.children : null }));
}
function brandLabel() {
  return String(D.opt('site.label', '') || D.optL('site.name', 'zh') || '抗日记忆馆');
}
function siteSub() { return String(D.optL('site.subtitle', 'zh') || D.opt('site.description', '') || ''); }
function currentYear() { return String(T.nowBj ? T.nowBj() : '').slice(0, 4) || String(new Date().getFullYear()); }
function chipWeight(c) { return N(c) >= 12 ? 5 : N(c) >= 6 ? 4 : N(c) >= 3 ? 3 : N(c) >= 2 ? 2 : 1; }
/* ★ 走 `D.metaSlug()`（2026-12-05）：它保证出 ASCII，中文名字回落成 `t<id>`/`c<id>`。
   原来回落 `m.slug`（库里的原值），中文标签会把 %E9%9A%8F%E7%AC%94 放回地址栏。 */
function metaHref(lang, type, m) { return R.metaUrl(lang, type, D.metaSlug(m, lang)); }

function markHl(text, q) {
  const s = esc(text);
  const k = String(q || '').trim();
  if (!k) return s;
  try {
    const re = new RegExp(k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi');
    return s.replace(re, m => '<mark>' + m + '</mark>');
  } catch (e) { return s; }
}
function snippet(source, q) {
  const s = plain(source);
  const k = String(q || '').trim();
  if (!k) return s.slice(0, 160);
  const i = s.toLowerCase().indexOf(k.toLowerCase());
  if (i < 0) return s.slice(0, 160);
  return (i > 60 ? '…' : '') + s.slice(Math.max(0, i - 60), i + k.length + 100) + '…';
}

const ICO_CHEVRON = '<svg class="ico nav-dd-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6"></path></svg>';
const ICO_USER = '<svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="8" r="5"></circle><path d="M20 21a8 8 0 0 0-16 0"></path></svg>';

function topNavHtml(items) {
  return items.map(it => {
    const href = esc(it.href), label = esc(it.label);
    if (it.children && it.children.length) {
      const cols = it.children.map(g => `<div class="nav-mega-col"><div class="nav-mega-cap">${esc(g.label || '')}</div>`
        + (Array.isArray(g.items) ? g.items.map(c => `<a href="${esc(safeHref(c.href))}">${esc(c.label || '')}</a>`).join('') : '') + '</div>').join('');
      return `<div class="nav-dd nav-mega"><a class="nav-dd-btn" href="${href}" aria-haspopup="true" aria-expanded="false"><span>${label}</span>${ICO_CHEVRON}</a>`
        + `<div class="nav-dd-menu nav-mega-menu"${it.children.length < 3 ? ' style="min-width:228px;grid-template-columns:1fr"' : ''}>${cols}</div></div>`;
    }
    return `<a href="${href}">${label}</a>`;
  }).join('');
}
function drawerNavHtml(items) {
  return items.map(it => {
    const href = esc(it.href), label = esc(it.label);
    if (it.children && it.children.length) {
      const cols = it.children.map(g => `<div class="drawer-sub-cap2">${esc(g.label || '')}</div>`
        + (Array.isArray(g.items) ? g.items.map(c => `<a class="drawer-sub-a" href="${esc(safeHref(c.href))}">${esc(c.label || '')}</a>`).join('') : '')).join('');
      return `<div class="drawer-sub"><a class="drawer-sub-cap" href="${href}">${label}</a>${cols}</div>`;
    }
    return `<a href="${href}">${label}</a>`;
  }).join('');
}

const PAGE_SCRIPT = `<script>
(function () {
  var d = document.documentElement, b = document.getElementById('darkToggle');
  function apply(on){ d.classList.toggle('dark', on); }
  var saved = null;
  try { saved = localStorage.getItem('yecha-dark'); } catch (e) {}
  if (saved === null) { apply(window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches); }
  else { apply(saved === '1'); }
  if (b) b.addEventListener('click', function () {
    var on = d.classList.toggle('dark');
    try { localStorage.setItem('yecha-dark', on ? '1' : '0'); } catch (e) {}
  });
})();
(function () {
  var lb = document.getElementById('langBtn'), lm = document.getElementById('langMenu');
  if (!lb || !lm) return;
  function setLang(open) { lm.hidden = !open; lb.setAttribute('aria-expanded', open ? 'true' : 'false'); }
  lb.addEventListener('click', function (ev) { ev.stopPropagation(); setLang(lm.hidden); });
  document.addEventListener('click', function () { setLang(false); });
  document.addEventListener('keydown', function (ev) { if (ev.key === 'Escape') { setLang(false); } });
})();
(function () {
  var dds = Array.prototype.slice.call(document.querySelectorAll('.nav-dd'));
  if (!dds.length) return;
  function closeAll(except) {
    dds.forEach(function (dd) {
      if (dd === except) return;
      dd.classList.remove('open');
      var b = dd.querySelector('.nav-dd-btn');
      if (b) b.setAttribute('aria-expanded', 'false');
    });
  }
  dds.forEach(function (dd) {
    var btn = dd.querySelector('.nav-dd-btn');
    if (!btn || btn.tagName === 'A') return;
    btn.addEventListener('click', function (ev) {
      ev.preventDefault(); ev.stopPropagation();
      var open = dd.classList.toggle('open');
      btn.setAttribute('aria-expanded', open ? 'true' : 'false');
      closeAll(dd);
    });
  });
  document.addEventListener('click', function () { closeAll(null); });
  document.addEventListener('keydown', function (ev) { if (ev.key === 'Escape') { closeAll(null); } });
})();
(function () {
  var nt = document.getElementById('navToggle'), dr = document.getElementById('drawer'), dc = document.getElementById('drawerClose');
  if (!nt || !dr) return;
  function setDrawer(open) {
    dr.classList.toggle('open', open);
    nt.setAttribute('aria-expanded', open ? 'true' : 'false');
    document.body.style.overflow = open ? 'hidden' : '';
  }
  nt.addEventListener('click', function () { setDrawer(!dr.classList.contains('open')); });
  if (dc) { dc.addEventListener('click', function () { setDrawer(false); }); }
  document.addEventListener('keydown', function (ev) { if (ev.key === 'Escape') { setDrawer(false); } });
  window.addEventListener('resize', function () { if (window.innerWidth > 760) { setDrawer(false); } });
})();
document.addEventListener('error', function (e) {
  var t = e.target;
  if (t && t.tagName === 'IMG') {
    var s = document.createElement('span');
    s.className = 'img-miss';
    s.textContent = t.getAttribute('alt') || '图片加载失败';
    t.replaceWith(s);
  }
}, true);
(function () {
  var els = document.querySelectorAll('.yc-views');
  if (!els.length) return;
  Array.prototype.forEach.call(els, function (el) {
    var body = 'content_id=' + encodeURIComponent(el.getAttribute('data-cid') || '');
    fetch('/count', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: body }).then(function (r) { return r.json(); })
      .then(function (j) { if (j && j.ok) el.textContent = j.views; })
      .catch(function () {});
  });
})();
</script>`;

function heroHtml() {
  const s = KG_STATS;
  return `<section class="kg-hero">
  <div class="kg-hero-in">
    <p class="kg-hero-kicker">铭记历史 · 珍爱和平</p>
    <h1>抗日——不应忘却的记忆</h1>
    <p class="kg-hero-sub">从九一八到抗战胜利，十四年浴血奋战。我们以时间为经、史料为纬，把那段不能忘却的历史，留给每一个后来的人。</p>
    <div class="kg-hero-btns">
      <a class="kg-btn kg-btn-red" href="/archives">浏览大事件</a>
      <a class="kg-btn kg-btn-ghost" href="/bbs/">进入论坛</a>
    </div>
  </div>
</section>
<div class="kg-stats">
  <div class="kg-stat"><b>${s.docs}</b><span>篇史料馆藏</span></div>
  <div class="kg-stat"><b>${s.wiki}</b><span>条百科词条</span></div>
  <div class="kg-stat"><b>${s.topics}</b><span>条论坛主题</span></div>
  <div class="kg-stat"><b>${s.events}</b><span>个时间节点</span></div>
</div>`;
}

function sidebarHtml(lang) {
  /* 源站默认侧栏块：search / cats / latest / tags（没有博主卡与归档卡）。 */
  /* 源站侧栏用 ye_metas.count（库里有同名重复项，取 count 最大的那条），不重算关系数。 */
  const cats = (() => {
    try {
      const raw = D.open().prepare('SELECT id,name,slug,"order",count FROM metas WHERE type=?').all('category');
      const byName = new Map();
      for (const m of raw) {
        const old = byName.get(m.name);
        if (!old || N(m.count) > N(old.count)) byName.set(m.name, m);
      }
      return [...byName.values()].sort((a, b) => N(a.order) - N(b.order) || N(a.id) - N(b.id))
        .map(m => ({ ...m, cnt: N(m.count) }));
    } catch (e) { return []; }
  })();
  const tags = (() => { try { return D.tags(lang, 40) || []; } catch (e) { return []; } })();
  const latest = (() => { try { return D.latest(lang, 8) || []; } catch (e) { return []; } })();
  return `<div class="side-box">
  <h4>搜索</h4>
  <form class="side-search" method="get" action="/search" role="search">
    <input type="search" name="q" placeholder="搜索文章…" aria-label="站内搜索">
    <button type="submit">搜</button>
  </form>
</div>
<div class="side-box">
  <h4><a href="${esc(P(lang) + '/category/')}">文章分类</a></h4>
  <ul class="side-list">${cats.map(c => `<li><a class="side-cat" href="${esc(metaHref(lang, 'category', c))}"><span>${esc(D.metaName(c, lang))}</span><span>${N(c.cnt)}</span></a></li>`).join('')}</ul>
</div>
<div class="side-box">
  <h4>最新文章</h4>
  <ul class="side-list">${latest.map(r => `<li><a href="${esc(R.postUrl(lang, r.slug))}">${esc(excerpt(r.title, 30))}<span class="d">${esc(fullDate(r.published_at))}</span></a></li>`).join('')}</ul>
</div>
${tags.length ? `<div class="side-box">
  <h4><a href="${esc(P(lang) + '/tag/')}">标签</a></h4>
  <ul class="side-list side-tags">${tags.map(t => `<li><a class="tw tw${chipWeight(t.cnt)}" href="${esc(metaHref(lang, 'tag', t))}">${esc(D.metaName(t, lang))}</a></li>`).join('')}</ul>
</div>` : ''}`;
}

function shell(lang, mainHtml, opts) {
  opts = opts || {};
  const noSide = !!opts.noSide;
  const top = navItems('top'), foot = navItems('foot');
  const accent = String(D.opt('theme.accent', '') || '').trim();
  const accentStyle = /^#[0-9a-fA-F]{3,8}$/.test(accent) ? `<style>:root{--accent:${accent}}</style>` : '';
  const sub = siteSub();
  const label = brandLabel();
  const footerDesc = String(D.opt('site.footer', '') || '').trim()
    || '本站史料内容均标注出处，欢迎考证与补充。若有错漏，请在论坛反馈或投稿修正。以时间为经，以史料为纬，铭记历史，珍爱和平。';
  /* 源站页脚链接来自 Nav::list('foot') + 固定项，顺序逐条对齐（不是 nav.custom 的子集）。 */
  const FOOT_LINKS = [
    ['/', '首页'], ['/downloads', '下载'], ['/store', '应用市场'], ['/docs', '文档'],
    ['/bbs/', '社区'], ['/category/', '分类'], ['/tag/', '标签'], ['/search', '搜索'],
    ['/chrono', '抗战编年'], ['/topic', '专题馆'], ['/dict', '名词词典'], ['/archives', '抗战大事件'],
    ['/victory.html', '纪念'], ['/bbs/', '论坛'], ['/about-editorial.html', '编审说明'],
  ];
  const footLinks = FOOT_LINKS.map(([href, label], i) => `${i > 0 ? ' · ' : ''}<a href="${href}">${esc(label)}</a>`).join('');
  const header = `<header class="site-header">
  <div class="wrap">
    <a class="brand" href="/" title="${esc(label)}" aria-label="${esc(label)}">
      <img class="brand-logo" src="${SKIN}logo.svg" alt="${esc(label)}">
      <span class="brand-word">${esc(label)}</span>
    </a>
    <nav class="nav" aria-label="主导航">${topNavHtml(top)}</nav>
    <div class="hd-tools">
      <button type="button" class="icon-btn dark-toggle" id="darkToggle" aria-label="深色模式" title="深色模式">
        <span class="ico-moon"><svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M20.985 12.486a9 9 0 1 1-9.473-9.472c.405-.022.617.46.402.803a6 6 0 0 0 8.268 8.268c.344-.215.825-.004.803.401"/></svg></span>
        <span class="ico-sun" hidden><svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="4"></circle><path d="M12 2v2"></path><path d="M12 20v2"></path><path d="m4.93 4.93 1.41 1.41"></path><path d="m17.66 17.66 1.41 1.41"></path><path d="M2 12h2"></path><path d="M20 12h2"></path><path d="m6.34 17.66-1.41 1.41"></path><path d="m19.07 4.93-1.41 1.41"></path></svg></span>
      </button>
      <a class="btn-login" href="/login">${ICO_USER}登录</a>
      <a class="kg-register" href="/register">注册</a>
      <button type="button" class="icon-btn nav-toggle" id="navToggle" aria-label="菜单" aria-expanded="false">
        <svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 5h16"></path><path d="M4 12h16"></path><path d="M4 19h16"></path></svg>
      </button>
    </div>
  </div>
  <div class="drawer" id="drawer">
    <div class="drawer-in">
      <button type="button" class="drawer-close" id="drawerClose" aria-label="Close">
        <svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M18 6 6 18"></path><path d="m6 6 12 12"></path></svg>
      </button>
      <nav class="drawer-nav">${drawerNavHtml(top)}</nav>
      <div class="drawer-group">
        <div class="drawer-cap">账号</div>
        <div class="drawer-langs"><a href="/login">登录</a><a href="/register">注册</a></div>
      </div>
    </div>
  </div>
</header>`;
  const footer = `<footer class="site-footer"><p class="kg-footer-desc">${esc(footerDesc)}</p><div class="wrap">
  <span>${footLinks}</span>
  <span>© ${currentYear()} ${esc(label)}</span>
</div></footer>`;
  /* ★ 只输出内容容器（2026-11-30）：页头/页脚由平台壳 L.page() 统一渲染，
     这里不再自造 .site-header / .site-footer —— 否则同一个站两套页头，
     点一次链接就换一套，读者会以为跳站了。
     header/footer/PAGE_SCRIPT 仍在上面定义（文章页视图还用到它们的片段），
     但不进本函数的返回值。 */
  return [opts.preLayout || '', `<div class="layout${noSide ? ' no-side' : ''}${opts.tocRail ? ' toc-rail' : ''}">`,
    `<main class="main">${mainHtml}</main>`, `<aside class="side">${noSide ? '' : (opts.side || '')}</aside>`,
    '</div>'].join('\n');
}

function pagerHtml(lang, base, page, pages, urlFor) {
  const p = N(page) || 1, n = N(pages) || 1;
  if (n <= 1) return '';
  const u = urlFor || (k => R.pageUrl(lang, base, k));
  return `<div class="pager">${p > 1 ? `<a href="${esc(u(p - 1))}">上一页</a>` : ''}<span>${p} / ${n}</span>${p < n ? `<a href="${esc(u(p + 1))}">下一页</a>` : ''}</div>`;
}

function postItem(langOrCtx, r, cats) {
  const isCtx = !!(langOrCtx && typeof langOrCtx === 'object');
  const lang = isCtx ? (langOrCtx.lang || 'zh') : langOrCtx;
  const row = isCtx ? (langOrCtx.item || langOrCtx.post || r || {}) : (r || {});
  const list = Array.isArray(cats) ? cats : (isCtx ? (langOrCtx.cats || []) : []);
  const cat = list.length ? list[0] : null;
  const href = R.postUrl(lang, row.slug);
  const src = String(row.excerpt || '') !== '' ? row.excerpt : row.content;
  const html = `<article class="post-item">
  <h2><a href="${esc(href)}">${esc(row.title)}</a></h2>
  <p class="post-excerpt">${esc(excerpt(src, 120))}</p>
  <div class="post-meta">
    <span>${esc(histDate(row.published_at || row.created_at))}</span>
    <span>阅读${N(row.views)}</span>
    ${cat ? `<a class="cat" href="${esc(metaHref(lang, 'category', cat))}">${esc(D.metaName(cat, lang))}</a>` : ''}
    <a class="readmore" href="${esc(href)}">阅读全文</a>
  </div>
</article>`;
  return isCtx ? { body: shell(lang, html, { side: sidebarHtml(lang) }), title: String(row.title || ''), noSide: true } : html;
}

function listPartial(lang, o) {
  const posts = Array.isArray(o.posts) ? o.posts : [];
  const home = !!o.home;
  const items = posts.map(r => {
    let m = { cats: [] };
    try { m = D.metasOf(r.id, lang) || m; } catch (e) { /* 无分类也要出条目 */ }
    return postItem(lang, r, m.cats);
  }).join('');
  const head = home
    ? `<div class="page-head"><h2 class="ph-h2">最新史料</h2></div>`
    : `<div class="page-head"><h1>${esc(o.page_title || '')}</h1>${o.sub ? `<span class="sub">${esc(o.sub)}</span>` : ''}</div>`;
  return head + (items
    ? `<div class="post-list">${items}</div>` + pagerHtml(lang, o.pager_base || P(lang) + '/', o.page, o.total_pages, o.urlFor)
    : `<div class="empty">${esc(o.empty || '暂无内容')}</div>`);
}

function homeSections(lang, posts) {
  const evs = KG_EVENTS.slice(0, 6).map(e => `<a class="kg-ev" href="${esc(R.postUrl(lang, String(e.id)))}">
      <span class="kg-ev-y">${e.year}</span>
      <span class="kg-ev-d">${esc(e.date)}</span>
      <span class="kg-ev-t">${esc(e.title)}</span>
      <span class="kg-badge ${badgeCls(e.cat)}">${esc(e.cat)}</span>
      <span class="kg-ev-arrow">→</span>
    </a>`).join('');
  const cards = posts.slice(0, 3).map(r => {
    let m = { cats: [] };
    try { m = D.metasOf(r.id, lang) || m; } catch (e) { /* 无分类也要出卡片 */ }
    const cat = m.cats && m.cats.length ? D.metaName(m.cats[0], lang) : '抗战史料';
    return `<article class="kg-card">
      <span class="kg-card-tag">${esc(cat)}</span>
      <h3><a href="${esc(R.postUrl(lang, r.slug))}">${esc(r.title)}</a></h3>
      <p>${esc(excerpt(r.excerpt || r.content, 100))}</p>
      <span class="kg-card-src">出处：抗战记忆馆整理</span>
    </article>`;
  }).join('');
  return `<section class="kg-sec">
  <div class="kg-sec-head">
    <div><h2>抗战大事件</h2><p>沿着时间，重走那段艰苦卓绝的岁月，${KG_EVENTS.length} 个关键节点已收录</p></div>
    <div class="kg-sec-links"><a href="/archives">查看全部大事件 →</a><a href="/category/%E6%88%98%E5%BD%B9%E6%88%98%E6%96%97/">查看抗战战役 →</a></div>
  </div>
  <div class="kg-events">${evs}</div>
</section>
<section class="kg-sec">
  <div class="kg-sec-head">
    <div><h2>史料精选</h2><p>每一条都标注出处，欢迎考证与补充</p></div>
    <div class="kg-sec-links"><a href="/category/">浏览全部分类 →</a></div>
  </div>
  <div class="kg-cards">${cards}</div>
</section>`;
}

function home(ctx) {
  const lang = ctx.lang || 'zh', page = N(ctx.page) || 1;
  const d = D.listPosts(lang, page);
  const isFirst = page === 1;
  const main = (isFirst ? homeSections(lang, d.rows) : '')
    + listPartial(lang, {
      posts: d.rows, home: isFirst, page, total_pages: d.pages,
      pager_base: P(lang) + '/', empty: '暂无史料',
    });
  return {
    body: shell(lang, main, { noSide: true, preLayout: isFirst ? heroHtml() : '' }),
    title: isFirst ? '' : '文章 · ' + page,
    desc: siteSub(),
    canonical: ctx.origin + (isFirst ? P(lang) + '/' : P(lang) + '/page/' + page),
    noSide: true,
  };
}

function pagePartial(lang, item, html) {
  let metas = { tags: [] };
  try { metas = D.metasOf(item.id, lang) || metas; } catch (e) { /* 无标签 */ }
  const upd = String(item.updated_at || item.published_at || item.created_at || '');
  return `<article class="article page">
  <div class="kicker"><a href="${esc(P(lang) + '/pages')}">返回页面列表</a></div>
  <h1 class="article-title">${esc(item.title)}</h1>
  <div class="article-meta"><span>更新于${esc(histDate(upd))}</span></div>
  <div class="article-content">${html}</div>
  ${metas.tags && metas.tags.length ? `<div class="article-tags"><span class="tags-label">标签</span>${metas.tags.map(t => `<span class="tag"><a href="${esc(metaHref(lang, 'tag', t))}">${esc(D.metaName(t, lang))}</a></span>`).join('')}</div>` : ''}
</article>`;
}

function single(ctx) {
  const lang = ctx.lang || 'zh', item = ctx.item;
  const toc = tocFromHtml(md.render(String(item.content || '')));
  const html = toc.html;
  let metas = { cats: [], tags: [] };
  try { metas = D.metasOf(item.id, lang) || metas; } catch (e) { /* 无分类 */ }
  const cats = metas.cats || [], tags = metas.tags || [];
  const kicker = cats.length ? `<div class="kicker">${cats.map(c => `<a style="color:var(--accent)" href="${esc(metaHref(lang, 'category', c))}">${esc(D.metaName(c, lang))}</a>`).join('')}</div>` : '';
  /* 与源站同口径：按 published_at + id 决序取相邻篇，不用库里的通用 adjacentOf。 */
  const adj = (() => {
    try {
      const db = D.open();
      const base = "FROM contents WHERE type='post' AND status='publish' AND deleted_at IS NULL";
      const pub = String(item.published_at || item.created_at || '');
      const one = (sql, ...args) => db.prepare(sql).get(...args);
      const next = one(`SELECT id,title,slug ${base} AND published_at=? AND id<? ORDER BY id DESC LIMIT 1`, pub, item.id)
        || one(`SELECT id,title,slug ${base} AND published_at<? ORDER BY published_at DESC,id DESC LIMIT 1`, pub);
      const prev = one(`SELECT id,title,slug ${base} AND published_at=? AND id>? ORDER BY id ASC LIMIT 1`, pub, item.id)
        || one(`SELECT id,title,slug ${base} AND published_at>? ORDER BY published_at ASC,id ASC LIMIT 1`, pub);
      return { prev, next };
    } catch (e) { return {}; }
  })();
  const navItem = (x, dir) => x ? `<a href="${esc(R.postUrl(lang, x.slug))}"><b>${dir === 'prev' ? '← 上一篇' : '下一篇 →'}</b>${esc(x.title)}</a>` : '<span></span>';
  const logged = !!ctx.me;
  const readerBar = logged
    ? `<form class="inline" method="post" action="/user/favorite">
        <input type="hidden" name="content_id" value="${N(item.id)}">
        <input type="hidden" name="redirect" value="${esc(R.postUrl(lang, item.slug))}">
        <button class="btn btn-sm fav-btn ${ctx.fav ? 'on' : ''}" type="submit">${ctx.fav ? '已收藏' : '收藏'}</button>
      </form>
      <span class="hint">选中正文可划线与加注</span><span class="hint">在段落旁发段评</span>`
    : `<a class="btn btn-sm" href="/login?redirect=${encodeURIComponent(R.postUrl(lang, item.slug))}">登录后可收藏 / 划线笔记 / 段评</a>`;
  const bodyLen = plain(item.content).length;
  const dictHint = bodyLen < 100 ? `<div class="kg-dict-hint">本词条为简释。同类词条按门类收在<a href="/dict">抗战名词词典</a>，完整叙述见<a href="/chrono">抗战编年</a>与<a href="/topic">专题馆</a>。</div>` : '';
  const wiki = String(item.content || '').includes('/static/img/wiki/');
  const upd = String(item.updated_at || '');
  const source = `<div class="kg-source">
    <div class="kg-source-t">资料来源</div>
    <ul>
      <li>正文：据公开出版的抗战史著作与史料汇编整理</li>
      ${wiki ? '<li>图片：中文维基百科（各图具体出处见图片下方标注）</li>' : ''}
      <li>条目性质：面向公众的普及性整理，<a href="/about-editorial.html">详见编审说明</a></li>
      ${upd && upd !== '0000-00-00 00:00:00' ? `<li>最后校订：${esc(histDate(upd))}</li>` : ''}
    </ul>
  </div>`;
  const fixHint = `<div class="kg-fix-hint">
    <div class="kg-fix-hint-t">发现本条有误？</div>
    <p>史料难免疏漏。欢迎指出错字、年代、人名或出处问题——我们会核对后更新，并在页面上标注校订时间。</p>
    <div class="kg-fix-hint-a"><a class="kg-btn" href="/bbs/">到论坛提交更正</a><span class="kg-fix-meta">也可以直接联系编者</span></div>
  </div>`;
  const isPage = String(item.type || '') === 'page';
  const main = isPage ? pagePartial(lang, item, html) : `<article class="article" data-cid="${N(item.id)}">
  ${kicker}
  <h1 class="article-title">${esc(item.title)}</h1>
  <div class="article-meta">
    <span>${esc(fullDate(item.published_at || item.created_at))}</span>
    <span>阅读 <i class="yc-views" data-cid="${N(item.id)}" style="font-style:normal">${N(item.views)}</i></span>
  </div>
  ${factCard(item)}
  ${item.excerpt ? `<p style="color:var(--muted)">${esc(item.excerpt)}</p>` : ''}
  <div class="article-content" id="articleBody">${html}</div>
  ${tags.length ? `<div class="article-tags"><span class="tags-label">标签：</span>${tags.map(t => `<span class="tag"><a href="${esc(metaHref(lang, 'tag', t))}">${esc(D.metaName(t, lang))}</a></span>`).join('')}</div>` : ''}
  <nav class="adjacent">${navItem(adj.prev, 'prev')}${navItem(adj.next, 'next')}</nav>
  <div class="reader-bar">${readerBar}</div>
  ${dictHint}
  ${source}
  ${fixHint}
</article>
<script>window.__READER={cid:${N(item.id)},logged:${logged ? 'true' : 'false'},csrf:'',t:{mt:'划线',tip:'选颜色',add:'+注',noteTip:'添加批注',prompt:'写一条批注：',saved:'已保存'}};</script>
<script src="${SKIN}reader.js"></script>`;
  return {
    body: shell(lang, main, { side: toc.nav + sidebarHtml(lang), tocRail: true }),
    title: item.title,
    desc: excerpt(item.excerpt || item.content, 120),
    canonical: ctx.origin + R.postUrl(lang, item.slug),
    noSide: true,
  };
}

function metaList(ctx) {
  const lang = ctx.lang || 'zh', meta = ctx.meta, type = ctx.type || 'category', page = N(ctx.page) || 1;
  const name = D.metaName(meta, lang);
  const d = D.listByMeta(meta.id, lang, page);
  const base = R.metaUrl(lang, type, D.metaSlug(meta, lang));
  const main = listPartial(lang, { posts: d.rows, page_title: name, sub: d.total + ' 篇史料', page, total_pages: d.pages, pager_base: base });
  return { body: shell(lang, main, { side: sidebarHtml(lang) }), title: name, desc: name, canonical: ctx.origin + base, noSide: true };
}

function metaIndexPartial(lang, type, items) {
  const chip = items.map(it => {
    const c = N(it.cnt || it.count);
    return `<a class="meta-chip tw tw${chipWeight(c)}" href="${esc(metaHref(lang, type, it))}"><span class="mi-name">${esc(D.metaName(it, lang) || it.name || '')}</span><span class="mi-count">${c}</span></a>`;
  }).join('');
  return `<div class="page-head"><h1>${type === 'tag' ? '标签' : '分类'}</h1><span class="sub">${items.length} 个${type === 'tag' ? '标签' : '分类'}</span></div>
  <p class="idx-hint">按数量排列；点击任一条查看该${type === 'tag' ? '标签' : '分类'}下的史料。</p>
  ${chip ? `<div class="meta-index">${chip}</div>` : '<div class="c-empty">暂无内容</div>'}`;
}
function metaIndex(ctx) {
  const lang = ctx.lang || 'zh', type = ctx.type === 'tag' ? 'tag' : 'category';
  let raw = [];
  try { raw = type === 'tag' ? (D.allTags(lang) || []) : (D.categories(lang) || []); } catch (e) { raw = []; }
  const items = raw.filter(x => N(x.cnt) > 0).sort((a, b) => N(b.cnt) - N(a.cnt));
  const title = type === 'tag' ? '标签' : '分类';
  const base = P(lang) + (type === 'tag' ? '/tag/' : '/category/');
  return { body: shell(lang, metaIndexPartial(lang, type, items), { side: sidebarHtml(lang) }), title, canonical: ctx.origin + base, noSide: true };
}

function evRow(lang, e) {
  return `<a class="kg-ev" href="${esc(R.postUrl(lang, String(e.id)))}">
      <span class="kg-ev-y">${e.year}</span>
      <span class="kg-ev-d">${esc(e.date)}</span>
      <span class="kg-ev-t">${esc(e.title)}</span>
      <span class="kg-badge ${badgeCls(e.cat)}">${esc(e.cat)}</span>
      <span class="kg-ev-arrow">→</span>
    </a>`;
}
function archivesPartial(lang, months) {
  const byYear = new Map(), cats = new Map();
  for (const e of KG_EVENTS) {
    if (!byYear.has(e.year)) byYear.set(e.year, []);
    byYear.get(e.year).push(e);
    cats.set(e.cat, (cats.get(e.cat) || 0) + 1);
  }
  const years = [...byYear.keys()].sort((a, b) => a - b);
  const blocks = years.map(y => `<section class="kg-year">
  <div class="kg-year-h">${y} 年 <small>（${byYear.get(y).length} 件）</small></div>
  <div class="kg-events">${byYear.get(y).map(e => evRow(lang, e)).join('')}</div>
</section>`).join('');
  return `<div class="page-head">
  <h1>抗战大事件</h1>
  <span class="sub">从 1931 年九一八事变到 1945 年抗战胜利，共收录 ${KG_EVENTS.length} 个关键节点</span>
</div>
<p class="kg-arch-note">点击任意节点可查看详细介绍与史料出处。日期为史实时点，按年份分组排列。</p>
<div class="kg-filters"><span class="on">全部 ${KG_EVENTS.length}</span>${[...cats.entries()].map(x => `<span>${esc(x[0])} ${x[1]}</span>`).join('')}</div>
${blocks}
<section class="kg-sec">
  <div class="kg-sec-head"><div><h2>按年月浏览全部内容</h2><p>依文章发布日期归档（含尚无考据日期的条目）</p></div></div>
  <ul class="side-list" style="margin:14px 0;">${months.map(mm => `<li><a href="${esc(P(lang) + '/archives/' + N(mm.y) + '/' + N(mm.m) + '/')}">${N(mm.y)} 年 ${N(mm.m)} 月（${N(mm.n)}）</a></li>`).join('')}</ul>
</section>`;
}
function archivesOverview(ctx) {
  const lang = ctx.lang || 'zh';
  const months = (() => { try { return D.archiveMonths() || []; } catch (e) { return []; } })();
  return { body: shell(lang, archivesPartial(lang, months), { noSide: true }), title: '抗战大事件', desc: '从九一八到抗战胜利的关键节点', canonical: ctx.origin + P(lang) + '/archives', noSide: true };
}
function archivesList(ctx) {
  const lang = ctx.lang || 'zh', year = N(ctx.year), month = N(ctx.month), page = N(ctx.page) || 1;
  const d = D.listByArchive(year, month, lang, page);
  const base = P(lang) + '/archives/' + year + '/' + String(month).padStart(2, '0');
  const title = year + ' 年 ' + month + ' 月';
  const main = listPartial(lang, { posts: d.rows, page_title: title, sub: d.total + ' 篇史料', page, total_pages: d.pages, pager_base: base + '/' });
  return { body: shell(lang, main, { noSide: true }), title, canonical: ctx.origin + base, noSide: true };
}

function searchPartial(lang, q, d) {
  const hasQ = String(q || '').trim().length > 0;
  const form = `<form class="search-page-form" method="get" action="${esc(P(lang) + '/search')}">
  <input type="search" name="q" value="${esc(q || '')}" placeholder="搜索史料关键词" autofocus>
  <button type="submit">搜索</button>
</form>`;
  if (!hasQ) return `<div class="page-head"><h1>检索</h1><span class="sub">按标题与正文搜索站内史料</span></div>${form}<div class="uc-empty">输入关键词开始检索</div>`;
  const rows = d.rows.map(r => {
    let cats = [];
    try { cats = (D.metasOf(r.id, lang).cats) || []; } catch (e) { /* 忽略 */ }
    const cat = cats.length ? cats[0] : null;
    const src = String(r.excerpt || '') !== '' ? r.excerpt : r.content;
    return `<article class="post-item">
      <h2><a href="${esc(R.postUrl(lang, r.slug))}">${markHl(r.title, q)}</a></h2>
      <p class="post-excerpt">${markHl(snippet(src, q), q)}</p>
      <div class="post-meta">
        <span>${esc(histDate(r.published_at))}</span><span>阅读${N(r.views)}</span>
        ${cat ? `<a class="cat" href="${esc(metaHref(lang, 'category', cat))}">${esc(D.metaName(cat, lang))}</a>` : ''}
        <a class="readmore" href="${esc(R.postUrl(lang, r.slug))}">阅读全文</a>
      </div>
    </article>`;
  }).join('');
  const base = P(lang) + '/search?q=' + encodeURIComponent(q || '');
  return `<div class="page-head"><h1>检索</h1><span class="sub">按标题与正文搜索站内史料</span></div>${form}
  <p class="hint" style="margin:6px 0 14px;">“${esc(q)}” 找到 ${d.total || 0} 条史料</p>
  ${rows ? `<div class="post-list" id="viewText">${rows}</div>` : `<div class="uc-empty">没有找到与“${esc(q)}”相关的史料</div>`}
  ${pagerHtml(lang, base, d.page, d.pages, k => base + (k > 1 ? '&page=' + k : ''))}`;
}
function search(ctx) {
  const lang = ctx.lang || 'zh', q = ctx.q || '', page = N(ctx.page) || 1;
  const d = D.search(q, lang, page);
  return { body: shell(lang, searchPartial(lang, q, d), { side: sidebarHtml(lang) }), title: '检索', desc: '站内史料检索', canonical: ctx.origin + P(lang) + '/search', noSide: true, noindex: true };
}

function pagesList(ctx) {
  const lang = ctx.lang || 'zh';
  let rows = [];
  try { rows = D.open().prepare("SELECT id,title,slug,excerpt,published_at FROM contents WHERE status='publish' AND deleted_at IS NULL AND type='page' ORDER BY \"order\", id").all() || []; } catch (e) { rows = []; }
  const items = rows.map(r => `<article class="post-item">
    <h2><a href="${esc(R.postUrl(lang, r.slug))}">${esc(r.title)}</a></h2>
    <p class="post-excerpt">${esc(excerpt(r.excerpt || r.description || '', 140))}</p>
    <div class="post-meta"><span>${esc(histDate(r.published_at).slice(0, 10))}</span><a class="readmore" href="${esc(R.postUrl(lang, r.slug))}">阅读</a></div>
  </article>`).join('');
  const main = `<div class="page-head"><h1>独立页面</h1><span class="sub">${rows.length} 个页面</span></div>${items ? `<div class="post-list" id="viewPages">${items}</div>` : '<div class="uc-empty">暂无页面</div>'}`;
  return { body: shell(lang, main, { side: sidebarHtml(lang) }), title: '独立页面', noSide: true };
}

function linksPage(ctx) {
  const lang = ctx.lang || 'zh';
  let list = [];
  try { const raw = D.opt('links.json', ''); if (raw) list = JSON.parse(raw) || []; } catch (e) { list = []; }
  const items = list.filter(x => x && x.url).map(x => `<article class="post-item"><h2><a href="${esc(safeHref(x.url))}" target="_blank" rel="noopener">${esc(x.name || x.url)}</a></h2></article>`).join('');
  const main = `<div class="page-head"><h1>友链</h1><span class="sub">${list.length} 个站点</span></div>${items ? `<div class="post-list">${items}</div>` : '<div class="uc-empty">还没有添加友链</div>'}`;
  return { body: shell(lang, main, { side: sidebarHtml(lang) }), title: '友链', noSide: true };
}

function notFound(ctx) {
  const lang = ctx.lang || 'zh';
  const main = `<div class="empty" style="padding:80px 0;">
  <h1 style="font-size:64px;margin:0;color:var(--line);">404</h1>
  <p>这个页面不存在 <a href="/">返回首页</a></p>
</div>`;
  return { body: shell(lang, main, { noSide: true }), title: '404', noSide: true, noindex: true };
}

function sitemapPage(ctx) {
  const lang = ctx.lang || 'zh';
  const months = (() => { try { return D.archiveMonths() || []; } catch (e) { return []; } })();
  const byYear = new Map();
  for (const m of months) {
    const y = N(m.y), mo = N(m.m);
    if (!y || !mo) continue;
    if (!byYear.has(y)) byYear.set(y, []);
    byYear.get(y).push({ m: mo, n: N(m.n) });
  }
  const years = [...byYear.keys()].sort((a, b) => b - a);
  const main = `<div class="page-head"><h1>站点地图</h1><span class="sub">按年月浏览全部史料</span></div>
  <ul class="side-list">${years.map(y => `<li><b>${y} 年</b>${byYear.get(y).sort((a, b) => a.m - b.m).map(x => `<a class="side-cat" href="${esc(P(lang) + '/archives/' + y + '/' + x.m + '/')}"><span>${x.m} 月</span><span>${x.n}</span></a>`).join('')}</li>`).join('')}</ul>`;
  return { body: shell(lang, main, { noSide: true }), title: '站点地图', canonical: ctx.origin + P(lang) + '/sitemap', noSide: true };
}

/* 以下为源主题 partial 的模板函数（当前路由未暴露，保留 DOM 以便后续接线）。 */
function chronoPartial(o) {
  const mode = o.mode === 'year' ? 'year' : 'overview';
  const names = ['', '一月', '二月', '三月', '四月', '五月', '六月', '七月', '八月', '九月', '十月', '十一月', '十二月'];
  if (mode === 'overview') {
    const years = Array.isArray(o.years) ? o.years : [];
    const byYear = o.by_year || {};
    return `<div class="page-head"><h1>${esc(o.page_title || '抗战编年')}</h1><span class="sub">${esc(o.year_span || '')} · 共 ${N(o.total)} 条史料</span></div>
<p class="kg-chrono-lead">按年份排列的全部史料。年份取自条目正文中的史实时间，<strong>没有可靠年份的条目不进这条时间轴</strong>——宁缺勿滥。只想看关键节点？<a href="/archives">看抗战大事件（83 个里程碑）→</a></p>
<nav class="kg-chrono-nav" aria-label="年份导航">${years.map(r => `<a href="/chrono/${N(r.y)}">${N(r.y)}<span class="n">${N(r.n)}</span></a>`).join('')}</nav>
${years.map(r => `<section class="kg-chrono-y"><div class="kg-chrono-yh"><h2>${N(r.y)} 年</h2><span class="cnt">${N(r.n)} 条</span>${N(r.n) > 3 ? `<a class="more" href="/chrono/${N(r.y)}">查看全部 →</a>` : ''}</div>
<ul class="kg-chrono-list">${(byYear[N(r.y)] || []).map(p => `<li>${N(p.pub_m) >= 1 && N(p.pub_m) <= 12 ? `<span class="m">${N(p.pub_m)}月</span>` : ''}<a href="${esc(R.postUrl(o.lang || 'zh', p.slug))}">${esc(p.title)}</a></li>`).join('')}</ul></section>`).join('')}`;
  }
  const byMonth = o.by_month || {};
  return `<nav class="kg-chrono-crumb" aria-label="面包屑"><a href="/chrono">抗战编年</a> <span>/</span> <strong>${N(o.year)} 年</strong></nav>
${Object.keys(byMonth).map(m => `<section class="kg-chrono-m"><h2>${N(m) === 0 ? '月份不详' : names[N(m)] || ''}<span class="cnt">${byMonth[m].length} 条</span></h2>
<ul class="kg-chrono-list">${byMonth[m].map(p => `<li><a href="${esc(R.postUrl(o.lang || 'zh', p.slug))}">${esc(p.title)}</a>${p.cat_name ? `<a class="cat" href="${esc(metaHref(o.lang || 'zh', 'category', p.cat))}">${esc(p.cat_name)}</a>` : ''}${p.excerpt ? `<span class="ex">${esc(excerpt(p.excerpt, 52))}</span>` : ''}</li>`).join('')}</ul></section>`).join('')}
<nav class="kg-chrono-pn" aria-label="年份切换">${o.prev_year ? `<a class="prev" href="/chrono/${N(o.prev_year)}">← ${N(o.prev_year)} 年</a>` : '<span></span>'}<a class="all" href="/chrono">全部年份</a>${o.next_year ? `<a class="next" href="/chrono/${N(o.next_year)}">${N(o.next_year)} 年 →</a>` : '<span></span>'}</nav>`;
}
function dictPartial(o) {
  const lang = o.lang || 'zh';
  if (o.mode === 'index') {
    const groups = Array.isArray(o.groups) ? o.groups : [];
    return `<div class="page-head"><h1>${esc(o.title || '')}</h1><span class="sub">${groups.length} 个门类 · ${N(o.total)} 条</span></div>
<p class="kg-chrono-lead">这里收的是站内篇幅最短的一类条目——只够交代「是什么、在哪、属于哪一类」。它们单独成篇读不出什么，并列在一起却能看出轮廓。</p>
<div class="kg-topic-grid">${groups.map(g => `<a class="kg-topic-card" href="/dict/${esc(g.slug)}"><div class="h">${esc(g.name)}</div><div class="s">${N(g.count)} 条</div></a>`).join('')}</div>
<div class="kg-dict-note">本词典条目多为简释，仅交代基本属性，不作展开。需要完整叙述的条目，请看<a href="/chrono">抗战编年</a>或<a href="/topic">专题馆</a>。</div>`;
  }
  const items = Array.isArray(o.items) ? o.items : [];
  const byChar = new Map();
  for (const it of items) {
    const ch = String(it.title || '').slice(0, 1);
    if (!byChar.has(ch)) byChar.set(ch, []);
    byChar.get(ch).push(it);
  }
  const pages = N(o.pages) || 1, page = N(o.page) || 1;
  return `<div class="page-head"><h1>${esc(o.title || '')}</h1><span class="sub">${N(o.count)} 条${pages > 1 ? ` · 第 ${page}/${pages} 页` : ''}</span></div>
<nav class="kg-dict-nav"><a href="/dict" class="back">← 全部门类</a>${(o.siblings || []).map(s => `<a href="/dict/${esc(s.slug)}">${esc(s.name)}</a>`).join('')}</nav>
${byChar.size ? `${byChar.size > 6 ? `<div class="kg-dict-idx"><span class="lb">首字</span>${[...byChar.keys()].map(ch => `<a href="#c-${esc(ch)}">${esc(ch)}</a>`).join('')}</div>` : ''}
${[...byChar.entries()].map(x => `<section class="kg-dict-sec" id="c-${esc(x[0])}"><h2 class="kg-dict-ch">${esc(x[0])}<span class="cnt">${x[1].length}</span></h2><dl class="kg-dict-list">${x[1].map(it => `<dt><a href="${esc(R.postUrl(lang, it.slug))}">${esc(it.title)}</a></dt><dd>${esc(it.gloss || '')}</dd>`).join('')}</dl></section>`).join('')}
${pages > 1 ? `<nav class="kg-dict-page">${page > 1 ? `<a href="/dict/${esc(o.slug || '')}${page - 1 > 1 ? '?p=' + (page - 1) : ''}">← 上一页</a>` : ''}<span>第 ${page} / ${pages} 页</span>${page < pages ? `<a href="/dict/${esc(o.slug || '')}?p=${page + 1}">下一页 →</a>` : ''}</nav>` : ''}` : `<div class="empty">${page > 1 ? `本页超出范围，<a href="/dict/${esc(o.slug || '')}">回到第 1 页</a>` : '本门类暂无条目。'}</div>`}
<div class="kg-dict-note">本页条目均为简释。发现错漏请在<a href="/bbs/">论坛</a>指出，注明依据。</div>`;
}
function peoplePartial(o) {
  const lang = o.lang || 'zh';
  const byDecade = o.by_decade || {};
  const rows = o.rows || [];
  return `<div class="page-head"><h1>${esc(o.page_title || '人物名录')}</h1><span class="sub">共 ${N(o.total)} 位</span></div>
<p class="kg-chrono-lead">本站收录的抗战相关人物：将领、士兵、政治人物、医护人员、记者与后方工作者。按生年分组；<strong>生年不详的列在最后</strong>——不猜。点开任何一位，都能看到条目出处。</p>
${rows.length ? Object.keys(byDecade).map(dec => `<section class="kg-chrono-m"><h2>${N(dec) === 0 ? '生年不详' : dec + ' 年代'}<span class="cnt">${byDecade[dec].length} 位</span></h2><div class="kg-people-grid">${byDecade[dec].map(p => `<a class="kg-person" href="${esc(R.postUrl(lang, p.slug))}"><span class="nm">${esc(p.title)}</span>${N(p.pub_y) >= 1830 && N(p.pub_y) <= 1949 ? `<span class="yr">${N(p.pub_y)}</span>` : ''}</a>`).join('')}</div></section>`).join('') : '<div class="empty">暂无人物条目。</div>'}
<nav class="kg-topic-nav"><div class="t">继续浏览</div><div class="ls"><a href="/chrono">抗战编年</a><a href="/topic">专题馆</a><a href="/category/%E4%BA%BA%E7%89%A9/">人物分类页</a><a href="/search">检索</a></div></nav>`;
}
function todayPartial(o) {
  const lang = o.lang || 'zh';
  const dayRows = o.day_rows || [], monthRows = o.month_rows || [], months = o.months || [];
  const label = o.is_today ? '史上的今天' : `${N(o.m)} 月 ${N(o.d)} 日`;
  return `<nav class="kg-chrono-crumb" aria-label="面包屑"><a href="/chrono">抗战编年</a> <span>/</span> <strong>${esc(label)}</strong></nav>
<div class="kg-today-head"><div class="d">${esc(o.is_today ? o.date_label || label : label)}</div><h1>${esc(label)}</h1></div>
${dayRows.length ? `<ul class="kg-chrono-list kg-today-list">${dayRows.map(p => `<li><span class="m">${N(p.pub_y)}</span><a href="${esc(R.postUrl(lang, p.slug))}">${esc(p.title)}</a>${p.excerpt ? `<span class="ex">${esc(excerpt(p.excerpt, 72))}</span>` : ''}</li>`).join('')}</ul>` : monthRows.length ? '<p class="kg-chrono-lead">这一天<strong>暂无确切日期</strong>的史料。下面是本月可考的条目——抗战史料多只能精确到月，我们不拿相邻日期充数。</p>' : '<p class="kg-chrono-lead">这一天与这个月都暂无确切日期的史料。可以从下面的月份进入，或<a href="/chrono">按年份浏览全部编年</a>。</p>'}
${!dayRows.length && monthRows.length ? `<h2 class="kg-today-mh">${esc(o.month_name || '')} · 全部史料 <span class="cnt">${monthRows.length} 条</span></h2><ul class="kg-chrono-list">${monthRows.map(p => `<li><span class="m">${N(p.pub_y)}${N(histDate(p.published_at).slice(5, 7)) > 1 ? '.' + N(histDate(p.published_at).slice(5, 7)) : ''}</span><a href="${esc(R.postUrl(lang, p.slug))}">${esc(p.title)}</a>${p.excerpt ? `<span class="ex">${esc(excerpt(p.excerpt, 60))}</span>` : ''}</li>`).join('')}</ul>` : ''}
${months.length ? `<nav class="kg-topic-nav" aria-label="按月浏览"><div class="t">有确切日期的史料分布</div><div class="ls">${months.map(r => `<a href="/today/${N(r.m)}-1">${N(r.m)} 月<span class="n">${N(r.n)}</span></a>`).join('')}<a href="/chrono" class="all">完整编年 →</a></div></nav>` : ''}`;
}
function topicPartial(o) {
  const lang = o.lang || 'zh';
  if (o.mode === 'index') {
    const topics = o.topics || KG_TOPICS.map(t => ({ slug: t[0], title: t[1], sub: t[2], lead: t[3], count: 0 }));
    return `<div class="page-head"><h1>${esc(o.page_title || '专题馆')}</h1><span class="sub">${Object.keys(topics).length} 个专题</span></div>
<p class="kg-chrono-lead">时间轴之外的第二条路：按主题聚合。每个专题把散落在各年份的史料串成一条线——事件经过、施害与受害、证据与追责。</p>
<div class="kg-topic-grid">${Object.keys(topics).map(k => { const t = topics[k]; return `<a class="kg-topic-card" href="/topic/${esc(k)}"><div class="h">${esc(t.title)}</div>${t.sub ? `<div class="s">${esc(t.sub)}</div>` : ''}${t.lead ? `<div class="l">${esc(excerpt(t.lead, 76))}</div>` : ''}<div class="n">${N(t.count)} 条史料 →</div></a>`; }).join('')}</div>`;
  }
  const items = Array.isArray(o.items) ? o.items : [];
  return `<nav class="kg-chrono-crumb" aria-label="面包屑"><a href="/topic">专题馆</a> <span>/</span> <strong>${esc(o.page_title || '')}</strong></nav>
<div class="kg-topic-head"><h1>${esc(o.page_title || '')}</h1>${o.sub ? `<div class="kg-topic-sub">${esc(o.sub)}</div>` : ''}</div>
${o.lead ? `<div class="kg-topic-lead">${esc(o.lead)}</div>` : ''}
<div class="kg-topic-meta"><span>相关史料 <strong>${N(o.total)}</strong> 条</span>${o.kw && o.kw.length ? `<span class="kw">关键词：${esc(o.kw.slice(0, 6).join(' · '))}</span>` : ''}</div>
${items.length ? `<ul class="kg-chrono-list kg-topic-items">${items.map(p => `<li>${N(p.pub_y) >= 1830 && N(p.pub_y) <= 1949 ? `<span class="m">${N(p.pub_y)}</span>` : ''}<a href="${esc(R.postUrl(lang, p.slug))}">${esc(p.title)}</a>${p.excerpt ? `<span class="ex">${esc(excerpt(p.excerpt, 60))}</span>` : ''}</li>`).join('')}</ul>` : '<div class="empty">本专题暂无条目。</div>'}
${o.all_topics && Object.keys(o.all_topics).length ? `<nav class="kg-topic-nav" aria-label="其他专题"><div class="t">其他专题</div><div class="ls">${Object.keys(o.all_topics).filter(k => k !== o.slug).map(k => `<a href="/topic/${esc(k)}">${esc(o.all_topics[k].title)}</a>`).join('')}<a href="/topic" class="all">全部专题 →</a></div></nav>` : ''}`;
}
function commentsPartial(o) {
  const list = Array.isArray(o.comments) ? o.comments : [];
  const segs = Array.isArray(o.segments) ? o.segments : [];
  const kids = new Map();
  for (const c of list) {
    const pid = N(c.parent_id);
    if (!kids.has(pid)) kids.set(pid, []);
    kids.get(pid).push(c);
  }
  const hue = s => { let h = 0; for (const ch of String(s || '')) h = (h * 31 + ch.charCodeAt(0)) % 360; return h; };
  const mention = s => esc(s).replace(/(^|[\s,，。！？!?（）()])@([A-Za-z0-9_\u4e00-\u9fa5]{1,40})/g, '$1<span class="mention">@$2</span>');
  const item = (c, depth) => `<div class="c-thread" style="${depth > 0 ? 'padding-left:' + Math.min(depth, 4) * 26 + 'px;' : ''}"><div class="c-item"><span class="avatar" style="background:hsl(${hue(c.author_name)},32%,92%);color:hsl(${hue(c.author_name)},45%,30%);">${esc(String(c.author_name || '').slice(0, 1))}</span><div class="c-body"><div class="c-who"><b>${esc(c.author_name)}</b><time>${esc(histDate(c.created_at))}</time></div><div class="c-text">${mention(c.body || '')}</div></div></div>${(kids.get(N(c.id)) || []).map(x => item(x, depth + 1)).join('')}</div>`;
  return `<div class="comments-area">
<section class="comments" id="segments"><h3 class="comments-title">段落评论<span class="count">${segs.length} 条</span></h3>${segs.length ? segs.map(s => `<div class="c-item"><span class="avatar" style="background:hsl(${hue(s.author_name)},32%,92%);color:hsl(${hue(s.author_name)},45%,30%);">${esc(String(s.author_name || '').slice(0, 1))}</span><div class="c-body"><div class="c-who"><b>${esc(s.author_name)}</b><time>${esc(histDate(s.created_at))}</time></div>${s.anchor_quote ? `<div class="anchor-quote">“${esc(s.anchor_quote)}”</div>` : ''}<div class="c-text">${mention(s.body || '')}</div></div></div>`).join('') : '<div class="c-empty">暂无段评</div>'}</section>
<section class="comments" id="comments"><h3 class="comments-title">评论<span class="count">${list.length} 条</span></h3>${list.length ? (kids.get(0) || []).map(c => item(c, 0)).join('') : '<div class="c-empty">暂无评论</div>'}</section>
</div>`;
}

module.exports = {
  shell, sidebarHtml, home, single, postItem,
  metaList, metaIndex,
  archivesOverview, archivesList,
  search, pagesList, linksPage, notFound, sitemapPage,
};

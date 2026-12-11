/* mini-stats v2 后台交互
   规矩：面板内容由服务端渲染，前端只做三件事——取片段、画图、处理点击。
   切面板只发 1 个请求，不算数据、不拼表格。 */
(function () {
'use strict';

var B = window.MS_BOOT || {};
var S = {
  site: B.siteId,
  domain: B.domain || '',
  baseUrl: B.baseUrl || '',   // 站点完整地址（含协议端口），拼页面链接与热区底图用
  range: B.range || 'today',
  active: B.active || 'overview',
  from: null, to: null,
  share: new URLSearchParams(location.search).get('share') || '',
  // 访问明细自己的筛选态。vtype/city/vid/ip/term/nospam 对应页面上那两行输入框
  /* ★★ 初值从 URL 读回来（2026-12-10，顺手修的老坑）：
     服务端已经按 URL 上的参数渲染对了，但前端 S.visit 原来是**全空**的。
     于是用户筛了条件之后，点「下一页」/「查询」，panelUrl() 拼出来的 URL
     里一个条件都没有 —— 表现是"筛了域名，翻一页又变回全部"。
     分页状态（cursor/page/stack）故意不读：那套要靠点击过程累积，
     从 URL 硬造一个半截栈只会让「上一页」跳错位置。 */
  visit: (function () {
    var u = new URLSearchParams(location.search);
    var g = function (k) { return u.get(k) || ''; };
    return {
      path: g('path'), cat: g('cat'), device: g('device'), vtype: g('vtype'),
      city: g('city'), vid: g('vid'), ip: g('ip'), term: g('term'), host: g('host'),
      nospam: u.get('nospam') === '0' ? '0' : '1',
      offset: 0, limit: 50, cursor: '', page: 1, stack: [],
    };
  })(),
  page: { limit: 15, offset: 0 },   // 所有列表页共用（访问明细另有自己的 50 条/页）
  filter: {},        // 统一筛选栏的当前值
  metric: {},        // 各指标标签页的当前选择
  geo: 'region',     // 地域分布的展开方式
  win: 5,            // 实时页时间窗口（分钟）
  hmode: 'click',    // 热区模式：click / scroll
  cmp: false,        // 趋势图是否对比上期
  months: '12',      // 周月分析跨度
  heatBase: true,    // 热区底图：真实页面 / 纯网格
};
var MS = window.MS = {};

// ───────── 工具 ─────────
function fmt(n) {
  var v = Number(n);
  return isFinite(v) ? v.toLocaleString('zh-CN') : '-';
}
function esc(s) {
  return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;')
    .replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}
function fmtDur(sec) {
  var s = Math.max(0, Math.round(Number(sec) || 0));
  if (s < 60) return s + ' 秒';
  if (s < 3600) return Math.floor(s / 60) + ' 分 ' + (s % 60) + ' 秒';
  return Math.floor(s / 3600) + ' 时 ' + Math.floor((s % 3600) / 60) + ' 分';
}

// ───────── rrweb 播放器（按需加载，只给回放用） ─────────
var _playerP = null;
function ensurePlayer() {
  if (window.rrwebPlayer) return Promise.resolve(true);
  if (_playerP) return _playerP;
  _playerP = new Promise(function (resolve) {
    var css = document.createElement('link');
    css.rel = 'stylesheet';
    css.href = '/rrweb-player.css';
    document.head.appendChild(css);
    var js = document.createElement('script');
    js.src = '/rrweb-player.min.js';
    js.async = true;
    js.onload = function () { resolve(!!window.rrwebPlayer); };
    js.onerror = function () { resolve(false); };
    document.head.appendChild(js);
  });
  return _playerP;
}

// ───────── 热力图渲染 ─────────
/**
 * 底图 + 热区叠加。
 * 关键点：点击坐标是 pageX/pageY（整页坐标），所以 SVG 用 viewBox="0 0 pw ph"，
 * 坐标直接写页面坐标即可，缩放交给 CSS transform —— 换分辨率也不会错位。
 */
/**
 * 热力图渲染
 *
 * 底图有三级来源，按可靠性从高到低：
 *   1. DOM 快照（rrweb fullSnapshot）—— 访客当时那个页面，坐标天然对齐，不请求客户服务器
 *   2. 实时 iframe —— 页面没改版时可用，但纵向比例可能不同；已禁用脚本与鼠标事件
 *   3. 纯坐标网格 —— 前两者都没有
 *
 * 对齐规则（这是关键）：点击坐标是 pageX/pageY（整页坐标），
 * 所以底图必须按"整页"呈现，SVG 用 viewBox="0 0 pw ph" 直接使用页面坐标。
 * 滚动永远只发生在 .ms-heat-stage 上，底图和 SVG 在同一个容器里一起动 —— 不会错位。
 */
function paintHeat() {
  var box = document.getElementById('heatData');
  var stage = document.getElementById('heatStage');
  if (!box || !stage) return;
  var d;
  try { d = JSON.parse(box.textContent); } catch (e) { return; }

  var pw = d.pw || 1440, ph = d.ph || 2200;
  var fit = document.getElementById('heatFit');
  var frame = document.getElementById('heatFrame');
  var svg = document.getElementById('heatSvg');
  if (!fit || !svg) return;

  // 适应宽度，但不放大（放大只会把低分辨率页面拉糊）
  var avail = Math.max(320, stage.clientWidth - 22);
  var scale = Math.min(1, avail / pw);
  fit.style.width = Math.round(pw * scale) + 'px';
  fit.style.height = Math.round(ph * scale) + 'px';
  fit.style.overflow = 'hidden';

  var showBase = S.heatBase !== false;
  // 底面画布（快照渲染在这里，尺寸 = 页面真实尺寸，再整体缩放）
  // 只有真的用快照当底图时才显示它：走 iframe 模式时这个容器是空的，
  // 留着 block 会在 iframe 上面盖一层空 div，虽然看不见但会挡住点击排查。
  var canvas0 = document.getElementById('heatSnap');
  if (canvas0) {
    canvas0.style.width = pw + 'px';
    canvas0.style.height = ph + 'px';
    canvas0.style.transform = 'scale(' + scale + ')';
    canvas0.style.display = (showBase && S.heatBaseMode === 'snapshot') ? 'block' : 'none';
  }
  // 有快照时，实时 iframe 永远不显示（它只是备用底图）
  if (frame) {
    frame.style.width = pw + 'px';
    frame.style.height = ph + 'px';
    frame.style.transform = 'scale(' + scale + ')';
    // 这里只控制显示，绝不在这里填真实地址：
    // 首屏 S.heatBaseMode 还没定（undefined）就会走到 else 分支，
    // 一填就把客户站点拉起来加载了 —— 那正是"底图空白还卡住整页"的来源。
    // 真正要显示备用底图时，由下面的底图来源判断 / fallbackToIframe 负责填 src。
    // mode='none' 表示确认底图用不了，必须藏掉，不能又被这里显示回来。
    if (!showBase || S.heatBaseMode === 'snapshot' || S.heatBaseMode === 'none') frame.style.display = 'none';
    else if (frame.getAttribute('src') !== 'about:blank') frame.style.display = 'block';
  }
  // mode='none' 时（站点拒绝被嵌入、底图拿不到）也要保留坐标网格，否则底下是一片白
  stage.classList.toggle('ms-heat-grid-bg', !showBase || S.heatBaseMode === 'none');

  // ── 用相对坐标系画（0~1000）──
  // 为什么不用像素坐标：底图可能来自快照（访客当时 1707 宽），
  // 热区可能来自另一次访问（1440 宽）。用像素就会错开，
  // 用 0~1 的相对位置再乘 1000，两张图就永远对得上。
  var U = 1000;
  svg.setAttribute('viewBox', '0 0 ' + U + ' ' + U);
  svg.setAttribute('preserveAspectRatio', 'none');
  var parts = [];
  if (d.mode === 'scroll') {
    var total = (d.scroll || []).reduce(function (a, r) { return a + r.n; }, 0) || 1;
    (d.scroll || []).forEach(function (r) {
      if (!r.n) return;
      var y = (r.from / 100) * U;
      var hh = Math.max(3, ((r.to - r.from) / 100) * U);
      var op = Math.min(0.45, 0.06 + (r.reached / total) * 0.42);
      parts.push('<rect class="sb" x="0" y="' + y.toFixed(1) + '" width="' + U + '" height="' + hh.toFixed(1) +
        '" fill-opacity="' + op.toFixed(3) + '"></rect>');
      parts.push('<text x="8" y="' + (y + 14).toFixed(1) + '" font-size="15" fill="#0b4a7d" fill-opacity="0.8">' +
        r.from + '%–' + r.to + '% · ' + r.n + ' 次 · 到达 ' + Math.round((r.reached / total) * 100) + '%</text>');
    });
  } else {
    (d.grid || []).forEach(function (c) {
      // c.xr / c.yr 是 0~1 的相对位置（旧数据没有就用像素除以页面尺寸兜底）
      var xr = c.xr != null ? c.xr : (c.x / (d.pw || 1440));
      var yr = c.yr != null ? c.yr : (c.y / (d.ph || 2200));
      var r = (U / 30) * (0.5 + c.t * 0.9);
      var hue = 52 - Math.round(c.t * 52);
      parts.push('<circle class="hc" cx="' + (xr * U).toFixed(1) + '" cy="' + (yr * U).toFixed(1) + '" r="' + r.toFixed(1) +
        '" fill="hsl(' + hue + ',100%,55%)" fill-opacity="' + (0.18 + c.t * 0.5).toFixed(3) + '"></circle>');
    });
  }
  svg.innerHTML = parts.join('');

  var note = document.getElementById('heatNote');
  if (note) {
    var mode = S.heatBaseMode || '';
    if (!showBase) {
      note.textContent = '已关闭底图，只显示热区坐标。';
    } else if (mode === 'snapshot') {
      note.textContent = '底图是访客当时的页面快照（' + (S.heatSnapTs || '') +
        '），与热区坐标完全同源，所以永远对齐。';
    } else if (mode === 'iframe') {
      note.textContent = '这个页面没有可用的录屏快照，底图改为实时加载的当前页面 —— 如果页面改过版或高度变了，' +
        '底图位置只能作参照，热区坐标仍是访客当时的真实记录。要在「点击热区」里用上访客当时的页面，' +
        '请在「配置」里开启屏幕录制。';
    } else if (mode === 'none') {
      note.textContent = '这个页面还拿不到底图（地址打不开），只显示热区坐标。热区数据本身不受影响。';
    }
  }

  // 底图来源：有快照就用快照，没有才走 iframe。
  // 注意要比较 path —— 切换页面时 S.heatBaseMode 已经是 'snapshot'，
  // 如果只看它就会一直用上一个页面的快照，热区换了底图没换。
  if (showBase) {
    if (!S.heatBaseMode || S.heatSnapPath !== d.path) {
      S.heatSnapPath = d.path;
      S.heatSnapTs = '';
      if (d.snap) {
        S.heatBaseMode = 'snapshot';
        renderSnapshot(d);
      } else {
        S.heatBaseMode = 'iframe';
        var live0 = ensureFrameSrc();
        var holder0 = document.getElementById('heatSnap');
        if (holder0) { holder0.innerHTML = ''; holder0.style.display = 'none'; }
        if (live0) live0.style.display = 'block';
      }
    }
  }
}

/**
 * 用 rrweb 快照渲染底图（真实页面外观）
 *
 * 技巧：把快照 meta 的 height 改成整页高度再交给 Replayer，
 * 这样它创建的 iframe 就是整页大小，文档内容全部展开，
 * 纵向比例与热区（按 ph 归一化）天然一致。
 * 只喂 meta + fullSnapshot 两个事件，不喂增量 —— 要的是"刚进页面"的样子。
 */
function renderSnapshot(d) {
  var holder = document.getElementById('heatSnap');
  if (!holder) return;
  S.heatSnapDrawn = true;

  // 必须用 d.path（服务端渲染时算好的当前页面），
  // 不能用 S.heatPath —— 首屏直接打开 ?p=heatmap&path=/docs 时它是空的，
  // 结果会拿首页的快照去配 /docs 的热区，底图和点全错位。
  var snapPath = (d && d.path) || S.heatPath || '/';
  fetch('/api/sites/' + S.site + '/report?' + base() + '&parts=kpi&snapshot=1&path=' + encodeURIComponent(snapPath),
    { credentials: 'same-origin' })
    .then(function (r) { return r.json(); })
    .then(function (j) {
      var snap = j.snapshot;
      if (!snap || !snap.events || snap.events.length < 2) return fallbackToIframe();
      return ensureRRWeb().then(function (ok) {
        if (!ok) return fallbackToIframe();
        drawSnap(snap, d);
      });
    })
    .catch(function () { fallbackToIframe(); });
}

function drawSnap(snap, d) {
  var holder = document.getElementById('heatSnap');
  if (!holder) return;
  S.heatSnapTs = new Date(snap.ts * 1000).toLocaleString('zh-CN', { hour12: false });
  holder.innerHTML = '';

  var W = d.pw || snap.width || 1440;
  var H = d.ph || snap.height || 2200;

  // 把快照视口改成「整页尺寸」再交给 Replayer：
  // 这样它创建的 iframe 就是整页高，文档内容一次展开，
  // 和热区按整页归一化的坐标是同一比例尺。
  var meta2 = JSON.parse(JSON.stringify(snap.events[0]));
  meta2.data.width = W;
  meta2.data.height = H;

  try {
    var rep = new window.rrweb.Replayer([meta2, snap.events[1]], {
      root: holder,
      showWarning: false,
      showDebug: false,
      speed: 1,
      skipInactive: false,
      mouseTail: false,
      triggerFocus: false,
      liveMode: false,
      useVirtualDom: false,
      pauseAnimation: false,
    });
    rep.pause(0);   // 停在第一帧 = 静态底图
  } catch (e) {
    return fallbackToIframe();
  }

  // Replayer 是异步建 iframe 的，等它出来再接管尺寸
  var tries = 0;
  (function waitFrame() {
    var ifr = holder.querySelector('iframe');
    if (!ifr) {
      if (++tries < 40) return setTimeout(waitFrame, 60);
      return fallbackToIframe();
    }
    ifr.setAttribute('scrolling', 'no');
    ifr.style.pointerEvents = 'none';
    ifr.style.border = '0';
    ifr.style.width = W + 'px';
    ifr.style.height = H + 'px';
    ifr.style.transform = 'none';

    // Replayer 会套一层 wrapper 做自适应缩放，这里统一按整页尺寸固定
    var wrap = holder.querySelector('.replayer-wrapper');
    if (wrap) {
      wrap.style.width = W + 'px';
      wrap.style.height = H + 'px';
      wrap.style.transform = 'none';
      wrap.style.overflow = 'hidden';
    }

    // 快照模式不再需要实时 iframe
    var live = document.getElementById('heatFrame');
    if (live) live.style.display = 'none';

    S.heatBaseMode = 'snapshot';
    layoutHeat();    // 重新算缩放（尺寸来自快照，可能与平均尺寸不同）
    paintHeat();     // 重画（这次会走 snapshot 分支，不再递归渲染）

    // 最后一道关：iframe 有了 ≠ 画面有了。
    // 快照残缺（比如缺 <html>）时 rrweb 重建 DOM 会异步抛
    // "Cannot read properties of null (reading 'insertBefore')"，
    // iframe 空着，而提示还写着"底图是快照"—— 用户看到的就是一片白。
    // 所以这里真去数一下 iframe 里的节点：还是没有内容就降级。
    verifySnapDrawn(ifr, 0);
  })();
}

/**
 * 确认快照真的画出来了
 *
 * rrweb 重建 DOM 是异步的，刚建好 iframe 时里面可能还是空的，
 * 所以要给它几次机会（最多约 1.8 秒）。确认空白后走降级链：
 * 快照 → 实时 iframe → 坐标网格。
 */
function verifySnapDrawn(ifr, n) {
  var drawn = false;
  try {
    var doc = ifr.contentDocument;
    var body = doc && doc.body;
    drawn = !!(body && body.children.length > 0 &&
      (body.innerText || '').trim().length + doc.querySelectorAll('*').length > 5);
  } catch (e) { drawn = false; }

  if (drawn) {
    S.heatSnapOk = true;
    return;
  }
  if (n < 6) return setTimeout(function () { verifySnapDrawn(ifr, n + 1); }, 300);

  // 等了 1.8 秒还是空的：这条快照渲染不出来
  S.heatSnapOk = false;
  fallbackToIframe();
}

function layoutHeat() {
  var d;
  try { d = JSON.parse(document.getElementById('heatData').textContent); } catch (e) { return; }
  var stage = document.getElementById('heatStage');
  var fit = document.getElementById('heatFit');
  var holder = document.getElementById('heatSnap');
  var live = document.getElementById('heatFrame');
  if (!stage || !fit) return;

  var pw = d.pw || 1440, ph = d.ph || 2200;
  var sc = Math.min(1, Math.max(320, stage.clientWidth - 22) / pw);
  fit.style.width = Math.round(pw * sc) + 'px';
  fit.style.height = Math.round(ph * sc) + 'px';
  var base = (S.heatBaseMode === 'snapshot') ? holder : live;
  if (base) {
    base.style.width = pw + 'px';
    base.style.height = ph + 'px';
    base.style.transform = 'scale(' + sc + ')';
    base.style.transformOrigin = 'top left';
  }
  if (live && S.heatBaseMode === 'snapshot') live.style.display = 'none';
}

/**
 * 备用 iframe 延迟加载
 *
 * 服务端把真实地址放在 data-src，src 先给 about:blank。
 * 因为 iframe 即使 display:none 也会真的去请求 —— 地址指向客户站点，
 * 站点挂了就会一直挂着等，把整页 load 卡住（底图区域看起来就是一片空白）。
 * 只有在确实要用它当底图时才把真地址填进去。
 */
function ensureFrameSrc() {
  var live = document.getElementById('heatFrame');
  if (!live) return null;
  if (live.getAttribute('src') === 'about:blank' || !live.getAttribute('src')) {
    var real = live.getAttribute('data-src');
    if (real) live.setAttribute('src', real);
  }
  return live;
}

function fallbackToIframe() {
  var holder = document.getElementById('heatSnap');
  if (holder) { holder.innerHTML = ''; holder.style.display = 'none'; }
  var live = ensureFrameSrc();
  if (live) live.style.display = 'block';
  S.heatBaseMode = 'iframe';
  var note = document.getElementById('heatNote');
  if (note) {
    note.textContent = '这个页面没有可用的录屏快照，底图改为实时加载的当前页面。' +
      '若页面改过版，底图位置只能作参照 —— 热区坐标仍是访客当时的真实记录。';
  }
}

/** 页面路径 -> 真实可点绝对链接（与 views/html.js 的 pageLink 规则一致，显示带域名） */function pageLink(path) {
  var raw = String(path || '/');
  var full;
  if (/^https?:\/\//i.test(raw)) full = raw;
  else {
    // 优先用站点配置的完整地址（base_url），没有才按 domain 猜协议：
    // 带端口的用 http（本地/内网没有 443），裸域名才用 https —— 否则链接点不开
    var bu = String(S.baseUrl || '').trim().replace(/\/+$/, '');
    if (bu && !/^https?:\/\//i.test(bu)) bu = 'http://' + bu;
    var base = String(S.domain || '').replace(/^https?:\/\//, '').replace(/\/$/, '');
    var origin = bu || (base ? (/:\d+$/.test(base) ? 'http://' : 'https://') + base : '');
    full = origin ? origin + (raw.charAt(0) === '/' ? '' : '/') + raw : raw;
  }
  var label = full.replace(/^https?:\/\//, '');
  return '<a class="ms-link" href="' + esc(full) + '" target="_blank" rel="noopener noreferrer" ' +
    'title="' + esc(full) + '">' + esc(label) + '</a>';
}

// ───────── 请求 ─────────
/* 把当前视图状态写回地址栏（r / site / 自定义日期）。
   菜单切换原本就自己 replaceState，但日期切换漏了 —— 统一收到这里，少一处漏 */
function syncUrl() {
  var q = new URLSearchParams({ p: S.active || 'overview' });
  if (S.from && S.to) { q.set('from', S.from); q.set('to', S.to); }
  else q.set('r', S.range || 'today');
  if (S.site) q.set('site', S.site);
  if (S.share) q.set('share', S.share);
  history.replaceState(null, '', '?' + q.toString());
}

function base() {
  var p = ['site=' + encodeURIComponent(S.site)];
  if (S.from && S.to) { p.push('from=' + S.from, 'to=' + S.to); }
  else p.push('r=' + encodeURIComponent(S.range));
  if (S.share) p.push('share=' + encodeURIComponent(S.share));
  return p.join('&');
}
/** 页码状态归零：换筛选条件、回到第 1 页时都要调 */
function resetVisitPage() {
  S.visit.cursor = '';
  S.visit.page = 1;
  S.visit.offset = 0;
  S.visit.stack = [];
}
function panelUrl(panel) {
  var extra = '';
  if (panel === 'visits') {
    if (S.visit.path) extra += '&path=' + encodeURIComponent(S.visit.path);
    if (S.visit.cat) extra += '&cat=' + encodeURIComponent(S.visit.cat);
    if (S.visit.device) extra += '&device=' + encodeURIComponent(S.visit.device);
    // 这几个漏掉的话，点了「查询」页面会照常返回，但筛选项根本没生效 ——
    // 用户只会觉得"点了没反应"。翻页时也必须带上，否则翻到第二页条件又没了。
    if (S.visit.vtype) extra += '&vtype=' + encodeURIComponent(S.visit.vtype);
    if (S.visit.city) extra += '&city=' + encodeURIComponent(S.visit.city);
    if (S.visit.term) extra += '&term=' + encodeURIComponent(S.visit.term);
    if (S.visit.nospam === '0') extra += '&nospam=0';
    /* 入口域名（2026-12-10 老吕：「分 www 和不带 www，要区分开」）
       ★ 必须在这里也带上，否则翻到第二页条件就丢了 —— 这是这一页最容易犯的错。 */
    if (S.visit.host) extra += '&host=' + encodeURIComponent(S.visit.host);
    // 翻页靠游标（服务端 keyset 查询）；offset 只在没有游标时用（兼容老链接）
    if (S.visit.cursor) extra += '&cursor=' + encodeURIComponent(S.visit.cursor);
    extra += '&page=' + (S.visit.page || 1);
    extra += '&offset=' + (S.visit.cursor ? 0 : S.visit.offset);
  }
  if (panel === 'heatmap') {
    if (S.heatPath) extra += '&path=' + encodeURIComponent(S.heatPath);
    if (S.hmode) extra += '&hmode=' + encodeURIComponent(S.hmode);
  }
  if (panel === 'aud-geo' && S.geo) extra += '&geo=' + encodeURIComponent(S.geo);
  if (panel === 'realtime' && S.win) extra += '&win=' + S.win;
  if (panel === 'trend' && S.cmp) extra += '&cmp=1';
  if (panel === 'weekmonth' && S.months) extra += '&months=' + S.months;
  if (panel !== 'visits') {
    extra += '&limit=' + (S.page.limit || 15) + '&offset=' + (S.page.offset || 0);
  }
  // 统一筛选栏的条件：IP / 访客标识 / 指标条件 / 省份
  var f = S.filter || {};
  if (f.ip) extra += '&ip=' + encodeURIComponent(f.ip);
  if (f.vid) extra += '&vid=' + encodeURIComponent(f.vid);
  if (f.prov) extra += '&prov=' + encodeURIComponent(f.prov);
  if (f.fmetric && f.fval) {
    extra += '&fmetric=' + encodeURIComponent(f.fmetric) + '&fop=' + encodeURIComponent(f.fop || '>')
      + '&fval=' + encodeURIComponent(f.fval);
  }
  if (f.d1) extra += '&d1=' + encodeURIComponent(f.d1);
  if (f.d2) extra += '&d2=' + encodeURIComponent(f.d2);
  // 指标标签页的当前选择
  for (var k in S.metric) if (S.metric[k]) extra += '&m_' + k + '=' + encodeURIComponent(S.metric[k]);
  return '/panel?' + base() + '&p=' + encodeURIComponent(panel) + extra;
}

// ───────── 图表（读 canvas 上的 data-* 画） ─────────
function fitCanvas(el, h) {
  var dpr = window.devicePixelRatio || 1;
  var w = el.clientWidth || el.parentNode.clientWidth || 640;
  el.width = Math.round(w * dpr);
  el.height = Math.round(h * dpr);
  el.style.height = h + 'px';
  var x = el.getContext('2d');
  x.setTransform(dpr, 0, 0, dpr, 0, 0);
  return { x: x, w: w, h: h };
}

// ───────── rrweb（热力图渲染快照底图用） ─────────
// 后台页面本身不引 rrweb（115KB，绝大多数时候用不上），只在真要渲染快照时才加载。
var _rrP = null;
function ensureRRWeb() {
  if (window.rrweb && window.rrweb.Replayer) return Promise.resolve(true);
  if (_rrP) return _rrP;
  _rrP = new Promise(function (resolve) {
    var js = document.createElement('script');
    js.src = '/rrweb.min.js';
    js.async = true;
    js.onload = function () { resolve(!!(window.rrweb && window.rrweb.Replayer)); };
    js.onerror = function () { resolve(false); };
    document.head.appendChild(js);
  });
  return _rrP;
}

// ───────── 图表引擎 ─────────
/**
 * 支持四种图：line（多序列折线）/ bar（柱状，可堆叠）/ pie（环形）/ hbar（横向条形）
 * 数据来自 canvas 的 data-spec。
 *
 * 为什么不用图表库：这套后台要能被完整塞进一个文件、无外部依赖、离线可用。
 * 四种图刚好覆盖统计报表的全部需求，自己画反而不受版本与许可证约束。
 */
var PALETTE = ['#1690ff', '#12b76a', '#f79009', '#f04438', '#7a5af8', '#06aed4', '#ee46bc', '#84cc16', '#64748b', '#0e9384'];

function specOf(el) {
  var raw = el.dataset.spec;
  if (!raw) {
    // 兼容老写法
    return {
      kind: el.dataset.kind || 'line',
      labels: JSON.parse(el.dataset.labels || '[]'),
      series: [{ name: '', values: JSON.parse(el.dataset.values || '[]') }],
    };
  }
  try { return JSON.parse(raw); } catch (e) { return { kind: 'line', labels: [], series: [] }; }
}

function niceMax(max) {
  if (max <= 5) return 5;
  var pow = Math.pow(10, Math.floor(Math.log10(max)));
  var n = max / pow;
  var step = n <= 1 ? 1 : n <= 2 ? 2 : n <= 2.5 ? 2.5 : n <= 5 ? 5 : 10;
  return step * pow;
}

function fmtNum(v) {
  if (v >= 10000) return (v / 10000).toFixed(v >= 100000 ? 0 : 1) + '万';
  return String(Math.round(v * 100) / 100);
}

/** 轴标签：太多就抽稀，绝不重叠 */
function thinLabels(labels, W) {
  var n = labels.length;
  if (!n) return [];
  var fit = Math.max(2, Math.floor(W / 64));
  var step = Math.max(1, Math.ceil(n / fit));
  return labels.map(function (l, i) { return { l: l, i: i, show: i % step === 0 || i === n - 1 }; });
}

function drawLine(el, sp) {
  var labels = sp.labels || [];
  var series = (sp.series || []).filter(function (s) { return s && s.values && s.values.length; });
  var H0 = sp.height || (sp.legend && series.length > 1 ? 240 : 210);
  var c = fitCanvas(el, H0), x = c.x, W = c.w, H = c.h;
  var legend = !!(sp.legend && series.length > 1);
  var pad = { l: 52, r: 14, t: legend ? 30 : 14, b: 28 };
  var plotW = W - pad.l - pad.r, plotH = H - pad.t - pad.b;

  var allV = [];
  series.forEach(function (s) { allV = allV.concat(s.values); });
  var raw = Math.max(1, Math.max.apply(null, allV.concat([0])));
  var top = niceMax(raw);
  var X = function (i) { return pad.l + plotW * (labels.length < 2 ? 0.5 : i / (labels.length - 1)); };
  var Y = function (v) { return pad.t + plotH * (1 - (v || 0) / top); };

  x.clearRect(0, 0, W, H);
  x.font = '11px -apple-system,sans-serif';

  // 网格 + Y 轴刻度
  for (var g = 0; g <= 4; g++) {
    var gy = Y(top * g / 4);
    x.strokeStyle = g === 0 ? '#e3e7ee' : '#f0f2f5';
    x.beginPath(); x.moveTo(pad.l, gy); x.lineTo(W - pad.r, gy); x.stroke();
    x.fillStyle = '#9aa3af'; x.textAlign = 'right';
    x.fillText(fmtNum(top * g / 4), pad.l - 7, gy + 4);
  }

  var hasData = allV.some(function (v) { return v > 0; });
  if (!hasData) {
    x.fillStyle = '#b6bec9'; x.textAlign = 'center';
    x.fillText(sp.emptyText || '这段时间没有数据', W / 2, H / 2);
  } else {
    series.forEach(function (s, si) {
      var col = s.color || PALETTE[si % PALETTE.length];
      // 只有第一条序列填充面积，多条都填会糊成一片
      if (si === 0 && sp.area !== false) {
        var grad = x.createLinearGradient(0, pad.t, 0, H - pad.b);
        grad.addColorStop(0, hexA(col, 0.20));
        grad.addColorStop(1, hexA(col, 0.01));
        x.beginPath();
        s.values.forEach(function (v, i) { i ? x.lineTo(X(i), Y(v)) : x.moveTo(X(i), Y(v)); });
        x.lineTo(X(s.values.length - 1), H - pad.b);
        x.lineTo(X(0), H - pad.b);
        x.closePath();
        x.fillStyle = grad; x.fill();
      }
      x.beginPath();
      s.values.forEach(function (v, i) { i ? x.lineTo(X(i), Y(v)) : x.moveTo(X(i), Y(v)); });
      x.strokeStyle = col; x.lineWidth = 2; x.lineJoin = 'round'; x.stroke();
      // 数据点：点数不多时才画，多了就成麻子
      if (s.values.length <= 31) {
        s.values.forEach(function (v, i) {
          x.beginPath(); x.arc(X(i), Y(v), 2.4, 0, Math.PI * 2);
          x.fillStyle = '#fff'; x.fill();
          x.strokeStyle = col; x.lineWidth = 1.6; x.stroke();
        });
      }
    });
  }

  // X 轴标签
  x.fillStyle = '#9aa3af'; x.textAlign = 'center';
  thinLabels(labels, plotW).forEach(function (t) {
    if (t.show) x.fillText(String(t.l), X(t.i), H - 9);
  });

  // 图例
  if (legend) {
    var lx = pad.l, ly = 14;
    series.forEach(function (s, si) {
      var col = s.color || PALETTE[si % PALETTE.length];
      x.fillStyle = col;
      x.beginPath(); x.arc(lx + 4, ly, 4, 0, Math.PI * 2); x.fill();
      x.fillStyle = '#5b6472'; x.textAlign = 'left';
      var nm = s.name || ('序列' + (si + 1));
      x.fillText(nm, lx + 13, ly + 4);
      lx += 13 + x.measureText(nm).width + 18;
    });
  }
}

function drawBars(el, sp) {
  var labels = sp.labels || [];
  var series = (sp.series || []).filter(function (s) { return s && s.values && s.values.length; });
  var H0 = sp.height || 200;
  var c = fitCanvas(el, H0), x = c.x, W = c.w, H = c.h;
  var legend = !!(sp.legend && series.length > 1);
  var pad = { l: 46, r: 12, t: legend ? 28 : 12, b: 26 };
  var plotW = W - pad.l - pad.r, plotH = H - pad.t - pad.b;

  var maxV = 0;
  if (sp.stacked) {
    for (var i = 0; i < labels.length; i++) {
      var sum = 0;
      series.forEach(function (s) { sum += (s.values[i] || 0); });
      if (sum > maxV) maxV = sum;
    }
  } else {
    series.forEach(function (s) { s.values.forEach(function (v) { if (v > maxV) maxV = v; }); });
  }
  var top = niceMax(Math.max(1, maxV));

  x.clearRect(0, 0, W, H);
  x.font = '11px -apple-system,sans-serif';
  for (var g = 0; g <= 4; g++) {
    var gy = pad.t + plotH * (1 - g / 4);
    x.strokeStyle = g === 0 ? '#e3e7ee' : '#f0f2f5';
    x.beginPath(); x.moveTo(pad.l, gy); x.lineTo(W - pad.r, gy); x.stroke();
    x.fillStyle = '#9aa3af'; x.textAlign = 'right';
    x.fillText(fmtNum(top * g / 4), pad.l - 7, gy + 4);
  }

  var n = Math.max(1, labels.length);
  var slot = plotW / n;
  var barW = Math.max(2, Math.min(28, (slot * 0.62) / Math.max(1, sp.stacked ? 1 : series.length)));

  labels.forEach(function (lb, i) {
    var baseY = pad.t + plotH;
    series.forEach(function (s, si) {
      var v = s.values[i] || 0;
      if (v <= 0) return;
      var hgt = plotH * (v / top);
      var col = s.color || PALETTE[si % PALETTE.length];
      var bx;
      if (sp.stacked) bx = pad.l + slot * i + (slot - barW) / 2;
      else {
        var total = barW * series.length;
        bx = pad.l + slot * i + (slot - total) / 2 + barW * si;
      }
      x.fillStyle = col;
      var by = sp.stacked ? baseY - hgt : pad.t + plotH - hgt;
      x.fillRect(bx, by, barW, hgt);
      if (sp.stacked) baseY -= hgt;
    });
  });

  // X 标签
  x.fillStyle = '#9aa3af'; x.textAlign = 'center';
  thinLabels(labels, plotW).forEach(function (t) {
    if (t.show) x.fillText(String(t.l), pad.l + slot * (t.i + .5), H - 8);
  });

  if (legend) {
    var lx = pad.l;
    series.forEach(function (s, si) {
      var col = s.color || PALETTE[si % PALETTE.length];
      x.fillStyle = col; x.fillRect(lx, 9, 9, 9);
      x.fillStyle = '#5b6472'; x.textAlign = 'left';
      var nm = s.name || ('序列' + (si + 1));
      x.fillText(nm, lx + 13, 17);
      lx += 13 + x.measureText(nm).width + 16;
    });
  }
}

function drawPie(el, sp) {
  var labels = sp.labels || [];
  var vals = (sp.series && sp.series[0] && sp.series[0].values) || [];
  var H0 = sp.height || 260;
  var c = fitCanvas(el, H0), x = c.x, W = c.w, H = c.h;
  x.clearRect(0, 0, W, H);

  // 「其他」合并：超过 maxSlices 的尾部合成一条，否则一圈全是碎块
  var maxS = sp.maxSlices || 8;
  var pairs = labels.map(function (l, i) { return { l: l, v: Number(vals[i]) || 0 }; })
    .filter(function (o) { return o.v > 0; })
    .sort(function (a, b) { return b.v - a.v; });
  if (pairs.length > maxS) {
    var rest = pairs.slice(maxS - 1);
    pairs = pairs.slice(0, maxS - 1).concat([{
      l: '其他 ' + rest.length + ' 项', v: rest.reduce(function (a, o) { return a + o.v; }, 0),
    }]);
  }
  var total = pairs.reduce(function (a, o) { return a + o.v; }, 0);
  if (!total) {
    // 空态不能只留一片白：那样看起来像"图画坏了"。
    // 画一个灰色虚线圆环 + 说明文字，一眼就知道是"没有数据"而不是"出错了"。
    var cx0 = W / 2, cy0 = H / 2, R0 = Math.min(H * 0.32, 74);
    x.save();
    x.beginPath();
    x.arc(cx0, cy0, R0, 0, Math.PI * 2);
    x.setLineDash([6, 6]);
    x.strokeStyle = '#d5dbe4'; x.lineWidth = 10; x.stroke();
    x.restore();
    x.fillStyle = '#aeb7c2'; x.textAlign = 'center';
    x.font = '600 13px -apple-system,sans-serif';
    x.fillText(sp.emptyText || '没有数据', cx0, cy0 + 2);
    x.font = '11px -apple-system,sans-serif';
    x.fillStyle = '#c2c9d2';
    x.fillText(sp.emptyHint || '', cx0, cy0 + 20);
    return;
  }

  // 左侧圆环，右侧图例（窄屏时圆环居中）
  var narrow = W < 520;
  var cx = narrow ? W / 2 : Math.min(H * 0.86, W * 0.34) / 2 + 18;
  var cy = H / 2;
  var R = Math.min((narrow ? H : Math.min(H, W * 0.5)) * 0.42, 110);
  var r0 = R * 0.58;
  var ang = -Math.PI / 2;
  pairs.forEach(function (o, i) {
    var a2 = ang + (o.v / total) * Math.PI * 2;
    x.beginPath();
    x.arc(cx, cy, R, ang, a2);
    x.arc(cx, cy, r0, a2, ang, true);
    x.closePath();
    x.fillStyle = PALETTE[i % PALETTE.length];
    x.fill();
    x.strokeStyle = '#fff'; x.lineWidth = 1.5; x.stroke();
    ang = a2;
  });

  // 圆心写总数
  x.textAlign = 'center';
  x.fillStyle = '#1a1d21'; x.font = '600 17px -apple-system,sans-serif';
  x.fillText(fmtNum(total), cx, cy + 2);
  x.fillStyle = '#8a93a0'; x.font = '11px -apple-system,sans-serif';
  x.fillText(sp.centerLabel || '总计', cx, cy + 18);

  // 图例：百分比 + 数值，点得动（前端不处理，但要能读）
  x.font = '12px -apple-system,sans-serif';
  var lx = narrow ? 12 : cx + R + 22;
  var ly = Math.max(16, cy - (pairs.length * 20) / 2 + 6);
  pairs.forEach(function (o, i) {
    if (narrow && i > 7) return;
    var col = PALETTE[i % PALETTE.length];
    x.fillStyle = col;
    x.beginPath(); x.arc(lx + 4, ly - 4, 4, 0, Math.PI * 2); x.fill();
    var name = String(o.l);
    var maxLen = narrow ? 18 : Math.max(6, Math.floor((W - lx - 90) / 7));
    if (name.length > maxLen) name = name.slice(0, maxLen) + '…';
    x.fillStyle = '#5b6472'; x.textAlign = 'left';
    x.fillText(name, lx + 14, ly);
    x.fillStyle = '#1a1d21'; x.textAlign = 'right';
    x.fillText(((o.v / total) * 100).toFixed(1) + '%', W - 10, ly);
    ly += 20;
  });
}

function drawHBar(el, sp) {
  var labels = sp.labels || [];
  var vals = (sp.series && sp.series[0] && sp.series[0].values) || [];
  var rows = labels.map(function (l, i) { return { l: String(l), v: Number(vals[i]) || 0 }; });
  var H0 = sp.height || Math.max(160, rows.length * 26 + 24);
  var c = fitCanvas(el, H0), x = c.x, W = c.w, H = c.h;
  x.clearRect(0, 0, W, H);
  if (!rows.length) {
    x.fillStyle = '#b6bec9'; x.textAlign = 'center'; x.font = '13px sans-serif';
    x.fillText(sp.emptyText || '没有数据', W / 2, H / 2);
    return;
  }
  var maxV = Math.max(1, Math.max.apply(null, rows.map(function (r) { return r.v; })));
  var labelW = Math.min(240, Math.max(90, W * 0.34));
  var valW = 62;
  var barMax = Math.max(20, W - labelW - valW - 10);
  var rowH = Math.min(26, (H - 8) / rows.length);
  var barH = Math.max(8, rowH * 0.56);

  x.font = '12px -apple-system,sans-serif';
  rows.forEach(function (r, i) {
    var y = 4 + i * rowH;
    // 名称：过长截断，前面从右对齐（页面路径看尾部更有信息量）
    var nm = r.l;
    var maxChars = Math.floor(labelW / 7);
    if (nm.length > maxChars) nm = '…' + nm.slice(-(maxChars - 1));
    x.fillStyle = '#5b6472'; x.textAlign = 'right';
    x.fillText(nm, labelW - 8, y + barH - 2);

    var w = Math.max(2, barMax * (r.v / maxV));
    var col = PALETTE[i % PALETTE.length];
    // 条形统一用主色渐变，用彩色的只是 Top1 高亮，避免整页花
    x.fillStyle = i === 0 ? '#1690ff' : 'rgba(22,144,255,.55)';
    void col;
    x.fillRect(labelW, y + 2, w, barH);
    x.fillStyle = '#1a1d21'; x.textAlign = 'left';
    x.fillText(fmtNum(r.v), labelW + w + 8, y + barH - 2);
  });
}

function hexA(hex, a) {
  var h = String(hex || '#1690ff').replace('#', '');
  if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
  var n = parseInt(h, 16);
  return 'rgba(' + ((n >> 16) & 255) + ',' + ((n >> 8) & 255) + ',' + (n & 255) + ',' + a + ')';
}

function drawCharts(root) {
  (root || document).querySelectorAll('canvas.ms-chart').forEach(function (el) {
    try {
      var sp = specOf(el);
      var k = sp.kind || el.dataset.kind || 'line';
      if (k === 'bars' || k === 'bar') drawBars(el, sp);
      else if (k === 'pie' || k === 'donut') drawPie(el, sp);
      else if (k === 'hbar') drawHBar(el, sp);
      else drawLine(el, sp);
    } catch (e) {
      // 单张图画不出来不能影响其他图，也不能影响页面
      if (window.console && console.warn) console.warn('chart fail', e && e.message);
    }
  });
}

// ───────── 面板加载 ─────────
var seq = 0;
function load(panel) {
  if (S.active !== panel) {
    // 换面板要回到第一页：接着上一页的 offset 去查另一个列表，永远是空白
    S.page = { limit: S.page.limit || 15, offset: 0 };
    S.visit = Object.assign({}, S.visit, { offset: 0 });
  }
  S.active = panel;
  var body = document.getElementById('body');
  var mySeq = ++seq;
  body.style.opacity = '.55';
  fetch(panelUrl(panel), { credentials: 'same-origin' })
    .then(r => {
      /* ★ 403 不许 location.reload()（2026-12-03 修）：重载后地址栏还是旧参数，
         重新渲染还是同一个没有权限的站，用户看到的是「点了一下，页面闪一下又回原样」，
         完全看不出是权限问题。改成把原因写到 hint 上，人一眼能读懂。
         （这个 reload 曾经把「超管被 roleOf 判成无权限」伪装成「日期切换坏了」。） */
      if (r.status === 403) {
        var h0 = document.getElementById('hint');
        if (h0) h0.textContent = '没有这个站的查看权限，请让管理员授权';
        throw new Error('403');
      }
      return r.text();
    })
    .then(html => {
      if (mySeq !== seq) return; // 快速切换，丢弃过期响应
      body.innerHTML = html;
      body.style.opacity = '';
      drawCharts(body);
      paintHeat();
      var h = document.getElementById('hint');
      if (h) h.textContent = '';
    })
    .catch(() => { body.style.opacity = ''; });
}

// 窗口尺寸变了要重算缩放，否则热区会和底图错位
window.addEventListener('resize', function () {
  if (S.active === 'heatmap') paintHeat();
});

// ───────── 抽屉 ─────────
function drawer(title, html) {
  document.getElementById('drawerBody').innerHTML = '<h3>' + esc(title) + '</h3>' + html;
  document.getElementById('drawer').classList.add('on');
}

// ───────── 事件 ─────────
// ★ 统计管理页（/platform）复用了 admin.css 与这份脚本，但它**没有统计侧栏**，
//   所以 #nav 与 #rangeSeg 都不存在。直接 getElementById(...).addEventListener
//   会在控制台抛 "Cannot read properties of null"，而且抛在脚本顶层 ——
//   后面的初始化（语言菜单、退出、图表）全部不执行，页面看着"能用一半"。
//   绑定前先判空，是这种"一套脚本两种壳"必须付的成本。
function on(id, ev, fn) {
  var el = document.getElementById(id);
  if (el) el.addEventListener(ev, fn);
}

on('nav', 'click', function (e) {
  var a = e.target.closest('a[data-p]');
  if (!a) return;
  e.preventDefault();

  // ★ 统计管理不是"面板"，是**独立的整页**（有自己的二级 tab、自己的数据接口）。
  //   2026-11-23 老吕："平台管理从来点击不进去" —— 根因就是这里：
  //   它被当成普通面板去 fetch /panel?p=platform，服务端 panels.render 里没有 platform，
  //   回来是空的（连 404 都不会抛，因为 HTTP 200 + 空字符串），界面看着"点了没反应"。
  //   整页跳转才对：那里的交互（审核、改配额、看日志）本来就需要服务端渲染整页。
  if (a.dataset.p === 'platform') {
    location.href = '/admin?p=platform';
    return;
  }

  document.querySelectorAll('.ms-nav a').forEach(x => x.classList.remove('on'));
  a.classList.add('on');
  S.visit = { path: '', cat: '', device: '', vtype: '', city: '', vid: '', ip: '', term: '', host: '', nospam: '1', offset: 0 };
  S.heatPath = null;
  var q = new URLSearchParams({ p: a.dataset.p, r: S.range });
  if (S.site) q.set('site', S.site);
  if (S.share) q.set('share', S.share);
  history.replaceState(null, '', '?' + q.toString());
  load(a.dataset.p);
});

on('rangeSeg', 'click', function (e) {
  var b = e.target.closest('button[data-r]');
  if (!b) return;
  document.querySelectorAll('#rangeSeg button').forEach(x => x.classList.remove('on'));
  b.classList.add('on');
  S.range = b.dataset.r; S.from = null; S.to = null;
  document.getElementById('d1').value = ''; document.getElementById('d2').value = '';
  /* ★ 必须把 r 写回地址栏（2026-12-03 修）：原来只改内存里的 S.range，
     地址栏一直停在 r=yesterday —— 于是**刷新一次就回到昨天**，
     复制链接给别人也还是昨天，浏览器后退更是整段白看。
     replaceState 而非 pushState：切日期不算一个新页面，不该在后退里多一步。 */
  syncUrl();
  load(S.active);
});

// 实时面板 5 秒静默刷新（只更新数字与柱图，不整页重绘）
setInterval(function () {
  if (S.active !== 'realtime' || document.hidden) return;
  fetch('/api/sites/' + S.site + '/report?' + base() + '&parts=kpi&realtime=1', { credentials: 'same-origin' })
    .then(r => r.json()).then(function (d) {
      var rt = d.realtime || {};
      var set = (id, v) => { var e = document.getElementById(id); if (e) e.textContent = fmt(v); };
      set('rtNow', rt.onlineCount); set('rtPv', rt.pvToday); set('rtUv', rt.uvToday);
      var cv = document.getElementById('cvMin');
      if (cv && rt.minute) {
        cv.dataset.labels = JSON.stringify(rt.minute.map(m => new Date(m.m * 1000).toTimeString().slice(0, 5)));
        cv.dataset.values = JSON.stringify(rt.minute.map(m => m.pv));
        drawBars(cv);
      }
    }).catch(function () {});
}, 5000);

// ───────── 对外方法 ─────────
Object.assign(MS, {
  load: load,

  // ───── 统一筛选栏（对齐 51.la V6）─────
  setRange: function (v) {
    S.range = v; S.from = null; S.to = null;
    S.filter = Object.assign({}, S.filter, { d1: '', d2: '' });
    load(S.active);
  },

  applyFilter: function () {
    var g = id => { var e = document.getElementById(id); return e ? e.value.trim() : ''; };
    var d1 = g('fD1'), d2 = g('fD2');
    var f = {};
    if (d1 && d2) {
      if (d1 > d2) { alert('开始日期不能晚于结束日期'); return; }
      f.d1 = d1; f.d2 = d2;
      S.from = Math.floor(new Date(d1 + 'T00:00:00').getTime() / 1000);
      S.to = Math.floor(new Date(d2 + 'T23:59:59').getTime() / 1000);
    } else {
      S.from = null; S.to = null; f.d1 = ''; f.d2 = '';
    }
    f.ip = g('fIp'); f.vid = g('fVid');
    f.fmetric = g('fMetric'); f.fop = g('fOp'); f.fval = g('fVal'); f.prov = g('fProv');
    S.filter = f;
    load(S.active);
  },

  resetFilter: function () {
    S.from = null; S.to = null; S.range = 'today'; S.filter = {};
    load(S.active);
  },

  // ───── 分页 ─────
  setPageSize: function (n) {
    var size = parseInt(n, 10) || 15;
    S.page = { limit: size, offset: 0 };
    S.visit = Object.assign({}, S.visit, { limit: size, offset: 0 });
    load(S.active);
  },
  pageTo: function (page) {
    if (page < 1) return;
    // 分页条统一用当前页的 size；访问明细仍走 S.visit（它有自己的 50 条/页）
    if (S.active === 'visits') {
      var size = S.visit.limit || 15;
      S.visit = Object.assign({}, S.visit, { offset: Math.max(0, (page - 1) * size) });
    } else {
      var sz = S.page.limit || 15;
      S.page = { limit: sz, offset: Math.max(0, (page - 1) * sz) };
    }
    load(S.active);
  },

  setWin: function (n) {
    S.win = n;
    load('realtime');
  },

  // ───── 指标标签页 ─────
  setMetric: function (id, m) {
    S.metric = Object.assign({}, S.metric, { [id]: m });
    // 图表的数据是服务端按指标算好的，所以必须重新取片段，
    // 只重画 canvas 会把旧数据再画一遍（看起来"点了没反应"）
    load(S.active);
  },

  // 趋势图：对比上期开关
  setTrendCmp: function (on) {
    S.cmp = !!on;
    load(S.active);
  },

  // 周月分析：近 12 / 24 月
  setMonthSpan: function (n) {
    S.months = String(n);
    load(S.active);
  },

  // ───── 地域展开 ─────
  setGeo: function (g) {
    S.geo = g;
    load(S.active);
  },

  // ───── IP 屏蔽 ─────
  blockIp: function (ip) {
    var note = prompt('屏蔽 ' + ip + '\n备注（可选）：', '');
    if (note === null) return;
    fetch('/api/sites/' + S.site + '/ip-rules', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      credentials: 'same-origin', body: JSON.stringify({ cidr: ip, note: note }),
    }).then(r => r.json()).then(function (j) {
      if (j.ok) load('aud-ip'); else alert(j.err || '屏蔽失败');
    });
  },
  addBlock: function () {
    var ip = (document.getElementById('blkCidr') || {}).value || '';
    var note = (document.getElementById('blkNote') || {}).value || '';
    if (!ip.trim()) { alert('请填 IP 或网段'); return; }
    fetch('/api/sites/' + S.site + '/ip-rules', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      credentials: 'same-origin', body: JSON.stringify({ cidr: ip.trim(), note: note.trim() }),
    }).then(r => r.json()).then(function (j) {
      if (j.ok) load('aud-ip'); else alert(j.err || '添加失败');
    });
  },
  unblockIp: function (id) {
    fetch('/api/sites/' + S.site + '/ip-rules/' + id, { method: 'DELETE', credentials: 'same-origin' })
      .then(r => r.json()).then(function (j) { if (j.ok) load('aud-ip'); });
  },

  // ───── 蜘蛛明细 ─────
  botDetail: function (name) {
    fetch('/api/sites/' + S.site + '/report?' + base() + '&parts=kpi&bot=' + encodeURIComponent(name),
      { credentials: 'same-origin' }).then(r => r.json()).then(function (d) {
      var rows = d.botDetail || [];
      drawer('蜘蛛明细 · ' + name,
        (rows.length
          ? '<table class="ms-t"><thead><tr><th>时间</th><th>IP</th><th>抓取的页面</th></tr></thead><tbody>' +
            rows.map(r => '<tr><td>' + esc(r.time) + '</td><td>' + esc(r.ip || '-') + '</td><td>' + pageLink(r.path) + '</td></tr>').join('') +
            '</tbody></table>'
          : '<p class="ms-note">没有明细数据</p>'));
    });
  },

  // 退出 = 退出唯一那套账号（laolv.org）。服务端会清 lvsess 并返回跳转地址，
  // 这里必须**跳过去**而不是 reload：reload 会带着还没过期的 Cookie 再进来，
  // 看着就是"点了退出还在登录"。
  logout: function () {
    fetch('/api/logout', { method: 'POST', credentials: 'same-origin' })
      .then(function (r) { return r.json().catch(function () { return {}; }); })
      .then(function (d) { location.href = d.next || '/'; })
      .catch(function () { location.href = '/'; });
  },

  /**
   * 新用户首屏的「添加第一个站点」
   *
   * 这是注册后看到的第一屏，失败必须说清原因，不能只是按钮变回去。
   * 成功后直接 reload —— reload 后就有站点了，后台会进正常面板。
   */
  firstSite: function (form) {
    var btn = form.querySelector('button[type=submit]');
    var msg = document.getElementById('fsMsg');
    var domain = form.querySelector('[name=domain]').value.trim();
    var name = form.querySelector('[name=name]').value.trim();
    if (!domain) { msg.className = 'ms-msg err'; msg.textContent = '请填站点域名'; return false; }
    btn.disabled = true;
    var old = btn.textContent;
    btn.textContent = '创建中…';
    fetch('/api/sites', {
      method: 'POST', credentials: 'same-origin',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ domain: domain, name: name || domain }),
    }).then(function (r) { return r.json().then(function (j) { return { code: r.status, body: j }; }); })
      .then(function (res) {
        if (res.code === 200) { location.reload(); return; }
        btn.disabled = false; btn.textContent = old;
        msg.className = 'ms-msg err';
        msg.textContent = (res.body && res.body.err) || '创建失败，请稍后重试';
      })
      .catch(function () {
        btn.disabled = false; btn.textContent = old;
        msg.className = 'ms-msg err';
        msg.textContent = '网络不通，请检查后重试';
      });
    return false;
  },

  switchSite: function (id) {
    var q = new URLSearchParams({ p: S.active, r: S.range, site: id });
    if (S.share) q.set('share', S.share);
    location.href = '?' + q.toString();
  },

  applyCustom: function () {
    var a = document.getElementById('d1').value, b = document.getElementById('d2').value;
    var hint = document.getElementById('hint');
    if (!a || !b || a > b) { hint.textContent = '请把起止日期都选上'; return; }
    S.from = Math.floor(new Date(a + 'T00:00:00').getTime() / 1000);
    S.to = Math.floor(new Date(b + 'T23:59:59').getTime() / 1000);
    hint.textContent = a + ' 至 ' + b;
    load(S.active);
  },

  /** 一页上所有筛选项一次读齐：少读一个就会出现"填了没生效" */
  applyVisitFilter: function () {
    const v = id => (document.getElementById(id) || {}).value || '';
    S.visit.path = v('fPath');
    S.visit.cat = v('fCat');
    S.visit.device = v('fDev');
    S.visit.vtype = v('fVtype');
    S.visit.city = v('fCity');
    /* 入口域名（2026-12-10）：下拉选的是完整域名，www 和不带 www 各占一行，
       这里**不做任何等价处理** —— 归并正是老吕要取消的行为。 */
    S.visit.host = v('fHost');
    // IP 与访客标识码在顶部统一筛选栏（fIp / fVid），由 MS.applyFilter 管，
    // 这里只管本页自己那几个框
    S.visit.term = v('fTermV').trim();
    const sp = document.getElementById('fNoSpam');
    S.visit.nospam = sp && sp.checked ? '1' : '0';
    resetVisitPage();
    load('visits');
  },
  resetVisitFilter: function () {
    S.visit = { path: '', cat: '', device: '', vtype: '', city: '', vid: '', ip: '', term: '', host: '', nospam: '1', offset: 0, limit: 50, cursor: '', page: 1, stack: [] };
    load('visits');
  },
  /* 翻页：[0]=回到第 1 页 [-1]=上一页 [1]=下一页（cur 是本页最后一条的游标）
   *
   * 用栈记住"每一页是从哪开始的"，所以「上一页」不用 OFFSET 重算 —— 直接把栈顶弹回来。
   * ★ 筛选条件一变就必须清栈（resetVisitPage）：游标里带着"上一条是谁"，
   *   换了条件还用旧游标，会从一个不存在的边界往后取，结果少一截且很难看出来。 */
  visitPage: function (dir, cur) {
    const v = S.visit;
    if (!v.stack) v.stack = [];
    if (dir > 0) {
      v.stack.push(v.cursor || '');
      v.cursor = cur || '';
      v.page = (v.page || 1) + 1;
    } else if (dir < 0) {
      v.cursor = v.stack.pop() || '';
      v.page = Math.max(1, (v.page || 1) - 1);
    } else {
      resetVisitPage();
    }
    v.offset = 0;
    load('visits');
  },

  exportCsv: function (e) {
    if (e) e.preventDefault();
    location.href = '/api/sites/' + S.site + '/export.csv?' + base();
  },

  heat: function (path) { S.heatPath = path; load('heatmap'); },
  heatMode: function (m) { S.hmode = m; load('heatmap'); },
  heatBase: function (on) { S.heatBase = !!on; paintHeat(); },

  /**
   * 备用底图 iframe 的加载回调
   *
   * ★ 这一段以前是错的，而且错得很隐蔽：
   *   用 `f.contentWindow.location.href` 来判断"加载成功"。
   *   但底图是**客户站点**，跟后台不同源，读它的 location 一定抛 SecurityError，
   *   于是每次都被判成"加载失败"—— 明明 liulanqi.com 没有任何 X-Frame-Options、
   *   完全可以嵌入，却被我们藏起来，还告诉用户"拿不到底图"。
   *   用户看到的就是：热区有一堆点，底图一片空白。
   *
   * 正确判断：
   *   iframe 触发 load ⇒ 它确实加载出了一个文档，能显示。
   *   跨域时读不到内部内容（同源策略），但这不影响"看得见页面"。
   *   只有同源且读到了空的 document 才算真失败。
   */
  heatFrameOk: function () {
    var f = document.getElementById('heatFrame');
    if (!f) return;
    var src = f.getAttribute('src') || '';
    if (!src || src === 'about:blank') return;   // 占位，不算加载

    var ok = true;
    try {
      var d = f.contentDocument;
      // 同源才读得到 document；读到了就必须有 body，否则是空文档
      if (d) ok = !!d.body;
    } catch (e) {
      ok = true;   // 跨域读不到 = 正常情况，页面本身是能显示的
    }

    if (!ok) {
      f.style.display = 'none';
      S.heatBaseMode = 'none';
      var note0 = document.getElementById('heatNote');
      if (note0) {
        note0.textContent = '底图加载不到（地址打不开），只显示热区坐标。热区数据本身不受影响。';
      }
    } else {
      S.heatBaseMode = 'iframe';
    }
    paintHeat();
  },

  heatWin: function (path) { S.heatPath = path; load('heatmap'); },

  visitor: function (sid) {
    fetch('/api/sites/' + S.site + '/report?' + base() + '&parts=kpi&visitor=1&vid=' + encodeURIComponent(sid),
      { credentials: 'same-origin' }).then(r => r.json()).then(function (d) {
      var v = d.visitor;
      if (!v) return drawer('访客', '<p class="ms-note">没有这个访客的记录</p>');

      var CAT = { direct: '直接访问', search: '搜索引擎', ai: 'AI 引荐', social: '社交',
        referral: '外部链接', internal: '站内跳转', campaign: 'UTM 活动' };
      var kv = (k, val) => '<tr><td class="muted" style="width:110px">' + k + '</td><td>' + val + '</td></tr>';
      var copyBtn = '<button class="ms-seg" style="padding:2px 8px;font-size:12px;margin-left:6px" ' +
        'onclick="MS.copyText(\'' + esc(v.vid) + '\')">复制</button>';

      // 顶部：一眼看出"这是同一个人，他来过 N 次"
      var IDM = {
        ls: { t: '设备 ID', d: '同一浏览器再次访问能认出来；清缓存或换浏览器会变成新访客' },
        fp: { t: '指纹兜底', d: '浏览器禁止存储时用设备特征临时识别，只能认同一台设备' },
        uid: { t: '登录用户', d: '站点传了用户 ID，跨设备也能认出同一个账号' },
        tmp: { t: '临时标识', d: '无法持久识别，只能区分本次访问' },
      };
      var idm = IDM[v.identity] || IDM.ls;
      var head = '<div class="ms-visitor-head">' +
        '<div class="ms-vid-full">' + esc(v.vid) + copyBtn + '</div>' +
        '<div class="ms-visitor-stats">' +
        '<span><b>' + fmt(v.totalSessions) + '</b> 次来访</span>' +
        '<span><b>' + fmt(v.totalPv) + '</b> 页浏览</span>' +
        '<span>活跃 <b>' + fmt(v.activeDays) + '</b> 天</span>' +
        '<span class="' + (v.totalSessions > 1 ? 'ms-tag new' : 'ms-tag old') + '">' +
        (v.totalSessions > 1 ? '老访客' : '新访客') + '</span>' +
        '</div>' +
        '<div class="ms-idm">识别方式：<b>' + idm.t + '</b> —— ' + idm.d + '</div>' +
        '</div>';

      var profile = '<h3 class="ms-drawer-h">访客档案 <small>取最早一次来访，代表这个人的真实来路</small></h3>' +
        '<table class="ms-t">' +
        kv('首次到访', esc(v.firstEver)) +
        kv('最近来访', esc(v.lastEver)) +
        kv('来源', (CAT[v.srcCategory] || v.srcCategory || '-') +
          (v.src && v.src !== 'direct' ? ' · ' + esc(v.src) : '')) +
        (v.term ? kv('关键词', esc(v.term)) : '') +
        kv('设备', esc(v.device) + ' · ' + esc(v.os) + ' · ' + esc(v.browser)) +
        kv('地域', [v.country, v.region, v.city].filter(Boolean).join(' · ') + (v.isp ? ' · ' + esc(v.isp) : '') || '-') +
        kv('语言', esc(v.lang || '-')) +
        kv('首次入口', v.entry ? pageLink(v.entry) : '-') +
        '</table>';

      // 每次来访独立成行 —— 这就是"他来过几次"的直接证据
      var visitRows = (v.visits || []).map(function (x) {
        return '<tr>' +
          '<td>' + esc(x.start) + '</td>' +
          '<td class="num">' + fmt(x.pv) + '</td>' +
          '<td class="num">' + fmtDur(x.dur) + '</td>' +
          '<td>' + (x.entry ? pageLink(x.entry) : '-') + '</td>' +
          '<td>' + (x.src === 'internal' ? '站内' : esc(x.src || '-')) + '</td>' +
          '<td>' + (x.bounce ? '<span class="ms-tag old">跳出</span>' : '') + '</td>' +
          '</tr>';
      }).join('');
      var visits = '<h3 class="ms-drawer-h">来访记录 <small>当前时间范围内 ' + (v.visits || []).length + ' 次</small></h3>' +
        ((v.visits || []).length
          ? '<table class="ms-t"><thead><tr><th>开始时间</th><th class="num">页数</th><th class="num">时长</th>' +
            '<th>入口页</th><th>来源</th><th></th></tr></thead><tbody>' + visitRows + '</tbody></table>'
          : '<p class="ms-note">当前时间范围内没有来访。上面「次来访」是全部历史累计。</p>');

      var trailRows = (v.trail || []).map(function (t) {
        return '<tr><td>' + esc(t.time) + '</td><td>' + pageLink(t.path) + '</td></tr>';
      }).join('');
      var trail = '<h3 class="ms-drawer-h">浏览轨迹</h3>' +
        ((v.trail || []).length
          ? '<table class="ms-t"><thead><tr><th>时间</th><th>页面</th></tr></thead><tbody>' + trailRows + '</tbody></table>'
          : '<p class="ms-note">没有轨迹数据</p>');

      drawer('访客详情', head + profile + visits + trail);
    });
  },

  copyText: function (t) {
    if (navigator.clipboard) navigator.clipboard.writeText(t).then(function () { alert('已复制：' + t); });
    else prompt('复制访客标识', t);
  },

  /**
   * 按需加载 rrweb 播放器（只有真要看回放时才下载 115KB，不拖慢后台其他页面）
   * 复用同一个 Promise，连续点多个回放不会重复下载。
   */
  playRec: function (id) {
    drawer('屏幕回放', '<p class="ms-note">正在读取录制…</p>');
    fetch('/api/sites/' + S.site + '/report?' + base() + '&rec=' + id, { credentials: 'same-origin' })
      .then(r => r.json()).then(function (d) {
        var rec = d.recording;
        if (!rec || !rec.events || !rec.events.length) {
          return drawer('屏幕回放', '<p class="ms-note">这段录制读不出来：可能是空录制（访客刚进页面就关了），或已超过保留期被清理。</p>');
        }
        // rrweb 需要至少一个 type=4(meta) 事件才能建 Replayer，缺了就没法播
        var hasMeta = rec.events.some(function (e) { return e && e.type === 4; });
        if (!hasMeta) {
          return drawer('屏幕回放', '<p class="ms-note">这段录制缺少页面快照（rrweb 的 meta 事件），无法回放。' +
            '常见原因是访客在快照生成前就离开了页面。</p><p class="ms-note">共 ' + rec.events.length + ' 个事件。</p>');
        }
        var boxId = 'recBox';
        drawer('屏幕回放 · ' + rec.path,
          '<div id="' + boxId + '" class="ms-rec"></div>' +
          '<p class="ms-note" style="margin-top:10px">共 ' + rec.events.length + ' 个事件 · 录制时间 ' +
          esc(new Date(rec.ts * 1000).toLocaleString('zh-CN', { hour12: false })) + '</p>');

        ensurePlayer().then(function (ok) {
          var box = document.getElementById(boxId);
          if (!box) return;
          if (!ok) {
            box.innerHTML = '<div class="ms-alert"><b>播放器没能加载</b><div style="margin-top:6px">' +
              '静态文件 /rrweb-player.min.js 取不到。检查部署时 public/ 下是否带了 rrweb-player.min.js 与 rrweb-player.css。</div></div>';
            return;
          }
          try {
            // 宽度跟着抽屉走，播放器内部按 4:3 自动缩放
            var w = Math.max(320, Math.min(760, box.clientWidth || 640));
            new window.rrwebPlayer({
              target: box,
              props: {
                events: rec.events,
                width: w,
                height: Math.round(w * 0.68),
                autoPlay: true,
                showController: true,
                speedOption: [1, 2, 4, 8],
                skipInactive: true,
              },
            });
          } catch (e) {
            box.innerHTML = '<div class="ms-alert"><b>回放初始化失败</b><div style="margin-top:6px">' +
              esc(String(e && e.message || e)) + '</div></div>';
          }
        });
      })
      .catch(function () {
        drawer('屏幕回放', '<p class="ms-note">读取录制失败，请稍后重试。</p>');
      });
  },

  copySnippet: function () {
    var code = document.querySelector('code.ms-code');
    var t = code ? code.textContent : '';
    if (navigator.clipboard) {
      navigator.clipboard.writeText(t).then(function () { alert('已复制。粘到网站 </head> 前即可，以后不用再改。'); });
    } else { prompt('复制下面这段代码', t); }
  },

  saveFeatures: function () {
    var f = [].slice.call(document.querySelectorAll('input[data-f]'))
      .filter(x => x.checked).map(x => x.dataset.f);
    fetch('/api/sites/' + S.site, {
      method: 'PATCH', headers: { 'content-type': 'application/json' },
      credentials: 'same-origin', body: JSON.stringify({ features: f }),
    }).then(r => r.json()).then(function (j) {
      var m = document.getElementById('cfgMsg');
      if (m) m.textContent = j.ok ? '已保存，1 分钟内全网生效（你的网站不用改）' : (j.err || '保存失败');
    });
  },

  /**
   * 生成公开看板链接（P0-9）
   * 生成后直接把地址放进剪贴板 —— 用户要的就是"发出去"，
   * 让他再从页面里手动选中复制一遍是多余的一步。
   */
  newShare: function () {
    fetch('/api/sites/' + S.site + '/share', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      credentials: 'same-origin', body: JSON.stringify({ name: '公开看板' }),
    }).then(r => r.json()).then(function (j) {
      if (!j.ok) { alert(j.err || '生成失败'); return; }
      try { navigator.clipboard.writeText(j.url); } catch (e) { /* 非安全上下文会抛，忽略 */ }
      location.reload();
    });
  },

  revokeShare: function (token) {
    if (!confirm('撤销这条公开链接？撤销后对方立即打不开，已发的链接就是死链。')) return;
    fetch('/api/sites/' + S.site + '/share/' + encodeURIComponent(token), {
      method: 'DELETE', credentials: 'same-origin',
    }).then(r => r.json()).then(function (j) {
      if (!j.ok) { alert(j.err || '撤销失败'); return; }
      location.reload();
    });
  },

  /**
   * 一键开启屏幕录制
   *
   * 录屏是这套系统里唯一"体积大、增长快、默认必须关"的采集项，
   * 所以这个按钮不能是"点了就开"，必须先把代价说清楚：
   *   · 保留 30 天，到期自动清理
   *   · 每段约 50 KB，采样率决定量级
   *   · 每访客最多 2 段（浏览器计数永不清零），所以总量有天花板
   *
   * 采样率给 5%：用户既然要求"默认都不打开"，开启时也按最保守的给。
   * 需要更多样本可以到「配置」页调高。
   */
  enableRec: function (btn) {
    var ok = confirm(
      '开启屏幕录制？\n\n' +
      '· 录制 = 访客操作录像，可以回放、能看清卡在哪一步\n' +
      '· 采样 5%：大约每 20 次页面加载抽 1 次录\n' +
      '· 每段约 50 KB，每个访客最多录 2 段\n' +
      '· 自动保留 30 天，到期清理，不需要你管\n\n' +
      '10 万 PV 的站，5% 采样约每月 2 GB。\n' +
      '随时可以在「配置」页调采样率或关掉。'
    );
    if (!ok) return;

    if (btn) { btn.disabled = true; btn.textContent = '正在开启…'; }
    fetch('/api/sites/' + S.site, {
      method: 'PATCH', headers: { 'content-type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify({ features: 'ev,heat,depth,rec', record_rate: 5 }),
    }).then(function (r) { return r.json(); }).then(function (j) {
      if (j && j.ok) {
        alert('已开启（采样 5%）。\n\n1 分钟内生效，你的网站不用改任何代码。\n有人访问之后，新的录制会出现在这个列表里。');
        load('record');
      } else {
        alert('开启失败：' + ((j && j.err) || '未知原因'));
        if (btn) { btn.disabled = false; btn.textContent = '开启屏幕录制'; }
      }
    }).catch(function () {
      alert('开启失败，请检查网络后重试');
      if (btn) { btn.disabled = false; btn.textContent = '开启屏幕录制'; }
    });
  },

  closeDrawer: function () { document.getElementById('drawer').classList.remove('on'); },
});

// 首屏：图表在 DOM 就绪后画
drawCharts(document);
// 首屏也要画热力图：直接打开 /admin?p=heatmap 或刷新页面时，
// 只有这里的调用能触发，否则热区一片空白（之前只在切面板时调，漏了首屏）。
paintHeat();
// 首屏是热力图页时，按数据里的 snap 标记决定底图来源
/* ── 侧栏滚动位置记忆 ────────────────────────────────────────
 *
 * 老吕 2026-11-25：「左侧导航栏已经拉到合适的位置，右侧操作后，左侧又回到了顶部。」
 *
 * `.ms-side` 是独立滚动容器（height:100vh-head、overflow-y:auto），
 * 而点菜单是整页跳转 —— 浏览器只恢复文档的滚动位置，容器内部的 scrollTop 一律归 0。
 *
 * 存 sessionStorage：同一个标签页里翻来翻去要记住；换标签页从顶部开始。
 * 只在滚动停下和点菜单时写，不监听每一次 scroll（一秒几十次，白耗且同步 API 卡主线程）。
 */
(function initSideScroll() {
  var side = document.querySelector('.ms-side');
  if (!side) return;
  var KEY = 'stat.sideScroll';
  function save() {
    try { sessionStorage.setItem(KEY, String(side.scrollTop)); } catch (e) { /* 隐私模式 */ }
  }
  try {
    var v = Number(sessionStorage.getItem(KEY) || 0);
    if (v > 0 && getComputedStyle(side).overflowY === 'auto') side.scrollTop = v;
  } catch (e) { /* 同上 */ }
  var t = 0;
  side.addEventListener('scroll', function () {
    clearTimeout(t);
    t = setTimeout(save, 150);
  }, { passive: true });
  side.addEventListener('click', function (e) {
    var a = e.target.closest ? e.target.closest('a[href]') : null;
    if (a) save();
  });
})();

(function initHeatBase() {
  var el = document.getElementById('heatData');
  if (!el) return;
  var d;
  try { d = JSON.parse(el.textContent); } catch (e) { return; }
  if (!S.heatBaseMode) {
    if (d.snap) renderSnapshot(d);
    else S.heatBaseMode = 'iframe';
  }
})();

// 备用底图 iframe 的加载结果只能在 JS 里监听：
// 原来写在 HTML 的 onload="MS.heatFrameOk()" 上，而 iframe 的 about:blank 是立刻加载完的，
// 那时 admin.js 还没执行，浏览器就抛 "MS is not defined"，整页报警告。
(function bindHeatFrame() {
  var f = document.getElementById('heatFrame');
  if (!f) return;
  f.addEventListener('load', function () {
    var src = f.getAttribute('src') || '';
    if (!src || src === 'about:blank') return;   // 占位加载，不算数
    MS.heatFrameOk();
  });
})();

window.addEventListener('resize', function () {
  clearTimeout(window.__rz);
  window.__rz = setTimeout(function () {
    drawCharts(document);
    if (S.active === 'heatmap') paintHeat();
  }, 200);
});

/**
 * 语言下拉：点外面收起、按 Esc 收起
 *
 * <details> 自己只会在再点一次 summary 时收起。用户点旁边一下就期望它关掉，
 * 这里补上。不加也没坏处（菜单里的每一条都是真链接），所以是增强而非前提。
 */
(function langDropdown() {
  var dd = document.getElementById('langDD');
  if (!dd) return;
  document.addEventListener('click', function (e) {
    if (!dd.open) return;
    if (!dd.contains(e.target)) dd.open = false;
  });
  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' && dd.open) {
      dd.open = false;
      var sum = dd.querySelector('summary');
      if (sum) sum.focus();
    }
  });
})();

/**
 * 版本自动更新
 *
 * 后台改完代码、服务重启后，用户那个标签页里的 admin.js 还是旧的
 * （切菜单是 AJAX，不会重新加载脚本），于是"改了但没生效"。
 * 这里定期问一下服务端版本号，不一致就自己刷新，用户什么都不用做。
 *
 * 只在面板空闲时刷新，且避开正在看回放的抽屉，免得打断。
 */
(function autoReloadOnNewBuild() {
  var mine = B.build || '';
  if (!mine) return;                       // 老页面没有版本号，跳过
  setInterval(function () {
    var drawer = document.getElementById('drawer');
    if (drawer && drawer.classList.contains('on')) return;   // 正在看回放，别打断
    fetch('/api/health', { credentials: 'same-origin', cache: 'no-store' })
      .then(function (r) { return r.json(); })
      .then(function (j) {
        if (j && j.build && j.build !== mine) location.reload();
      })
      .catch(function () { /* 网络抖动忽略 */ });
  }, 45000);
})();

})();

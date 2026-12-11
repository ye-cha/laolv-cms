
(function () {
'use strict';

var B = window.MS_BOOT || {};
var S = {
  site: B.siteId,
  domain: B.domain || '',
  baseUrl: B.baseUrl || '',   
  range: B.range || 'today',
  active: B.active || 'overview',
  from: null, to: null,
  share: new URLSearchParams(location.search).get('share') || '',
  
  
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
  page: { limit: 15, offset: 0 },   
  filter: {},        
  metric: {},        
  geo: 'region',     
  win: 5,            
  hmode: 'click',    
  cmp: false,        
  months: '12',      
  heatBase: true,    
};
var MS = window.MS = {};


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

  
  var avail = Math.max(320, stage.clientWidth - 22);
  var scale = Math.min(1, avail / pw);
  fit.style.width = Math.round(pw * scale) + 'px';
  fit.style.height = Math.round(ph * scale) + 'px';
  fit.style.overflow = 'hidden';

  var showBase = S.heatBase !== false;
  
  
  
  var canvas0 = document.getElementById('heatSnap');
  if (canvas0) {
    canvas0.style.width = pw + 'px';
    canvas0.style.height = ph + 'px';
    canvas0.style.transform = 'scale(' + scale + ')';
    canvas0.style.display = (showBase && S.heatBaseMode === 'snapshot') ? 'block' : 'none';
  }
  
  if (frame) {
    frame.style.width = pw + 'px';
    frame.style.height = ph + 'px';
    frame.style.transform = 'scale(' + scale + ')';
    
    
    
    
    
    if (!showBase || S.heatBaseMode === 'snapshot' || S.heatBaseMode === 'none') frame.style.display = 'none';
    else if (frame.getAttribute('src') !== 'about:blank') frame.style.display = 'block';
  }
  
  stage.classList.toggle('ms-heat-grid-bg', !showBase || S.heatBaseMode === 'none');

  
  
  
  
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


function renderSnapshot(d) {
  var holder = document.getElementById('heatSnap');
  if (!holder) return;
  S.heatSnapDrawn = true;

  
  
  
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
    rep.pause(0);   
  } catch (e) {
    return fallbackToIframe();
  }

  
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

    
    var wrap = holder.querySelector('.replayer-wrapper');
    if (wrap) {
      wrap.style.width = W + 'px';
      wrap.style.height = H + 'px';
      wrap.style.transform = 'none';
      wrap.style.overflow = 'hidden';
    }

    
    var live = document.getElementById('heatFrame');
    if (live) live.style.display = 'none';

    S.heatBaseMode = 'snapshot';
    layoutHeat();    
    paintHeat();     

    
    
    
    
    
    verifySnapDrawn(ifr, 0);
  })();
}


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

function pageLink(path) {
  var raw = String(path || '/');
  var full;
  if (/^https?:\/\//i.test(raw)) full = raw;
  else {
    
    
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
    
    
    if (S.visit.vtype) extra += '&vtype=' + encodeURIComponent(S.visit.vtype);
    if (S.visit.city) extra += '&city=' + encodeURIComponent(S.visit.city);
    if (S.visit.term) extra += '&term=' + encodeURIComponent(S.visit.term);
    if (S.visit.nospam === '0') extra += '&nospam=0';
    
    if (S.visit.host) extra += '&host=' + encodeURIComponent(S.visit.host);
    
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
  
  for (var k in S.metric) if (S.metric[k]) extra += '&m_' + k + '=' + encodeURIComponent(S.metric[k]);
  return '/panel?' + base() + '&p=' + encodeURIComponent(panel) + extra;
}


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



var PALETTE = ['#1690ff', '#12b76a', '#f79009', '#f04438', '#7a5af8', '#06aed4', '#ee46bc', '#84cc16', '#64748b', '#0e9384'];

function specOf(el) {
  var raw = el.dataset.spec;
  if (!raw) {
    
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
      
      if (s.values.length <= 31) {
        s.values.forEach(function (v, i) {
          x.beginPath(); x.arc(X(i), Y(v), 2.4, 0, Math.PI * 2);
          x.fillStyle = '#fff'; x.fill();
          x.strokeStyle = col; x.lineWidth = 1.6; x.stroke();
        });
      }
    });
  }

  
  x.fillStyle = '#9aa3af'; x.textAlign = 'center';
  thinLabels(labels, plotW).forEach(function (t) {
    if (t.show) x.fillText(String(t.l), X(t.i), H - 9);
  });

  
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

  
  x.textAlign = 'center';
  x.fillStyle = '#1a1d21'; x.font = '600 17px -apple-system,sans-serif';
  x.fillText(fmtNum(total), cx, cy + 2);
  x.fillStyle = '#8a93a0'; x.font = '11px -apple-system,sans-serif';
  x.fillText(sp.centerLabel || '总计', cx, cy + 18);

  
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
    
    var nm = r.l;
    var maxChars = Math.floor(labelW / 7);
    if (nm.length > maxChars) nm = '…' + nm.slice(-(maxChars - 1));
    x.fillStyle = '#5b6472'; x.textAlign = 'right';
    x.fillText(nm, labelW - 8, y + barH - 2);

    var w = Math.max(2, barMax * (r.v / maxV));
    var col = PALETTE[i % PALETTE.length];
    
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
      
      if (window.console && console.warn) console.warn('chart fail', e && e.message);
    }
  });
}


var seq = 0;
function load(panel) {
  if (S.active !== panel) {
    
    S.page = { limit: S.page.limit || 15, offset: 0 };
    S.visit = Object.assign({}, S.visit, { offset: 0 });
  }
  S.active = panel;
  var body = document.getElementById('body');
  var mySeq = ++seq;
  body.style.opacity = '.55';
  fetch(panelUrl(panel), { credentials: 'same-origin' })
    .then(r => {
      
      if (r.status === 403) {
        var h0 = document.getElementById('hint');
        if (h0) h0.textContent = '没有这个站的查看权限，请让管理员授权';
        throw new Error('403');
      }
      return r.text();
    })
    .then(html => {
      if (mySeq !== seq) return; 
      body.innerHTML = html;
      body.style.opacity = '';
      drawCharts(body);
      paintHeat();
      var h = document.getElementById('hint');
      if (h) h.textContent = '';
    })
    .catch(() => { body.style.opacity = ''; });
}


window.addEventListener('resize', function () {
  if (S.active === 'heatmap') paintHeat();
});


function drawer(title, html) {
  document.getElementById('drawerBody').innerHTML = '<h3>' + esc(title) + '</h3>' + html;
  document.getElementById('drawer').classList.add('on');
}







function on(id, ev, fn) {
  var el = document.getElementById(id);
  if (el) el.addEventListener(ev, fn);
}

on('nav', 'click', function (e) {
  var a = e.target.closest('a[data-p]');
  if (!a) return;
  e.preventDefault();

  
  
  
  
  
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
  
  syncUrl();
  load(S.active);
});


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


Object.assign(MS, {
  load: load,

  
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

  
  setPageSize: function (n) {
    var size = parseInt(n, 10) || 15;
    S.page = { limit: size, offset: 0 };
    S.visit = Object.assign({}, S.visit, { limit: size, offset: 0 });
    load(S.active);
  },
  pageTo: function (page) {
    if (page < 1) return;
    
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

  
  setMetric: function (id, m) {
    S.metric = Object.assign({}, S.metric, { [id]: m });
    
    
    load(S.active);
  },

  
  setTrendCmp: function (on) {
    S.cmp = !!on;
    load(S.active);
  },

  
  gaRead: function (inp) {
    var f = inp.files && inp.files[0];
    if (!f) return;
    var ta = document.getElementById('gaText');
    var rd = new FileReader();
    rd.onload = function () {
      var txt = String(rd.result || '').replace(/^\uFEFF/, '');
      if (ta) ta.value = txt;
    };
    rd.onerror = function () {
      if (ta) ta.value = '';
      alert('这个文件读不出来，换个 CSV 试试，或者直接把内容粘到下面的框里。');
    };
    rd.readAsText(f, 'utf-8');
  },

  
  setMonthSpan: function (n) {
    S.months = String(n);
    load(S.active);
  },

  
  setGeo: function (g) {
    S.geo = g;
    load(S.active);
  },

  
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

  
  
  
  logout: function () {
    fetch('/api/logout', { method: 'POST', credentials: 'same-origin' })
      .then(function (r) { return r.json().catch(function () { return {}; }); })
      .then(function (d) { location.href = d.next || '/'; })
      .catch(function () { location.href = '/'; });
  },

  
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

  
  applyVisitFilter: function () {
    const v = id => (document.getElementById(id) || {}).value || '';
    S.visit.path = v('fPath');
    S.visit.cat = v('fCat');
    S.visit.device = v('fDev');
    S.visit.vtype = v('fVtype');
    S.visit.city = v('fCity');
    
    S.visit.host = v('fHost');
    
    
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

  
  heatFrameOk: function () {
    var f = document.getElementById('heatFrame');
    if (!f) return;
    var src = f.getAttribute('src') || '';
    if (!src || src === 'about:blank') return;   

    var ok = true;
    try {
      var d = f.contentDocument;
      
      if (d) ok = !!d.body;
    } catch (e) {
      ok = true;   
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

  
  playRec: function (id) {
    drawer('屏幕回放', '<p class="ms-note">正在读取录制…</p>');
    fetch('/api/sites/' + S.site + '/report?' + base() + '&rec=' + id, { credentials: 'same-origin' })
      .then(r => r.json()).then(function (d) {
        var rec = d.recording;
        if (!rec || !rec.events || !rec.events.length) {
          return drawer('屏幕回放', '<p class="ms-note">这段录制读不出来：可能是空录制（访客刚进页面就关了），或已超过保留期被清理。</p>');
        }
        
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

  
  newShare: function () {
    fetch('/api/sites/' + S.site + '/share', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      credentials: 'same-origin', body: JSON.stringify({ name: '公开看板' }),
    }).then(r => r.json()).then(function (j) {
      if (!j.ok) { alert(j.err || '生成失败'); return; }
      try { navigator.clipboard.writeText(j.url); } catch (e) {  }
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


drawCharts(document);


paintHeat();


(function initSideScroll() {
  var side = document.querySelector('.ms-side');
  if (!side) return;
  var KEY = 'stat.sideScroll';
  function save() {
    try { sessionStorage.setItem(KEY, String(side.scrollTop)); } catch (e) {  }
  }
  try {
    var v = Number(sessionStorage.getItem(KEY) || 0);
    if (v > 0 && getComputedStyle(side).overflowY === 'auto') side.scrollTop = v;
  } catch (e) {  }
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




(function bindHeatFrame() {
  var f = document.getElementById('heatFrame');
  if (!f) return;
  f.addEventListener('load', function () {
    var src = f.getAttribute('src') || '';
    if (!src || src === 'about:blank') return;   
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


(function autoReloadOnNewBuild() {
  var mine = B.build || '';
  if (!mine) return;                       
  setInterval(function () {
    var drawer = document.getElementById('drawer');
    if (drawer && drawer.classList.contains('on')) return;   
    fetch('/api/health', { credentials: 'same-origin', cache: 'no-store' })
      .then(function (r) { return r.json(); })
      .then(function (j) {
        if (j && j.build && j.build !== mine) location.reload();
      })
      .catch(function () {  });
  }, 45000);
})();

})();

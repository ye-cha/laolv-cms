'use strict';
const { t } = require('../lib/i18n');
const { asset } = require('../lib/build');

const ESC_MAP = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
function esc(s) {
  const v = String(s == null ? '' : s);
  if (!/["'&<>]/.test(v)) return v;
  return v.replace(/["'&<>]/g, c => ESC_MAP[c]);
}

const NF = new Map();
function fmt(n) {
  if (n == null) return '-';
  const v = Number(n);
  if (!Number.isFinite(v)) return '-';
  if (Number.isInteger(v) && Math.abs(v) < 1e15) {
    const neg = v < 0;
    const s = String(neg ? -v : v);
    let out = '';
    for (let i = 0; i < s.length; i++) {
      const left = s.length - i;
      out += s[i];
      if (left > 1 && (left - 1) % 3 === 0) out += ',';
    }
    return neg ? '-' + out : out;
  }
  const loc = require('../lib/i18n').currentLocale() === 'en' ? 'en-US' : 'zh-CN';
  let nf = NF.get(loc);
  if (!nf) { nf = new Intl.NumberFormat(loc); NF.set(loc, nf); }
  return nf.format(v);
}
function pct(v) {
  if (v == null || !Number.isFinite(Number(v))) return '-';
  const n = Number(v);
  return (n * 100).toFixed(n >= 0.1 ? 1 : 2) + '%';
}
function dur(sec) {
  if (sec == null) return '-';
  const s = Math.max(0, Math.round(Number(sec)));
  if (s < 60) return t('{n} 秒', { n: s });
  if (s < 3600) return t('{m} 分 {s} 秒', { m: Math.floor(s / 60), s: s % 60 });
  return t('{h} 时 {m} 分', { h: Math.floor(s / 3600), m: Math.floor((s % 3600) / 60) });
}
function bar(n, total) {
  const w = total ? Math.max(2, Math.round((n / total) * 100)) : 2;
  return `<span class="ms-bar"><i style="width:${w}%"></i><span>${pct(total ? n / total : 0)}</span></span>`;
}
function empty(title, hint) {
  return `<div class="ms-empty"><b>${esc(title)}</b>${esc(hint || '')}</div>`;
}

function table(cols, rows, opt = {}) {
  if (!rows || !rows.length) return empty(opt.emptyTitle || t('没有数据'), opt.emptyHint || '');
  const head = '<thead><tr>' + cols.map(c =>
    `<th${c.num ? ' class="num"' : ''}${c.w ? ` style="width:${c.w}"` : ''}>${esc(c.t)}</th>`
  ).join('') + '</tr></thead>';
  const body = '<tbody>' + rows.map(r =>
    '<tr>' + cols.map(c => {
      const raw = c.render ? c.render(r) : esc(r[c.k]);
      const cls = [c.num ? 'num' : '', c.cls || ''].filter(Boolean).join(' ');
      return `<td${cls ? ` class="${cls}"` : ''}>${raw}</td>`;
    }).join('') + '</tr>'
  ).join('') + '</tbody>';

  let foot = '';
  if (opt.sum) {
    const sum = opt.sum;
    const cells = cols.map((c, i) => {
      if (i === 0) return '<td class="ms-sum-l">' + esc(t('合计')) + '</td>';
      if (sum !== 'auto' && sum[c.k] !== undefined) {
        const v = sum[c.k];
        return `<td class="num ms-sum">${typeof v === 'function' ? v(rows) : v}</td>`;
      }
      if (sum !== 'auto') return '<td class="num ms-sum na">-</td>';
      if (c.sumMode === 'none') return '<td class="num ms-sum na" title="' + esc(t('去重人数不能跨天相加')) + '">-</td>';
      const key = c.sumKey || c.k;
      if (!key) return '<td class="num ms-sum na">-</td>';
      if (!c.num) return '<td class="num ms-sum na">-</td>';
      const tot = rows.reduce((a, r) => a + (Number(r[key]) || 0), 0);
      return `<td class="num ms-sum">${fmt(tot)}</td>`;
    }).join('');
    foot = `<tfoot><tr>${cells}</tr></tfoot>`;
  }
  return `<table class="ms-t">${head}${body}${foot}</table>`;
}

function card(title, inner, sub) {
  return `<div class="ms-card"><h2 class="ms-h2">${title}${sub ? `<small>${esc(sub)}</small>` : ''}</h2>${inner}</div>`;
}

function kpis(list) {
  return '<div class="ms-kpis">' + list.map(a =>
    `<div class="ms-kpi${a[3] ? ' accent' : ''}"><div class="k">${esc(a[0])}</div>` +
    `<div class="v"${a[4] ? ` id="${a[4]}"` : ''}>${a[1]}</div>` +
    (a[2] ? `<div class="s">${esc(a[2])}</div>` : '') + '</div>'
  ).join('') + '</div>';
}

function chart(id, kindOrSpec, labels, values, extra) {
  let spec;
  if (kindOrSpec && typeof kindOrSpec === 'object') {
    spec = kindOrSpec;
  } else {
    spec = { kind: kindOrSpec || 'line', labels: labels || [], series: [{ name: '', values: values || [] }] };
    if (extra && typeof extra === 'object') Object.assign(spec, extra);
  }
  if (!spec.kind) spec.kind = 'line';
  if (!Array.isArray(spec.series)) spec.series = [];
  spec.series = spec.series.filter(s => s && Array.isArray(s.values));
  return `<canvas id="${id}" class="ms-chart" data-kind="${esc(spec.kind)}"` +
    ` data-spec="${esc(JSON.stringify(spec))}"></canvas>`;
}

function lineChart(id, labels, series, opt = {}) {
  return chart(id, { kind: 'line', labels, series, legend: series.length > 1, ...opt });
}

function pieChart(id, rows, opt = {}) {
  return chart(id, {
    kind: 'pie',
    labels: (rows || []).map(r => r.k || r.name || r.key),
    series: [{ name: opt.name || '', values: (rows || []).map(r => r.pv || r.n || r.value || 0) }],
    height: opt.height || 260,
    maxSlices: opt.maxSlices || 8,
    ...opt,
  });
}

function hbarChart(id, rows, opt = {}) {
  return chart(id, {
    kind: 'hbar',
    labels: (rows || []).map(r => r.k || r.name || r.key || r.path),
    series: [{ name: opt.name || '', values: (rows || []).map(r => r.pv || r.n || r.value || 0) }],
    height: opt.height || Math.max(160, Math.min(420, (rows || []).length * 26 + 30)),
    ...opt,
  });
}


const CAT_LABEL = {
  direct: '直接访问', search: '搜索引擎', ai: 'AI 引荐', social: '社交',
  referral: '外部链接', internal: '站内跳转', campaign: 'UTM 活动',
  spam: '垃圾来路',
  bot: '其他爬虫', bot_ai: 'AI 爬虫', bot_search: '搜索引擎蜘蛛', bot_fake: '伪造爬虫',
  bot_masked: '伪装流量',
};

const catLabel = c => (CAT_LABEL[c] ? t(CAT_LABEL[c]) : (c || '-'));
const totalOf = (arr, k = 'pv') => (arr || []).reduce((a, r) => a + (r[k] || 0), 0);

function originOf(site) {
  const s = (typeof site === 'string') ? { domain: site } : (site || {});
  const bu = String(s.base_url || '').trim().replace(/\/$/, '');
  if (/^https?:\/\//i.test(bu)) return bu;
  if (bu) return 'http://' + bu;            
  const d = String(s.domain || '').replace(/^https?:\/\//, '').replace(/\/$/, '');
  if (!d) return '';
  return (/:\d+$/.test(d) ? 'http://' : 'https://') + d;
}

function pageLink(site, path, opt = {}) {
  const raw = String(path || '/');
  let full;
  if (/^https?:\/\//i.test(raw)) full = raw;
  else {
    
    const host = String(opt.host || '').trim().toLowerCase();
    const base = originOf(host ? { domain: host } : site);
    full = base ? `${base}${raw.startsWith('/') ? '' : '/'}${raw}` : raw;
  }
  const label = opt.pathOnly ? raw : full.replace(/^https?:\/\//, '');
  const cls = 'ms-link' + (opt.cls ? ' ' + opt.cls : '');
  return `<a class="${cls}" href="${esc(full)}" target="_blank" rel="noopener noreferrer" title="${esc(full)}">${esc(label)}</a>`;
}

const SEARCH_SERP = {
  baidu: 'https://www.baidu.com/s?wd=',
  so360: 'https://www.so.com/s?q=',
  so: 'https://www.so.com/s?q=',            
  sogou: 'https://www.sogou.com/web?query=',
  sm: 'https://m.sm.cn/s?q=',
  toutiao: 'https://so.toutiao.com/search?keyword=',
  google: 'https://www.google.com/search?q=',
  bing: 'https://www.bing.com/search?q=',
  duckduckgo: 'https://duckduckgo.com/?q=',
  yandex: 'https://yandex.com/search/?text=',
  yahoo: 'https://search.yahoo.com/search?p=',
  naver: 'https://search.naver.com/search.naver?query=',
  ecosia: 'https://www.ecosia.org/search?q=',
  brave: 'https://search.brave.com/search?q=',
  startpage: 'https://www.startpage.com/sp/search?query=',
};

function searchUrl(engine, term) {
  const base = SEARCH_SERP[String(engine || '').toLowerCase().replace(/^www\./, '')];
  const q = String(term == null ? '' : term).trim();
  if (!base || !q) return '';
  return base + encodeURIComponent(q);
}

function safeExternal(href) {
  const v = String(href == null ? '' : href).trim();
  if (!/^https?:\/\//i.test(v)) return '';
  try {
    const u = new URL(v);
    return u.hostname ? u.href : '';
  } catch (e) { return ''; }
}

const SENSITIVE_Q = /(^|&)(token|access_token|refresh_token|id_token|jwt|sig|signature|session|sessionid|auth|authorization|pwd|password|passwd|secret|apikey|api_key|key|code)=/i;
function cleanRef(href) {
  const full = safeExternal(href);
  if (!full) return '';
  try {
    const u = new URL(full);
    if (SENSITIVE_Q.test(u.search.replace(/^\?/, ''))) u.search = '';
    return u.href;
  } catch (e) { return ''; }
}

function srcLink(href, label, opt = {}) {
  const full = cleanRef(href);
  const text = esc(label == null ? '' : label);
  if (!full) return text;
  const cls = 'ms-link' + (opt.cls ? ' ' + opt.cls : '');
  const custom = String(opt.title || '');
  const tip = custom ? (cleanRef(custom) || custom) : full;
  const title = tip.length > 160 ? tip.slice(0, 158) + '…' : tip;
  return `<a class="${cls}" href="${esc(full)}" target="_blank" rel="noopener noreferrer"` +
    ` title="${esc(title)}">${text}</a>`;
}

function refPath(ref, pages, times) {
  let u;
  try { u = new URL(cleanRef(ref)); } catch (e) { return ''; }
  const p = u.pathname;
  if (!p || p === '/') return '';
  const full = p + u.search;
  const shown = full.length > 34 ? full.slice(0, 33) + '…' : full;
  const bits = [];
  if (pages > 1) bits.push(`这个来源共 ${pages} 个不同页面`);
  if (times) bits.push(`这一页 ${times} 次`);
  const more = bits.length ? `（${bits.join('，')}）` : '';
  return `<span class="ms-refpath" title="${esc('来路页面：' + full + more)}">${esc(shown)}</span>`;
}

const DEAD_JUMP_RE = /^\/(link|clck|ck\/a|redirect|url)\/?$/i;   
function serpLink(engine, term, ref) {
  const q = String(term == null ? '' : term).trim();
  const raw = String(ref == null ? '' : ref);
  if (raw && q) {
    try {
      const u = new URL(raw);
      const dead = DEAD_JUMP_RE.test(u.pathname);
      let hasTerm = false;
      try { hasTerm = decodeURIComponent(u.search).includes(q); } catch (e) { hasTerm = raw.includes(encodeURIComponent(q)); }
      if (!dead && hasTerm && safeExternal(raw)) return u.href;
    } catch (e) {  }
  }
  return searchUrl(engine, q);
}

function vidCell(vid, opt = {}) {
  const v = String(vid || '');
  if (!v) return '<span class="muted">-</span>';
  const cls = 'ms-vid' + (opt.short ? ' short' : '');
  return `<a class="${cls}" href="#" onclick="MS.visitor('${esc(v)}');return false" title="访客标识：${esc(v)}（点击看这个人的全部来访）">${esc(v)}</a>`;
}

module.exports = { esc, fmt, pct, dur, bar, empty, table, card, kpis, chart, lineChart, pieChart, hbarChart, asset,
  catLabel, totalOf, CAT_LABEL, pageLink, vidCell, originOf,
  SEARCH_SERP, searchUrl, safeExternal, cleanRef, srcLink, serpLink, refPath };

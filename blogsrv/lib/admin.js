'use strict';

const { esc } = require('./md');
const A = require('./admin-db');
const D = require('./db');
const TIME = require('./time');   
const T = require('./theme');   


const SITE = () => {
  try {
    const b = require('./blog-host').current();
    if (b && String(b.kind || '') === 'corp') {
      const br = String(D.opt('corp.brand', '') || '').trim();
      if (br) return br;
      if (b.title) return String(b.title);
    }
  } catch (e) {  }
  return D.opt('site.name', '老吕') || '老吕';
};


const INST = require('./installed');


function menuInUse() {
  const out = [];
  try {
    const d = D.open();
    
    let bid = 1;
    try { bid = Number(A.blogId()) || 1; } catch (e) { bid = 1; }
    const n = d.prepare("SELECT COUNT(*) c FROM contents WHERE type='page' AND deleted_at IS NULL"
      + " AND COALESCE(blog_id,1) = ?").get(bid);
    if (Number(n && n.c) > 0) out.push('pages');
  } catch (e) {  }
  return out;
}


function menu(role, tenant, platform, kind) {
  const r = INST.resolve();
  
  let force = [];
  try {
    const raw = String(D.opt('admin.menu_force', '') || '').trim();
    if (raw) force = raw.split(',').map(x => x.trim()).filter(Boolean);
  } catch (e) { force = []; }
  return INST.menuFor({
    installed: r.installed,
    status: moduleStatus(),
    
    role: role || 'admin',
    
    grant: (role || 'admin') === 'author' ? ['comments'] : [],
    tenant: !!tenant,
    
    kind: String(kind || '').trim().toLowerCase() || (() => {
      try { const b = require('./blog-host').current(); return b ? String(b.kind || 'blog') : ''; }
      catch (e) { return ''; }
    })(),
    
    platform: !!platform,
    force,
    inUse: menuInUse(),
  });
}

let _status = {};
let _statusAt = 0;

function moduleStatus() {
  return _status;
}

function statusAge() {
  return _statusAt ? Math.round((Date.now() - _statusAt) / 1000) : null;
}

function refreshStatus(timeoutMs) {
  const r = INST.resolve();
  const jobs = [];
  for (const key of r.installed) {
    const p = INST.MODULES[key] && INST.MODULES[key].probe;
    if (!p || !p.url) continue;                      
    jobs.push([key, (p.env && process.env[p.env]) || p.url]);
  }
  if (!jobs.length) { _status = {}; _statusAt = Date.now(); return Promise.resolve(_status); }

  const budget = Number(timeoutMs || 800);
  return Promise.all(jobs.map(([key, url]) => new Promise(resolve => {
    const ctl = new AbortController();
    const t = setTimeout(() => { ctl.abort(); resolve([key, 'down']); }, budget);
    fetch(url, { method: 'GET', signal: ctl.signal })
      .then(resp => resolve([key, (resp.ok || resp.status === 204) ? 'ok' : 'down']))
      .catch(() => resolve([key, 'down']))
      .finally(() => clearTimeout(t));
  }))).then(pairs => {
    const next = { ..._status };
    for (const [k, v] of pairs) next[k] = v;
    _status = next; _statusAt = Date.now();
    return _status;
  }).catch(() => _status);
}

const ICONS = {
  dash: '<path d="M3 3h6v6H3zM11 3h6v4h-6zM11 9h6v8h-6zM3 11h6v6H3z"/>',
  post: '<path d="M4 4h12v3H4zM4 9h12M4 13h12M4 17h7"/>',
  media: '<rect x="3" y="4" width="14" height="12" rx="1.5"/><circle cx="7" cy="8" r="1.4"/><path d="M3 13l4-3 3 2.5 3-2.5 4 3.5"/>',
  page: '<path d="M5 3h7l3 3v11H5z"/><path d="M12 3v3h3"/>',
  comment: '<path d="M3 5h14v9H8l-4 3v-3H3z"/>',
  globe: '<circle cx="10" cy="10" r="7"/><path d="M3 10h14M10 3c2.5 2.5 2.5 11.5 0 14M10 3c-2.5 2.5-2.5 11.5 0 14"/>',
  appearance: '<path d="M10 3a7 7 0 100 14 2 2 0 001.6-3.2 2 2 0 011.6-3.2h1.6A3.2 3.2 0 0018 7.4 4.4 4.4 0 0013.6 3z"/><circle cx="6.6" cy="8" r=".9" fill="currentColor"/><circle cx="9.4" cy="5.6" r=".9" fill="currentColor"/>',
  users: '<circle cx="8" cy="7" r="3"/><path d="M2.5 17c0-3 2.5-4.6 5.5-4.6s5.5 1.6 5.5 4.6"/><path d="M14 5.2a2.7 2.7 0 010 5M16.4 17c0-2-.6-3.2-1.6-4"/>',
  settings: '<circle cx="10" cy="10" r="2.6"/><path d="M10 2.6v2M10 15.4v2M2.6 10h2M15.4 10h2M4.8 4.8l1.4 1.4M13.8 13.8l1.4 1.4M15.2 4.8l-1.4 1.4M6.2 13.8l-1.4 1.4"/>',
  view: '<path d="M1.8 10S4.6 4.6 10 4.6 18.2 10 18.2 10 15.4 15.4 10 15.4 1.8 10 1.8 10z"/><circle cx="10" cy="10" r="2.4"/>',
  bbs: '<path d="M3.4 4.6h13.2v8.2H8.6L5 15.8v-3H3.4z"/><path d="M6.4 7.6h7.2M6.4 10.2h4.6"/>',
  shield: '<path d="M10 2.6 4.2 4.9v4.7c0 3.5 2.4 6.5 5.8 7.7 3.4-1.2 5.8-4.2 5.8-7.7V4.9L10 2.6Z"/><path d="M7.5 9.9 9.4 11.8l3.3-3.5"/>',
  upload: '<path d="M10 13.4V3.6M6.2 7.4 10 3.6l3.8 3.8"/><path d="M3.6 12.6v3.8h12.8v-3.8"/>',
  dir: '<path d="M4 3.6h4.6v12.8H4zM9.6 3.6h4.6v12.8H9.6z"/><path d="M15.4 5.2l2.6.6-2.8 10.4-2.6-.6"/>',
  list: '<path d="M3 5h2M7 5h10M3 10h2M7 10h10M3 15h2M7 15h10"/>',
  download: '<path d="M10 3.6v9.8M6.2 9.8 10 13.6l3.8-3.8"/><path d="M3.6 16.4h12.8"/>',
  plug: '<path d="M7 3v4M13 3v4"/><path d="M5 7h10v3a5 5 0 01-10 0z"/><path d="M10 15v2.4"/>',
  code: '<path d="M6.4 6.6 3 10l3.4 3.4M13.6 6.6 17 10l-3.4 3.4"/><path d="M11.4 4.4 8.6 15.6"/>',
  theme: '<rect x="3" y="3.6" width="14" height="12.8" rx="1.4"/><path d="M3 7.4h14M7.6 7.4v9"/>',
  
  help: '<circle cx="10" cy="10" r="7.2"/><path d="M7.9 8.1a2.2 2.2 0 013.9 1.3c0 1.5-1.9 1.7-1.9 3.1"/><circle cx="9.9" cy="15" r=".95" fill="currentColor" stroke="none"/>',
  
  mail: '<rect x="2.8" y="4.6" width="14.4" height="10.8" rx="1.5"/><path d="M3.2 6 10 10.6 16.8 6"/>',
  
  member: '<rect x="4.6" y="8.8" width="10.8" height="7.6" rx="1.5"/><path d="M7.2 8.8V6.7a2.8 2.8 0 015.6 0v2.1"/><circle cx="10" cy="12.4" r="1.1" fill="currentColor" stroke="none"/>',
};

function icon(name, size = 18) {
  const d = ICONS[name] || ICONS.dash;
  return `<svg viewBox="0 0 20 20" width="${size}" height="${size}" fill="none" stroke="currentColor"
    stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
}



function newBtn(kind) {
  const r = INST.resolve();
  const has = k => (r.installed || []).includes(k);
  
  if (has('corp') && (String(kind || '').toLowerCase() === 'corp' || !has('blog'))) {
    return '<a class="abar-new" href="/admin/corp/products">＋ 添加茶品</a>';
  }
  return '<a class="abar-new" href="/admin/posts/new">＋ 写文章</a>';
}


function productSwitch(o) {
  try {
    const me = o && o.me;
    if (!me || !me.id) return '';
    const BH = require('./blog-host');
    const base = String(BH.baseDomain() || '');
    if (!base) return '';
    const list = BH.blogListOfUser(me.id) || [];
    if (list.length < 2) return '';                 
    const cur = BH.current() || {};
    const curId = Number(cur.id || 0);
    const ORDER = { blog: 1, corp: 2 };
    const NAME = { blog: '博客', corp: '企业站' };
    
    const kindCount = {};
    for (const b of list) {
      const k = String(b.kind || '') === 'corp' ? 'corp' : 'blog';
      kindCount[k] = (kindCount[k] || 0) + 1;
    }
    const items = list.slice()
      .sort((a, b) => (ORDER[String(a.kind || 'blog')] || 9) - (ORDER[String(b.kind || 'blog')] || 9)
        || (Number(a.id) || 0) - (Number(b.id) || 0))
      .map(b => {
        const k = String(b.kind || '') === 'corp' ? 'corp' : 'blog';
        const own = String(b.title || '').trim();
        const label = (kindCount[k] > 1 && own) ? own : NAME[k];
        const sub = String(b.subdomain || '');
        const title = NAME[k] + ' · ' + sub + '.' + base;
        if (Number(b.id) === curId) {
          return `<span class="on" title="${esc(title)}">${esc(label)}</span>`;
        }
        return `<a href="https://${esc(sub)}.${esc(base)}/admin" title="${esc(title)}">${esc(label)}</a>`;
      }).join('');
    if (!items) return '';
    return `<div class="am-prod" aria-label="切换产品">${items}</div>`;
  } catch (e) {
    
    console.error('[admin] 产品切换器渲染失败：' + (e && e.message));
    return '';
  }
}


function kindSwitch(o) {
  try {
    
    const cur = String((o && o.kind) || '').toLowerCase();
    if (cur !== 'blog' && cur !== 'corp') return '';
    const r = INST.resolve();
    const has = k => (r.installed || []).includes(k);
    if (!has('blog') || !has('corp')) return '';      
    
    const LABEL = { blog: ['博客', '博客', '博客后台'], corp: ['企业站', '企业', '企业站后台'] };
    const items = ['blog', 'corp'].map(k => {
      const L = LABEL[k];
      const inner = `<span class="am-k-long">${esc(L[0])}</span><span class="am-k-s">${esc(L[1])}</span>`;
      return k === cur
        ? `<span class="on" aria-current="true" title="${esc(L[2])}">${inner}</span>`
        
        : `<a href="/admin?as=${k}" title="切到${esc(L[2])}">${inner}</a>`;
    }).join('');
    return `<div class="am-prod am-kind" aria-label="切换后台">${items}</div>`;
  } catch (e) {
    
    console.error('[admin] 后台切换器渲染失败：' + (e && e.message));
    return '';
  }
}



function channelBar(o) {
  const r = INST.resolve();
  const has = k => (r.installed || []).includes(k);
  const active = String(o.active || '');

  
  const DEFS = [
    { k: 'blog', label: '博客', icon: 'post', href: '/admin', owned: ['dash', 'posts', 'pages', 'media', 'taxonomy', 'blogset', 'comments', 'import', 'appearance'] },
    { k: 'corp', label: '企业站', icon: 'globe', href: '/admin/corp', owned: ['corp', 'plugins'] },
    { k: 'bbs', label: '论坛', icon: 'bbs', href: '/admin/bbs', owned: ['bbs'] },
    { k: 'dir', label: '博客集', icon: 'dir', href: '/admin/dir', owned: ['dir'] },
    { k: 'theme', label: '主题站', icon: 'theme', href: '/admin/theme', owned: ['theme'] },
    { k: 'code', label: '源码站', icon: 'code', href: '/admin/code', owned: ['code'] },
    { k: 'stat', label: '统计', icon: 'shield', href: '/admin/platform', owned: ['platform'] },
  ];

  const list = DEFS.filter(d => has(d.k));
  if (list.length < 2) return '';                 

  const chips = list.map(d => {
    const on = d.owned.includes(active);
    const st = (o.moduleStatus && o.moduleStatus[d.k]) || '';
    
    const dot = st === 'down' ? '<i class="achan-dot" title="服务连不上"></i>' : '';
    if (on) return `<span class="achan-i on" aria-current="page">${icon(d.icon, 14)}<b>${esc(d.label)}</b></span>`;
    return `<a class="achan-i" href="${esc(d.href)}" title="${esc(d.label)}">${icon(d.icon, 14)}<span>${esc(d.label)}</span>${dot}</a>`;
  }).join('');

  return `<nav class="achan" aria-label="频道切换">${chips}</nav>`;
}

function switchBar(o) {
  const kinds = (() => {
    try {
      const me = o && o.me;
      if (!me || !me.id) return null;
      const BH = require('./blog-host');
      if (!String(BH.baseDomain() || '')) return null;
      const list = BH.blogListOfUser(me.id) || [];
      const s = {};
      for (const b of list) s[String(b.kind || '') === 'corp' ? 'corp' : 'blog'] = 1;
      return s;
    } catch (e) { return null; }
  })();

  
  if (kinds && kinds.blog && kinds.corp) return productSwitch(o);
  
  const k = kindSwitch(o);
  if (k) return k;
  
  return productSwitch(o);
}

function shell(o) {
  
  const nav = menu(o.role, o.tenant, o.platform, o.kind).map(m => {
    if (m.head) return `<div class="am-group">${esc(m.head)}</div>`;
    const on = o.active === m.key ? ' on' : '';

    const n = o.badges && o.badges[m.key];
    const badge = m.badge && n > 0 ? `<span class="am-badge">${n > 99 ? '99+' : n}</span>` : '';

    const down = m.down ? `<span class="am-down" title="服务连不上，点进去看排查步骤" aria-label="服务连不上"></span>` : '';

    
    const sub = m.sub && o.active === m.key
      ? `<div class="am-sub">${m.sub.map(s => {
          if (s.head) return `<div class="am-sub-h">${esc(s.head)}</div>`;
          const bn = s.badge && o.badges ? o.badges[s.badge] : 0;
          const bd = bn > 0 ? `<span class="am-badge">${bn > 99 ? '99+' : bn}</span>` : '';
          return `<a href="${s.href}"${o.currentPath === s.href ? ' class="on"' : ''}>${esc(s.label)}${bd}</a>`;
        }).join('')}</div>`
      : '';
    
    return `<a class="am-i${on}${m.down ? ' is-down' : ''}" href="${m.href}" title="${esc(m.label)}">${icon(m.icon)}<span>${esc(m.label)}</span>${down}${badge}</a>${sub}`;
  }).join('');

  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(o.title)} · ${esc(SITE())} 后台</title>
<meta name="robots" content="noindex,nofollow">
<!-- ★ 2026-11-24 第 3 条：后台也要吃公用 token。
     顺序必须是 tokens 在前、admin 在后 —— admin.css 里 --blue* 是 var(--brand*)，
     同特异性下后来的胜，所以后台自己的密度/中性色能盖住公用那套。
     不带 tokens 的后果：色系切了前台变、后台还是蓝的（以前就是这样）。 -->
${T.boot()}
<link rel="stylesheet" href="/tokens.css">
<link rel="stylesheet" href="/admin.css?v=${esc(o.build || '1')}">
<style>${T.inlineCss()}</style>
${o.extraHead || ''}
</head>
<body class="admin${o.wide ? ' wide' : ''}">

<header class="abar">
  <button type="button" class="abar-burger" id="burger" aria-label="展开菜单" aria-expanded="false">
    <svg viewBox="0 0 20 20" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M3 6h14M3 10h14M3 14h14"/></svg>
  </button>
  <a class="abar-brand" href="/admin">
    <img src="/mark-white.svg" width="20" height="20" alt="">
    <span>${esc(SITE())}</span>
  </a>
  ${channelBar(o)}
  <a class="abar-link" href="/" target="_blank" rel="noopener">${icon('view', 15)}查看站点</a>
  <!-- 使用帮助（2026-12-05 老吕第 2 条）：小白卡住时第一眼要能找到的地方。
       开新窗口 —— 他多半是边看帮助边照着操作，抢掉当前页等于让他重新找到刚才那一步。 -->
  <a class="abar-link" href="/help" target="_blank" rel="noopener">${icon('help', 15)}使用帮助</a>
  <div class="abar-right">
    ${newBtn(o.kind)}
    <span class="abar-me">${esc((o.me && (o.me.nickname || o.me.username)) || '')}</span>
    <a class="abar-out" href="/logout">退出</a>
  </div>
</header>

<div class="awrap">
  <nav class="amenu" aria-label="后台菜单">
    ${switchBar(o)}
    ${nav}
  </nav>
  <main class="amain">
    ${o.notice || ''}
    ${o.body}
  </main>
</div>

<script src="/admin.js?v=${esc(o.build || '1')}" defer></script>
${o.extraBody || ''}
</body>
</html>`;
}


function fmtDate(s) {
  if (!s) return '—';
  const v = TIME.minute(s);
  return v || String(s).slice(0, 16);
}

const STATUS_LABEL = { publish: '已发布', draft: '草稿', private: '私密', trash: '回收站' };

function notice(kind, text) {
  if (!text) return '';
  return `<div class="anote ${kind || 'ok'}">${esc(text)}</div>`;
}

function pager(base, page, pages) {
  if (pages <= 1) return '';
  const q = k => (base.includes('?') ? '&' : '?') + k;
  const out = [];
  if (page > 1) out.push(`<a href="${esc(base + q('page=' + (page - 1)))}">‹ 上一页</a>`);
  const from = Math.max(1, page - 2), to = Math.min(pages, page + 2);
  if (from > 1) out.push(`<a href="${esc(base + q('page=1'))}">1</a>`, '<span class="gap">…</span>');
  for (let i = from; i <= to; i++) {
    out.push(i === page ? `<span class="cur">${i}</span>`
      : `<a href="${esc(base + q('page=' + i))}">${i}</a>`);
  }
  if (to < pages) out.push('<span class="gap">…</span>', `<a href="${esc(base + q('page=' + pages))}">${pages}</a>`);
  if (page < pages) out.push(`<a href="${esc(base + q('page=' + (page + 1)))}">下一页 ›</a>`);
  return `<div class="apager">${out.join('')}</div>`;
}

function kb(n) {
  if (n < 1024) return n + ' B';
  if (n < 1024 * 1024) return (n / 1024).toFixed(0) + ' KB';
  return (n / 1024 / 1024).toFixed(1) + ' MB';
}

module.exports = {
  shell, icon, fmtDate, STATUS_LABEL, notice, pager, kb, SITE, esc,
  menu, moduleStatus, refreshStatus, statusAge, uninstalled,
};


function route(pathname) {
  if (pathname === '/admin' || pathname === '/admin/') return { k: 'dash' };

  let m;
  if ((m = /^\/admin\/posts\/(\d+)$/.exec(pathname))) return { k: 'edit', id: Number(m[1]) };
  if (pathname === '/admin/posts/new') return { k: 'edit', id: 0 };
  if (pathname === '/admin/posts') return { k: 'posts' };
  if (pathname === '/admin/pages') return { k: 'pages' };
  if (pathname === '/admin/import') return { k: 'import' };
  
  if (pathname === '/admin/subscribers') return { k: 'subscribers' };
  if (pathname === '/admin/media') return { k: 'media' };
  
  if (pathname === '/admin/media/trash') return { k: 'mediaTrash' };
  if (pathname === '/admin/cats') return { k: 'cats' };
  if (pathname === '/admin/tags') return { k: 'tags' };
  
  if (pathname === '/admin/blog') return { k: 'blogset' };
  
  if (pathname === '/admin/member') return { k: 'member' };
  
  if (pathname === '/admin/blogs') return { k: 'blogs' };
  
  if (pathname === '/admin/corps') return { k: 'corps' };
  
  if (pathname === '/admin/orders') return { k: 'orders' };
  
  if (pathname === '/admin/export') return { k: 'export' };
  if (pathname === '/admin/comments') return { k: 'comments' };
  if (pathname === '/admin/i18n') return { k: 'i18n' };
  if (pathname === '/admin/appearance') return { k: 'appearance' };
  if (pathname === '/admin/users/roles') return { k: 'userRoles' };
  
  if ((m = /^\/admin\/users\/(\d+)$/.exec(pathname))) return { k: 'userEdit', id: Number(m[1]) };
  if (pathname === '/admin/users') return { k: 'users' };
  if (pathname === '/admin/security') return { k: 'security' };
  if (pathname === '/admin/settings') return { k: 'settings' };
  if (pathname === '/admin/bbs') return { k: 'bbs' };
  if (pathname === '/admin/dir') return { k: 'dir' };
  if (pathname === '/admin/platform') return { k: 'platform' };
  if (pathname === '/admin/audit') return { k: 'audit' };
  
  if (pathname === '/admin/ai') return { k: 'ai' };
  if (pathname === '/admin/backup') return { k: 'backup' };
  if (pathname === '/admin/modules') return { k: 'modules' };
  
  if (pathname === '/admin/corp' || pathname === '/admin/corp/') return { k: 'corp', sub: '' };
  
  if (pathname === '/admin/corp/plugin' || pathname === '/admin/corp/plugin/') return { k: 'plugins' };
  {
    const m2 = /^\/admin\/corp\/([a-z]+)$/.exec(pathname);
    if (m2 && m2[1] !== 'do') return { k: 'corp', sub: m2[1] };
  }
  
  if (pathname === '/admin/shop' || pathname === '/admin/shop/') return { k: 'shop', sub: '' };
  {
    const m2 = /^\/admin\/shop\/([a-z]+)$/.exec(pathname);
    if (m2 && m2[1] !== 'do') return { k: 'shop', sub: m2[1] };
  }
  if (pathname === '/admin/code') return { k: 'code' };
  if (pathname === '/admin/theme') return { k: 'theme' };
  return null;
}

function pendingComments() {
  
  try { return Number(A.commentCounts().pending) || 0; } catch (e) { return 0; }
}

function page(ctx) {
  ctx.moduleStatus = moduleStatus();
  const r = route(ctx.pathname);
  if (!r) return null;

  const owner = INST.ownerOf(ctx.pathname);
  if (!INST.has(owner)) { ctx.missingModule = owner; return null; }

  const P = require('./admin-pages');
  const M = require('./admin-more');
  const BV = require('./admin-bbs');
  const PF = require('./admin-platform');
  const DR = require('./admin-dir');

  let view;
  switch (r.k) {
    case 'dash': view = P.dashboard(ctx); break;
    case 'posts': view = P.listPage(ctx, 'post'); break;
    case 'pages': view = P.listPage(ctx, 'page'); break;
    case 'import': view = require('./admin-import').page(ctx); break;
    
    case 'subscribers':
      view = INST.has('blog') ? require('./admin-subscribe').page(ctx) : null;
      break;
    case 'edit': view = P.editor(ctx, r.id || null); break;
    case 'media': view = M.mediaPage(ctx); break;
    case 'mediaTrash': view = M.mediaTrashPage(ctx); break;
    case 'cats': view = M.metaPage(ctx, 'category'); break;
    case 'tags': view = M.metaPage(ctx, 'tag'); break;
    case 'blogset': view = M.blogsetPage(ctx); break;
    
    case 'member': view = require('./admin-member').page(ctx); break;
    case 'blogs': view = ctx.platform ? M.blogsPage(ctx) : null; break;
    
    case 'corps':
      view = (ctx.platform && INST.has('corp')) ? M.corpSitesPage(ctx) : null;
      break;
    case 'orders': view = ctx.platform ? require('./admin-orders').ordersPage(ctx) : null; break;
    case 'comments': view = M.commentsPage(ctx); break;
    
    case 'i18n':
      view = D.i18nOn() ? M.i18nPage(ctx)
        : { redirect: '/admin?msg=' + encodeURIComponent('多语言功能已停用，全站只用中文') };
      break;
    case 'appearance': view = M.appearancePage(ctx); break;
    case 'users': view = require('./admin-users').page(ctx); break;
    case 'security': view = require('./admin-security').page(ctx); break;
    case 'userRoles': view = require('./admin-users').rolesPage(ctx); break;
    case 'userEdit': view = require('./admin-users').userPage(ctx, r.id || 0); break;
    case 'settings': view = M.settingsPage(ctx); break;
    case 'audit': view = require('./admin-extra').auditPage(ctx); break;
    case 'ai': view = require('./admin-ai').page(ctx); break;
    case 'backup': view = require('./admin-extra').backupPage(ctx); break;
    case 'modules': view = require('./admin-extra').modulesPage(ctx); break;
    case 'code': view = require('./admin-channels').codePage(ctx); break;
    case 'theme': view = require('./admin-channels').themePage(ctx); break;
    
    case 'corp':
      view = ctx.platform ? { redirect: '/admin/corps' }
        : require('./admin-corp').page(ctx, r.sub);
      break;
    case 'shop': view = require('./store-admin').page(ctx, r.sub); break;
    case 'plugins': view = require('./admin-plugins').pluginsPage(ctx); break;
    case 'bbs': view = BV.page(ctx, ctx.bbsData); break;
    case 'platform': view = PF.page(ctx); break;
    case 'dir': view = DR.page(ctx); break;
    default: return null;
  }
  if (!view) return null;
  
  if (view.redirect) return view;

  const q = ctx.url.searchParams;
  const note = q.get('err') ? notice('err', q.get('err'))
    : q.get('msg') ? notice('ok', q.get('msg'))
      : q.get('saved') ? notice('ok', '已保存。') : '';

  const sum = ctx.bbsSummary;
  const bbsPending = sum && sum.ok
    ? (Number(sum.data.openReports || 0) + Number(sum.data.pendingTopics || 0))
    : 0;

  const dsum = ctx.dirSummary;
  const dirPending = dsum && dsum.ok ? Number(dsum.pending || 0) : 0;

  const bbsReports = sum && sum.ok ? Number(sum.data.openReports || 0) : 0;

  return shell({
    ...view,
    me: ctx.me,
    build: ctx.build,
    role: ctx.adminRole || 'admin',
    tenant: !!ctx.tenant,
    
    platform: !!ctx.platform,
    
    kind: (() => {
      const k = String(ctx.kind || '').trim().toLowerCase();
      if (k === 'blog' || k === 'corp') return k;
      try {
        const b = require('./blog-host').current();
        return b ? String(b.kind || '').trim().toLowerCase() : '';
      } catch (e) { return ''; }
    })(),
    notice: note,
    badges: {
      pendingComments: pendingComments(),
      pendingUsers: ctx.pendingUsers || 0,
      bbsPending,
      bbsReports,
      dirPending,
      corpUnread: (() => { try { return require('./corp').unreadCount(); } catch (e) { return 0; } })(),
      
      orderPending: (() => { try { return require('./billing').pendingCount(); } catch (e) { return 0; } })(),
    },
    pendingComments: pendingComments(),
  });
}

function uninstalled(o) {
  const mod = o.mod || {};
  const body = `
<div class="ahead"><h1 class="ah1">这个模块没有安装</h1></div>
<section class="acard">
  <div class="acard-h"><h2>${esc(mod.name || '该模块')}</h2><span class="atag draft">未安装</span></div>
  <div class="acard-b">
    <p class="amuted" style="margin:0 0 14px;line-height:1.75">
      这一份部署里没有装「${esc(mod.name || '该模块')}」，所以 <code>${esc(o.pathname)}</code> 这个地址不存在。
    </p>
    <p class="amuted" style="margin:0 0 16px;line-height:1.75">
      需要的话去<b>模块管理</b>里装上 —— 装完菜单里就会出现它，不用重启。
    </p>
    <a class="abtn" href="/admin/modules">去模块管理</a>
    <a class="abtn abtn-ghost" href="/admin">回仪表盘</a>
  </div>
</section>`;
  return shell({
    title: '模块未安装', active: '', body,
    me: o.me, build: o.build, currentPath: o.pathname,
  });
}

function forbidden(me) {
  return `<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>无权访问</title><meta name="robots" content="noindex">
<link rel="stylesheet" href="/tokens.css">
<link rel="stylesheet" href="/admin.css">
</head><body class="admin"><div class="a403">
<img src="/mark-white.svg" width="28" height="28" alt="">
<h1>需要管理员权限</h1>
<p>当前登录的是 <b>${esc((me && (me.nickname || me.username)) || '')}</b>，这个账号不是管理员。</p>
<p class="amuted">如果你认为这是误判，用管理员账号登录后再试。</p>
<div class="a403-act">
  <a class="abtn" href="/">回到站点</a>
  <a class="abtn" href="/logout">换个账号登录</a>
</div>
</div></body></html>`;
}

module.exports.page = page;
module.exports.forbidden = forbidden;
module.exports.route = route;

'use strict';
/**
 * kangri.org 论坛移植 · 自包含模块
 *
 * 只依赖 node:sqlite + Node 内置模块；不 require 任何其它 blogsrv/lib 文件。
 * 源：kangri.org/plugins/forum/{page.php,lib.php} + themes/kangri/kangri-look.css
 *
 * 导出：
 *   resolve(pathname, searchParams) -> null | {kind, boardId?, threadId?, userId?, page?, replyPage?, q?, ...}
 *   routeOf(r)                      -> 规范 URL 字符串（供 301 比对）| null
 *   render(r, url, ctx)             -> {body, title, noSide:true, status?}
 *   post(req, res, r, body)         -> false（本模块未处理）| {ok:true, redirect, ...}
 *
 * POST 约定：post() 只写 content.db 的 kangri_forum_threads / kangri_forum_replies，
 * 不碰 res（由接入方决定 302）。返回 false 表示「不是本模块要处理的 action / 缺参数 /
 * 数据库不可写」——读路径完全不依赖它。user_id 取自 body.user_id 或 req.me.id。
 *
 * 时间：DB 里的字符串是无时区的「YYYY-MM-DD HH:mm:ss」(+08:00)。
 * 本文件从不把它们交给 Date.parse；tsMs() 用 Date.UTC 手工按 +08:00 换算。
 *
 * 唯一的视觉改动：在源 yf_css() 之后追加宽度覆盖
 *   .kg-forum-main, .yf-forum { max-width: var(--wrap,1600px); }
 * 三栏 grid 列宽保持源 CSS（176px / minmax(0,1fr) / 288px 及其响应式），不切到 bbs 列。
 */

const path = require('node:path');
let DatabaseSync = null;
try { ({ DatabaseSync } = require('node:sqlite')); } catch (_) { /* Node <22：读路径仍可用，返回空内容 */ }

/* ─────────────────────────────────────────────────────────────────────────────
 * 0. 基础工具
 * ───────────────────────────────────────────────────────────────────────────── */

function esc(v) {
  return String(v == null ? '' : v)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}
function num(v) { const n = Number(v); return Number.isFinite(n) ? Math.trunc(n) : 0; }
function str(v) { return v == null ? '' : String(v); }
function clampInt(v, min, max) { return Math.max(min, Math.min(max, num(v))); }

/** URLSearchParams / 普通对象 -> 普通对象 */
function paramsOf(sp) {
  const out = {};
  if (!sp) return out;
  if (typeof sp.forEach === 'function') sp.forEach((v, k) => { out[k] = v; });
  else if (typeof sp === 'object') {
    for (const [k, v] of Object.entries(sp)) if (v != null && v !== '') out[k] = String(v);
  }
  return out;
}
/** 和 PHP http_build_query 一致：空格用 + */
function phpQuery(keep) {
  return Object.keys(keep).map(k =>
    encodeURIComponent(k).replace(/%20/g, '+') + '=' +
    encodeURIComponent(String(keep[k])).replace(/%20/g, '+')
  ).join('&');
}

/** 无时区字符串 -> 毫秒；手工按 +08:00 换算（不使用 Date.parse） */
function tsMs(s) {
  const m = String(s || '').match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2}):(\d{2})/);
  if (!m) return null;
  const y = +m[1], mo = +m[2], d = +m[3], h = +m[4], mi = +m[5], se = +m[6];
  return Date.UTC(y, mo - 1, d, h, mi, se) - 8 * 3600 * 1000;
}
/** Date -> +08:00 的 'YYYY-MM-DD HH:mm:ss'（不用 Date.parse） */
function fmtCst(d) {
  const t = new Date(d.getTime() + 8 * 3600 * 1000);
  return t.toISOString().slice(0, 19).replace('T', ' ');
}
function nowCst() { return fmtCst(new Date()); }
function cstBefore(ms) { return fmtCst(new Date(Date.now() - ms)); }
function dt(s) { return str(s).slice(0, 16).replace('T', ' '); }
function ago(s) {
  const t = tsMs(s);
  if (t == null) return '';
  const d = Date.now() - t;
  if (d < 0) return '刚刚';
  if (d < 60000) return '刚刚';
  if (d < 3600000) return Math.max(1, Math.floor(d / 60000)) + ' 分钟前';
  if (d < 86400000) return Math.max(1, Math.floor(d / 3600000)) + ' 小时前';
  if (d < 2592000000) return Math.max(1, Math.floor(d / 86400000)) + ' 天前';
  return dt(s);
}
function excerpt(s, n) {
  let t = str(s).replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim();
  return t.length > n ? t.slice(0, n) + '…' : t;
}

/** 安全的 Markdown 子集：先转义全部 HTML，再套极少量行内/块级语法 */
function safeUrl(u) {
  const t = str(u);
  return /^(https?:\/\/|\/|#|mailto:)/i.test(t) ? t : '#';
}
function mdInline(s) {
  return s
    .replace(/`([^`]+)`/g, (_, c) => '<code>' + c + '</code>')
    .replace(/!\[([^\]]*)\]\(([^)\s]+)\)/g, (_, a, u) =>
      '<img src="' + esc(safeUrl(u)) + '" alt="' + a + '" loading="lazy">')
    .replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_, a, u) =>
      '<a href="' + esc(safeUrl(u)) + '" rel="nofollow noopener">' + a + '</a>')
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/(^|[^*])\*([^*\n]+)\*/g, '$1<em>$2</em>')
    .replace(/\n/g, '<br>');
}
function md(src) {
  let s = esc(src);
  const codes = [];
  s = s.replace(/```([a-zA-Z0-9_-]*)\n([\s\S]*?)```/g, (_, _lang, code) => {
    codes.push('<pre><code>' + code.replace(/\n$/, '') + '</code></pre>');
    return '\u0000CODE' + (codes.length - 1) + '\u0000';
  });
  const lines = s.split('\n');
  const out = [];
  let para = [], list = null;
  const flushPara = () => {
    if (para.length) { out.push('<p>' + mdInline(para.join('\n')) + '</p>'); para = []; }
  };
  const flushList = () => {
    if (list) {
      out.push('<' + list.tag + '>' + list.items.map(x => '<li>' + mdInline(x) + '</li>').join('') + '</' + list.tag + '>');
      list = null;
    }
  };
  for (const raw of lines) {
    const line = raw.replace(/\s+$/, '');
    if (/^\u0000CODE\d+\u0000$/.test(line)) { flushPara(); flushList(); out.push(line); continue; }
    let m;
    if ((m = line.match(/^(#{1,6})\s+(.*)$/))) {
      flushPara(); flushList();
      const lv = Math.min(6, m[1].length);
      out.push('<h' + lv + '>' + mdInline(m[2]) + '</h' + lv + '>');
      continue;
    }
    if ((m = line.match(/^&gt;\s?(.*)$/))) {
      flushPara(); flushList();
      out.push('<blockquote>' + mdInline(m[1]) + '</blockquote>');
      continue;
    }
    if ((m = line.match(/^\s*[-*+]\s+(.*)$/))) {
      flushPara();
      if (!list || list.tag !== 'ul') { flushList(); list = { tag: 'ul', items: [] }; }
      list.items.push(m[1]);
      continue;
    }
    if ((m = line.match(/^\s*\d+[.)]\s+(.*)$/))) {
      flushPara();
      if (!list || list.tag !== 'ol') { flushList(); list = { tag: 'ol', items: [] }; }
      list.items.push(m[1]);
      continue;
    }
    if (line === '') { flushPara(); flushList(); continue; }
    flushList();
    para.push(line);
  }
  flushPara(); flushList();
  return out.join('\n').replace(/\u0000CODE(\d+)\u0000/g, (_, i) => codes[+i] || '');
}

/* ─────────────────────────────────────────────────────────────────────────────
 * 1. SQLite
 * ───────────────────────────────────────────────────────────────────────────── */

function dbPath() {
  return process.env.CONTENT_DB || path.join(__dirname, '..', 'data', 'content.db');
}
let _readDb = null, _readTried = false;
function readDb() {
  if (!DatabaseSync) return null;
  if (_readTried) return _readDb;
  _readTried = true;
  try { _readDb = new DatabaseSync(dbPath(), { readOnly: true }); }
  catch (_) { _readDb = null; }
  return _readDb;
}
function writeDb() {
  if (!DatabaseSync) return null;
  try { return new DatabaseSync(dbPath()); } catch (_) { return null; }
}
function q(sql, args) {
  const db = readDb();
  if (!db) return [];
  try { return db.prepare(sql).all(...(args || [])); } catch (_) { return []; }
}
function one(sql, args) {
  const db = readDb();
  if (!db) return null;
  try { return db.prepare(sql).get(...(args || [])) || null; } catch (_) { return null; }
}
const _tables = new Map();
function hasTable(name) {
  if (_tables.has(name)) return _tables.get(name);
  const r = one("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?", [name]);
  const ok = !!r;
  _tables.set(name, ok);
  return ok;
}

/* 侧栏轻量缓存（只读库，60s；POST 成功后清） */
const _cache = new Map();
function cached(key, fn, ttl) {
  const hit = _cache.get(key);
  if (hit && Date.now() - hit.t < (ttl || 60000)) return hit.v;
  const v = fn();
  _cache.set(key, { t: Date.now(), v });
  return v;
}
function clearCache() { _cache.clear(); _tables.clear(); }

const T = 'kangri_forum_threads';
const R = 'kangri_forum_replies';
const B = 'kangri_forum_boards';
const U = 'users';

function boardsAll() {
  return cached('boards_all', () => q('SELECT * FROM ' + B + " WHERE status='show' ORDER BY sort ASC, id ASC"));
}
function boardBy(idOrSlug) {
  const s = str(idOrSlug);
  if (!s) return null;
  if (/^\d+$/.test(s)) return one('SELECT * FROM ' + B + " WHERE id=? AND status='show' LIMIT 1", [num(s)]);
  return one('SELECT * FROM ' + B + " WHERE slug=? AND status='show' LIMIT 1", [s]);
}
function boardsStats() {
  return cached('boards_stats', () => {
    const rows = q("SELECT b.*, (SELECT COUNT(*) FROM " + T + " t WHERE t.board_id=b.id AND t.status='normal') tc," +
      " (SELECT COUNT(*) FROM " + R + " r JOIN " + T + " t2 ON t2.id=r.thread_id WHERE t2.board_id=b.id AND t2.status='normal' AND r.status='normal') rc" +
      " FROM " + B + " b WHERE b.status='show' ORDER BY b.sort ASC, b.id ASC");
    const out = {};
    for (const row of rows) out[num(row.id)] = row;
    return out;
  });
}
function boardLastMap() {
  return cached('board_last', () => {
    const ids = Object.keys(boardsStats()).map(Number);
    if (!ids.length) return {};
    const ph = ids.map(() => '?').join(',');
    const rows = q("SELECT t.*, u.username, u.display_name FROM " + T + " t" +
      " JOIN (SELECT board_id, MAX(last_at) mlast FROM " + T + " WHERE status='normal' AND board_id IN (" + ph + ") GROUP BY board_id) x" +
      " ON x.board_id=t.board_id AND x.mlast=t.last_at" +
      " LEFT JOIN " + U + " u ON u.id=COALESCE(t.last_user_id,t.user_id)" +
      " WHERE t.status='normal' ORDER BY t.last_at DESC, t.id DESC", ids);
    const out = {};
    for (const row of rows) out[num(row.board_id)] = row;
    return out;
  });
}
function userById(id) {
  const n = num(id);
  if (!n) return { id: 0, username: '?', display_name: '', role: '', avatar: '', bio: '', created_at: null };
  return cached('user_' + n, () => one('SELECT id,username,display_name,role,avatar,bio,created_at FROM ' + U + ' WHERE id=? LIMIT 1', [n]) ||
    { id: n, username: '?', display_name: '', role: '', avatar: '', bio: '', created_at: null });
}
function uname(u) {
  const d = str(u && u.display_name).trim();
  return d || str(u && u.username) || 'anonymous';
}
function threadById(id) {
  return one("SELECT t.*, b.name b_name, b.name_en b_name_en, b.slug b_slug, u.username, u.display_name, u.avatar" +
    " FROM " + T + " t LEFT JOIN " + B + " b ON b.id=t.board_id LEFT JOIN " + U + " u ON u.id=t.user_id" +
    " WHERE t.id=? AND t.status='normal' LIMIT 1", [num(id)]);
}
function replyCount(tid) {
  const r = one('SELECT COUNT(*) c FROM ' + R + ' WHERE thread_id=? AND status=\'normal\'', [num(tid)]);
  return r ? num(r.c) : 0;
}
function repliesOf(tid, rp, per) {
  per = per || 20;
  return q("SELECT r.*, u.username, u.display_name, u.avatar FROM " + R + " r LEFT JOIN " + U + " u ON u.id=r.user_id" +
    " WHERE r.thread_id=? AND r.status='normal' ORDER BY r.id ASC LIMIT " + per + ' OFFSET ' + ((rp - 1) * per), [num(tid)]);
}
function quoteMap(ids) {
  const out = {};
  if (!ids.length) return out;
  const ph = ids.map(() => '?').join(',');
  for (const r of q("SELECT r.id,r.user_id,r.content,u.username,u.display_name FROM " + R + " r LEFT JOIN " + U + " u ON u.id=r.user_id WHERE r.id IN (" + ph + ")", ids)) {
    out[num(r.id)] = r;
  }
  return out;
}
function focusPos(tid, focusId) {
  const r = one("SELECT COUNT(*) pos, SUM(id=?) found FROM " + R +
    " WHERE thread_id=? AND status='normal' AND id<=?", [num(focusId), num(tid), num(focusId)]);
  return r ? { pos: num(r.pos), found: num(r.found) } : null;
}
function starUsers(n) {
  return cached('star_' + n, () => q("SELECT u.id,u.username,u.display_name,COUNT(t.id) c FROM " + T + " t JOIN " + U + " u ON u.id=t.user_id" +
    " WHERE t.status='normal' GROUP BY u.id,u.username,u.display_name ORDER BY c DESC,u.id ASC LIMIT " + num(n)));
}
function latestTopics(n) {
  return cached('latest_' + n, () => q("SELECT id,title,replies FROM " + T + " WHERE status='normal' ORDER BY pinned DESC,last_at DESC,id DESC LIMIT " + num(n)));
}
function hotRows(win) {
  const hours = { '24h': 24, '36h': 36, week: 168 }[win] || 24;
  return cached('hot_' + win + '_10', () => {
    let rows = [];
    if (hasTable(R)) {
      const cut = cstBefore(hours * 3600 * 1000);
      rows = q("SELECT t.id,t.title,COUNT(r.id) c FROM " + T + " t JOIN " + R + " r ON r.thread_id=t.id AND r.status='normal'" +
        " WHERE t.status='normal' AND r.created_at>=? GROUP BY t.id,t.title ORDER BY c DESC,t.id DESC LIMIT 10", [cut]);
    }
    if (rows.length) return { rows, fb: false };
    return { rows: q("SELECT id,title,replies AS c FROM " + T + " WHERE status='normal' ORDER BY COALESCE(last_at,created_at) DESC,id DESC LIMIT 10"), fb: true };
  });
}
function statsRow() {
  return cached('stats', () => {
    const tt = one("SELECT COUNT(*) c FROM " + T + " WHERE status='normal'");
    const rt = one("SELECT COUNT(*) c FROM " + R + " WHERE status='normal'");
    const uc = one('SELECT COUNT(*) c FROM ' + U);
    const online = one("SELECT COUNT(*) c FROM " + U + " WHERE last_login_at>=?", [cstBefore(15 * 60000)]) || { c: 0 };
    const lm = one('SELECT id,username,display_name FROM ' + U + ' ORDER BY id DESC LIMIT 1');
    return {
      tt: tt ? num(tt.c) : 0, rt: rt ? num(rt.c) : 0, uc: uc ? num(uc.c) : 0,
      online: num(online.c), lm: lm || null,
    };
  });
}
/** 目标库没有 forum_reads / forum_reactions，未读与点赞一律空，不抛错 */
function unread() { return { ids: {}, count: 0, boards: {} }; }

/* ─────────────────────────────────────────────────────────────────────────────
 * 2. URL：yf_url() 的等价实现 + resolve/routeOf
 * ───────────────────────────────────────────────────────────────────────────── */

/* ★ 'tag' 必须在表里（2026-11-30）：yfUrl 只保留 ALLOW 里的参数，
   不在表里 → ?tag=xxx 被丢掉 → 生成 /forum.html → 301 回去 → 标签页永远打不开。 */
const ALLOW = ['mode', 'view', 'f', 'b', 't', 'rp', 'u', 'q', 'quote', 'rid', 'p', 'unread', 'restore', 'post', 'sort', 'hot', 'tag'];

/** PHP yf_url() 1:1；入参为普通对象 */
function yfUrl(input) {
  const src = input || {};
  const keep = {};
  for (const k of ALLOW) {
    const v = src[k];
    if (v != null && str(v) !== '') keep[k] = v;
  }
  let key = '';
  const mode = str(keep.mode);
  if (mode === 'new') { key = 'new'; delete keep.mode; }
  else if (mode === 'tags') { key = 'tags'; delete keep.mode; }
  else if (mode === 'drafts') { key = 'drafts'; delete keep.mode; }
  else if (mode === 'attach') { key = 'attach'; delete keep.mode; }
  else if (mode === 'edit') {
    delete keep.mode;
    if (num(keep.t)) { key = 'edit-t' + num(keep.t); delete keep.t; }
    else if (num(keep.rid)) { key = 'edit-r' + num(keep.rid); delete keep.rid; }
  }
  if (!key) {
    if (str(keep.q)) key = 'search';
    else if (str(keep.sort)) {
      const map = { new: 'latest', hot: 'popular', good: 'best' };
      if (map[str(keep.sort)]) { key = map[str(keep.sort)]; delete keep.sort; }
    } else if (str(keep.hot)) {
      const map = { '24h': 'hot-24h', '36h': 'hot-36h', week: 'hot-week' };
      /* 平铺热榜页允许带 ?p=N 等列表参数，规范形态仍是 /forum-hot-*.html */
      if (map[str(keep.hot)]) { key = map[str(keep.hot)]; delete keep.hot; }
    } else if (num(keep.t)) { key = 't' + num(keep.t); delete keep.t; }
    else if (num(keep.b)) { key = 'b' + num(keep.b); delete keep.b; }
    else if (num(keep.u)) { key = 'u' + num(keep.u); delete keep.u; }
    else if (str(keep.view) === 'all' && num(keep.unread)) { key = 'unread'; delete keep.view; delete keep.unread; }
    else if (str(keep.view) === 'all') { key = 'all'; delete keep.view; }
  }
  const qs = phpQuery(keep);
  return '/forum' + (key ? '-' + key : '') + '.html' + (qs ? '?' + qs : '');
}

/** 建一个 resolve 结果；canonical 由 params 重算 */
function mk(kind, extra, params, short) {
  const r = Object.assign({ kind }, extra || {});
  r._params = params || {};
  r._short = short || '';
  return r;
}
/** 从 query 复制“其余参数”（分页 / 引用 / 过滤 / 排序等） */
function rest(src, skip) {
  const out = {};
  for (const k of ALLOW) if (!skip.includes(k) && src[k] != null && str(src[k]) !== '') out[k] = src[k];
  return out;
}

function resolve(pathname, searchParams) {
  let p = str(pathname).split('?')[0].split('#')[0];
  try { p = decodeURIComponent(p); } catch (_) { /* 保留原样 */ }
  if (!/^\//.test(p)) p = '/' + p;
  if (p.length > 1 && p.endsWith('/')) p = p.slice(0, -1);
  const q = paramsOf(searchParams);

  /* 永久短链 /forum/f/<tid>[/<rid>] */
  let m = p.match(/^\/forum\/f\/(\d+)(?:\/(\d+))?$/i);
  if (m) {
    return mk('thread', { threadId: num(m[1]), focusPost: num(m[2] || 0), short: true }, {}, '/forum/f/' + num(m[1]) + (num(m[2]) ? '/' + num(m[2]) : ''));
  }
  /* /forum 与 /forum/ 别名 */
  if (p === '/forum') p = '/forum.html';

  m = p.match(/^\/forum-(.+)\.html$/i);
  if (!m && p.toLowerCase() !== '/forum.html') return null;
  const key = m ? m[1] : '';

  let mm;
  if (mm = key.match(/^b(\d+)$/i)) {
    const params = Object.assign({ b: num(mm[1]) }, rest(q, ['b']));
    return mk('board', { boardId: num(mm[1]), page: Math.max(1, num(params.p || 1)), filter: ['hot', 'good'].includes(str(params.f)) ? str(params.f) : '' }, params);
  }
  if (mm = key.match(/^t(\d+)$/i)) {
    const params = Object.assign({ t: num(mm[1]) }, rest(q, ['t']));
    return mk('thread', {
      threadId: num(mm[1]), replyPage: Math.max(1, num(params.rp || 1)),
      focusPost: num(params.post || params.quote || 0), quote: num(params.quote || 0),
    }, params);
  }
  if (mm = key.match(/^u(\d+)$/i)) {
    const params = Object.assign({ u: num(mm[1]) }, rest(q, ['u']));
    return mk('user', { userId: num(mm[1]) }, params);
  }
  if (mm = key.match(/^edit-t(\d+)$/i)) {
    const params = Object.assign({ mode: 'edit', t: num(mm[1]) }, rest(q, ['mode', 't']));
    return mk('editThread', { threadId: num(mm[1]) }, params);
  }
  if (mm = key.match(/^edit-r(\d+)$/i)) {
    const params = Object.assign({ mode: 'edit', rid: num(mm[1]) }, rest(q, ['mode', 'rid']));
    return mk('editReply', { replyId: num(mm[1]) }, params);
  }
  const fixed = {
    new: 'new', drafts: 'drafts', all: 'all', unread: 'unread', search: 'search',
    latest: 'index', popular: 'index', best: 'index',
    'hot-24h': 'index', 'hot-36h': 'index', 'hot-week': 'index',
    tags: 'tags',                    /* /forum-tags.html —— 全部标签 */
  };
  if (Object.prototype.hasOwnProperty.call(fixed, key.toLowerCase())) {
    const k = key.toLowerCase();
    const params = Object.assign({}, q);
    if (k === 'new' || k === 'drafts') {
      params.mode = k;               /* 保证 routeOf 回到 /forum-new.html 而不是 /forum.html */
    } else if (k === 'latest' || k === 'popular' || k === 'best') {
      params.sort = { latest: 'new', popular: 'hot', best: 'good' }[k];
    } else if (k.startsWith('hot-')) {
      params.hot = k.slice(4);
    } else if (k === 'all') {
      params.view = 'all';
    } else if (k === 'unread') {
      params.view = 'all'; params.unread = 1;
    } else if (k === 'tags') {
      /* /forum-tags.html —— 全部标签 */
    }
    const extra = {
      page: Math.max(1, num(params.p || 1)), q: str(params.q || ''),
      sort: str(params.sort || ''), hot: str(params.hot || ''),
      filter: ['hot', 'good'].includes(str(params.f)) ? str(params.f) : '',
    };
    const kind = fixed[k];
    if (kind === 'new') return mk('new', {}, params);
    if (kind === 'drafts') return mk('drafts', {}, params);
    if (kind === 'tags') {
      /* 给 params 一个 mode 标记，routeOf 才能生成 /forum-tags.html */
      params.mode = 'tags';
      return mk('tags', {}, params);
    }
    if (kind === 'search') return mk('search', { q: extra.q, page: extra.page }, params);
    if (kind === 'all') return mk('all', { page: extra.page, filter: extra.filter }, params);
    if (kind === 'unread') return mk('unread', { page: extra.page, filter: extra.filter }, params);
    return mk('index', extra, params);
  }

  /* /forum.html 及其旧 query 形态（b= / t= / mode= …）→ 由 yf_url 归一 */
  if (p.toLowerCase() !== '/forum.html') return null;
  const src = Object.assign({}, q);
  /* slug 版块收敛成 id */
  if (src.b && !/^\d+$/.test(str(src.b))) {
    const b = boardBy(src.b);
    if (b) src.b = num(b.id); else delete src.b;
  }
  const params = Object.assign({}, src);
  const push = (kind, extra) => mk(kind, extra, params);

  if (str(src.mode) === 'new') return push('new', {});
  if (str(src.mode) === 'drafts') return push('drafts', {});
  if (str(src.mode) === 'edit') {
    if (num(src.t)) return push('editThread', { threadId: num(src.t) });
    if (num(src.rid)) return push('editReply', { replyId: num(src.rid) });
    return push('new', {});
  }
  /* ★ 标签过滤（2026-11-30）：/forum.html?tag=<slug>
     走 index，但把 tag 带进 route，render 里按标签筛主题。 */
  if (str(src.tag)) {
    return push('index', { tag: str(src.tag), sort: str(src.sort || 'new'), page: 1, q: '', filter: '' });
  }
  if (str(src.q)) return push('search', { q: str(src.q), page: Math.max(1, num(src.p || 1)) });
  if (str(src.sort) && { new: 1, hot: 1, good: 1 }[str(src.sort)]) {
    return push('index', { sort: str(src.sort), page: Math.max(1, num(src.p || 1)), filter: ['hot', 'good'].includes(str(src.f)) ? str(src.f) : '', q: '' });
  }
  if (str(src.hot) && { '24h': 1, '36h': 1, week: 1 }[str(src.hot)]) {
    return push('index', { hot: str(src.hot), page: Math.max(1, num(src.p || 1)), sort: '', q: '' });
  }
  if (num(src.t)) {
    return push('thread', {
      threadId: num(src.t), replyPage: Math.max(1, num(src.rp || 1)),
      focusPost: num(src.post || src.quote || 0), quote: num(src.quote || 0),
    });
  }
  if (num(src.b)) {
    return push('board', { boardId: num(src.b), page: Math.max(1, num(src.p || 1)), filter: ['hot', 'good'].includes(str(src.f)) ? str(src.f) : '' });
  }
  if (num(src.u)) return push('user', { userId: num(src.u) });
  if (str(src.view) === 'all') {
    if (num(src.unread)) return push('unread', { page: Math.max(1, num(src.p || 1)), filter: '' });
    return push('all', { page: Math.max(1, num(src.p || 1)), filter: ['hot', 'good'].includes(str(src.f)) ? str(src.f) : '' });
  }
  return push('index', { sort: str(src.sort || 'new'), page: 1, q: '', filter: '' });
}

function routeOf(r) {
  if (!r) return null;
  if (r._short) return r._short;
  return yfUrl(r._params || {});
}

/* ─────────────────────────────────────────────────────────────────────────────
 * 3. 源 yf_css()（逐条移植）+ 唯一宽度覆盖
 * ───────────────────────────────────────────────────────────────────────────── */

const P = 'hsl(var(--primary))';
const PFG = 'hsl(var(--primary-foreground,0 0% 100%))';
const FG = 'hsl(var(--foreground))';
const MUT = 'hsl(var(--muted-foreground))';
const BD = 'hsl(var(--border))';
const CARD = 'hsl(var(--card))';
const MU = 'hsl(var(--muted))';

function yfCss() {
  return `<style>
.yf-forum{max-width:1280px;margin:0 auto;font-family:inherit;color:${FG}}
.yf-layout{display:grid;grid-template-columns:176px minmax(0,1fr) 288px;gap:20px;align-items:start}
.yf-left{min-width:0;position:sticky;top:calc(var(--nav-h,64px) + 14px)}
.yf-lnav{border:1px solid ${BD};border-radius:12px;background:${CARD};overflow:hidden;box-shadow:0 1px 2px rgba(15,23,42,.04)}
.yf-lnav-hd{padding:9px 12px;font-size:12px;letter-spacing:.08em;text-transform:uppercase;color:${MUT};border-bottom:1px solid ${BD}}
.yf-lnav ul{list-style:none;margin:0;padding:5px}
.yf-lnav li a{display:flex;align-items:center;gap:7px;padding:7px 8px;border-radius:7px;font-size:13px;color:${FG};text-decoration:none;line-height:1.3}
.yf-lnav li a:hover{background:${MU}}
.yf-lnav li a.on{background:${P};color:${PFG};font-weight:600}
.yf-navdot{flex:none;width:6px;height:6px;border-radius:50%;background:var(--c,hsl(var(--primary)))}
.yf-lnav li a.on .yf-navdot{background:rgba(255,255,255,.9)}
.yf-navname{flex:1 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.yf-navcnt{flex:none;font-size:12px;color:${MUT};font-variant-numeric:tabular-nums}
.yf-lnav li a.on .yf-navcnt{color:rgba(255,255,255,.78)}
.yf-lnav li a.on .yf-dotr{background:rgba(255,255,255,.92);color:${P}}
.yf-lgroup{margin:8px 5px 3px;padding:4px 8px;border-radius:6px;background:${MU}}
.yf-lgroup-t{font-size:12px;font-weight:600;letter-spacing:.04em;color:${MUT}}
.yf-star{border:1px solid ${BD};border-radius:12px;background:${CARD};padding:11px 12px;margin-top:12px;box-shadow:0 1px 2px rgba(15,23,42,.04)}
.yf-star h4{margin:0 0 8px;font-size:12px;letter-spacing:.08em;text-transform:uppercase;color:${MUT};border-left:3px solid #f59e0b;padding-left:8px;font-weight:600}
.yf-star ol{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:1px}
.yf-star li{display:flex;align-items:center;gap:6px;font-size:12.5px;padding:3px 0;min-width:0}
.yf-star-i{flex:none;width:16px;height:16px;line-height:16px;text-align:center;border-radius:4px;background:${MU};color:${MUT};font-size:12px;font-weight:700}
.yf-star-i.top{background:#fef3c7;color:#b45309}
.yf-star li a{flex:1 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:${FG};text-decoration:none}
.yf-star li a:hover{color:${P}}
.yf-star li b{flex:none;font-size:12px;color:${MUT};font-variant-numeric:tabular-nums;font-weight:600}
.yf-star-empty{font-size:12px;color:${MUT};display:block;text-align:center;padding:8px 0}
.yf-lnav-new{display:block;margin:8px 5px 6px;padding:7px;text-align:center;font-size:12.5px;font-weight:600;border-radius:7px;background:${MU};color:${P};text-decoration:none}
.yf-lnav-new:hover{background:${P};color:${PFG}}
.yf-main{min-width:0}
.yf-side{display:flex;flex-direction:column;gap:14px;position:sticky;top:calc(var(--nav-h,64px) + 14px)}
.yf-top{display:flex;align-items:center;justify-content:flex-end;gap:8px;flex-wrap:wrap;padding:0;margin:-34px 0 14px}
.yf-top .yf-brand{display:none}
.yf-top .yf-navrow{display:flex;align-items:center;gap:2px;flex-wrap:wrap;flex:1;min-width:0}
.yf-top .yf-navrow a{padding:6px 11px;border-radius:8px;font-size:13px;color:${MUT};text-decoration:none;white-space:nowrap}
.yf-top .yf-navrow a:hover{background:${MU};color:${FG}}
.yf-top .yf-navrow a.on{background:${P};color:${PFG};font-weight:600}
.yf-searchbox{padding:10px}
.yf-searchbox form{display:flex;gap:6px;margin:0}
.yf-searchbox input[type=search]{flex:1;min-width:0;width:100%;border:1px solid ${BD};border-radius:8px;padding:8px 11px;font:inherit;font-size:16px;background:${CARD};color:${FG};box-sizing:border-box}
.yf-searchbox input[type=search]:focus{outline:0;border-color:${P}}
.yf-searchbox .yf-sbtn{padding:7px 10px;font-size:13px;flex:none}
.yf-ucard .yf-uhd{display:flex;gap:9px;align-items:center}
.yf-ucard .yf-uname{font-weight:700;color:inherit;text-decoration:none}
.yf-ucard .yf-uname:hover{color:${P}}
.yf-ucard .yf-usub{font-size:12px;color:${MUT}}
.yf-ucard .yf-ulinks{display:flex;gap:10px;flex-wrap:wrap;margin-top:8px;font-size:12.5px}
.yf-ucard .yf-ulinks a{color:${P};text-decoration:none}
.yf-ucard .yf-ulinks a:hover{text-decoration:underline}
.yf-ucard .yf-uform{margin:8px 0 0}
.yf-ucard .yf-ubtn{margin-top:9px}
.yf-side>.yf-w:first-child{margin-top:0}
.yf-mobtop{display:none}
@media(max-width:760px){.yf-mobtop{display:block;margin:0 0 12px}.yf-side .yf-searchbox,.yf-side .yf-ucard{display:none}}
.yf-top form{flex:none;display:flex;gap:6px}
.yf-top input[type=search]{width:200px;border:1px solid ${BD};border-radius:8px;padding:7px 11px;font:inherit;font-size:16px;background:${CARD};color:${FG}}
.yf-top input[type=search]:focus{outline:0;border-color:${P}}
.yf-top .yf-sbtn{display:none}
.yf-top .yf-u{display:flex;align-items:center;gap:8px;font-size:13px;color:${MUT}}
.yf-top .yf-u a{color:${MUT};text-decoration:none}
.yf-top .yf-u a.yf-btn,.yf-top .yf-u a.yf-btn:hover,.yf-top .yf-u .yf-btn,.yf-top .yf-u .yf-btn.sm{color:${PFG}}
.yf-top .yf-u a:hover{color:${P}}
.yf-w{border:1px solid ${BD};background:${CARD};border-radius:12px;padding:12px 14px}
.yf-w h4{margin:0 0 8px;font-size:12.5px;letter-spacing:.02em;color:${MUT};border-left:3px solid ${P};padding-left:8px;font-weight:600}
.yf-w ul{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:1px}
.yf-w li a{display:flex;align-items:baseline;gap:6px;text-decoration:none;color:${FG};font-size:13px;padding:6px;border-radius:8px;min-width:0}
.yf-w li a:hover{background:${MU}}
.yf-w li a .n{margin-left:auto;color:${MUT};font-size:12px;flex:none;font-variant-numeric:tabular-nums}
.yf-w li a.on{background:${P};color:${PFG};font-weight:600}
.yf-w li a.on .n{color:rgba(255,255,255,.78)}
.yf-w li a span:first-child{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.yf-head h1{font-size:24px;margin:2px 0 6px;font-weight:700;letter-spacing:-.01em}
.yf-sub{color:${MUT};font-size:13px;line-height:1.75;margin:0 0 12px}
.yf-crumbs{font-size:12.5px;color:${MUT};margin:0 0 6px}
.yf-crumbs a{color:inherit;text-decoration:none}.yf-crumbs a:hover{color:${P}}
.yf-bar{display:flex;flex-wrap:wrap;align-items:center;gap:8px;margin:8px 0 12px}
.yf-toolbar{display:flex;align-items:center;gap:10px;flex-wrap:wrap;margin:4px 0 8px;padding-bottom:8px;border-bottom:1px solid ${BD}}
.yf-toolbar .yf-tabs{border-bottom:0;margin:0;flex:1;min-width:0}
.yf-toolbar .yf-tabs a{padding:5px 11px;border-radius:7px;border-bottom:0;margin:0}
.yf-toolbar .yf-tabs a.on{background:${MU};color:${P};border-bottom:0}
.yf-toolbar-n{flex:none;font-size:12px;color:${MUT}}
.yf-tabs{display:flex;gap:2px;border-bottom:1px solid ${BD};margin:0 0 4px;flex-wrap:wrap}
.yf-tabs a{padding:7px 12px;font-size:13px;color:${MUT};text-decoration:none;border-bottom:2px solid transparent;margin-bottom:-1px}
.yf-tabs a.on{color:${P};border-bottom-color:${P};font-weight:600}
.yf-tabs a:hover{color:${P}}
.yf-btn,.yf-btn2{display:inline-flex;align-items:center;gap:6px;border-radius:8px;padding:7px 15px;font-size:13px;text-decoration:none;font-weight:500;cursor:pointer;transition:background .15s,border-color .15s}
.yf-btn{background:${P};color:${PFG};border:1px solid ${P}}
.yf-btn:hover{filter:brightness(.94)}
.yf-btn2{border:1px solid ${BD};color:${FG};background:${CARD}}
.yf-btn2:hover{border-color:${P};color:${P}}
.yf-btn.sm,.yf-btn2.sm{padding:4px 11px;font-size:12px}
.yf-blist{display:flex;flex-direction:column;border:1px solid ${BD};border-radius:12px;overflow:hidden;background:${CARD}}
.yf-brow{display:flex;align-items:center;gap:14px;padding:13px 16px;border-bottom:1px solid ${BD};text-decoration:none;color:inherit}
.yf-brow:last-child{border-bottom:0}
.yf-brow:hover{background:${MU}}
.yf-brow .bb{flex:1 1 auto;min-width:0;display:flex;align-items:center;gap:11px;text-decoration:none;color:inherit}
.yf-brow .bb>div{min-width:0}
.yf-brow .bb b{font-size:14.5px;color:${FG};display:flex;align-items:center;gap:8px;font-weight:600}
.yf-brow .bb p{margin:3px 0 0;color:${MUT};font-size:12.5px;line-height:1.6;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.yf-brow .bc{flex:none;width:58px;text-align:center;font-size:12px;color:${MUT}}
.yf-brow .bc b{display:block;font-size:14.5px;color:${FG};font-variant-numeric:tabular-nums;line-height:1.2;font-weight:600}
.yf-brow .bl{flex:none;width:172px;text-align:right;font-size:12px;color:${MUT};line-height:1.55;overflow:hidden}
.yf-brow .bl b{color:${FG};font-weight:500}
.yf-brow .bl a{color:${FG};text-decoration:none;display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:12px}
.yf-brow .bl a:hover{color:${P}}
.yf-ico{flex:none;width:34px;height:34px;border-radius:9px;background:${MU};color:${P};display:flex;align-items:center;justify-content:center;font-weight:700;font-size:14px}
.yf-tlist{list-style:none;margin:0;padding:0}
.yf-thread{display:flex;gap:11px;align-items:flex-start;padding:11px 4px;border-top:1px solid ${BD}}
.yf-thread:first-child{border-top:0}
.yf-thread .tc{flex:1;min-width:0}
.yf-thread .tt{display:flex;align-items:baseline;gap:7px;flex-wrap:wrap}
.yf-thread .tt a{color:${FG};text-decoration:none;font-size:14.5px;line-height:1.5;font-weight:600;overflow-wrap:anywhere}
.yf-thread .tt a:hover{color:${P}}
.yf-thread .tm{display:flex;align-items:center;gap:6px;color:${MUT};font-size:12px;margin-top:3px;flex-wrap:wrap}
.yf-thread .tm .bchip{background:${MU};color:${MUT};border-radius:999px;padding:0 8px;font-size:12px}
.yf-thread .cnt{flex:none;display:flex;gap:14px;color:${MUT};font-size:12px;text-align:center}
.yf-thread .cnt b{display:block;font-size:14px;color:${FG};font-variant-numeric:tabular-nums;line-height:1.15;font-weight:600}
.yf-tag{display:inline-block;border-radius:4px;font-size:12px;padding:0 5px;line-height:1.6;vertical-align:1px;font-weight:600}
.yf-tag.pin{background:${P};color:${PFG}}
.yf-tag.good{background:#f59e0b;color:#fff}
.yf-tag.lock{background:${MU};color:${MUT}}
.yf-sec{display:flex;align-items:baseline;gap:10px;margin:22px 0 8px}
.yf-sec h2{font-size:15.5px;margin:0;font-weight:600}
.yf-sec .en2{font-size:12px;letter-spacing:.16em;text-transform:uppercase;color:${MUT}}
.yf-sec::after{content:"";flex:1;height:1px;background:${BD}}
.yf-sec a.more{margin-left:auto;font-size:12.5px;color:${P};text-decoration:none}
.yf-stats{display:grid;grid-template-columns:1fr 1fr 1fr;gap:6px;text-align:center}
.yf-stats b{display:block;font-size:16px;color:${FG};line-height:1.25;font-weight:600;font-variant-numeric:tabular-nums}
.yf-stats span{font-size:12px;color:${MUT}}
.yf-sidebox p{margin:5px 0;color:${MUT};font-size:12.5px;line-height:1.7}
.yf-sidebox .yf-btn{width:100%;justify-content:center;box-sizing:border-box}
.yf-online{display:flex;align-items:center;gap:6px;font-size:12.5px;color:${MUT};margin-top:6px}
.yf-dot{width:7px;height:7px;border-radius:50%;background:#22c55e;display:inline-block}
.yf-hot{display:flex;flex-direction:column;gap:8px}
.yf-hot h4{margin:0}
.yf-hot-tabs{display:flex;gap:2px;border:1px solid ${BD};border-radius:8px;padding:2px;background:${MU}}
.yf-hot-tabs a{flex:1 1 0;min-width:0;text-align:center;padding:4px 0;font-size:12px;color:${MUT};text-decoration:none;border-radius:6px}
.yf-hot-tabs a.on{background:${CARD};color:${FG};font-weight:600;box-shadow:0 1px 2px rgba(15,23,42,.08)}
.yf-hot-note{margin:6px 0 2px;font-size:12px;line-height:1.5;color:${MUT}}
.yf-hot-list{list-style:none;margin:0;padding:0}
.yf-hot-list li{border-top:1px solid ${BD}}
.yf-hot-list li:first-child{border-top:0}
.yf-hot-list li a{display:block;padding:7px 0;text-decoration:none}
.yf-hot-t{display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;font-size:12.5px;line-height:1.45;color:${FG}}
.yf-hot-list li a:hover .yf-hot-t{color:${P}}
.yf-hot-c{display:block;margin-top:2px;font-size:12px;color:${MUT};white-space:nowrap}
.yf-hot-empty{padding:14px 0;text-align:center;font-size:12px;color:${MUT};border-top:0}
.yf-pg{display:flex;gap:5px;flex-wrap:wrap;margin:16px 0 4px}
.yf-pg a{border:1px solid ${BD};color:${FG};text-decoration:none;border-radius:8px;min-width:28px;height:28px;display:inline-flex;align-items:center;justify-content:center;font-size:12.5px;padding:0 7px}
.yf-pg a.on{background:${P};border-color:${P};color:${PFG}}
.yf-pg a:hover{border-color:${P}}
.yf-empty{color:${MUT};padding:28px 4px;text-align:center;font-size:13px}
.yf-ttl{font-size:21px;line-height:1.4;margin:6px 0 8px;font-weight:700;color:${FG};overflow-wrap:anywhere}
.yf-thmeta{display:flex;gap:10px;flex-wrap:wrap;color:${MUT};font-size:12.5px;margin:0 0 14px;align-items:center}
.yf-thmeta .bchip{background:${MU};color:${MUT};border-radius:999px;padding:1px 10px;text-decoration:none}
.yf-floor-card{border:1px solid ${BD};border-radius:12px;background:${CARD};margin:0 0 12px;overflow:hidden}
.yf-fhead{display:flex;align-items:center;gap:9px;flex-wrap:wrap;padding:9px 14px;background:${MU};border-bottom:1px solid ${BD}}
.yf-fhead .fn{color:${MUT};font-weight:700;flex:none;font-size:12px}
.yf-fhead .fname{color:${FG};font-weight:600;font-size:13px}
.yf-fhead .fx{margin-left:auto;display:flex;gap:8px;align-items:center;flex-wrap:wrap}
.yf-fhead .fx a,.yf-fhead .fx button{border:0;background:none;color:${MUT};font:inherit;font-size:12px;cursor:pointer;padding:0}
.yf-fhead .fx a:hover,.yf-fhead .fx button:hover{color:${P}}
.yf-fbody{padding:13px 16px 16px;color:${FG};font-size:14.5px;line-height:1.9;overflow-wrap:anywhere}
.yf-fbody img{max-width:100%;height:auto;border-radius:8px;margin:6px 0}
.yf-fbody pre{background:${MU};border:1px solid ${BD};border-radius:8px;padding:10px 12px;overflow:auto;font-size:13px}
.yf-fbody code{background:${MU};border-radius:4px;padding:1px 5px;font-size:13px}
.yf-fbody pre code{background:none;padding:0}
.yf-fbody blockquote{border-left:3px solid ${BD};margin:8px 0;padding:2px 12px;color:${MUT}}
.yf-fbody h1,.yf-fbody h2,.yf-fbody h3{font-weight:600;line-height:1.45;margin:16px 0 8px}
.yf-fbody h2{font-size:17px}.yf-fbody h3{font-size:15px}
.yf-fbody ul,.yf-fbody ol{padding-left:22px;margin:8px 0}
.yf-fbody li{margin:3px 0}
.yf-fbody a{color:${P}}
.yf-quote{border:1px solid ${BD};background:${MU};border-radius:10px;padding:8px 12px;margin:0 0 10px;font-size:12.5px}
.yf-quote b{color:${P}}.yf-quote .qp{display:block;color:${MUT};margin-top:2px}
.yf-form{border:1px solid ${BD};background:${CARD};border-radius:12px;padding:16px 18px;margin-top:10px}
.yf-form h2,.yf-form h3{margin:0 0 8px;font-size:16px;font-weight:600}
.yf-form label{display:block;font-size:12.5px;color:${MUT};margin:10px 0 4px;font-weight:500}
.yf-form input[type=text],.yf-form textarea,.yf-form select{width:100%;box-sizing:border-box;border:1px solid ${BD};border-radius:8px;padding:9px 11px;font:inherit;font-size:16px;background:${CARD};color:${FG}}
.yf-form input:focus,.yf-form textarea:focus,.yf-form select:focus{outline:0;border-color:${P}}
.yf-form textarea{min-height:190px;line-height:1.8;resize:vertical}
.yf-tb{display:flex;align-items:center;gap:3px;flex-wrap:wrap;margin:6px 0 0;padding:5px 6px;border:1px solid ${BD};border-bottom:0;border-radius:8px 8px 0 0;background:${MU}}
.yf-tb + textarea{border-radius:0 0 8px 8px !important;margin-top:0 !important}
.yf-tb-b{min-width:28px;height:26px;padding:0 7px;border:1px solid transparent;border-radius:6px;background:transparent;color:${FG};font-size:13px;line-height:1;cursor:pointer;transition:background .12s,border-color .12s}
.yf-tb-b:hover{background:${CARD};border-color:${BD}}
.yf-tb-b:active{background:${P};color:${PFG};border-color:${P}}
.yf-tb-tip{margin-left:auto;font-size:12px;color:${MUT};white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
@media(max-width:560px){.yf-tb-tip{display:none}}
.yf-form .hint{color:${MUT};font-size:12px;margin-top:6px}
.yf-form .row{display:flex;gap:8px;flex-wrap:wrap;margin-top:12px;align-items:center}
.yf-pre{border:1px dashed ${BD};background:${MU};border-radius:10px;padding:12px 14px;margin-top:10px;font-size:14px}
.yf-pre .cap{font-size:12px;letter-spacing:.1em;color:${P};text-transform:uppercase;margin-bottom:6px}
.yf-err{background:#fef2f2;border:1px solid #fecaca;color:#dc2626;border-radius:8px;padding:9px 14px;font-size:13px;margin:0 0 10px}
.yf-msg{background:#f0fdf4;border:1px solid #bbf7d0;color:#16a34a;border-radius:8px;padding:9px 14px;font-size:13px;margin:0 0 10px}
.yf-ava{display:inline-flex;flex:none;text-decoration:none}
.yf-ava .ava{border-radius:50%;display:inline-flex;align-items:center;justify-content:center;background:${MU};color:${P};font-weight:700}
.ava-img{border-radius:50%;object-fit:cover;display:inline-block;flex:none;background:${MU}}
.yf-prof{display:flex;gap:16px;align-items:center;border:1px solid ${BD};background:${CARD};border-radius:12px;padding:16px}
.yf-prof .pn{font-size:20px;font-weight:700}
.yf-prof .pm{color:${MUT};font-size:12.5px;margin-top:4px;line-height:1.7}
.yf-kv{display:flex;gap:18px;margin-top:8px;flex-wrap:wrap;font-size:12.5px;color:${MUT}}
.yf-kv b{color:${FG};font-size:15px;margin-right:3px;font-weight:600}
.yf-mods{display:flex;gap:6px;flex-wrap:wrap;margin:0 0 10px}
.yf-mods form{display:inline}
.yf-facts{display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin:9px 0 0;padding-top:9px;border-top:1px dashed ${BD}}
.yf-reacts{display:inline-flex;gap:4px;align-items:center;flex-wrap:wrap;margin:0}
.yf-react{border:1px solid ${BD};background:${CARD};color:${MUT};border-radius:999px;padding:2px 9px;font:inherit;font-size:12px;cursor:pointer}
.yf-react b{font-weight:600;font-variant-numeric:tabular-nums;font-size:12px;color:${MUT}}
.yf-react:hover{border-color:${P};color:${P}}
.yf-react.on{background:${MU};border-color:${P};color:${P}}
.yf-react.on b{color:${P}}
.yf-share{border:0;background:none;color:${MUT};font:inherit;font-size:12px;cursor:pointer;padding:0}
.yf-share:hover{color:${P}}
.yf-toast{position:fixed;left:50%;bottom:34px;transform:translateX(-50%) translateY(12px);background:${FG};color:${CARD};padding:9px 18px;border-radius:8px;font-size:13px;opacity:0;pointer-events:none;transition:opacity .2s,transform .2s;z-index:99}
.yf-toast.on{opacity:.96;transform:translateX(-50%) translateY(0)}
.yf-floor-card:target,.yf-floor-card.yf-target{border-color:${P};box-shadow:0 0 0 3px hsl(var(--primary) / .12)}
.yf-thread.unread .tt a{font-weight:700}
.yf-thread.unread .tc .tt a::before{content:"";display:inline-block;width:6px;height:6px;border-radius:50%;background:${P};margin-right:6px;vertical-align:2px}
.yf-dotr{display:inline-block;min-width:16px;height:16px;line-height:16px;padding:0 4px;border-radius:999px;background:#ef4444;color:#fff;font-size:12px;text-align:center}
.yf-dotr.zero{display:none}
.yf-unreadbar{display:flex;align-items:center;gap:8px;flex-wrap:wrap;font-size:12.5px;color:${MUT};margin:0 0 10px}
.yf-unreadbar .yf-btn2{padding:3px 10px;font-size:12px}
.yf-draftbar{border:1px solid #fde68a;background:#fffbeb;color:#92400e;border-radius:8px;padding:8px 12px;margin:0 0 10px;font-size:12.5px}
.yf-draftbar a{color:${P};font-weight:600;text-decoration:none}
.yf-draftbar form{display:inline;margin:0}
.yf-draftbar button{border:0;background:none;color:${MUT};font:inherit;font-size:12px;cursor:pointer}
.yf-draftstate{color:${MUT};font-size:12px;margin-left:2px}
.yf-dlist{list-style:none;margin:0;padding:0}
.yf-dlist li{border:1px solid ${BD};background:${CARD};border-radius:10px;padding:12px 14px;margin:0 0 10px}
.yf-dlist .dt{display:flex;align-items:baseline;gap:8px;flex-wrap:wrap}
.yf-dlist .dt b{font-size:14px;color:${FG}}
.yf-dlist .dm{color:${MUT};font-size:12px;margin-top:3px}
.yf-dlist .dx{margin-top:8px;display:flex;gap:8px;align-items:center;flex-wrap:wrap}
@media(max-width:1180px){.yf-layout{grid-template-columns:150px minmax(0,1fr) 250px;gap:16px}.yf-lnav li a{font-size:12.5px;gap:6px;padding:6px 7px}}
@media(max-width:1024px){.yf-layout{grid-template-columns:132px minmax(0,1fr) 228px;gap:12px}.yf-lnav li a{font-size:12px;gap:5px;padding:6px 6px}.yf-lnav .yf-navcnt{font-size:12px}}
@media(max-width:900px){.yf-layout{grid-template-columns:124px minmax(0,1fr) 208px;gap:10px}.yf-lnav .yf-navcnt{display:none}.yf-lnav li a{font-size:12px;gap:6px;padding:6px 7px}.yf-lnav .yf-navname{overflow:hidden;text-overflow:ellipsis}}
@media(max-width:760px){.yf-layout{grid-template-columns:minmax(0,1fr)}.yf-left{order:-1;position:static;margin:0 0 10px}.yf-side{position:static;order:2;min-width:0}.yf-lgroup-t,.yf-lnav-new,.yf-star{display:none}.yf-lnav{border:0;background:transparent;display:flex;flex-wrap:nowrap;gap:6px;overflow-x:auto;padding:0 0 6px;-webkit-overflow-scrolling:touch;scrollbar-width:none;-ms-overflow-style:none}
.yf-lnav::-webkit-scrollbar{width:0;height:0;display:none}.yf-lnav ul{display:contents}.yf-lnav li{flex:0 0 auto}.yf-main{padding-bottom:64px}.yf-lnav li a{display:inline-flex;white-space:nowrap;border:1px solid ${BD};border-radius:999px;padding:5px 11px;background:${CARD}}}
@media(max-width:760px){.yf-brow{gap:9px}.yf-brow .bl{display:none}.yf-brow .bc{width:50px}.yf-top input[type=search]{width:140px}}
@media(max-width:560px){.yf-forum{padding:0 2px}.yf-top{gap:8px}.yf-top form{width:100%}.yf-top input[type=search]{width:100%}}
</style>`;
}
/** 唯一视觉改动：宽度 = 平台默认宽度；不碰源三栏列宽 */
/* 主题 bundle 里有 `html body .yf-forum{max-width:none}`（0,0,2,1），
   普通类选择器盖不住。老吕要求论坛用平台默认宽度，必须同级 + !important。 */
const WIDTH_OVERRIDE = '<style>html body .kg-forum-main, html body .yf-forum { max-width: var(--wrap,1600px) !important; }</style>';
function forumCss() { return yfCss() + '\n' + WIDTH_OVERRIDE; }

/* ─────────────────────────────────────────────────────────────────────────────
 * 4. 源脚本（分享 / 点赞 / 草稿自动保存 / 格式工具栏）
 * ───────────────────────────────────────────────────────────────────────────── */

function yfJs() {
  return `<script>(function(){
var toast=function(m){var t=document.getElementById('yf-toast');if(!t){t=document.createElement('div');t.id='yf-toast';t.className='yf-toast';document.body.appendChild(t);}t.textContent=m;t.className='yf-toast on';clearTimeout(t._h);t._h=setTimeout(function(){t.className='yf-toast';},1900);};
document.addEventListener('click',function(ev){
  var b=ev.target.closest('[data-share]');if(!b)return;ev.preventDefault();
  var u=b.getAttribute('data-share'),ok=function(){toast('链接已复制：'+u);};
  if(navigator.clipboard&&navigator.clipboard.writeText){navigator.clipboard.writeText(u).then(ok,function(){toast('请手动复制链接');window.prompt('复制链接',u);});}
  else{var i=document.createElement('textarea');i.value=u;i.style.position='fixed';i.style.left='-9999px';document.body.appendChild(i);i.select();try{document.execCommand('copy');ok();}catch(e){toast('请手动复制链接');window.prompt('复制链接',u);}i.remove();}
});
document.addEventListener('submit',function(ev){
  var f=ev.target;if(!f||!f.hasAttribute('data-react'))return;ev.preventDefault();
  var bt=ev.submitter,fd=new FormData(f);if(bt&&bt.name){fd.set(bt.name,bt.value);}
  fetch(f.getAttribute('action'),{method:'POST',body:fd,credentials:'same-origin',headers:{'X-Requested-With':'fetch'}})
   .then(function(r){return r.json();}).then(function(d){
     if(!d){return;}if(!d.ok){if(d.login&&d.url){location.href=d.url;}else{toast(d.error||'操作失败');}return;}
     var rel=d.post_type+':'+d.post_id;
     document.querySelectorAll('[data-rel="'+rel+'"][data-kind="'+d.kind+'"]').forEach(function(el){
       el.classList.toggle('on',!!d.mine);el.setAttribute('aria-pressed',d.mine?'true':'false');
       var n=el.querySelector('b');if(n){n.textContent=d.count;}
     });
   }).catch(function(){toast('网络错误，请重试');});
});
(function(){
  var f=document.querySelector('form[data-yf-draft]');if(!f)return;
  var kind=f.getAttribute('data-yf-draft'),tid=f.getAttribute('data-thread')||'0';
  var ta=f.querySelector('textarea[name=content]'),ti=f.querySelector('input[name=title]');
  var key='yf-draft:'+kind+':'+tid,last='',timer=null,saving=false,submitted=false;
  function snap(){return JSON.stringify([ti?ti.value:'',ta?ta.value:'']);}
  function local(on){try{if(on){localStorage.setItem(key,snap());}else{localStorage.removeItem(key);}}catch(e){}}
  function state(s){var el=document.getElementById('yf-draft-state');if(el){el.textContent=s;}}
  function save(){
    if(saving||submitted)return;var v=snap();if(v===last)return;
    var fd=new FormData(f);fd.set('action','draft_save');fd.set('ajax','1');fd.set('kind',kind);fd.set('thread_id',tid);
    saving=true;
    fetch(f.getAttribute('action'),{method:'POST',body:fd,credentials:'same-origin',headers:{'X-Requested-With':'fetch'}})
      .then(function(r){return r.json();}).then(function(d){if(d&&d.ok){last=v;state('草稿已保存 '+d.saved_at);}})
      .catch(function(){}).then(function(){saving=false;});
  }
  function changed(){local(true);clearTimeout(timer);timer=setTimeout(save,2500);}
  if(ta){ta.addEventListener('input',changed);}
  if(ti){ti.addEventListener('input',changed);}
  f.addEventListener('submit',function(){submitted=true;clearTimeout(timer);last=snap();local(false);});
  window.addEventListener('pagehide',function(){if(submitted)return;if(snap()!==last){local(true);try{var fd=new FormData(f);fd.set('action','draft_save');fd.set('ajax','1');fd.set('kind',kind);fd.set('thread_id',tid);fetch(f.getAttribute('action'),{method:'POST',body:fd,credentials:'same-origin',keepalive:true,headers:{'X-Requested-With':'fetch'}});}catch(e){}}});
})();
})();</script>`;
}
function toolbarJs() {
  return `<script>
(function(){
  if (window.__yfTb) { return; } window.__yfTb = 1;
  function fire(ta){ ta.dispatchEvent(new Event('input', { bubbles: true })); }
  function wrap(ta, before, after, ph){
    var s = ta.selectionStart, e = ta.selectionEnd, v = ta.value;
    var sel = v.slice(s, e) || ph || '';
    var head = v.slice(0, s), tail = v.slice(e);
    var A = (after === null) ? before : after;
    if (A === before && head.slice(-before.length) === before && tail.slice(0, before.length) === before) {
      ta.value = head.slice(0, -before.length) + sel + tail.slice(before.length);
      ta.selectionStart = s - before.length; ta.selectionEnd = e - before.length;
    } else {
      ta.value = head + before + sel + A + tail;
      ta.selectionStart = s + before.length;
      ta.selectionEnd = s + before.length + sel.length;
    }
    ta.focus(); fire(ta);
  }
  function prefixLines(ta, pfx){
    var v = ta.value, s = ta.selectionStart, e = ta.selectionEnd;
    var ls = v.lastIndexOf('\\n', s - 1) + 1;
    var nl = v.indexOf('\\n', e), le = (nl === -1 ? v.length : nl);
    var block = v.slice(ls, le), lines = block.split('\\n');
    var all = lines.every(function(l){ return l.indexOf(pfx) === 0; });
    lines = lines.map(function(l){ return all ? l.slice(pfx.length) : pfx + l; });
    var nb = lines.join('\\n');
    ta.value = v.slice(0, ls) + nb + v.slice(le);
    ta.selectionStart = ls; ta.selectionEnd = ls + nb.length;
    ta.focus(); fire(ta);
  }
  function insertAt(ta, text){
    var s = ta.selectionStart, v = ta.value;
    ta.value = v.slice(0, s) + text + v.slice(s);
    ta.selectionStart = ta.selectionEnd = s + text.length;
    ta.focus(); fire(ta);
    return s;
  }
  function pick(ta){
    var inp = document.createElement('input');
    inp.type = 'file'; inp.accept = 'image/*'; inp.multiple = true;
    inp.style.display = 'none';
    document.body.appendChild(inp);
    inp.addEventListener('change', function(){
      var arr = [].slice.call(inp.files || []);
      arr.forEach(function(f){
        if (f.size > 5 * 1024 * 1024) { insertAt(ta, '\\n![已跳过：' + f.name + ' 超过 5MB]()\\n'); return; }
        var ph = '![上传中 ' + (f.name || '') + ']()';
        insertAt(ta, ph);
        var fr = new FileReader();
        fr.onload = function(){ ta.value = ta.value.replace(ph, '![' + String(f.name || '图片').replace(/[\\[\\]\\(\\)]/g, '') + '](' + String(fr.result) + ')'); fire(ta); };
        fr.readAsDataURL(f);
      });
      document.body.removeChild(inp);
    });
    inp.click();
  }
  document.addEventListener('click', function(ev){
    var b = ev.target.closest ? ev.target.closest('.yf-tb-b') : null;
    if (!b) { return; }
    ev.preventDefault();
    var scope = b.closest('.yf-form') || document;
    var ta = scope.querySelector('textarea[name="content"]');
    if (!ta) { return; }
    var op = b.getAttribute('data-tb');
    if (op === 'bold') { wrap(ta, '**', '**', '加粗文字'); }
    else if (op === 'italic') { wrap(ta, '*', '*', '斜体文字'); }
    else if (op === 'code') { wrap(ta, '\`', '\`', 'code'); }
    else if (op === 'h2') { prefixLines(ta, '## '); }
    else if (op === 'quote') { prefixLines(ta, '> '); }
    else if (op === 'ul') { prefixLines(ta, '- '); }
    else if (op === 'link') { wrap(ta, '[', '](https://example.com)', '链接文字'); }
    else if (op === 'img') { pick(ta); }
  }, false);
})();
</script>`;
}

/* ─────────────────────────────────────────────────────────────────────────────
 * 5. 结构片段
 * ───────────────────────────────────────────────────────────────────────────── */

const BOARD_ICONS = {
  'browser-help': '<path d="M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20Z"/><path d="M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3"/><path d="M12 17h.01"/>',
  'browser-talk': '<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/>',
  'browser-compare': '<path d="M12 3v18"/><path d="M5 8h14"/><path d="M5 8 2 15h6Z"/><path d="M19 8l-3 7h6Z"/>',
  'browser-sync': '<path d="M21 12a9 9 0 0 1-9 9 9 9 0 0 1-6.4-2.6"/><path d="M3 12a9 9 0 0 1 9-9 9 9 0 0 1 6.4 2.6"/><path d="M21 3v6h-6"/><path d="M3 21v-6h6"/>',
  'browser-privacy': '<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10Z"/>',
  'browser-ext': '<path d="M20.5 7H19V4a1 1 0 0 0-1-1h-3a1 1 0 0 0-1 1v3h-2V4a1 1 0 0 0-1-1H8a1 1 0 0 0-1 1v3H5.5a2.5 2.5 0 0 0 0 5H7v3a1 1 0 0 0 1 1h3v-2.5a2.5 2.5 0 0 1 5 0V19h3a1 1 0 0 0 1-1v-3h1.5a2.5 2.5 0 0 0 0-5Z"/>',
  'browser-version': '<path d="M12 2 2 7l10 5 10-5-10-5Z"/><path d="m2 17 10 5 10-5"/><path d="m2 12 10 5 10-5"/>',
  'browser-tools': '<path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z"/>',
  'tools': '<path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z"/>',
  'site-feedback': '<path d="M12 9v4"/><path d="M12 17h.01"/><path d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0Z"/>',
  'general': '<circle cx="12" cy="12" r="10"/><path d="M2 12h20"/><path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10Z"/>',
};
function boardIcon(slug) {
  const inner = BOARD_ICONS[slug] || '<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/>';
  return '<svg xmlns="http://www.w3.org/2000/svg" width="17" height="17" viewBox="0 0 24 24" fill="none" ' +
    'stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">' + inner + '</svg>';
}
const BOARD_COLORS = {
  gust: '#3b82f6', yecha: '#8b5cf6', kingfisher: '#f59e0b',
  'browser-help': '#ef4444', 'browser-talk': '#06b6d4', tools: '#10b981', general: '#6b7280',
  'browser-feedback': '#ec4899', 'browser-versions': '#0ea5e9', 'browser-migration': '#14b8a6',
  'browser-privacy': '#a855f7', 'browser-dev': '#6366f1', help: '#f97316', feedback: '#eab308', showcase: '#84cc16',
};
function boardColor(slug) { return BOARD_COLORS[slug] || 'hsl(var(--primary))'; }
function bname(b) { return b && str(b.name_en).trim() ? str(b.name_en) : str(b && b.name); }

function badges(th) {
  let h = '';
  if (num(th.pinned) === 1) h += '<span class="yf-tag pin">置顶</span>';
  if (num(th.featured) === 1) h += '<span class="yf-tag good">精华</span>';
  if (num(th.locked) === 1) h += '<span class="yf-tag lock">已锁</span>';
  return h;
}
function avatar(u, size) {
  size = num(size) || 36;
  const name = uname(u);
  const av = str(u && u.avatar).trim();
  if (/^(https?:\/\/|\/)/.test(av)) {
    return '<img class="ava-img" src="' + esc(av) + '" alt="' + esc(name) + '" width="' + size + '" height="' + size + '" loading="lazy">';
  }
  const ch = name ? name.slice(0, 1).toUpperCase() : '?';
  let hue = 0;
  for (let i = 0; i < name.length; i++) hue = (hue * 31 + name.charCodeAt(i)) % 360;
  const st = 'background:hsl(' + hue + ',46%,88%);color:hsl(' + hue + ',48%,26%)';
  return '<span class="ava" style="' + st + ';width:' + size + 'px;height:' + size + 'px;font-size:' + Math.max(11, Math.round(size * 0.42)) + 'px">' + esc(ch) + '</span>';
}
function pager(cur, pages, base, key) {
  if (pages <= 1) return '';
  key = key || 'p';
  cur = clampInt(cur, 1, pages);
  let h = '<nav class="yf-pg" aria-label="pager">';
  if (cur > 1) h += '<a href="' + esc(yfUrl(Object.assign({}, base, { [key]: cur - 1 }))) + '" rel="prev">‹</a>';
  for (let i = 1; i <= pages; i++) {
    if (pages > 9 && Math.abs(i - cur) > 2 && i !== 1 && i !== pages) continue;
    h += '<a class="' + (i === cur ? 'on' : '') + '" href="' + esc(yfUrl(Object.assign({}, base, { [key]: i }))) + '">' + i + '</a>';
  }
  if (cur < pages) h += '<a href="' + esc(yfUrl(Object.assign({}, base, { [key]: cur + 1 }))) + '" rel="next">›</a>';
  return h + '</nav>';
}
function loginUrl(back) { return '/login?to=' + encodeURIComponent(str(back || '/')); }
function csrfField() { return '<input type="hidden" name="_csrf" value="">'; }

function ctxMe(ctx) {
  const m = ctx && ctx.me;
  if (!m) return null;
  return { id: num(m.id), username: str(m.username), display_name: str(m.display_name || m.nick), role: str(m.role), avatar: str(m.avatar) };
}
function isAdmin(me) { return !!me && (me.role === 'admin' || num(me.id) === 2); }
function canEdit(me, ownerId) { return !!me && (num(me.id) === num(ownerId) || isAdmin(me)); }

function searchBox(q) {
  return '<div class="yf-w yf-searchbox"><form method="get" action="/forum-search.html" role="search">' +
    '<input type="search" name="q" value="' + esc(q || '') + '" placeholder="搜索帖子" aria-label="搜索帖子">' +
    '<button class="yf-sbtn" type="submit">搜索</button></form></div>';
}
function userCard(me, back) {
  if (!me || !num(me.id)) {
    return '<div class="yf-w yf-sidebox"><p>登录后即可发帖与回帖。</p>' +
      '<a class="yf-btn" href="' + esc(loginUrl(back)) + '">去登录 →</a>' +
      '<a class="yf-btn2" style="width:100%;justify-content:center;box-sizing:border-box;margin-top:6px" href="/register">注册账号</a></div>';
  }
  const u = userById(me.id);
  return '<div class="yf-w yf-sidebox yf-ucard"><div class="yf-uhd">' + avatar(u, 34) +
    '<div><a class="yf-uname" href="' + esc(yfUrl({ u: me.id })) + '">' + esc(uname(u)) + '</a>' +
    '<div class="yf-usub">已登录</div></div></div><div class="yf-ulinks">' +
    '<a href="' + esc(yfUrl({ view: 'all', unread: 1 })) + '">未读 <b>0</b></a>' +
    '<a href="' + esc(yfUrl({ mode: 'drafts' })) + '">草稿 <b>0</b></a>' +
    '<a href="/user/notifications">消息</a><a href="/logout">退出</a></div>' +
    '<a class="yf-btn yf-ubtn" href="' + esc(yfUrl({ mode: 'new' })) + '">+ 发新帖</a></div>';
}
function hotBlock(cur) {
  cur = ['24h', '36h', 'week'].includes(cur) ? cur : '24h';
  const d = hotRows(cur), rows = d.rows || [], fb = !!d.fb;
  const CN = { '24h': '24 小时', '36h': '36 小时', week: '一周' };
  let tabs = '';
  for (const [k, label] of [['24h', '24小时'], ['36h', '36小时'], ['week', '一周']]) {
    tabs += '<a class="' + (cur === k ? 'on' : '') + '" href="' + esc(yfUrl({ hot: k })) + '">' + label + '</a>';
  }
  let li = '';
  for (const r of rows) {
    const sub = fb ? '' : '近 ' + CN[cur] + ' ' + num(r.c) + ' 回复';
    li += '<li><a href="' + esc(yfUrl({ t: num(r.id) })) + '"><span class="yf-hot-t">' + esc(str(r.title)) + '</span>' +
      (sub ? '<span class="yf-hot-c">' + esc(sub) + '</span>' : '') + '</a></li>';
  }
  if (!li) li = '<li class="yf-hot-empty">还没有讨论。发第一帖？</li>';
  const note = fb ? '<p class="yf-hot-note">这段时间还没有回复，下面是最近发布的主题。</p>' : '';
  return '<div class="yf-w yf-hot"><h4>每日热榜</h4><div class="yf-hot-tabs">' + tabs + '</div>' + note +
    '<ul class="yf-hot-list">' + li + '</ul></div>';
}
function side(curB, hot, me, back) {
  const stats = statsRow();
  const boards = boardsStats();
  let li = '';
  for (const b of Object.values(boards)) {
    li += '<li><a' + (curB && str(b.id) === str(curB) ? ' class="on"' : '') + ' href="' + esc(yfUrl({ b: num(b.id) })) + '">' +
      '<span>' + esc(bname(b)) + '</span><span class="n">' + num(b.tc) + '</span></a></li>';
  }
  const st = '<div class="yf-stats"><span><b>' + stats.tt + '</b>主题</span>' +
    '<span><b>' + (stats.tt + stats.rt) + '</b>帖数</span><span><b>' + stats.uc + '</b>会员</span></div>' +
    '<div class="yf-online"><span class="yf-dot"></span>在线会员 <b>' + stats.online + '</b></div>';
  let latest = '';
  for (const th of latestTopics(5)) {
    latest += '<li><a href="' + esc(yfUrl({ t: num(th.id) })) + '"><span>' + esc(str(th.title)) + '</span><span class="n">' + num(th.replies) + '</span></a></li>';
  }
  if (!latest) latest = '<li><span class="yf-empty" style="padding:10px 4px">暂无主题</span></li>';
  const lm = stats.lm ? '<p style="margin:8px 0 0;font-size:12px;color:hsl(var(--muted-foreground))">最新会员：<a href="' +
    esc(yfUrl({ u: num(stats.lm.id) })) + '" style="color:hsl(var(--primary));text-decoration:none">' + esc(uname(stats.lm)) + '</a></p>' : '';
  return '<aside class="yf-side">' + searchBox('') + userCard(me, back) + hotBlock(hot) +
    '<div class="yf-w"><h4>论坛统计</h4>' + st + lm + '</div></aside>';
}
function leftNav(curB, me) {
  const boards = boardsStats();
  const OWN = ['research', 'oral', 'kingfisher', 'gust', 'yecha'];
  let ownLi = '', comLi = '';
  for (const b of Object.values(boards)) {
    const slug = str(b.slug);
    const row = '<li><a class="' + (!curB && num(curB) !== num(b.id) ? '' : (str(curB) === str(b.id) ? 'on' : '')) + '" href="' +
      esc(yfUrl({ b: num(b.id) })) + '"><span class="yf-navdot" style="--c:' + esc(boardColor(slug)) + '"></span>' +
      '<span class="yf-navname">' + esc(bname(b)) + '</span><span class="yf-navcnt">' + num(b.tc) + '</span></a></li>';
    if (OWN.includes(slug)) ownLi += row; else comLi += row;
  }
  const all = !num(curB);
  let html = '<aside class="yf-left"><nav class="yf-lnav" aria-label="社区板块"><ul><li><a class="' + (all ? 'on' : '') +
    '" href="' + esc(yfUrl()) + '"><span class="yf-navdot" style="--c:hsl(var(--primary))"></span><span class="yf-navname">全部主题</span></a></li></ul>';
  if (ownLi) html += '<div class="yf-lgroup"><span class="yf-lgroup-t">自有主题</span></div><ul>' + ownLi + '</ul>';
  if (comLi) html += '<div class="yf-lgroup"><span class="yf-lgroup-t">讨论与反馈</span></div><ul>' + comLi + '</ul>';
  html += '<a class="yf-lnav-new" href="' + esc(yfUrl({ mode: 'new' })) + '">+ 发新帖</a></nav>';
  let ol = '', rank = 0;
  for (const u of starUsers(5)) {
    rank++;
    const nm = uname(u);
    ol += '<li><span class="yf-star-i' + (rank <= 3 ? ' top' : '') + '">' + rank + '</span><a href="' +
      esc(yfUrl({ u: num(u.id) })) + '">' + esc(nm) + '</a><b>' + num(u.c) + '</b></li>';
  }
  if (!ol) ol = '<li class="yf-star-empty">还没有人发帖</li>';
  html += '<div class="yf-star"><h4>发帖之星</h4><ol>' + ol + '</ol></div></aside>';
  return html;
}
function frame(inner, curB, r, ctx) {
  const me = ctxMe(ctx);
  const back = routeOf(r) || '/forum.html';
  const mob = '<div class="yf-mobtop">' + searchBox('') + userCard(me, back) + '</div>';
  const head = '<div class="yf-head"><h1>抗日社区</h1><p class="yf-sub">浏览、考证、分享抗战史料 —— 用证据说话，别信来路不明的故事。</p></div>';
  return '<div class="yf-forum">' + head + '<div class="yf-layout">' + leftNav(curB, me) +
    '<div class="yf-main">' + mob + inner + '</div>' + side(curB, r.hot || '', me, back) + '</div></div>' +
    yfJs() + toolbarJs();
}
function notFound() {
  return '<div class="yf-wrap"><div class="yf-empty">内容不存在或已被删除。<br><br><a class="yf-btn2" href="/forum.html">← 返回社区</a></div></div>';
}

function reactForm(type, id, tid) {
  let h = '<span class="yf-reacts">';
  for (const [k, emo] of [['like', '👍'], ['love', '❤️'], ['haha', '😄']]) {
    h += '<span class="yf-react" data-rel="' + type + ':' + id + '" data-kind="' + k + '">' + emo + ' <b>0</b></span>';
  }
  return h + '</span>';
}
function shareBtn(tid, postId, ctx) {
  const origin = str(ctx && ctx.origin).replace(/\/$/, '');
  const u = origin + '/forum/f/' + num(tid) + (num(postId) ? '/' + num(postId) : '') + (num(postId) ? '#p' + num(postId) : '');
  return '<button type="button" class="yf-share" data-share="' + esc(u) + '" title="复制该层永久链接">🔗 分享</button>';
}
function toolbar() {
  const b = [
    ['bold', 'B', '加粗', 'font-weight:700'], ['italic', 'I', '斜体', 'font-style:italic'],
    ['h2', 'H', '小标题', ''], ['link', '🔗', '插入链接', ''], ['img', '🖼', '插入图片', ''],
    ['code', '</>', '行内代码', 'font-family:ui-monospace,monospace;font-size:12px'],
    ['quote', '❝', '引用', ''], ['ul', '≡', '列表', ''],
  ];
  let h = '<div class="yf-tb">';
  for (const x of b) {
    h += '<button type="button" class="yf-tb-b" data-tb="' + x[0] + '" title="' + esc(x[2]) + '"' +
      (x[3] ? ' style="' + x[3] + '"' : '') + '>' + esc(x[1]) + '</button>';
  }
  return h + '<span class="yf-tb-tip">支持 Markdown · 图片可粘贴/拖入</span></div>';
}

/* ─────────────────────────────────────────────────────────────────────────────
 * 6. 各视图
 * ───────────────────────────────────────────────────────────────────────────── */

function threadRow(th, withBoard) {
  const u = userById(th.user_id);
  let meta = '<span>' + esc(uname(u)) + '</span>';
  if (withBoard && num(th.board_id)) {
    const b = boardsStats()[num(th.board_id)] || boardBy(th.board_id);
    if (b) meta = '<a class="bchip" href="' + esc(yfUrl({ b: num(b.id) })) + '">' + esc(bname(b)) + '</a>' + meta;
  }
  meta += '<span>·</span><time>' + esc(ago(th.created_at)) + '</time>';
  if (num(th.replies) > 0) {
    const lu = userById(num(th.last_user_id) || num(th.user_id));
    meta += '<span>· 最后回复 ' + esc(uname(lu)) + ' ' + esc(ago(th.last_at)) + '</span>';
  }
  return '<li class="yf-thread"><a class="yf-ava" href="' + esc(yfUrl({ u: num(th.user_id) })) + '">' + avatar(u, 36) + '</a>' +
    '<div class="tc"><div class="tt">' + badges(th) + '<a href="' + esc(yfUrl({ t: num(th.id) })) + '">' + esc(str(th.title)) + '</a></div>' +
    '<div class="tm">' + meta + '</div></div><div class="cnt"><span><b>' + num(th.replies) + '</b>回复</span>' +
    '<span><b>' + num(th.views) + '</b>查看</span></div></li>';
}
function boardRow(b) {
  const bid = num(b.id);
  const s = boardsStats()[bid] || b;
  const lt = boardLastMap()[bid];
  let last = '';
  if (lt) {
    last = '<div class="bl"><b>最后发表</b><a href="' + esc(yfUrl({ t: num(lt.id) })) + '">' + esc(str(lt.title).slice(0, 22)) + '</a>' +
      esc(uname(userById(num(lt.last_user_id) || num(lt.user_id)))) + ' · ' + esc(ago(lt.last_at)) + '</div>';
  }
  return '<div class="yf-brow"><a class="bb" href="' + esc(yfUrl({ b: bid })) + '"><span class="yf-ico">' + boardIcon(str(b.slug)) + '</span>' +
    '<div style="min-width:0"><b>' + esc(bname(b)) + '</b><p>' + esc(str(b.intro)) + '</p></div></a>' +
    '<div class="bc"><b>' + num(s.tc) + '</b>主题</div><div class="bc"><b>' + num(s.rc) + '</b>回复</div>' + last + '</div>';
}
function indexView(sort, filter, boardId) {
  sort = ['new', 'hot', 'good'].includes(sort) ? sort : 'new';
  let where = "status='normal'";
  let order = 'pinned DESC, COALESCE(last_at, created_at) DESC, id DESC';
  if (sort === 'hot') order = 'pinned DESC, replies DESC, views DESC, id DESC';
  if (sort === 'good') where += ' AND featured=1';
  if (filter === 'hot') order = 'pinned DESC, replies DESC, views DESC, id DESC';
  if (filter === 'good') where += ' AND featured=1';
  const args = [];
  if (num(boardId)) { where += ' AND board_id=?'; args.push(num(boardId)); }
  const rows = q('SELECT * FROM ' + T + ' WHERE ' + where + ' ORDER BY ' + order + ' LIMIT 30', args);
  let body = '';
  for (const th of rows) body += threadRow(th, true);
  if (!body) body = '<div class="yf-empty">还没有帖子，来发第一帖吧。</div>';
  let tabs = '';
  for (const [k, lb] of [['new', '最新'], ['hot', '热议'], ['good', '精华']]) {
    tabs += '<a class="' + (sort === k ? 'on' : '') + '" href="' + esc(yfUrl({ sort: k })) + '">' + lb + '</a>';
  }
  const total = one('SELECT COUNT(*) c FROM ' + T + " WHERE status='normal'");
  const bar = '<div class="yf-toolbar"><div class="yf-tabs">' + tabs + '</div><span class="yf-toolbar-n">' +
    (total ? num(total.c) : 0) + ' 个主题</span></div>';
  return '<div class="yf-wrap"><div class="yf-head"><h1>论坛讨论</h1><p class="yf-sub">浏览器用得顺手不顺手，来这里问、来聊——干净、轻快、不吵。</p></div>' +
    '<p class="yf-sub" style="color:hsl(var(--muted-foreground));margin-top:-6px">游客可浏览；登录后可发帖与回帖。</p>' +
    bar + '<ul class="yf-tlist">' + body + '</ul></div>';
}
function listView(kind, page, filter) {
  const unreadOnly = kind === 'unread';
  let where = "status='normal'";
  let order = 'pinned DESC, last_at DESC, id DESC';
  if (filter === 'hot') order = 'pinned DESC, replies DESC, views DESC, id DESC';
  if (filter === 'good') where += ' AND featured=1';
  if (unreadOnly) where += ' AND 1=0';
  const total = one('SELECT COUNT(*) c FROM ' + T + ' WHERE ' + where);
  const pages = Math.max(1, Math.ceil((total ? num(total.c) : 0) / 20));
  page = clampInt(page, 1, pages);
  const rows = q('SELECT * FROM ' + T + ' WHERE ' + where + ' ORDER BY ' + order + ' LIMIT 20 OFFSET ' + ((page - 1) * 20));
  let body = '';
  for (const th of rows) body += threadRow(th, true);
  if (!body) body = '<div class="yf-empty">' + (unreadOnly ? '没有未读主题，全部看完了。' : '还没有帖子，来发第一帖吧。') + '</div>';
  const base = unreadOnly ? { view: 'all', unread: 1 } : { view: 'all' };
  const bar = '<div class="yf-bar"><a class="yf-btn2 sm" href="' + esc(yfUrl()) + '">← 返回社区</a>' +
    '<span style="color:#9a9a90;font-size:13px">' + (total ? num(total.c) : 0) + ' 个主题</span>' +
    '<a class="yf-btn" style="margin-left:auto" href="' + esc(yfUrl({ mode: 'new' })) + '">+ 发新帖</a></div>';
  const tabs = unreadOnly ? '' : '<div class="yf-tabs">' +
    '<a class="' + (!filter ? 'on' : '') + '" href="' + esc(yfUrl({ view: 'all' })) + '">最新</a>' +
    '<a class="' + (filter === 'hot' ? 'on' : '') + '" href="' + esc(yfUrl({ view: 'all', f: 'hot' })) + '">最热</a>' +
    '<a class="' + (filter === 'good' ? 'on' : '') + '" href="' + esc(yfUrl({ view: 'all', f: 'good' })) + '">精华</a></div>';
  return '<div class="yf-wrap"><div class="yf-head"><h1>' + (unreadOnly ? '未读主题' : '全部主题') + '</h1><p class="yf-sub">' +
    (unreadOnly ? '只看有未读回复的主题；进入主题即标记已读。' : '按最新回复、热度或精华筛选。') + '</p></div>' +
    bar + tabs + '<ul class="yf-tlist">' + body + '</ul>' + pager(page, pages, base) +
    '<p style="color:#9a9a90;font-size:12.5px;margin-top:18px;">Powered by YeCha Forum</p></div>';
}
function boardView(id, page, filter, ctx) {
  const b = boardBy(id);
  if (!b) return { html: notFound(), title: '404', status: 404, curB: '' };
  let where = 'board_id=? AND status=\'normal\'';
  let order = 'pinned DESC, last_at DESC, id DESC';
  if (filter === 'hot') order = 'pinned DESC, replies DESC, views DESC, id DESC';
  if (filter === 'good') where += ' AND featured=1';
  const args = [num(b.id)];
  const total = one('SELECT COUNT(*) c FROM ' + T + ' WHERE ' + where, args);
  const pages = Math.max(1, Math.ceil((total ? num(total.c) : 0) / 20));
  page = clampInt(page, 1, pages);
  const rows = q('SELECT * FROM ' + T + ' WHERE ' + where + ' ORDER BY ' + order + ' LIMIT 20 OFFSET ' + ((page - 1) * 20), args);
  let body = '';
  for (const th of rows) body += threadRow(th, false);
  if (!body) body = '<div class="yf-empty">这里还没有帖子，来发第一帖吧。</div>';
  const base = { b: num(b.id) };
  const crumbs = '<div class="yf-crumbs"><a href="' + esc(yfUrl()) + '">社区</a> › <span>' + esc(bname(b)) + '</span></div>';
  const head = '<div class="yf-head"><h1>' + esc(bname(b)) + '</h1><p class="yf-sub">' + esc(str(b.intro)) + '</p></div>';
  const bar = '<div class="yf-bar"><a class="yf-btn2 sm" href="' + esc(yfUrl()) + '">← 返回</a>' +
    '<span style="color:#9a9a90;font-size:13px">' + (total ? num(total.c) : 0) + ' 主题</span>' +
    '<a class="yf-btn" style="margin-left:auto" href="' + esc(yfUrl({ mode: 'new', b: num(b.id) })) + '">+ 发新帖</a></div>';
  const tabs = '<div class="yf-tabs">' +
    '<a class="' + (!filter ? 'on' : '') + '" href="' + esc(yfUrl({ b: num(b.id) })) + '">最新</a>' +
    '<a class="' + (filter === 'hot' ? 'on' : '') + '" href="' + esc(yfUrl({ b: num(b.id), f: 'hot' })) + '">最热</a>' +
    '<a class="' + (filter === 'good' ? 'on' : '') + '" href="' + esc(yfUrl({ b: num(b.id), f: 'good' })) + '">精华</a></div>';
  return {
    html: '<div class="yf-wrap">' + crumbs + head + bar + tabs + '<ul class="yf-tlist">' + body + '</ul>' + pager(page, pages, base) + '</div>',
    title: bname(b) + ' · 社区', curB: str(b.id),
  };
}
function threadView(id, rp, focusPost, quoteId, ctx, r) {
  const th = threadById(id);
  if (!th) return null;
  const board = th.b_name != null ? { id: num(th.board_id), name: str(th.b_name), name_en: str(th.b_name_en), slug: str(th.b_slug) } : null;
  const rtotal = replyCount(id);
  const rpages = Math.max(1, Math.ceil(rtotal / 20));
  if (num(focusPost)) {
    const chk = focusPos(id, focusPost);
    if (!chk || !chk.found) return null;
    rp = Math.max(1, Math.ceil(chk.pos / 20));
  }
  rp = clampInt(rp, 1, rpages);
  const replies = repliesOf(id, rp, 20);
  const qids = replies.map(x => num(x.quote_id)).filter(x => x > 0);
  const qmap = quoteMap(qids);
  const au = th.username != null ? th : userById(th.user_id);
  const me = ctxMe(ctx);
  const boardLink = board ? '<a class="bchip" href="' + esc(yfUrl({ b: num(board.id) })) + '">' + esc(bname(board)) + '</a>' : '';
  const crumbs = '<div class="yf-crumbs"><a href="' + esc(yfUrl()) + '">社区</a> › ' +
    (board ? '<a href="' + esc(yfUrl({ b: num(board.id) })) + '">' + esc(bname(board)) + '</a> › ' : '') +
    '<span>' + esc(str(th.title).slice(0, 30)) + '</span></div>';
  const edited = str(th.updated_at) && str(th.updated_at) !== str(th.created_at) ? ' · 已编辑' : '';
  const own = canEdit(me, th.user_id);
  let opActions = '';
  if (own) opActions = '<a href="' + esc(yfUrl({ mode: 'edit', t: num(th.id) })) + '">编辑</a>';
  const op = '<h1 class="yf-ttl">' + badges(th) + esc(str(th.title)) + '</h1><div class="yf-thmeta">' + boardLink +
    '<span>楼主 <a href="' + esc(yfUrl({ u: num(th.user_id) })) + '" style="color:#B3541E;text-decoration:none">' + esc(uname(au)) + '</a></span>' +
    '<time>' + esc(dt(th.created_at)) + edited + '</time><span>· ' + num(th.views) + ' 查看</span>' +
    '<span>· ' + rtotal + ' 回复</span><span style="margin-left:auto">' + shareBtn(th.id, 0, ctx) + '</span></div>' +
    '<div class="yf-floor-card op" id="pt' + num(th.id) + '"><div class="yf-fhead"><span class="fn">#1</span>' +
    '<a class="yf-ava" href="' + esc(yfUrl({ u: num(th.user_id) })) + '">' + avatar(au, 26) + '</a>' +
    '<span class="fname">' + esc(uname(au)) + '</span><span>' + esc(dt(th.created_at)) + '</span>' +
    '<span class="fx"><span class="yf-tag pin">楼主</span>' + opActions + '</span></div>' +
    '<div class="yf-fbody">' + md(th.content) + '</div>' +
    '<div class="yf-facts" style="margin:0 16px 12px">' + reactForm('thread', num(th.id), num(th.id)) + '<span style="flex:1"></span>' + shareBtn(th.id, 0, ctx) + '</div></div>';

  let repHtml = '', idx = (rp - 1) * 20 + 2;
  for (const rr of replies) {
    const rid = num(rr.id), ru = rr.username != null ? rr : userById(rr.user_id);
    let quote = '';
    const qid = num(rr.quote_id);
    if (qid > 0 && qmap[qid]) {
      const qu = qmap[qid];
      quote = '<div class="yf-quote"><b>@' + esc(uname(qu)) + '</b> 的楼层:<span class="qp">' + esc(excerpt(qu.content, 160)) + '</span></div>';
    }
    let acts = '<a href="' + esc(yfUrl({ t: num(th.id), quote: rid })) + '#yf-reply">引用</a>';
    if (canEdit(me, rr.user_id)) acts += '<a href="' + esc(yfUrl({ mode: 'edit', rid })) + '">编辑</a>';
    const redited = str(rr.edited_at) ? ' · 已编辑' : '';
    repHtml += '<div class="yf-floor-card" id="p' + rid + '"><a id="yf-r' + rid + '"></a><div class="yf-fhead"><span class="fn">#' + idx + '</span>' +
      '<a class="yf-ava" href="' + esc(yfUrl({ u: num(rr.user_id) })) + '">' + avatar(ru, 26) + '</a>' +
      '<span class="fname">' + esc(uname(ru)) + '</span><span>' + esc(dt(rr.created_at)) + redited + '</span>' +
      '<span class="fx">' + acts + shareBtn(th.id, rid, ctx) + '</span></div>' +
      '<div class="yf-fbody">' + quote + md(rr.content) + '</div>' +
      '<div class="yf-facts" style="margin:0 16px 12px">' + reactForm('reply', rid, num(th.id)) + '</div></div>';
    idx++;
  }
  if (!repHtml) repHtml = '<div class="yf-empty">还没有回帖，坐个沙发吧。</div>';
  let replyBox;
  if (num(th.locked) === 1 && !isAdmin(me)) {
    replyBox = '<div class="yf-form" id="yf-reply"><p style="margin:0;color:#8a8272">该帖已锁定，不再接受新回复。</p></div>';
  } else if (me && num(me.id)) {
    let prefill = '';
    const qid = num(quoteId);
    if (qid > 0) {
      const qr = one("SELECT r.*,u.username,u.display_name FROM " + R + " r LEFT JOIN " + U + " u ON u.id=r.user_id WHERE r.id=? AND r.thread_id=? AND r.status='normal' LIMIT 1", [qid, num(th.id)]);
      if (qr) prefill = '> @' + uname(qr) + '：' + excerpt(qr.content, 200) + '\n\n';
    }
    replyBox = '<div class="yf-form" id="yf-reply"><h3>写回帖</h3><form method="post" action="' +
      esc(yfUrl({ t: num(th.id) })) + '" data-yf-draft="reply" data-thread="' + num(th.id) + '">' + csrfField() +
      '<input type="hidden" name="action" value="reply"><input type="hidden" name="thread_id" value="' + num(th.id) + '">' +
      '<input type="hidden" name="quote_id" value="' + (qid > 0 ? qid : 0) + '">' + toolbar() +
      '<label>内容（支持 Markdown）</label><textarea name="content" required minlength="2" maxlength="60000" placeholder="有话直说，说清楚就好。">' + esc(prefill) + '</textarea>' +
      '<div class="row"><button class="yf-btn" type="submit">发表回帖</button>' +
      (qid > 0 ? '<a class="yf-btn2 sm" href="' + esc(yfUrl({ t: num(th.id) })) + '#yf-reply">取消引用</a>' : '') +
      '<span class="yf-draftstate" id="yf-draft-state"></span></div><div class="hint">发言请友善；草稿会自动保存。</div></form></div>';
  } else {
    replyBox = '<div class="yf-form" id="yf-reply" style="text-align:center;color:#6f767e;font-size:13.5px">登录后即可参与回帖。 <a href="' +
      esc(loginUrl(yfUrl({ t: num(th.id) }))) + '" style="color:#B3541E">去登录 →</a></div>';
  }
  const back = '<div style="margin:14px 0 0"><a class="yf-btn2 sm" href="' + esc(yfUrl({ b: num(th.board_id) })) + '">← 返回版块</a></div>';
  const focusJs = num(focusPost) ? '<script>try{var el=document.getElementById("p' + num(focusPost) + '");if(el){el.classList.add("yf-target");el.scrollIntoView({block:"center"});}}catch(e){}</script>' : '';
  return {
    html: '<div class="yf-wrap">' + crumbs + op + '<div class="yf-sec"><h2>' + rtotal + ' 条回复</h2></div>' +
      repHtml + pager(rp, rpages, { t: num(th.id) }, 'rp') + replyBox + back + focusJs + '</div>',
    title: str(th.title), curB: str(th.board_id),
  };
}
function searchView(q, page) {
  q = str(q).slice(0, 60);
  const like = '%' + q + '%';
  const total = one("SELECT COUNT(*) c FROM " + T + " WHERE status='normal' AND (title LIKE ? OR content LIKE ?)", [like, like]);
  const pages = Math.max(1, Math.ceil((total ? num(total.c) : 0) / 20));
  page = clampInt(page, 1, pages);
  const rows = q ? qLimit(like, page) : [];
  let body = '';
  for (const th of rows) body += threadRow(th, true);
  if (!body) body = '<div class="yf-empty">没有匹配的主题。</div>';
  return '<div class="yf-wrap"><div class="yf-crumbs"><a href="' + esc(yfUrl()) + '">社区</a> › <span>搜索</span></div>' +
    '<div class="yf-head"><h1>搜索</h1><p class="yf-sub">关键词 “' + esc(q) + '” · ' + (total ? num(total.c) : 0) + ' 个结果</p></div>' +
    '<form method="get" action="/forum-search.html" style="display:flex;gap:6px;margin:0 0 14px"><input type="search" name="q" value="' + esc(q) +
    '" style="flex:1;min-width:0;border:1px solid #e2ddd2;border-radius:999px;padding:8px 14px;font:inherit"><button class="yf-btn" type="submit">搜索</button></form>' +
    '<ul class="yf-tlist">' + body + '</ul>' + pager(page, pages, { q }) + '</div>';
}
function qLimit(like, page) {
  return q('SELECT * FROM ' + T + " WHERE status='normal' AND (title LIKE ? OR content LIKE ?) ORDER BY last_at DESC,id DESC LIMIT 20 OFFSET " + ((page - 1) * 20), [like, like]);
}
function profileView(uid) {
  const u = userById(uid);
  if (!u || !num(u.id) || u.username === '?') return { html: notFound(), title: '404', status: 404 };
  const tc = one("SELECT COUNT(*) c FROM " + T + " WHERE user_id=? AND status='normal'", [num(uid)]);
  const rc = one("SELECT COUNT(*) c FROM " + R + " WHERE user_id=? AND status='normal'", [num(uid)]);
  const roleName = u.role === 'admin' ? '管理员' : (u.role === 'subscriber' ? '订阅会员' : '会员');
  const joined = str(u.created_at).slice(0, 10);
  let th = '';
  for (const t of q("SELECT * FROM " + T + " WHERE user_id=? AND status='normal' ORDER BY last_at DESC,id DESC LIMIT 8", [num(uid)])) {
    th += '<li class="yf-thread"><div class="tc"><div class="tt"><a href="' + esc(yfUrl({ t: num(t.id) })) + '">' + esc(str(t.title)) +
      '</a></div><div class="tm"><span>' + esc(ago(t.created_at)) + '</span><span>· ' + num(t.replies) + ' 回复</span></div></div></li>';
  }
  if (!th) th = '<div class="yf-empty">还没有发过主题。</div>';
  let rp = '';
  for (const rr of q("SELECT r.*,t.title ttitle FROM " + R + " r JOIN " + T + " t ON t.id=r.thread_id WHERE r.user_id=? AND r.status='normal' ORDER BY r.id DESC LIMIT 8", [num(uid)])) {
    rp += '<li class="yf-thread"><div class="tc"><div class="tt"><a href="' + esc(yfUrl({ t: num(rr.thread_id) })) + '#yf-r' + num(rr.id) + '">' + esc(str(rr.ttitle).slice(0, 40)) +
      '</a></div><div class="tm"><span>' + esc(excerpt(rr.content, 70)) + '</span><span>· ' + esc(ago(rr.created_at)) + '</span></div></div></li>';
  }
  if (!rp) rp = '<div class="yf-empty">还没有回帖。</div>';
  return {
    html: '<div class="yf-wrap"><div class="yf-crumbs"><a href="' + esc(yfUrl()) + '">社区</a> › <span>' + esc(uname(u)) + '</span></div>' +
      '<div class="yf-prof">' + avatar(u, 64) + '<div><div class="pn">' + esc(uname(u)) + '</div><div class="pm">' + esc(roleName) +
      (joined ? ' · 注册于 ' + esc(joined) : '') + '</div>' + (str(u.bio).trim() ? '<div class="pm">' + esc(u.bio) + '</div>' : '') +
      '<div class="yf-kv"><span><b>' + (tc ? num(tc.c) : 0) + '</b>主题</span><span><b>' + (rc ? num(rc.c) : 0) + '</b>回帖</span></div></div></div>' +
      '<div class="yf-sec"><h2>最近主题</h2></div><ul class="yf-tlist">' + th + '</ul>' +
      '<div class="yf-sec"><h2>最近回帖</h2></div><ul class="yf-tlist">' + rp + '</ul></div>',
    title: '用户资料',
  };
}
function newForm(ctx) {
  const me = ctxMe(ctx);
  const boards = boardsAll();
  let opts = '';
  for (const b of boards) opts += '<option value="' + num(b.id) + '">' + esc(bname(b)) + '</option>';
  const notice = !me ? '<div class="yf-err">请先登录后再发帖。</div>' : '';
  return '<div class="yf-wrap"><div class="yf-crumbs"><a href="' + esc(yfUrl()) + '">社区</a> › <span>发新帖</span></div>' + notice +
    '<div class="yf-form"><h2>发起新帖</h2><form method="post" action="' + esc(yfUrl({ mode: 'new' })) + '" data-yf-draft="thread" data-thread="0">' + csrfField() +
    '<label>选择版块 *</label><select name="board_id" required>' + opts + '</select>' +
    '<label>标题 *</label><input type="text" name="title" required maxlength="200" placeholder="一句话说清你的问题或话题">' +
    '<label>内容 *（支持 Markdown）</label>' + toolbar() +
    '<textarea name="content" required minlength="2" maxlength="60000" placeholder="把背景、想讨论的点写清楚。"></textarea>' +
    '<div class="row"><button class="yf-btn" type="submit" name="action" value="new">发布帖子</button>' +
    '<a class="yf-btn2 sm" href="' + esc(yfUrl()) + '">取消</a><span class="yf-draftstate" id="yf-draft-state"></span></div>' +
    '<div class="hint">请友善发言；草稿会自动保存（本地）。</div></form></div></div>';
}
function editThreadForm(id, ctx) {
  const th = threadById(id);
  if (!th) return { html: notFound(), title: '404', status: 404 };
  const me = ctxMe(ctx);
  if (!canEdit(me, th.user_id)) return { html: '<div class="yf-wrap"><div class="yf-empty">无权编辑该帖。</div></div>', title: '编辑帖子' };
  return '<div class="yf-wrap"><div class="yf-crumbs"><a href="' + esc(yfUrl()) + '">社区</a> › <a href="' + esc(yfUrl({ t: num(th.id) })) + '">' + esc(str(th.title).slice(0, 24)) + '</a> › <span>编辑</span></div>' +
    '<div class="yf-form"><h2>编辑帖子</h2><form method="post" action="' + esc(yfUrl({ mode: 'edit', t: num(th.id) })) + '">' + csrfField() +
    '<input type="hidden" name="id" value="' + num(th.id) + '"><label>标题 *</label>' +
    '<input type="text" name="title" required maxlength="200" value="' + esc(th.title) + '">' +
    '<label>内容 *（支持 Markdown）</label>' + toolbar() +
    '<textarea name="content" required minlength="2" maxlength="60000">' + esc(th.content) + '</textarea>' +
    '<div class="row"><button class="yf-btn" type="submit" name="action" value="edit_thread">保存修改</button>' +
    '<a class="yf-btn2 sm" href="' + esc(yfUrl({ t: num(th.id) })) + '">取消</a></div></form></div></div>';
}
function editReplyForm(id, ctx) {
  const rr = one('SELECT * FROM ' + R + " WHERE id=? AND status='normal' LIMIT 1", [num(id)]);
  if (!rr) return { html: notFound(), title: '404', status: 404 };
  const me = ctxMe(ctx);
  if (!canEdit(me, rr.user_id)) return { html: '<div class="yf-wrap"><div class="yf-empty">无权编辑该回帖。</div></div>', title: '编辑回帖' };
  return '<div class="yf-wrap"><div class="yf-crumbs"><a href="' + esc(yfUrl()) + '">社区</a> › <a href="' + esc(yfUrl({ t: num(rr.thread_id) })) + '">#' + num(rr.id) + '</a> › <span>编辑回帖</span></div>' +
    '<div class="yf-form"><h2>编辑回帖</h2><form method="post" action="' + esc(yfUrl({ mode: 'edit', rid: num(rr.id) })) + '">' + csrfField() +
    '<input type="hidden" name="id" value="' + num(rr.id) + '"><label>内容 *（支持 Markdown）</label>' + toolbar() +
    '<textarea name="content" required minlength="2" maxlength="60000">' + esc(rr.content) + '</textarea>' +
    '<div class="row"><button class="yf-btn" type="submit" name="action" value="edit_reply">保存修改</button>' +
    '<a class="yf-btn2 sm" href="' + esc(yfUrl({ t: num(rr.thread_id) })) + '">取消</a></div></form></div></div>';
}
function draftsView() {
  /* 目标库没有 forum_drafts 表，按空草稿列表渲染，不抛错 */
  return '<div class="yf-wrap"><div class="yf-crumbs"><a href="' + esc(yfUrl()) + '">社区</a> › <span>我的草稿</span></div>' +
    '<div class="yf-head"><h1>我的草稿</h1><p class="yf-sub">草稿只有你自己可见，不会出现在公开列表。发表后自动删除。</p></div>' +
    '<ul class="yf-dlist"><li class="yf-empty">还没有草稿。发帖/回帖时打一半离开，会自动存到这里。</li></ul>' +
    '<div class="yf-bar"><a class="yf-btn2 sm" href="' + esc(yfUrl()) + '">← 返回社区</a>' +
    '<a class="yf-btn" style="margin-left:auto" href="' + esc(yfUrl({ mode: 'new' })) + '">+ 发新帖</a></div></div>';
}

/* ─────────────────────────────────────────────────────────────────────────────
 * 7. render
 * ───────────────────────────────────────────────────────────────────────────── */

function render(r, url, ctx) {
  if (!r) return null;
  ctx = ctx || {};
  const css = forumCss();
  let view, title = '', status;

  switch (r.kind) {
    case 'index':
      view = { html: indexView(r.sort, r.filter, r._params && r._params.b), title: '论坛讨论' };
      break;
    case 'board':
      view = boardView(r.boardId, r.page, r.filter, ctx);
      break;
    case 'thread': {
      const t = threadView(r.threadId, r.replyPage, r.focusPost, r.quote, ctx, r);
      view = t || { html: notFound(), title: '404', status: 404 };
      break;
    }
    case 'user':
      view = profileView(r.userId);
      break;
    case 'search':
      view = { html: searchView(r.q, r.page), title: '搜索' };
      break;
    case 'all':
    case 'unread':
      view = { html: listView(r.kind, r.page, r.filter), title: r.kind === 'unread' ? '未读主题' : '全部主题' };
      break;
    case 'new':
      view = { html: newForm(ctx), title: '发起新帖' };
      break;
    case 'drafts':
      view = { html: draftsView(), title: '我的草稿' };
      break;
    case 'tags':
      /* ★ 必须显式列出来（2026-11-30）：switch 里没有 case 就落到 default 的 404，
         下面那段 bbs 渲染分支根本没机会跑 —— 症状是"代码写了但页面 404"。 */
      view = { html: '', title: '标签' };
      break;
    case 'editThread':
      view = editThreadForm(r.threadId, ctx);
      break;
    case 'editReply':
      view = editReplyForm(r.replyId, ctx);
      break;
    default:
      view = { html: notFound(), title: '404', status: 404 };
  }
  if (view.status) status = view.status;

  /* ★★ 2026-11-30：论坛改用 bbs.laolv.org 的结构与样式，数据仍来自本库
     （老吕：「应该用 bbs.laolv.org 的论坛该色系，之前的抗日论坛除数据其他都不要」）。
     渲染函数直接复用 bbssrv/views/{list,topic}.js，样式用 themes/kangri/forum.css
     （由 tools/gen-forum-css.js 从 bbssrv/public/bbs.css 生成）。
     ★ 只有"能映射"的 kind 走新版；表单页（new/edit）保留旧渲染，套同一个作用域。
     ★ 任何一步失败都回退旧渲染 —— 论坛是最热闹的页面，宁可旧样式也不能白屏。 */
  let body = '';
  try {
    const BB = require('./kangri-forum-bbs');
    const MAP = require('./kangri-forum-map');
    const boards = boardsAll();
    const catMap = {};
    for (const b of boards) catMap[num(b.id)] = { slug: str(b.slug), name: bname(b) };
    /* ★ statsRow() 的 key 是 tt / rt / uc / online / lm（不是 threads/replies/users）。
       上一版按后者取名 → 三个 key 都不存在 → 侧栏四项全 0，且不报错。 */
    const st0 = statsRow();
    const todayN = (() => {
      try { return num((one("SELECT COUNT(*) c FROM " + T + " WHERE status='normal' AND created_at>=?", [cstBefore(24 * 3600 * 1000)]) || {}).c); }
      catch (e) { return 0; }
    })();
    /* 每个板块的篇数：一次 GROUP BY，不要逐块 COUNT */
    const bc = {};
    try { for (const r of q('SELECT board_id, COUNT(*) c FROM ' + T + " WHERE status='normal' GROUP BY board_id", []) || []) bc[num(r.board_id)] = num(r.c); } catch (e) { /* 空表 */ }
    /* ★ 论坛标签（2026-11-30）：从帖子内容里提取的真实标签，
       原来这里是空数组 → 侧栏「标签」区块永远不渲染。 */
    const FT = require('./kangri-forum-tags');
    const curTag = String((r.tag || '') || '');
    const common = {
      boards, tags: FT.topTags(16), curTag, latest: latestTopics(6), me: ctxMe(ctx),
      boardCounts: bc,
      /* ★ hotRows() 返回的是 { rows, fb }，**不是数组** ——
         上一版直接当数组用，.slice 抛错被外层 catch 吞掉 → 整页回退旧样式（页面仍 200）。
         这类"回退兜底反而掩盖 bug"的设计要小心：兜底必须能看出发生过。 */
      hot: (() => { try { const hr = hotRows('week'); return (hr && hr.rows) || []; } catch (e) { return []; } })(),
      stats: { threads: num(st0.tt), replies: num(st0.rt), members: num(st0.uc), today: todayN },
      page: 1, pages: 1,
    };

    if (r.kind === 'board') {
      const b = boardBy(r.boardId);
      common.curBoard = num(b && b.id);
      common.heading = b ? bname(b) : '版块';
      common.cat = b ? { descr: str(b.intro) } : null;
      const rows = q('SELECT * FROM ' + T + " WHERE board_id=? AND status='normal' ORDER BY pinned DESC, last_at DESC, id DESC LIMIT 30", [num(r.boardId)]) || [];
      common.topics = rows.map(th => MAP.toTopic(th, catMap));
      common.count = common.topics.length;
    } else if (r.kind === 'thread') {
      const th = threadById(r.threadId);
      if (th) {
        common.curBoard = num(th.board_id);
        common.heading = str(th.title);
        common.topic = MAP.toTopic(th, catMap);
        common.posts = MAP.toPosts(th, repliesOf(r.threadId, 1, 200) || []);
        common.topics = [];
        const html = BB.threadPage(common);
        if (html) body = BB.forumCss() ? '<style>' + BB.forumCss() + '</style>' + html : html;
      }
    } else {
      let rows;
      if (curTag) {
        /* 带 ?tag= 时只出这个标签下的主题。★ 用 IN (...) 一次查完，
           不要先查 id 再逐个取（55 篇还行，多了就是 N+1）。 */
        const ids = FT.topicIdsOf(curTag);
        if (ids.length) {
          const ph = ids.map(() => '?').join(',');
          rows = q('SELECT * FROM ' + T + " WHERE status='normal' AND id IN (" + ph + ')'
            + ' ORDER BY pinned DESC, COALESCE(last_at, created_at) DESC, id DESC LIMIT 30', ids) || [];
        } else rows = [];
        const tg = FT.allTags().find(x => x.slug === curTag);
        /* 找不到这个标签时要说清楚，别只显示"标签"让读者以为是空列表 */
        common.heading = tg ? ('#' + tg.name) : '没有这个标签';
        if (!tg) common.emptyHint = '标签「' + curTag + '」不存在，可能写错了。可回 /forum-tags.html 看全部标签。';
        common.tagName = tg ? tg.name : '';
      } else {
        rows = q('SELECT * FROM ' + T + " WHERE status='normal' ORDER BY pinned DESC, COALESCE(last_at, created_at) DESC, id DESC LIMIT 30", []) || [];
        common.heading = '抗日社区';
      }
      common.topics = rows.map(th => MAP.toTopic(th, catMap));
      common.count = common.topics.length;
      common.sort = 'latest';
    }

    if (r.kind === 'tags') {
      /* 全部标签页（/forum-tags.html）
         ★ 复用 listPage 的壳（左栏分类/右栏统计都在），只把中间那块换成标签云。
         用 topic 数组传"伪主题"不划算 —— 直接拼一页，但侧栏仍走 BB 的。 */
      const all = FT.allTags();
      const cloud = all.length
        ? '<div class="tags-cloud big">' + all.map(g =>
          `<a class="tag-chip" href="/forum.html?tag=${encodeURIComponent(g.slug)}">${esc(g.name)}<i>${num(g.count)}</i></a>`).join('') + '</div>'
        : '<div class="empty">还没有标签。帖子多了以后跑 <code>node tools/rebuild-forum-tags.js</code> 重建。</div>';
      const html = BB.tagPage(Object.assign({}, common, {
        heading: '标签',
        count: all.length,
        inner: cloud,
      }));
      if (html) body = BB.forumCss() ? '<style>' + BB.forumCss() + '</style>' + html : html;
    }

    if (!body && common.topics) {
      const html = BB.listPage(common);
      if (html) body = BB.forumCss() ? '<style>' + BB.forumCss() + '</style>' + html : html;
    }
  } catch (e) { body = ''; }

  if (!body) body = css + frame(view.html, view.curB || '', r, ctx);
  const out = { body, title: view.title || title, noSide: true };
  if (status) out.status = status;
  return out;
}

/* ─────────────────────────────────────────────────────────────────────────────
 * 8. POST（可选写路径）
 * ───────────────────────────────────────────────────────────────────────────── */

function post(req, res, r, body) {
  if (!r || !body) return false;
  const b = body;
  const action = str(b.action);
  if (action !== 'new' && action !== 'reply') return false;
  const uid = num(b.user_id != null ? b.user_id : (req && req.me && req.me.id));
  if (!uid) return false;
  const title = str(b.title).trim();
  const content = str(b.content).trim();
  if (content.length < 2 || content.length > 60000) return { ok: false, error: '内容长度不合法' };
  const db = writeDb();
  if (!db) return false;
  const now = nowCst();
  try {
    if (action === 'new') {
      if (title.length < 1 || title.length > 200) return { ok: false, error: '标题不合法' };
      const bid = num(b.board_id);
      const board = one('SELECT id FROM ' + B + " WHERE id=? AND status='show' LIMIT 1", [bid]);
      if (!board) return { ok: false, error: '版块不存在' };
      const info = db.prepare('INSERT INTO ' + T +
        ' (board_id,user_id,title,content,views,replies,status,pinned,featured,locked,created_at,updated_at,last_at,last_user_id)' +
        ' VALUES (?,?,?,?,0,0,\'normal\',0,0,0,?,?,?,?)').run(bid, uid, title, content, now, now, now, uid);
      clearCache();
      const tid = num(info.lastInsertRowid);
      return { ok: true, threadId: tid, redirect: yfUrl({ t: tid }) };
    }
    const tid = num(b.thread_id != null ? b.thread_id : r.threadId);
    const th = one("SELECT * FROM " + T + " WHERE id=? AND status='normal' LIMIT 1", [tid]);
    if (!th) return { ok: false, error: '主题不存在' };
    if (num(th.locked) === 1) return { ok: false, error: '主题已锁定' };
    let quote = num(b.quote_id);
    if (quote > 0 && !one("SELECT id FROM " + R + " WHERE id=? AND thread_id=? AND status='normal' LIMIT 1", [quote, tid])) quote = 0;
    const info = db.prepare('INSERT INTO ' + R + " (thread_id,user_id,quote_id,content,status,created_at,edited_at) VALUES (?,?,?,?,'normal',?,NULL)")
      .run(tid, uid, quote || null, content, now);
    db.prepare('UPDATE ' + T + ' SET replies=replies+1, last_at=?, last_user_id=?, updated_at=? WHERE id=?').run(now, uid, now, tid);
    clearCache();
    const rid = num(info.lastInsertRowid);
    return { ok: true, threadId: tid, replyId: rid, redirect: yfUrl({ t: tid }) + '#p' + rid };
  } catch (e) {
    return { ok: false, error: e && e.message ? e.message : '写入失败' };
  }
}

module.exports = { resolve, routeOf, render, post };

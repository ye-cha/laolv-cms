'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const MEDIA = require('./lib/media-name');
/* 上传即转 webp（老吕 2026-12-05 定）。唯一实现在 shared/webp.js。 */
const WEBP = require('./lib/webp');

const DB = require('./lib/db');
const AUTH = require('./lib/auth');
const MD = require('./lib/md');
const TAG = require('./lib/tag-slug');   // 标签身份全站唯一（shared/gen-tags.js 分发）
const { t, tn } = require('./lib/i18n');
const T = require('./lib/time');
const L = require('./views/layout');
const CH = require('./lib/chrome');   // 铁律 4：搜索频道 tab / WAP 菜单的唯一真源
const ICONS = require('./lib/icons'); // 图标与品牌标记（四站同一个真源，见 shared/gen-icons.js）
const LIST = require('./views/list');
const STATS = require('./lib/stats-cache');   // 首页两组数字的 60 秒缓存（P0-3）
const TOPIC = require('./views/topic');
const ME = require('./views/me');
const PMVIEW = require('./views/pm');
const SOCIAL = require('./lib/social');
const MOD = require('./lib/mod');
const TRUST = require('./lib/trust');   // P0-5 信任等级 TL0–TL4（唯一出口 checkLinks）
const WORDS = require('./lib/words');   // P0-8 敏感词三级（唯一出口 scan）
const ADMINAPI = require('./lib/channel-api');
const PM = require('./lib/pm');
const QUOTA = require('./lib/quota');
const SEARCH = require('./lib/search');
const GUIDE = require('./lib/guide');
const VGUIDE = require('./views/guide');
const MAIL = require('./lib/mail');
/* ★ 插件宿主（2026-12-04）：核心只为它留**两个**挂载点（路由 + 落库后），
   以后加功能走插件，不再往 server.js 里堆 —— 这样跟 laolvforum 升级不会互相覆盖。 */
const PLUGINS = require('./lib/plugins');

const HOST = process.env.HOST || '127.0.0.1';
const PORT = Number(process.env.PORT || 3400);
const ORIGIN = (process.env.PUBLIC_ORIGIN || 'http://127.0.0.1:3400').replace(/\/$/, '');
const BLOG = (process.env.BLOG_ORIGIN || 'https://laolv.org').replace(/\/$/, '');
const ACCOUNTD = AUTH.ACCOUNTD;

function cssOf(file) {
  try { return fs.readFileSync(path.join(__dirname, 'public', file), 'utf8') + '\n'; }
  catch (e) { return ''; }
}
const CSS = cssOf('tokens.css') + cssOf('blocks.css') + cssOf('shell.css')
  + fs.readFileSync(path.join(__dirname, 'public', 'bbs.css'), 'utf8') + CH.css(960);
const EDJS = fs.readFileSync(path.join(__dirname, 'public', 'editor.js'), 'utf8');

const UPLOAD_DIR = path.join(__dirname, 'data', 'uploads');
const UPLOAD_MAX = 8 * 1024 * 1024;   // 8MB：浏览器端已转 webp，正常远小于此

const JS = `
(function(){
  // 引用回复：点「回复」把这楼内容塞进输入框
  document.addEventListener('click', function(e){
    var a = e.target.closest('[data-quote]');
    if(!a) return;
    var box = document.getElementById('rt');
    if(!box) return;
    e.preventDefault();
    var floor = a.getAttribute('data-quote');
    var user = a.getAttribute('data-user') || '';
    var pre = '> ' + (user ? user + '：' : '') + '（见 ' + floor + ' 楼）\\n\\n';
    if(box.value.indexOf(pre) === 0) return;
    box.value = pre + box.value;
    box.focus();
    box.setSelectionRange(box.value.length, box.value.length);
    box.scrollIntoView({block:'center'});
  });
  /* 防止重复提交。
   * ★★ 2026-11-25 老吕点「取消置顶」得到「不认识的操作」，根因就在下面这几行：
   *   原来写的是 f.querySelector('button[type=submit]') —— 拿到的是表单里
   *   **第一个**按钮，不管他点的是哪一个。而被 disabled 的 submit button
   *   **不会进入提交数据**（浏览器把它从 entry list 里剔掉），
   *   于是 name=action value=unpin 这一对就丢了，
   *   服务端收到空动作 → 落进 default → 「不认识的操作」。
   *
   *   症状之所以难查：**只有排在第一的那个按钮会坏**。版主工具条里第一个是
   *   「置顶 / 取消置顶」，第二个「精华」是好的 —— 看起来像"某个动作不支持"。
   *
   *   修法两条一起上：
   *   ① 用 e.submitter 精确定位**真正被点的那一个**；
   *   ② 把它的 name/value 先复制成 hidden input —— 这样即使将来有人改成
   *      整张表单 disabled，值也还在。**不依赖浏览器对 disabled submitter 的处理。**
   *
   *   另外：文案也不该一律改成「发送中…」。管理按钮变成"发送中"很怪，
   *   而且它本来就不是"发送"。只对真正在发送内容的按钮改文案。 */
  var SENDY = /发送|发布|提交|回复|保存|登录|注册/;
  document.querySelectorAll('form[method=post]').forEach(function(f){
    f.addEventListener('submit', function(e){
      var b = e.submitter || f.querySelector('button[type=submit]');
      if(!b || b.disabled) return;
      var n = b.getAttribute('name');
      if(n){
        var h = document.createElement('input');
        h.type='hidden'; h.name=n; h.value=b.value;
        f.appendChild(h);
      }
      b.disabled = true;
      if(SENDY.test(b.textContent || '')) b.textContent = '发送中…';
      else b.style.opacity = '.55';
    });
  });

  /* 预览：左右分栏 + 边写边看（防抖 450ms），渲染仍然交给服务端。
     ★ 为什么不在前端跑一个 Markdown 解析器：那样"预览好看、发布难看"是必然的
       （两份实现早晚会不一致），而且要多背一个解析库。服务端渲染的结果就是
       最终发布的结果，这比预览快几十毫秒重要得多。
     ★ 请求带序号：打字快时会连发几个请求，先发的不一定先回 ——
       不挡的话慢回来的旧结果会盖住新结果，屏幕上是"越改越乱"。 */
  var ed = document.querySelector('.aeditor[data-live]');
  var pv = document.getElementById('btnPreview');
  if (ed) {
    var split = ed.querySelector('.aed-split');
    var ta = ed.querySelector('.aed-text');
    var out = ed.querySelector('.aed-prev');
    var timer = 0, seq = 0, last = null;

    function setOn(on) {
      if (!split || !out) return;
      split.classList.toggle('prev-on', on);
      if (pv) {
        pv.classList.toggle('on', on);
        pv.setAttribute('aria-expanded', on ? 'true' : 'false');
      }
      if (on) render();
    }

    function render() {
      if (!split || !out || !split.classList.contains('prev-on')) return;
      var v = ta ? ta.value : '';
      if (v === last) return;
      last = v;
      var my = ++seq;
      fetch('/api/preview', {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        credentials: 'same-origin',
        body: 'body=' + encodeURIComponent(v)
      }).then(function (r) { return r.json(); }).then(function (j) {
        if (my !== seq) return;
        out.innerHTML = (j && j.ok && j.html) ? j.html : '';
      }).catch(function () {
        if (my !== seq) return;
        out.innerHTML = '<p class="muted">预览暂时不可用，发布后排版正常。</p>';
      });
    }

    // 初始态：宽屏 + 发帖页（非 compact）直接双栏；手机上、回复框里默认收起
    if (window.matchMedia('(min-width: 901px)').matches
      && !ed.classList.contains('compact')) setOn(true);

    if (ta) ta.addEventListener('input', function () {
      clearTimeout(timer);
      timer = setTimeout(render, 450);
    });
    if (pv) pv.addEventListener('click', function () {
      setOn(!split.classList.contains('prev-on'));
    });
  }
})();
`;

const db = DB.db;

/* 插件能拿到的东西就这几样。插件要别的（比如直接改 db 句柄）说明它不该是插件，
   应该提上来讨论 —— 而不是让插件偷偷 require 核心模块。
   `db` 用取值函数而不是值：插件在 setTimeout 里用，必须拿最新的那个连接。 */
const PLUG_CTX = () => ({ db: () => db, MD, ORIGIN, BLOG, esc });

function esc(s) { return MD.esc(s); }

/**
 * ★ 路径前缀（挂载点，2026-11-30）
 * ---------------------------------------------------------------------------
 * 同一份论坛代码要能给多个站用，而各站的根路径归属不同：
 *   bbs.laolv.org 独占一个域名 → 不需要前缀
 *   kangri.org    的 /topic 已经被"专题馆"占了 → 论坛必须挂在 /bbs/ 下
 *
 * 做法是标准"挂载点"：进来剥掉前缀，出去补上前缀。只改 `send()` 一处，
 * 因为所有页面（含 404）都从它出。
 *
 * ★ 负向断言 `(?!bbs/)` 保证幂等 —— 已经是 /bbs/ 开头的不要再加一次。
 * ★ BBS_BASE 为空时整段不生效，bbs.laolv.org 行为一字不变。
 */
const BASE = String(process.env.BBS_BASE || '').replace(/\/+$/, '');

function mountOut(body) {
  if (!BASE || typeof body !== 'string') return body;
  return body
    .replace(/href="\/(?!bbs\/)/g, `href="${BASE}/`)
    .replace(/src="\/(?!bbs\/)/g, `src="${BASE}/`)
    .replace(/action="\/(?!bbs\/)/g, `action="${BASE}/`)
    .replace(/url\(\/(?!bbs\/)/g, `url(${BASE}/`)
    /* 页面里内联的 fetch('/api/...') / location.href='/...' 也要带前缀 */
    .replace(/(['"])\/(api|collect)\//g, `$1${BASE}/$2/`);
}

function send(res, code, body, type, extra) {
  const h = Object.assign({
    'content-type': (type || 'text/html') + '; charset=utf-8',
    'x-content-type-options': 'nosniff',
    'referrer-policy': 'strict-origin-when-cross-origin',
  }, extra || {});
  /* ★ 重定向也要带挂载前缀（2026-11-30）：
     站点内部跳转（如 /c/xxx → /category/xxx、登录后回跳）用的是站内绝对路径，
     直接发出去会跳出 /bbs/ 跑到宿主站的同名路径上（那里可能是专题馆）。
     所有 30x 都从这里出，所以只在这一处补。 */
  if (BASE && h.location && /^\/(?!bbs\/)/.test(String(h.location))) {
    h.location = BASE + h.location;
  }
  res.writeHead(code, h);
  res.end(mountOut(body));
}

function splitLang(p) {
  if (p === '/en' || p === '/en/' || p.startsWith('/en/')) {
    return { lang: 'en', rest: p.replace(/^\/en/, '') || '/' };
  }
  return { lang: 'zh', rest: p };
}
const pre = lang => lang === 'en' ? '/en' : '';

/* 站点自有静态页（关于 / 隐私政策 / 服务条款 / 社区规则）
 * ---------------------------------------------------------------------------
 * 放在 `data/pages/<slug>.html`，由部署方各自填。为什么是文件不是数据库：
 * 这四页一年改一次，内容还是手写 HTML/Markdown，塞进 SQLite 只是多一层后台表单；
 * 而"文件不存在"这件事本身就是一个明确状态（→ 走兜底 / 404），不需要额外字段。
 * ★ 60 秒缓存：进程内只读一次，改文件不用重启（最晚一分钟生效）。
 * ★ 每页只读一次，读失败就重试 —— 不要把 null 永久缓存住，
 *   否则运维补了文件还要等下次重启。
 */
const PAGES_DIR = process.env.PAGES_DIR || path.join(__dirname, 'data', 'pages');
const PAGES = new Map();   // slug -> { at, html }
function staticPage(slug) {
  const now = Date.now();
  const hit = PAGES.get(slug);
  if (hit && now - hit.at < 60000) return hit.html;
  let html = null;
  try {
    html = fs.readFileSync(path.join(PAGES_DIR, slug + '.html'), 'utf8').trim() || null;
  } catch (e) { html = null; }
  PAGES.set(slug, { at: now, html });
  return html;
}

function render(req, res, o, code) {
  o.path = String(req.url || "/").slice(0, 300);
  if (o.me && o.me.username && o.unread === undefined) o.unread = SOCIAL.unread(o.me.username);
  if (o.me && o.me.username && o.pmUnread === undefined) o.pmUnread = PM.unread(o.me.username);
  const html = L.page(o).replace('/*INLINE_CSS*/', CSS).replace('/*INLINE_JS*/', JS);
  send(res, code || 200, html, 'text/html', { 'cache-control': 'no-cache' });
}

function nf(res, lang) {
  const html = L.page({
    lang,
    me: null,
    title: '页面不存在',
    main: `<div class="empty"><p class="empty-t">页面不存在</p>
      <p class="muted">地址可能已经变了，或者帖子被删了。</p>
      <a class="btn btn-primary btn-sm" href="${pre(lang)}/">回首页</a></div>`,
  }).replace('/*INLINE_CSS*/', CSS).replace('/*INLINE_JS*/', JS);
  send(res, 404, html);
}

function readBody(req, max) {
  return new Promise(resolve => {
    let b = '';
    req.setEncoding('utf8');
    req.on('data', d => { b += d; if (b.length > (max || 64 * 1024)) { req.destroy(); resolve(''); } });
    req.on('end', () => resolve(b));
    req.on('error', () => resolve(''));
  });
}

function form(str) {
  const o = {};
  String(str || '').split('&').forEach(kv => {
    if (!kv) return;
    const i = kv.indexOf('=');
    const k = decodeURIComponent((i < 0 ? kv : kv.slice(0, i)).replace(/\+/g, ' '));
    const v = i < 0 ? '' : decodeURIComponent(kv.slice(i + 1).replace(/\+/g, ' '));
    o[k] = v;
  });
  return o;
}

function sameOrigin(req) {
  const o = req.headers.origin || '';
  const r = req.headers.referer || '';
  const host = req.headers.host || '';
  const ok = u => { try { return new URL(u).host === host; } catch (e) { return false; } };
  if (o) return ok(o);
  if (r) return ok(r);
  return false;
}

const RATE_OFF = process.env.BBS_RATE_OFF === '1';
const rl = new Map();
function limited(key, ms) {
  if (RATE_OFF) return false;
  const now = Date.now();
  const last = rl.get(key) || 0;
  if (now - last < ms) return true;
  rl.set(key, now);
  if (rl.size > 5000) rl.clear();
  return false;
}
function ipOf(req) {
  const xf = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim();
  return xf || req.socket.remoteAddress || '';
}

const TOPIC_SQL = `SELECT t.*, c.slug cat_slug, c.name cat_name, c.icon cat_icon
  FROM topics t JOIN categories c ON c.id=t.cat_id WHERE t.deleted_at=0 AND t.approved=1`;

const TOPIC_ALL = `SELECT t.*, c.slug cat_slug, c.name cat_name, c.icon cat_icon
  FROM topics t JOIN categories c ON c.id=t.cat_id WHERE t.id=?`;

function isAdmin(me) { return !!me && me.role === 'admin'; }
function sameUser(a, b) {
  return !!a && !!b && String(a).toLowerCase() === String(b).toLowerCase();
}

function tagsFor(ids) {
  if (!ids.length) return {};
  const q = ids.map(() => '?').join(',');
  const rows = db.prepare(`SELECT tt.topic_id, tg.slug, tg.name FROM topic_tags tt
    JOIN tags tg ON tg.id=tt.tag_id WHERE tt.topic_id IN (${q})`).all(...ids);
  const m = {};
  rows.forEach(r => { (m[r.topic_id] = m[r.topic_id] || []).push({ slug: r.slug, name: r.name }); });
  return m;
}

function pageOf(qs) {
  const n = Number((new URLSearchParams(qs).get('page') || 1));
  return Math.max(1, Math.min(500, isFinite(n) ? Math.floor(n) : 1));
}

const BBS_ADMIN_KEY = process.env.BBS_ADMIN_KEY || '';

function keyOk(req) {
  const got = String(req.headers['x-bbs-key'] || '');
  if (!got) return false;
  const a = Buffer.from(got);
  const b = Buffer.from(BBS_ADMIN_KEY);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

async function modApi(req, res, rest, u) {
  const j = (code, obj) => send(res, code, JSON.stringify(obj), 'application/json',
    { 'cache-control': 'no-store' });

  if (!BBS_ADMIN_KEY) {
    console.warn('[bbs] BBS_ADMIN_KEY 未配置，/api/mod/* 已关闭');
    return j(503, { ok: false, err: '管理接口未启用' });
  }
  if (!keyOk(req)) return j(401, { ok: false, err: 'unauthorized' });

  const act = rest.slice('/api/mod/'.length);

  try {
    if (req.method === 'GET' || req.method === 'HEAD') {
      switch (act) {
        case 'summary': return j(200, { ok: true, data: MOD.summary() });
        /* ★ P0-6：默认值原来写死 'open'，四态化之后库里已经没有 open 这个值，
           不传参数会掉进 `WHERE status='open'` 拿到 0 行（看着像"没有举报"）。 */
        case 'reports': return j(200, { ok: true, data: MOD.reportList(u.searchParams.get('status') || 'pending') });
        /* P0-5 等级全貌：分布用来判断"门槛是不是定高了"（一堆人卡在 TL0 就是信号）。 */
        case 'trust': {
          const th = TRUST.thresholds();
          return j(200, {
            ok: true,
            ladder: TRUST.LADDER.map(x => ({
              level: x.lv, name: x.name, key: x.key,
              min: x.lv === 0 ? 0 : (th[x.lv] || x.min), maxLinks: x.links, note: x.note,
            })),
            dist: TRUST.distribution(),
          });
        }
        case 'pending': return j(200, { ok: true, data: MOD.pendingTopics(100) });
        /* P0-8 词表与待审队列。★ 两个都在这个接口里给，后台一次拉全，
           不必开两个请求（后台首屏是"审核台"，词和队列本来就要一起看）。 */
        case 'words': return j(200, {
          ok: true,
          data: WORDS.list(),
          levels: WORDS.LEVELS.map(k => ({ key: k, name: WORDS.LEVEL_NAME[k] })),
          queue: WORDS.queueList(100),
          queueCount: WORDS.queueCount(),
        });
        case 'bans': return j(200, { ok: true, data: MOD.banList() });
        case 'topics': return j(200, { ok: true, data: MOD.topicList(u.searchParams.get('q') || '', 100) });
        case 'cats': return j(200, { ok: true, data: MOD.categories() });
        case 'admin/topics': {
          const sp = u.searchParams;
          return j(200, { ok: true, data: MOD.adminTopicList({
            q: sp.get('q') || '', catId: sp.get('catId') || '', state: sp.get('state') || '',
            limit: sp.get('limit') || 40, offset: sp.get('offset') || 0,
          }) });
        }
        /* 后台「已删回复」列表（P0-7）。只给 state=deleted 这一种用途：
           主题删了能从 admin/topics?state=deleted 找回来，回复删了一直没有入口，
           于是「举报→删除并处理」命中楼层后就再也撤不回。 */
        case 'admin/posts': {
          const sp = u.searchParams;
          return j(200, { ok: true, data: MOD.adminPostList({
            q: sp.get('q') || '', catId: sp.get('catId') || '',
            limit: sp.get('limit') || 40, offset: sp.get('offset') || 0,
          }) });
        }
        case 'admin/users': {
          const sp = u.searchParams;
          return j(200, { ok: true, data: MOD.forumUsers({
            q: sp.get('q') || '', limit: sp.get('limit') || 50, offset: sp.get('offset') || 0,
          }) });
        }
        case 'user': return j(200, { ok: true, data: MOD.userBundle(u.searchParams.get('name') || '', 20) });
        /* 版主留痕（2026-11-25）。博客后台拉这个，论坛自己不渲染列表页 ——
           铁律 3：管理界面只长在博客后台里，论坛前台不出现"日志"这种管理物。
           ★ 只读：没有 DELETE/POST 对应动作。能删的日志等于没有日志。 */
        case 'modlog': {
          const sp = u.searchParams;
          const r = MOD.logList({ limit: sp.get('limit') || 30, offset: sp.get('offset') || 0 });
          return j(200, { ok: true, data: r.rows, total: r.total });
        }
        /* 零回复主题（P0-7）。后台那个"零回复待捞"卡点进来就是这个列表。
           ★ 过滤条件只有一份（lib/board.js 的 NO_REPLY_SQL）——
             卡片上的数字和列表里的条数必须是同一套判据，否则"显示 12 条点进去 9 条"，
             管理员会以为列表坏了，然后不再相信这个看板。 */
        case 'orphans': {
          const sp = u.searchParams;
          return j(200, { ok: true, data: MOD.orphanList(sp.get('limit') || 50) });
        }
        default: return j(404, { ok: false, err: 'no such action' });
      }
    }
    if (req.method !== 'POST') return j(405, { ok: false, err: 'method not allowed' });

    let b = {};
    try { b = JSON.parse((await readBody(req)) || '{}'); } catch (e) { return j(400, { ok: false, err: 'bad json' }); }
    const by = String(b.by || '').slice(0, 120);
    const id = Number(b.id) || 0;

    switch (act) {
      case 'report/handle': {
        const act2 = String(b.action || '');
        /* ★ P0-6 四态：pick（接单，pending → wip）走单独出口。
           它不改处置结果，只改归属，混进 handleReport 会让『谁办的』和
           『办成什么』两个字段互相覆盖。 */
        if (act2 === 'pick') {
          const r = MOD.pickReport(id, by);
          return j(r.ok ? 200 : 400, r);
        }
        const r = MOD.handleReport(id, act2, by);
        return j(r.ok ? 200 : 400, r);
      }
      case 'topic/act': {
        const a = String(b.action || '');
        if (a === 'approve') { MOD.approveTopic(id, by); return j(200, { ok: true }); }
        if (a === 'reject') { MOD.rejectTopic(id, by); return j(200, { ok: true }); }
        /* by 一定要传下去：后台的每个动作都要能查出"是谁做的" */
        const r = MOD.actTopic(id, a, { catId: Number(b.catId) || 0, by });
        return j(r.ok ? 200 : 400, r);
      }
      case 'post/act': {
        const r = MOD.actPost(id, String(b.action || ''), { by });
        return j(r.ok ? 200 : 400, r);
      }
      case 'ban': {
        const user = String(b.user || '').trim();
        if (!user) return j(400, { ok: false, err: '请填用户名' });
        const r = MOD.ban(user, Number(b.hours) || 0, b.reason, by);
        return j(200, { ok: true, data: r });
      }
      /* ── P0-8 敏感词 ── */
      case 'word/add': {
        const r = WORDS.add(b.word, String(b.level || 'warn'), b.note);
        return j(r.ok ? 200 : 400, r);
      }
      case 'word/del': {
        const r = WORDS.del(b.id);
        MOD.log({ actor: by, action: 'word_del', targetKind: 'word', targetId: Number(b.id) || 0, note: '删除敏感词' });
        return j(200, r);
      }
      /* 待审回复：通过 = 落成真正的楼层；驳回 = 丢进回收（不删库，留痕在 mod_log）。 */
      case 'review/approve': {
        const q = WORDS.queueGet(b.id);
        if (!q) return j(400, { ok: false, err: '这条待审已经不在了' });
        const maxFloor = db.prepare('SELECT COALESCE(MAX(floor),0) m FROM posts WHERE topic_id=?').get(q.topic_id).m;
        const floor = maxFloor + 1;
        const t0 = Math.floor(Date.now() / 1000);
        const pid = Number(db.prepare('INSERT INTO posts (topic_id,user_id,user_name,floor,body,body_html,created_at) VALUES (?,?,?,?,?,?,?)')
          .run(q.topic_id, q.user_id, q.user_name, floor, q.body, MD.render(q.body), t0).lastInsertRowid);
        db.prepare('UPDATE topics SET replies=replies+1, last_at=?, last_user=? WHERE id=?').run(t0, q.user_name, q.topic_id);
        WORDS.queueDel(q.id);
        MOD.log({ actor: by, action: 'post_approve', targetKind: 'post', targetId: pid, topicId: q.topic_id,
          note: '待审回复通过（' + q.user_name + '，命中 ' + (q.hits || '—') + '）' });
        return j(200, { ok: true, postId: pid, floor });
      }
      case 'review/reject': {
        const q = WORDS.queueGet(b.id);
        if (!q) return j(400, { ok: false, err: '这条待审已经不在了' });
        WORDS.queueDel(q.id);
        MOD.log({ actor: by, action: 'post_reject', targetKind: 'post', targetId: 0, topicId: q.topic_id,
          note: '待审回复驳回（' + q.user_name + '，命中 ' + (q.hits || '—') + '）' });
        return j(200, { ok: true });
      }
      case 'unban': {
        const user = String(b.user || '').trim();
        if (!user) return j(400, { ok: false, err: '请填用户名' });
        return j(200, { ok: true, removed: MOD.unban(user, by) });
      }
      case 'setting': {
        /* 两个设置共用一个动作：都是"后台一个数字输入框"，分两个接口不会更清楚。
         * ★ 判定改成"至少给了一个"：早先硬要求 reviewFirst，导致只想改引导帖的请求 400。 */
        if (b.reviewFirst === undefined && b.introTopic === undefined) {
          return j(400, { ok: false, err: '缺少要保存的项' });
        }
        if (b.reviewFirst !== undefined) {
          MOD.setSetting('review_first', Math.max(0, Math.min(50, Number(b.reviewFirst) || 0)));
        }
        if (b.introTopic !== undefined) {
          MOD.setSetting('intro_topic', Math.max(0, Number(b.introTopic) || 0));
        }
        return j(200, { ok: true, reviewFirst: MOD.reviewFirst(), introTopic: GUIDE.introTopicId() });
      }
      /* P0-5 信任等级门槛：站长能改的是"多少帖升档"，不能改的是"规则怎么写"。
         TL4 不给改 —— 那是管理员档，改小等于把发链接的口子开给所有人。 */
      case 'trust': {
        const clamp = (v, dflt) => {
          const n = Number(v);
          if (!isFinite(n) || n < 0) return dflt;
          return Math.max(0, Math.min(10000, Math.floor(n)));
        };
        if (b.tl1 !== undefined) MOD.setSetting('trust_tl1', clamp(b.tl1, 10));
        if (b.tl2 !== undefined) MOD.setSetting('trust_tl2', clamp(b.tl2, 50));
        if (b.tl3 !== undefined) MOD.setSetting('trust_tl3', clamp(b.tl3, 200));
        const th = TRUST.thresholds();
        return j(200, { ok: true, thresholds: th, ladder: TRUST.LADDER.map(x => ({ level: x.lv, name: x.name, min: th[x.lv] || 0, maxLinks: x.links })) });
      }
      /* 三条限流规则（P0-6）。夹范围在 lib/quota.js 里读的时候也做了一遍 ——
         这里再夹一次是因为"写进库的值"应该是干净的：后台的输入框能被手改成 9999，
         留着它会让下一个读 setting 的地方拿到怪值。 */
      case 'limit': {
        const clampInt = (v, dflt, min, max) => {
          const n = Number(v);
          if (!isFinite(n) || n < 0) return dflt;
          return Math.max(min, Math.min(max, Math.floor(n)));
        };
        if (b.topicPerHour !== undefined) MOD.setSetting('rl_topic_per_hour', clampInt(b.topicPerHour, 3, 0, 50));
        if (b.postPerMin !== undefined) MOD.setSetting('rl_post_per_min', clampInt(b.postPerMin, 5, 0, 60));
        if (b.newbieWaitMin !== undefined) MOD.setSetting('newbie_wait_min', clampInt(b.newbieWaitMin, 10, 0, 1440));
        return j(200, { ok: true, limits: QUOTA.snapshot() });
      }
      /* 邮件通知的三个站点开关（2026-11-25）。
       * ★ 只接受 0/1，别的值一律按 0 —— 后台的表单是复选框，
       *   但接口可能被脚本调，宽松解析会让"传个空串"变成"打开"（方向反了更危险）。 */
      case 'mail': {
        const on = (v) => (Number(v) === 1 ? '1' : '0');
        if (b.notify_mail !== undefined) MOD.setSetting('notify_mail', on(b.notify_mail));
        if (b.notify_reply !== undefined) MOD.setSetting('notify_reply', on(b.notify_reply));
        if (b.notify_mention !== undefined) MOD.setSetting('notify_mention', on(b.notify_mention));
        return j(200, { ok: true });
      }

      case 'cat/create': {
        const r = MOD.createCategory(b);
        return j(r.ok ? 200 : 400, r);
      }
      case 'cat/update': {
        const r = MOD.updateCategory(id, b);
        return j(r.ok ? 200 : 400, r);
      }
      case 'cat/delete': {
        const r = MOD.deleteCategory(id);
        return j(r.ok ? 200 : 400, r);
      }
      case 'cat/move': {
        const r = MOD.moveCategory(id, Number(b.dir) || 0);
        return j(r.ok ? 200 : 400, r);
      }
      case 'user/purge': {
        const user = String(b.user || '').trim();
        if (!user) return j(400, { ok: false, err: '请填用户名' });
        return j(200, { ok: true, data: MOD.purgeUser(user) });
      }
      case 'topics/bulk': {
        const r = MOD.bulkTopics(b.ids, String(b.action || ''), by);
        return j(r.ok ? 200 : 400, r);
      }
      default: return j(404, { ok: false, err: 'no such action' });
    }
  } catch (e) {
    console.error('[bbs] mod-api', act, e && e.message);
    return j(500, { ok: false, err: '内部错误' });
  }
}

const ORDERS = {
  latest: 'ORDER BY t.pinned DESC, t.last_at DESC',
  new: 'ORDER BY t.created_at DESC',
  featured: 'ORDER BY t.digest DESC, t.likes DESC, t.last_at DESC',
  hot: 'ORDER BY t.replies DESC, t.views DESC, t.last_at DESC',
};
function sortOf(url) {
  const s = (url.searchParams.get('sort') || 'latest');
  return ORDERS[s] ? s : 'latest';
}

function homePage(req, res, lang, url) {
  const sort = sortOf(url);
  const order = ORDERS[sort];

  /* ★ 首页只露几条（2026-12-04 老吕：「要有首页的概念，示例页是首页」）。
     原来首页直接把 PER_PAGE(20) 条全铺出来，和论坛频道页长得一模一样 ——
     那就不叫首页，叫"论坛第一页上面加了个头图"。
     首页的职责是"让人看清这站有什么"，不是"一次看完二十条帖子"；
     二十条留给 /forum 那个频道页（它有分页、排序、左栏版块）。
     ★ 只在 HOME_FEED 打开时缩小（关掉时走原路，逐字节一致）。 */
  const HOME_N = LIST.HOME_FEED ? 5 : LIST.PER_PAGE;
  const total0 = LIST.HOME_FEED ? 0 : null;

  /* ★ 首页博客区块打开时，主题数/回复数改走 STATS 的 60 秒缓存（2026-12-04 P0-3）。
     原来那条 `SELECT COUNT(*) FROM topics` 是 8ms 级，配上博客库的两次查询
     就变成"每来一个人算三遍"。缓存后两个人之间共用一次结果。
     ★ 关掉首页博客区块（BBS_HOME_FEED≠1）时**走原路**，与改动前逐字节一致。 */
  const ST = LIST.HOME_FEED ? STATS.counts(db, T.dayStart()) : null;
  const total = ST ? ST.topics
    : db.prepare('SELECT COUNT(*) c FROM topics WHERE deleted_at=0 AND approved=1').get().c;
  const pages = Math.max(1, Math.ceil(total / LIST.PER_PAGE));
  const p = pageOf(url.search);
  const topics = db.prepare(`${TOPIC_SQL} ${order} LIMIT ? OFFSET ?`)
    .all(HOME_N, (p - 1) * LIST.PER_PAGE);

  AUTH.whoami(req).then(async (me) => {
    /* 新人引导（P0-8）。只在首页、只对登录用户、且只在"注册 7 天内 + 没关过"时出现。
       ★ 要注册时间就得问账号中心（whoami 不带 createdAt）。有 5 分钟缓存，
         而且只有真要看卡的时候才问 —— 老用户进十次首页也不会多十次请求。 */
    let guideHtml = '';
    if (me) {
      let born = 0;
      if (!GUIDE.off(me.username)) {
        const pr = await AUTH.profile(me.id).catch(() => null);
        born = pr ? Number(pr.createdAt) || 0 : 0;
      }
      if (GUIDE.shouldShow(me.username, born)) {
        guideHtml = VGUIDE.card({
          lang,
          introTopicId: GUIDE.introTopicId(),
          cats: GUIDE.cats(5),
        });
      }
    }
    render(req, res, {
      lang, me,
      /* 首页用两栏（主栏 + 右栏），版块/标签搬进右栏 —— 见 views/layout.js 的 o.home */
      home: LIST.HOME_FEED,
      /* ★ 首页高亮「首页」（2026-12-04）。原来是 `chan: ''`（一个都不亮），
         理由是"首页是综合页，既不是论坛也不是博客"。加了「首页」频道以后
         这条理由不成立了 —— 读者就站在首页上，频道条却一处都不亮，
         看起来像"我不知道自己在哪"。
         ★ 传 'home' 而不是判断有没有这个频道：没配 SITE_HOME 的站
           （bbs.laolv.org 等）频道表里没有 home 键，`ch.key === current`
           匹配不到，效果与传 '' 完全一致，不会亮错。
         ★ 只在 HOME_FEED（站点首页）生效；其余页面仍走 undefined → 'bbs'。 */
      chan: LIST.HOME_FEED ? 'home' : undefined,
      title: sort === 'latest' ? '' : t(lang, 'bbs.sort_' + sort),
      canonical: pre(lang) + '/',
      /* ★ 描述按站取（2026-12-04）：原来写死「老吕论坛：统计、博客、论坛、源码…」，
         茶客首页的 meta description 里就印着老吕的四个程序 —— 搜索引擎和分享卡片
         读的都是这一行。BBS_SITE_TAGLINE 是站上本来就配好的标语，取它；
         没配才用站名 + 论坛。 */
      desc: (String(process.env.BBS_SITE_TAGLINE || '').trim()
        ? t(lang, 'bbs.tagline')
        : '') || (t(lang, 'bbs.forum') || '论坛') + ' · ' + (t(lang, 'bbs.tagline') || ''),
      main: (LIST.HOME_FEED
        ? LIST.homeTop({ lang, counts: { topics: ST.topics, replies: ST.posts }, me })
          /* 首页的论坛区块：只露 5 条，标题右边给一条「全部主题 →」。
             没有这条出路，读者看完首页这 5 条就无处可去。 */
          + LIST.secHead({
            title: t(lang, 'bbs.latest_topics') || '论坛 · 最新主题',
            sub: t(lang, 'bbs.people_talking') || '有人在说话',
            moreHref: pre(lang) + '/forum',
            moreText: t(lang, 'bbs.all_topics') || '全部主题 →',
          })
        : '') + guideHtml + LIST.listBody({
        lang, topics, page: p, total: LIST.HOME_FEED ? 1 : pages, count: total,
        base: pre(lang) + (LIST.HOME_FEED ? '/forum' : '/'), sort,
        unread: me ? SOCIAL.unreadSet(me.username, topics) : null,
      }),
    });
  });
  void total0;
}

/**
 * 论坛频道页（2026-12-04 老吕：「论坛点击进去要有单独的频道页」）
 * ---------------------------------------------------------------------------
 * 与首页的区别只有三处，但三处都必要：
 *   ① 有左栏（版块 + 标签）—— 频道页是"我要找某个版块"的地方，首页给不了这层；
 *   ② 完整分页（PER_PAGE 条 + pager）—— 首页只露 5 条；
 *   ③ 顶栏「论坛」高亮（chan='bbs'），首页两个频道都不亮。
 * ★ 复用 listBody / sidebarLeft / sidebarRight，不另写一套模板：
 *   同一个列表在两个地址上渲染，模板复制一份必然出现"改了首页忘了频道页"。
 */
function forumPage(req, res, lang, url) {
  const sort = sortOf(url);
  const order = ORDERS[sort];
  const total = db.prepare('SELECT COUNT(*) c FROM topics WHERE deleted_at=0 AND approved=1').get().c;
  const pages = Math.max(1, Math.ceil(total / LIST.PER_PAGE));
  const p = pageOf(url.search);
  const topics = db.prepare(`${TOPIC_SQL} ${order} LIMIT ? OFFSET ?`)
    .all(LIST.PER_PAGE, (p - 1) * LIST.PER_PAGE);

  AUTH.whoami(req).then(me => {
    render(req, res, {
      lang, me,
      chan: 'bbs',
      /* 左栏「首页」在本页指回 /forum（不是站点首页）—— 见 layout.js 的说明 */
      homeHref: pre(lang) + '/forum',
      title: t(lang, 'bbs.forum') || '论坛',
      canonical: pre(lang) + '/forum',
      /* ★ 同上：不能写死站名（bbssrv 一份代码跑多个站）。
         `bbs.latest_topics` 本身就是「论坛 · 最新主题」，不要再拼一次站名 ——
         会得到「论坛 · 论坛 · 最新主题」。 */
      desc: t(lang, 'bbs.latest_topics') || '论坛 · 最新主题',
      main: LIST.listBody({
        lang, topics, page: p, total: pages, count: total, sort,
        base: pre(lang) + '/forum',
        heading: t(lang, 'bbs.forum') || '论坛',
        unread: me ? SOCIAL.unreadSet(me.username, topics) : null,
      }),
    });
  });
}

function catPage(req, res, lang, slug, url) {
  const ALIAS = { program: 'stat' };
  if (ALIAS[slug]) {
    const qs = url.search || '';
    return send(res, 301, '', 'text/html', { location: pre(lang) + '/category/' + ALIAS[slug] + qs });
  }
  const cat = db.prepare('SELECT * FROM categories WHERE slug=?').get(slug);
  if (!cat) return nf(res, lang);
  const sort = sortOf(url);
  const total = db.prepare('SELECT COUNT(*) c FROM topics WHERE cat_id=? AND deleted_at=0 AND approved=1').get(cat.id).c;
  const pages = Math.max(1, Math.ceil(total / LIST.PER_PAGE));
  const p = pageOf(url.search);
  const topics = db.prepare(`${TOPIC_SQL} AND t.cat_id=? ${ORDERS[sort]} LIMIT ? OFFSET ?`)
    .all(cat.id, LIST.PER_PAGE, (p - 1) * LIST.PER_PAGE);

  AUTH.whoami(req).then(me => {
    render(req, res, {
      lang, me, activeCat: slug,
      title: cat.name,
      canonical: pre(lang) + '/category/' + slug,
      desc: cat.descr,
      main: LIST.listBody({
        lang, topics, cat, page: p, total: pages, count: total, sort,
        base: pre(lang) + '/category/' + slug, heading: cat.name,
        unread: me ? SOCIAL.unreadSet(me.username, topics) : null,
      }),
    });
  });
}

function tagPage(req, res, lang, slug, url) {
  const tag = db.prepare('SELECT * FROM tags WHERE slug=?').get(slug);
  if (!tag) return nf(res, lang);
  const sort = sortOf(url);
  const total = db.prepare(`SELECT COUNT(*) c FROM topics t JOIN topic_tags tt ON tt.topic_id=t.id
    WHERE tt.tag_id=? AND t.deleted_at=0 AND t.approved=1`).get(tag.id).c;
  const pages = Math.max(1, Math.ceil(total / LIST.PER_PAGE));
  const p = pageOf(url.search);
  const topics = db.prepare(`${TOPIC_SQL} AND t.id IN (SELECT topic_id FROM topic_tags WHERE tag_id=?)
    ${ORDERS[sort]} LIMIT ? OFFSET ?`).all(tag.id, LIST.PER_PAGE, (p - 1) * LIST.PER_PAGE);

  AUTH.whoami(req).then(me => {
    render(req, res, {
      lang, me, title: '#' + tag.name, activeNav: 'tags',
      canonical: pre(lang) + '/tag/' + slug,
      main: LIST.listBody({
        lang, topics, page: p, total: pages, count: total, sort,
        base: pre(lang) + '/tag/' + slug, heading: '#' + tag.name,
        unread: me ? SOCIAL.unreadSet(me.username, topics) : null,
      }),
    });
  });
}

function gonePage(req, res, lang, me, x) {
  const who = me ? esc(me.nickname || me.username) : '';
  const del = !!x.deleted_at;
  render(req, res, {
    lang, me,
    title: del ? '主题已删除' : '待审核',
    main: `<div class="empty"><p class="empty-t">${del ? '这条主题已被删除' : '这条主题还在等审核'}</p>
      <p class="muted">${del
        ? '如果不是你自己删的，可能是不符合社区规则被处理了。有疑问可以去「灌水与站务」问一句。'
        : '通过审核后其他人就能看到，不需要你再发一遍。'}</p>
      <a class="btn btn-primary btn-sm" href="${pre(lang)}/">回首页</a>
      <a class="btn btn-ghost btn-sm" href="${pre(lang)}/category/chat">去站务版块</a></div>`,
  }, del ? 410 : 200);
}

async function topicPage(req, res, lang, id, url) {
  const me = await AUTH.whoami(req);
  const x = db.prepare(TOPIC_ALL).get(id);
  if (!x) return nf(res, lang);

  const admin = isAdmin(me);
  const owner = me && sameUser(me.username, x.user_name);
  /* ★ P0-7（2026-12-11）：**已删**对所有人都是 410 +「这条主题已被删除」。
     原来这里先一刀 (admin||owner) 拿不到就 return nf → 陌生人拿到 404。
     404 的意思是"从来没有过这东西"，而老链接、搜索结果、别人发过的引用都还在，
     点进来看到 404 只会让人以为站点坏了、反复重发。
     gonePage 不显示标题也不显示正文，所以不存在"泄露被删内容"的问题。

     **待审**（approved=0）保持不变：陌生人 404，作者与版主看到「还在等审核」——
     未通过的内容不该提前给外人看，连"这里有个待审帖"都不该暴露。 */
  if (x.deleted_at && !admin) return gonePage(req, res, lang, me, x);
  if (!x.approved && !(admin || owner)) return nf(res, lang);

  const now = Math.floor(Date.now() / 1000);
  if (!x.deleted_at && x.approved) bumpView(x.id, ipOf(req), now);
  if (me && !x.deleted_at && x.approved) recordView(me.username, x.id, now, x.last_at);

  /* ★ 看楼层即已读（2026-11-28）
   * 用户中心 `/user/notifications` 合并了论坛通知，论坛条目链到
   * `/topic/12?p=3#p3`。用户看完那一楼，这条通知就该消失 ——
   * 否则用户中心的未读数会一直挂着，用户会以为系统没记住。
   * ★ 用 query `?p=` 而不是锚点 `#p=`：**hash 服务端收不到**，
   *   只有 query 能到这里。
   * ★ 只在 GET 且已登录时做；参数不全时 markReadAtFloor 自己会返回 0。 */
  if (me && url && url.searchParams.get('p')) {
    try { SOCIAL.markReadAtFloor(me.username, x.id, url.searchParams.get('p')); } catch (e) { /* 不影响页面 */ }
  }

  const posts = db.prepare('SELECT * FROM posts WHERE topic_id=? AND deleted_at=0 ORDER BY floor').all(x.id);
  posts.forEach(p => { if (!p.body_html) p.body_html = MD.render(p.body); });

  const tm = tagsFor([x.id]);
  const tags = tm[x.id] || [];

  const isFav = me ? SOCIAL.isFav(me.username, x.id) : false;
  const reported = !!(url && url.searchParams.get('reported'));
  /* P0-8：回帖命中"待审"词时不入库，直接跳回来 —— 必须给一句明确的话，
     否则用户以为"发成功了但没显示"，会再发一次，队列里就多一份重复内容。 */
  const pendingReply = !!(url && url.searchParams.get('pending'));
  const flash = reported
    ? `<div class="note-ok">${esc(t(lang, 'bbs.reported'))}</div>`
    : (pendingReply
      ? `<div class="note-ok">这条回复需要版主看过才会显示，已经收下了，不用再发一次。</div>`
      : '');

  /* 点赞与采纳（2026-11-25）。一次查完整页，不在模板里逐楼查。 */
  const postIds = posts.map(p => p.id);
  const likedPosts = me ? SOCIAL.likedSet(me.username, postIds) : new Set();
  const likeCounts = SOCIAL.likeCounts(postIds);
  /* 谁能采纳：楼主自己，或管理员。文档 §P0-4「非楼主看不到按钮」——
     这里算的是"看到按钮"，真正的拦截在 SOCIAL.acceptAnswer 里，两处都要有。 */
  const canAccept = !!me && (admin || sameUser(me.username, x.user_name));

  render(req, res, {
    lang, me, activeCat: x.cat_slug,
    title: x.title,
    desc: MD.excerpt(posts[0] ? posts[0].body : '', 120),
    canonical: pre(lang) + '/topic/' + x.id,
    scripts: me ? '<script src="/editor.js" defer></script>' : '',
    main: flash + TOPIC.topicBody({
      lang, me, topic: x, posts, isFav, tags,
      canMod: admin,
      canAccept,
      likedPosts, likeCounts,
      cats: admin ? MOD.categories() : null,
    }),
  });
}

const viewSeen = new Map();
function bumpView(id, ip, now) {
  const key = id + '|' + ip;
  const last = viewSeen.get(key) || 0;
  if (now - last < 600) return;
  viewSeen.set(key, now);
  if (viewSeen.size > 20000) viewSeen.clear();
  db.prepare('UPDATE topics SET views = views + 1 WHERE id=?').run(id);
}

const viewWho = new Map();
/**
 * 记「这个人读过这条主题」—— 未读标记的唯一依据（2026-11-25）。
 *
 * ★ 不能无脑节流：列表页的未读点判据是 `topic.last_at > 我看过的时间`。
 *   如果打开主题时因为「10 分钟内已经写过」而跳过，那个点就**永远消不掉** ——
 *   用户会以为点了没反应，然后不再相信这个标记。
 *   所以：**有新回复时必须无条件写**；没有新回复时才省这次写（纯性能考虑）。
 *
 * @param {string} name    用户名
 * @param {number} topicId
 * @param {number} now
 * @param {number} lastAt  主题的最后回复时间（用来判断"有没有新东西要标记成已读"）
 */
function recordView(name, topicId, now, lastAt) {
  const u = String(name || '').trim();
  if (!u || !topicId) return;
  const key = u + '|' + topicId;

  let hasNew = true;
  try {
    const prev = db.prepare(
      'SELECT at FROM topic_views WHERE user_name=? COLLATE NOCASE AND topic_id=?'
    ).get(u, topicId);
    hasNew = !prev || Number(lastAt) > Number(prev.at);
  } catch (e) { /* 查不到就当有新内容，宁可多写一次 */ }

  const last = viewWho.get(key) || 0;
  if (!hasNew && now - last < 600) return;
  viewWho.set(key, now);
  if (viewWho.size > 20000) viewWho.clear();
  try {
    db.prepare(`INSERT INTO topic_views (user_name, topic_id, at) VALUES (?,?,?)
      ON CONFLICT(user_name, topic_id) DO UPDATE SET at=excluded.at`).run(u, topicId, now);
  } catch (e) { /* 记不上就算了，不能因此让人看不到帖子 */ }
}


function userPage(req, res, lang, name) {
  const who = String(name || '').trim().slice(0, 120);
  if (!who) return nf(res, lang);

  const topics = db.prepare(`${TOPIC_SQL} AND t.user_name=? COLLATE NOCASE ORDER BY t.created_at DESC LIMIT 30`).all(who);
  const posts = db.prepare(`SELECT p.id, p.floor, p.body, p.created_at, t.title, t.id AS tid
    FROM posts p JOIN topics t ON t.id=p.topic_id
    WHERE p.user_name=? COLLATE NOCASE AND p.deleted_at=0 AND p.floor>1
      AND t.deleted_at=0 AND t.approved=1
    ORDER BY p.created_at DESC LIMIT 15`).all(who);
  /**
   * ★★★ 2026-11-28 修「新用户点自己主页得到 404」。
   *
   * 原来是 `if (!topics.length && !posts.length) return nf(res, lang);`
   * —— **没发过帖的用户，自己的主页也是 404**。
   * 而侧栏的「个人主页」链接是**永远存在**的（`/user/<自己>`），
   * 于是每个新用户在论坛注册后第一次点"个人主页"，看到的是"页面不存在"。
   *
   * 判据改法（按"看自己"和"看别人"分开）：
   *   · 看自己（`mine`）→ **永远渲染**，没内容就显示"还没有发过主题/回复"的空状态
   *   · 看别人且对方没内容 → 仍 404（不暴露"这个用户名存在但没内容"）
   *
   * ★ 这条属于"不能让用户承担我们的问题"：它必然存在的入口，就不能指向 404。
   * ★ `mine` 需要 whoami，所以把 404 判定挪进下面那个 then 里。
   */
  const agg = db.prepare(`SELECT
      (SELECT COUNT(*) FROM topics WHERE user_name=? COLLATE NOCASE AND deleted_at=0 AND approved=1) AS topics,
      (SELECT COUNT(*) FROM posts p JOIN topics t ON t.id=p.topic_id
        WHERE p.user_name=? COLLATE NOCASE AND p.deleted_at=0 AND p.floor>1 AND t.deleted_at=0) AS posts,
      (SELECT MAX(p.created_at) FROM posts p JOIN topics t ON t.id=p.topic_id
        WHERE p.user_name=? COLLATE NOCASE AND p.deleted_at=0 AND t.deleted_at=0) AS lastAt`).get(who, who, who);

  const tm = tagsFor(topics.map(x => x.id));
  topics.forEach(x => { x.tags = tm[x.id] || []; });

  AUTH.whoami(req).then(async me => {
    const nameUid = db.prepare('SELECT user_id FROM posts WHERE user_name=? COLLATE NOCASE AND user_id>0 LIMIT 1').get(who)
      || db.prepare('SELECT user_id FROM topics WHERE user_name=? COLLATE NOCASE AND user_id>0 LIMIT 1').get(who);
    const prof = nameUid && nameUid.user_id ? await AUTH.profile(nameUid.user_id) : null;

    const now = Math.floor(Date.now() / 1000);
    const mine = !!me && sameUser(me.username, who);
    /* ★ 见上面那段长注释：看自己永远渲染；看别人没内容才 404。 */
    if (!mine && !topics.length && !posts.length) return nf(res, lang);
    const pmHref = pre(lang) + '/messages/' + encodeURIComponent(who);
    const act = mine
      ? `<a class="btn btn-ghost btn-sm" href="${pre(lang)}/messages">${esc(t(lang, 'bbs.pm_my'))}</a>`
      : `<a class="btn btn-primary btn-sm" href="${me ? esc(pmHref) : '/login?back=' + encodeURIComponent(ORIGIN + pmHref)}">${esc(t(lang, 'bbs.pm_send'))}</a>`;

    const meta = [
      prof && prof.createdAt ? `${esc(t(lang, 'bbs.user_joined'))} ${esc(T.day(prof.createdAt))}` : '',
      `${esc(t(lang, 'bbs.topics'))} ${agg.topics}`,
      `${esc(t(lang, 'bbs.reply_word'))} ${agg.posts}`,
      agg.lastAt ? `${esc(t(lang, 'bbs.user_active'))} ${esc(T.rel(agg.lastAt, now))}` : '',
    ].filter(Boolean).join('<i>·</i>');

    const relRows = posts.map(p => `<li class="rel-row">
      <a class="rel-t" href="${pre(lang)}/topic/${p.tid}#p${p.floor}">${esc(p.title)}</a>
      <p class="rel-x">${esc(MD.excerpt(p.body, 120))}</p>
      <div class="rel-m"><time>${esc(T.rel(p.created_at, now))}</time><i>·</i><a href="${pre(lang)}/topic/${p.tid}#p${p.floor}">${esc(t(lang, 'bbs.floor', { n: p.floor }))}</a></div>
    </li>`).join('');

    render(req, res, {
      lang, me, title: who,
      canonical: pre(lang) + '/user/' + encodeURIComponent(who),
      main: `<div class="user-head">
        ${L.avatar(who, 56)}
        <div class="user-head-id">
          <h1>${esc(who)}</h1>
          <p class="user-head-meta">${meta}</p>
        </div>
        <div class="user-head-acts">${act}</div>
      </div>
      <h2 class="sec-h">${esc(t(lang, 'bbs.topics'))} <em class="sec-n">${agg.topics}</em></h2>
      ${topics.length ? `<ol class="post-list">${topics.map(x => LIST.topicRow({ topic: x, lang, now })).join('')}</ol>` : `<p class="muted">${esc(t(lang, 'bbs.user_no_topics'))}</p>`}
      <h2 class="sec-h">${esc(t(lang, 'bbs.reply_word'))} <em class="sec-n">${agg.posts}</em></h2>
      ${posts.length ? `<ol class="post-list">${relRows}</ol>` : `<p class="muted">${esc(t(lang, 'bbs.user_no_replies'))}</p>`}`,
    });
  });
}

const SEARCH_CACHE = new Map();   // `${q}|${limit}` → { t, body }
function apiSearch(res, u) {
  const q = String(u.searchParams.get('q') || '').trim().slice(0, 80);
  const limit = Math.min(20, Math.max(1, parseInt(u.searchParams.get('limit'), 10) || 6));
  const head = { 'cache-control': 'public, max-age=60' };
  if (!q) return send(res, 200, JSON.stringify({ ok: true, total: 0, items: [] }), 'application/json', head);

  const key = q + '|' + limit;
  const now = Date.now();
  const hit = SEARCH_CACHE.get(key);
  if (hit && now - hit.t < 30000) return send(res, 200, hit.body, 'application/json', head);

  const like = '%' + q.replace(/[%_]/g, '') + '%';
  const rows = db.prepare(`${TOPIC_SQL} AND (t.title LIKE ? OR t.id IN
    (SELECT topic_id FROM posts WHERE body LIKE ? AND deleted_at=0))
    ORDER BY t.last_at DESC LIMIT ?`).all(like, like, limit);
  const items = rows.map(x => ({
    title: x.title,
    href: '/topic/' + x.id,
    cat: x.cat_name,
    date: new Date(x.last_at * 1000).toISOString().slice(0, 10),
  }));
  const body = JSON.stringify({ ok: true, total: items.length, items });
  if (SEARCH_CACHE.size > 500) SEARCH_CACHE.clear();
  SEARCH_CACHE.set(key, { t: now, body });
  return send(res, 200, body, 'application/json', head);
}

function searchPage(req, res, lang, url) {
  const q = (url.searchParams.get('q') || '').trim();
  let topics = [];
  if (q) {
    /* 查询本身在 lib/search.js 的 query() —— SQL 里有两条"看起来对但会错"的规则
     * （可见性要筛两层、标题命中要排前面），放在这里就没法单测了。 */
    topics = SEARCH.query(q, 50);
    const tm = tagsFor(topics.map(x => x.id));
    topics.forEach(x => { x.tags = tm[x.id] || []; });
  }
  AUTH.whoami(req).then(me => {
    const tabs = CH.searchTabs({ q, current: 'bbs', lang });

    render(req, res, {
      lang, me, title: q ? `搜索：${q}` : '搜索', activeNav: 'search', q,
      main: `<div class="list-head"><h1>搜索</h1></div>
        <form class="search-big" action="${pre(lang)}/search" method="get">
          <input name="q" type="search" value="${esc(q)}" placeholder="搜索主题与正文">
          <button class="btn btn-primary" type="submit">搜索</button>
        </form>
        ${tabs}
        ${q ? (topics.length
          ? `<p class="search-note">论坛里找到 ${topics.length >= 50 ? '前 50' : topics.length} 条与「${esc(q)}」相关的主题</p>
             <ol class="post-list">${topics.map(x => LIST.topicRow({
               topic: x, lang, now: Math.floor(Date.now() / 1000),
               /* 标题命中：标题里的词也要标出来，否则"你看不出这条为什么在前"
                  （标题命中排前面，而读者看不到哪个字命中 = 排序看起来是随机的）。
                  标题没命中：用正文片段说明为什么命中 —— 这正是文档记的现状问题①。 */
               titleHtml: SEARCH.titleHit(x.title, q) ? SEARCH.highlight(x.title, q) : '',
               hit: SEARCH.snippet(x.hit_body || '', q),
             })).join('')}</ol>`
          : `<div class="empty" style="margin-top:14px"><p class="empty-t">论坛里没有「${esc(q)}」</p>
             <p class="muted">换个词试试，或者去上面的频道里搜一次。</p></div>`)
        : ''}`,
    });
  });
}

function newPage(req, res, lang, url) {
  AUTH.whoami(req).then(me => {
    if (!me) return send(res, 302, '', 'text/html', {
      location: '/login?back=' + encodeURIComponent(pre(lang) + '/new-topic'),
      'set-cookie': '',
    });
    const cats = db.prepare('SELECT * FROM categories ORDER BY sort').all();
    const sel = url.searchParams.get('cat') || (cats[0] && cats[0].slug) || '';
    const ver = String(url.searchParams.get('ver') || '').replace(/[^\w.\-]/g, '').slice(0, 20);
    const tagSlug = String(url.searchParams.get('tag') || '').toLowerCase().replace(/[^a-z0-9_-]/g, '').slice(0, 40);
    const prefill = ver ? `程序版本：${ver}\n系统：\n\n` : '';
    render(req, res, {
      lang, me, title: '发新帖',
      scripts: '<script src="/editor.js" defer></script>',
      main: `<div class="list-head"><h1>${esc(t(lang, 'bbs.new_topic'))}</h1></div>
        <form class="compose" method="post" action="${pre(lang)}/new">
          <label class="fld"><span>版块</span>
            <select name="cat">${cats.map(c => `<option value="${esc(c.slug)}"${c.slug === sel ? ' selected' : ''}>${esc(c.name)}</option>`).join('')}</select>
          </label>
          ${tagSlug ? `<input type="hidden" name="tag" value="${esc(tagSlug)}"><p class="compose-tag">${esc(t(lang, 'bbs.auto_tag_pre'))} <b>${esc(tagSlug)}</b>${esc(t(lang, 'bbs.auto_tag_post'))}</p>` : ''}
          <label class="fld"><span>标题</span>
            <input name="title" maxlength="80" required placeholder="一句话说清楚问题，别写「求助」两个字">
          </label>
          <label class="fld"><span>正文</span>
            <div class="aeditor" data-live>
              <div class="aed-bar" data-bar></div>
              <div class="aed-split">
                <textarea class="aed-text" id="fBody" name="body" required
                  data-stat="edStat" placeholder="环境、版本、做了什么、看到什么、完整报错。&#10;&#10;可以直接粘贴或拖入截图，会自动压缩后上传。">${esc(prefill)}</textarea>
                <div class="aed-prev md" id="previewBox" aria-live="polite"></div>
              </div>
            </div>
          </label>
          <div class="reply-ft">
            <span class="aed-stat" id="edStat">0 字</span>
            <span class="muted small">支持 Markdown，可直接粘贴截图</span>
            <button type="button" class="btn btn-ghost btn-sm" id="btnPreview"
              aria-controls="previewBox" aria-expanded="true">切换预览</button>
            <button class="btn btn-primary" type="submit">发布</button>
          </div>
        </form>`,
    });
  });
}

function safeBack(v, dflt) {
  const t = String(v || '').trim();
  if (t === '/') return t;
  return /^\/[^\/\\]/.test(t) ? t : dflt;
}

async function notifPage(req, res, lang, u) {
  const me = await AUTH.whoami(req);
  if (!me) {
    return send(res, 302, '', 'text/html', {
      location: pre(lang) + '/login?back=' + encodeURIComponent(ORIGIN + '/account/notifications'),
    });
  }
  const page = Math.max(1, Number(u.searchParams.get('page') || 1) || 1);
  const now = Math.floor(Date.now() / 1000);
  const total = SOCIAL.total(me.username);
  const items = SOCIAL.list(me.username, ME.PER_PAGE, (page - 1) * ME.PER_PAGE);

  /**
   * ★★★ 2026-11-28 性能修正（老吕：「全部要优化，增速加固」）
   *
   * 原来这一行是：
   *   `SOCIAL.list(me.username, 200, 0).filter(n => !n.read_at).map(n => n.id)`
   * —— **为了拿"哪些是未读"，把 200 条通知连正文一起拉出来**，再在 JS 里过滤。
   * 打开一次通知页的数据库开销是：
   *   total(COUNT) + list(30 行带 JOIN) + list(200 行带 JOIN) + unread(COUNT)
   *   + pmUnread(COUNT) + markAllRead(UPDATE) = **6 次，其中一次拉 200 行**
   *
   * 现在只查 id（`read_at=0` 走 `idx_notif_user` 索引，且不会命中很多行）。
   * 未读总数直接用 `SOCIAL.unread()` —— 它在 `render()` 里本来就会算一次，
   * 这样 `unread` 不必再传（传了也会被 render 的默认值覆盖），省一次重复 COUNT。
   *
   * ⇒ 变成：total + list(30) + unreadIds(SELECT id) + unread(COUNT) + markAllRead
   *   拉取量从 **200 行带 JOIN** 降到 **最多几十个整数**。
   */
  const unreadIds = SOCIAL.unreadIds(me.username);

  render(req, res, {
    lang, me, title: t(lang, 'bbs.notif'), activeNav: 'notif', noindex: true,
    main: ME.notifPage({ lang, items, unreadIds, now, total, page }),
  });
  SOCIAL.markAllRead(me.username); // 看一眼就清净，不要求逐条点
}

async function favPage(req, res, lang, u) {
  const me = await AUTH.whoami(req);
  if (!me) {
    return send(res, 302, '', 'text/html', {
      location: pre(lang) + '/login?back=' + encodeURIComponent(ORIGIN + '/account/favorites'),
    });
  }
  const page = Math.max(1, Number(u.searchParams.get('page') || 1) || 1);
  const now = Math.floor(Date.now() / 1000);
  const total = SOCIAL.favCount(me.username);
  const topics = SOCIAL.favList(me.username, ME.PER_PAGE, (page - 1) * ME.PER_PAGE);
  render(req, res, {
    lang, me, title: t(lang, 'bbs.my_favs'), activeNav: 'fav', noindex: true,
    main: ME.favPage({ lang, topics, now, total, page }),
  });
}

async function doFav(req, res, lang, tid) {
  if (!sameOrigin(req)) return send(res, 403, 'forbidden', 'text/plain');
  const me = await AUTH.whoami(req);
  if (!me) {
    return send(res, 302, '', 'text/html', {
      location: pre(lang) + '/login?back=' + encodeURIComponent(ORIGIN + '/topic/' + tid),
    });
  }
  const f = form(await readBody(req));
  const back = safeBack(f.back, pre(lang) + '/topic/' + tid);
  if (!db.prepare('SELECT 1 x FROM topics WHERE id=? AND deleted_at=0').get(tid)) return nf(res, lang);
  SOCIAL.toggleFav(me.username, tid);
  send(res, 302, '', 'text/html', { location: back });
}

const PM_LOGIN_BACK = (lang, sub) => '/login?back=' + encodeURIComponent(ORIGIN + pre(lang) + (sub || '/messages'));

/**
 * 点赞 / 取消（2026-11-25）。
 *
 * ★ 未登录不许静默失败：跳到登录页并**记住回来落在哪一楼**，
 *   而不是回到主题顶部 —— 用户点的是第 7 楼的按钮，回来却站在第 1 楼，得重新翻。
 *
 * ★ 自己赞自己：不报错页（那是惩罚用户），静默回原处即可。
 *   服务端已经拒了（SOCIAL.toggleLike 返回 err:'self'），这里只是不显示红字。
 */
async function doLike(req, res, lang, pid) {
  if (!sameOrigin(req)) return send(res, 403, 'forbidden', 'text/plain');
  const p = db.prepare('SELECT id, topic_id, floor FROM posts WHERE id=? AND deleted_at=0').get(pid);
  if (!p) return nf(res, lang);
  const anchor = '/topic/' + p.topic_id + '#p' + p.floor;

  const me = await AUTH.whoami(req);
  if (!me) {
    return send(res, 302, '', 'text/html', {
      location: pre(lang) + '/login?back=' + encodeURIComponent(ORIGIN + anchor),
    });
  }
  const f = form(await readBody(req));
  /* ★ back 里可能已经带锚点（模板传的是 /topic/N，但用户可能带了 ?p=2#p2）。
   *   先剥掉锚点再统一补一个，否则得到 `/topic/1#p2#p2` —— 浏览器会取第二个
   *   `#p2` 之前的部分，看起来"能用"，但复制出去的链接是脏的。 */
  const backPath = String(safeBack(f.back, '/topic/' + p.topic_id)).replace(/#.*$/, '');
  const back = pre(lang) + backPath.replace(pre(lang), '') + '#p' + p.floor;
  const r = SOCIAL.toggleLike(me.username, pid);
  if (!r.ok && r.err && r.err !== 'self') {
    return send(res, 400, r.err, 'text/plain; charset=utf-8');
  }
  send(res, 302, '', 'text/html', { location: back });
}

/**
 * 采纳楼层 / 标记已解决 / 取消（2026-11-25）。
 *
 * `post=0` 表示"只标已解决、不指定楼层"；主题已解决时同一个入口是"取消"。
 * ★ 权限判定在 SOCIAL.acceptAnswer 里做（楼主或管理员），这里只把结果翻译成响应。
 */
async function doAccept(req, res, lang, tid) {
  if (!sameOrigin(req)) return send(res, 403, 'forbidden', 'text/plain');
  const me = await AUTH.whoami(req);
  if (!me) {
    return send(res, 302, '', 'text/html', {
      location: pre(lang) + '/login?back=' + encodeURIComponent(ORIGIN + '/topic/' + tid),
    });
  }
  const f = form(await readBody(req));
  const postId = Number(f.post || 0) || 0;
  const x = db.prepare('SELECT * FROM topics WHERE id=? AND deleted_at=0').get(tid);
  if (!x) return nf(res, lang);

  /* ★ 锚点要用**楼层号**，不是 post id。
   *   `#p7` 指的是"第 7 楼"，而 post id 是数据库自增、两回事。
   *   早先写的是 postId，跳到的是页面上不存在的锚点 —— 点了只回到页首。 */
  const floorOf = postId
    ? (db.prepare('SELECT floor FROM posts WHERE id=? AND topic_id=?').get(postId, tid) || {}).floor || 0
    : 0;
  const back = pre(lang) + '/topic/' + tid + (floorOf ? '#p' + floorOf : '');

  const admin = isAdmin(me);
  /* 带 post 且主题已解决、且点的就是那一楼 → 视为取消；post=0 → 已解决则取消、未解决则标记 */
  const unmark = postId
    ? (Number(x.solved_post_id) === postId && !!x.solved)
    : !!x.solved;
  const r = unmark
    ? SOCIAL.unacceptAnswer(tid, me.username, admin)
    : SOCIAL.acceptAnswer(tid, postId, me.username, admin);
  if (!r.ok) return send(res, 403, String(r.err || '操作失败'), 'text/plain; charset=utf-8');
  /* 采纳也算版主动作里的一种（它改的是 topics 的状态位）。
   * ★ 自己采纳自己的帖子也要记：这不是"管理"，但它是一条**内容状态变更**，
     将来有人问"这帖什么时候变成已解决的"要能查到。 */
  MOD.log({
    actor: me.username, action: unmark ? 'unaccept' : 'accept',
    targetKind: 'topic', targetId: tid, topicId: tid,
    note: postId ? postId + ' 楼层' : '只标已解决',
  });
  send(res, 302, '', 'text/html', { location: back });
}

async function pmInbox(req, res, lang, u) {
  const me = await AUTH.whoami(req);
  if (!me) return send(res, 302, '', 'text/html', { location: PM_LOGIN_BACK(lang, '/messages') });

  const to = String(u.searchParams.get('to') || '').trim();
  if (to && PM.validName(to) && !PM.sameUser(me.username, to)) {
    return send(res, 302, '', 'text/html', { location: pre(lang) + '/messages/' + encodeURIComponent(to) });
  }

  const now = Math.floor(Date.now() / 1000);
  const unread = PM.unread(me.username);
  render(req, res, {
    lang, me, title: t(lang, 'bbs.pm'), pmUnread: unread, noindex: true,
    main: PMVIEW.inboxPage({ lang, items: PM.threads(me.username, 40), now, unread }),
  });
}

async function pmThread(req, res, lang, peer, u) {
  const me = await AUTH.whoami(req);
  const href = pre(lang) + '/messages/' + encodeURIComponent(peer);
  if (!me) return send(res, 302, '', 'text/html', { location: PM_LOGIN_BACK(lang, '/messages/' + encodeURIComponent(peer)) });
  if (!PM.validName(peer)) return nf(res, lang);

  const now = Math.floor(Date.now() / 1000);
  if (PM.sameUser(me.username, peer)) {
    return render(req, res, {
      lang, me, title: t(lang, 'bbs.pm'), noindex: true,
      main: `<div class="empty"><p class="empty-t">${esc(t(lang, 'bbs.pm_self'))}</p>
        <p class="muted">${esc(t(lang, 'bbs.pm_pick'))}</p>
        <a class="btn btn-primary btn-sm" href="${pre(lang)}/messages">${esc(t(lang, 'bbs.pm_back'))}</a></div>`,
    });
  }

  const items = PM.thread(me.username, peer, 200);

  const known = !!db.prepare(`SELECT 1 x FROM posts WHERE user_name=? COLLATE NOCASE LIMIT 1`).get(peer);
  const hint = (!known && !items.length) ? t(lang, 'bbs.pm_unknown') : '';

  PM.markRead(me.username, peer);
  const unread = PM.unread(me.username);

  const errKey = String(u.searchParams.get('e') || '');
  const notice = errKey && { self: 'bbs.pm_self', long: 'bbs.pm_too_long', name: 'bbs.pm_bad_name', body: 'bbs.pm_thread_empty', fast: 'bbs.pm_too_fast' }[errKey];

  render(req, res, {
    lang, me, title: peer + ' · ' + t(lang, 'bbs.pm'), pmUnread: unread, noindex: true,
    main: PMVIEW.threadPage({
      lang, me, peer, items, now, unread,
      items2: PM.threads(me.username, 40),
      hint,
      notice: notice ? t(lang, notice) : '',
    }),
  });
}

async function pmSend(req, res, lang, peer) {
  if (!sameOrigin(req)) return send(res, 403, 'forbidden', 'text/plain');
  const me = await AUTH.whoami(req);
  const href = pre(lang) + '/messages/' + encodeURIComponent(peer);
  if (!me) return send(res, 302, '', 'text/html', { location: PM_LOGIN_BACK(lang, '/messages/' + encodeURIComponent(peer)) });
  const banned = MOD.activeBan(me.username);
  if (banned) return send(res, 403, banMsg(lang, banned), 'text/plain; charset=utf-8');

  if (limited('pm:' + me.username.toLowerCase(), 5000)) {
    return send(res, 302, '', 'text/html', { location: addQuery(href, 'e=fast') });
  }

  const f = form(await readBody(req, 32 * 1024));
  const r = PM.send({ from: me.username, to: peer, body: f.body });
  if (!r.ok) {
    const code = r.err === 'self' ? 'self' : r.err === 'long' ? 'long' : r.err === 'name' ? 'name' : 'body';
    return send(res, 302, '', 'text/html', { location: addQuery(href, 'e=' + code) });
  }
  /* 私信也发信通知（2026-11-25）。文档 §P0-2 列的三种事件之一。
   * ★ 正文**不进邮件**：私信是私密的，一旦抄进邮箱就在站外留了一份，
     而用户关不掉邮箱的历史记录。所以只写"谁给你发了私信"。
   * ★ 发信失败不影响私信本身 —— enqueue 只写队列，不碰网络。 */
  try {
    MAIL.enqueue({
      to: peer, kind: 'pm',
      toName: peer,
      title: `${me.username} 给你发了私信`,
      line1: `${me.username} 给你发了一条私信：`,
      line2: '（正文不放进邮件，点下面的按钮去论坛看）',
      path: '/messages/' + encodeURIComponent(me.username),
    });
  } catch (e) { /* 入队失败不影响私信已送达 */ }
  send(res, 302, '', 'text/html', { location: href + '#pm-end' });
}

/**
 * 邮件通知偏好页（2026-11-25）。
 * ★ 未登录 → 跳登录并回跳本页（与收藏/通知页同一口径）。
 * ★ 没配 SMTP 时页面照常能开，但内容是"这个站还没开通邮件通知" ——
 *   不是 404，也不是给三个勾了没用的框。用户点进来要得到一个**明确的答案**。
 */
async function notifyPage(req, res, lang, u) {
  const me = await AUTH.whoami(req);
  if (!me) {
    return send(res, 302, '', 'text/html', {
      location: pre(lang) + '/login?back=' + encodeURIComponent(ORIGIN + '/account/notify'),
    });
  }
  const st = MAIL.status();
  render(req, res, {
    lang, me, title: '邮件通知', activeNav: 'notif', noindex: true,
    main: ME.notifyPage({
      lang,
      pref: MAIL.prefOf(me.username),
      mailOn: st.on,
      mailStatus: st,
      saved: !!(u && u.searchParams.get('saved')),
    }),
  });
}

/**
 * 关掉新人引导（P0-8）。
 *
 * ★ 用 POST 不用 GET：这是一个"记住我说的话"的写入，
 *   而 GET 会被预取、会被截图工具、会被浏览器前进后退重放 ——
 *   用户只是点了一下返回，卡就永远不出现了。
 * ★ 关完回首页（不是回上一页）：他刚才就在首页，回原处最自然。
 *   带 `?welcome=0` 是为了把地址栏里的锚点清掉，避免"看起来还在引导卡那个位置"。
 */
async function doGuideOff(req, res, lang) {
  if (!sameOrigin(req)) return send(res, 403, 'forbidden', 'text/plain');
  const me = await AUTH.whoami(req);
  if (!me) return send(res, 302, '', 'text/html', { location: '/login' });
  GUIDE.setOff(me.username);
  send(res, 302, '', 'text/html', { location: pre(lang) + '/' });
}

async function doNotifyPref(req, res, lang) {
  if (!sameOrigin(req)) return send(res, 403, 'forbidden', 'text/plain');
  const me = await AUTH.whoami(req);
  if (!me) {
    return send(res, 302, '', 'text/html', {
      location: pre(lang) + '/login?back=' + encodeURIComponent(ORIGIN + '/account/notify'),
    });
  }
  const f = form(await readBody(req, 8 * 1024));
  /* ★ 未勾选的 checkbox 不会出现在表单里 —— 这正是"没传 = 关"，
     所以这里用 `f.x ? 1 : 0` 而不是 `f.x || 默认值`。写反了会导致"关不掉"。 */
  MAIL.setPref(me.username, {
    mail_reply: f.mail_reply ? 1 : 0,
    mail_mention: f.mail_mention ? 1 : 0,
    mail_pm: f.mail_pm ? 1 : 0,
  });
  send(res, 302, '', 'text/html', { location: pre(lang) + '/account/notify?saved=1' });
}

async function pmDelete(req, res, lang, peer) {
  if (!sameOrigin(req)) return send(res, 403, 'forbidden', 'text/plain');
  const me = await AUTH.whoami(req);
  if (!me) return send(res, 302, '', 'text/html', { location: PM_LOGIN_BACK(lang, '/messages') });
  PM.hide(me.username, peer);
  send(res, 302, '', 'text/html', { location: pre(lang) + '/messages' });
}

const REASON_LABEL = {
  ad: '广告、拉群、卖课',
  spam: '垃圾内容、刷屏',
  abuse: '人身攻击、辱骂',
  other: '其它',
};

function addQuery(u, kv) {
  const s = String(u || '/');
  const i = s.indexOf('#');
  const p0 = i < 0 ? s : s.slice(0, i);
  const hash = i < 0 ? '' : s.slice(i);
  return p0 + (p0.includes('?') ? '&' : '?') + kv + hash;
}

async function reportPage(req, res, lang, u, rawUrl) {
  const me = await AUTH.whoami(req);
  const kind = u.searchParams.get('kind') === 'topic' ? 'topic' : 'post';
  const id = Number(u.searchParams.get('id') || 0) || 0;
  const back = safeBack(u.searchParams.get('back'), pre(lang) + '/');

  let target = null;
  let topicId = 0;
  if (kind === 'topic') {
    target = db.prepare('SELECT id,title,user_name,created_at FROM topics WHERE id=? AND deleted_at=0').get(id);
    if (target) topicId = target.id;
  } else {
    target = db.prepare(`SELECT p.id, p.floor, p.body, p.user_name, p.created_at, t.id AS tid, t.title
      FROM posts p JOIN topics t ON t.id=p.topic_id
      WHERE p.id=? AND p.deleted_at=0 AND t.deleted_at=0`).get(id);
    if (target) topicId = target.tid;
  }
  if (!target) return nf(res, lang);

  if (!me) {
    const here = ORIGIN + (rawUrl || '/report');
    return send(res, 302, '', 'text/html', { location: '/login?back=' + encodeURIComponent(here) });
  }
  if (sameUser(me.username, target.user_name)) {
    return render(req, res, {
      lang, me, title: '举报',
      main: `<div class="empty"><p class="empty-t">这是你自己发的</p>
        <p class="muted">要改内容可以联系管理员；要删的话，管理员能在后台删掉。</p>
        <a class="btn btn-primary btn-sm" href="${esc(back)}">回去</a></div>`,
    });
  }

  const excerpt = kind === 'post'
    ? `<p class="rp-quote">${esc(MD.excerpt(target.body, 160))}</p>`
    : '';

  render(req, res, {
    lang, me, title: '举报',
    main: `<div class="list-head"><h1>举报</h1></div>
      <form class="report-form" method="post" action="${pre(lang)}/report">
        <input type="hidden" name="kind" value="${kind}">
        <input type="hidden" name="id" value="${target.id}">
        <input type="hidden" name="back" value="${esc(back)}">
        <div class="rp-target">
          <p class="rp-what">${kind === 'post' ? `第 ${target.floor} 楼 · ${esc(target.user_name)}` : `主题 · ${esc(target.user_name)}`}</p>
          <a class="rp-title" href="${pre(lang)}/topic/${topicId}">${esc(target.title)}</a>
          ${excerpt}
        </div>
        <fieldset class="rp-reasons">
          <legend>哪里有问题</legend>
          ${Object.entries(REASON_LABEL).map(([k, v], i) => `<label class="rp-r">
            <input type="radio" name="reason" value="${k}"${i === 0 ? ' checked' : ''}> <span>${esc(v)}</span>
          </label>`).join('')}
        </fieldset>
        <label class="fld"><span>补充说明（可选）</span>
          <textarea name="note" rows="3" maxlength="500" placeholder="一句话说明情况就行"></textarea>
        </label>
        <div class="reply-ft">
          <span class="muted small">举报会进管理员队列，处理完不会有回复通知。</span>
          <span class="rp-acts">
            <a class="btn btn-ghost" href="${esc(back)}">取消</a>
            <button class="btn btn-primary" type="submit">提交举报</button>
          </span>
        </div>
      </form>`,
  });
}

async function doReport(req, res, lang) {
  if (!sameOrigin(req)) return send(res, 403, 'forbidden', 'text/plain');
  const me = await AUTH.whoami(req);
  if (!me) return send(res, 302, '', 'text/html', { location: '/login' });
  if (limited('report:' + ipOf(req), 3000)) {
    return send(res, 429, '提交得太频繁了，稍等几秒。', 'text/plain; charset=utf-8');
  }
  const f = form(await readBody(req));
  const back = safeBack(f.back, pre(lang) + '/');
  const r = MOD.addReport({
    kind: f.kind, targetId: Number(f.id || 0),
    reporter: me.username, reason: f.reason, note: f.note,
  });
  if (!r.ok) {
    return send(res, 400, String(r.err || '举报没提交上'), 'text/plain; charset=utf-8');
  }
  send(res, 302, '', 'text/html', { location: addQuery(back, 'reported=1') });
}

async function doMod(req, res, lang, tid) {
  if (!sameOrigin(req)) return send(res, 403, 'forbidden', 'text/plain');
  const me = await AUTH.whoami(req);
  if (!isAdmin(me)) return send(res, 403, '需要管理员权限', 'text/plain; charset=utf-8');

  const f = form(await readBody(req));
  const home = pre(lang) + '/';
  const back = safeBack(f.back, pre(lang) + '/topic/' + tid);
  const action = String(f.action || '');

  let r = { ok: true };
  let to = back;

  /* by 一律是当前管理员 —— 留痕的核心就是这一句（2026-11-25） */
  const by = me.username;
  if (action === 'delpost') {
    r = MOD.actPost(Number(f.post || 0), 'delete', { by });
  } else if (action === 'approve') {
    MOD.approveTopic(tid, by);
  } else if (action === 'reject') {
    MOD.rejectTopic(tid, by);
    to = home;
  } else if (action === 'delete') {
    r = MOD.actTopic(tid, 'delete', { by });
    to = home;          // 删完还停在原地址只会看到"已删除"，回首页更顺手
  } else {
    r = MOD.actTopic(tid, action, { catId: Number(f.cat || 0), by });
  }

  if (!r.ok) return send(res, 400, String(r.err || '操作失败'), 'text/plain; charset=utf-8');
  send(res, 302, '', 'text/html', { location: to });
}

function banMsg(lang, b) {
  const when = b.until
    ? new Date(b.until * 1000).toLocaleString('zh-CN', { hour12: false }).slice(0, 16)
    : '永久';
  return lang === 'en'
    ? `Your account is muted${b.until ? ' until ' + when : ' permanently'}.${b.reason ? ' Reason: ' + b.reason : ''}`
    : `你的账号被禁言${b.until ? '到 ' + when : '（永久）'}。${b.reason ? '原因：' + b.reason : ''}`;
}


const UP_RE = /^\/(?:uploads|up)\/(\d{6})\/([\p{L}\p{N}-]{1,70}\.(?:webp|png|jpg|jpeg|gif))$/u;
const UP_MIME = { webp: 'image/webp', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif' };

function jsonOut(res, code, obj) {
  return send(res, code, JSON.stringify(obj), 'application/json',
    { 'cache-control': 'no-store' });
}

function readRaw(req, max) {
  return new Promise(resolve => {
    const chunks = [];
    let size = 0, over = false;
    req.on('data', d => {
      size += d.length;
      if (size > max) { over = true; req.destroy(); return; }
      chunks.push(d);
    });
    req.on('end', () => resolve(over ? null : Buffer.concat(chunks)));
    req.on('error', () => resolve(null));
  });
}

function sniffImage(buf) {
  if (!buf || buf.length < 12) return '';
  if (buf.slice(0, 4).toString('latin1') === 'RIFF'
    && buf.slice(8, 12).toString('latin1') === 'WEBP') return 'webp';
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return 'png';
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'jpg';
  if (buf.slice(0, 4).toString('latin1') === 'GIF8') return 'gif';
  return '';
}

async function apiUpload(req, res) {
  if (!sameOrigin(req)) return jsonOut(res, 403, { ok: false, err: '来源不明' });
  const me = await AUTH.whoami(req);
  if (!me) return jsonOut(res, 401, { ok: false, err: '请先登录' });
  const banned = MOD.activeBan(me.username);
  if (banned) return jsonOut(res, 403, { ok: false, err: banMsg('zh', banned) });
  if (limited('up:' + ipOf(req), 1000)) {
    return jsonOut(res, 429, { ok: false, err: '传得太快了，稍等一下' });
  }

  const buf = await readRaw(req, UPLOAD_MAX);
  if (!buf) return jsonOut(res, 413, { ok: false, err: '图片超过 8MB' });
  const kind = sniffImage(buf);
  if (!kind) return jsonOut(res, 400, { ok: false, err: '这不是图片（只收 png/jpg/gif/webp）' });

  /* ★★ 上传即转 webp（2026-12-05 老吕定：所有上传图片一律转 webp）。
     ★ 上限判在转换前（用户看到的"我传了多大"是原图大小）。
     ★ 转不成也存原格式 —— 用户不该为服务器缺工具买单；
       但 noteIfFailed 会把原因打进日志，tools/check-webp.js 在生产上判红。 */
  const w = await WEBP.toWebp(buf, kind);
  WEBP.noteIfFailed(w, 'bbs upload');

  const ym = new Date().toISOString().slice(0, 7).replace('-', '');
  const q = new URL(req.url, 'http://local').searchParams;
  const ctx = {
    name: q.get('name') || '',
    alt: q.get('alt') || '',
    title: q.get('title') || '',
  };
  const dir = path.join(UPLOAD_DIR, ym);
  let put;
  try {
    put = MEDIA.place(dir, MEDIA.nameFor(ctx, w.buf, w.ext), w.buf);
  } catch (e) {
    console.error('[bbs] upload write', e && e.message);
    return jsonOut(res, 500, { ok: false, err: '保存失败，稍后再试' });
  }
  return jsonOut(res, 200, {
    ok: true, url: '/uploads/' + ym + '/' + put.name, name: put.name,
    bytes: w.buf.length, reused: put.reused,
    alt: MEDIA.altFor(ctx),
    /* 验收用：webp 是否真转了、字节数前后各多少 */
    webp: w.converted, ext: w.ext, before: w.before, after: w.after,
  });
}

async function apiPreview(req, res) {
  if (!sameOrigin(req)) return jsonOut(res, 403, { ok: false, err: '来源不明' });
  const f = form(await readBody(req, 200 * 1024));
  const src = String(f.body || '').slice(0, 20000);
  return jsonOut(res, 200, { ok: true, html: MD.render(src) });
}

function serveUpload(res, rest) {
  const m = rest.match(UP_RE);
  if (!m) return false;
  const ext = m[2].split('.').pop();
  fs.readFile(path.join(UPLOAD_DIR, m[1], m[2]), (e, buf) => {
    if (e) return send(res, 404, 'not found', 'text/plain');
    send(res, 200, buf, UP_MIME[ext], {
      'content-type': UP_MIME[ext],
      'cache-control': 'public, max-age=31536000, immutable',
    });
  });
  return true;
}

async function doNew(req, res, lang) {
  if (!sameOrigin(req)) return send(res, 403, 'forbidden', 'text/plain');
  const me = await AUTH.whoami(req);
  if (!me) return send(res, 302, '', 'text/html', { location: '/login' });
  const banned = MOD.activeBan(me.username);
  if (banned) return send(res, 403, banMsg(lang, banned), 'text/plain; charset=utf-8');
  /* ③ 兜底层：10 秒，专挡"连点两下提交"。
     ★ 键里带**用户名**，不只是 IP —— 只按 IP 的话，同一个办公室（NAT 出口相同）
       两个人连着发帖，第二个会被拒；而这条恰恰是本次要修掉的三个弱点之一。
       带上用户名之后：连点（同账号同 IP）照挡，两个人（不同账号）互不影响。
       换代理的脚本靠的是上面那条账号配额，不靠这一层。 */
  if (limited('new:' + ipOf(req) + ':' + me.username, 10 * 1000)) {
    return send(res, 429, '刚提交过一次，10 秒后再试。', 'text/plain; charset=utf-8');
  }

  /* ①② 账号配额与注册冷却（P0-6）。要注册时间才判得了冷却，而 whoami 不带它 ——
     用 AUTH.profile（有 5 分钟缓存）；拿不到就放行，不因为账号中心抖一下就拦人发帖。 */
  const admin = isAdmin(me);
  let born = 0;
  if (!admin && QUOTA.rules.newbieWaitMin() > 0) {
    const pr = await AUTH.profile(me.id).catch(() => null);
    born = pr ? Number(pr.createdAt) || 0 : 0;
  }
  const q = QUOTA.checkTopic(me.username, { createdAt: born, isAdmin: admin });
  if (!q.ok) return send(res, 429, q.msg, 'text/plain; charset=utf-8');

  const f = form(await readBody(req));
  const title = String(f.title || '').trim().slice(0, 80);
  const body = String(f.body || '').trim().slice(0, 20000);
  const cat = db.prepare('SELECT * FROM categories WHERE slug=?').get(String(f.cat || ''));
  if (!cat || title.length < 4 || body.length < 2) {
    return send(res, 400, '版块/标题/正文不合法（标题至少 4 个字）', 'text/plain');
  }
  /* P0-5 链接闸门：按信任等级判定，标题也算（有人把链接塞标题里）。
     ★ 放在入库之前 —— 拦下来就不该留下半条记录。 */
  const tv = TRUST.checkLinks(me.username, title + '\n' + body, admin);
  if (!tv.ok) return send(res, 403, tv.msg, 'text/plain; charset=utf-8');
  /* P0-8 敏感词三级。★ 拦截必须在入库之前，提示与待审也走这里判定，
     三个等级只有这一处决定，别在下面再判一次。 */
  const wc = WORDS.scan(title + '\n' + body);
  if (wc.level === 'block') {
    return send(res, 403,
      '这条内容里有不能发表的内容：' + wc.words.filter(x => x.level === 'block').map(x => '「' + x.word + '」').join('')
      + '。换个说法再发一次。', 'text/plain; charset=utf-8');
  }
  if (wc.words.length) WORDS.bump(wc.ids);
  const now = Math.floor(Date.now() / 1000);
  /* 待审的两个来源合并：新人前 N 帖（needReview）+ 命中了"待审"级敏感词。
     ★ 用 || 而不是各写一遍 approved 赋值 —— 两处写同一个字段是漏一处的老路。 */
  const review = MOD.needReview(me.username) || wc.level === 'review';
  const info = db.prepare(`INSERT INTO topics (cat_id,user_id,user_name,title,excerpt,views,replies,likes,last_at,last_user,created_at,approved)
    VALUES (?,?,?,?,?,0,0,0,?,?,?,?)`)
    .run(cat.id, me.id || 0, me.username, title, DB.stripMd(body), now, me.username, now, review ? 0 : 1);
  const tid = Number(info.lastInsertRowid);
  const pid = Number(db.prepare('INSERT INTO posts (topic_id,user_id,user_name,floor,body,body_html,created_at) VALUES (?,?,?,?,?,?,?)')
    .run(tid, me.id || 0, me.username, 1, body, MD.render(body), now).lastInsertRowid);
  SOCIAL.fanout({ actor: me.username, topicOwner: '', topicId: tid, postId: pid, floor: 1, text: body, topicTitle: title });
  const tagSlug = TAG.slug(f.tag || '');
  if (tagSlug) {
    const same = db.prepare('SELECT name FROM categories WHERE slug=?').get(tagSlug);
    const tagName = same ? same.name.split(' · ')[0] : tagSlug;
    db.prepare('INSERT OR IGNORE INTO tags (slug,name,count) VALUES (?,?,0)').run(tagSlug, tagName);
    const tg = db.prepare('SELECT id FROM tags WHERE slug=?').get(tagSlug);
    if (tg) {
      db.prepare('INSERT OR IGNORE INTO topic_tags (topic_id,tag_id) VALUES (?,?)').run(tid, tg.id);
      db.prepare('UPDATE tags SET count=(SELECT COUNT(*) FROM topic_tags WHERE tag_id=?) WHERE id=?').run(tg.id, tg.id);
    }
  }
  if (!review) {
    db.prepare('UPDATE categories SET topic_count=topic_count+1, post_count=post_count+1, last_at=? WHERE id=?').run(now, cat.id);
  }

  /* 新帖里也可能直接叫茶小二。★ 但待审的帖子不接话 ——
     审核没过的东西下面冒出机器人回复，会让人以为它已经公开了。 */
  if (!review) {
    PLUGINS.afterPost({ kind: 'topic', topicId: tid, postId: pid, floor: 1, userName: me.username, body, topicTitle: title }, PLUG_CTX());
  }

  send(res, 302, '', 'text/html', { location: pre(lang) + '/topic/' + tid });
}

async function doReply(req, res, lang, tid) {
  if (!sameOrigin(req)) return send(res, 403, 'forbidden', 'text/plain');
  const me = await AUTH.whoami(req);
  if (!me) return send(res, 302, '', 'text/html', { location: '/login' });
  const banned = MOD.activeBan(me.username);
  if (banned) return send(res, 403, banMsg(lang, banned), 'text/plain; charset=utf-8');
  /* 兜底 10 秒（原 20 秒），同样带用户名 —— 见 doNew 里那段说明。
     真正管住灌水的是下面按账号算的"每分钟几条"。 */
  if (limited('reply:' + ipOf(req) + ':' + me.username, 10 * 1000)) {
    return send(res, 429, '刚回复过一次，10 秒后再试。', 'text/plain; charset=utf-8');
  }
  const qr = QUOTA.checkReply(me.username, { isAdmin: isAdmin(me) });
  if (!qr.ok) return send(res, 429, qr.msg, 'text/plain; charset=utf-8');
  const x = db.prepare('SELECT * FROM topics WHERE id=? AND deleted_at=0').get(tid);
  if (!x) return nf(res, lang);
  if (x.locked) return send(res, 403, '主题已锁定', 'text/plain');
  if (!x.approved && !(isAdmin(me) || sameUser(me.username, x.user_name))) {
    return send(res, 403, '这条主题还在审核中', 'text/plain; charset=utf-8');
  }

  const f = form(await readBody(req));
  const body = String(f.body || '').trim().slice(0, 20000);
  if (body.length < 1) return send(res, 400, '内容不能为空', 'text/plain');
  /* P0-5：回帖同一个闸门。★ 回复是最常见的"新号灌广告"路径，
     只拦主题不拦回复等于没拦。 */
  const tv = TRUST.checkLinks(me.username, body, isAdmin(me));
  if (!tv.ok) return send(res, 403, tv.msg, 'text/plain; charset=utf-8');
  /* P0-8：回帖的三级。拦截 → 拒；待审 → 进 review_queue（**不动 posts 表**，
     那一张表全项目 50 多处查询，加列等于要改 50 处过滤）；提示 → 照发 + 计数。 */
  const wc = WORDS.scan(body);
  if (wc.level === 'block') {
    return send(res, 403,
      '这条回复里有不能发表的内容：' + wc.words.filter(x => x.level === 'block').map(x => '「' + x.word + '」').join('')
      + '。换个说法再发一次。', 'text/plain; charset=utf-8');
  }
  if (wc.words.length) WORDS.bump(wc.ids);
  if (wc.level === 'review') {
    WORDS.queuePost({ topicId: tid, catId: x.cat_id, userId: me.id, userName: me.username, body, words: wc.words });
    MOD.log({
      actor: me.username, action: 'word_review', targetKind: 'topic', targetId: tid, topicId: tid,
      note: '回复待审（命中 ' + wc.words.map(y => y.word).join('、') + '）',
    });
    send(res, 302, '', 'text/html', { location: pre(lang) + '/topic/' + tid + '?pending=1' });
    return;
  }

  const now = Math.floor(Date.now() / 1000);
  const maxFloor = db.prepare('SELECT COALESCE(MAX(floor),0) m FROM posts WHERE topic_id=?').get(tid).m;
  const floor = maxFloor + 1;
  const pid = Number(db.prepare('INSERT INTO posts (topic_id,user_id,user_name,floor,body,body_html,created_at) VALUES (?,?,?,?,?,?,?)')
    .run(tid, me.id || 0, me.username, floor, body, MD.render(body), now).lastInsertRowid);
  db.prepare('UPDATE topics SET replies=replies+1, last_at=?, last_user=? WHERE id=?').run(now, me.username, tid);
  SOCIAL.fanout({ actor: me.username, topicOwner: x.user_name, topicId: tid, postId: pid, floor, text: body, topicTitle: x.title });
  db.prepare('UPDATE categories SET post_count=post_count+1, last_at=? WHERE id=?').run(now, x.cat_id);

  /* 插件挂载点②：落库之后。fire-and-forget —— 插件出任何事都不影响这条回复已经成功。 */
  PLUGINS.afterPost({ kind: 'reply', topicId: tid, postId: pid, floor, userName: me.username, body, topicTitle: x.title }, PLUG_CTX());

  send(res, 302, '', 'text/html', { location: pre(lang) + '/topic/' + tid + '?p=' + floor + '#p' + floor });
}

function rss(res, lang) {
  const topics = db.prepare(`${TOPIC_SQL} ORDER BY t.last_at DESC LIMIT 30`).all();
  const items = topics.map(x => `<item>
  <title>${esc(x.title)}</title>
  <link>${ORIGIN}/topic/${x.id}</link>
  <guid isPermaLink="true">${ORIGIN}/topic/${x.id}</guid>
  <pubDate>${new Date(x.created_at * 1000).toUTCString()}</pubDate>
  <description>${esc(MD.excerpt(x.title, 120))}</description>
</item>`).join('');
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0"><channel>
<title>老吕论坛</title><link>${ORIGIN}/</link>
<description>程序讨论社区</description><language>zh-CN</language>
${items}
</channel></rss>`;
  send(res, 200, xml, 'application/rss+xml', { 'cache-control': 'public, max-age=600' });
}

function sitemap(res) {
  const cats = db.prepare('SELECT slug FROM categories').all();
  const topics = db.prepare('SELECT id,last_at FROM topics WHERE deleted_at=0 AND approved=1 ORDER BY last_at DESC LIMIT 2000').all();
  const body = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
<url><loc>${ORIGIN}/</loc><changefreq>hourly</changefreq><priority>1.0</priority></url>
${cats.map(c => `<url><loc>${ORIGIN}/category/${esc(c.slug)}</loc><changefreq>daily</changefreq><priority>0.8</priority></url>`).join('')}
${topics.map(x => `<url><loc>${ORIGIN}/topic/${x.id}</loc><lastmod>${new Date(x.last_at * 1000).toISOString().slice(0, 10)}</lastmod><priority>0.6</priority></url>`).join('')}
</urlset>`;
  send(res, 200, body, 'application/xml', { 'cache-control': 'public, max-age=600' });
}

const server = http.createServer(async (req, res) => {
  const u = new URL(req.url, ORIGIN);
  /* ★ 挂载点：进来先把 /bbs 前缀剥掉（2026-11-30）。
     不带前缀的请求（bbs.laolv.org）原样通过。 */
  if (BASE) {
    if (u.pathname === BASE) { res.writeHead(302, { Location: BASE + '/' }); return res.end(); }
    if (u.pathname.startsWith(BASE + '/')) u.pathname = u.pathname.slice(BASE.length) || '/';
  }
  const u2 = u;
  let p = decodeURIComponent(u2.pathname.replace(/\/+$/, '')) || '/';
  const { lang, rest } = splitLang(p);
  /* ★ 英文站下线（2026-12-04，老吕定「先不做英文站」）：
     BBS_LANG_SWITCH=0 时 `/en/**` 一律 404。
     只把导航上的 EN 按钮拿掉是不够的——外链、搜索引擎、老书签还会直接打 /en，
     而那些页面是**没翻译的中文**，读者会以为这站有个半成品英文版。
     给 404 比给一个假英文页诚实。 */
  if (lang === 'en' && String(process.env.BBS_LANG_SWITCH || '1') === '0') return nf(res, 'en');
  const m = req.method;

  /* 页头那四个数字有 60 秒缓存（views/layout.js 的 forumStats）。
   * 写操作散在发帖 / 回复 / 审核 / 删帖 / 封人好几处，逐个加一行必然漏 ——
   * 而漏掉的表现是「自己刚发的帖，数字要等一分钟才动」，很难查。
   * 所以统一在**响应结束后**清一次：写操作全是 POST，读全是 GET。
   * 清的代价只是下一次渲染重算四个 COUNT（几十毫秒），而 POST 本来就少。 */
  if (m === 'POST') res.on('finish', () => L.clearStats());

  try {
    if (rest.startsWith('/api/mod/')) return modApi(req, res, rest, u);

    if (await ADMINAPI.mount(req, res, rest, {
      channel: 'bbs',
      label: '论坛',
      dataDir: path.dirname(String(process.env.BBS_DB || path.join(__dirname, 'data', 'bbs.db'))),
      db: () => DB.db,
      summary: () => {
        const s = MOD.summary();
        const one = (sql) => { try { return db.prepare(sql).get().n || 0; } catch (e) { return 0; } };
        return Object.assign({}, s, {
          cats: one('SELECT COUNT(*) n FROM categories'),
          todayNewSpeakers: one(`SELECT COUNT(*) n FROM (SELECT user_id, MIN(created_at) t FROM posts
            WHERE user_id>0 GROUP BY user_id HAVING t > ${Math.floor(Date.now() / 1000) - 86400})`),
        });
      },
    })) return;

    /* 插件路由挂载点（2026-12-04）：放在后台 API 之后、页面路由之前。
       放在更前面会抢后台接口，放在后面则页面路由已经 return 了。 */
    if (await PLUGINS.mount(req, res, rest, u, PLUG_CTX())) return;

    if (m === 'GET' || m === 'HEAD') {
      let mm;
      if (rest === '/bbs.css') return send(res, 200, CSS, 'text/css', { 'cache-control': 'public, max-age=3600' });
      if (rest === '/editor.js') return send(res, 200, EDJS, 'text/javascript', { 'cache-control': 'public, max-age=3600' });
      if (serveUpload(res, rest)) return;
      if (ICONS.serve(res, rest)) return;
      if (rest === '/healthz') return send(res, 200, JSON.stringify({ ok: true, service: 'bbssrv' }), 'application/json');
      if (rest === '/') return homePage(req, res, lang, u);
      /* /help（2026-12-05 老吕第 2 条）：使用帮助页长在博客站（blogsrv）上，
         论坛这边只做一次跳转 —— 不复制一份，因为那要跨服务 require（本项目禁止），
         复制就是两份会分家的文档，而"文档和实现对不上"正是帮助页最怕的事。
         ★ 目标地址从频道筛子派生，不写死：茶客的「博客」是 blog.chake.org，
           laolv 的是 blog.laolv.org，同一个论坛程序服务多个站。 */
      if (rest === '/help') {
        const blog = (CH.channelsOf() || []).find(c => c.key === 'blog');
        const to = blog ? CH.baseOf(blog) : '';
        if (to) {
          res.writeHead(302, { Location: String(to).replace(/\/$/, '') + '/help', 'cache-control': 'public, max-age=300' });
          return res.end();
        }
        return nf(res, lang);   // 没配博客频道就老实 404，别跳到别人的站
      }
      /* ★ 论坛频道页（2026-12-04 老吕：「论坛点击进去要有单独的频道页」）。
         首页是综合页（5 条 + 头图），这里是"论坛本体"：PER_PAGE 条 + 分页 + 左栏。
         `/forum/page/N` 与老的 `/page/N` 一样走 query 里的 page，不另开参数。
         ★ 历史地址兼容：站点以前是「首页即论坛第一页」，外面可能已经有人链了
           `/?page=3` 这种地址；这里**不重定向**（老吕没要求改老链接），
           首页自己仍按 HOME_N 渲染，`?page=` 在首页无效 —— 见 homePage 里的说明。 */
      if ((mm = rest.match(/^\/forum(?:\/page\/(\d+))?$/))) {
        if (mm[1]) u.searchParams.set('page', mm[1]);
        return forumPage(req, res, lang, u);
      }
      if (rest === '/tags') {
        const tags = db.prepare('SELECT * FROM tags WHERE count > 0 ORDER BY count DESC').all();
        return AUTH.whoami(req).then(me => render(req, res, {
          lang, me, title: '标签', activeNav: 'tags',
          main: `<div class="list-head"><h1>标签</h1></div><div class="tags-cloud big">${tags.map(g => `<a class="tag-chip" href="${pre(lang)}/tag/${esc(g.slug)}">${esc(g.name)}<i>${g.count}</i></a>`).join('')}</div>`,
        }));
      }
      if ((mm = rest.match(/^\/account\/notifications(?:\/page\/(\d+))?$/))) {
        if (mm[1]) u.searchParams.set('page', mm[1]);
        return notifPage(req, res, lang, u);
      }
      if ((mm = rest.match(/^\/account\/favorites(?:\/page\/(\d+))?$/))) {
        if (mm[1]) u.searchParams.set('page', mm[1]);
        return favPage(req, res, lang, u);
      }
      if (rest === '/account/notify') return notifyPage(req, res, lang, u);
      if (rest === '/messages') return pmInbox(req, res, lang, u);
      if ((mm = rest.match(/^\/messages\/([^\/]+)$/))) return pmThread(req, res, lang, mm[1], u);
      if (rest === '/search') return searchPage(req, res, lang, u);
      if (rest === '/report') return reportPage(req, res, lang, u, req.url);
      if (rest === '/new-topic') return newPage(req, res, lang, u);
      if (rest === '/rss') return rss(res, lang);
      if (rest === '/sitemap.xml') return sitemap(res);

      const absBack = raw => {
        const s = String(raw || '/');
        if (/^https?:\/\//.test(s)) return s;
        return ORIGIN + (s.startsWith('/') ? s : '/' + s);
      };
      if (rest === '/login') {
        const back = absBack(u.searchParams.get('back') || u.searchParams.get('r') || '/');
        return send(res, 302, '', 'text/html', { location: `${BLOG}/login?back=${encodeURIComponent(back)}` });
      }
      if (rest === '/register') {
        const back = absBack(u.searchParams.get('back') || '/');
        return send(res, 302, '', 'text/html', { location: `${BLOG}/register?back=${encodeURIComponent(back)}` });
      }
      if (rest === '/logout') {
        const ref = String(req.headers.referer || '');
        const guess = ref && ref.includes('://') ? ref : '/';
        const back = absBack(u.searchParams.get('back') || guess);
        return send(res, 302, '', 'text/html', { location: `${BLOG}/logout?back=${encodeURIComponent(back)}` });
      }
      if (rest === '/rules') {
        /* ★ 站点内的静态页（2026-12-04，见 docs/茶客-主题重构说明.md §8 P1-4）
           「文件优先、硬编码兜底」：data/pages/<slug>.html 存在就用它，
           不存在才走下面那段 laolv 论坛的默认文案。
           为什么要这个机制：同一个 bbssrv 跑着多个站，「社区规则」的正文是**站的事**
           （laolv 论坛聊程序，茶客聊茶），写死在 server.js 里就只能有一个答案；
           而直接删掉又会让 laolv 的 /rules 变 404。
           ★ slug 只从下面的白名单里来，不拼用户输入，没有路径穿越面。 */
        return AUTH.whoami(req).then(me => render(req, res, {
          lang, me, title: '社区规则',
          main: `<div class="list-head"><h1>社区规则</h1></div>
            <div class="post-list-wrap"><article class="post"><div class="post-main"><div class="post-body md">
            ${staticPage('rules') || `<p>这里只聊两件事：程序怎么写，网站怎么运营。别的也能聊，但这两件是主业。</p>
            <ol><li>提问带环境与版本，不要只说「打不开」。</li>
            <li>可以贴日志，不要贴密钥和数据库文件。</li>
            <li>广告、拉群、卖课一律删，不解释。</li>
            <li>吵架可以，人身攻击不行。</li></ol>
            <p>违反的处理：先删帖，再禁言，屡犯封号。对小号不看情面。</p>`}
            </div></div></article></div>`,
        }));
      }

      /* 关于 / 隐私政策 / 服务条款（§8 P1-4）
         ★ 这三页以前是**外链到 laolv.org**，等于茶客的隐私政策写着 laolv 的名字。
           指向站内以后就必须真的有这两页，否则就是文档说的「挂一个死链比不挂更糟」——
           所以文件不存在时返回 404，而不是渲染一页空白。 */
      if (rest === '/about' || rest === '/privacy-policy' || rest === '/terms') {
        const slug = rest.slice(1);
        const body = staticPage(slug);
        if (!body) return send(res, 404, '未找到这一页', 'text/html');
        const titleOf = { about: '关于本站', 'privacy-policy': '隐私政策', terms: '服务条款' }[slug];
        return AUTH.whoami(req).then(me => render(req, res, {
          lang, me, title: titleOf,
          main: `<div class="list-head"><h1>${titleOf}</h1></div>
            <div class="post-list-wrap"><article class="post"><div class="post-main"><div class="post-body md">${body}</div></div></article></div>`,
        }));
      }

      if ((mm = rest.match(/^\/category\/([a-z0-9-]+)(?:\/page\/(\d+))?$/))) {
        return catPage(req, res, lang, mm[1], u);
      }
      if ((mm = rest.match(/^\/tag\/([a-z0-9-]+)(?:\/page\/(\d+))?$/))) {
        return tagPage(req, res, lang, mm[1], u);
      }
      if ((mm = rest.match(/^\/topic\/(\d+)$/))) {
        return topicPage(req, res, lang, Number(mm[1]), u);
      }
      if ((mm = rest.match(/^\/user\/(.+)$/))) {
        return userPage(req, res, lang, decodeURIComponent(mm[1]));
      }
      if ((mm = rest.match(/^\/(?:page\/(\d+))$/))) {
        u.searchParams.set('page', mm[1]);
        return homePage(req, res, lang, u);
      }

      if ((mm = rest.match(/^\/(t|c|u)\/(.+)$/))) {
        const seg = { t: 'topic', c: 'category', u: 'user' }[mm[1]];
        return send(res, 301, '', 'text/html', {
          location: pre(lang) + '/' + seg + '/' + encodeURI(mm[2]) + (u.search || ''),
        });
      }
      if (rest === '/me' || rest.startsWith('/me/') || rest === '/my' || rest.startsWith('/my/')) {
        return send(res, 301, '', 'text/html', {
          location: pre(lang) + rest.replace(/^\/(me|my)/, '/account') + (u.search || ''),
        });
      }
      if (rest === '/new') {
        return send(res, 301, '', 'text/html', {
          location: pre(lang) + '/new-topic' + (u.search || ''),
        });
      }
      return nf(res, lang);
    }

    if (m === 'POST') {
      let mm;
      if (rest === '/api/upload') return apiUpload(req, res);
      if (rest === '/api/preview') return apiPreview(req, res);
      if (rest === '/new-topic' || rest === '/new') return doNew(req, res, lang);
      if (rest === '/report') return doReport(req, res, lang);
      if ((mm = rest.match(/^\/(?:topic|t)\/(\d+)\/reply$/))) return doReply(req, res, lang, Number(mm[1]));
      if ((mm = rest.match(/^\/(?:topic|t)\/(\d+)\/(?:favorite|fav)$/))) return doFav(req, res, lang, Number(mm[1]));
      if ((mm = rest.match(/^\/(?:topic|t)\/(\d+)\/accept$/))) return doAccept(req, res, lang, Number(mm[1]));
      if ((mm = rest.match(/^\/post\/(\d+)\/like$/))) return doLike(req, res, lang, Number(mm[1]));
      if (rest === '/account/notify') return doNotifyPref(req, res, lang);
      if (rest === '/guide/off') return doGuideOff(req, res, lang);
      if ((mm = rest.match(/^\/(?:topic|t)\/(\d+)\/(?:moderate|mod)$/))) return doMod(req, res, lang, Number(mm[1]));
      if ((mm = rest.match(/^\/messages\/([^\/]+)\/send$/))) return pmSend(req, res, lang, mm[1]);
      if ((mm = rest.match(/^\/messages\/([^\/]+)\/delete$/))) return pmDelete(req, res, lang, mm[1]);
      return send(res, 404, 'not found', 'text/plain');
    }

    send(res, 405, 'method not allowed', 'text/plain');
  } catch (e) {
    console.error('[bbs]', e && e.stack || e);
    try { send(res, 500, '服务器开小差了', 'text/plain'); } catch (e2) {}
  }
});

server.listen(PORT, HOST, () => {
  console.log(`[bbs] http://${HOST}:${PORT}  (accountd: ${ACCOUNTD})`);
  /* 启动时就把插件表跑一遍：延迟到第一个请求才加载的话，
     "插件坏了"这件事会以"某个功能静默不工作"的形式出现，日志里什么都没有。 */
  PLUGINS.list();
  /* 邮件队列的定时器（2026-11-25）。
   * ★ 只在配了 SMTP 时才起 —— 没配的部署不该有一个每 30 秒空转的定时器。
   * ★ 启动时先 flush 一次：进程重启期间攒下的信不该等满 30 秒才发。
   *   失败也不管（flush 内部已经吞掉异常），绝不能让发信问题挡住服务起来。 */
  if (MAIL.enabled()) {
    MAIL.flush().catch(() => {});
    MAIL.start(30000);
    console.log('[bbs] 邮件通知已启用，队列每 30 秒处理一次');
  } else {
    console.log('[bbs] 邮件通知未启用（没配 SMTP_HOST / SMTP_PORT / SMTP_FROM）');
  }
});

process.on('unhandledRejection', e => console.error('[bbs] unhandled', e));

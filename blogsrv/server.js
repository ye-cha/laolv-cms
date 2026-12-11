'use strict';

const http = require('http');
const https = require('https');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const D = require('./lib/db');
const R = require('./lib/route');
const L = require('./lib/layout');
const V = require('./lib/views');
/* 在线帮助（2026-12-05 老吕第 2 条）：面向完全不会用的小白，一步一步的图文说明。 */
const HELP = require('./lib/help');
const ADMIN = require('./lib/admin');
const AUTH = require('./lib/auth');
const ADMIN_API = require('./lib/admin-api');
const CHANNELAPI = require('./lib/channel-api');
const BBS = require('./lib/bbs-admin');
const DIRS = require('./lib/dir-bridge');
const CHANNELS = require('./lib/channels');
/* 企业站域名绑定（2026-12-02）：一个进程两个域名，按 Host 分流 */
const CO = require('./lib/company-host');
/* 多租户博客（2026-12-04）：`<子域>.chake.org` 一个进程 N 个博客。
   ★ 必须在其它模块之前 require：它要在启动时把 `blogs` 表建好、
     把 `contents.blog_id` / `metas.blog_id` 补上，否则 db.js 的隔离条件会撞"无此列"。 */
const BH = require('./lib/blog-host');
/* 企业站主题：只有 company 域名/企业站版式时才用到，惰性取，七站共用时不背这份开销 */
const CO_THEME = () => require('./lib/corp-theme');
const COMMENTS = require('./lib/comments');
const MOVE = require('./lib/import-pack');
const UC = require('./lib/uc');
const UD = require('./lib/user-db');
/* 会员订阅 / 付费墙（2026-12-12，P2-2）：判定唯一出口。
   ★ 模块顶层只定义函数，建表在首次调用时发生 —— 不挂在启动路径上。 */
const PW = require('./lib/paywall');
const CSS = require('./lib/theme-css');   // 版式 + 色系（换色不换版式）
const { t, langName, htmlLang, isRtl } = require('./lib/i18n');
/* ★ 语言码表单独取一份（2026-12-08）：多语言关闭后要把 /en/ /ja/ 这类
   老地址 302 回不带前缀的版本，判据就是这个表的键。 */
const I18N_NAMES = require('./lib/i18n').NAMES;
const { esc } = require('./lib/md');
const feed = require('./lib/feed');
const CH = require('./lib/chrome');
/* kangri 通道专用模块：只有部署副本里才有这两个文件；其它站 require 失败就是 null。 */
const KF = (() => { try { return require('./lib/kangri-forum'); } catch (e) { return null; } })();
const KP = (() => { try { return require('./lib/kangri-pages'); } catch (e) { return null; } })();

const HOST = process.env.HOST || '127.0.0.1';
const PORT = Number(process.env.PORT || 3300);
const ORIGIN = (process.env.PUBLIC_ORIGIN || 'http://127.0.0.1:3300').replace(/\/$/, '');
const ACCOUNTD = process.env.ACCOUNTD || 'http://127.0.0.1:3200';
/* 账号体系走本地还是账号中心。独立站（kangri.org）设 1；七频道设 0。 */
const AUTH_LOCAL = String(process.env.AUTH_LOCAL || '') === '1';
const LA = require('./lib/local-auth');
/* 登录 / 注册 限流与防爆破（2026-12-11）。唯一的真源在模块里，这里只管调用。 */
const LG = require('./lib/login-guard');
/* ★ 2026-11-28：论坛内网地址统一取值。原来只有 BBS_ORIGIN，而三个站的
   run-container.sh 实际只配了 CH_BBS → xuecha 两站回落到 127.0.0.1（容器里没有论坛）。
   取值顺序：BBS_ORIGIN（旧名）→ CH_BBS（实际配的）→ bbssrv（容器服务名）。 */
const BBS_ORIGIN = (process.env.BBS_ORIGIN || process.env.CH_BBS || 'http://bbssrv:3400')
  .replace(/\/$/, '');
const THEME_DIR = path.join(__dirname, 'themes');
const UPLOAD_DIR = process.env.UPLOAD_DIR || path.join(__dirname, 'data', 'uploads');
const BUILD = String(Date.now()).slice(-8);

const PALETTE_ENV = process.env.PALETTE || 'laolv';
function currentTheme() {
  const v = String(D.opt('blog.palette', '') || D.opt('blog.theme', '') || '').trim();
  return CSS.normKey(v) || CSS.normKey(PALETTE_ENV);
}

function paletteFor(me, url) {
  const q = url && url.searchParams ? url.searchParams.get('palette') : '';
  if (q && me && me.role === 'admin') return CSS.normKey(q);
  return currentTheme();
}

const MIME = {
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
  '.webp': 'image/webp', '.gif': 'image/gif', '.avif': 'image/avif',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2', '.woff': 'font/woff', '.ttf': 'font/ttf',
  '.txt': 'text/plain; charset=utf-8', '.xml': 'application/xml; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.pdf': 'application/pdf', '.mp4': 'video/mp4', '.webm': 'video/webm',
};

function sendFile(res, file, cacheSeconds, forceType) {
  let st;
  try { st = fs.statSync(file); } catch (e) { return false; }
  if (!st.isFile()) return false;
  const ext = path.extname(file).toLowerCase();
  res.writeHead(200, {
    'Content-Type': forceType || MIME[ext] || 'application/octet-stream',
    'Content-Length': st.size,
    'Cache-Control': cacheSeconds ? `public, max-age=${cacheSeconds}` : 'no-cache',
    'Last-Modified': st.mtime.toUTCString(),
  });
  fs.createReadStream(file).pipe(res);
  return true;
}

const SEC_HEADERS = {
  'X-Frame-Options': 'SAMEORIGIN',
  'Content-Security-Policy': "frame-ancestors 'self'; base-uri 'self'; form-action 'self'; object-src 'none'",
  'Permissions-Policy': 'geolocation=(), microphone=(), camera=(), interest-cohort=()',
};

/**
 * HTML 响应
 *
 * ★★ 缓存策略（2026-11-26 改）：匿名页允许 CDN 缓存 60 秒。
 *
 * 为什么改：源站渲染一页只要 **10ms**，但从外面访问首字节要 **1.3~2.5s**。
 * 也就是说时间全花在"请求走到源站再走回来"上，而不是在服务器上算得慢。
 * 原来这里写的是 `CDN-Cache-Control: no-store` —— 明确禁止任何 CDN 缓存，
 * 于是**每一次访问、每一个读者**都要完整走一遍这个往返。
 * 而匿名页的内容是完全一样的（实测两次请求 135750B 逐字节相同，无 csrf/nonce），
 * 完全可以被缓存。
 *
 * 所以分两种：
 *   · 匿名 GET 200 → `public, s-maxage=60, stale-while-revalidate=600`
 *     边缘留 60 秒，之后 10 分钟内先给旧的、后台再去更新。
 *     发新文章最多 60 秒后可见，这个延迟可以接受。
 *   · 登录用户 → `private, no-store`（**必须**：页头是用户名、有"我的收藏"，
 *     共享缓存会把 A 的登录态发给 B —— 这是安全问题，不是性能问题）。
 *
 * ★ 只改源站发的头，不动任何 CDN 配置。如果 CDN 侧没开"缓存 HTML"，
 *   这个头不会生效，但也不会坏任何东西（比 no-store 更宽松而已）。
 * ★ 4xx/5xx 一律不缓存：404 页面被缓存住之后，新建同名文章读者仍看到 404。
 */
/* ★ 页面注释清洗（2026-12-11 老吕：「页面的注释全部清除」）
 * 实现全部在 lib/html-strip.js（HTML 注释 / 内联 CSS 注释 / 内联 JS 注释），
 * 单测在同目录 tools/test-html-strip.js。这里只在**唯一 HTML 出口**调用一次。
 *
 * 为什么收口在这里：注释散在 layout.js（统计段、footer 段）、comments.js（蜜罐）、
 * admin-pages.js、admin.js、install.js、public/palettes.css 等 8 处以上，
 * 逐个删必漏一处，以后新代码还会冒出来。收口一个出口才是可维护的做法。
 * 已核：所有 text/html 响应都过 html()；另 3 处 res.end 分别是 302 跳转、
 * CSV 导出、支付表单，都不是我们的页面。
 */
const { stripComments } = require('./lib/html-strip');

function html(res, body, code, cacheable, extra) {
  const cleaned = stripComments(body);
  const buf = Buffer.from(cleaned, 'utf8');
  const st = code || 200;
  const ok = st === 200 && cacheable === true;
  res.writeHead(st, {
    /* ★ 第 5 个参数 extra 只为 `Retry-After` 存在（2026-12-11 登录限流）。
       位置在**最前面**：后面每一个固定头都会把它盖掉，所以它没有能力
       伪造 Content-Length / Content-Type / 安全头 —— 这正是要的效果。
       覆盖 Content-Length 会让响应截断或挂起，那种 bug 极难查，
       所以这里从结构上就不给这个口子。
       不传这个参数时行为与改动前完全一致（44 处老调用一行不用改）。 */
    ...(extra && typeof extra === 'object' ? extra : {}),
    'Content-Type': 'text/html; charset=utf-8',
    'Content-Length': buf.length,
    ...(ok
      ? {
        'Cache-Control': 'public, s-maxage=60, stale-while-revalidate=600',
        'CDN-Cache-Control': 'public, s-maxage=60, stale-while-revalidate=600',
        'Cloudflare-CDN-Cache-Control': 'public, s-maxage=60, stale-while-revalidate=600',
      }
      : {
        'Cache-Control': 'no-cache, must-revalidate',
        'CDN-Cache-Control': 'no-store',
        'Cloudflare-CDN-Cache-Control': 'no-store',
      }),
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
    ...SEC_HEADERS,
  });
  res.end(buf);
}

function text(res, body, type, code, cache) {
  const buf = Buffer.from(body, 'utf8');
  res.writeHead(code || 200, {
    'Content-Type': type || 'text/plain; charset=utf-8',
    'Content-Length': buf.length,
    'Cache-Control': cache || 'public, max-age=300',
  });
  res.end(buf);
}

function json(res, code, obj) {
  const buf = Buffer.from(JSON.stringify(obj), 'utf8');
  res.writeHead(code, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': buf.length,
    'Cache-Control': 'no-store',
  });
  res.end(buf);
}

/**
 * site.webmanifest —— 按本站配置生成（多博客共用程序，静态文件会串站）
 *
 * short_name 取 site.short_name，没配就从站名里截分隔符前的一段
 * （「学茶网 - 跟老吕学茶」→「学茶网」）。装了 PWA 之后桌面图标显示的是它。
 */
function webmanifest() {
  const name = String(D.opt('site.name', '') || '老吕');
  const cut = name.split(/\s+[-–—|·]\s+/)[0].trim() || name;
  const short = String(D.opt('site.short_name', '') || cut);
  const desc = String(D.opt('site.description', '') || '');
  const color = String(D.opt('site.theme_color', '') || '#1690ff');
  const bg = String(D.opt('site.theme_bg', '') || '#f7f8fa');
  return JSON.stringify({
    name, short_name: short, description: desc,
    start_url: '/', display: 'standalone',
    background_color: bg, theme_color: color,
    icons: [
      { src: '/favicon-32.png', sizes: '32x32', type: 'image/png' },
      { src: '/icon-192.png', sizes: '192x192', type: 'image/png' },
      { src: '/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any maskable' },
    ],
  }, null, 2) + '\n';
}

function redirect(res, to, code) {
  res.writeHead(code || 302, { Location: to, 'Cache-Control': 'no-store' });
  res.end();
}

/**
 * robots.txt —— 按本站 ORIGIN 生成
 *
 * ★ 不许改回静态文件：`public/robots.txt` 里带着域名，多博客共用程序就必然串站。
 *   学茶网拿到的是「Sitemap: https://laolv.org/sitemap.xml」—— 自己的 2187 条没人抓。
 * ★ 文本与旧静态文件逐字一致（只把域名换成宿主），laolv 上的输出字节不变。
 */
function robotsTxt(base) {
  /* ★ 2026-12-02：加参数是为了企业站域名（company.*）出它自己的 robots。
     不传 = 老行为（本站 ORIGIN），laolv 上的输出逐字节不变。 */
  const SITE = String(base || ORIGIN).replace(/\/$/, '');
  const host = SITE.replace(/^https?:\/\//, '').replace(/\/.*$/, '');
  return `# robots.txt · ${host}
#
# 说明：本文件由博客程序生成（按站点域名，见 server.js 的 robotsTxt()）。
# 之前源站没有这个文件，Cloudflare 回的是它自己的 Content Signals 模板（只有注释、
# 没有 Sitemap 声明），结果搜索引擎不知道 sitemap 在哪 —— 新文章只能靠外链慢慢发现。

User-agent: *
# 后台、登录、用户中心不需要被索引（也避免爬虫把登录页当入口）
Disallow: /admin
Disallow: /admin-api/
Disallow: /login
Disallow: /register
Disallow: /forgot
Disallow: /user/
Disallow: /my/
Disallow: /comment
Disallow: /comment-vote
# 搜索结果页是动态的，收录进去会产生大量重复内容
Disallow: /search

# 静态资源目录本身不必单独收录（页面里都引用了）
Allow: /uploads/
Allow: /theme/

# 全站地图：全部内容 × 各语言，带 hreflang
Sitemap: ${SITE}/sitemap.xml
`;
}

function readForm(req, limit = 8192) {
  return new Promise(resolve => {
    let d = '';
    let n = 0;
    req.on('data', c => {
      n += c.length;
      if (n > limit) { req.destroy(); return resolve({}); }
      d += c;
    });
    req.on('end', () => {
      const o = {};
      for (const [k, v] of new URLSearchParams(d)) o[k] = v;
      resolve(o);
    });
    req.on('error', () => resolve({}));
  });
}

/**
 * 读原始 body（二进制）。给 multipart 用（2026-12-02）。
 * ★ 和 readForm 的区别：readForm 把分片拼成字符串，附件会在这里被 UTF-8 解码毁掉；
 *   必须收 Buffer，再交给 lib/multipart 按 boundary 切。
 * ★ 超限就 reject（不是 resolve 空）：企业站要能告诉客户"附件太大"，
 *   悄悄返回空对象会让每个必填项都报"请填写"，客户以为表单坏了。
 */
function readRaw(req, limit = 24 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let n = 0;
    req.on('data', c => {
      n += c.length;
      if (n > limit) { req.destroy(); reject(new Error('body too large')); return; }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

/**
 * 安装向导第 2 步 → 模块清单（唯一实现，2026-12-03）
 *
 * 输入两种：
 *   · `preset` = blog | corp | both     新向导的三选一
 *   · `modules` = 复选框               高级区追加，以及老向导/回退时的格式
 *
 * 规则：
 *   ① preset 决定**基础**组合（blog / corp / both）
 *   ② modules 里的项**追加**上去（高级区的意思就是"我还想再装点"）
 *   ③ 过滤掉不存在的 key；恒装模块（always）不写进库里也不需要写 ——
 *      resolveModules 会自动带，写进去反而会让客户在模块管理里误以为能卸。
 *   ★ 不能只认 preset 而丢掉 modules：客户可能在上一步勾了论坛，
 *     再改主意换形态，论坛不该被悄悄扔掉。
 *   ★ 也不能只认 modules：新向导的 radio 与复选框是两个 name，
 *     只读 modules 会在客户没展开高级区时得到空数组。
 */
function installModules(f, INST) {
  const PRESET = {
    blog: ['blog'],
    corp: ['corp'],
    both: ['blog', 'corp'],
  };
  const preset = String((f && f.preset) || '').trim();
  const base = PRESET[preset] || [];
  const extra = [].concat((f && f.modules) || []);
  const out = [];
  for (const k of [...base, ...extra]) {
    if (!k || !INST.MODULES[k]) continue;
    if (INST.MODULES[k].always) continue;      // 恒装的不写库
    if (!out.includes(k)) out.push(k);
  }
  /* ★ 一个都没选时给博客（与老向导的默认一致，也是绝大多数站的形态）。
     不返回空数组 —— 空数组会让第 3 步的保存写出 admin.modules=''，
     那种站下次启动会走"没有显式声明"分支，变成全装。 */
  if (!out.length) return ['blog'];
  return out;
}

async function handleLoginPost(req, res, url, back, kind) {
  const f = await readForm(req);
  const username = String(f.username || '').trim().slice(0, 120);
  const password = String(f.password || '').slice(0, 200);
  const email = String(f.email || '').trim().slice(0, 190);
  const nickname = String(f.nickname || '').trim().slice(0, 20);
  const isReg = kind === 'register';
  /* 「注册时想开的地址」（2026-12-04 老吕第 1 条）。只在注册用得上；
     登录时收到它也没有任何意义，所以直接忽略，不做任何事。 */
  const wantSub = isReg ? String(f.sub || '').trim().toLowerCase().slice(0, 40) : '';

  if (!username || !password) {
    return html(res, AUTH.pageWithError({ kind, back, build: BUILD, origin: ORIGIN }, '账号和密码都要填。', username), 400);
  }

  /* ══════════════════════════════════════════════════════════════════════════
     限流闸门（2026-12-11 老吕「5，安全加固」）
     --------------------------------------------------------------------------
     侦察结论：这条链路上原来**一处限流都没有**。
       · laolv.org → blogsrv 转发 accountd：accountd **只按账号**锁（8 次/15 分），
         **没有 IP 维度** —— 一台机器换着账号撞库，一个账号都不重复，锁不住任何东西。
       · kangri/chake 这些 AUTH_LOCAL 站：走 LA.verify，**一道闸门都没有**，
         想试多少次就试多少次。
     所以这道闸门补的是「IP 维度」和「独立站的裸奔」，不是重复 accountd 已有的能力。

     ★ 位置必须在校验密码**之前**：bcrypt 是同步的，一次约 100ms，
       先算密码再判限流等于给攻击者一台免费的 CPU 消耗机，还会堵住事件循环。
       被锁的请求一个字节的 hash 都不算。
     ★ 维度与阈值见 lib/login-guard.js 的注释；那里是唯一真源，这里不重复。
     ★ IP 取 req 的 X-Forwarded-For 首值：Caddy 侧是
       `header_up X-Forwarded-For {http.request.header.CF-Connecting-IP}`（覆盖而非追加），
       所以访客自己伪造这个头是没用的。这一点不确认，限流键就是攻击者随手填的字符串。
     ══════════════════════════════════════════════════════════════════════════ */
  const gIn = { kind: isReg ? 'register' : 'login', ip: clientIp(req), username };
  const gHit = LG.check(gIn);
  if (!gHit.ok) {
    return html(res,
      AUTH.pageWithError({ kind, back, build: BUILD, origin: ORIGIN }, gHit.msg, username),
      429, false, { 'Retry-After': String(gHit.retryAfter) });
  }

  const fields = { username, pw: password };
  if (nickname) fields.nickname = nickname;

  if (isReg) {
    if (email) fields.email = email;
    fields.siteName = String(D.opt('site.name', '') || '老吕博客').slice(0, 60);
    fields.siteUrl = String(new URL(ORIGIN).host).slice(0, 120);
    fields.reason = '在博客注册的读者账号';
  }

  /* ★ 本地账号（2026-11-30）：独立站不把登录转给别的域名。
     校验 users 表的 bcrypt hash（与 accountd 同算法，历史密码不用重置），
     通过后签一张本地会话 cookie。 */
  if (AUTH_LOCAL) {
    const db = LA.db();
    let user = null;
    if (isReg) {
      const reg = LA.register(db, username, password, email, nickname);
      if (reg.err) return html(res, AUTH.pageWithError({ kind, back, build: BUILD, origin: ORIGIN }, reg.err, username), 400);
      user = db.prepare('SELECT * FROM users WHERE id=? LIMIT 1').get(reg.id);
    } else {
      user = LA.verify(db, username, password);
      if (!user) {
        /* 记一次失败（2026-12-11 登录限流）。这是 AUTH_LOCAL 站唯一的闸门：
           kangri/chake 这些站不经过 accountd，不在这里记就等于没有限流。 */
        LG.fail(gIn);
        return html(res, AUTH.pageWithError({ kind, back, build: BUILD, origin: ORIGIN }, '账号或密码不对。', username), 401);
      }
    }
    const token = LA.createSession(db, user, req.headers['user-agent'], clientIp(req));
    /* 成功即洗白：把 IP+账号 与 账号 两个桶清零（2026-12-11）。
       IP 桶故意不清 —— 同一台机器上别的账号可能仍在被撞。 */
    LG.succeed(gIn);
    /* 顺手更新最后登录信息（用户中心要用；失败不影响登录） */
    try {
      db.prepare('UPDATE users SET last_login_at=?,last_login_ip=?,updated_at=? WHERE id=?')
        .run(new Date().toISOString(), clientIp(req), new Date().toISOString(), Number(user.id));
    } catch (e) { /* ignore */ }
    /* ★ 注册即开通（2026-12-04 老吕第 1 条）：账号一建好就把刚查过的地址开出来，
       然后把**落地页换成那个博客的后台**，而不是回注册前那一页 ——
       他刚做的事是"开一个博客"，不是"注册一个账号来评论"。 */
    const claimLocal = isReg ? await claimBlogOnRegister({
      sub: wantSub, userId: Number(user.id) || 0,
      title: nickname || username, desc: '',
    }) : null;
    /* ★ `no-multitenant` 不进 fallback：那种站没有 /domains（404），
       而且"注册完回原页"是它一贯的行为 —— 这里必须退回 safeBack(back)。 */
    const to = claimLocal && claimLocal.ok ? claimLocal.admin
      : (claimLocal && claimLocal.code !== 'no-multitenant' ? claimLocal.fallback : safeBack(back, '/'));
    const heads = { Location: to, 'Cache-Control': 'no-store',
      'Set-Cookie': LA.cookieHeader(token, cookieDomain()) };
    res.writeHead(302, heads);
    return res.end();
  }
  const r = await AUTH.forward(kind, fields, ACCOUNTD, req.headers.cookie || '');
  if (!r.ok) {
    /* ★ 429 不重复记失败（2026-12-11）：accountd 已经按账号锁上了，
       我这边再记一次只会把解锁时间往后推，等于让被锁的人多等一会儿。
       401 才是"密码确实错了"，那才计入。 */
    if (r.status !== 429) LG.fail(gIn);
    return html(res,
      AUTH.pageWithError({ kind, back, build: BUILD, origin: ORIGIN }, r.err || (isReg ? '注册失败' : '登录失败'), username), 401);
  }
  LG.succeed(gIn);

  /* ★ 注册即开通（非本地账号，2026-12-04 老吕第 1 条）。
     ★★ 为什么在 forward 之后还要去账号中心查一次 id：
        注册接口只回 cookie，不回 user.id；而建博客必须写 blogs.user_id。
        账号刚刚建好，按用户名查一定查得到 —— 查不到就是账号中心没同步好，
        这时**不能挡注册**（人已经注册成功了），降级到"自己领地址"。</>
     ★ 顺序：先建博客、再发 302。反过来的话浏览器可能先带着旧地址跳到 /admin，
       那个子域还不存在 → 404，用户会以为注册失败。 */
  let to = safeBack(back, '/');
  if (isReg && wantSub) {
    let uid = 0;
    try {
      const u = await BH.lookupUser(username);
      uid = u && u.id ? Number(u.id) : 0;
    } catch (e) { uid = 0; }
    const claim = await claimBlogOnRegister({
      sub: wantSub, userId: uid, title: nickname || username, desc: '',
    });
    if (claim && claim.ok) to = claim.admin;
    /* 同本地分支：单博客站没有 /domains，留在 safeBack(back) */
    else if (claim && claim.code !== 'no-multitenant') to = claim.fallback;
  }

  const heads = { Location: to, 'Cache-Control': 'no-store' };
  if (r.setCookie.length) heads['Set-Cookie'] = r.setCookie;
  res.writeHead(302, heads);
  res.end();
}

/**
 * 注册流程里的「把地址开出来」（2026-12-04，老吕第 1 条）
 * ---------------------------------------------------------------------------
 * 老吕：「用户查询了二级域名可用，注册成功之后，默认就应该开通刚刚查询过的
 *         二级域名博客。」
 *
 * ★ 为什么不能让客户端说了算：
 *   表单里的 `sub` 是隐藏字段，改一下就成任意值。所以这里**完整重跑一遍**
 *   `SUB.check`（格式 + 系统词 + 品牌词 + 占用 + 一人一个），
 *   与 `/api/domains/check` 用的是同一个函数 —— 查得出可用的，这里必然过；
 *   查的时候可用、现在被抢了的，这里会返回 taken 而不是硬建。
 *
 * ★ 失败为什么不抛错、为什么不挡注册：
 *   人到这一步账号已经建好了（这是既成事实）。再弹个"注册失败"就是骗他 ——
 *   重填一遍账号名会发现"已被占用"。所以降级：带到 `/domains` 让他换一个名字，
 *   那句话是「名字刚好被占了」，不是「你注册失败了」。
 *
 * @returns {Promise<{ok:boolean, admin?:string, fallback?:string, code?:string}>}
 */
async function claimBlogOnRegister(o) {
  const sub = String((o && o.sub) || '').trim().toLowerCase();
  const uid = Number((o && o.userId) || 0);

  /* ★★ 先算 base，再决定"要不要去 /domains"（2026-12-04 对照验出来的）。
     教训：`/domains` 是**多租户专属页面**，没配 `BLOG_DOMAIN` 的站它返回 404。
     原来这里在 base 为空时也返回 fallback:'/domains'，于是 laolv.org / 学茶网
     这些单博客站**注册完直接掉进 404** —— 而注册是主路径，等于把六个站
     的注册全弄坏了。这类"只在多租户站成立"的跳转，必须用同一个开关兜住。 */
  const base = String(BH.baseDomain() || '');
  if (!base) return { ok: false, code: 'no-multitenant', fallback: '/' };
  if (!sub) return { ok: false, code: 'empty', fallback: '/domains' };

  const wantDomains = '/domains?sub=' + encodeURIComponent(sub);

  const SUB = require('./lib/subdomain');
  const chk = SUB.check(sub, {
    RESERVED: BH.RESERVED,
    blogBySub: BH.blogBySub,
    /* ★ 只认本人已开的博客：uid=0（查不到 id）时不传这个函数，
       否则「一人一个」这一条会因为 userId 缺失而静默失效。 */
    ...(uid ? { userId: uid, blogsOfUser: (id) => blogsOfUser(id) } : {}),
    kind: 'blog',       /* 注册时开的一定是博客 */
  });
  if (!chk.ok) {
    console.error('[register] 注册后未开通 ' + sub + '：' + chk.code + ' / ' + chk.msg);
    return { ok: false, code: chk.code, fallback: wantDomains + '&warn=' + encodeURIComponent(chk.msg || '这个地址现在开不了') };
  }

  const c = BH.createBlog({
    user_id: uid, subdomain: chk.sub || sub,
    title: String((o && o.title) || chk.sub || sub),
    desc: String((o && o.desc) || ''),
  });
  if (!c.ok || !c.row) {
    console.error('[register] 注册后开通失败 ' + sub + '：' + (c && c.err));
    return { ok: false, code: 'create-failed', fallback: wantDomains + '&warn=' + encodeURIComponent('开通没成功，再试一次') };
  }
  const host = String(c.row.subdomain || sub) + '.' + base;
  console.log('[register] 已开通 ' + host + '（user_id=' + uid + '）');
  return { ok: true, admin: 'https://' + host + '/admin' };
}

/** 某个账号已开的博客（注册时判「一人一个」用；与 /api/domains/check 同一口径） */
function blogsOfUser(uid) {
  /* ★ 2026-12-07 老吕第 4 条：去掉 `LIMIT 1`。
     一个人现在可以同时有博客 + 企业站，额度判据（lib/subdomain.js）要按形态
     分桶数，只取一行会让"已有企业站"这件事永远查不出来 ——
     于是能无限开同一个形态。 */
  try {
    const d = require('./lib/admin-db').open();
    return d.prepare("SELECT * FROM blogs WHERE user_id=? AND status='open' ORDER BY id").all(Number(uid) || 0);
  } catch (e) { return []; }
}


/* ══════════════════════════════════════════════════════════════════════════════
   后台入口闸门（2026-12-04，老吕第 3/4 条：博主也要有自己子域的 /admin）
   ------------------------------------------------------------------------------
   改造前：`if (me.role !== 'admin') return forbidden`。
   改造后有两种**视角**，返回对象不同，菜单和数据层都按它走：

     · `{ role:'admin' }`  —— 平台超管视角。主站（含 `BLOG_DOMAIN` 没配的单博客站）
                              以及**超管自己**在任何主机上都是这一档。
     · `{ role:'author' }` —— 租户博主视角。只在"当前主机确实是某个租户子域，
                              且这个博客的 `user_id` 就是登录账号"时给出。

   ★★★ 为什么"超管访问别人的子域"也算 superadmin：
     数据层（`admin-db.js` 的 `curBlog()`）已经按 `blogId()` 隔离了，
     所以他在 `wuyi.chake.org/admin` 看到的、能改的只有 wuyi 的内容 ——
     这时给他超管菜单是错的（「用户」「设置」「模块」改的是平台，不是这个博客）。
     所以反过来：**只有 `BH.current()` 为空（主站）时才给超管视角**，
     任何租户主机上（不管你是谁）一律 author 视角。
     一句话：后台菜单由**主机**决定，不由账号角色决定。

   ★★ 聚合站 `blog.chake.org` 没有后台：它的 `blogId()` 是 0，
     `curBlog()` 会回落成 1，等于在聚合页上拥有一份主站后台。
     所以 `isAgg()` 直接拒。

   ★ 单博客站（`BLOG_DOMAIN` 为空）行为**逐字节不变**：`current()` 恒为 null，
     非 admin 一律 forbidden，与改造前一致。
   ══════════════════════════════════════════════════════════════════════════════ */
function adminScope(me) {
  if (!me) return null;
  if (!String(BH.baseDomain() || '')) {
    return me.role === 'admin' ? { role: 'admin', blog: null } : null;
  }
  if (BH.isAgg()) return null;                       // 聚合页没有后台
  const blog = BH.current();
  if (!blog || !blog.id) {                           // 主站 / IP 直连：老规则
    return me.role === 'admin' ? { role: 'admin', blog: null } : null;
  }
  /* 到这儿就是租户子域。管理员账号也要**是**这个博客的主人才行 ——
     平台超管要管别人的博客，走主站后台的博客列表，不要从别人的子域进去。 */
  /* ★★ 企业站租户 = editor 视角（2026-12-07）
     ------------------------------------------------------------------
     企业站的菜单与后台页 minRole 是 `editor`（见 modules.js 的 corp.menu）。
     原来租户子域一律降 author，于是**企业站的主人进自己的后台看不到企业站**
     —— 菜单被 roleRank 过滤掉，`/admin/corp` 又被 AUTHOR_OK 拦成 403，
     两个入口同时关死，而页面本身 200、没有报错。

     为什么给 editor 而不是 admin：
       · 企业站要管产品/案例/招聘/留言/表单 —— 这些是 editor 的活；
       · 但 users / settings / modules 是**平台**的，他要了也不该给。
     ★ 菜单侧还有 KIND_MENU 白名单（只有 9 项），AUTHOR_OK 再放 /admin/corp，
       三处一起收口；任何一处单独放开都会把后台开太宽。 */
  const isCorpSite = String(blog.kind || '') === 'corp';
  const isOwner = Number(blog.user_id) && Number(blog.user_id) === Number(me.id);
  if (me.role === 'admin' || isOwner) {
    return { role: isCorpSite ? 'editor' : 'author', blog };
  }
  return null;
}

/**
 * author 视角能进的路径（服务端**真的**拦，不只是把菜单藏起来）。
 *
 * ★ 为什么藏菜单不够：菜单是 `<a>`，地址栏可以手打。
 *   `/admin/users` 打进地址栏就能看到全站账号列表 —— 那是数据泄露，
 *   不是"菜单少一项"。所以必须有一份白名单，且**默认拒绝**（不在白名单就是 403）。
 * ★ 为什么用白名单而不是"黑名单排掉用户/设置/模块"：
 *   以后新增一页（比如 /admin/shop），黑名单会**默认放行**，白名单默认拒绝。
 *   这类漏一个就出事的判断，默认值必须是"拒绝"。
 *   ★ 子路径要放（`/admin/posts/new`、`/admin/posts/12`）：博主必须能
 *     新建和改自己的文章，只放列表等于后台半残。带 `[\w-]+` 而不是 `\d+`
 *     是为了 `new`；归属由 admin-db 的 WHERE 兜（别人的 id 查出来是 null → 404）。
 */
/* ★ 2026-12-12 加 member（P2-2）：博主必须能给自己的文章设付费墙，
   否则这个功能只有站长能用 —— 而付费墙本来就是**给博主变现**的。 */
const AUTHOR_OK = /^\/admin(\/(posts|pages|media|cats|tags|comments|blog|member)(\/[\w-]+)?)?\/?$/;
/* ★ 企业站后台（2026-12-07）：`/admin/corp` 及其 20 个子页。
   ★ 只在**当前租户是企业站**时并进白名单 —— 不能直接加进 AUTHOR_OK：
      那会让茶博客的博主也能打开 `/admin/corp`（内容层有 blog_id 隔离，
      但页面会渲染出一个空企业站后台，看起来像"我的功能坏了"）。 */
const CORP_OK = /^\/admin\/corp(\/[\w-]+)?\/?$/;

function adminAllowed(scope, pathname) {
  if (!scope) return false;
  if (scope.role === 'admin') return true;
  if (CORP_OK.test(pathname)) {
    /* 只有企业站租户（scope.role 被上面提成 editor）才放行；
       茶博客的 author 仍被挡在外面。 */
    try {
      const b = require('./lib/blog-host').current();
      if (b && String(b.kind || '') === 'corp' && String(scope.role) === 'editor') return true;
    } catch (e) { /* 拿不到就按原规则 */ }
    return false;
  }
  return AUTHOR_OK.test(pathname);
}


/**
 * 把一个「页面视图对象」渲染成 HTML（2026-12-07）
 * ---------------------------------------------------------------------------
 * ★ 为什么要有这个函数：`html(res, body)` 的 body 必须是**字符串**，
 *   直接传 view 对象会炸在 `Buffer.from(undefined-ish, 'utf8')`，
 *   报的还是一句让人摸不着头脑的 "The first argument must be of type string"。
 *   价格页、订单页、七类落地页都要走同一套外壳，所以收口成一个入口。
 *
 * @param {object} view   {body,title,noSide,pageType,css,noindex,desc}
 * @param {object} o      {me,url,lang,canonical,index}
 */
function renderView(res, view, o) {
  if (!view) return text(res, 'not found', null, 404);
  const opt = o || {};
  const L = require('./lib/layout');
  return html(res, L.page({
    lang: opt.lang || 'zh',
    origin: ORIGIN,
    build: BUILD,
    theme: paletteFor(opt.me || null, opt.url),
    me: opt.me || null,
    loggedIn: !!(opt.me && opt.me.id),
    body: view.body,
    title: view.title,
    desc: view.desc || '',
    noSide: view.noSide,
    pageType: view.pageType,
    /* ★ index 显式给才允许收录：价格页要给（有人在搜索里找"茶客 价格"），
       订单页永远不给（里面有单号和支付信息）。 */
    noindex: opt.index ? false : true,
    canonical: opt.canonical || '',
    extraCss: view.css || '',
  }), 200);
}

/**
 * `/domains` —— 我的博客地址（2026-12-04 老吕第 2 条）
 * ---------------------------------------------------------------------------
 * 老吕：「登录之后要判断，如果没有开通博客，就提示可以开通博客。
 *        如果已经开通了博客，就应该有管理页面。」
 *
 * 三种请求，一段代码里分开：
 *   GET  /domains        没登录 → 踢去登录（back 指回来）；有博客 → 地址 + 进后台；没有 → 申领表单
 *   POST /domains/claim  申领。服务端重跑 SUB.check，不信表单
 *
 * ★ 和注册路径（claimBlogOnRegister）用的是同一个校验函数，但**不共用那个函数**：
 *   那个函数失败时要"降级到 /domains"（因为它不能挡注册），而这里失败就该
 *   留在本页把话说清楚。硬合并成一个会让两处都长出 if。
 */
async function handleDomains(req, res, url, route, lang) {
  const base = String(BH.baseDomain() || '');
  /* 多租户关掉的站（laolv.org 等）没有"我的博客"这回事，直接 404 ——
     不要打一个空页面让人以为功能坏了。 */
  if (!base) return text(res, 'not found', null, 404);

  const me = await session(req);
  if (!me) {
    /* ★ back 只带路径，不带 query：`?warn=` 是给人看的提示，
       登录回来再看一遍没有意义（而且 warn 里可能有别人的输入）。
       ★ 一个例外：`preset=corp` 必须留住（2026-12-07）。七类落地页
         （/chalou /chaguan …）的「免费开通企业站」全指到 /domains?preset=corp，
         登录回来把它丢了，人就落到默认的「茶博客」上 —— 想开企业站的，
         开出来一个博客。★ 只认白名单里这一个值，别的 query 一概不带。 */
    /* ★ 茶企主机上默认形态是 corp（2026-12-07）：在 company.chake.org 打开
       「开通站点」，默认给人一个「茶博客」是反直觉的 —— 他是在企业站的主机上。
       CO.isCompany 挂了也不能 500，包一层。 */
    let dfltCorp = false;
    try { dfltCorp = require('./lib/corp').isCompany(req); } catch (e) { dfltCorp = false; }
    const wantPreset = String(url.searchParams.get('preset') || (dfltCorp ? 'corp' : ''));
    const keepPreset = wantPreset === 'corp' ? '?preset=corp' : '';
    return redirect(res, '/login?back=' + encodeURIComponent('/domains' + keepPreset));
  }

  const act = String(route.act || '');

  if (req.method === 'POST') {
    if (act !== 'claim') return text(res, 'not found', null, 404);
    if (!sameOrigin(req)) return text(res, 'forbidden', null, 403);

    const f = await readForm(req, 16 * 1024);
    const sub = String(f.sub || '').trim().toLowerCase().slice(0, 40);
    /* ★ 站点形态（2026-12-07）：茶博客 or 企业站。
       只认这两个值，别的一律当茶博客 —— 表单 radio 被改坏时退回最保守的形态，
       而不是开出一个"既不是博客也不是企业站"的半成品。 */
    const preset = String(f.preset || 'blog').trim() === 'corp' ? 'corp' : 'blog';
    const SUB = require('./lib/subdomain');
    const uid = Number(me.id) || 0;
    const nick = String(me.nickname || me.username || '').trim().slice(0, 40);

    const backFail = (msg) => redirect(
      res, '/domains?sub=' + encodeURIComponent(sub)
        + '&preset=' + encodeURIComponent(preset)
        + '&warn=' + encodeURIComponent(msg || '这个地址现在开不了'), 303);

    /* ★ 完整重跑：格式 + 系统词 + 品牌词 + 占用 + 一人一个。
       前端有 pattern，但 pattern 只能挡住正常用户的手误，挡不住 curl。 */
    const chk = SUB.check(sub, {
      RESERVED: BH.RESERVED,
      blogBySub: BH.blogBySub,
      ...(uid ? { userId: uid, blogsOfUser, domain: base } : {}),
      kind: preset,       /* ★ 按要开的形态算额度：博客和企业站各 1 个 */
    });
    if (!chk.ok) return backFail(chk.msg);

    const c = BH.createBlog({
      user_id: uid,
      subdomain: chk.sub || sub,
      title: nick || chk.sub || sub,
      desc: '',
      kind: preset,
    });
    if (!c.ok || !c.row) {
      console.error('[domains] 开通失败 ' + sub + '：' + (c && c.err));
      return backFail('开通没成功，再试一次');
    }
    /* ★ createBlog 是幂等的：地址已存在就返回原行。上面 check 已经排除了
       "已有人用"，但两个请求同时提交仍可能落到这里 —— 返回的那一行可能是
       **别人的**。这时绝不能把他送进别人的后台，只能让他换个名字。
       （这类竞态窗口很小，但后果是"进到别人后台"，不值得赌。） */
    if (c.existed && Number(c.row.user_id) !== uid) {
      console.error('[domains] 竞态：' + sub + ' 已被 user_id=' + c.row.user_id + ' 占用');
      return backFail(sub + ' 刚刚被别人占用了，换一个');
    }
    /* 之前被别人开过又空出来的（user_id=0，比如人工预建）：认领过来，
       否则他"开通成功"了却永远在 /domains 里看到表单（blogOfUser 按 user_id 查）。 */
    if (Number(c.row.user_id) !== uid) {
      try {
        require('./lib/admin-db').open()
          .prepare('UPDATE blogs SET user_id=?, title=? WHERE id=?')
          .run(uid, nick || c.row.subdomain, Number(c.row.id));
      } catch (e) {
        console.error('[domains] 认领已有博客失败 id=' + c.row.id + '：' + e.message);
      }
    }

    const host = String(c.row.subdomain || sub);

    /* ★ 企业站开通后必须播种（2026-12-07）：四张默认表单 + 全局 corp.* 配置初值。
       不播种的话，客户一进后台看到的是"表单 0 张、品牌名空"——
       他第一反应是"这个功能坏了"，而不是"还没填"。
       ★ 播种失败不能让开通失败：站已经建出来了，表单缺了可以补。
       ★ 只在**新建**时播（c.existed 为真说明是老站被认领，别覆盖他的表单）。 */
    if (preset === 'corp' && !c.existed) {
      try {
        const r = require('./lib/corp').seedTenant(Number(c.row.id) || 0);
        console.log('[domains] 企业站播种 id=' + c.row.id + ' →', JSON.stringify(r));
      } catch (e) {
        console.error('[domains] 企业站播种失败 id=' + c.row.id + '：' + (e && e.message));
      }
    }

    console.log('[domains] 已开通 ' + host + '.' + base + '（' + preset + '，user_id=' + uid + '）');
    /* 后台在**另一个主机**上，所以必须是绝对地址 —— 相对 `/admin`
       会指回 chake.org 的主站后台。 */
    return redirect(res, 'https://' + host + '.' + base + '/admin', 303);
  }

  if (req.method !== 'GET' && req.method !== 'HEAD') return text(res, 'method not allowed', null, 405);

  const DM = require('./lib/domains-page');
  const view = DM.page({
    lang, me,
    blog: BH.blogOfUser(me.id),
    blogs: blogsOfUser(me.id),        /* ★ 2026-12-07：一个账号可以有博客+企业站两个站 */
    base,
    sub: url.searchParams.get('sub'),
    warn: url.searchParams.get('warn'),
    /* 失败回跳时把上次选的形态带回来，不用重选一遍。
       ★ 茶企主机（company.chake.org）默认就选「企业站」—— 那儿没有"写博客"的语境。 */
    kind: url.searchParams.get('preset') || (function () {
      try { return require('./lib/corp').isCompany(req) ? 'corp' : ''; } catch (e) { return ''; }
    })(),
    /* ★ 我的订单（2026-12-07）：ordersList 早就写好了，一直没人调用。
       读失败就当没有订单 —— 地址页不能因为订单表报错而打不开。 */
    orders: (function () {
      try { return require('./lib/billing').ofUser(me.id, 20); } catch (e) { return []; }
    })(),
  });
  if (!view) return text(res, 'not found', null, 404);

  return html(res, L.page({
    lang, origin: ORIGIN, build: BUILD, theme: paletteFor(me, url),
    me, loggedIn: true,
    body: view.body,
    title: view.title,
    noSide: view.noSide,
    pageType: view.pageType,
    noindex: true,
    canonical: ORIGIN + '/domains',
    extraCss: view.css,
  }), 200);
}



function clientIp(req) {
  const xff = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim();
  if (xff) return xff;
  return String(req.socket && req.socket.remoteAddress || '').replace(/^::ffff:/, '');
}

function ipHash(req) {
  const ip = clientIp(req);
  if (!ip) return '';
  return crypto.createHash('sha256')
    .update(ip + '|' + (process.env.SALT || 'blogsrv-vote'))
    .digest('hex').slice(0, 24);
}

function sameOrigin(req) {
  const host = String(req.headers.host || '').toLowerCase();
  const pick = h => {
    const v = req.headers[h];
    if (!v) return null;
    try { return new URL(v).host.toLowerCase(); } catch (e) { return null; }
  };
  const o = pick('origin');
  if (o) return o === host;
  const r = pick('referer');
  return r ? r === host : false;
}

/* ============================================================================
   邮件订阅 / 退订（2026-12-12，P1-7）
   ----------------------------------------------------------------------------
   三条地址，一个入口：
     /subscribe            GET 表单、POST 提交（PRG 303 跳回）
     /subscribe/confirm    GET 确认信里的落点
     /unsubscribe          GET 退订（打开即生效，见 lib/subscribe.js 决定 2）

   ★ 全流程**不用 JS**。这三页都是从邮件客户端里点开的 ——
     内置浏览器、安全网关的链接预取、纯文本阅读器，都不保证跑脚本。
     "点开一片空白"会让订户认为这个站在钓鱼，比不订阅严重。
   ★ 全部 noindex：一人一次的凭证页，收录进搜索只会出现一堆"已退订"。
   ========================================================================== */
async function handleSubscribe(req, res, url, route, lang) {
  const SUB = require('./lib/subscribe');
  const SV = require('./lib/subscribe-views');

  /* ★★ 2026-12-11 老吕「3，开发过程中舍弃的页面和功能都删除」
     ------------------------------------------------------------------
     实测生产：**没有配置 SMTP**（启动日志一直在打「邮件订阅功能不启用」），
     但 `/subscribe` 返回 200，页面里明明白白有
     `<form method="post" action="/subscribe">` 和邮箱输入框。
     访客填了邮箱、提交、看到"订阅成功"，然后**永远收不到任何邮件**。
     这比"没有这个功能"更糟：它拿走了用户的一个真实邮箱，还骗他说订上了。

     ★ lib/subscribe.js:37 早就写下了约定：
       「没配 SMTP 时 enabled() 为 false —— 调用方必须让功能整体不出现」。
       约定写了，调用方没执行 —— 按铁律「判据没闸门执行 = 没写」，
       这条约定在线上等于不存在。现在补上执行点。

     ★ 为什么判据放在**这里**而不是视图里：
       视图只管长什么样。放视图里，POST 端点还活着 ——
       表单被人手工 POST 照样入库，一样是骗。判断必须落在路由入口，
       GET 与 POST 走同一个出口，才不会出现"页面没了、接口还在"的半死状态。

     ★ 退订（/unsubscribe）**不拦**：让人能退订是义务，而且将来重新开 SMTP 时，
       历史订阅者手里那封旧信里的退订链接必须还能用。所以判断放在退订分支之后。 */
  const bid = require('./lib/blog-host').blogId();
  const token = url.searchParams.get('t') || '';

  if (route.kind === 'unsubscribe') {
    return renderView(res, SV.unsubPage({ token }), { lang, url });
  }
  if (route.act === 'confirm') {
    return renderView(res, SV.confirmPage({ token }), { lang, url });
  }

  if (!SUB.enabled()) return text(res, 'not found', null, 404);

  if (req.method === 'POST') {
    const f = await readForm(req);
    let r;
    try {
      r = await SUB.subscribe(bid, String(f.email || '').trim(), {
        name: String(f.name || '').trim(),
        ip: ipHash(req),
        base: ORIGIN,
      });
    } catch (e) {
      /* 订阅失败不能变成 500：用户看到错误页只会以为整站坏了，
         而这里真实的结果最多是"没订上"。 */
      console.error('[subscribe] 提交失败：', e && e.message);
      r = { ok: false, state: 'err' };
    }

    /* ★ PRG（Post-Redirect-Get）：提交完 303 跳回 GET 页面。
       不跳的话按 F5 会重发表单，而"重发"在这里的语义是
       "再插一条记录 / 再发一封确认信" —— 刷新三次就是三封信。 */
    let back = String(f.back || '').trim();
    /* ★ back 只认**站内绝对路径**。这是全站唯一一处把表单值拼进 Location 的地方，
       放任 `back=https://evil.com` 就是一个开放跳转 —— 钓鱼最爱的那种：
       链接域名是我们自己的，落地页却是别人的登录框。 */
    if (!back || back.charAt(0) !== '/' || back.startsWith('//')) {
      back = require('./lib/route').prefix(lang) + '/subscribe';
    }
    const sep = back.includes('?') ? '&' : '?';
    return redirect(res, back + sep + 'sub=' + encodeURIComponent(r.state || 'err'), 303);
  }

  if (req.method !== 'GET') return text(res, 'method not allowed', null, 405);
  return renderView(res, SV.page({
    done: url.searchParams.get('sub') || '',
    blogName: String(D.opt('blog.name', '') || ''),
  }), { lang, url });
}

/* ============================================================================
   企业站后台操作（2026-12-02）
   ----------------------------------------------------------------------------
   四类动作都走这一个入口，靠隐藏字段 `op` 分派：
     block   —— 首页区块 上移/下移/显示隐藏/添加
     msg     —— 留言 标记已联系/未处理/删除
     form    —— 表单设置（名称、字段、提示语、启停）
     profile —— 企业信息（一堆 corp.* 键）
   ★ 全部 sameOrigin + 角色校验在上面的调用处做完了，这里只做业务。
   ========================================================================== */
async function handleCorpDo(req, res, me) {
  const f = await readForm(req, 65536);
  const op = String(f.op || '').trim();
  const C = require('./lib/corp');
  const AUDIT = (() => { try { return require('./lib/audit'); } catch (e) { return null; } })();
  /* 保存后回到**自己那张卡**（2026-12-02）：设置页有六组，整页重载后
     客户得自己滚回去找刚才改的那一项。带 group 就精确落位。
     ★ 2026-12-02 后台重规划后地址是真实路径（/admin/corp/home 等），不再是 `?tab=`。 */
  const BACK_OF = {
    msg: '/admin/corp/messages', form: '/admin/corp/forms', profile: '/admin/corp/settings',
    theme: '/admin/corp/theme', block: '/admin/corp/home', item: '/admin/corp/products',
  };
  const back = BACK_OF[op] || '/admin/corp/home';
  /* ★ 拼查询参数只有一个入口（2026-12-02）
     原来各处把 `&err=` / `&saved=1` 直接拼在 back 后面，而 back 是**没有 ? 的纯路径** ——
     拼出来是 `/admin/corp/theme&err=没有这个主题`，`&err` 落在路径里，
     页面拿不到错误提示，客户看到的是"点了没反应、也没报错"。
     一个函数管住它，以后再不会有一处漏写。 */
  const jump = (path, params) => {
    const sp = new URLSearchParams(params || {});
    const qs = sp.toString();
    return path + (qs ? (path.includes('?') ? '&' : '?') + qs : '');
  };

  try {
    /* ── 商店：设置 / 库存 / 订单 / 支付（2026-12-03 · B5 B6）────────── */
    if (op.startsWith('shop-') || op.startsWith('stock-') || op.startsWith('order-') || op.startsWith('pay-') || op.startsWith('coupon-')) {
      const S = require('./lib/shop');
      const ADB = require('./lib/admin-db');
      const S2 = require('./lib/shop-views');

      if (op === 'shop-save') {
        ADB.setOption('shop.on', String(f.on || '') === '1' ? '1' : '0');
        ADB.setOption('shop.ship_fee', String(S.yuanToFen(f.ship_fee) || 0));
        ADB.setOption('shop.free_ship_over', String(S.yuanToFen(f.free_ship_over) || 0));
        return redirect(res, '/admin/corp/shop?saved=1', 303);
      }
      if (op === 'stock-set') {
        const cid = Number(f.cid) || 0;
        const v = String(f.stock || '').trim();
        if (!cid) return redirect(res, '/admin/corp/stock?err=' + encodeURIComponent('没有指定商品'), 303);
        if (!v) {
          /* 留空 = 不限库存：删掉库存行 */
          try { ADB.open().prepare('DELETE FROM product_stock WHERE content_id=?').run(cid); } catch (e) { /* 无表 */ }
        } else {
          S.setStock(cid, Number(v));
        }
        return redirect(res, '/admin/corp/stock?saved=1', 303);
      }
      if (op === 'order-ship') {
        const id = Number(f.id) || 0;
        const r = S.setStatus(id, 'shipped', { ship_company: f.company, ship_no: f.no });
        if (!r.ok) return redirect(res, '/admin/corp/orders?err=' + encodeURIComponent(r.err || '发货失败'), 303);
        return redirect(res, '/admin/corp/orders?msg=' + encodeURIComponent('已标记发货'), 303);
      }
      if (op === 'order-refund' || op === 'order-refund-done') {
        const SC = require('./lib/shop-coupon');
        const id = Number(f.id) || 0;
        if (op === 'order-refund') {
          const amt = S.yuanToFen(f.amount);
          const r = SC.applyRefund(id, amt, f.reason || '', me && me.id);
          if (!r.ok) return redirect(res, '/admin/corp/orders?err=' + encodeURIComponent(r.err), 303);
          return redirect(res, '/admin/corp/orders?msg=' + encodeURIComponent(
            '已申请退 ¥' + S.fenToYuan(r.amount) + '，等渠道退成功后再点「确认已退」'), 303);
        }
        const r = SC.settleRefund(id, f.channel_refund_no || '', '');
        if (!r.ok) return redirect(res, '/admin/corp/orders?err=' + encodeURIComponent(r.err), 303);
        return redirect(res, '/admin/corp/orders?msg=' + encodeURIComponent(
          '已确认退款 ¥' + S.fenToYuan(r.amount) + (r.full ? '（已全额退完）' : '（部分退款）')), 303);
      }

      if (op === 'order-status') {
        const id = Number(f.id) || 0;
        const to = String(f.to || '');
        const r = S.setStatus(id, to);
        if (!r.ok) return redirect(res, '/admin/corp/orders?err=' + encodeURIComponent(r.err || '改状态失败'), 303);
        return redirect(res, '/admin/corp/orders?msg=' + encodeURIComponent('状态已改'), 303);
      }
      if (op === 'coupon-save') {
        const SC = require('./lib/shop-coupon');
        const r = SC.saveCoupon({
          code: f.code, kind: f.kind, value: f.value,
          min_amount: f.min_amount, total: f.total, per_user: f.per_user,
          scope: f.scope || 'all', starts_at: f.starts_at, ends_at: f.ends_at,
          enabled: String(f.enabled || '') === '1',
        });
        if (!r.ok) return redirect(res, '/admin/corp/coupons?err=' + encodeURIComponent(r.err), 303);
        return redirect(res, '/admin/corp/coupons?msg=' + encodeURIComponent('优惠码已保存'), 303);
      }
      if (op === 'coupon-del') {
        require('./lib/shop-coupon').delCoupon(f.id);
        return redirect(res, '/admin/corp/coupons?msg=' + encodeURIComponent('已删除'), 303);
      }

      if (op === 'pay-save') {
        const PAY = require('./lib/pay');
        const ch = String(f.channel || '');
        const vals = { on: String(f.on || '') === '1' };
        const m = PAY.load().find(x => x.key === ch);
        for (const fd of ((m && m.fields) || [])) {
          const v = f['f_' + fd.k];
          if (v !== undefined) vals[fd.k] = String(v).slice(0, 4000);
        }
        const r = PAY.saveCfg(ch, vals);
        if (!r.ok) return redirect(res, '/admin/corp/pay?err=' + encodeURIComponent(r.err || '保存失败'), 303);
        /* 保存后立刻回读状态：让客户马上看到"还缺什么" */
        const st = PAY.status(ch);
        const msg = st.ok ? (vals.on ? '已保存，结账页会显示这个方式' : '已保存（未启用）')
          : '已保存，但还缺：' + (st.miss || []).join('、');
        return redirect(res, '/admin/corp/pay?msg=' + encodeURIComponent(msg), 303);
      }
    }

    /* ── 导航增删排序（2026-12-03 · B4）────────────────────────────────
       ★ 全部回 /admin/corp/nav：四个动作都在同一页，客户不用来回跳。 */
    if (op.startsWith('nav-')) {
      const NAV = require('./lib/nav');
      const backNav = '/admin/corp/nav';
      if (op === 'nav-seed') {
        const CV = require('./lib/corp-views').api({ lang: 'zh' });
        const r = NAV.seedFromDefault({
          product: CV.o('label_product', '茶品'),
          showJob: CV.o('show_job', '0'), showDownload: CV.o('show_download', '0'),
          job: CV.o('label_job', '招聘'), download: CV.o('label_download', '下载'),
        });
        if (!r.ok) return redirect(res, jump(backNav, { err: r.err || '保存失败' }), 303);
        return redirect(res, jump(backNav, { msg: '已保存为你的导航，现在可以增删了' }), 303);
      }
      if (op === 'nav-add') {
        const label = String(f.label || '').trim();
        const chk = NAV.checkHref(f.href, String(f.external || '') === '1');
        if (!label) return redirect(res, jump(backNav, { err: '名字不能空' }), 303);
        if (!chk.ok) return redirect(res, jump(backNav, { err: chk.err }), 303);
        const r = NAV.add('corp:main', { label, href: chk.href, external: chk.external, on: 1, k: 'n' + Date.now() });
        if (!r.ok) return redirect(res, jump(backNav, { err: r.err || '添加失败' }), 303);
        return redirect(res, jump(backNav, { msg: '已加进导航' }), 303);
      }
      if (op === 'nav-del') {
        NAV.remove('corp:main', f.id);
        return redirect(res, jump(backNav, { msg: '已删除' }), 303);
      }
      if (op === 'nav-move') {
        NAV.move('corp:main', f.id, String(f.dir || 'up'));
        return redirect(res, backNav, 303);
      }
    }

    if (op === 'block') {
      const k = String(f.k || '').trim();
      const act = String(f.do || '').trim();
      let arr = C.blocks().slice();
      const i = arr.findIndex(x => x.k === k);
      if (act === 'up' && i > 0) { const t = arr[i - 1]; arr[i - 1] = arr[i]; arr[i] = t; }
      else if (act === 'down' && i >= 0 && i < arr.length - 1) { const t = arr[i + 1]; arr[i + 1] = arr[i]; arr[i] = t; }
      else if (act === 'toggle' && i >= 0) { arr[i] = { k, on: arr[i].on ? 0 : 1 }; }
      else if (act === 'add' && i < 0) { arr.push({ k, on: 1 }); }
      C.saveBlocks(arr);
      if (AUDIT) AUDIT.log({ me, action: 'corp.block', target: k, detail: act });
      /* 回首页并定位到刚动过的那一块（2026-12-02）：九块都在一页上，
         上移/隐藏完不定位的话，客户得自己往下滚找刚才动过哪一块。
         `saved=<块名>` 还能让那一块的「改这段文字」保持展开。 */
      return redirect(res, jump(back, { saved: k }) + (k ? '#b-' + encodeURIComponent(k) : ''), 303);
    }

    if (op === 'msg') {
      const id = Number(f.id) || 0;
      if (String(f.del || '') === '1') C.markMessage(id, { delete: true });
      else C.markMessage(id, { handled: String(f.handled || '') === '1' });
      return redirect(res, back, 303);
    }

    if (op === 'form') {
      const key = String(f.key || '').trim();
      const lines = String(f.fields || '').split('\n').map(x => x.trim()).filter(Boolean);
      /* ★ 解析一行 `字段名: 标签: 类型=选项1|选项2 *`。
         踩过的坑：`*` 写在类型后面时，若先按冒号切再判断 required，
         type 会变成 `tel *` → 不在白名单里 → 静默退回 text，
         而且 required 也判不出来（因为它在 type 上、不在 label 上）。
         所以先摘掉行尾的 `*`，再切分。

         ★★ 2026-12-02 补 select 的选项与 file 类型：
         原来 type 白名单只有 text/tel/textarea/select，且**不解析 opts** ——
         客户在后台点一次"保存"，表单里所有自定义下拉选项（应聘岗位、月用量…）
         全丢成空下拉，还看不出哪里错了。
         现在写法是 `job: 应聘岗位: select=初制所主管|门店茶艺师|学徒 *`；
         没写 `=选项` 的 select **沿用库里原来的选项**（只改标签时不能把选项洗掉）。 */
      const OLD = (() => {
        try {
          const cur = C.form(key);
          const m = {};
          for (const x of (cur && cur.fields) || []) m[x.k] = x;
          return m;
        } catch (e) { return {}; }
      })();

      const fields = lines.map(ln => {
        const req = /\*\s*$/.test(ln) ? 1 : 0;
        const body = ln.replace(/\s*\*\s*$/, '');
        const parts = body.split(/[:：]/).map(x => String(x || '').trim());
        const k = String(parts[0] || '').replace(/[^\w]/g, '') || 'field';
        const label = parts[1] || k;
        /* 类型段可能是 `select=a|b|c`，把 `=` 之后的部分摘出来当选项 */
        const raw = parts.slice(2).join(':') || 'text';
        const eq = raw.indexOf('=');
        const typeName = (eq >= 0 ? raw.slice(0, eq) : raw).trim().toLowerCase();
        const optStr = eq >= 0 ? raw.slice(eq + 1) : '';
        const TYPES_OK = ['text', 'tel', 'textarea', 'select', 'file', 'check', 'email'];
        const type = TYPES_OK.includes(typeName) ? typeName : 'text';
        const prev = OLD[k] || {};
        let opts = optStr ? optStr.split(/[|｜]/).map(x => x.trim()).filter(Boolean) : null;
        if (!opts && (type === 'select' || type === 'check')) {
          /* 没写选项就沿用旧的；旧的也没有 → 留空数组（后台会提示去填） */
          opts = Array.isArray(prev.opts) ? prev.opts : [];
        }
        const out = { k, label: label || k, type, required: req };
        if (opts) out.opts = opts;
        /* 提示语与占位符不在这个文本格式里表达，但改动时不能把库里已有的洗掉 */
        if (prev.ph) out.ph = prev.ph;
        if (prev.hint) out.hint = prev.hint;
        return out;
      }).filter(x => x.k);
      C.saveForm(key, {
        name: String(f.name || key).slice(0, 60),
        fields, enabled: String(f.enabled || '') === '1',
        success_msg: String(f.success_msg || '').slice(0, 200),
      });
      /* 表单页一张卡一个表单，回跳时定位到刚存的那张（2026-12-02） */
      return redirect(res, jump(back, { saved: key }) + (key ? '#f-' + encodeURIComponent(key) : ''), 303);
    }

    /* 单条内容操作：上架 / 下架 / 移入回收站 / 恢复 / 彻底删除 / 置顶（2026-12-02）
       ------------------------------------------------------------------
       老吕要的是"像博客一样容易管理"：客户在列表上就该能下架一条产品、
       删掉一条过期的招聘，而不是点进编辑器改状态再保存一次。
       ★ 删除先落在 status='trash'（可恢复），彻底删是第二个动作 —— 误点一次不至于丢内容。 */
    if (op === 'item') {
      const id = Number(f.id) || 0;
      const act = String(f.act || '').trim();
      const A2 = require('./lib/admin-db');
      /* 回跳地址只认三件事（2026-12-02）：
         ① 必须是企业站后台自己的相对路径（防开放重定向）
         ② 只允许 ASCII 可见字符（防 Location 头报 Invalid character）
            —— 客户搜中文后点"下架"，back 里是 `%E8%8C%B6`（已编码）就没事；
               万一上游塞进来未编码的中文，直接丢弃回列表，不能让整次操作变 500
         ③ 不带 #（锚点由服务端重新拼，带了会拼出两个 #） */
      const rawBack = String(f.back || '');
      const backOk = /^\/admin\/corp(\/[a-z]+)?(\?[!-~]*)?$/.test(rawBack);
      const to = backOk ? rawBack : back;
      if (!id) return redirect(res, jump(to, { err: '缺少条目' }), 303);
      if (act === 'publish') A2.setStatus(id, 'publish');
      else if (act === 'draft') A2.setStatus(id, 'draft');
      else if (act === 'trash') A2.setStatus(id, 'trash');
      else if (act === 'restore') A2.setStatus(id, 'draft');
      else if (act === 'purge') A2.deleteContent(id);
      else if (act === 'feature') {
        const cur = A2.getContent(id);
        A2.updateContent(id, { featured: cur && cur.featured ? 0 : 1 });
      } else return redirect(res, jump(to, { err: '不认识的操作' }), 303);
      require('./lib/db').reload();
      if (AUDIT) AUDIT.log({ me, action: 'corp.item', detail: act + ' #' + id });
      /* 回到客户刚才那一屏（带筛选与页码），不要每次操作都跳回第一页 */
      return redirect(res, jump(to, { saved: 1 }), 303);
    }

    /* 主题切换（2026-12-02）：只认注册表里的 key，写别的等于把企业站锁死在一个
       不存在的目录上（themeCss 会返回空 → 整站无样式）。 */
    if (op === 'theme') {
      const CT = require('./lib/corp-theme');
      const want = String(f.key || '').trim().toLowerCase();
      if (!CT.THEMES.some(t => t.key === want)) {
        return redirect(res, jump(back, { err: '没有这个主题' }), 303);
      }
      require('./lib/admin-db').setOption('corp.theme', want);
      CT.bust();
      require('./lib/db').reload();
      if (AUDIT) AUDIT.log({ me, action: 'corp.theme', detail: want });
      return redirect(res, jump(back, { saved: 1 }), 303);
    }

    if (op === 'profile') {
      const A2 = require('./lib/admin-db');
      /* ★★ 白名单从字段注册表派生（2026-12-02）
         原来这里写死 26 个键，而后台已经暴露了七十多项 —— 客户改了首页标题、
         改了电话、改了栏目名，提交后 redirect 回来还带着 `&saved=1`，
         但值根本没写库。这是最难查的一类：「保存成功、页面没变」。
         现在唯一真源是 lib/corp-fields.js，加一项就自动可存。 */
      const ALLOW = new Set(Object.keys(require('./lib/corp-fields').FIELDS));
      let n = 0;
      for (const [k, v] of Object.entries(f)) {
        if (!ALLOW.has(k)) continue;
        /* 8000 字上限：品牌故事这类段落能到两三千字，2000 会被静默截断 */
        A2.setOption('corp.' + k, String(v == null ? '' : v).slice(0, 8000));
        n++;
      }
      /* 一个都没认出来 = 前端字段名和注册表脱节，要能看见，不能假装成功 */
      if (!n) return redirect(res, jump(back, { err: '没有可保存的字段（表单与字段表不一致）' }), 303);
      require('./lib/db').reload();
      if (AUDIT) AUDIT.log({ me, action: 'corp.profile', detail: n + ' keys' });
      const g = String(f.group || '').trim();
      /* ★ 保存后回**这个字段所属的那一页**（2026-12-02 重规划）
         原来六组都在 `?tab=settings` 一页上，所以固定跳 setting 就对了。
         现在组被拆到三页 + 首页按区块拆开：home 组的 group 是区块名（hero/stats/…），
         不能拿 group 当页面名 —— 否则保存首屏文案会跳到不存在的 /admin/corp/hero。
         ⇒ 映射只认"组 → 页"，认不出的（也就是区块）一律回首页并定位到那块。 */
      const GPAGE = {
        basic: '/admin/corp/settings',
        contact: '/admin/corp/contact', loc: '/admin/corp/contact',
        seo: '/admin/corp/seo',
        nav: '/admin/corp/nav',
        job: '/admin/corp/more', download: '/admin/corp/more',
        doc: '/admin/corp/docs',
        /* 「主题演示」那组不是独立页，它就长在「主题」页上（2026-12-04） */
        demo: '/admin/corp/theme',
      };
      const pagePath = GPAGE[g] || '/admin/corp/home';
      /* 区块用 `#b-<k>` 回到那一块；组用 `#g-<k>` 回到那张卡 */
      const anchor = GPAGE[g] ? '#g-' + encodeURIComponent(g) : (g ? '#b-' + encodeURIComponent(g) : '');
      return redirect(res, pagePath + '?saved=' + encodeURIComponent(g) + anchor, 303);
    }

    return redirect(res, jump(back, { err: '不认识的操作' }), 303);
  } catch (e) {
    console.error('[blogsrv] corp do', op, e && e.message);
    return redirect(res, jump(back, { err: e.message || '操作失败' }), 303);
  }
}

async function handleBbsDo(req, res) {
  if (!sameOrigin(req)) return text(res, 'forbidden', null, 403);
  const me = await session(req);
  if (!me) return redirect(res, '/login?back=' + encodeURIComponent('/admin/bbs'));
  if (me.role !== 'admin') return text(res, 'forbidden', null, 403);

  const f = await readForm(req, 4096);
  const TABS = ['overview', 'cats', 'topics', 'users', 'reports', 'review', 'bans', 'settings'];
  const tab = TABS.includes(f.tab) ? f.tab : 'overview';
  const by = me.nickname || me.username || '';
  const op = String(f.op || '');
  const id = Number(f.id) || 0;

  const keep = ['q', 'state', 'catId', 'page'].filter(k => f[k])
    .map(k => k + '=' + encodeURIComponent(f[k])).join('&');
  const back = q => '/admin/bbs?tab=' + tab + (keep ? '&' + keep : '') + '&' + q;
  const AUDIT = require('./lib/audit');
  const done = msg => {
    BBS.bust();
    AUDIT.log({ me, ip: clientIp(req), action: 'bbs.' + op, target: 'id=' + id + (f.user ? ' user=' + f.user : ''), detail: msg });
    return redirect(res, back('msg=' + encodeURIComponent(msg)));
  };
  const fail = msg => {
    BBS.bust();
    AUDIT.log({ me, ip: clientIp(req), action: 'bbs.' + op, target: 'id=' + id, detail: '失败：' + msg });
    return redirect(res, back('err=' + encodeURIComponent(msg)));
  };

  try {
    switch (op) {
      case 'report_handle': {
        /* ★ P0-6 四态：pick=接单（pending→wip，只改归属）、resolve=办结（不改内容）。
           原来只有 delete/lock/ignore 三档，后台看不到"谁在处理"，两个人会撞单。 */
        const act = ['delete', 'lock', 'ignore', 'pick', 'resolve'].includes(f.act) ? f.act : '';
        if (!act) return fail('不认识的处理方式。');
        const r = await BBS.handleReport(id, act, by);
        if (!r.ok) return fail(r.err || '处理失败。');
        return done({
          delete: '已删除并结掉这条举报。',
          lock: '已锁定主题并结掉这条举报。',
          ignore: '已忽略这条举报。',
          pick: '已接单，别人再点会看到是你接的。',
          resolve: '已了结，内容保持原样。',
        }[act]);
      }
      /* P0-7：已删回复的恢复入口。主题的删/恢复走 topic_act，楼层走这个。 */
      case 'post_act': {
        const act = String(f.act || '');
        if (!['delete', 'restore'].includes(act)) return fail('不认识的操作。');
        const r = await BBS.postAct(id, act, by);
        if (!r.ok) return fail(r.err || '操作失败。');
        return done(act === 'restore' ? '已恢复这一楼。' : '已删除这一楼。');
      }
      case 'topic_act': {
        const act = String(f.act || '');
        const r = await BBS.topicAct(id, act, { catId: Number(f.catId) || 0 }, by);
        if (!r.ok) return fail(r.err || '操作失败。');
        const M = {
          approve: '已通过，帖子现在所有人可见。',
          reject: '已驳回，帖子已删除。',
          pin: '已置顶。', unpin: '已取消置顶。',
          lock: '已锁定，没人能再回复。', unlock: '已解除锁定。',
          digest: '已加精。', undigest: '已取消精华。',
          delete: '已删除主题。', restore: '已恢复主题。',
          move: '已移动到新分类。',
        };
        return done(M[act] || '已完成。');
      }
      case 'ban': {
        const user = String(f.user || '').trim();
        if (!user) return fail('要禁言谁？账号名没填。');
        if (user.toLowerCase() === String(me.username || '').toLowerCase()) {
          return fail('不能禁言自己。');
        }
        const hours = Math.max(0, Number(f.hours) || 0);
        const r = await BBS.ban(user, hours, String(f.reason || '').slice(0, 300), by);
        if (!r.ok) return fail(r.err || '禁言失败。');
        return done(`已禁言 ${user}（${hours ? hours + ' 小时' : '永久'}）。`);
      }
      case 'unban': {
        const user = String(f.user || '').trim();
        if (!user) return fail('没指定要解禁谁。');
        const r = await BBS.unban(user, by);
        if (!r.ok) return fail(r.err || '解禁失败。');
        return done(`已解除 ${user} 的禁言。`);
      }
      case 'review_first': {
        const n = Math.max(0, Math.min(50, Number(f.n) || 0));
        const r = await BBS.setReview(n, by);
        if (!r.ok) return fail(r.err || '保存失败。');
        return done(n ? `已保存：新人前 ${n} 个主题先审后发。` : '已关闭新人审核。');
      }

      case 'bbs_settings': {
        const n = Math.max(0, Math.min(50, Number(f.reviewFirst) || 0));
        const r = await BBS.setReview(n, by);
        if (!r.ok) return fail(r.err || '保存失败。');
        return done(n ? `已保存：新人前 ${n} 个主题先审后发。` : '已关闭新人审核。');
      }

      /* 邮件通知的三个站点开关（2026-11-25）。
       * ★ 未勾选的 checkbox 不会出现在表单里 —— 所以"字段缺席 = 关"。
       *   这里用 `f.x ? 1 : 0`，不能写成 `f.x || 1`（那样永远关不掉）。
       * ★ 但要注意与 bbs_settings 的区别：那一个表单只有一个数值字段，
       *   缺席表示没提交；这一个用单独 op，缺席就是"没勾"。 */
      /* 三条限流规则（P0-6）。
       * ★ 空输入框要当成"没填"、不是 0 —— 0 在这里是"不限"，把空读成 0
       *   等于关掉全部配额，方向反了。所以空值不发这个字段，交给论坛那边保持原值。 */
      /* 新人引导卡里的「自我介绍」主题（P0-8）。0 = 那一项不出现。 */
      case 'bbs_settings_guide': {
        const id = Math.max(0, Number(f.introTopic) || 0);
        const r = await BBS.setIntro(id, by);
        if (!r.ok) return fail(r.err || '保存失败。');
        return done(id
          ? `已保存：引导卡会指向主题 #${id}。`
          : '已保存：引导卡里不再出现「自我介绍」那一项。');
      }

      case 'bbs_settings_limit': {
        const pick = (k) => {
          const raw = String(f[k] === undefined ? '' : f[k]).trim();
          return raw === '' ? undefined : Number(raw);
        };
        const v = {
          topicPerHour: pick('topicPerHour'),
          postPerMin: pick('postPerMin'),
          newbieWaitMin: pick('newbieWaitMin'),
        };
        const r = await BBS.setLimits(v, by);
        if (!r.ok) return fail(r.err || '保存失败。');
        return done('已保存：配额与冷却设置生效。');
      }

      /* P2-3 积分规则（2026-12-12）。
         ★ 只把**填了的**字段发过去（与 bbs_settings_limit 同一口径）：
           空输入框在这里的语义是"这一项我没动"，不是"改成 0"。
           把空读成 0 的后果是「发主题 +0 分」——全站积分静止，
           页面一切正常、日志一个字都没有，是这一类里最难查的。 */
      case 'bbs_settings_points': {
        const pickInt = (k) => {
          const raw = String(f[k] === undefined ? '' : f[k]).trim();
          if (raw === '') return undefined;
          const n = Number(raw);
          return isFinite(n) ? n : undefined;
        };
        const keys = ['topic', 'reply', 'liked', 'accepted', 'digest',
          'replyCapPerTopic', 'lv1', 'lv2', 'lv3', 'lv4', 'lv5'];
        const v = {};
        for (const k of keys) {
          const n = pickInt(k);
          if (n !== undefined) v[k] = n;
        }
        if (!Object.keys(v).length) return fail('没有填任何一项，什么都没改。');
        const r = await BBS.setPoints(v, by);
        if (!r.ok) return fail(r.err || '保存失败。');
        const changed = Object.keys(v).map(k => k + '=' + v[k]).join('、');
        return done('积分规则已保存（' + changed + '）。');
      }

      case 'bbs_settings_mail': {
        const r = await BBS.setMail({
          notify_mail: f.notify_mail ? 1 : 0,
          notify_reply: f.notify_reply ? 1 : 0,
          notify_mention: f.notify_mention ? 1 : 0,
        }, by);
        if (!r.ok) return fail(r.err || '保存失败。');
        return done(f.notify_mail
          ? '已保存：邮件通知已开启。'
          : '已保存：邮件通知总开关已关闭，全站不再发信。');
      }

      case 'cat_create': {
        const r = await BBS.createCat({
          name: f.name, slug: f.slug, descr: f.descr, icon: f.icon,
        });
        if (!r.ok) return fail(r.err || '建板块失败。');
        return done(`已建板块「${String(f.name || '').slice(0, 40)}」，地址 /c/${r.slug}。`);
      }
      case 'cat_update': {
        const r = await BBS.updateCat(id, {
          name: f.name, descr: f.descr, icon: f.icon,
          sort: f.sort === undefined ? undefined : Number(f.sort),
          closed: f.closed ? 1 : 0,
        });
        if (!r.ok) return fail(r.err || '保存失败。');
        return done('板块已保存。');
      }
      case 'cat_delete': {
        if (String(f.confirm || '') !== 'delete') return fail('删除板块要勾选确认。');
        const r = await BBS.deleteCat(id);
        if (!r.ok) return fail(r.err || '删除失败。');
        return done('板块已删除。');
      }
      case 'cat_move': {
        const r = await BBS.moveCat(id, Number(f.dir) || 0);
        if (!r.ok) return fail(r.err || '移动失败。');
        return done('顺序已调整。');
      }
      case 'user_purge': {
        const user = String(f.user || '').trim();
        if (!user) return fail('没指定用户。');
        if (String(f.confirm || '') !== 'purge') return fail('清空内容要勾选确认。');
        const r = await BBS.purgeUser(user);
        if (!r.ok) return fail(r.err || '清空失败。');
        return done(`已清空 ${user} 的 ${r.data && r.data.topics || 0} 个主题、${r.data && r.data.posts || 0} 条回复（软删，可恢复）。`);
      }
      default:
        /* ★ 兜底文案必须带上收到的 op。原来只有一句「不认识的操作。」——
         *   2026-11-25 老吕点置顶遇到它，我花了几轮才定位到是按钮传了 op=topic
         *   而服务端只认 op=topic_act。文案里带上 op，一次截图就能定位。
         *   这不是给人看的"技术细节"：管理员拿它来报障，比描述"我点了置顶"准得多。 */
        console.error('[bbs-do] 未知 op:', JSON.stringify(op), '字段:', Object.keys(f).join(','));
        return fail(`不认识的操作（收到了 ${op ? '「' + op + '」' : '空 op'}）。如果是点了按钮就出现这句，说明页面与服务端版本不一致，刷新一次再试；仍然出现请把这句话原样发给我。`);
    }
  } catch (e) {
    console.error('[bbs-do]', op, e && e.message);
    return fail('操作没成功，稍后再试。');
  }
}

async function handleCommentPost(req, res) {
  const f = await readForm(req, 32 * 1024);      // 5 千字评论够用，超过就当攻击
  const backRaw = String(f.back || '/');
  const back = safeBack(backRaw, '/');

  if (!sameOrigin(req)) {
    return text(res, 'forbidden', null, 403);
  }

  let me = null;
  try { me = await session(req); } catch (e) { me = null; }

  const r = COMMENTS.submit(f, {
    ip: clientIp(req),
    ua: req.headers['user-agent'] || '',
    me,
  });

  const sep = back.includes('?') ? '&' : '?';
  return redirect(res, back + sep + 'cm=' + encodeURIComponent(r.flash) + '#comments');
}

async function handleVotePost(req, res) {
  const f = await readForm(req, 4096);
  const backRaw = String(f.back || '/');
  const back = safeBack(backRaw, '/');

  if (!sameOrigin(req)) return text(res, 'forbidden', null, 403);

  let me = null;
  try { me = await session(req); } catch (e) { me = null; }

  const v = Number(f.v);
  if (v !== 1 && v !== -1) return json(res, 400, { ok: false, err: 'bad vote' });
  const cid = Number(f.cid) || 0;
  if (!cid) return json(res, 400, { ok: false, err: 'bad comment' });

  const voter = UD.voterOf(me, ipHash(req));
  const r = UD.vote(cid, voter, v);

  const wantJson = /application\/json/.test(String(req.headers.accept || '')) ||
    /fetch/.test(String(req.headers['sec-fetch-mode'] || ''));
  if (wantJson) {
    return json(res, r.ok ? 200 : 400, r.ok ? r : { ok: false });
  }
  return redirect(res, back + '#cm-' + cid);
}

const UC_PAGES = {
  profile: 'overview', overview: 'overview',
  favorites: 'favorites', notes: 'notes',
  notifications: 'notifications', comments: 'myComments',
  forum: 'forum', history: 'history', sites: 'sites', messages: 'messages',
};

const UC_NEEDS = {
  overview: ['forum', 'stat'],
  forum: ['forum'],
  history: ['forum'],
  messages: ['forum'],
  sites: ['stat'],
  /* ★ 2026-11-28：通知页也要拉论坛（老吕「两套通知合成一个」）。
     不拉的话这里只有博客的评论通知，论坛的回复/@ 还得去论坛看 —— 那还是两套。
     `CHANNELS.forumUser` 有 30 秒进程内缓存，且失败返回 null（页面降级，不报错）。 */
  notifications: ['forum'],
};
const UC_ALIAS = { fav: 'favorites', notify: 'notifications', notification: 'notifications', comment: 'comments' };
const UC_ACTIONS = new Set(['favorite', 'password', 'profile', 'notify-read', 'annotation-del', 'site-add']);

/* 个人中心的地址前缀（2026-12-11 老吕）。
   ★ /my 是正式入口，/user 与 /account 是历史入口，三者同一份实现。
     回跳地址必须跟着**用户是从哪进来的**走 —— 从 /my 提交改密码，
     回跳却落到 /user，用户会以为进了另一个地方（地址栏变了、菜单链接也变了）。 */
function ucBaseOf(route) {
  return (route && route.viaMy) ? '/my' : '/user';
}

function ucBackPath(sub, lang, viaMy) {
  const head = viaMy ? '/my' : '/user';
  const p = sub === 'overview' || sub === 'profile' ? head : head + '/' + sub;
  return R.prefix(lang) + p;
}

/* 这一页该不该开（2026-12-11 老吕：「不装后台就没有管理」）。
   ★ 判据与个人中心菜单**同一份**（UC.navAllowedByKey → uc.js 的 NAV），
     不在这里另写一遍：两张表必然有一天分叉，
     现象是「菜单里没有、手打地址能进」或者反过来，两种都很难查。
   ★ 取不到 installed 时 navAllowedByKey 返回 true（见 uc.js 注释）——
     宁可让降级页自己说"频道未开通"，也不要把人莫名弹回总览。 */
function UC_NAV_ALLOWED(sub) {
  try {
    return UC.navAllowedByKey(sub, require('./lib/installed').resolve().installed);
  } catch (e) {
    return true;
  }
}

async function handleUserCenter(req, res, url, route, lang) {
  let sub = String(route.sub || 'profile').toLowerCase();
  sub = UC_ALIAS[sub] || sub;
  const viaMy = !!route.viaMy;
  const base = ucBaseOf(route);

  const me = await session(req);
  if (!me) {
    return redirect(res, '/login?back=' + encodeURIComponent(url.pathname + url.search));
  }
  UD.remember(me);        // 记进镜像表，@ 提及才知道谁是谁

  if (req.method === 'POST') {
    if (!sameOrigin(req)) return text(res, 'forbidden', null, 403);
    if (!UC_ACTIONS.has(sub)) return text(res, 'not found', null, 404);
    return userAction(req, res, url, sub, me, lang, viaMy);
  }
  if (req.method !== 'GET' && req.method !== 'HEAD') return text(res, 'method not allowed', null, 405);

  if (!UC_PAGES[sub]) {
    const nf = V.notFound({ lang });
    return html(res, L.page({
      lang, origin: ORIGIN, build: BUILD, theme: paletteFor(me, url), me, loggedIn: true,
      ...nf, pageType: '404', noSide: true,
    }), 404);
  }
  const page = UC_PAGES[sub];

  /* ── 没装的模块，对应的个人页不给开（2026-12-11 老吕）──────────────────
     老吕：「也参考前面的原则（不装后台就没有管理）。」
     ★ 与后台菜单同一套判据：`needs` 一项都不命中就当作"这站没有这件事"。
       纯统计装的用户手打 /my/forum 时，应该回到总览，而不是看见一张空页 ——
       空页会让人以为"我的帖子丢了"。 */
  const NAVOK = UC_NAV_ALLOWED(sub);
  if (!NAVOK) return redirect(res, ucBackPath('overview', lang, viaMy));
  const ch = {};
  const needs = UC_NEEDS[page] || [];
  if (needs.length) {
    const cookie = String(req.headers.cookie || '');
    await Promise.all(needs.map(async k => {
      if (k === 'forum') ch.forum = await CHANNELS.forumUser(me.username);
      else if (k === 'stat') ch.stat = await CHANNELS.statSites(cookie);
    }));
  }

  const out = UC[page]({ lang, me, ch });
  const unread = UD.countUnread(Number(me.id));

  const okMap = { pw: 'uc.pw_ok', saved: 'uc.saved_ok', fav: 'uc.fav_added', site: 'uc.sites_ok' };
  const code = url.searchParams.get('ok');
  const errCode = url.searchParams.get('err');

  const body = UC.shell({
    lang, me,
    active: out.active,
    title: out.title,
    body: out.body,
    unread,
    /* 地址前缀与已装模块（2026-12-11 老吕）：
       base 决定菜单/表单指向 /my 还是 /user；installed 决定哪些页签该出现。 */
    base,
    installed: (() => { try { return require('./lib/installed').resolve().installed; } catch (e) { return null; } })(),
    pmUnread: (ch.forum && ch.forum.pm && ch.forum.pm.unread) || 0,
    flash: code ? t(lang, okMap[code] || 'uc.saved_ok') : (errCode ? errCode.slice(0, 120) : ''),
    flashKind: errCode ? 'err' : 'ok',
  });

  return html(res, L.page({
    lang, origin: ORIGIN, build: BUILD, theme: paletteFor(me, url),
    me, loggedIn: true,
    body, title: out.title,
    noSide: true, pageType: 'user',
    canonical: ORIGIN + ucBackPath(sub, 'zh', viaMy),
    noindex: true,          // 个人页面不该被搜索引擎收录
  }), 200);
}

async function userAction(req, res, url, sub, me, lang, viaMy) {
  const f = await readForm(req, 32 * 1024);
  const uid = Number(me.id);

  const backRaw = String(f.back || '');
  const NO_PAGE_BACK = { password: 'overview', favorite: 'favorites', 'notify-read': 'notifications', 'annotation-del': 'notes' };
  const fallback = ucBackPath(NO_PAGE_BACK[sub] || sub, lang, viaMy);
  const back = safeBack(backRaw, fallback);
  const withCode = (k, v) => back + (back.includes('?') ? '&' : '?') + k + '=' + encodeURIComponent(v) + '#';

  if (sub === 'favorite') {
    const cid = Number(f.content_id) || 0;
    const on = UD.toggleFav(uid, cid);
    const to = (back === '/user/favorite' || back === '/my/favorite') ? ucBackPath('favorites', lang, viaMy) : back;
    return redirect(res, to + (to.includes('?') ? '&' : '?') + (on ? 'fav=ok' : 'fav=off') + '#fav-bar');
  }

  if (sub === 'notify-read') {
    UD.markAllRead(uid);
    return redirect(res, ucBackPath('notifications', lang, viaMy));
  }

  if (sub === 'annotation-del') {
    const id = Number(f.id) || 0;
    if (id) {
      if (f.mark) UD.delMark(uid, id); else UD.delAnnotation(uid, id);
    }
    return redirect(res, ucBackPath('notes', lang, viaMy));
  }

  if (sub === 'site-add') {
    const domain = String(f.domain || '').trim().slice(0, 200);
    const name = String(f.name || '').trim().slice(0, 100);
    if (!domain) {
      return redirect(res, ucBackPath('sites', lang, viaMy) + '?err=' + encodeURIComponent(t(lang, 'uc.sites_domain_req')));
    }
    const r = await CHANNELS.statAddSite(req.headers.cookie || '', { domain, name });
    return redirect(res, ucBackPath('sites', lang, viaMy) + (r.ok
      ? '?ok=site'
      : '?err=' + encodeURIComponent(r.err || t(lang, 'uc.sites_add_fail'))));
  }

  if (sub === 'password') {
    const oldPw = String(f.old || '');
    const pw = String(f.pw || '');
    const pw2 = String(f.pw2 || '');
    if (pw.length < 6) return redirect(res, withCode('err', t(lang, 'uc.pw_short')));
    if (pw !== pw2) return redirect(res, withCode('err', t(lang, 'uc.pw_mismatch')));
    /* ★ 本地账号：直接改本库 users 表的 bcrypt hash（不跨域名）。 */
    if (AUTH_LOCAL) {
      const rr = LA.changePassword(LA.db(), me.id, oldPw, pw);
      return redirect(res, rr.err ? withCode('err', rr.err) : withCode('ok', 'pw'));
    }
    const r = await AUTH.postApi(ACCOUNTD, 'password', { old: oldPw, pw }, req.headers.cookie || '');
    return redirect(res, r.ok ? withCode('ok', 'pw') : withCode('err', r.err || '修改失败'));
  }

  if (sub === 'profile') {
    const fields = {
      nickname: String(f.nickname || '').trim().slice(0, 20),
      bio: String(f.bio || '').trim().slice(0, 500),
      website: String(f.website || '').trim().slice(0, 300),
      avatar: String(f.avatar || '').trim().slice(0, 300),
    };
    if (!fields.nickname) return redirect(res, withCode('err', t(lang, 'uc.nick') + ' ✕'));
    /* ★ 本地账号：只写本库，不再同步到别的站。 */
    if (AUTH_LOCAL) {
      try {
        const db = LA.db();
        db.prepare('UPDATE users SET display_name=?,bio=?,website=?,avatar=?,updated_at=? WHERE id=?')
          .run(fields.nickname, fields.bio, fields.website, fields.avatar, new Date().toISOString(), Number(me.id));
        UD.remember({ ...me, ...fields, nickname: fields.nickname });
        return redirect(res, withCode('ok', 'saved'));
      } catch (e) { return redirect(res, withCode('err', '保存失败')); }
    }
    const r = await AUTH.postApi(ACCOUNTD, 'profile', fields, req.headers.cookie || '');
    if (r.ok) UD.remember({ ...me, ...fields, nickname: fields.nickname });
    return redirect(res, r.ok ? withCode('ok', 'saved') : withCode('err', r.err || '保存失败'));
  }

  return redirect(res, ucBackPath('overview', lang, viaMy));
}


let sessionPath = null;
function probeSessionPath(cookie) {
  const paths = ['/api/session', '/session'];
  let i = 0;
  return new Promise(resolve => {
    const tryNext = () => {
      if (i >= paths.length) return resolve(null);
      const p = paths[i++];
      const u = new URL(ACCOUNTD + p);
      const mod = u.protocol === 'https:' ? https : http;
      const r = mod.request({
        method: 'GET', hostname: u.hostname, port: u.port || (u.protocol === 'https:' ? 443 : 80),
        path: u.pathname + u.search,
        headers: { cookie, accept: 'application/json' }, timeout: 800,
      }, res => {
        let d = '';
        res.on('data', c => { d += c; });
        res.on('end', () => {
          if (res.statusCode === 200) {
            try {
              const j = JSON.parse(d);
              sessionPath = p;   // 记住能用的那个
              return resolve(j);
            } catch (e) { /* 非 JSON，试下一个 */ }
          } else {
            res.resume();
          }
          tryNext();
        });
      });
      r.on('timeout', () => { r.destroy(); tryNext(); });
      r.on('error', () => tryNext());
      r.end();
    };
    tryNext();
  });
}

/**
 * POST JSON 到内部服务（跨域 SSO 用）。
 * ★ 与 AUTH.postApi 的区别：那个是给 accountd 的登录/改密专用（会解析 set-cookie），
 *   这里只要 JSON 结果。超时 3000：签票是**用户正在等待**的一步，
 *   宁可多等，也不能因为 800ms 超时把他弹回去。
 */
/**
 * 本站该用的 cookie 域（按 ORIGIN 现算）
 *
 * ★ 为什么不能写死 `.laolv.org`：xuecha.org 与 laolv.org **是两个顶级域**，
 *   cookie 互不通用。写死 `.laolv.org` 的后果实测过：
 *   xuecha.org 点"退出"清的是 .laolv.org 的 cookie → **自己域的会话还在**，
 *   刷新一下依然是登录态（用户会以为退出按钮坏了）。
 *
 * ★ 只取最后两段（xuecha.org / laolv.org / houyue.com）。
 *   本平台所有域名都是两段式，够用；遇到 `.co.uk` 这类多段公共后缀要扩成
 *   公共后缀表（现在没有这种域名，不提前上复杂度）。
 */
function cookieDomain() {
  try {
    const h = new URL(ORIGIN).hostname.toLowerCase();
    if (/^\d+\.\d+\.\d+\.\d+$/.test(h) || h === 'localhost') return '';   // IP 不设 Domain
    const seg = h.split('.');
    return '.' + (seg.length >= 2 ? seg.slice(-2).join('.') : h);
  } catch (e) { return ''; }
}

function postJson(target, body, headers) {
  return new Promise(resolve => {
    const u = new URL(target);
    const mod = u.protocol === 'https:' ? https : http;
    const payload = JSON.stringify(body || {});
    const r = mod.request({
      method: 'POST', hostname: u.hostname, port: u.port || (u.protocol === 'https:' ? 443 : 80),
      path: u.pathname + u.search,
      headers: Object.assign({
        'content-type': 'application/json',
        'content-length': Buffer.byteLength(payload),
        accept: 'application/json',
      }, headers || {}),
      timeout: 3000,
    }, res => {
      let d = '';
      res.on('data', c => { d += c; });
      res.on('end', () => { try { resolve(JSON.parse(d)); } catch (e) { resolve(null); } });
    });
    r.on('timeout', () => { r.destroy(); resolve(null); });
    r.on('error', () => resolve(null));
    r.end(payload);
  });
}

/* ★ 本地账号（2026-11-30）：AUTH_LOCAL=1 时不再问账号中心。
   独立站不该把登录挂在别的域名上 —— 那边挂了我们谁也进不来，
   而且每次请求都要跨一次网。 */
function localSession(req) {
  try {
    /* ★ 用可写连接：会话表 expires_at 过期时要顺手删行，只读连接会在那里抛错。 */
    return LA.userOf(LA.db(), req.headers.cookie || '');
  } catch (e) { return null; }
}

/* ★★ 2026-12-07 管理员名单（老吕第 1 条）
   `session()` 是**唯一**的登录态出口（11 个调用点全走它），所以提权放在这里收口。
   原来这个函数直接叫 session，改名 sessionRaw，外面包一层只做一件事：
   命中 options.site.admins 就把 role 覆写成 admin。
   ★ 只提升不降级；读不到名单就原样放行（详见 lib/admin-roster.js 注释）。 */
async function session(req) {
  return require('./lib/admin-roster').apply(await sessionRaw(req));
}

function sessionRaw(req) {
  if (AUTH_LOCAL) return Promise.resolve(localSession(req));
  return new Promise(resolve => {
    const cookie = req.headers.cookie || '';
    if (!cookie) return resolve(null);

    if (sessionPath) {
      const u = new URL(ACCOUNTD + sessionPath);
      const mod = u.protocol === 'https:' ? https : http;
      const r = mod.request({
        method: 'GET', hostname: u.hostname, port: u.port || (u.protocol === 'https:' ? 443 : 80),
        path: u.pathname + u.search,
        headers: { cookie, accept: 'application/json' }, timeout: 800,
      }, res => {
        let d = '';
        res.on('data', c => { d += c; });
        res.on('end', () => {
          try {
            const j = JSON.parse(d);
            resolve(j && j.loggedIn ? j.user : null);
          } catch (e) { resolve(null); }
        });
      });
      r.on('timeout', () => { r.destroy(); resolve(null); });
      r.on('error', () => resolve(null));
      r.end();
      return;
    }

    probeSessionPath(cookie).then(j => resolve(j && j.loggedIn ? j.user : null));
  });
}

const BACK_HOSTS = new Set([
  'laolv.org', 'www.laolv.org',
  'stat.laolv.org', 'bbs.laolv.org', 'mycode.laolv.org',
  'blog.laolv.org', 'wordpress.laolv.org', 'typecho.laolv.org',
]);

/**
 * 允许的 `back=` 目标（防开放重定向）
 * ★ 2026-12-04 加多租户：博主在自己子域的 `/admin` 被踢去登录时，登录后的
 *   back 是 `https://他.chake.org/admin`。白名单只有 laolv 那几个站的话，
 *   这个参数会被丢掉、登录完落到首页 —— 看着像"后台地址记不住"。
 *   判据用 **BLOG_DOMAIN 的子域**，不写死 chake.org：
 *   这套程序还要铺到别的多租户站，写死一个域名等于给下一个站留同一个坑。
 *   ★ 必须是 https 且主机名以 `.` + base 结尾（`evil-chake.org` 不算，
 *     endsWith('.chake.org') 也挡得住 `x.chake.org.evil.com`）。
 */
function safeBack(raw, fallback) {
  const s = String(raw || '').trim();
  const fb = fallback || '/';
  if (!s) return fb;
  if (s.startsWith('/') && !s.startsWith('//')) return s;
  try {
    const u = new URL(s);
    if (u.protocol !== 'https:') return fb;
    const h = u.hostname.toLowerCase();
    if (BACK_HOSTS.has(h)) return u.toString();
    const base = String(BH.baseDomain() || '');
    if (base && h.endsWith('.' + base)) return u.toString();
    if (base && h === base) return u.toString();
  } catch (e) { /* 不是合法 URL */ }
  return fb;
}

function detectLang(route, url, req) {
  const langs = D.languages();
  if (route.lang && langs.includes(route.lang)) return route.lang;

  const ql = url.searchParams.get('lang');
  if (ql && langs.includes(ql)) return ql;

  const ck = /(?:^|;\s*)lvlang=([^;]*)/.exec(req.headers.cookie || '');
  if (ck) {
    const v = decodeURIComponent(ck[1]).trim();
    if (langs.includes(v)) return v;
  }

  const al = String(req.headers['accept-language'] || '');
  for (const part of al.split(',')) {
    const code = part.split(';')[0].trim().toLowerCase().slice(0, 2);
    if (!code) continue;
    if (code === 'zh') return 'zh';
    if (langs.includes(code)) return code;
  }
  return 'zh';
}

function makeLangHref(base, route, ctx) {
  return code => {
    if (route.kind === 'single' && ctx.translations) {
      const tr = ctx.translations.find(x => x.lang === code);
      if (!tr) return R.prefix(code) + '/';
      return R.postUrl(code, tr.slug);
    }
    if (route.kind === 'home') return code === 'zh' ? '/' : '/' + code + '/';
    if (route.kind === 'sitemap_page') return R.prefix(code) + '/sitemap';
    return R.prefix(code) + '/';
  };
}

function hreflangTags(ctx, route) {
  if (!ctx.translations || ctx.translations.length < 2) return '';
  return ctx.translations.map(x =>
    `<link rel="alternate" hreflang="${esc(htmlLang(x.lang))}" href="${esc(ORIGIN + R.postUrl(x.lang, x.slug))}">`
  ).join('\n') + (ctx.translations.some(x => x.lang === 'zh')
    ? `\n<link rel="alternate" hreflang="x-default" href="${esc(ORIGIN + R.postUrl('zh', ctx.translations.find(x => x.lang === 'zh').slug))}">`
    : '');
}

async function handle(req, res) {
  /* ── 企业站域名分流（2026-12-02）────────────────────────────────────────
     一个进程服务两个域名：company.* 是企业站，本站 ORIGIN 仍是博客。
     ★ 只在这里算一次，后面全用局部变量；没有绑定（或 corp 没装）时
       onCompany=false，每一处分支都等于不存在 —— 这就是回滚判据。 */
  const onCompany = CO.isCompany(req);
  /* ★ 多租户博客的对外基址优先于主站 ORIGIN（2026-12-04）：
     canonical / JSON-LD / sitemap 里的地址必须是**这个博客自己的地址**，
     否则十个博客的 canonical 全指向 chake.org，等于把自己的内容全部声明成副本。 */
  const ORG = (onCompany && CO.origin()) || BH.currentOrigin() || ORIGIN;

  let url;
  try { url = new URL(req.url, 'http://' + (req.headers.host || 'localhost')); }
  catch (e) { return text(res, 'bad request', null, 400); }

  let pathname;
  try { pathname = decodeURIComponent(url.pathname); }
  catch (e) { return text(res, 'bad path', null, 400); }

  /* 后台「在新窗口看效果」用 `?palette=xxx` 预览。
   *
   * 以前是服务端认这个参数（只对管理员生效），现在配色改成访客 cookie 决定，
   * 所以把它翻译成一次 Set-Cookie 然后 302 回原地址 ——
   * 好处有两个：① 预览链路和正式链路**完全一致**，看到的就是访客会看到的；
   * ② 地址栏里不会留 ?palette=，搜索引擎也爬不到一堆同内容的变体页。
   *
   * 只对管理员开放：普通访客带这个参数会被忽略（不设 cookie），免得被当成开关玩。 */
  /* 后台「博客 ⇄ 企业站」视图切换（2026-12-07 老吕第 2 条）
   * --------------------------------------------------------------------------
   * 老吕：「博客和企业站的管理后台，都在左侧栏，做成左右切换。」
   *
   * 与下面 palette 完全同构的一条链路：链接只带 `?as=corp`，这里把它翻成
   * 一次 Set-Cookie 再 302 回原地址（参数已去掉）。
   *   ★ 为什么一定要 cookie，不能靠地址栏带着 ?as= 走：
   *     侧栏每个菜单项都是服务端渲染的死链接，点一下 ?as= 就没了 ——
   *     第一次切换生效、点进文章就退回企业站视图，看起来像"切换不保存"。
   *   ★ 为什么必须跳转而不是原地渲染：
   *     原地渲染会让「在 /admin/corp/settings 上点了切到博客」变成
   *     "地址栏是企业站，侧栏是博客"，两套东西错位在同一屏。
   *     统一回 /admin：换视图就回仪表盘，人能预期。
   *   ★ 值只认 blog / corp（正则白名单）。不做白名单的话，
   *     这个 cookie 迟早被拼进 class 或 JSON 里，那时候再补就晚了。
   *   ★ 只对登录用户生效；权限一点没变 —— 切换的只是菜单，
   *     进不去的页面照样进不去（闸门在下面的 adminScope）。
   */
  if (url.searchParams.has('as') && (pathname === '/admin' || pathname.startsWith('/admin/'))) {
    const want = String(url.searchParams.get('as') || '').trim().toLowerCase();
    if (want === 'blog' || want === 'corp') {
      const me0 = await session(req);
      if (me0) {
        const u2 = new URL(url.toString());
        u2.searchParams.delete('as');
        /* 换视图统一落到 /admin：见上面那条注释 */
        const qs = u2.search && u2.search !== '?' ? u2.search : '';
        const dest = '/admin' + qs;
        res.writeHead(302, {
          location: dest,
          /* 30 天。这是"我习惯在哪套后台干活"，不是临时预览，
             不该像 palette 那样一小时就忘。 */
          'set-cookie': 'lvkind=' + want + '; Path=/; Max-Age=2592000; SameSite=Lax',
          'cache-control': 'no-store',
        });
        return res.end();
      }
    }
  }

  if (url.searchParams.has('palette')) {
    const want = CSS.normKey(url.searchParams.get('palette') || '');
    const me = await session(req);
    if (want && me && me.role === 'admin') {
      const u2 = new URL(url.toString());
      u2.searchParams.delete('palette');
      const dest = u2.pathname + (u2.search || '');
      res.writeHead(302, {
        location: dest,
        /* 预览只活 1 小时。
         * 为什么不是 30 天：管理员点一次"在新窗口看效果"，如果存 30 天，
         * 他之后所有页面都是那个预览色，而访客看到的是默认色 ——
         * 看起来像"设置没生效"。1 小时够看完，过了自动回到默认。 */
        'set-cookie': `lv_pal=${encodeURIComponent(want)}; Path=/; Max-Age=3600; SameSite=Lax`,
        'cache-control': 'no-store',
      });
      return res.end();
    }
  }

  /**
   * 版式 CSS 打包文件（2026-11-26）
   *
   * ★ 为什么单独一个路由，而不是塞进 /theme/ 目录：
   *   /theme/ 发的是**磁盘上的单个文件**，而这份是运行时拼的
   *   （tokens + blocks + shell + 版式 + 共享组件）。拼装逻辑只在
   *   lib/theme-css.js 一处，这里只负责发。
   *
   * ★ 缓存策略：URL 里带的是**内容哈希**，内容一变 URL 就变 →
   *   可以放心发 `immutable`（连"去问一下有没有新版本"这个请求都省掉）。
   *   不带 v 或 v 不匹配时退回短缓存，避免有人缓存到旧地址。
   */
  /* ── /llms.txt：给 AI 读的站点摘要（2026-12-07）────────────────────
     ★ 越权风险为零：它只读"当前站"的公开内容，等同 sitemap。
     ★ 但必须和 sitemap 一样按主机取 blog id —— 用全局会串站。 */
  if (pathname === '/llms.txt') {
    const bid0 = Number(BH.blogId()) || 1;
    let txt = '';
    try { txt = require('./lib/site-export').llmsTxt(bid0, BH.currentOrigin() || ORIGIN); } catch (e) {
      console.error('[llms.txt] ' + (e && e.message));
      txt = '';
    }
    if (!txt) return text(res, 'not found', 'text/plain; charset=utf-8', 404);
    return text(res, txt, 'text/plain; charset=utf-8', 200, 'public, max-age=600');
  }

  if (pathname === '/theme.css') {
    /* 特殊页（专题/编年/论坛）走源站版式，同一个 /theme.css 要能发两套 CSS。
       `l=` 只接受 LAYOUTS 里的名字，乱传一律回落本站默认版式。
       ★ 企业站域名（2026-12-02）的**默认版式**是 corp —— 但不是改 blog.layout：
         博客域名读到的那个值必须原封不动，否则企业站会把博客顶掉。 */
    /* 企业站域名：默认版式 = 后台选的那个主题（corp.theme），不是写死 'corp'。
       ★ 写死会让「素笺」主题下的页面永远带 `&l=corp-sujian`，多一次缓存分叉；
         更糟的是拿 'corp' 去拼 CSS 会发出**另一套**主题的样式。 */
    /* ★ 2026-12-05：走 L.blogLayout() 而不是直接读 blog.layout ——
       租户博客各有一套版式，用全局值会让 /theme.css 发出**别的博客**的样式
       （页面 200、配色字号全错，最难查的一类）。
       ★★ 这个文件才是真正的入口！lib/server.js 是废弃的旧单体版，改它一点用没有。 */
    const dfltLayout = onCompany ? CO_THEME().layout() : CSS.blogLayout();
    const wantL = url.searchParams.get('l');
    const layout = wantL ? CSS.layoutDir(wantL) : dfltLayout;
    /* ★ 发**压缩后**的那份（去注释 + 压空白，约省 54%）。
       它同时是 `v=` 哈希的输入 —— 两边必须是同一份内容，否则缓存永远对不上。 */
    const css = CSS.themeCssMin(layout);
    if (!css) return text(res, '/* no theme */', 'text/css; charset=utf-8', 404);
    const want = url.searchParams.get('v') || '';
    const hash = CSS.bundleHash(layout);
    const buf = Buffer.from(css, 'utf8');
    res.writeHead(200, {
      'Content-Type': 'text/css; charset=utf-8',
      'Content-Length': buf.length,
      /* v 与当前内容哈希一致 → 一年 + immutable；否则 60 秒（等人的旧页面自然过期） */
      'Cache-Control': want && want === hash
        ? 'public, max-age=31536000, immutable'
        : 'public, max-age=60',
      'X-Content-Type-Options': 'nosniff',
    });
    return res.end(buf);
  }

  if (pathname.startsWith('/theme/')) {
    const rel = pathname.replace(/^\/theme\//, '');
    const file = path.join(THEME_DIR, rel);
    if (!file.startsWith(THEME_DIR + path.sep)) return text(res, 'forbidden', null, 403);
    if (sendFile(res, file, url.searchParams.has('v') ? 31536000 : 0)) return;
    return text(res, 'not found', null, 404);
  }

  if (pathname.startsWith('/uploads/')) {
    const rel = pathname.replace(/^\/uploads\//, '');
    const file = path.join(UPLOAD_DIR, rel);
    if (!file.startsWith(UPLOAD_DIR + path.sep)) return text(res, 'forbidden', null, 403);
    if (sendFile(res, file, 2592000)) return;   // 30 天
    return text(res, 'not found', null, 404);
  }

  /* ── 商品文字化的配图（2026-12-03）──────────────────────────────────
     `public/prod/<slug>/N.webp`：这些图**随版本发布**（不随 data 卷），
     所以放 public 而不是 uploads —— 客户换图走 uploads，文案配图走这里，互不干扰。
     ★ 只放行 /prod/<slug>/<文件名> 三层，且必须 .webp/.jpg/.png：
       不加白名单的话 `../` 能读到 public 之外；扩展名不限制则能读到 .js/.json。
     ★ 缓存 30 天：文件名带序号，换图就是换文件，不会读到旧的。 */
  if (pathname.startsWith('/prod/')) {
    const m2 = /^\/prod\/([a-z0-9-]{2,60})\/([A-Za-z0-9_-]{1,40}\.(?:webp|jpe?g|png))$/.exec(pathname);
    if (!m2) return text(res, 'forbidden', null, 403);
    const file = path.join(__dirname, 'public', 'prod', m2[1], m2[2]);
    if (sendFile(res, file, 2592000)) return;
    return text(res, 'not found', null, 404);
  }


  /* ── 人设头像（2026-12-04）─────────────────────────────────────────────
     `public/avatars/<sub>.svg`：由 `migrate/chake/06-personas.js` 生成，
     随版本发布（不随 data 卷），所以放 public。
     ★ 白名单只放 .svg：这一层不放行的话 `../` 能读到 public 之外；
       扩展名不限就能读到 .js/.json；而且这些文件是我们自己生成的矢量图，
       没有"用户上传任意格式"的需求 —— 用户上传头像走 /uploads/。
     ★ 缓存 7 天：文件名就是博客子域，改头像 = 换文件内容，靠 ?v= 破缓存。 */
  if (pathname.startsWith('/avatars/')) {
    const m3 = /^\/avatars\/([a-z0-9_-]{2,40}\.svg)$/.exec(pathname);
    if (!m3) return text(res, 'forbidden', null, 403);
    const file = path.join(__dirname, 'public', 'avatars', m3[1]);
    if (sendFile(res, file, 604800)) return;
    return text(res, 'not found', null, 404);
  }

  /* ── 在线商店：购物车与结账（2026-12-03 · B5）─────────────────────────
     ★ 只在这些路径上生效；没开商店的站访问 /cart 会得到"商店没开"而不是 404 空白。
     ★ 结账页**不走主题**：五个主题各写一遍结账必然五个样子、五套 bug。
     ★ 全部 SSR + 表单 POST + 303，关掉 JS 也能下单。 */
  if (/^\/(cart|checkout|order)(\/|$)/.test(pathname)) {
    try {
      const SHOP = require('./lib/shop');
      const SV = require('./lib/shop-views');

      /* 商店是否启用：看 corp 装没装 + shop.on 开没开 */
      let shopOn = false;
      try {
        const INST = require('./lib/installed');
        const ADB = require('./lib/admin-db');
        shopOn = (INST.resolve().installed || []).includes('corp')
          && String(ADB.getOption('shop.on') || '0') === '1';
      } catch (e) { shopOn = false; }

      if (!shopOn) {
        /* ★★ 2026-12-11 老吕「3，开发过程中舍弃的页面和功能都删除」
           原来这里返回 200 +「商店还没开」的一句话页面。当时的理由写在
           上面那行注释里："得到提示而不是 404 空白"。
           但实测下来这个理由站不住：laolv 是茶文化博客，`admin.modules`
           里根本没有 corp，`/cart` 却对外 200 —— 访客点进来看到
           「商店还没开 / 去联系我们」，等于告诉人家"这里本来有个商店，
           但我们没用"。而且那个页面是不带主题的孤儿页，跟整站长得都不一样。
           ★ 改成 404：没开商店的站，购物车这条路**不存在**。
             真开了商店（corp 模块 + shop.on=1）的站完全不受影响。 */
        return text(res, 'not found', null, 404);
      }

      const jar = (req.headers.cookie || '');
      const m = new RegExp('(?:^|;\\s*)' + SV.COOKIE + '=([^;]+)').exec(jar);
      const items = SV.parse(m ? decodeURIComponent(m[1]) : '');

      if (pathname === '/cart' && req.method === 'GET') {
        /* ★ 这里 ctx 还没构造（它在下面 1000 行外的路由分发里才建）。
           购物车页不需要 lang/me 这些，传一个最小 context 就够。
           原来直接传 ctx → ReferenceError: Cannot access 'ctx' before initialization，
           整条 /cart 500，而 add/del 因为不碰 ctx 反而正常 —— 很迷惑。 */
        return html(res, SV.cartPage({ lang: 'zh' }, items), 200);
      }
      if (pathname === '/cart/set' && req.method === 'POST') {
        const f = await readForm(req);
        const cid = Number(f.cid) || 0;
        const qty = Math.max(0, Math.min(999, Number(f.qty) || 0));
        let next = items.filter(x => x.content_id !== cid);
        if (qty > 0) next.push({ content_id: cid, qty });
        if (!next.length) next = [];
        SV.setCookie(res, next);
        return redirect(res, '/cart', 303);
      }
      if (pathname === '/cart/del' && req.method === 'POST') {
        const f = await readForm(req);
        const cid = Number(f.cid) || 0;
        SV.setCookie(res, items.filter(x => x.content_id !== cid));
        return redirect(res, '/cart', 303);
      }
      if (pathname === '/cart/add' && req.method === 'POST') {
        const f = await readForm(req);
        const cid = Number(f.cid) || 0;
        const qty = Math.max(1, Math.min(999, Number(f.qty) || 1));
        if (!cid) return redirect(res, '/cart', 303);
        const next = items.slice();
        const ex = next.find(x => x.content_id === cid);
        if (ex) ex.qty = Math.min(999, ex.qty + qty);
        else next.push({ content_id: cid, qty });
        SV.setCookie(res, next);
        return redirect(res, String(f.back || '/cart'), 303);
      }
      if (pathname === '/checkout' && req.method === 'GET') {
        if (!items.length) return redirect(res, '/cart', 303);
        /* 优惠码记在 cookie 里（lvcoupon），刷新不丢 */
        const cm = new RegExp('(?:^|;\\s*)lvcoupon=([^;]*)').exec(jar);
        const code = cm ? decodeURIComponent(cm[1]) : '';
        const rows0 = SV.loadItems(items);
        const goods0 = rows0.reduce((a, x) => a + x.subtotal, 0);
        let co = { ok: false, discount: 0, err: '' };
        if (code) {
          try { co = require('./lib/shop-coupon').checkCoupon(code, goods0, { user_id: 0, contentIds: rows0.map(x => x.content_id) }); }
          catch (e) { co = { ok: false, discount: 0, err: '' }; }
        }
        return html(res, SV.checkoutPage({ lang: 'zh' }, items, '', {
          coupon_code: code, discount: co.ok ? co.discount : 0, coupon_msg: co.err || '',
        }), 200);
      }
      if (pathname === '/checkout/coupon' && req.method === 'POST') {
        const f = await readForm(req);
        const code = String(f.code || '').trim().toUpperCase();
        res.setHeader('Set-Cookie', 'lvcoupon=' + encodeURIComponent(code)
          + '; Path=/; Max-Age=1800; SameSite=Lax');
        return redirect(res, '/checkout', 303);
      }
      if (pathname === '/checkout/do' && req.method === 'POST') {
        if (!sameOrigin(req)) return text(res, 'forbidden', null, 403);
        const f = await readForm(req);
        const rows = SV.loadItems(items);
        if (!rows.length) return redirect(res, '/cart', 303);

        /* 价格回库现算（绝不信任客户端传的价格） */
        const goods = rows.reduce((a, x) => a + x.subtotal, 0);
        const freeOver = Number(require('./lib/admin-db').getOption('shop.free_ship_over') || 19900);
        const ship = goods >= freeOver ? 0 : Number(require('./lib/admin-db').getOption('shop.ship_fee') || 0);
        /* ★ 优惠码在服务端重新校验一遍：客户端传上来的码可能是编的，
           也可能在我们改规则之后失效了。算出来的折扣只认服务端结果。 */
        let co = { ok: false, discount: 0 };
        const codeIn = String(f.coupon_code || '').trim();
        if (codeIn) {
          try {
            co = require('./lib/shop-coupon').checkCoupon(codeIn, goods, {
              user_id: 0, contentIds: rows.map(x => x.content_id),
            });
          } catch (e) { co = { ok: false, discount: 0 }; }
        }
        const discount = co.ok ? co.discount : 0;

        const r = SHOP.createOrder({
          items: rows.map(x => ({
            content_id: x.content_id, qty: x.qty, price: x.price,
            title: x.title, sku: x.sku, kind: 'goods',
          })),
          amount_ship: ship,
          amount_discount: discount,
          coupon_code: co.ok ? String(codeIn).toUpperCase() : '',
          ship: { name: f.name, tel: f.tel, province: f.province, city: f.city, district: f.district, addr: f.addr },
          remark: f.remark,
          user_id: 0,   /* ★ 同上：这里拿不到 ctx.me（还没构造）。游客下单先记 0，登录用户的归属由账号模块后续补。 */
          ip: clientIp(req), ua: req.headers['user-agent'],
        });
        if (!r.ok) {
          const msg = r.err === '库存不足'
            ? '有商品库存不够了，请回购物车调整数量。'
            : (r.err || '下单失败，请重试');
          return html(res, SV.checkoutPage({ lang: 'zh' }, items, msg), 400);
        }
        /* ★ 券的用量在**下单成功之后**才 +1（先加后失败 = 券白消耗） */
        if (co.ok && co.coupon) {
          try { require('./lib/shop-coupon').useCoupon(co.coupon.id, r.order_id, 0, discount); }
          catch (e) { console.error('[shop] 记券失败：' + (e && e.message)); }
        }
        SV.setCookie(res, []);                    // 清空购物车
        res.setHeader('Set-Cookie', [
          SV.COOKIE + '=; Path=/; Max-Age=0; SameSite=Lax',
          'lvcoupon=; Path=/; Max-Age=0; SameSite=Lax',
        ]);
        return redirect(res, '/order/' + r.order_no, 303);
      }
      if (/^\/order\/[0-9]{8}-[0-9]{6}$/.test(pathname)) {
        const no = pathname.slice(7);
        const o = SHOP.byNo(no);
        if (!o) return text(res, '找不到这个订单', 404, 404);
        let payHtml = '';
        if (o.status === 'pending') {
          try { payHtml = require('./lib/pay').renderPicker(o, { lang: 'zh' }); } catch (e) { payHtml = ''; }
        }
        return html(res, SV.orderPage(o, payHtml), 200);
      }
      return redirect(res, '/cart', 303);
    } catch (e) {
      console.error('[shop] 路由失败', pathname, e && e.stack || e);
      return text(res, '商店暂时不可用', 500, 500);
    }
  }

  /* ── 支付：下单与回调（2026-12-03 · B6）──────────────────────────────
     ★★ 回调**不能**做同源校验：请求来自微信/支付宝的服务器，没有 Origin/Referer。
        安全性靠渠道验签（lib/pay/index.js 的 notify 里），不靠同源。
        ★ 这条如果写成 sameOrigin(req) 检查，真实支付永远回调不进来 ——
          而沙箱/手工 curl 测试却"能通"，上线当天才会发现。 */
  if (pathname === '/pay/create' && req.method === 'POST') {
    if (!sameOrigin(req)) return text(res, 'forbidden', null, 403);
    try {
      const PAY = require('./lib/pay');
      const SHOP = require('./lib/shop');
      const SV = require('./lib/shop-views');
      const f = await readForm(req);
      const o = SHOP.byNo(String(f.order_no || '').trim());
      if (!o) return text(res, '找不到订单', 404, 404);
      if (o.status !== 'pending') return redirect(res, '/order/' + o.order_no, 303);

      const r = await PAY.create(o, String(f.channel || ''), {});
      if (!r.ok) {
        return html(res, SV.orderPage(o,
          `<div class="card"><h2>这个支付方式现在用不了</h2>
           <p class="muted">${SV.esc(r.err || '原因不明')}</p>
           <p><a class="btn ghost" href="/order/${SV.esc(o.order_no)}">换个方式</a></p></div>`), 400);
      }
      /* 支付宝返回一段 form：直接吐给浏览器，它自己会 POST 过去 */
      if (r.form_html) {
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
        return res.end(SV.page(r.form_html, '正在跳转支付…'));
      }
      return redirect(res, '/order/' + o.order_no, 303);
    } catch (e) {
      console.error('[pay] create 失败', e && e.stack || e);
      return text(res, '支付暂时不可用', 500, 500);
    }
  }

  if (/^\/pay\/notify\/[a-z-]+$/.test(pathname)) {
    const channel = pathname.slice('/pay/notify/'.length);
    try {
      const PAY = require('./lib/pay');
      /* ★ 读原始 body（不解析）：验签要用原文，任何改动都会导致签名对不上 */
      const raw = await new Promise(resolve => {
        let b = '';
        let over = false;
        req.on('data', c => { b += c; if (b.length > 200000) { over = true; req.destroy(); } });
        req.on('end', () => resolve(over ? '' : b));
        req.on('error', () => resolve(''));
      });
      const r = await PAY.notify(channel, req.headers, raw);
      const rep = (r && r.reply) || { status: 200 };
      const type = rep.type || 'text/plain; charset=utf-8';
      res.writeHead(rep.status || 200, { 'content-type': type, 'cache-control': 'no-store' });
      return res.end(String(rep.body == null ? '' : rep.body));
    } catch (e) {
      console.error('[pay] notify 异常', channel, e && e.stack || e);
      return text(res, 'error', 500, 500);
    }
  }

  /* 订单导出（★ 必须带"收款主体"，见合规闸门 ⑤）*/
  if (pathname === '/admin/corp/orders/export') {
    const me0 = await session(req);
    if (!me0 || me0.role !== 'admin') return text(res, 'forbidden', null, 403);
    try {
      const csv = require('./lib/shop-coupon').exportCsv({
        from: url.searchParams.get('from') || '',
        to: url.searchParams.get('to') || '',
        status: url.searchParams.get('status') || 'all',
      });
      const stamp = new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(0, 10);
      res.writeHead(200, {
        'content-type': 'text/csv; charset=utf-8',
        'content-disposition': 'attachment; filename="orders-' + stamp + '.csv"',
        'cache-control': 'no-store',
      });
      return res.end(csv);
    } catch (e) {
      console.error('[shop] 导出失败', e && e.stack || e);
      return text(res, '导出失败', 500, 500);
    }
  }

  if (pathname === '/health' || pathname === '/healthz') {
    return json(res, 200, {
      ok: true, service: 'blogsrv', build: BUILD,
      langs: D.languages().length, ...D.siteCounts(),
    });
  }

  /* 子域可用性查询（2026-12-04，docs/茶客-主题重构说明.md §4.2 / §5.2）
   * ---------------------------------------------------------------------
   * 只读接口：告诉他「这个名字能不能用」，不落库、不建博客。
   * 为什么要有独立接口而不是"提交时再判"：首页 hero 那个框要**边填边给结果**，
   * 让人填完点开通才知道被占，等于把一次对话变成两次。
   * 判据（§9 ⑤）就靠它：too-short / reserved / brand / taken / ok 五连测。
   * ★ 不需要登录：占用情况本来就是公开的（子域能不能开，看一眼就知道），
   *   要登录才能查会逼人先注册再试名 —— 顺序反了。
   */
  if (pathname === '/api/domains/check' && (req.method === 'POST' || req.method === 'GET')) {
    const SUB = require('./lib/subdomain');
    const BH = require('./lib/blog-host');
    const isJson = /json/i.test(String(req.headers['content-type'] || ''));
    const q = new URLSearchParams(String(url.search || '').replace(/^\?/, ''));
    let body = {};
    if (req.method === 'POST') {
      if (isJson) {
        try {
          const raw = await readRaw(req, 4096);
          body = JSON.parse(raw.toString('utf8') || '{}');
        } catch (e) { body = {}; }
      } else {
        body = await readForm(req, 4096);
      }
    }
    const sub = String((body.sub != null ? body.sub : q.get('sub')) || '').slice(0, 64);
    /* 已登录的人查自己的名字时，"一人一个"才算得出来（未登录 uid=0 不做这条） */
    const me = await session(req).catch(() => null);
    const uid = me && me.id ? Number(me.id) : 0;
    const r = SUB.check(sub, {
      RESERVED: BH.RESERVED,
      blogBySub: BH.blogBySub,
      userId: uid,
      blogsOfUser: (id) => {
        try {
          const d = require('./lib/admin-db').open();
          /* 同上：按形态分桶要看到全部，不能只取一行 */
          return d.prepare("SELECT * FROM blogs WHERE user_id=? AND status='open' ORDER BY id").all(id);
        } catch (e) { return []; }
      },
      kind: String(url.searchParams.get('preset') || 'blog') === 'corp' ? 'corp' : 'blog',
    });
    return json(res, 200, {
      ok: !!r.ok, code: r.code, msg: r.msg || '',
      sub: r.sub || String(sub).trim().toLowerCase(),
      ...(r.alts ? { alts: r.alts } : {}),
      ...(r.mine ? { mine: r.mine } : {}),
    });
  }

  if (await CHANNELAPI.mount(req, res, pathname, {
    channel: 'blog',
    label: '博客',
    /* 不挂 /api/channel/theme：博客是默认色系的**源头**（lib/theme-push.js 往其余频道推），
       不是接收方。挂上就等于允许别人 POST 过来改博客自己的默认色 —— 方向是反的。 */
    palette: false,
    dataDir: require('path').dirname(String(process.env.CONTENT_DB || require('path').join(__dirname, 'data', 'content.db'))),
    db: () => require('./lib/admin-db').open(),
    summary: () => {
      const c = require('./lib/admin-db');
      const posts = c.counts('post');
      const pages = c.counts('page');
      const sc = D.siteCounts();
      const cm = c.commentCounts();
      let media = 0;
      try { media = c.listMedia(100000).length; } catch (e) { media = 0; }
      return {
        posts: posts.all, published: posts.publish, drafts: posts.draft,
        pages: pages.all,
        comments: cm.all, commentsPending: cm.pending,
        views: Number(sc.views || 0),
        langs: D.languages().length,
        media,
      };
    },
  })) return;

  /* ★ robots.txt 必须按站点现算（2026-11-26）：
     原来它是 public/robots.txt 静态文件，里面写死 `Sitemap: https://laolv.org/sitemap.xml`。
     学茶网用同一个文件 → 它自己的 robots.txt 在告诉爬虫去 laolv.org 找地图，
     自己的 2187 条 URL 反而没人来抓。多博客共用程序，凡是"含域名的静态文件"都有这个坑。
     换成按 ORIGIN 生成，laolv 上的输出逐字节不变。 */
  if (pathname === '/robots.txt') {
    /* ★ no-cache 是**意图声明**，不是万能钥匙（2026-11-26 实测）：
         · CF 边缘：每次回源（`cf-cache-status: MISS`）→ 改了立即生效
         · 浏览器：CF 仍按它的 Browser Cache TTL（默认 4h）改写响应头，
           发 `no-cache` 也会被替换成 `max-age=14400` —— 这个改不动，除非在
           CF 后台改设置。
       所以：**内容永远是对的**（引擎抓的是边缘），但个别浏览器的缓存可能滞后。
       别因为看到 14400 就以为代码没生效。 */
    return text(res, robotsTxt(onCompany ? ORG : ''), 'text/plain; charset=utf-8', 200, 'no-cache');
  }

  /* ★ site.webmanifest 同理（2026-11-26）：静态文件里写着 name=老吕，
     学茶网装到手机上就叫「老吕」、描述是「记录老吕茶生活」。按本站配置现算。 */
  if (pathname === '/site.webmanifest') {
    return text(res, webmanifest(), 'application/manifest+json; charset=utf-8', 200, 60);
  }

  /* ★ 2026-12-04：`icon-\d+\.png` 与 `icon-(blue|black)\.svg` 合并成
     `icon-[\w-]+\.(svg|png)` —— 茶客要用 icon-chake.svg / icon-chake-180.png
     （自己一套 LOGO，见 site.favicon）。白名单是**正则不是目录**：
     写一串固定文件名的话，每加一个站就得改一次 server.js。 */
  if (/^\/(favicon(-\d+)?\.(ico|svg|png)|icon-[\w-]+\.(svg|png)|apple-touch-icon\.png|blog\.js|admin\.(css|js)|tokens\.css|shell\.css|blocks\.css|editor\.js|logo-lockup\.png|lockup-[\w-]+\.svg|mark-[\w-]+\.svg|app-icon-512\.svg)$/.test(pathname)) {
    const f = path.join(__dirname, 'public', pathname.slice(1));
    const shortCache = /^\/(blog\.js|admin\.(css|js)|tokens\.css|shell\.css|blocks\.css|editor\.js)$/.test(pathname);
    const longCache = shortCache ? 60 : 604800;
    if (sendFile(res, f, longCache)) return;
    return text(res, 'not found', null, 404);
  }

  if (pathname === '/favicon.ico') {
    res.writeHead(204); return res.end();
  }

  /* kangri 专用静态：/static/img/** 在 data/static 下（随 data 卷持久化），
     /themes/kangri/** 是源站路径，映射到 themes/kangri。其它站不生成这些路由。
     ★ 2026-11-30：判定从「版式是 kangri」改成「站点身份是 kangri」——
       抗战记忆是独立站，整站已切平台默认版式（laolv）+ 纸墨色系，
       但它的图片与 /count 阅读数仍在，不能因为换版式就 404。
       旧值（blog.layout=kangri）保留兼容，免得老部署升级后静态资源全挂。 */
  const isKangri = D.opt('site.kind', '') === 'kangri'
    || (D.opt('blog.layout', '') || '') === 'kangri';
  /* 源站 /count：文章页用 POST 取真实阅读数（contents.views + views 表累计）。 */
  if (isKangri && pathname === '/count' && req.method === 'POST') {
    const f = await readForm(req);
    const id = Number(f.content_id || f.cid || 0);
    if (!id) return json(res, 400, { ok: false });
    const db = D.open();
    const row = db.prepare('SELECT views FROM contents WHERE id=?').get(id);
    const sum = db.prepare('SELECT COALESCE(SUM(n),0) AS n FROM views WHERE content_id=?').get(id);
    return json(res, 200, { ok: true, views: Number(row && row.views || 0) + Number(sum && sum.n || 0) });
  }
  /* 老站的干净 URL（2026-11-30 切站时发现的兼容缺口）。
     老站 Router 让 /docs、/changelog 直达同名内容页；新库没有这两篇，
     不处理就是 404 —— 收藏夹和外部链接会撞墙。
     301 到编审说明：那是内容上最接近「站内文档」的一页，不是随便找个地方塞。 */
  if (isKangri && (pathname === '/docs' || pathname === '/changelog')) {
    return redirect(res, String(D.opt('site.docs_redirect', '') || '/about-editorial.html'), 301);
  }
  if (isKangri && pathname.startsWith('/static/')) {
    const rel = pathname.slice('/static/'.length);
    const base = path.join(path.dirname(UPLOAD_DIR), 'static');
    const file = path.join(base, rel);
    if (!file.startsWith(base + path.sep)) return text(res, 'forbidden', null, 403);
    if (sendFile(res, file, 31536000)) return;
    return text(res, 'not found', null, 404);
  }
  if (isKangri && pathname.startsWith('/themes/kangri/')) {
    const rel = pathname.slice('/themes/kangri/'.length);
    const base = path.join(THEME_DIR, 'kangri');
    const file = path.join(base, rel);
    if (!file.startsWith(base + path.sep)) return text(res, 'forbidden', null, 403);
    if (sendFile(res, file, 31536000)) return;
    return text(res, 'not found', null, 404);
  }

  /* ★ 多语言老地址收口（2026-12-08 老吕：「所有的翻译功能先都不要」）
     ---------------------------------------------------------------------
     关掉之后 `D.languages()` 只有 zh，`R.resolve` 不再把 `/en/` 当语言前缀，
     于是 `/en/xxx.html` 会掉进文章匹配 → 404。那不是"功能下线"，
     那是"页面凭空消失"，老外链、搜索引擎收录、老收藏夹全断在这儿。

     做法：首段是登记过的语言码且不是中文 → 302 到去掉首段的同一路径。
     ★ 用 302 不用 301：老吕说的是"先都不要"，是暂停。301 会被浏览器
       永久记住，将来恢复多语言时这些地址再也回不到带前缀的版本。
     ★ 只在 I18N_ON 关着时执行；开着时这段一个字都不跑。 */
  if (!D.i18nOn()) {
    const seg0 = pathname.split('/').filter(Boolean)[0];
    /* ★ 中文也收（2026-12-08）：`prefix('zh')` 恒返回 ''，所以 `/zh/xxx` 从来
       就不是前台会生成的地址。但它是**多语言时期**的常见写法 ——
       人以为中文也要带前缀，手打、复制、教程截图里都是 `/zh/`。
       现在放它 404 等于"看起来像坏了"，收口到去掉首段反而对。
       ★ 不会误伤：内容的地址形式是 `/xxx.html`，首段是 `xxx.html`；
         文章是 `/post/xxx/`，首段是 `post`。没有哪个页面首段正好是 `zh`。 */
    if (seg0 && Object.prototype.hasOwnProperty.call(I18N_NAMES, seg0)) {
      const restArr = pathname.split('/').filter(Boolean).slice(1);
      const rest = '/' + restArr.join('/');
      const qs = url.search && url.search !== '?' ? url.search : '';
      res.writeHead(302, { location: rest + qs, 'cache-control': 'no-store' });
      return res.end();
    }
  }

  const langs = D.languages();
  let route = R.resolve(pathname, url.searchParams, langs);
  /* ★ 专用路由先于通用路由：/forum.html 否则会被当成 slug=forum 文章。
     只在 kangri 版式下接管，别的站一行行为都不变。 */
  let specialRoute = null, specialMod = null;
  if (isKangri && KF) {
    specialRoute = KF.resolve(pathname, url.searchParams);
    if (specialRoute) specialMod = KF;
  }
  if (!specialRoute && isKangri && KP) {
    specialRoute = KP.resolve(pathname, url.searchParams);
    if (specialRoute) specialMod = KP;
  }

  /* ★★ 企业站功能包（2026-12-02）—— 与 kangri 同一套"专用路由优先"机制。
     `/product/...`、`/case/...`、`/contact` 这些路径默认会被通用路由当成
     404 或 slug —— 企业站装上它们才存在，所以必须抢在前面。
     ★ corp 未启用时 CORP.match() 返回 null，下面整段等于不存在：
       route 仍是通用路由解析出来的那个，一行行为不变。
     ★ 为什么要 try/catch 包起来：企业站出任何异常都不能让整个博客 500，
       宁可这条路径退回 404。 */
  if (!specialRoute) {
    try {
      const CR = require('./lib/corp-route');
      const cr = CR.match(pathname, { company: onCompany });
      if (cr) specialRoute = cr;
    } catch (e) {
      if (process.env.CORP_DEBUG) console.error('[corp] match', e && e.message);
    }
  }
  if (specialRoute) route = { ...specialRoute, lang: 'zh', special: true };
  const lang = detectLang(route, url, req);
  route.lang = lang;

  /* ── 企业站域名分流（2026-12-02）────────────────────────────────────────
     走到这里，静态资源（/theme.css、/uploads、public 里的图标脚本）已经发完了，
     剩下的都是"页面请求"。判据：**是博客内容页 → 301 回博客域**。
     ★ 为什么是 301 而不是 404：同一个库里的文章在 company 域名下也存在，
       直接 404 等于把老链接丢掉；301 到博客是把权重和读者一起送回去。
     ★ 为什么要白名单 kind：`/abz.html` 这种拼错的地址 route 是 `404`，
       如果也 301，就把"企业站的 404"变成"跳到博客的 404" —— 读者莫名其妙换了个域名。
       只把**确实存在于博客的内容**送回去，其余留在本域出 404。
     ★ 后台 /admin 也走这条：企业站**没有第二套后台**，统一在 laolv.org/admin。
       老吕 2026-12-02：「企业站的后台，一样并入 admin」——就是这一行。 */
  /* ★ kind 是 `single`（route.js 里文章/页面都叫 single，不是 post）——
     写成 post 的话，company 域名下的 `/xxx.html` 会变成 404 而不是 301。
     这个字错了不报错，只是"文章链接在企业站域名上打不开"，很难查。 */
  const BLOG_KINDS = new Set(['single', 'post', 'page', 'meta_list', 'tags_index', 'cats_index',
    'archives_overview', 'archives_list', 'search', 'pages_list', 'links', 'sitemap_page']);
  /* 后台/账号入口也要送回博客域。
     ★ 这几条路径在 R.resolve 里都是 kind=404（server.js 后面才接管），
       只按 kind 判断会漏 —— 漏了就等于企业站域名上又开了一个 /admin。 */
  const BLOG_ENTRY = /^\/(admin|admin-api|login|register|logout|forgot|user|comment|comment-vote|sso)(\/|$)/;
  /* ★★ 企业站租户的后台留在本域（2026-12-07，茶客多租户）
     ------------------------------------------------------------------
     原来 `BLOG_ENTRY` 一律 301 回主营域名 —— 那是给"企业站只是博客的第二个域名"
     那个模型写的。多租户之后，company.chake.org 是一个**独立租户**，
     它的后台就该在 company.chake.org/admin：跳回 blog.chake.org/admin
     等于让客户在别人家的域名下管理自己的站。

     ★ 只放行 /admin 与 /admin-api 两支，不整段放开：
       /login /user /comment 这些仍回主站 —— 账号中心只有一套，
       在哪登录都是同一个账号（cookie 域是 .chake.org），不必分叉。
     ★ 判据用 `BH.current().kind`，不用"域名是不是 company"——
       以后开第二、第三个企业站（`shop.chake.org` 等）自动生效，不用改这里。 */
  const corpTenant = (() => {
    try { const b = BH.current && BH.current(); return !!(b && String(b.kind || '') === 'corp'); }
    catch (e) { return false; }
  })();
  const staysLocal = corpTenant && /^\/(admin|admin-api)(\/|$)/.test(pathname);
  let goBlog = BLOG_KINDS.has(String(route.kind || '')) || (BLOG_ENTRY.test(pathname) && !staysLocal);
  /* ★★ 租户企业站一律不送走（2026-12-07，茶客多租户）
     ----------------------------------------------------------------
     上面那套「把博客内容 301 回主站」是为「企业站只是博客的第二个域名」
     那个模型写的。多租户之后 company.chake.org 是一个**独立租户**：
     文章、归档、搜索、登录全在本域，送回去等于把客户送到别人家。
     实测症状：company.chake.org/login → 301 blog.chake.org/login。
     staisLocal 只拿下了 /admin，/login 与 /archives/ 仍在漏。 */
  if (corpTenant) goBlog = false;
  /* ★ `/<slug>.html` 这条路由**不校验内容是否存在**（渲染时才 404）。
     不查库就 301，拼错的地址会把人送到 laolv.org 的 404 —— 读者莫名其妙换了个域名。
     存在的才送回博客，不存在的留在本域出 404。 */
  if (goBlog && String(route.kind) === 'single') {
    try { if (!D.findBySlug(route.slug, lang)) goBlog = false; } catch (e) { goBlog = false; }
  }
  /* ★ 同一主机就不跳（2026-12-02 本地实测踩到）：
     301 的目标是博客域。如果本企业站就绑在 ORIGIN 那个域名上
     （单域名演示、或客户只有一个域名），跳过去还是自己 → 无限 301，
     浏览器直接 ERR_TOO_MANY_REDIRECTS，整站打不开。
     判据用 host 比，不用全串：端口/协议差异不该影响"是不是同一个站"。 */
  const sameHost = (a, b) => {
    const h = u => { try { return new URL(u).host.toLowerCase(); } catch (e) { return String(u).toLowerCase(); } };
    return h(a) === h(b);
  };
  const reqOrigin = (req.headers['x-forwarded-proto'] || 'http') + '://' + String(req.headers.host || '');
  if (onCompany && goBlog && !sameHost(reqOrigin, ORIGIN) && !CO.keepPath(pathname)) {
    return redirect(res, ORIGIN + pathname + (url.search || ''), 301);
  }

  if (route.kind === 'feed') {
    /* 企业站没有 RSS：301 到博客域，别让 /feed 在 company 域名上变成一份
       指向自己的空订阅（读者点了会以为是"没更新"）。 */
    if (onCompany && !corpTenant) return redirect(res, ORIGIN + pathname, 301);
    return text(res, feed.rss(lang, ORG), 'application/rss+xml; charset=utf-8', 200, 'public, max-age=600');
  }
  if (route.kind === 'sitemap') {
    /* ★ 企业站域名必须发企业站的地图（见 feed.sitemapCorp 的注释）。 */
    if (onCompany) {
      return text(res, feed.sitemapCorp(ORG), 'application/xml; charset=utf-8', 200, 'public, max-age=600');
    }
    return text(res, feed.sitemap(ORG), 'application/xml; charset=utf-8', 200, 'public, max-age=600');
  }
  if (route.kind === 'health') {
    return json(res, 200, { ok: true, service: 'blogsrv', build: BUILD, langs: langs.length });
  }

  /* ══════════════════════════════════════════════════════════════════════════
     跨域 SSO 的「签票」入口（2026-11-28）
     ----------------------------------------------------------------------------
     老吕：「xuecha.org，和 laolv.org 应该是一套用户系统，怎么 laolv 这个账号登陆不了？」

     ★ 浏览器不让 .laolv.org 的 cookie 发给 xuecha.org（安全机制，改不了）。
       所以 laolv.org 在这里扮"发证方"：凭自己的 session 向账号中心签一张 60 秒
       一次性票据，让浏览器带去 xuecha.org，由那边的**服务端**换成它自己域的会话。

     `to` 必须是白名单站点的 `/sso-cb` 地址 —— 这是**防开放重定向**的关键：
     不校验的话，`/sso/start?to=https://钓鱼站/sso-cb` 会把带票据的 URL 送到别人家。
     ══════════════════════════════════════════════════════════════════════════ */
  if (pathname === '/sso/start') {
    const to = String(url.searchParams.get('to') || '');
    const SSO_ORIGINS = String(process.env.SSO_ORIGINS || 'https://xuecha.org,https://test.xuecha.org')
      .split(',').map(x => x.trim().replace(/\/+$/, '')).filter(Boolean);
    /* 只认「白名单源 + /sso-cb」开头的绝对地址 */
    const hit = SSO_ORIGINS.find(o => to.startsWith(o + '/sso-cb'));
    if (!hit) return text(res, 'bad to', null, 400);

    const addQ = (u, kv) => u + (u.includes('?') ? '&' : '?') + kv;
    const me = await session(req);
    if (!me) {
      /* 没登录也要回去，但只带 code=none —— 不弹登录页，不打扰 */
      return redirect(res, addQ(to, 'code=none'), 302);
    }

    let j = null;
    try {
      j = await postJson(ACCOUNTD + '/api/sso/issue', { to: hit }, { cookie: req.headers.cookie || '' });
    } catch (e) { j = null; }
    if (!j || !j.ok || !j.code) {
      return redirect(res, addQ(to, 'code=none&err=' + encodeURIComponent((j && j.err) || '签票失败')), 302);
    }
    return redirect(res, addQ(to, 'code=' + encodeURIComponent(j.code)), 302);
  }

  /* ══════════════════════════════════════════════════════════════════════════
     SSO 客户端：接票与兑票（2026-11-28）
     ----------------------------------------------------------------------------
     流程（以 xuecha.org 为例）：
       ① 未登录且有 SSO_AUTO=1 → 302 到本站 /sso?to=<当前路径>
       ② /sso 跳到 https://laolv.org/sso/start?to=<本站 /sso-cb?to=路径>
       ③ laolv.org 有会话就带 code 回来，没有就带 code=none
       ④ /sso-cb 拿 code + 服务端密钥向账号中心换一个新 session，
          种在**本站域**下（.xuecha.org），然后 302 回原路径

     ★★ 为什么不能让浏览器自己调 /api/sso/redeem：
        那等于把"用票换 token"的权限交给任意网页 —— 票一旦出现在 URL 里
        （浏览历史、Referer、截图），任何人拿到都能换到会话。
        兑换必须发生在**服务端**，并且要 CHANNEL_ADMIN_KEY。

     ★★ `to` 只接受**站内路径**（以单个 / 开头）：这是防开放重定向。
        接受绝对 URL 的话，`/sso?to=https://钓鱼站` 会把人送出去。

     ★ `sso_probe` 这个 cookie 是"试过了"的标记（24h，非 HttpOnly）：
        没有它的话，没登录的访客**每次**打开页面都要绕一圈 laolv.org（多一次往返）。
        有它就把往返限制成"一天一次"。它不含任何身份信息，只是 1。
     ══════════════════════════════════════════════════════════════════════════ */
  if (pathname === '/sso' || pathname === '/sso-cb') {
    const localPath = (v) => {
      const t = String(v || '/').trim();
      /* 站内路径：以单个 / 开头，且不是 //（协议相对）也不含反斜杠 */
      return (/^\/(?!\/)/.test(t) && !t.includes('\\')) ? t.slice(0, 500) : '/';
    };
    const to = localPath(url.searchParams.get('to'));
    /* ★★ 不许有内置 hub 域名（2026-12-11，G1 闸门抓出）：
       原来默认值是 `https://laolv.org`，于是**独立部署**的站一打开 /sso 就被送到
       别人的域名去登录。多站共用登录态时才配 SSO_HUB —— 那是部署方的选择，
       不是发行版的默认。留空 = 本站自己渲染登录页（单站模式，正确行为）。 */
    const SSO_HUB = String(process.env.SSO_HUB || '').replace(/\/+$/, '');
    const setProbe = 'sso_probe=1; Path=/; Max-Age=86400; SameSite=Lax';

    if (pathname === '/sso') {
      /* 没配 hub：本站就是登录入口，别往外跳（跳出去就是一个空气域名）。 */
      if (!SSO_HUB) return redirect(res, '/login?back=' + encodeURIComponent(to), 302);
      const me0 = await session(req);
      if (me0) { const h = { Location: to, 'Cache-Control': 'no-store' }; res.writeHead(302, h); return res.end(); }
      const cb = ORIGIN + '/sso-cb?to=' + encodeURIComponent(to);
      const h = {
        Location: SSO_HUB + '/sso/start?to=' + encodeURIComponent(cb),
        'Cache-Control': 'no-store',
      };
      res.writeHead(302, h); return res.end();
    }

    /* /sso-cb */
    const code = String(url.searchParams.get('code') || '');
    if (!code || code === 'none') {
      res.writeHead(302, { Location: to, 'Cache-Control': 'no-store', 'Set-Cookie': setProbe });
      return res.end();
    }
    const KEY = String(process.env.CHANNEL_ADMIN_KEY || '');
    let j = null;
    try {
      j = await postJson(ACCOUNTD + '/api/sso/redeem', { code, origin: ORIGIN },
        { 'x-channel-key': KEY });
    } catch (e) { j = null; }

    if (j && j.ok && j.token) {
      const ua = String(req.headers['user-agent'] || '').slice(0, 300);
      try { UD.remember({ ...j.user, userAgent: ua }); } catch (e) { /* 镜像表写不进去不影响登录 */ }
      const dom = cookieDomain();
      const ck = [
        `lvsess=${j.token}; Path=/; Max-Age=${30 * 86400}; HttpOnly; SameSite=Lax; Secure`
          + (dom ? '; Domain=' + dom : ''),
        setProbe,
      ];
      res.writeHead(302, { Location: to, 'Cache-Control': 'no-store', 'Set-Cookie': ck });
      return res.end();
    }
    /* 兑票失败：设 probe（不反复重试）+ 回原页，让用户自己决定要不要手动登录 */
    res.writeHead(302, {
      Location: to + (to.includes('?') ? '&' : '?') + 'sso=fail',
      'Cache-Control': 'no-store', 'Set-Cookie': setProbe,
    });
    return res.end();
  }

  if (route.kind === 'logout' && AUTH_LOCAL) {
    try { LA.logout(LA.db(), req.headers.cookie || ''); } catch (e) { /* ignore */ }
    const backOut = safeBack(url.searchParams.get('back'), '/');
    res.writeHead(302, { Location: backOut, 'Cache-Control': 'no-store',
      'Set-Cookie': LA.cookieHeader('', cookieDomain()) });
    return res.end();
  }
  if (route.kind === 'logout') {
    const r = await AUTH.forward('logout', {}, ACCOUNTD, req.headers.cookie || '');
    const backOut = safeBack(url.searchParams.get('back'), '/');
    const heads = { Location: backOut, 'Cache-Control': 'no-store' };
    /* ★★ 2026-11-28 修：原来写死 `.laolv.org`，而 xuecha.org 的会话在 `.xuecha.org`
       → **在学茶网点"退出"清的是别人的域，自己域的 cookie 还在，刷新依然登录着**。
       改成"本站域 + 上一级域"都清一遍（两个都清不会出错，多余的只是无害的失效指令），
       这样从哪来都能退干净。 */
    const dom = cookieDomain();
    heads['Set-Cookie'] = [
      ...((r && r.setCookie) || []),
      'lvsess=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax',
      `lvsess=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax${dom ? '; Domain=' + dom : ''}`,
      'lvsess=; Path=/; Domain=.laolv.org; Max-Age=0; HttpOnly; SameSite=Lax',
      'lvsess=; Path=/account-api; Max-Age=0; HttpOnly; SameSite=Lax',
    ];
    res.writeHead(302, heads);
    res.end();
    return;
  }

  if (route.kind === 'login' || route.kind === 'register') {
    const back = safeBack(url.searchParams.get('back'), '/');
    /* ★ 已登录的人不该再看到登录/注册表单（2026-12-05 老吕实测踩到）：
       「我已经登陆，开通二级域名这，又给我去注册，这是什么逻辑？」
       论坛首页那个「你的名字 .chake.org [开通]」表单 action 写死 /register，
       已登录用户填完名字点「开通」→ 又落到注册页，第一步白做。
       地址栏、收藏夹、别站外链都能直接打开 /register，所以只改入口不够，
       必须在这里兜住 —— 出口改一处，入口有无数个。
       ★ 落到 /domains 而不是首页：他要做的事是"开通博客"，把他丢回首页
         等于让他再找一遍入口。?sub= 一起带过去，刚填的名字不能白填。
       ★ 单博客站（laolv/xuecha/kangri）没有"我的博客"这件事，回落 back。
       ★ 只拦 GET：POST 是"确实在提交表单"，放行更安全（万一他要换账号登录，
         或者会话里有脏数据，硬拦会把人卡在这里出不去）。 */
    if (req.method === 'GET' || req.method === 'HEAD') {
      const done = await session(req);
      if (done) {
        const sub0 = String(url.searchParams.get('sub') || '').trim().slice(0, 20);
        const to = (route.kind === 'register' && BH.baseDomain())
          ? '/domains' + (sub0 ? '?sub=' + encodeURIComponent(sub0) : '')
          : back;
        return redirect(res, to, 302);
      }
    }
    if (req.method === 'POST') {
      return handleLoginPost(req, res, url, back, route.kind);
    }
    /* ★ `?sub=` 预填（2026-12-04 茶客）：论坛首页那三个格子
       「你的名字 .chake.org [开通]」提交到这里。三个格子必须真的带上值 ——
       填完名字再跳到注册页发现要重填一遍，等于第一步白做（老吕的产品观：
       用户拿到的东西要能直接用）。值只用来预填，不做任何权限判断：
       子域到底能不能用，仍由 P1 的子域校验说了算。 */
    const sub = String(url.searchParams.get('sub') || '').trim().slice(0, 20);
    return html(res, AUTH.page({ kind: route.kind, back, build: BUILD, origin: ORIGIN, lang, sub }), 200);
  }
  if (route.kind === 'user') {
    return handleUserCenter(req, res, url, route, lang);
  }
  /* ══════════════════════════════════════════════════════════════════════════
     开通与收费（2026-12-07 老吕第 1 条）
     --------------------------------------------------------------------------
     老吕：「茶企收费 399 元一年，博客 199 一年。现在促销都茶企 199 元一年，
            博客 99 元一年。支付宝收款：ynwuse@qq.com，付款后截图上传，
            把这个流程做好，要第一时间推送给我。」

     链路：/pricing → /upgrade（下单）→ /order/<单号>（付款+传图）→
           后台审核 → 开通 → 推送

     ★ 每一步都要登录，而且**只能看自己的单**。
       单号是 6 位随机十六进制，猜不到别人的；但仍然加归属校验，
       因为"猜不到"不等于"不该拦"。
     ══════════════════════════════════════════════════════════════════════════ */
  if (route.kind === 'pricing') {
    const me0 = await session(req).catch(() => null);
    const v = require('./lib/order-page').pricingPage({
      me: me0, base: String(BH.baseDomain() || ''),
    });
    return renderView(res, v, {
      me: me0, url, lang, canonical: ORIGIN + '/pricing', index: true,
    });
  }

  if (route.kind === 'upgrade') {
    const me0 = await session(req).catch(() => null);
    const wantKind = route.kindArg === 'corp' ? 'corp' : 'blog';
    if (!me0) {
      /* ★ site 也要带回去：/domains 上是按站点点的「绑域名」，
         丢了它回来只能按形态猜一个 —— 两个同形态的站会猜错。 */
      const sid0 = Number(route.site) || 0;
      return redirect(res, '/login?back=' + encodeURIComponent(
        '/upgrade?kind=' + wantKind + (sid0 ? '&site=' + sid0 : '')));
    }
    const BIL = require('./lib/billing');
    const mine = blogsOfUser(me0.id);
    /* 要升级哪一个：优先 ?site=<id>，否则按形态取第一个匹配的站 */
    let row = null;
    const sid = Number(route.site) || 0;
    if (sid) row = mine.find(b => Number(b.id) === sid) || null;
    if (!row) row = mine.find(b => (String(b.kind || '') === 'corp' ? 'corp' : 'blog') === wantKind) || null;
    /* 还没有这个形态的站 → 先去 /domains 开一个（免费），开完再回来升级 */
    if (!row) {
      return redirect(res, '/domains?preset=' + encodeURIComponent(wantKind)
        + '&warn=' + encodeURIComponent('先免费开一个' + (wantKind === 'corp' ? '企业站' : '茶博客') + '，开好之后再升级到自有域名'));
    }
    const c = BIL.create({ blog_id: Number(row.id), user_id: Number(me0.id) });
    if (!c.ok) {
      return redirect(res, '/domains?warn=' + encodeURIComponent(c.err || '下单没成功'));
    }
    return redirect(res, '/upgrade/' + encodeURIComponent(c.order.order_no), 303);
  }

  if (route.kind === 'order') {
    const me0 = await session(req).catch(() => null);
    if (!me0) {
      return redirect(res, '/login?back=' + encodeURIComponent('/upgrade/' + route.no));
    }
    const BIL = require('./lib/billing');
    const o = BIL.byNo(route.no);
    if (!o) return text(res, 'not found', null, 404);
    /* ★ 只有本人的单能看。管理员也放行（他要按单号查一件事时方便）。 */
    const isOwner = Number(o.user_id) === Number(me0.id);
    if (!isOwner && String(me0.role || '') !== 'admin') {
      return text(res, 'forbidden', null, 403);
    }
    const v = require('./lib/order-page').orderPage({
      order: o, base: String(BH.baseDomain() || ''), me: me0,
      warn: String(url.searchParams.get('warn') || ''),
      ok: String(url.searchParams.get('ok') || ''),
    });
    return renderView(res, v, { me: me0, url, lang, canonical: ORIGIN + '/upgrade/' + route.no });
  }

  /* ── 会员订阅下单（2026-12-12，P2-2）──────────────────────────────────
     ★ 这里只做一件事：建单，然后 303 跳到 `/upgrade/<单号>`。
       收钱、传截图、看进度**全部复用已有的订单页**（lib/order-page.js）——
       会员单只是多一个 kind。在这儿另写一套收款界面，等于要维护两条
       "用户真的在付钱"的路径，而漏改的那条一定是在用的那条。
     ★ 幂等由 billing.create 兜：同一个人同一个站已有未完成单时返回原单，
       所以连点三次「订阅」不会生成三张待审单（审核员会被重复单淹没）。 */
  if (route.kind === 'member' && req.method === 'POST') {
    if (route.act !== 'order') return text(res, 'not found', null, 404);
    /* 同 GET 的门禁（2026-12-11）：没有付费内容时，连"下单"这条路也不该存在。
       ★ 只在 GET 上拦是不够的 —— 入口有无数个，POST 可以直接构造。
       判据与上面那条**必须是同一处判断**，否则哪天改了这边忘了那边，
       就会出现"页面 404 了，但接口还能下单"这种更难查的半死状态。 */
    let paidPost = 0;
    try { paidPost = PW.paidCount(Number((BH.current() || {}).id) || 1); } catch (e) { paidPost = 0; }
    if (paidPost <= 0) return text(res, 'not found', null, 404);

    const meM = await session(req).catch(() => null);
    if (!meM) return redirect(res, '/login?back=' + encodeURIComponent('/member'));
    const blogM = BH.current() || { id: 1 };
    const rM = require('./lib/billing').create({
      blog_id: Number(blogM.id) || 1, user_id: Number(meM.id), kind: 'member',
    });
    if (!rM.ok) {
      return redirect(res, '/member?warn=' + encodeURIComponent(rM.err || '下单没成功'), 303);
    }
    return redirect(res, '/upgrade/' + encodeURIComponent(rM.order.order_no), 303);
  }

  if (route.kind === 'order_proof') {
    if (req.method !== 'POST') return text(res, 'method not allowed', null, 405);
    const me0 = await session(req).catch(() => null);
    if (!me0) return redirect(res, '/login?back=' + encodeURIComponent('/upgrade/' + route.no));
    const BIL = require('./lib/billing');
    const o = BIL.byNo(route.no);
    if (!o) return text(res, 'not found', null, 404);
    if (Number(o.user_id) !== Number(me0.id) && String(me0.role || '') !== 'admin') {
      return text(res, 'forbidden', null, 403);
    }
    const backTo = '/upgrade/' + encodeURIComponent(route.no);

    /* ── 收图 ──────────────────────────────────────────────────────────
       ★ 用 readRaw + multipart：浏览器带文件时一定是 multipart/form-data，
         readForm（urlencoded）会把图片字节按 UTF-8 解，图就废了。 */
    let f = {};
    let file = null;
    try {
      const raw = await readRaw(req, 12 * 1024 * 1024);
      const MP = require('./lib/multipart');
      const parsed = MP.parse(raw, req.headers['content-type']);
      f = parsed.fields || {};
      file = (parsed.files || []).find(x => x.field === 'proof') || null;
    } catch (e) {
      console.error('[order/proof] 收图失败：' + (e && e.message));
      return redirect(res, backTo + '?warn=' + encodeURIComponent(
        e && /too large/i.test(e.message) ? '图片太大（上限 12MB），压一下再传' : '传图没成功，再试一次'), 303);
    }
    if (!file || !file.data || !file.data.length) {
      return redirect(res, backTo + '?warn=' + encodeURIComponent('没收到图片，重新选一张'), 303);
    }
    const ext = (String(file.filename || '').split('.').pop() || '').toLowerCase().replace(/[^a-z0-9]/g, '');
    const sniff = require('./lib/admin-api').sniffImage(file.data);
    if (!sniff) {
      return redirect(res, backTo + '?warn=' + encodeURIComponent('这不是一张图片，换一张截图'), 303);
    }
    /* ★ 老吕铁律：所有上传图片一律转 webp。转不了要留证据，但不挡用户。 */
    let buf = file.data;
    let outExt = sniff || ext || 'png';
    try {
      const w = await require('./lib/webp').toWebp(file.data, sniff || ext || 'png');
      buf = w.buf; outExt = w.ext || outExt;
      if (!w.converted && w.why && w.why !== 'already-webp') {
        console.error('[order/proof] 转 webp 未成功（按原格式存）：' + w.why);
        require('./lib/webp').noteIfFailed(w.why);
      }
    } catch (e) {
      console.error('[order/proof] webp 异常（按原格式存）：' + (e && e.message));
    }
    let saved;
    try {
      saved = require('./lib/admin-api').saveImage(buf, outExt, '付款凭证');
    } catch (e) {
      console.error('[order/proof] 落盘失败：' + (e && e.message));
      return redirect(res, backTo + '?warn=' + encodeURIComponent('存图没成功，再试一次'), 303);
    }
    const r = BIL.markProof(Number(o.id), saved.url, f.payer || '', f.note || '');
    if (!r.ok) {
      return redirect(res, backTo + '?warn=' + encodeURIComponent(r.err || '没记上'), 303);
    }
    /* ★★ 推送：站长要知道"有人打钱了"。不 await，绝不让它拖慢上传响应。 */
    try {
      const site = BH.blogById(Number(o.blog_id));
      require('./lib/push').orderReview(r.order, site, String(BH.baseDomain() || ''));
    } catch (e) {
      console.error('[order/proof] 推送失败（订单已入队）：' + (e && e.message));
    }
    console.log('[order/proof] ' + o.order_no + ' 已传凭证 → 待审');
    return redirect(res, backTo + '?ok=' + encodeURIComponent('收到截图了，我在审 —— 通过后会给你发通知'), 303);
  }

  /* 七类主体落地页（2026-12-07 老吕第 3 条：/chalou 这种）
     ★ 缺模块不许 500：require 失败时给 404，页面本身要能打开。 */
  if (route.kind === 'segment') {
    const me0 = await session(req).catch(() => null);
    /* ★ 只在门户主机上出这七页（2026-12-07）：它们是**产品页**，
       带着"免费开通企业站"的按钮。客户自己的企业站不该在 /chalou 上
       看到我们的广告 —— 三种主机放行：无子域、频道主机、取不到作用域。 */
    let gateOk = true;
    try {
      const cur = BH.current();
      if (cur && String(cur.subdomain || '')) {
        gateOk = String(require('./lib/db').opt('corp.channel_home', '0') || '0') === '1';
      }
    } catch (e) { gateOk = true; }
    if (!gateOk) return text(res, 'not found', null, 404);
    let v = null;
    try {
      v = require('./lib/segment-page').page({
        slug: route.slug, me: me0, base: String(BH.baseDomain() || ''),
      });
    } catch (e) {
      console.error('[segment] ' + route.slug + ' 渲染失败：' + (e && e.message));
      v = null;
    }
    if (!v) return text(res, 'not found', null, 404);
    return renderView(res, v, {
      me: me0, url, lang, canonical: ORIGIN + '/' + route.slug, index: true,
    });
  }

  /* 申领/查看我的博客地址（2026-12-04 老吕第 2 条） */
  if (route.kind === 'domains') {
    return handleDomains(req, res, url, route, lang);
  }

  /* 邮件订阅 / 退订（2026-12-12，P1-7） */
  if (route.kind === 'subscribe' || route.kind === 'unsubscribe') {
    return handleSubscribe(req, res, url, route, lang);
  }

  if (route.kind === 'comment') {
    if (req.method !== 'POST') return text(res, 'method not allowed', null, 405);
    return handleCommentPost(req, res);
  }

  if (route.kind === 'comment_vote') {
    if (req.method !== 'POST') return text(res, 'method not allowed', null, 405);
    return handleVotePost(req, res);
  }

  /* 企业站留言提交（2026-12-02）。★ 只对 coral 启用的站存在：
     match() 返回 null 时根本不会走到这里。
     ★★ 两种编码都收（2026-12-02 第二版）：招聘投递要带简历/照片，
        浏览器表单会自动用 multipart/form-data。原来只会 readForm（urlencoded），
        带附件的提交到这里解析出**空对象**，于是每个必填项都报"请填写" ——
        客户看图以为表单坏了，其实是编码没接住。 */
  /* 门店预约提交（2026-12-07）。★ 只收 urlencoded：
     预约表没有附件，用 multipart 会白白多一层解析，还给上传口开了个缝。 */
  /* ★★ 只拦 POST（2026-12-07 修）：原来这段写成"kind 对上就只许 POST"，
     GET /booking 直接吃了一个 405 —— 页面一次都打不开。
     正确形态是 corp_inquiry 那样「POST 才处理，GET 放行到下面的渲染」，
     只不过它下面紧跟着的渲染路径也必须认得这个 kind（见 case 白名单）。 */
  if (route.kind === 'corp_booking' && req.method === 'POST') {
    let body = {};
    try {
      body = await readForm(req, 16 * 1024);
    } catch (e) {
      return redirect(res, '/booking?err=' + encodeURIComponent('提交太慢或太大，再试一次'), 303);
    }
    const r = require('./lib/store-views').submit(body);
    return redirect(res, (r && r.redirect) || '/booking', 303);
  }

  if (route.kind === 'corp_inquiry') {
    if (req.method !== 'POST') return text(res, 'method not allowed', null, 405);
    try {
      const CR = require('./lib/corp-route');
      const ctype = String(req.headers['content-type'] || '').toLowerCase();
      let body = {};
      let files = [];
      if (ctype.includes('multipart/form-data')) {
        /* 3 个附件 × 5MB + 文字，给 24MB 上限；超了直接断开，不占内存 */
        const raw = await readRaw(req, 24 * 1024 * 1024);
        const MP = require('./lib/multipart');
        const r = MP.parse(raw, req.headers['content-type']);
        body = r.fields || {};
        files = r.files || [];
      } else {
        /* 32KB：默认 8KB 装不下「需求说明」写满 2000 字 + 其他字段 */
        body = await readForm(req, 32768);
      }
      const r = CR.handleSubmit(req, res, url, body, files);
      if (r && r.redirect) return redirect(res, r.redirect, 303);
      return text(res, '提交失败', null, 400);
    } catch (e) {
      console.error('[blogsrv] corp inquiry', e && e.message);
      /* 附件太大是客户能理解的原因，别给一个光秃秃的 500 */
      if (/too large|超过/.test(String(e && e.message))) {
        return text(res, '附件太大，单个请控制在 5MB 以内', null, 413);
      }
      return text(res, '提交失败', null, 500);
    }
  }

  if (pathname === '/install') {
    const INSTALL = require('./lib/install');

    if (req.method === 'POST') {
      if (!sameOrigin(req)) return text(res, 'forbidden', null, 403);
      const f = await readForm(req, 32 * 1024);
      const step = Number(f.step) || 1;
      const go = String(f.go || 'next');
      const A = require('./lib/admin-db');
      const INST = require('./lib/installed');

      if (go === 'back') {
        return html(res, INSTALL.page({
          step: Math.max(step - 1, 1),
          form: {
            siteName: f.siteName, subtitle: f.subtitle,
            modules: [].concat(f.modules || []),
            username: f.username, email: f.email,
          },
        }));
      }

      if (step === 1) {
        const name = String(f.siteName || '').trim().slice(0, 40);
        if (!name) {
          return html(res, INSTALL.page({
            step: 1, err: '站点名不能为空 —— 它会显示在每一页的标题里。',
            form: { siteName: f.siteName, subtitle: f.subtitle },
          }), 400);
        }
        return html(res, INSTALL.page({
          step: 2,
          form: { siteName: name, subtitle: String(f.subtitle || '').slice(0, 80) },
        }));
      }

      if (step === 2) {
        const mods = installModules(f, INST);
        if (!mods.length) {
          return html(res, INSTALL.page({
            step: 2, err: '至少选一种形态 —— 只装「核心」的后台没有内容可管。',
            form: { siteName: f.siteName, subtitle: f.subtitle, modules: [] },
          }), 400);
        }
        return html(res, INSTALL.page({
          step: 3,
          form: { siteName: f.siteName, subtitle: f.subtitle, modules: mods },
        }));
      }

      /* 密码留空 = 让账号系统生成一次性口令（P0-12）。自己填的走强度校验 ——
         本地模式在 admin-users-local 里做，账号中心模式由 accountd 的 checkStrength 做，
         这里只挡最短的那几种（"admin""12345678"），错误信息更直白。 */
      const rawPw = String(f.pw || '');
      if (rawPw) {
        const uname = String(f.username || '').trim();
        const bad = rawPw.length < 8 ? '密码至少 8 位。'
          : /^(admin|password|12345678|123456789|qwertyui|letmein1|11111111)$/i.test(rawPw) ? '这个密码太常见了，换一个。'
            : (uname && rawPw.toLowerCase() === uname.toLowerCase()) ? '密码不能和账号一样。'
              : '';
        if (bad) {
          return html(res, INSTALL.page({
            step: 3, err: bad,
            form: { siteName: f.siteName, subtitle: f.subtitle, modules: [].concat(f.modules || []), username: f.username, email: f.email },
          }), 400);
        }
      }
      const r = await require('./lib/admin-users').act('', {
        op: 'create',
        username: String(f.username || '').trim(),
        email: String(f.email || '').trim(),
        pw: rawPw,
        role: 'admin',
      });

      if (!r.ok) {
        return html(res, INSTALL.page({
          step: 3, err: r.err || '账号没建成',
          form: { siteName: f.siteName, subtitle: f.subtitle, modules: [].concat(f.modules || []), username: f.username, email: f.email },
        }), 400);
      }

      try {
        A.setOption('site.name', String(f.siteName || '').slice(0, 40));
        A.setOption('site.subtitle', String(f.subtitle || '').slice(0, 80));
        /* ★ 与第 2 步同一个函数算模块（2026-12-03）：
           两处各算一遍，早晚不一致 —— "向导显示装了企业站，库里是博客"这种错
           排查起来要半天。installModules() 是唯一实现。 */
        const mods = installModules(f, INST);
        A.setOption('admin.modules', mods.join(','));
        INST.bust();
        A.setOption('install.done_at', new Date().toISOString().slice(0, 19));
      } catch (e) {
        console.error('[install] 写设置失败', e && e.message);
      }

      require('./lib/audit').log({
        me: { username: String(f.username || '') }, ip: clientIp(req),
        action: 'install.done', target: String(f.siteName || ''),
        detail: '模块：' + installModules(f, INST).join(','),
      });

      /* ★ P0-12：不再直接跳登录页 —— 先把一次性口令给用户看一眼（只此一次）。
         自己填了密码的人也不吃亏：那一屏会说明"用你定的密码登录即可"。 */
      return html(res, INSTALL.donePage({
        siteName: String(f.siteName || ''),
        username: String(f.username || ''),
        password: r.password || '',
      }), 200);
    }

    if (!INSTALL.needed()) return redirect(res, '/admin', 303);
    return html(res, INSTALL.page({ step: 1 }));
  }

  if (pathname.startsWith('/admin-api/')) {
    const me = await session(req);
    /* scope 必须由这里算（不是 admin-api 自己算）：
       同一份判断只能有一处实现 —— 与下面 /admin 的闸门共用 adminScope，
       否则"接口说能改、页面说不能"，或者反过来，两边口径一分叉就出事。 */
    return ADMIN_API.handle({ req, res, url, me, scope: adminScope(me) });
  }
  if (pathname === '/admin' || pathname.startsWith('/admin/')) {
    /* 邮件订阅后台（2026-12-12，P1-7）
       ------------------------------------------------------------------
       两个地址，都在 ADMIN.page **之前**截走（page 只会渲染 GET 页面）：
         GET  /admin/subscribers.csv  导出名单
         POST /admin/subscribers/do   立即发一批 / 删一个 / 重发确认信
       ★ CSV 是 GET 但**不是公开文件**：它必须走同一套 session + 角色校验。
         把导出做成"/data/xxx.csv 静态文件"是最常见的泄漏 —— 一个没加鉴权的
         URL 就能把整个名单拉走，而 robots.txt 之外没人会注意到它被收录了。 */
    if (pathname === '/admin/subscribers.csv') {
      if (req.method !== 'GET') return text(res, 'method not allowed', null, 405);
      const meC = await session(req);
      if (!meC) return redirect(res, '/login?back=' + encodeURIComponent('/admin/subscribers'));
      if (meC.role !== 'admin' && meC.role !== 'editor') return html(res, ADMIN.forbidden(meC), 403);
      const SUBc = require('./lib/subscribe');
      const bidC = (() => { try { return Number(require('./lib/blog-host').blogId()) || 1; } catch (e) { return 1; } })();
      const body = SUBc.csv(bidC);
      res.writeHead(200, {
        'Content-Type': 'text/csv; charset=utf-8',
        /* filename 用 ASCII：中文文件名在部分浏览器里会变成乱码或直接丢掉 */
        'Content-Disposition': `attachment; filename="subscribers-${new Date().toISOString().slice(0, 10)}.csv"`,
        /* ★ 名单绝不进任何缓存：共享代理缓存住一份 CSV，下一个访客就能拿到全部邮箱 */
        'Cache-Control': 'no-store',
      });
      return res.end(body);
    }
    if (pathname === '/admin/subscribers/do') {
      if (req.method !== 'POST') return text(res, 'method not allowed', null, 405);
      if (!sameOrigin(req)) return text(res, 'forbidden', null, 403);
      const meS = await session(req);
      if (!meS) return redirect(res, '/login?back=' + encodeURIComponent('/admin/subscribers'));
      if (meS.role !== 'admin' && meS.role !== 'editor') return html(res, ADMIN.forbidden(meS), 403);
      const fS = await readForm(req);
      const rS = await require('./lib/admin-subscribe').handlePost({ me: meS, url }, fS);
      return redirect(res, rS.redirect, 303);
    }

    if (pathname === '/admin/bbs/do') {
      if (req.method !== 'POST') return text(res, 'method not allowed', null, 405);
      return handleBbsDo(req, res);
    }

    /* 企业站后台操作（2026-12-02）：区块上移下移开关、留言标记、表单、企业信息。
       ★ 与 /admin/bbs/do 同一套模式：普通表单 POST → 处理 → 302 回列表。
         不走 /admin-api/ 是因为这些是「整页表单」，不是 fetch。 */
    if (pathname === '/admin/corp/do') {
      if (req.method !== 'POST') return text(res, 'method not allowed', null, 405);
      if (!sameOrigin(req)) return text(res, 'forbidden', null, 403);
      const me1 = await session(req);
      if (!me1) return redirect(res, '/login?back=' + encodeURIComponent('/admin/corp'));
      if (me1.role !== 'admin' && me1.role !== 'editor') {
        return html(res, ADMIN.forbidden(me1), 403);
      }
      return handleCorpDo(req, res, me1);
    }

    /* 插件操作（2026-12-03）：保存开关/位置/设置、门店增删、清空统计。
       ★ 权限与企业站后台一致（admin/editor）—— 插件是"站点内容"，
         不是"服务器权限"，不该只有超管能改。 */
    if (pathname === '/admin/corp/plugin/do') {
      if (req.method !== 'POST') return text(res, 'method not allowed', null, 405);
      if (!sameOrigin(req)) return text(res, 'forbidden', null, 403);
      const meP = await session(req);
      if (!meP) return redirect(res, '/login?back=' + encodeURIComponent('/admin/corp/plugin'));
      if (meP.role !== 'admin' && meP.role !== 'editor') {
        return html(res, ADMIN.forbidden(meP), 403);
      }
      const fp = await readForm(req);
      try {
        const r = require('./lib/admin-plugins').handlePluginPost(null, fp, meP);
        if (r && r.redirect) return redirect(res, r.redirect, 303);
      } catch (e) {
        console.error('[plugins] 后台操作失败', e && e.stack || e);
        return redirect(res, '/admin/corp/plugin?err=' + encodeURIComponent('操作失败：' + (e && e.message)), 303);
      }
      return redirect(res, '/admin/corp/plugin', 303);
    }

    /* AI 待审（2026-12-04）：保留 / 下架 / 改错重发。
       与企业站后台同一套模式：整页表单 POST → 处理 → 303 回列表。
       ★ 权限跟"改内容"对齐（admin/editor），不是只有超管 ——
         下架一篇文章是内容判断，不是服务器操作。 */
    if (pathname === '/admin/ai/do') {
      if (req.method !== 'POST') return text(res, 'method not allowed', null, 405);
      if (!sameOrigin(req)) return text(res, 'forbidden', null, 403);
      const meA = await session(req);
      if (!meA) return redirect(res, '/login?back=' + encodeURIComponent('/admin/ai'));
      if (meA.role !== 'admin' && meA.role !== 'editor') return html(res, ADMIN.forbidden(meA), 403);
      const fp = await readForm(req);
      const r = require('./lib/admin-ai').handlePost(fp, meA);
      try {
        require('./lib/audit').log({
          me: meA, ip: clientIp(req), action: 'ai.review',
          target: 'ai_review#' + (fp.id || ''), detail: String(fp.act || ''),
        });
      } catch (e) { /* 审计写失败不能挡住操作本身 */ }
      return redirect(res, r.redirect, 303);
    }

    if (pathname === '/admin/backup/do' || pathname === '/admin/modules/do') {
      if (req.method !== 'POST') return text(res, 'method not allowed', null, 405);
      if (!sameOrigin(req)) return text(res, 'forbidden', null, 403);
      const me0 = await session(req);
      if (!me0) return redirect(res, '/login?back=' + encodeURIComponent('/admin'));
      if (me0.role !== 'admin') return html(res, ADMIN.forbidden(me0), 403);

      const f = await readForm(req);
      const AUDIT = require('./lib/audit');
      const INST = require('./lib/installed');

      if (pathname === '/admin/backup/do') {
        const op = String(f.op || '');
        if (op !== 'make') return redirect(res, '/admin/backup?err=' + encodeURIComponent('不认识的操作'));
        try {
          const BA = require('./lib/backup-all');
          const r = await BA.runAll({ keep: 7 });
          const okN = r.items.filter(x => x.ok).length;
          const badN = r.items.filter(x => x.ok === false).length;
          AUDIT.log({
            me: me0, ip: clientIp(req), action: 'backup.all',
            target: r.stamp,
            detail: `成功 ${okN} 个频道${badN ? `，失败 ${badN} 个` : ''}`,
          });
          const q = badN
            ? { err: encodeURIComponent(`备份完成，但有 ${badN} 个频道没备成（见下表）`), made: r.stamp }
            : { made: r.stamp };
          return redirect(res, '/admin/backup?' + new URLSearchParams(q).toString());
        } catch (e) {
          console.error('[backup]', e && e.stack || e);
          return redirect(res, '/admin/backup?err=' + encodeURIComponent('备份失败：' + (e && e.message)));
        }
      }

      const key = String(f.key || '');
      const op = String(f.op || '');

      /* ★ force / unforce：把被 hideWith 藏掉的菜单强行显示（2026-12-03）
         ------------------------------------------------------------------
         不校验 key 是不是"某个模块的菜单项" —— 因为它可能是子项、也可能将来改名。
         只校验字符集，然后写进 options.admin.menu_force。
         ★ 为什么要这个后门：hideWith 是我们猜的（"页面与专页重复"），
           猜错了客户得能自己改回来，而不能来求我们改代码。 */
      if (op === 'force' || op === 'unforce') {
        if (!/^[a-z][a-z0-9_-]{0,30}$/.test(key)) {
          return redirect(res, '/admin/modules?err=' + encodeURIComponent('操作参数不对'));
        }
        const ADB = require('./lib/admin-db');
        let list = String(ADB.getOption('admin.menu_force') || '').trim()
          .split(',').map(x => x.trim()).filter(Boolean);
        if (op === 'force') { if (!list.includes(key)) list.push(key); }
        else list = list.filter(x => x !== key);
        ADB.setOption('admin.menu_force', list.join(','));
        AUDIT.log({ me: me0, ip: clientIp(req), action: 'menu.' + op, target: key, detail: list.join(',') });
        return redirect(res, '/admin/modules?msg=' + encodeURIComponent(
          op === 'force' ? '已强制显示，左侧菜单里能看到它了' : '已恢复自动隐藏'));
      }

      if (!INST.MODULES[key]) return redirect(res, '/admin/modules?err=' + encodeURIComponent('没有这个模块'));
      if (INST.MODULES[key].always) return redirect(res, '/admin/modules?err=' + encodeURIComponent('核心模块不能卸载'));

      let cur = INST.resolve().installed.filter(k => !INST.MODULES[k].always);
      if (op === 'install') {
        if (cur.includes(key)) return redirect(res, '/admin/modules?msg=' + encodeURIComponent('已经装了'));
        cur.push(key);
      } else if (op === 'remove') {
        if (String(f.confirm) !== 'yes') return redirect(res, '/admin/modules?err=' + encodeURIComponent('卸载要勾选确认'));
        const dependents = cur.filter(k => k !== key && (INST.MODULES[k].requires || []).includes(key));
        if (dependents.length) {
          const names = dependents.map(k => (INST.MODULES[k].name || k)).join('、');
          return redirect(res, '/admin/modules?err=' + encodeURIComponent(`「${names}」还依赖它，先卸掉那个`));
        }
        cur = cur.filter(k => k !== key);
      } else {
        return redirect(res, '/admin/modules?err=' + encodeURIComponent('不认识的操作'));
      }

      require('./lib/admin-db').setOption('admin.modules', cur.join(','));
      INST.bust();
      AUDIT.log({ me: me0, ip: clientIp(req), action: 'module.' + op, target: key, detail: cur.join(',') });
      ADMIN.refreshStatus().catch(() => {});
      return redirect(res, '/admin/modules?msg=' + encodeURIComponent(
        op === 'install' ? `已启用「${INST.MODULES[key].name}」，菜单里已经出现` : `已卸载「${INST.MODULES[key].name}」（数据还在）`));
    }

    if (pathname === '/admin/backup/download') {
      const me0 = await session(req);
      if (!me0 || me0.role !== 'admin') return text(res, 'forbidden', null, 403);
      const BA = require('./lib/backup-all');
      const s = String(url.searchParams.get('s') || '');
      const f = String(url.searchParams.get('f') || '');
      const full = BA.fileIn(s, f);
      if (!full) return text(res, 'not found', null, 404);
      let st;
      try { st = fs.statSync(full); } catch (e) { return text(res, 'not found', null, 404); }
      res.writeHead(200, {
        'content-type': /\.json$/i.test(f) ? 'application/json; charset=utf-8' : 'application/octet-stream',
        'content-length': st.size,
        'content-disposition': `attachment; filename="${require('path').basename(f)}"`,
        'cache-control': 'no-store',
      });
      const rs = fs.createReadStream(full);
      rs.on('error', () => { try { res.destroy(); } catch (e) { /* 已断开 */ } });
      return rs.pipe(res);
    }

    if (pathname === '/admin/backup/zip') {
      const me0 = await session(req);
      if (!me0 || me0.role !== 'admin') return text(res, 'forbidden', null, 403);
      const BA = require('./lib/backup-all');
      const s = String(url.searchParams.get('s') || '');
      const found = BA.list().find(x => x.stamp === s);
      if (!found) return text(res, 'not found', null, 404);
      let names = [];
      try { names = fs.readdirSync(found.dir).filter(f => /^[a-z0-9._-]{3,80}$/i.test(f)); } catch (e) { names = []; }
      if (!names.length) return text(res, '这个备份是空的', null, 404);

      res.writeHead(200, {
        'content-type': 'application/zip',
        'content-disposition': `attachment; filename="laolv-backup-${s}.zip"`,
        'cache-control': 'no-store',
      });
      return require('./lib/zip-stream').streamZip(
        names.map(f => ({ file: require('path').join(found.dir, f), name: `laolv-backup-${s}/${f}` })),
        res,
      ).catch(e => {
        console.error('[backup-zip]', e && e.message);
        try { res.destroy(); } catch (e2) { /* 已断开 */ }
      });
    }

    if (pathname === '/admin/users/do') {
      if (req.method !== 'POST') return text(res, 'method not allowed', null, 405);
      if (!sameOrigin(req)) return text(res, 'forbidden', null, 403);
      const me0 = await session(req);
      if (!me0) return redirect(res, '/login?back=' + encodeURIComponent('/admin/users'));
      if (me0.role !== 'admin') return html(res, ADMIN.forbidden(me0), 403);

      const form = await readForm(req);
      const r = await require('./lib/admin-users').act(req.headers.cookie || '', form);
      require('./lib/audit').log({
        me: me0, ip: clientIp(req),
        action: 'user.' + String(form.op || '?'),
        target: 'id=' + String(form.id || form.username || ''),
        detail: r.ok ? (r.msg || '') : ('失败：' + (r.err || '')),
      });
      return redirect(res, '/admin/users?' + new URLSearchParams(
        r.ok ? { msg: r.msg || '已处理' } : { err: r.err || '操作失败' },
      ).toString());
    }

    const me = await session(req);
    if (!me) return redirect(res, '/login?back=' + encodeURIComponent(pathname + url.search));
    /* ★★ P0-12（2026-12-11）：用一次性口令登进来的账号，必须先改密码才能进后台。
       这一层放在 scope 判定**之前** —— 否则先判角色再赶人，中间那段已经能看他该看的东西了。
       ★ 为什么用 428（Precondition Required）而不是 403：不是没权限，
         是"还有一步没做完"，语义不同，排查的人一看就懂。 */
    if (me.mustChangePw) {
      return html(res, `<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>请先修改初始密码</title>
<link rel="stylesheet" href="/tokens.css"><link rel="stylesheet" href="/admin.css">
<meta name="robots" content="noindex,nofollow"></head>
<body class="admin"><main class="inst-wrap">
<div class="inst-brand"><span>还差一步</span></div>
<p class="inst-lead">你现在用的是<b>系统生成的一次性密码</b>。为了站点安全，请先改成你自己的密码，之后就能进后台了。</p>
<div class="anote">「一次性密码」只在装站那一刻显示过一次，很多人会把它存进备忘录一直用 ——
这正是开源站最常见的翻车方式：全世界都知道默认口令长什么样。改一次就好，之后不再问。</div>
<p style="margin:24px 0 0"><a class="abtn" href="/account">去改密码</a>
<a class="abtn abtn-ghost" href="/" style="margin-left:8px">先回首页</a></p>
</main></body></html>`, 428);
    }
    /* ★ 2026-12-04：闸门从「只认超管」改成两档视角（adminScope / adminAllowed）。
       这里必须同时做两件事，缺一件都出事：
         ① 身份：这个人是不是**这个博客的**博主（或主站的超管）
         ② 路径：author 视角只能碰文章/页面/媒体/分类/评论，其余 403
       只做 ① 的后果：博主手打 `/admin/users` 看到全站账号列表。
       只做 ② 的后果：任何登录用户都能进 `/admin/posts`（数据层会给他空列表，
       但那已经是"能进后台"，且 `/admin/posts/new` 能往别人库里写）。 */
    const scope = adminScope(me);
    if (!scope || !adminAllowed(scope, pathname)) {
      return html(res, ADMIN.forbidden(me), 403);
    }

    if (pathname === '/admin/import/apply') {
      if (req.method !== 'POST') return text(res, 'method not allowed', null, 405);
      if (!sameOrigin(req)) return text(res, 'forbidden', null, 403);
      const IMP = require('./lib/admin-import');
      const r = await IMP.handleApply(req, res, me);
      return redirect(res, r.redirect);
    }
    if (pathname === '/admin/import' && req.method === 'POST') {
      if (!sameOrigin(req)) return text(res, 'forbidden', null, 403);
      const IMP = require('./lib/admin-import');
      const r = await IMP.handleUpload(req, res, me, ORIGIN);
      return redirect(res, r.redirect);
    }

    /* 站点的停用 / 恢复（2026-12-07 老吕第 5 条：茶企要有"审核界面"）
       ------------------------------------------------------------------
       只动 blogs.status 一个字段：
         close → 'closed'  → blog-host.resolve() 判 miss → 前台 404
         open  → 'open'    → 立刻恢复
       ★ 为什么白名单只认这两个 op：这是删站/停站的开关，
         多一个 "delete" 就是给未来的自己留一个不可逆的操作。
       ★ 只有平台超管能按（scope.role === 'admin'）：租户博主自己没有
         "停自己站"的入口（adminScope 里对他是 author/editor，到不了这里）。
       ★ 必须清 blog-host 的缓存，否则"已停用"之后前台还能打开 60 秒。 */
    if (pathname === '/admin/sites/act') {
      if (req.method !== 'POST') return text(res, 'method not allowed', null, 405);
      if (scope.role !== 'admin') return text(res, 'forbidden', null, 403);
      if (!sameOrigin(req)) return text(res, 'forbidden', null, 403);
      const f = await readForm(req, 8 * 1024);
      const bid = Number(f.id) || 0;
      const op = String(f.op || '');
      if (!bid || (op !== 'close' && op !== 'open')) {
        return redirect(res, '/admin/blogs?err=' + encodeURIComponent('参数不对'), 303);
      }
      /* 主站自己那一行不许停（id=1 / subdomain 为空）—— 停了整个平台都没了 */
      let sub = '';
      try {
        const db = require('./lib/admin-db').open();
        const row = db.prepare("SELECT id, subdomain FROM blogs WHERE id=?").get(bid);
        if (!row) return redirect(res, '/admin/blogs?err=' + encodeURIComponent('没有这个站点'), 303);
        sub = String(row.subdomain || '');
        if (Number(row.id) === 1 || !sub) {
          return redirect(res, '/admin/blogs?err=' + encodeURIComponent('主站不能停用'), 303);
        }
        db.prepare('UPDATE blogs SET status=? WHERE id=?').run(op === 'close' ? 'closed' : 'open', bid);
      } catch (e) {
        console.error('[sites/act] ' + (e && e.message));
        return redirect(res, '/admin/blogs?err=' + encodeURIComponent('没改成，再试一次'), 303);
      }
      try { BH.forget(sub); } catch (e) { /* 缓存清不掉不影响状态已改 */ }
      require('./lib/audit').log({
        me, ip: clientIp(req), action: 'site.' + op, target: 'id=' + bid + ' ' + sub,
        detail: op === 'close' ? '停用站点' : '恢复站点',
      });
      return redirect(res, '/admin/blogs?msg=' + encodeURIComponent(
        op === 'close' ? ('已停用 ' + sub + '，前台现在打不开') : ('已恢复 ' + sub)), 303);
    }

    /* ── 订单审核（2026-12-07 老吕第 1 条）──────────────────────────────
       只有平台超管能进：这是收钱的地方，租户博主不该看到别人的订单。
       ★ 必须在 adminAllowed 之后（那层已挡了非超管），这里再判一次 role ——
         两道闸，任何一道写错都还有另一道。 */
    if (pathname === '/admin/orders' && scope.role !== 'admin') {
      return text(res, 'forbidden', null, 403);
    }
    if (pathname === '/admin/orders/act') {
      if (req.method !== 'POST') return text(res, 'method not allowed', null, 405);
      if (scope.role !== 'admin') return text(res, 'forbidden', null, 403);
      if (!sameOrigin(req)) return text(res, 'forbidden', null, 403);
      const f = await readForm(req, 8 * 1024);
      const oid = Number(f.id) || 0;
      const op = String(f.op || '');
      const BIL = require('./lib/billing');
      const o = BIL.byId(oid);
      if (!o) return redirect(res, '/admin/orders?err=' + encodeURIComponent('没有这张单'), 303);
      if (op === 'approve') {
        const r = BIL.approve(oid, Number(me.id) || 0, '');
        if (!r.ok) return redirect(res, '/admin/orders?err=' + encodeURIComponent(r.err || '没改成'), 303);
        try {
          const site = BH.blogById(Number(o.blog_id));
          require('./lib/push').orderResult(BIL.byId(oid), site, String(BH.baseDomain() || ''), true, '');
        } catch (e) { console.error('[admin/orders] 通过后通知失败：' + (e && e.message)); }
        require('./lib/audit').log({
          me, ip: clientIp(req), action: 'order.approve',
          target: 'order=' + o.order_no, detail: '开通到 ' + String(r.ends || '').slice(0, 10),
        });
        return redirect(res, '/admin/orders?msg=' + encodeURIComponent(
          '已通过：' + o.subdomain + ' 开通到 ' + String(r.ends || '').slice(0, 10)), 303);
      }
      if (op === 'reject') {
        const note = String(f.note || '').slice(0, 200);
        const r = BIL.reject(oid, Number(me.id) || 0, note);
        if (!r.ok) return redirect(res, '/admin/orders?err=' + encodeURIComponent(r.err || '没改成'), 303);
        try {
          const site = BH.blogById(Number(o.blog_id));
          require('./lib/push').orderResult(BIL.byId(oid), site, String(BH.baseDomain() || ''), false, note);
        } catch (e) { console.error('[admin/orders] 驳回后通知失败：' + (e && e.message)); }
        require('./lib/audit').log({
          me, ip: clientIp(req), action: 'order.reject',
          target: 'order=' + o.order_no, detail: note,
        });
        return redirect(res, '/admin/orders?msg=' + encodeURIComponent('已驳回，用户会收到通知'), 303);
      }
      return redirect(res, '/admin/orders?err=' + encodeURIComponent('不认识的 op'), 303);
    }
    /* ── 导出（2026-12-07）：内容和数据是站主的，得有个真能点的按钮 ── */
    if (pathname === '/admin/export' || pathname === '/admin/export/download') {
      if (scope.role !== 'admin' && scope.role !== 'author' && scope.role !== 'editor') {
        return text(res, 'forbidden', null, 403);
      }
      const EX = require('./lib/site-export');
      const bid = Number(BH.blogId()) || 1;
      /* ★ 只认当前站。绝不接受 ?blog_id= —— 那等于开了"导出别人家"的口子。 */
      /* ★ 原来 bid===1 直接 302 回仪表盘 —— 那等于菜单里放了个死链（主站也是会点它的）。
         主站本来就没有自己的内容，导出 0 条是**诚实的答案**，不是错误。
         只在真取不到站点时兜底。 */
      if (!bid) return redirect(res, '/admin', 303);
      const srow = BH.current() || {};
      const host = String(srow.subdomain || '') ? 'https://' + srow.subdomain + '.' + String(BH.baseDomain() || '') : ORIGIN;
      const fmt = String(url.searchParams.get('fmt') || '').toLowerCase();
      if (pathname === '/admin/export/download' || fmt === 'json' || fmt === 'csv') {
        const stamp = new Date().toISOString().slice(0, 10);
        const name = String(srow.subdomain || 'site') + '-' + stamp;
        const body = fmt === 'csv' ? EX.csv(bid) : EX.json(bid);
        const type = fmt === 'csv' ? 'text/csv; charset=utf-8' : 'application/json; charset=utf-8';
        res.writeHead(200, {
          'content-type': type,
          'content-disposition': 'attachment; filename="' + name + '.' + (fmt === 'csv' ? 'csv' : 'json') + '"',
          'cache-control': 'no-store',
        });
        return res.end(body);
      }
      const v = EX.page({ bid, origin: host });
      return html(res, (require('./lib/layout').page({
        lang, origin: ORIGIN, build: BUILD, theme: paletteFor(me, url), me, loggedIn: true,
        body: v.body, title: v.title, noSide: v.noSide, pageType: v.pageType,
        noindex: true, canonical: ORIGIN + '/admin/export', extraCss: v.css,
      })), 200);
    }

    /* ── 门店写操作（2026-12-07）────────────────────────────────────────
       一个端点 + op 分发：十六种动作各写一个 URL，权限与 sameOrigin 就有十六处，
       而漏掉的那一处是**静默**的（页面正常，只是谁都能改别人的账）。
       ★ 角色放行 admin/author/editor 三档：门店是**租户自己经营**的，
         平台超管不该是唯一能开台的人。
       ★ 失败一律回带 err 的 303，不抛 500 —— 门店在营业中，
         服务员看到的必须是"这个时段被订了"，不是一张白色错误页。 */
    if (pathname === '/admin/shop/do') {
      if (req.method !== 'POST') return text(res, 'method not allowed', null, 405);
      if (['admin', 'author', 'editor'].indexOf(String(scope.role)) < 0) {
        return text(res, 'forbidden', null, 403);
      }
      if (!sameOrigin(req)) return text(res, 'forbidden', null, 403);
      const SH = require('./lib/store');
      const f = await readForm(req, 16 * 1024);
      const op = String(f.op || '');
      const num = (k) => Number(f[k]) || 0;
      const back = (ok, msg, where) => redirect(res, (where || '/admin/shop')
        + (ok ? '?msg=' : '?err=') + encodeURIComponent(msg), 303);
      /* 门店的几个日期参数：没带就用北京时间的今天 */
      const dt = String(f.date || '').trim() || SH.bjToday();

      try {
        switch (op) {
          case 'table_save': {
            const r = SH.tableSave({
              id: num('id'), name: f.name, kind: f.kind, seats: num('seats'),
              price: f.price, min_hours: f.min_hours, zone: f.zone,
              /* 最低消费：0 或不填就是"不设" */
              min: f.min, sort: num('sort'), enabled: num('enabled'),
            });
            return back(r.ok, r.ok ? '台位已保存' : r.err, '/admin/shop/tables');
          }
          case 'table_del': {
            const r = SH.tableDelete(num('id'));
            return back(r.ok, r.ok ? '删掉了' : r.err, '/admin/shop/tables');
          }
          case 'menu_save': {
            const r = SH.menuSave({
              id: num('id'), name: f.name, cat: f.cat, price: f.price,
              unit: f.unit, spec: f.spec, desc: f.desc, sort: num('sort'), enabled: num('enabled'),
            });
            return back(r.ok, r.ok ? '茶单已保存' : r.err, '/admin/shop/menus');
          }
          case 'menu_del': {
            SH.menuDelete(num('id'));
            return back(true, '从茶单里删掉了', '/admin/shop/menus');
          }
          case 'bk_save': {
            const r = SH.bookingSave({
              id: num('id'), date: f.date, start: f.start, end: f.end,
              table_id: num('table_id'), name: f.name, phone: f.phone,
              people: num('people'), source: f.source, deposit: f.deposit, note: f.note,
            });
            return back(r.ok, r.ok ? '预约记下了' : r.err, '/admin/shop/bookings?date=' + encodeURIComponent(dt));
          }
          case 'bkst': {
            const r = SH.bookingStatus(num('id'), f.st);
            return back(r.ok, r.ok ? '状态改了' : r.err, '/admin/shop/bookings?date=' + encodeURIComponent(dt));
          }
          case 'seat': {
            /* 到店开台：从预约直接开出一张台单，并把人带进点单页 */
            const b = SH.bookingById(num('id'));
            if (!b) return back(false, '这条预约不在了', '/admin/shop');
            const r = SH.openOrder({ table_id: b.table_id, booking_id: b.id });
            if (!r.ok) return back(false, r.err, '/admin/shop');
            return redirect(res, '/admin/shop/order?id=' + Number(r.id), 303);
          }
          case 'walkin': {
            const r = SH.openOrder({ table_id: num('table_id'), guest: f.guest || '散客', people: num('people') });
            if (!r.ok) return back(false, r.err, '/admin/shop');
            return redirect(res, '/admin/shop/order?id=' + Number(r.id), 303);
          }
          case 'item_add': {
            const r = SH.addItem(num('order'), num('menu'), Number(f.qty) || 1, f.note);
            return back(r.ok, r.ok ? '' : r.err, '/admin/shop/order?id=' + num('order'));
          }
          case 'item_st': {
            const r = SH.itemStatus(num('id'), f.st);
            return back(r.ok, r.ok ? '' : r.err, '/admin/shop/order?id=' + num('order'));
          }
          case 'item_qty': {
            const r = SH.itemQty(num('id'), Number(f.qty) || 0);
            return back(r.ok, r.ok ? '' : r.err, '/admin/shop/order?id=' + num('order'));
          }
          case 'add_hour': {
            const r = SH.addHour(num('order'), Number(f.hours) || 1);
            return back(r.ok, r.ok ? '续时了' : r.err, '/admin/shop/order?id=' + num('order'));
          }
          case 'move': {
            const r = SH.moveTable(num('order'), num('table_id'));
            return back(r.ok, r.ok ? '转台了' : r.err, '/admin/shop/order?id=' + num('order'));
          }
          case 'close': {
            const r = SH.closeOrder({
              order_id: num('order'), pay_kind: f.pay_kind, member_id: num('member_id'),
              discount: f.discount, note: f.note,
            });
            return back(r.ok, r.ok ? ('结账 ' + SH.yuan(r.total) + ' 元，台位已放开') : r.err, '/admin/shop');
          }
          case 'recharge': {
            const r = SH.recharge(f.phone, f.name, f.principal, f.gift, f.note);
            return back(r.ok, r.ok ? '充好了' : r.err, '/admin/shop/members');
          }
          case 'refund': {
            const r = SH.refund(num('id'), f.note);
            return back(r.ok, r.ok ? ('退卡：退本金 ' + SH.yuan(r.cash) + ' 元，赠送作废') : r.err, '/admin/shop/members');
          }
          case 'seed': {
            const r = SH.seedIfEmpty();
            return back(true, r.seeded ? '装了一套样板台位和茶单' : '已经有台位了，没动', '/admin/shop');
          }
          default:
            return back(false, '不认识的 op');
        }
      } catch (e) {
        console.error('[admin/shop/do] ' + op + ' ' + (e && e.message));
        return back(false, '没改成：' + String((e && e.message) || '未知错误').slice(0, 80));
      }
    }

    if (pathname === '/admin/orders/push') {
      if (req.method !== 'POST') return text(res, 'method not allowed', null, 405);
      if (scope.role !== 'admin') return text(res, 'forbidden', null, 403);
      if (!sameOrigin(req)) return text(res, 'forbidden', null, 403);
      const f = await readForm(req, 4 * 1024);
      const A = require('./lib/admin-db');
      A.setOption('site.push_webhook', String(f.webhook || '').trim().slice(0, 500));
      A.setOption('site.push_kind', String(f.kind || 'auto').trim().slice(0, 20));
      /* 企业微信自建应用的另两个参数（2026-12-07）：corpid 就填在 webhook 那一栏，
         secret 和 agentid 分开存 —— 混在一行里迟早有人贴错。 */
      if (f.secret !== undefined) A.setOption('site.push_secret', String(f.secret || '').trim().slice(0, 200));
      if (f.agent !== undefined) A.setOption('site.push_agent', String(f.agent || '').trim().slice(0, 20));
      if (f.touser !== undefined) A.setOption('site.push_touser', String(f.touser || '@all').trim().slice(0, 64) || '@all');
      const filled = String(f.webhook || '').trim() || (String(f.secret || '').trim() && String(f.agent || '').trim());
      return redirect(res, '/admin/orders?msg=' + encodeURIComponent(
        filled ? '推送配置已保存 —— 建议点一次「发条测试消息」确认能收到' : '推送已清空（回到只用后台红点）'), 303);
    }
    if (pathname === '/admin/orders/test') {
      if (req.method !== 'POST') return text(res, 'method not allowed', null, 405);
      if (scope.role !== 'admin') return text(res, 'forbidden', null, 403);
      if (!sameOrigin(req)) return text(res, 'forbidden', null, 403);
      const f = await readForm(req, 4 * 1024);
      const A = require('./lib/admin-db');
      /* 先保存再测：用户点了"发条测试"，一定是想验证**刚填的**那个地址 */
      if (f.webhook !== undefined) {
        A.setOption('site.push_webhook', String(f.webhook || '').trim().slice(0, 500));
        A.setOption('site.push_kind', String(f.kind || 'auto').trim().slice(0, 20));
      }
      const r = await require('./lib/push').test();
      return redirect(res, '/admin/orders?' + (r.ok
        ? 'msg=' + encodeURIComponent('测试消息已发出（' + r.kind + '），去群里看看')
        : 'err=' + encodeURIComponent('没发出去：' + (r.err || '未知原因'))), 303);
    }

    if (pathname === '/admin/blog/do') {
      /* 博客设置保存（2026-12-04）。只改**自己那一行** blogs 的 title / desc。
         ★ 为什么在这里而不走 /admin-api：这是整页表单 POST → 302 回本页带 msg，
           后台的 notice 机制是现成的；走 fetch 只多两个失败点（JS 未加载、路径写错）。
         ★ 字段写死白名单，不做"过滤危险字段"：
           · `subdomain` 改了等于把老地址全部作废（301 映射 P2-1 还没做）
           · `status=closed` 等于博主自己把站关了，而他没有重新打开的入口
           过滤法永远会漏一个；白名单只认 title/desc，别的一律读都不读。 */
      if (req.method !== 'POST') return text(res, 'method not allowed', null, 405);
      if (!sameOrigin(req)) return text(res, 'forbidden', null, 403);
      const bid = Number(BH.blogId()) || 1;
      const b = BH.current();
      if (!b || bid === 1) return text(res, 'not found', null, 404);

      const f = await readForm(req, 8 * 1024);
      const title = String(f.title || '').trim().slice(0, 40);
      const desc = String(f.desc || '').trim().slice(0, 120);
      if (!title) return redirect(res, '/admin/blog?err=' + encodeURIComponent('博客名不能空着'), 303);
      try {
        require('./lib/admin-db').open()
          .prepare('UPDATE blogs SET title=?, desc=? WHERE id=? AND user_id=?')
          .run(title, desc, bid, Number(me.id) || 0);
        /* 子域 → 博客行有 60 秒缓存，不清的话"已保存"之后页头还是旧名字，
           博主会以为没存上，然后再点一次。 */
        BH.forget(b.subdomain);
      } catch (e) {
        console.error('[blogset] ' + e.message);
        return redirect(res, '/admin/blog?err=' + encodeURIComponent('没存上，再试一次'), 303);
      }
      return redirect(res, '/admin/blog?msg=' + encodeURIComponent('已保存，前台已经变了'), 303);
    }

    if (pathname === '/admin/member/do') {
      /* 会员与付费墙（2026-12-12，P2-2）。三种 op 走同一个入口（见 lib/admin-member.js）。
         ★ 与 /admin/blog/do 同一套：整页表单 POST → 303 回本页带 msg。
         ★ blogId **由服务端从当前主机取**，不读表单里的任何 id ——
           读的话，一个博主能给自己开别人站的会员，或者把别人的停掉。 */
      if (req.method !== 'POST') return text(res, 'method not allowed', null, 405);
      if (!sameOrigin(req)) return text(res, 'forbidden', null, 403);
      const fMw = await readForm(req, 8 * 1024);
      const rMw = await require('./lib/admin-member').post(
        { blogId: Number(BH.blogId()) || 1 }, fMw);
      return redirect(res, rMw.redirect, 303);
    }

    const INST = require('./lib/installed');

    const owner = INST.ownerOf(pathname);
    if (!INST.has(owner)) {
      const mod = INST.MODULES[owner] || { name: owner };
      return html(res, ADMIN.uninstalled({ me, build: BUILD, origin: ORIGIN, mod, pathname }), 404);
    }

    let bbsData = null;
    if (pathname === '/admin/bbs') {
      bbsData = await BBS.pageData(url);
    }

    let userList = null;
    // 详情页也要列表数据（用户真源在 accountd，没有"按 id 取一个"的接口；
    // 一页最多几十个账号，取全量再挑一个，比为一个字段新开接口划算）
    if (pathname === '/admin/users' || /^\/admin\/users\/\d+$/.test(pathname)) {
      userList = await require('./lib/admin-users').fetchUsers(req.headers.cookie || '', {
        kw: url.searchParams.get('kw') || '',
        status: url.searchParams.get('status') || '',
      });
    }
    let deviceState = null;
    // 用户管理页也要知道"管控开没开、这台机器登记过设备没" ——
    // 否则遇到 L3 只会显示一句"需要按指纹"，而页面上没有按的地方
    if (pathname === '/admin/security' || pathname === '/admin/users' || /^\/admin\/users\/\d+$/.test(pathname)) {
      const r = await require('./lib/admin-users').acc(req.headers.cookie || '', 'GET', '/api/device/state');
      deviceState = (r && r.ok) ? { ok: true, state: r } : { ok: false, err: (r && r.err) || '取不到设备状态' };
    }
    /* ★ bbs / dir 的摘要与 channel 统计都是**跨站远端调用**（论坛 :8084、博客集、统计站）。
       租户博主既看不到那些频道，也不该为了他的一张仪表盘去打三个远端接口 ——
       一次后台首屏三个跨境请求，是"打开后台慢"的典型来源，而信息他一条都用不上。 */
    const bbsSummary = scope.role === 'admin' && INST.has('bbs') ? await BBS.summary() : null;
    const dirSummary = scope.role === 'admin' && INST.has('dir') ? await DIRS.summary() : null;

    let channelStats = null;
    if (pathname === '/admin' && scope.role === 'admin') {
      channelStats = await require('./lib/channel-client').allSummaries();
    }

    const out = ADMIN.page({
      pathname, url, me, build: BUILD, origin: ORIGIN,
      /* adminRole：'admin' | 'author'。菜单按它裁（见 admin.js 的 menu）。
         数据隔离**不靠它**，靠 admin-db 的 curBlog() —— 两层各管一件事。 */
      adminRole: scope.role,
      /* tenant：当前是某个租户子域。菜单里的 `tenantOnly` 项（博客设置）靠它开关。 */
      tenant: !!(scope.blog && scope.blog.id && Number(scope.blog.id) !== 1),
      /* platform：多租户站的**主站**。菜单里的 `platformOnly` 项（「博客」列表）靠它开关。
         ★ 三个条件都要：配了 BLOG_DOMAIN（多租户）、当前不是子域、身份是平台超管。
           单博客站（laolv/学茶网）baseDomain 为空 → 没有"多个博客"这件事，
           多出这一项只会点进 404。 */
      platform: !!(BH.baseDomain() && !scope.blog && scope.role === 'admin'),
      /* kind：当前在看哪套后台（'blog' | 'corp'）（2026-12-07 老吕第 2 条）。
         = 站点自己的形态，除非侧栏切换器改过（cookie lvkind）。
         ★ 覆盖值只有在**那套模块确实装着**时才认：
           企业站租户切到 blog 视图是想看到「文章」「评论」，
           可他要是根本没装 blog 模块，切过去就是一屏点不进去的死链。
         ★ 取不到站点（主站 / 脚本）时为空 → admin.js 不分流，等价改造前。 */
      kind: (() => {
        let own = '';
        try { const b = BH.current(); own = b ? String(b.kind || '') : ''; } catch (e) { own = ''; }
        const m = /(?:^|;\s*)lvkind=(blog|corp)/.exec(req.headers.cookie || '');
        const want = m ? m[1] : '';
        if (!want) return own;
        try {
          const inst = (INST.resolve().installed || []);
          if (inst.indexOf(want) >= 0) return want;
        } catch (e) { /* 取不到就当没设 */ }
        return own;
      })(),
      bbsData, bbsSummary, dirSummary, userList, channelStats, deviceState,
    });
    /* ★ 页面可以要求跳转（2026-12-02）：企业站的老地址 `?tab=xxx` 要跳到新路径。
       用 301（永久）而不是 302 —— 旧地址不会再回来，让浏览器与爬虫都记住新的。
       ★ 必须放在 `if (!out)` 之前：重定向对象没有 body，按"没有 view"处理会变成 404。 */
    if (out && out.redirect) return redirect(res, out.redirect, 301);
    if (!out) return text(res, 'not found', null, 404);
    return html(res, out, 200);
  }

  const me = await session(req);

  /* ══════════════════════════════════════════════════════════════════════════
     自动跨域登录同步（2026-11-28）
     ----------------------------------------------------------------------------
     老吕：「xuecha.org，和 laolv.org 应该是一套用户系统」
     ⇒ laolv.org 登录后，第一次打开 xuecha.org 要自动变成登录态。

     只在同时满足**全部**条件时才跳（任何一条不满足都不打扰）：
       · SSO_AUTO=1        —— 显式开启；.laolv.org 下的站不设（cookie 本来就通）
       · 未登录
       · GET/HEAD          —— POST 跳走会丢表单
       · 没有 lvsess cookie —— **有 cookie 但过期**时不跳：
         否则会出现"跳去 laolv 拿到新票 → 回来又判未登录 → 再跳"的死循环
       · 没有 sso_probe    —— 一天只试一次，没登录就别反复绕
       · 不是爬虫          —— 否则每个 bot 都吃一次 302，SEO 和日志都遭殃
       · 要的是 HTML       —— 静态资源/接口/AJAX 不跳

     ★★ 最后一条最容易漏：如果按路径前缀排除，新页面一上线就可能踩雷；
        按 Accept 判断才是"这是不是一次页面访问"的正解。
     ══════════════════════════════════════════════════════════════════════════ */
  if (!me && process.env.SSO_AUTO === '1'
      && (req.method === 'GET' || req.method === 'HEAD')
      && /text\/html/i.test(String(req.headers.accept || ''))) {
    const ck = String(req.headers.cookie || '');
    const hasSession = /(?:^|;\s*)lvsess=[0-9a-f]{64}/.test(ck);
    const hasProbe = /(?:^|;\s*)sso_probe=1/.test(ck);
    const ua = String(req.headers['user-agent'] || '');
    const isBot = !ua || /bot|spider|crawl|slurp|curl|wget|python|java|headless|phantom|scrap/i.test(ua);
    if (!hasSession && !hasProbe && !isBot) {
      const back = pathname + (url.search || '');
      res.writeHead(302, {
        Location: '/sso?to=' + encodeURIComponent(back.slice(0, 400)),
        'Cache-Control': 'no-store',
      });
      return res.end();
    }
  }

  const ctx = {
    lang, origin: ORG, build: BUILD, theme: paletteFor(me, url),
    /* 企业站域名强制 corp 版式（2026-12-02）：不改 blog.layout，
       只改这一条请求的版式 —— 博客域名那边读到的值纹丝不动。 */
    layout: onCompany ? CO_THEME().layout() : '',
    /* 给 layout.js 用：企业站域名不做博客的统计上报、不出 RSS */
    corpHost: onCompany,
    active: '', loggedIn: !!me, me,
    /* path 给页头用：本站导航要高亮"当前在哪个独立页"（老吕是谁 / 初衷 / 隐私）。
       不传的话每个独立页的导航项都是同一个样子，读者看不出自己在哪。 */
    path: pathname,
    q: url.searchParams.get('q') || '',
    ipHash: ipHash(req),          // 游客投票的匿名标识（只存哈希，不落明文 IP）
    noSide: false,
  };
  ctx.langHref = makeLangHref(pathname, route, ctx);

  /* ── 多租户博客的两个特殊分支（2026-12-04）─────────────────────────────
     ★ 放在 ctx 之后、路由之前：
       ① 子域指向一个不存在的博客 → **必须 404**。
          绝不许"回落成主站" —— 那等于把主站内容镜像到任意子域上，
          而且搜索引擎会把 `xxx.chake.org` 全部当成重复内容收录。
       ② 聚合页 `blog.chake.org` 只做首页。别的路径一律回首页：
          跨租户的详情页没有正确 canonical，放出去就是一堆重复页。
     ★ 静态资源和接口不拦（/theme.css /uploads/ /assets/ 等），
       否则聚合页自己没样式。判据：路径里有扩展名就不当页面看。 */
  if (!onCompany && BH.baseDomain()) {
    if (BH.isAgg()) {
      const isAsset = /\.[a-z0-9]{2,5}$/i.test(pathname)
        || pathname.startsWith('/account-api/') || pathname === '/health';
      /* ★ 放开几条**真页面**（2026-12-04，博客频道首页改成推介页之后）。
         原来的规则是"聚合站只做首页，别的路径一律 302 回 /"，因为跨租户的
         详情页没有正确 canonical，放出去是一堆重复页 —— 这条理由对**文章详情**成立，
         对下面这几条不成立：它们是聚合维度（全部文章 / 按月归档 / 全站搜索），
         canonical 就在本站，本来该有。
         ★ 仍然拦的是：`/category/x`、`/tag/x`（那是某个博主的分类，放到聚合站上
           意义不清）以及所有文章详情路径（详情只在租户子域上有正确地址）。 */
      /* ★ help（2026-12-05）：使用帮助也在放行之列。
         它不属于任何租户，canonical 就是本站 `/help`；拦掉会 302 回首页，
         而博客频道首页（推介页）上的「使用帮助」入口正指着它 —— 点了像坏链。 */
      const AGG_OK = /^\/(latest|archives|search|links|pages|help)(\/|$)/;
      if (!isAsset && pathname !== '/' && !AGG_OK.test(pathname)) return redirect(res, '/', 302);
      if (pathname === '/') {
        /* ★ 站点自带首页优先（2026-12-04）：`blog.home_style = chake` 时，
           聚合站首页就是这个站的**博客频道首页（推介页）**。
           没设（或名字不合法）就还是原来的聚合列表 —— 老站行为逐字节不变。
           ★ 不在这里直接渲染推介页，而是**不 return** 让它落到下面的普通路由：
             首页视图（V.home）已经统一处理了「自定义首页 / 列表首页」这件事，
             在这里再实现一遍就是两套首页逻辑，改一处必然忘另一处。
             判据：只有 home_style 合法时才放行，否则照旧返回聚合列表。 */
        const HS = String(D.opt('blog.home_style', '') || '');
        if (!/^[a-z][a-z0-9_-]{2,19}$/.test(HS)) {
          const v = V.blogIndex(ctx);
          return html(res, L.page({ ...ctx, ...v, pageType: 'blog-index', noSide: true }));
        }
      }
      /* 推介页的「全部文章」落到这里：聚合文章流（2026-12-05 改成真分页）。
         ★ 不再 302 回 / —— 那会让「全部文章 →」点了没反应，看起来像坏链。
         ★★★ 2026-12-05 取消原来的「`/latest/page/N → 301 回 /latest`」。
           那条规则的前提是「聚合页没有分页」，代价是**全站 270 篇里有 236 篇
           读者永远看不到，页面上也没有任何提示**（老吕：「也需要分页」）。
           现在 /latest/page/N 是真页面，N 由视图算总页数、越界自动收到最后一页。
         ★ 右栏同时放开（原来 noSide:true）：正文只留文章流 + 分页，
           博客目录挪进右栏，靠视图的 sideRightHtml 供给（聚合页不属于任何主题，
           走 sidebarBlocks 会拿到主站 blogId=1 的空分类/空标签）。 */
      const LM = /^\/latest(?:\/page\/(\d+))?\/?$/.exec(pathname);
      if (LM) {
        /* 每页 12 篇：12 × 约 150px ≈ 一屏半，翻页有意义又不至于太碎。
           ★ 上限 50 在视图里夹住（别人手改 ?per= 也不会拖垮查询）。 */
        const v = V.blogIndex(ctx, { canonical: '/latest', feed: true, page: Number(LM[1]) || 1, per: 12 });
        return html(res, L.page({ ...ctx, ...v, pageType: 'blog-index', sideType: 'blog-index' }));
      }      /* 归档 / 搜索 / 友链 / 独立页：走正常路由（它们各有 renderRoute 分支）。
         这里不 return，让它继续往下走。 */
    } else {
      const cur = BH.current();
      const sh = BH.shape(BH.hostOf(req));
      /* 只有"真的是本域某个子域、但库里没有这个博客"才 404；
         主站域名 / IP 直连 / 健康检查走正常路由（cur 为空是正常的）。 */
      if (!cur && sh && sh.kind === 'tenant') {
        const nf = V.notFound(ctx);
        return html(res, L.page({ ...ctx, ...nf, pageType: '404', sideType: '' }), 404);
      }
    }
  }
  /* 图标替换已改为**配置驱动**（2026-11-30）：site.favicon / site.touch_icon /
     site.theme_color，由 layout.js 的 siteIcons() 统一输出。
     原来这里手塞两条 <link>，结果 head 里出现两份 favicon（我的 + 这里的），
     而且 apple-touch-icon 指向了 SVG —— iOS 不认。删掉，只留配置那一路。 */

  /* kangri 专用路由：论坛 + 编年/专题/词典/Today/人物/纪念/展示页。 */
  if (specialRoute && specialMod) {
    if (specialMod === KF) {
      const canon = KF.routeOf(specialRoute);
      if (canon && canon !== pathname + (url.search || '')) return redirect(res, canon, 301);
      if (req.method === 'POST' && typeof KF.post === 'function') {
        const form = await readForm(req, 65536);
        const done = await KF.post(req, res, specialRoute, { ...form, me });
        if (done && done.ok) return redirect(res, done.redirect || '/forum.html', 302);
        if (done === false) return text(res, 'not allowed', null, 405);
      }
    }
    if (specialMod === KP && specialRoute.location) return redirect(res, specialRoute.location, 301);
    const sp = specialMod.render(specialRoute, url, ctx);
    if (sp) {
      /* 论坛模块只产出 .yf-forum；补上 kangri 的页头/页脚，否则共用壳隐藏后整页裸奔。 */
      if (specialMod === KF) {
        try {
          const TV = require('./themes/kangri/views');
          if (TV && typeof TV.shell === 'function') sp.body = TV.shell('zh', sp.body, { noSide: true });
        } catch (e) { /* 主题缺失时保持模块自身输出 */ }
      }
      const status = sp.status || 200;
      /* ★ 2026-11-30 口径终定：**只有论坛**保留自己的版式（它有独立的讨论流 UI），
         其余专题页（编年/专题馆/词典/Today/人物/纪念）一律走平台默认版式 + 纸墨色系，
         只保留数据与内容 —— 老吕：「这几项都没有彻底用默认主题改色系」
         「之前的抗日论坛除数据其他都不要」。
         ★ 论坛仍要收尾层：它的样式是模块内联 <style>，写 theme.css 会被盖掉。 */
      const isForum = specialMod === KF;
      /* 论坛也走默认版式（2026-11-30 定）：它自己用 forum.css 的三栏骨架，
         不需要平台的侧栏 —— 传 noSide 让平台壳给单列全宽，
         否则会"平台三栏里再套一层三栏"。 */
      /* 收尾层对所有特殊页都挂：它只调字号/字重/行宽（不改结构），
         纪念页的 46px/800 → 700 就靠它（内联 style 在 head 之后，theme.css 盖不住）。 */
      const localCss = require('./lib/kangri-local').LOCAL_CSS;
      return html(res, L.page({
        ...ctx, ...sp,
        layout: '',
        pageType: isForum ? 'forum' : (specialRoute.kind || 'kangri'),
        noSide: isForum ? true : sp.noSide,
        foot: (sp.foot || '') + localCss,
      }), status, !me && status === 200);
    }
  }

  if (route.kind === 'search' && url.searchParams.get('ch') === 'all' && ctx.q) {
    ctx.ch = 'all';
    ctx.remoteSearch = await searchBbs(ctx.q, lang);
  }

  let page;
  try {
    page = renderRoute(route, lang, url, ctx);
  } catch (e) {
    console.error('[blogsrv] render', pathname, e && e.message);
    page = { body: V.notFound(ctx).body, title: '404', status: 500, noindex: true };
  }

  /* ★ 页面要求跳转（2026-12-07）：企业站的 `/company/` 与 `/home` 归一化。
     ★ 用 302 不用 301：跳不跳取决于 `corp.channel_home` 这个开关。
       一旦发 301，浏览器会**永久**记住"/company/ 就是 /"，开关关掉也回不去。
     ★ corp-route.render 是纯函数（拿不到 res），所以跳转意图只能靠返回值
       传到这里来执行 —— 在那里面写 res 会让 302 目标变 404。 */
  if (page && page.redirect) return redirect(res, page.redirect, 302);

  if (!page) {
    if (req.method === 'GET' || req.method === 'HEAD') {
      const alias = MOVE.resolveAlias(pathname);
      if (alias && alias !== pathname) return redirect(res, alias, 301);
    }
    const nf = V.notFound(ctx);
    return html(res, L.page({ ...ctx, ...nf, pageType: '404', sideType: 'search' }), 404);
  }

  const out = L.page({
    ...ctx, ...page,
    sideType: page.sideType || route.kind,
    pageType: page.pageType || (route.kind === 'single' ? 'post' : route.kind),
  });
  /* 匿名 + GET 才允许 CDN 缓存（见 html() 的注释）。
     ★ 判据是 `!me`：登录后页头是用户名、有"我的收藏/笔记"，绝不能进共享缓存。
     ★ POST 一律不缓存（评论、收藏、登录都走 POST）。 */
  const cacheable = !me && (req.method === 'GET' || req.method === 'HEAD');
  return html(res, out, page.status || 200, cacheable);
}

async function searchBbs(q, lang) {
  /* ★ 走 channelsOf()（2026-12-05）：SITE_CHANNEL_LINKS 里给 bbs 配的实际地址
     只有经过筛子才会生效。拿全量 CHANNELS 的话，茶客搜索结果页的「更多」
     会跳到 laolv 的论坛 —— 人在这站上点搜索结果，结果被送到别人家去了。 */
  const ch = (CH.channelsOf() || []).find(c => c.key === 'bbs')
    || { href: 'https://bbs.laolv.org/', name: {} };
  const base = CH.baseOf(ch);
  const more = `${base}search?q=${encodeURIComponent(q)}`;
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 900);
  try {
    const r = await fetch(`${BBS_ORIGIN}/api/v1/search?q=${encodeURIComponent(q)}&limit=6`, {
      signal: ctl.signal, headers: { accept: 'application/json' },
    });
    if (!r.ok) return { ok: false };
    const j = await r.json();
    const items = (j.items || []).map(it => ({
      title: String(it.title || '').slice(0, 120),
      href: /^https?:/i.test(it.href || '') ? it.href : base.replace(/\/$/, '') + (it.href || ''),
      cat: String(it.cat || ''),
      date: String(it.date || ''),
    }));
    return { ok: true, name: CH.nameOf(ch, lang) || '论坛', items, more };
  } catch (e) {
    return { ok: false };
  } finally {
    clearTimeout(timer);
  }
}

function renderRoute(route, lang, url, ctx) {
  switch (route.kind) {
    case 'home': {
      const r = V.home({ lang, page: route.page || 1, origin: ctx.origin, me: ctx.me });
      ctx.active = 'home';
      return r;
    }

    /* /latest（2026-12-04）：博客频道首页是推介页，文章流挪到这里。
       ★ 聚合站（blog.chake.org）在上面的多租户分支里已经直接返回 blogIndex，
         走不到这里；这里服务的是**租户子域**与普通博客站 —— 对它们来说
         「全部文章」就是自己博客的列表，和首页同一份内容，canonical 仍指首页。 */
    case 'latest': {
      const r = V.home({ lang, page: route.page || 1, origin: ctx.origin, me: ctx.me });
      ctx.active = 'home';
      return r;
    }

    /* 在线帮助（2026-12-05 老吕第 2 条）：全站一份，不按博客分。
       noSide 由 HELP.page 自己给 —— 它自带「目录 + 正文」两栏，
       再套站点侧栏就变成三栏，正文会被挤成一条线。 */
    case 'help': {
      ctx.active = '';
      return HELP.page({ lang, origin: ctx.origin, me: ctx.me });
    }

    /* 会员订阅页（2026-12-12，P2-2）。
       ★ 会员是**按博客**卖的：同一个人可以在 A 站是会员、在 B 站不是。
         blogId 从当前主机取（BH.current()），不是从 URL 参数 ——
         允许 `?b=` 就等于允许"买 A 站的会员去读 B 站的付费文章"。 */
    case 'member': {
      /* ★★ 2026-12-11 老吕「3，开发过程中舍弃的页面和功能都删除」
         ------------------------------------------------------------------
         实测（生产库）：`paywall_items` **0 行**、`paywall.*` 配置**一条都没有**、
         `/member` 却对外返回 200。也就是说这个页面**没有任何东西可卖** ——
         读者点进来只会看到"会员能读 0 篇"，然后觉得这个站坏了。

         ★ 为什么不是直接把路由删掉：
           blogsrv 是**多站共用**的程序（laolv / 学茶 / 茶客 / company / 抗战…）。
           会员与付费墙是 chake 茶企站的收费能力，删掉路由等于把那边的功能
           一起废掉。要"删"的是**在 laolv 上的空壳暴露**，不是代码本身。
         ★ 所以改成跟着数据走：没有付费内容 → 404。等真的配了付费文章，
           这个页面自己就出来了，不需要再改一行代码。
         ★ 判据用 paidCount 而不是"模块装没装"：模块是"具备这个能力"，
           付费内容是"真的有东西卖"。用户能感知的是后者。 */
      let paidNow = 0;
      try { paidNow = PW.paidCount(Number((BH.current() || {}).id) || 1); } catch (e) { paidNow = 0; }
      if (paidNow <= 0) return null;      /* null → 上层走 404 */

      const MV = require('./lib/member-views');
      const blogM = BH.current() || { id: 1, title: D.opt('site.name', '') };
      const bid = Number(blogM.id) || 1;
      const member = ctx.me ? PW.memberOf(bid, Number(ctx.me.id)) : null;
      let openOrder = null;
      if (ctx.me) {
        try { openOrder = require('./lib/billing').openMemberOrder(bid, Number(ctx.me.id)); }
        catch (e) { openOrder = null; }
      }
      let items = [];
      try {
        /* 只列**已发布且有 slug**的：草稿被列出来，读者点进去是 404，
           而"会员能读 N 篇、点进去 3 篇 404"会直接毁掉这个付费产品的可信度。 */
        items = PW.listItems(bid).filter(x => String(x.status) === 'publish' && x.slug);
      } catch (e) { items = []; }
      ctx.active = '';
      return MV.memberPage({
        me: ctx.me, blog: blogM, money: PW.priceInfo(bid), items,
        member, active: PW.memberActive(member), open: openOrder,
        ok: url.searchParams.get('ok') || '',
        warn: url.searchParams.get('warn') || '',
        postUrl: (lg, slug) => R.postUrl(lg || lang, slug),
      });
    }

    case 'single': {
      /* ★★ 付费墙（2026-12-12，P2-2）：**必须在任何渲染之前**把正文换成试读片段。
         ------------------------------------------------------------------
         站点有 6 个主题，每个 `themes/<name>/views.js` 都整个覆盖 `single()`。
         拦在渲染层就要改 6 个文件，而下一个主题上线时没人会记得加 ——
         那一刻付费墙静默失效：页面 200、正文全在、没有报错。
         在这里换掉 `item.content`，主题拿到手的正文本来就只有那么多。
         ★ 判决只有一个出口（lib/paywall.js 的 mask），别处不许自己截。 */
      let item = D.findBySlug(route.slug, lang);
      if (!item) {
        if (lang !== 'zh') {
          const zh = D.findBySlug(route.slug, 'zh');
          if (zh) return { redirect: R.postUrl('zh', zh.slug) };
        }
        return null;
      }
      item = PW.mask(item, ctx.me, { lang });
      ctx.translations = D.translations(item.id);
      if (ctx.me) UD.rememberView(Number(ctx.me.id), item.id);
      ctx.langHref = code => {
        const tr = ctx.translations.find(x => x.lang === code);
        return tr ? R.postUrl(code, tr.slug) : R.prefix(code) + '/';
      };
      const r = V.single({
        lang, item, origin: ctx.origin,
        me: ctx.me,                                   // 评论区按登录态给不同的表单
        flash: url.searchParams.get('cm') || '',      // 提交后回跳带的提示码
        cpage: Number(url.searchParams.get('cpage') || 1),  // 评论分页
        back: R.postUrl(lang, item.slug),
        fav: ctx.me ? UD.isFav(Number(ctx.me.id), item.id) : false,   // 收藏状态（登录才查）
        favFlash: url.searchParams.get('fav') || '',                   // ok / off
        /* 订阅提交后的回跳提示（P1-7）：PRG 跳回来时带 `?sub=new`，
           由 subscribe-views.bar() 决定显示哪一句 —— 没有 JS 也要能告诉人"订上了"。 */
        subDone: url.searchParams.get('sub') || '',
      });
      r.hreflang = hreflangTags(ctx, route);
      ctx.active = '';
      return r;
    }

    case 'meta_list': {
      const meta = D.metaBySlug(route.type, route.slug, lang);
      if (!meta) return null;
      return V.metaList({ lang, meta, type: route.type, page: route.page || 1, origin: ctx.origin });
    }

    /* ★ sort 从 query 读（2026-11-28）：标签/分类索引支持「按数量 / 按名称」切换。
       服务端排序 —— 无 JS 也能用、URL 可分享、爬虫拿到的是排好序的。 */
    case 'tags_index': return V.metaIndex({ lang, type: 'tag', origin: ctx.origin, sort: url.searchParams.get('sort') || '' });
    case 'cats_index': return V.metaIndex({ lang, type: 'category', origin: ctx.origin, sort: url.searchParams.get('sort') || '' });

    case 'archives_overview': return V.archivesOverview({ lang, origin: ctx.origin });
    /* ★ page 必须由路由给：以前这里写死 1，归档/搜索的第二页永远出不来。 */
    case 'archives_list': return V.archivesList({ lang, year: route.year, month: route.month, page: route.page || 1, origin: ctx.origin });

    case 'search': return V.search({
      lang, q: route.q, page: route.page || 1, origin: ctx.origin,
      ch: ctx.ch, remoteSearch: ctx.remoteSearch,
      /* ★ 付费墙（P2-2）：这个人读不了全文的收费文章，不该出现在他的搜索结果里。
         搜索是在正文上 LIKE 的，不排掉就等于免费告诉人"这篇付费文章提到了 X"。 */
      exclude: (function () { try { return PW.hiddenIds(ctx.me); } catch (e) { return []; } })(),
    });
    /* ── 企业站功能包（2026-12-02）───────────────────────────────────────
       ★ 走 lib/corp-route.js 的 render，不在这里散写业务逻辑：
         server.js 是七站共用的，企业站的页面装配全在 corp-views.js 里。
       ★ 返回 null 表示"这条路径不归企业站"→ 落到下面的 default（404）。 */
    case 'corp_home':
    case 'corp_contact':
    case 'corp_form':
    case 'corp_list':
    case 'corp_single':
    case 'corp_news':
    case 'corp_post':
    case 'corp_channel':
    /* ★ 地址归一化（2026-12-07）：开关决定 `/company/` 与 `/home` 谁是 302。
       ★★ 一定要进这张白名单：这个 switch 是白名单，漏了就走 default:null，
          而 null 在下面被当成 404 —— 路由认得、页面 404、日志一行不报。 */
    case 'corp_redirect':
    /* ★★ 门店预约（2026-12-07）：这个 switch 是**白名单**，漏了就是
       default:null → 页面 404，而且日志一行不报（路由认得、页面没有）。
       corp_booking 的渲染在 lib/corp-route.js 的 render 里。 */
    case 'corp_booking':
    case 'corp_demo_index': {
      try {
        /* ★ 统计打点不在这里（2026-12-03 实测纠正）：
           企业站前台走的是 `specialRoute` 那条分支（上面 CR.match 命中后
           由 specialMod.render 渲染），**根本不进这个 switch**。
           打点挪到 lib/corp-route.js 的 render 里 —— 那才是唯一的渲染入口。 */
        const r = require('./lib/corp-route').render(route, lang, url, ctx);
        if (r && r.kind === '404') return null;
        return r;
      } catch (e) {
        console.error('[blogsrv] corp render', route.kind, e && e.message);
        return null;
      }
    }

    case 'pages_list': return V.pagesList({ lang, origin: ctx.origin });
    case 'links': return V.linksPage({ lang });
    case 'contact': return V.contactPage({ lang, origin: ctx.origin });
    case 'sitemap_page': return V.sitemapPage({ lang, origin: ctx.origin });

    default: return null;
  }
}

/* ★★★ 多租户：整条请求必须在"当前博客"的作用域里跑（2026-12-04）。
 *
 * 为什么要在最外层包：db.js 的隔离条件是从本请求的 AsyncLocalStorage 里取的。
 * 一旦某个 await 之后才进作用域，前面那句查询就已经读到别人的内容了。
 * 所以包在**第一个** await 之前。
 *
 * ★ 判据：`resolve()` 只读本地库 + 环境变量，不做网络调用 ——
 *   它绝不能 await（否则就出现了"作用域外的 await"）。
 *   子域指向不存在的博客时给 `miss`，由 handle() 出 404，
 *   绝不允许"回落成 1 号博客" —— 那等于把主站内容镜像到任意子域上。 */
const server = http.createServer((req, res) => {
  if (req.method !== 'GET' && req.method !== 'HEAD' && req.method !== 'POST') {
    return text(res, 'method not allowed', null, 405);
  }
  /* ★ resolveAsync 里有网络调用（懒开通要问账号中心"这个用户名存不存在"），
     所以它是 async 的，而 `runWith` 必须在它**之后**才进作用域。 */
  Promise.resolve()
    .then(() => BH.resolveAsync(req))
    .then(resolved => BH.runWith(resolved, () => handle(req, res)))
    .catch(err => {
      console.error('[blogsrv]', req.method, req.url, err && err.message);
      if (!res.headersSent) text(res, 'server error', null, 500);
      else res.end();
    });
});

/* 启动迁移：`blog.palette`（旧）→ `data/theme.json`（新，七站共用同一套机制）。
 *
 * 为什么必须迁：新的配色链路是「各站读自己的 data/theme.json」，
 * 而这个文件以前不存在。不迁的话，线上已经选了 slate 的博客会静默跳回默认蓝
 * —— 页面不报错、只是颜色变了，这种"无声的回归"最难发现。
 *
 * 只在文件缺失时写一次：文件存在说明已经是新链路，不要用旧值覆盖它。 */
try {
  const T = require('./lib/theme');
  const fsx = require('fs');
  if (!fsx.existsSync(T.file())) {
    const cur = currentTheme();
    if (T.setDefault(cur)) console.log(`  配色迁移：blog.palette=${cur} → data/theme.json`);
  }
} catch (e) { console.error('[theme] 迁移失败（不影响启动）:', e && e.message); }

server.listen(PORT, HOST, () => {
  const C = D.siteCounts();
  console.log(`blogsrv listening on http://${HOST}:${PORT}`);
  console.log(`  内容 ${C.posts} 篇 + ${C.pages} 页 · 语言 ${D.languages().length} 种`);
  console.log(`  theme=${currentTheme()}  accountd=${ACCOUNTD}`);
  console.log(`  content=${process.env.CONTENT_DB || '(默认路径)'}`);
  console.log(`  uploads=${UPLOAD_DIR}`);
  try { require('./lib/backup-all').startAuto(); } catch (e) { console.error('[backup] 启动失败', e && e.message); }
  /* ★ 媒体回收站定期清除（2026-12-08 老吕：「但要有回收站功能，定期清除」）
     ---------------------------------------------------------------------
     老吕要的"定期清除"必须**自动发生**，不能指望客户记得点按钮 ——
     回收站的意义是"删错了能救"，不是"变成一个更大的垃圾堆"。

     ★ 三次触发，缺一不可：
       ① 启动时补跑一次（服务器停了几天，回来要立刻补上）；
       ② 之后每 6 小时一次（够勤，且不会在凌晨把磁盘 IO 打满）；
       ③ 如果中间重启过，定时器会重新算，不会漏。
     ★ 顺序：**先补跑再挂定时器**。反过来的话，重启当天要等 6 小时，
       而那 6 小时里磁盘上那些过期文件仍然占着，等于"定期"失效一次。
     ★ 只清 deleted_at 超过 KEEP_DAYS 的；在用的图一张都不碰。 */
  try {
    const MEDIA = require('./lib/media');
    const sweep = (why) => {
      try {
        const n = MEDIA.purgeExpired(MEDIA.KEEP_DAYS);
        if (n) console.log(`[media] ${why}：清掉 ${n} 个超过 ${MEDIA.KEEP_DAYS} 天的回收站文件`);
      } catch (e) { console.error('[media] 回收站清理失败：', e && e.message); }
    };
    setTimeout(() => sweep('启动补跑'), 60000).unref?.();
    const t = setInterval(() => sweep('定期'), 6 * 3600 * 1000);
    if (t.unref) t.unref();
    console.log(`[media] 回收站保留 ${MEDIA.KEEP_DAYS} 天，每 6 小时清一次`);
  } catch (e) { console.error('[media] 回收站定时任务启动失败：', e && e.message); }

  /* ★ 邮件订阅的发信循环（2026-12-12，P1-7）
     ---------------------------------------------------------------------
     为什么是后台轮询而不是"发文时立刻发"：发文请求要立刻返回（人在等页面跳转），
     而 SMTP 一封 1–3 秒、300 个订户要十几分钟。只能异步。
     ★ 没配 SMTP 时 start() 只打一行日志就返回，功能整体不出现。
     ★ 内部已 try/catch + unref：一个订户邮箱写错不许把进程搞挂，也不许拖着不退出。 */
  try { require('./lib/subscribe').start({ origin: ORIGIN }); }
  catch (e) { console.error('[subscribe] 启动失败：', e && e.message); }

  /* 启动时把当前默认色推一遍。
   *
   * 为什么必须做：别的频道可能刚重启、或者上次推送失败过，data/theme.json
   * 还是旧的（甚至没有）。管理员不会为了"让论坛跟上"专门去点一次应用，
   * 所以自愈要放在启动时 —— 每次重启都是一次对齐。
   *
   * 不阻塞启动、不抛错：推不动就记一行日志，站点照常服务。 */
  setTimeout(async () => {
    /* ★ 独立站不推配色（2026-11-25 踩）。
     *
     * xuecha-blog 是 blogsrv 的**第二份部署**，但它不是七频道之一 ——
     * 它有自己的一套绿色，把它的 tea 推给七站会把 laolv 全站改成茶绿。
     * 这个坑真的发生了：一次重启把论坛、博客集、源码站、统计的
     * data/theme.json 全写成了 tea，而 laolv 主站自己反而没变（它是推送方）。
     * 修复要手工改五个文件 —— 因为推送是"启动时无条件执行"。
     *
     * 所以：要独立配色就设 PALETTE_PUSH=0。默认 1，七频道行为不变。 */
    if (String(process.env.PALETTE_PUSH || '1') === '0') return;
    try {
      const T = require('./lib/theme');
      const cur = T.fallback();
      const r = await require('./lib/theme-push').apply(cur);
      const bad = r.channels.filter(x => !x.ok);
      if (bad.length) {
        console.log(`  配色同步：${cur} → 已推 ${r.channels.length - bad.length}/${r.channels.length}`
          + `（${bad.map(x => x.label + ' ' + x.err).join('；')}）`);
      } else if (r.channels.length) {
        console.log(`  配色同步：${cur} → ${r.channels.map(x => x.label).join('、')} 全部到位`);
      }
    } catch (e) { console.error('[theme] 同步失败（不影响服务）:', e && e.message); }
  }, 2500);
});

process.on('SIGTERM', () => server.close(() => process.exit(0)));
process.on('SIGINT', () => server.close(() => process.exit(0)));

module.exports = { server, handle };

'use strict';

const fs = require('fs');
const path = require('path');
const http = require('http');
const https = require('https');
const crypto = require('crypto');
const A = require('./admin-db');
const D = require('./db');
/* 上传即转 webp（老吕 2026-12-05 定，全站通用）。唯一实现在 shared/webp.js。 */
const WEBP = require('./webp');

const MAX_BODY = 32 * 1024 * 1024;   // 32MB：长文 + 内嵌图片够用
const MAX_IMG = 12 * 1024 * 1024;    // 单图 12MB

/**
 * 租户博主（scope.role='author'）能调的接口。
 *
 * ★ 判据只有一条：**这个动作动的是"我这个博客的内容"，还是"整个平台"**。
 *   `option`/`palette`/`layout`/`comment/settings`/`stat/settings`/`links/save`/`release`
 *   动的是全站配置与全部租户的配色 —— 一律不给；剩下的都是内容侧的读写。
 * ★ 为什么用白名单：以后新增一个 action，白名单默认拒绝。
 *   这个接口一次能改的东西跨度太大，默认放行是不可接受的。
 */
const AUTHOR_API = new Set([
  'save', 'status', 'delete',
  'meta/save', 'meta/delete',
  'comment/status', 'comment/delete', 'comment/bulk',
  'upload', 'media-alt', 'media-del',
  'preview', 'proxy-image',
  /* P2-4：AI 建议（2026-12-12）。博主能用 —— 这是写他自己的文章；
     但它**只返回建议、不写库**，所以放进这个白名单不会多开一个改站的口子。 */
  'ai/suggest',
]);

function json(res, code, obj) {
  const s = JSON.stringify(obj);
  res.writeHead(code, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'content-length': Buffer.byteLength(s),
  });
  res.end(s);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let n = 0;
    req.on('data', c => {
      n += c.length;
      if (n > MAX_BODY) { reject(new Error('body too large')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

async function readJson(req) {
  const buf = await readBody(req);
  if (!buf.length) return {};
  try { return JSON.parse(buf.toString('utf8')); } catch (e) { throw new Error('bad json'); }
}


function sniffImage(buf) {
  if (buf.length < 16) return null;
  if (buf.slice(0, 4).toString('latin1') === 'RIFF' && buf.slice(8, 12).toString('latin1') === 'WEBP') return 'webp';
  if (buf[0] === 0x89 && buf.slice(1, 4).toString('latin1') === 'PNG') return 'png';
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'jpg';
  if (buf.slice(0, 3).toString('latin1') === 'GIF') return 'gif';
  if (buf.slice(4, 12).toString('latin1') === 'ftypavif') return 'avif';
  return null;
}

/**
 * 存一个**文档类**附件（2026-12-02）。
 * ★ 为什么需要：下载中心要传画册 PDF，而上传接口原来只认图片（sniffImage），
 *   客户点「上传文件」会得到「不是支持的图片格式」——功能等于不存在。
 * ★ 只放这几个扩展名：html / svg / js 一律不收，它们能在本站域名下执行脚本，
 *   上传口就变成了 XSS 入口。
 */
const DOC_EXT = {
  pdf: 'pdf', zip: 'zip',
  doc: 'doc', docx: 'docx', xls: 'xls', xlsx: 'xlsx', ppt: 'ppt', pptx: 'pptx',
  txt: 'txt', csv: 'csv',
};
function sniffDoc(buf, name) {
  const ext = String(name || '').toLowerCase().match(/\.([a-z0-9]{2,5})$/);
  const e = ext ? ext[1] : '';
  if (!DOC_EXT[e]) return null;
  /* 内容对得上的才放行：PDF 必须是 %PDF-，zip 系（含 docx/xlsx/pptx）必须是 PK\x03\x04 */
  const head = buf.slice(0, 5).toString('latin1');
  if (e === 'pdf' && head.slice(0, 5) !== '%PDF-') return null;
  if (['zip', 'docx', 'xlsx', 'pptx'].includes(e) && head.slice(0, 2) !== 'PK') return null;
  return DOC_EXT[e];
}
function saveFile(buf, ext, alt) {
  const root = A.uploadsDir();
  const ym = new Date().toISOString().slice(0, 7).replace('-', '');
  const dir = path.join(root, ym);
  fs.mkdirSync(dir, { recursive: true });
  const name = crypto.randomBytes(8).toString('hex') + '.' + ext;
  fs.writeFileSync(path.join(dir, name), buf);
  return { url: '/uploads/' + ym + '/' + name, name, bytes: buf.length, alt: alt || '', doc: true };
}

/* 存一张图。★ 2026-12-05：这里**不再做格式决策**，只按给定扩展名存字节。
   "上传即转 webp" 的唯一入口是 lib/webp.js（async），调用方先转再进来。
   ★ 副作用留意：saveImage 被 lib/corp-route.js 复用（招聘投递的附件），
     那是同步上下文。企业站附件也走 lib/webp.js 的话要改那边为 async ——
     本轮先只覆盖"博客/论坛上传"两个真正的传图口，企业站附件下轮再统一。 */
function saveImage(buf, ext, alt) {
  const root = A.uploadsDir();
  const ym = new Date().toISOString().slice(0, 7).replace('-', '');
  const dir = path.join(root, ym);
  fs.mkdirSync(dir, { recursive: true });
  const name = crypto.randomBytes(8).toString('hex') + '.' + ext;
  fs.writeFileSync(path.join(dir, name), buf);
  return { url: '/uploads/' + ym + '/' + name, name, bytes: buf.length, alt: alt || '' };
}

const dns = require('dns');

function isPrivateIp(ip) {
  const s = String(ip || '').toLowerCase();
  if (!s) return true;                       // 解析不出来就当危险

  if (s.includes(':')) {
    if (s === '::1' || s === '::') return true;
    const m = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(s);
    if (m) return isPrivateIp(m[1]);
    if (/^f[cd][0-9a-f]{2}:/.test(s)) return true;
    if (/^fe[89ab][0-9a-f]:/.test(s)) return true;
    if (/^ff[0-9a-f]{2}:/.test(s)) return true;
    return false;
  }

  const parts = s.split('.').map(Number);
  if (parts.length !== 4 || parts.some(n => !Number.isInteger(n) || n < 0 || n > 255)) return true;
  const [a, b] = parts;
  if (a === 0) return true;                              // 0.0.0.0/8
  if (a === 10) return true;                             // 私有 A
  if (a === 127) return true;                            // 回环
  if (a === 169 && b === 254) return true;               // 链路本地（云元数据）
  if (a === 172 && b >= 16 && b <= 31) return true;      // 私有 B
  if (a === 192 && b === 168) return true;               // 私有 C
  if (a === 100 && b >= 64 && b <= 127) return true;     // CGNAT
  if (a >= 224) return true;                             // 组播 + 保留
  if (a === 192 && b === 0) return true;                 // 192.0.0.0/24
  if (a === 198 && (b === 18 || b === 19)) return true;  // 基准测试段
  return false;
}

function hostIsSafe(hostname) {
  return new Promise(resolve => {
    const h = String(hostname || '').replace(/^\[|\]$/g, '');
    if (!h) return resolve(false);
    if (/^\d+\.\d+\.\d+\.\d+$/.test(h) || h.includes(':')) {
      return resolve(!isPrivateIp(h));
    }
    if (/^(localhost|.*\.local|.*\.internal|.*\.localhost)$/i.test(h)) return resolve(false);

    dns.lookup(h, { all: true }, (err, addrs) => {
      if (err || !addrs || !addrs.length) return resolve(false);
      resolve(addrs.every(a => !isPrivateIp(a.address)));
    });
  });
}

function fetchRemote(urlStr, redirects = 0) {
  return new Promise((resolve, reject) => {
    if (redirects > 3) return reject(new Error('too many redirects'));
    let u;
    try { u = new URL(urlStr); } catch (e) { return reject(new Error('bad url')); }
    if (!/^https?:$/.test(u.protocol)) return reject(new Error('bad protocol'));

    hostIsSafe(u.hostname).then(safe => {
      if (!safe) return reject(new Error('地址不可用'));
      doFetch(u, redirects).then(resolve, reject);
    }, () => reject(new Error('地址不可用')));
  });
}

function doFetch(u, redirects) {
  return new Promise((resolve, reject) => {
    const mod = u.protocol === 'https:' ? https : http;
    const req = mod.request({
      method: 'GET',
      hostname: u.hostname,
      port: u.port || (u.protocol === 'https:' ? 443 : 80),
      path: u.pathname + u.search,
      timeout: 12000,
      headers: {
        'user-agent': 'Mozilla/5.0 (compatible; laolv-blog-imgproxy/1.0)',
        accept: 'image/*,*/*;q=0.8',
        referer: u.origin + '/',
      },
    }, res => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        res.resume();
        return resolve(fetchRemote(new URL(res.headers.location, u).toString(), redirects + 1));
      }
      if (res.statusCode !== 200) { res.resume(); return reject(new Error('http ' + res.statusCode)); }
      const chunks = [];
      let n = 0;
      res.on('data', c => {
        n += c.length;
        if (n > MAX_IMG) { req.destroy(); reject(new Error('image too large')); return; }
        chunks.push(c);
      });
      res.on('end', () => resolve(Buffer.concat(chunks)));
      res.on('error', reject);
    });
    req.on('timeout', () => { req.destroy(); reject(new Error('timeout')); });
    req.on('error', reject);
    req.end();
  });
}


function sameOrigin(req) {
  const host = String(req.headers.host || '').toLowerCase();
  const pick = (h) => {
    const v = req.headers[h];
    if (!v) return null;
    try { return new URL(v).host.toLowerCase(); } catch (e) { return null; }
  };
  const o = pick('origin');
  if (o) return o === host;
  const r = pick('referer');
  return r ? r === host : false;
}

/* ── AI 建议的账号级限流（P2-4，2026-12-12）──────────────────────────────────
   ★ 按**账号**算，不按 IP：按 IP 的话同一个办公室（NAT 出口相同）的两位博主
     共用一个额度；而换代理的脚本本来就不靠这一层挡（它挡的是误点与玩闹）。
   ★ 内存计数，进程重启即清零 —— 这是刻意的：AI 建议不是安全闸门，
     它是"别让一次手滑花掉几十块"。为它建一张表反而多一份要备的数据。
   ★ 上限 30 次 / 10 分钟：一个正常人写一整篇用不到 30 次，
     但"反复点着玩"会很快撞上。 */
const AI_HITS = new Map();
function aiLimitOk(me) {
  const who = String((me && me.username) || '') || '_';
  const now = Date.now();
  const WINDOW = 10 * 60 * 1000;
  const MAX = Number(process.env.AI_ASSIST_PER10MIN || 30);
  const arr = (AI_HITS.get(who) || []).filter(t => now - t < WINDOW);
  if (arr.length >= MAX) { AI_HITS.set(who, arr); return false; }
  arr.push(now);
  AI_HITS.set(who, arr);
  /* 顺手清一下别的账号的过期记录：不清的话这张 Map 会一直长
     （每个用户名一条，永不回收）。只在这个账号真的在用时清一次，成本可忽略。 */
  if (AI_HITS.size > 500) {
    for (const [k, v] of AI_HITS) {
      if (!v.some(t => now - t < WINDOW)) AI_HITS.delete(k);
    }
  }
  return true;
}

async function handle(ctx) {
  const { req, res, url, me } = ctx;
  const p = url.pathname;
  if (!p.startsWith('/admin-api/')) return false;

  if (!me) return json(res, 401, { ok: false, err: '未登录' }), true;
  /* ★ 2026-12-04：闸门从「只认超管」改成两档（与 server.js 的 adminScope 同一口径，
     scope 由调用方算好传进来，避免两处各写一遍必然走偏）。
     ★★ 为什么不干脆全放开：这个接口一次能做的事跨度极大 ——
        `option` 改的是全站配置，`palette` 改的是所有人的配色，`release` 触发重建。
       博主能调用的只有"自己博客的内容"这一类，其余一律 403。 */
  const scope = ctx.scope || (me.role === 'admin' ? { role: 'admin' } : null);
  if (!scope) return json(res, 403, { ok: false, err: '需要管理员权限' }), true;

  if (req.method !== 'GET' && req.method !== 'HEAD' && !sameOrigin(req)) {
    return json(res, 403, { ok: false, err: '跨站请求被拒绝' }), true;
  }

  const action = p.slice('/admin-api/'.length);
  if (scope.role !== 'admin' && !AUTHOR_API.has(action)) {
    return json(res, 403, {
      ok: false,
      err: '这个操作属于平台管理，博主的后台里没有它（要改站点配置请找站长）。',
    }), true;
  }

  try {
    if (action === 'save' && req.method === 'POST') {
      const b = await readJson(req);
      /* ★ 2026-12-02：加企业站三型（product/case/job）。
         以前这里只有 page / post 两档，企业站保存后类型被改成 post，
         列表按 type 过滤 → 「保存成功但列表里没有」。 */
      const TYPES = ['page', 'post', 'product', 'case', 'job', 'download', 'doc'];
      /* 与 lib/admin-db.js 的 CONTENT_TYPES、lib/corp.js 的 TYPES 三处必须一致 */
      const type = TYPES.includes(String(b.type || '')) ? String(b.type) : 'post';
      const fields = {
        title: String(b.title || '').trim().slice(0, 300) || '(无标题)',
        slug: A.slugify(b.slug || '') || undefined,
        excerpt: String(b.excerpt || '').slice(0, 2000),
        content: String(b.content || ''),
        keywords: String(b.keywords || '').slice(0, 500),
        description: String(b.description || '').slice(0, 500),
        status: ['publish', 'draft', 'private'].includes(b.status) ? b.status : 'draft',
      };
      if (!fields.slug) delete fields.slug;

      let id = Number(b.id) || 0;
      if (id) {
        /* ★ 归属校验的返回值必须看（2026-12-04）：updateContent 在
           "这条不是本博客的"时返回 false 且什么都不改。
           原来这里丢掉返回值 → 博主手改 id 保存别人的文章，
           接口回 `{ok:true}`、页面提示"已保存" —— 而他改的东西一个字节都没写。
           那种"保存成功但没保存"最难查：看着像缓存，其实是权限。 */
        if (!A.updateContent(id, fields)) {
          return json(res, 404, { ok: false, err: '这篇文章不在你的博客里，改不了。' }), true;
        }
      } else {
        id = A.createContent({ ...fields, type, author_id: me.id || 0 });
      }
      if (Array.isArray(b.cats) || Array.isArray(b.tags)) {
        A.setMetas(id, b.cats || [], b.tags || []);
      }
      /* ── 付费墙（2026-12-12，P2-2）──────────────────────────────────────
         ★ 只有 `type === 'post'` 处理：页面/产品/资料不卖单篇，
           它们的付费形态是"整站会员"，给它们挂开关只会造出怪东西。
         ★ 只在 `b.pw !== undefined` 时才动库 —— 不带这个键的调用
           （脚本导入、AI 生成、第三方批量）不该顺手把别人的收费设置删掉。
           `b.pw.on=false` 是**明确要求取消**，那时才 DELETE。
         ★ 写入时 blogId 由服务端取，不读请求里的值 —— 否则能给别人站设收费。 */
      if (type === 'post' && b.pw !== undefined) {
        try {
          const PWA = require('./paywall');
          const pwOn = !!(b.pw && b.pw.on);
          const bid = Number(A.blogId ? A.blogId() : 1) || 1;
          PWA.setItem(id, bid, pwOn ? {
            on: true,
            price: Math.max(0, Number(b.pw.price) || 0),
            free_pct: Math.min(95, Math.max(1, Number(b.pw.free_pct) || 35)),
            free_chars: Math.max(0, Number(b.pw.free_chars) || 0),
            note: String(b.pw.note || ''),
          } : null);
        } catch (e) { console.error('[api] paywall ' + (e && e.message)); }
      }
      /* 企业站的产品参数 / 案例指标：`参数名: 值` 一行一条。
         ★ 只对 corp 三型处理 —— 普通文章没有这个字段，传空也不该去清库。 */
      if (['product', 'case', 'job', 'download'].includes(type) && typeof b.specs === 'string') {
        const sp = {};
        for (const ln of b.specs.split('\n')) {
          const s2 = ln.trim();
          if (!s2) continue;
          const i2 = s2.search(/[:：]/);
          if (i2 <= 0) continue;                       // 没有冒号或名字为空 → 跳过
          const k = s2.slice(0, i2).trim();
          const v = s2.slice(i2 + 1).trim();
          if (k && v) sp[k] = v;
        }
        try { A.setSpecs(id, sp); } catch (e) { console.error('[api] setSpecs', e && e.message); }
      }
      /* 封面 / 推荐 */
      if (['product', 'case', 'job', 'download'].includes(type)) {
        try {
          /* 下载中心：文件地址与大小。同 cover 一样只碰自己的那几个 name。 */
          if (typeof b.file_url === 'string' || typeof b.file_size === 'string') {
            const db3 = A.open();
            db3.prepare("DELETE FROM fields WHERE content_id=? AND name IN ('file_url','file_size')").run(id);
            const ins2 = db3.prepare('INSERT INTO fields (content_id,name,value) VALUES (?,?,?)');
            if (String(b.file_url || '').trim()) ins2.run(id, 'file_url', String(b.file_url).trim());
            if (String(b.file_size || '').trim()) ins2.run(id, 'file_size', String(b.file_size).trim());
          }
          if (typeof b.cover === 'string') {
            const db2 = A.open();
            db2.prepare("DELETE FROM fields WHERE content_id=? AND name='cover'").run(id);
            if (b.cover.trim()) db2.prepare('INSERT INTO fields (content_id,name,value) VALUES (?,?,?)')
              .run(id, 'cover', b.cover.trim());
          }
          if (b.featured !== undefined) {
            A.updateContent(id, { featured: b.featured ? 1 : 0 });
          }
          /* ★ 双写（2026-12-03）：批量/接口导入这条路也会写 fields，
             写完必须同步到 content_values，否则"后台改的有、接口导的没有"，
             切读那天会发现一部分产品参数凭空消失。
             调 admin-db 的同一个函数 —— 同步逻辑只有一份实现。 */
          A.syncValues(id);
        } catch (e) { console.error('[api] corp fields', e && e.message); }
      }
      if (b.tr && typeof b.tr === 'object') {
        for (const [lang, f] of Object.entries(b.tr)) {
          if (!f || lang === 'zh') continue;
          A.saveTranslation(id, lang, {
            title: String(f.title || '').slice(0, 300),
            excerpt: String(f.excerpt || '').slice(0, 2000),
            content: String(f.content || ''),
            status: ['publish', 'draft'].includes(f.status) ? f.status : 'publish',
          });
        }
      }
      return json(res, 200, { ok: true, id, url: '/' + (fields.slug || '') }), true;
    }

    if (action === 'status' && req.method === 'POST') {
      const b = await readJson(req);
      A.setStatus(Number(b.id), ['publish', 'draft', 'private', 'trash'].includes(b.status) ? b.status : 'draft');
      return json(res, 200, { ok: true }), true;
    }
    if (action === 'delete' && req.method === 'POST') {
      const b = await readJson(req);
      A.deleteContent(Number(b.id));
      return json(res, 200, { ok: true }), true;
    }

    if (action === 'meta/save' && req.method === 'POST') {
      const b = await readJson(req);
      const type = b.type === 'tag' ? 'tag' : 'category';
      const name = String(b.name || '').trim().slice(0, 80);
      if (!name) return json(res, 400, { ok: false, err: '名称不能为空' }), true;
      if (b.id) {
        A.renameMeta(Number(b.id), name, b.slug ? A.slugify(b.slug) : null);
        return json(res, 200, { ok: true, id: Number(b.id) }), true;
      }
      const id = A.createMeta(type, name, b.slug ? A.slugify(b.slug) : '');
      return json(res, 200, { ok: true, id }), true;
    }
    if (action === 'meta/delete' && req.method === 'POST') {
      const b = await readJson(req);
      A.deleteMeta(Number(b.id));
      return json(res, 200, { ok: true }), true;
    }

    if (action === 'comment/status' && req.method === 'POST') {
      const b = await readJson(req);
      A.setCommentStatus(Number(b.id), String(b.status || ''));
      return json(res, 200, { ok: true }), true;
    }
    if (action === 'comment/delete' && req.method === 'POST') {
      const b = await readJson(req);
      A.deleteComment(Number(b.id));
      return json(res, 200, { ok: true }), true;
    }
    if (action === 'comment/bulk' && req.method === 'POST') {
      const b = await readJson(req);
      const act = String(b.act || '');
      const n = A.bulkComments(b.ids, act === 'delete' ? 'delete' : act);
      return json(res, 200, { ok: true, n }), true;
    }
    if (action === 'comment/settings' && req.method === 'POST') {
      const b = await readJson(req);
      A.setOption('comment.moderation', b.moderation ? '1' : '0');
      A.setOption('comment.max_links', String(Math.max(0, Math.min(20, Number(b.maxLinks) || 0))));
      A.setOption('comment.blacklist', String(b.blacklist || '').slice(0, 20000));
      A.setOption('comment.banned', String(b.banned || '').slice(0, 20000));
      D.reload();     // 前台评论提交读的是缓存那份
      return json(res, 200, { ok: true }), true;
    }

    if (action === 'stat/settings' && req.method === 'POST') {
      const b = await readJson(req);
      const siteId = String(b.siteId || '').trim();
      if (siteId && !/^[a-z0-9_-]{4,32}$/i.test(siteId)) {
        return json(res, 400, { ok: false, err: '站点 ID 格式不对（8 位字母数字，例如 b1ee735e）' }), true;
      }
      let origin = String(b.origin || '').trim().replace(/\/+$/, '');
      if (origin && !/^https?:\/\/[^\s"'<>]{3,200}$/i.test(origin)) {
        return json(res, 400, { ok: false, err: '统计地址要以 http(s):// 开头' }), true;
      }
      A.setOption('stats.enabled', b.enabled ? '1' : '0');
      A.setOption('stats.site_id', siteId);
      A.setOption('stats.origin', origin);
      D.reload();     // 前台选项缓存（TTL 30 秒）要立刻失效，否则"保存了没生效"
      return json(res, 200, { ok: true }), true;
    }

    if (action === 'links/save' && req.method === 'POST') {
      const b = await readJson(req);
      const raw = String(b.text || '');
      const out = [], dropped = [];
      for (const line0 of raw.split(/\r?\n/)) {
        const line = line0.trim();
        if (!line || line.startsWith('#')) continue;
        const parts = line.split('|').map(s => s.trim());
        const name = parts[0] || '';
        const url = parts[1] || '';
        const desc = parts.slice(2).join(' ').trim();
        if (!/^https?:\/\/[^\s]+$/i.test(url)) { dropped.push(line.slice(0, 40)); continue; }
        out.push({ name: (name || url).slice(0, 60), url: url.slice(0, 300), desc: desc.slice(0, 120) });
      }
      if (out.length > 200) {
        return json(res, 400, { ok: false, err: '最多 200 条，现在有 ' + out.length + ' 条' }), true;
      }
      A.setOption('links', JSON.stringify(out));
      D.reload();
      return json(res, 200, { ok: true, count: out.length, dropped: dropped.slice(0, 8) }), true;
    }

    /* 应用默认色系：写自己 + 推给所有频道，并把每一站的结果**报出来**。
     *
     * 为什么单独一个 action 而不复用 'option'：
     *   通用 option 只管存值，不知道"这个值要通知另外六个服务"。
     *   推送失败必须让管理员看见（哪一站没跟上），静默不同步是最难查的那类问题。 */
    if (action === 'palette' && req.method === 'POST') {
      const b = await readJson(req);
      const key = String(b.palette || '').trim();
      const T = require('./theme');
      if (!T.KINDS.has(key)) return json(res, 400, { ok: false, err: '色系名不对' }), true;

      let r;
      try {
        r = await require('./theme-push').apply(key);
      } catch (e) {
        return json(res, 500, { ok: false, err: String(e && e.message || e).slice(0, 160) }), true;
      }
      // 旧键一起写：老代码/老接口还有读 blog.palette 的地方，双写一次成本为零
      try { A.setOption('blog.palette', key); } catch (e) { /* 不影响主流程 */ }
      D.reload();
      return json(res, 200, {
        ok: r.self,
        palette: key,
        channels: r.channels,
        failed: r.channels.filter(x => !x.ok).length,
      }), true;
    }

    /**
     * 换版式（2026-11-25）。
     *
     * ★ 与 `palette` 的关键差别，改之前必须明白：
     *   色系是**七频道共享**的（laolv 的统一门面），所以要推给其他站；
     *   版式是**每个博客自己的**（laolvcms 可以有多个博客，一个博客一套版式），
     *   绝不能推 —— 把文档站的结构推给论坛/统计站是灾难。
     *   所以这里只写自己库里的 `blog.layout`，一个 HTTP 请求都不发。
     */
    if (action === 'layout' && req.method === 'POST') {
      const b = await readJson(req);
      const key = String(b.layout || '').trim().toLowerCase();
      const CSS = require('./theme-css');
      if (!CSS.LAYOUTS.has(key)) {
        return json(res, 400, { ok: false, err: '版式名不对（可用：' + [...CSS.LAYOUTS].join(' / ') + '）' }), true;
      }
      A.setOption('blog.layout', key);
      D.reload();
      return json(res, 200, { ok: true, layout: key }), true;
    }

    if (action === 'option' && req.method === 'POST') {
      const b = await readJson(req);
      const name = String(b.name || '').trim();
      if (!/^[\w.-]{1,80}$/.test(name)) return json(res, 400, { ok: false, err: 'bad name' }), true;
      A.setOption(name, b.value === undefined ? '' : String(b.value).slice(0, 20000));
      D.reload();
      return json(res, 200, { ok: true }), true;
    }

    if (action === 'upload' && req.method === 'POST') {
      const buf = await readBody(req);
      if (!buf.length) return json(res, 400, { ok: false, err: '空文件' }), true;
      let body = buf;
      const head = buf.slice(0, 64).toString('latin1');
      if (head.startsWith('data:')) {
        const txt = buf.toString('utf8');
        const i = txt.indexOf(',');
        body = Buffer.from(txt.slice(i + 1), 'base64');
      }
      const name = url.searchParams.get('name') || '';
      /* ★ 记归属（2026-12-04 博主后台）：`uploads/` 全站共用一个目录，
         文件名是随机 hex，事后无从判断"这张图是谁传的"。
         而博主能删图 —— 不记归属，他一次误删就能删掉主站的配图。
         ⇒ 上传当场写 `by=<当前博客 id>`，删图时据此校验。
         ★ 2026-12-08 起**同时写 attachments 表**（lib/media.js）：
           那是媒体库的真源，"全部媒体都要分开"靠它。
           `_index.json` 继续写（alt 还放在那儿，前端在读），
           但归属与清理都改由数据库负责 —— JSON 索引没法做"没有记录就清除"，
           因为它本身就不完整（43 上 97 个文件只记了 3 个）。 */
      const stamp = (r) => {
        try { A.setMediaMeta(r.url, { by: A.blogId() }); } catch (e) { /* 索引写不进不影响上传 */ }
        try {
          require('./media').record(r.url, {
            blogId: A.blogId(),
            name: r.name,
            ext: (r.name || '').split('.').pop(),
            size: r.bytes,
            source: 'upload',
          });
        } catch (e) { /* 记账失败不影响上传本身，孤儿清扫会兜住 */ }
        return r;
      };
      const iext = sniffImage(body);
      if (iext) {
        if (body.length > MAX_IMG) return json(res, 413, { ok: false, err: '图片超过 12MB' }), true;
        /* ★★ 上传即转 webp（2026-12-05 老吕定：所有上传图片一律转 webp）。
           放在这里而不是 saveImage 里面，是因为转换要 await（子进程）。
           ★ 上限判在原图（用户看到的是"我传了多大"），转换后通常更小。
           ★ 转不成也照样存（降级），但会把原因打进日志，服务器上闸门判红 ——
             不许"静默按 jpg 存了"当成成功。 */
        const w = await WEBP.toWebp(body, iext);
        WEBP.noteIfFailed(w, 'admin upload');
        const saved = saveImage(w.buf, w.ext, name);
        return json(res, 200, {
          ok: true,
          ...stamp(saved),
          /* 前端据此显示"已转 webp"，也为验收留证据（字节数前后可对） */
          webp: w.converted, ext: w.ext, before: w.before, after: w.after,
        }), true;
      }
      /* 不是图片 → 试文档（下载中心传画册）。上限 24MB。 */
      const dext = sniffDoc(body, name);
      if (!dext) return json(res, 415, { ok: false, err: '只支持图片，或 pdf / zip / office / txt / csv' }), true;
      if (body.length > 24 * 1024 * 1024) return json(res, 413, { ok: false, err: '文件超过 24MB' }), true;
      return json(res, 200, { ok: true, ...stamp(saveFile(body, dext, name)) }), true;
    }

    /* 媒体库：改 alt / 删图（2026-12-01 补）
       ------------------------------------------------------------------
       ★ 这两个接口前端一直在调（public/admin.js 的 media-alt / media-del），
         但后端从来没实现过 —— 请求打到 /admin-api/ 落到最后 return false，
         表现是点了「删除」没反应、alt 也存不上。
         媒体库有 5,482 张源站图片之后，这两个功能不补就是不可用的后台。 */
    if (action === 'media-alt' && req.method === 'POST') {
      const b = await readJson(req);
      const u = String(b.url || '');
      if (!/^\/(uploads|static)\//.test(u)) return json(res, 400, { ok: false, err: '地址不对' }), true;
      A.setMediaMeta(u, { alt: String(b.alt || '').slice(0, 300) });
      return json(res, 200, { ok: true }), true;
    }

    /* ★★★ 删除 → **移入回收站**（2026-12-08 老吕：「但要有回收站功能」）
       ------------------------------------------------------------------
       改造前这里直接 `fs.unlinkSync(file)` —— 抹掉就没有了，删错一张配图
       只能重新上传，原文件名、alt、哪篇文章在用全丢了。
       现在：动的是 `attachments.deleted_at` + 文件移到 `uploads/.trash/`，
       30 天内可以在「媒体库 › 回收站」一键恢复。

       ★ 顺序：**先移文件、再打标记**。反过来的话，中途失败会得到
         "库里说已删、文件还在"—— 那时候列表里看不见它、磁盘上又占着，
         就是典型的两边都不认账。
       ★ 引用检查与归属校验保留在前面：进回收站虽然能恢复，但会让
         在用这张图的文章立刻破图，所以仍然要先问一声。 */
    if (action === 'media-del' && req.method === 'POST') {
      const b = await readJson(req);
      const u = String(b.url || '');
      if (!/^\/(uploads|static)\//.test(u)) return json(res, 400, { ok: false, err: '地址不对' }), true;

      const MEDIA = require('./media');

      /* ★ 归属校验（2026-12-04 博主后台）：博主只能删**自己上传的**图。
         ★ 2026-12-08 起判据改成 `attachments.blog_id`（数据库），
           不再看 `_index.json` 的 by —— JSON 索引漏记的那 94 张
           以前"谁都能删"或"谁都删不掉"，取决于有没有记录，纯凭运气。 */
      if (A.blogId() !== 1) {
        let bid = 0;
        try {
          const row = A.open().prepare('SELECT blog_id FROM attachments WHERE file_path=?').get(u);
          bid = row ? Number(row.blog_id) || 0 : 0;
        } catch (e) { bid = 0; }
        /* 库里没有这条（老文件）→ 交给 moveToTrash 补录，不在这里拦 */
        if (bid && bid !== A.blogId()) {
          return json(res, 403, {
            ok: false,
            err: '这张图不是你这个博客上传的，不能在这里删。要用就先用着，它不会消失。',
          }), true;
        }
      }

      /* 先查引用：还有文章在用就先报 409，把标题列出来让管理员自己判断 */
      if (!b.force) {
        let refs = [];
        try { refs = A.findRefsTo(u) || []; } catch (e) { refs = []; }
        if (refs.length) return json(res, 409, { ok: false, refs }), true;
      }

      let r;
      try { r = MEDIA.moveToTrash(u, { blogId: A.blogId(), force: !!b.force }); } catch (e) {
        r = { ok: false, err: '删除失败：' + e.message };
      }
      if (!r.ok) return json(res, 400, { ok: false, err: r.err || '删除失败' }), true;
      return json(res, 200, {
        ok: true,
        id: r.id,
        trash: true,
        /* 前端据此显示「已移入回收站，30 天内可恢复」 */
        msg: '已移入回收站，30 天内可以在「回收站」里恢复',
      }), true;
    }

    /* ── 回收站与体检（2026-12-08 媒体改造新增）─────────────────────────
       ★ 这几个接口都要求 POST + 后台登录（外层已经校验过），
         且都走 lib/media.js，不在这里各自拼 SQL —— 一处口径，一处修。 */
    if (action === 'media-restore' && req.method === 'POST') {
      const b = await readJson(req);
      const MEDIA = require('./media');
      const r = MEDIA.restore(Number(b.id || 0), { blogId: A.blogId() });
      if (!r.ok) return json(res, 400, r), true;
      return json(res, 200, { ok: true, msg: '已恢复到媒体库' }), true;
    }

    if (action === 'media-purge' && req.method === 'POST') {
      const b = await readJson(req);
      const MEDIA = require('./media');
      const r = MEDIA.purge(Number(b.id || 0), { blogId: A.blogId() });
      if (!r.ok) return json(res, 400, r), true;
      return json(res, 200, { ok: true, msg: '已彻底删除，不可恢复' }), true;
    }

    if (action === 'media-empty' && req.method === 'POST') {
      const MEDIA = require('./media');
      const n = MEDIA.emptyTrash({ blogId: A.blogId() });
      return json(res, 200, { ok: true, n, msg: '已清空 ' + n + ' 项，不可恢复' }), true;
    }

    /* 体检：把目录里有、库里没记录的文件补录进来（不删任何东西） */
    if (action === 'media-backfill' && req.method === 'POST') {
      const MEDIA = require('./media');
      let up, site;
      try { up = MEDIA.backfill({ blogId: A.blogId(), source: 'upload', note: 'admin-backfill' }); } catch (e) { up = { added: 0, scanned: 0 }; }
      try { site = MEDIA.backfill({ blogId: 1, source: 'site', note: 'admin-backfill' }); } catch (e) { site = { added: 0, scanned: 0 }; }
      return json(res, 200, {
        ok: true,
        added: (up.added || 0) + (site.added || 0),
        scanned: (up.scanned || 0) + (site.scanned || 0),
        msg: (up.added || 0) + (site.added || 0) + ' 个文件补录进库，其余 ' +
          ((up.scanned || 0) + (site.scanned || 0)) + ' 个已在库里',
      }), true;
    }

    /* 清扫：库里没有记录的文件 → 移回收站（老吕要的"没记录就自动清除"） */
    if (action === 'media-sweep' && req.method === 'POST') {
      const MEDIA = require('./media');
      const r = MEDIA.sweepOrphans({ blogId: A.blogId() });
      return json(res, 200, {
        ok: true, swept: r.swept, scanned: r.scanned,
        msg: '扫了 ' + r.scanned + ' 个文件，' + r.swept + ' 个无记录 → 已移入回收站',
      }), true;
    }

    /* 发布代理（2026-12-01）
       ------------------------------------------------------------------
       ★ 这个接口**不执行任何命令**，只把白名单参数转发给独立的发布服务
         （127.0.0.1:3499）。真正跑 release 的是那个进程，它没有 shell。
       ★ 令牌存在 options 表（release.token），由发布服务安装时写入。
         这里只读不写 —— 改令牌要去服务器上改文件。
       ★ 超时给 10 分钟：一次 push 要校验上百个 js + 打包 + 重启 + 探活。
       ★ action 三组（2026-12-01）：
         · 只读：status / check / info / history
         · 推送：push —— **必须带 only（一个站）**，后台不给"一键全推"
         · 回滚：rollback —— 必须带 only（一个站），from 可选（备份编号）
       ★ by 直接取当前登录名：发布流水要能回答"谁推的"，不能只记"有人推了"。 */
    if (action === 'release' && req.method === 'POST') {
      const b = await readJson(req);
      const act = String(b.action || '');
      if (!['status', 'check', 'push', 'bump', 'info', 'history', 'rollback'].includes(act)) {
        return json(res, 400, { ok: false, err: '不支持的 action' }), true;
      }
      const token = String(D.opt('release.token', '') || '').trim();
      if (!token) return json(res, 503, { ok: false, err: '还没配发布令牌（服务器上的 release.token）' }), true;

      const payload = { action: act };
      if (b.module) payload.module = String(b.module).slice(0, 40);
      if (b.only) payload.only = String(b.only).slice(0, 200);
      if (b.from) payload.from = String(b.from).slice(0, 20);
      if (b.limit) payload.limit = Number(b.limit) || 30;
      if (b.dry) payload.dry = true;
      payload.by = String((me.nickname || me.username) || ('uid' + (me.id || 0))).slice(0, 40);

      const out = await new Promise(resolve => {
        const u = new URL(String(process.env.RELEASE_DAEMON || 'http://release-daemon:3499') + '/run');
        const mod = u.protocol === 'https:' ? require('https') : require('http');
        const body = Buffer.from(JSON.stringify(payload));
        const rq = mod.request({
          method: 'POST', hostname: u.hostname, port: u.port, path: u.pathname,
          timeout: 10 * 60 * 1000,
          headers: {
            'content-type': 'application/json',
            'content-length': body.length,
            'x-release-token': token,
          },
        }, rs => {
          let d = '';
          rs.setEncoding('utf8');
          rs.on('data', c => { d += c; });
          rs.on('end', () => {
            try { resolve({ code: rs.statusCode, j: JSON.parse(d) }); }
            catch (e) { resolve({ code: rs.statusCode, j: { ok: false, err: '发布服务返回了非 JSON' } }); }
          });
        });
        rq.on('timeout', () => { rq.destroy(); resolve({ code: 504, j: { ok: false, err: '发布服务超时' } }); });
        rq.on('error', e => resolve({ code: 502, j: { ok: false, err: '连不上发布服务：' + e.message } }));
        rq.end(body);
      });

      /* ★ 写操作进本地审计（只读的 status/info/history 不记，否则审计页全是刷屏）。
         跨站的"谁推了什么"另有发布流水（/opt/release/release/history.jsonl），
         这里是"这台机器上谁点过发布"，两个问题两本账。 */
      if (act === 'push' || act === 'rollback' || act === 'bump') {
        try {
          require('./audit').log({
            me, ip: String(req.socket && req.socket.remoteAddress || ''),
            action: 'release.' + act,
            target: payload.only || payload.module || '',
            detail: (out.j && out.j.ok ? '成功' : '失败') + (payload.only ? ' → ' + payload.only : ''),
          });
        } catch (e) { /* 审计写不了不该让发布失败 */ }
      }

      return json(res, out.code || 200, out.j || { ok: false }), true;
    }

    /* ── P2-4 AI 辅助写作（2026-12-12）────────────────────────────────────
       ★★ 这个接口**只读**：它不写库、不改任何文件，返回的就是一段一段的建议，
          接不接受由人在编辑器里决定。整条链路上没有任何"自动落地正文"的路径 ——
          这是"人必须逐句确认"的架构保证，不是靠约定。
       ★ 没配 key 时返回 404，与"这个功能不存在"同义：页面上那张卡也不会渲染。
          做成"点了报错"的话，用户会反复试，然后认为站坏了。
       ★ 限流按账号算：AI 是花钱的，一次调用约 1-3 分钱。默认 30 次 / 10 分钟
          够一个正常人写一整篇，挡不住"故意点着玩"的那种。
       ★ 参数只认 kind/title/draft/n —— 不认 model / api / prompt。
          接受这些等于把本站的 key 变成一个公开的模型代理。 */
    if (action === 'ai/suggest' && req.method === 'POST') {
      const AI = require('./ai-assist');
      if (!AI.enabled()) return json(res, 404, { ok: false, err: '没有这个功能' }), true;
      if (!aiLimitOk(me)) {
        return json(res, 429, { ok: false, err: 'AI 用得有点密，等几分钟再来（草稿没动）。' }), true;
      }
      const b = await readJson(req);
      const r = await AI.suggest({
        kind: String(b.kind || 'continue'),
        title: String(b.title || ''),
        draft: String(b.draft || ''),
        n: Number(b.n) || 3,
      });
      /* 失败用 502/504 而不是 200：HTTP 码错了，前端就只能靠猜。
         502 = 上游不配合；504 = 上游太慢。两者对用户的话术不同。 */
      if (!r.ok) {
        const code = /慢/.test(r.err || '') ? 504 : 502;
        return json(res, code, { ok: false, err: r.err }), true;
      }
      return json(res, 200, { ok: true, items: r.items, kind: r.kind, ms: r.ms }), true;
    }

    if (action === 'preview' && req.method === 'POST') {
      const b = await readJson(req);
      const md = require('./md');
      const html = md.render(String(b.md || '').slice(0, 400000));
      return json(res, 200, { ok: true, html }), true;
    }

    if (action === 'proxy-image' && req.method === 'POST') {
      const b = await readJson(req);
      const src = String(b.url || '');
      if (!/^https?:\/\//i.test(src)) return json(res, 400, { ok: false, err: 'bad url' }), true;
      let buf;
      try {
        buf = await fetchRemote(src);
      } catch (e) {
        console.error('[admin-api] proxy-image', src, e && e.message);
        return json(res, 502, { ok: false, err: '这个地址取不到图片' }), true;
      }
      const ext = sniffImage(buf);
      if (!ext) return json(res, 415, { ok: false, err: '远程地址不是图片' }), true;
      res.writeHead(200, {
        'content-type': 'image/' + ext === 'jpg' ? 'image/jpeg' : 'image/' + ext,
        'cache-control': 'no-store',
        'content-length': buf.length,
      });
      res.end(buf);
      return true;
    }

    return json(res, 404, { ok: false, err: 'no such action' }), true;
  } catch (e) {
    console.error('[admin-api]', action, e && e.message);
    return json(res, 500, { ok: false, err: e && e.message || 'error' }), true;
  }
}

/* ★ sniffDoc / saveFile 也导出（2026-12-02）：前台「招聘投递」要收简历（PDF/doc），
   那是企业站的表单，不是后台的上传口，但**校验规则必须是同一份** ——
   两处各写一份白名单，早晚一处漏掉 html/svg，那个漏的口子就是 XSS。
   导出给 lib/corp-route.js 用，规则只有这里一处。 */
module.exports = { handle, sniffImage, saveImage, sniffDoc, saveFile, MAX_IMG };

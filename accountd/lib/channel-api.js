/* AUTO-GENERATED from shared/channel-api.js (17dc4fdfc624) — 不要直接改这个文件，改 shared/channel-api.js 后跑 node shared/gen-channel-api.js */
'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const KEY = String(process.env.CHANNEL_ADMIN_KEY || '');

/**
 * 本站的 lib/theme.js（色系读写）。
 *
 * 为什么要 try/catch 而不是直接 require：这个文件被复制到六个服务，
 * 其中 accountd 没有 theme.js。写在顶层 require 会让**那个服务整个起不来**
 * （一个可选能力拖垮主进程）；放在这里，只有真有人来推色系时才报错。
 *
 * 用 `require('./theme')` 而不是绝对路径：本文件每个服务都有一份**同目录**副本，
 * 相对路径正好解析到各自的 lib/theme.js —— 这也是当初那段代码能在四个站直接用的原因。
 */
function themeMod() {
  try { return require('./theme'); } catch (e) { return null; }
}

function keyOk(given) {
  if (!KEY) return false;
  const a = Buffer.from(String(given || ''), 'utf8');
  const b = Buffer.from(KEY, 'utf8');
  if (a.length !== b.length) {
    crypto.timingSafeEqual(b, b);
    return false;
  }
  return crypto.timingSafeEqual(a, b);
}

function json(res, code, obj) {
  const b = Buffer.from(JSON.stringify(obj), 'utf8');
  res.writeHead(code, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': b.length,
    'cache-control': 'no-store',
  });
  res.end(b);
}

const NAME_RE = /^[a-z][a-z0-9-]{0,20}-\d{8}-\d{6}\.db$/;

function stamp(d) {
  const t = d || new Date();
  const p = (n) => String(n).padStart(2, '0');
  const u = new Date(t.getTime() + 8 * 3600 * 1000);
  return `${u.getUTCFullYear()}${p(u.getUTCMonth() + 1)}${p(u.getUTCDate())}`
    + `-${p(u.getUTCHours())}${p(u.getUTCMinutes())}${p(u.getUTCSeconds())}`;
}

async function mount(req, res, pathname, opt) {
  if (!pathname.startsWith('/api/channel/')) return false;

  const o = opt || {};
  if (!keyOk(req.headers['x-channel-key'])) {
    json(res, 403, { ok: false, err: '没有配置或密钥不对' });
    return true;
  }

  /* ───────── 默认色系的接收端（2026-11-25） ─────────
   *
   * blogsrv 把「默认色系」推给每一个频道，各站收到后写进自己的 data/theme.json，
   * 页面渲染时直接读（见各站 lib/theme.js）。
   *
   * 为什么推而不是各站去读博客的库：七套库各存各的，跨库只能走 HTTP（铁律 1）。
   * 为什么是推送而不是轮询：改色系是管理员动作、一天没几次；
   * 轮询要每个进程常驻一个定时器，还得处理"博客重启了"的边界。
   *
   * ★★ 这一段原先只存在于 bbssrv / dirsrv / stat2 / codesrv 的**本地副本**里，
   *   四份逐字相同（各 40 行），shared 里没有。后果是：
   *   `node shared/gen-channel-api.js --check` 永远报 6 处不一致，
   *   而照着提示去"修复"（整份覆盖）会把这段抹掉 —— 换色只剩博客自己生效，
   *   症状极难联想回"跑了个生成器"。所以合进 shared，一处维护。
   *
   * ★ `opt.palette === false` 的站不挂这个路由：
   *   · blogsrv 是色系的**源头**，它是推的一方，不该再被推（否则别人的设置能覆盖它）；
   *   · accountd 没有 lib/theme.js，也不渲染前台页面。
   *   默认开，因为"新增一个频道忘了开"是静默失败（换了色它不跟着变），
   *   而"忘了关"会立刻报错（见下面 T 为空那一段）—— 让错误发生在显眼的一侧。 */
  if (o.palette !== false && pathname === '/api/channel/theme') {
    const T = themeMod();
    if (!T) {
      /* 说清楚要改哪里，不写"服务不可用"这种让人无从下手的话。
       * 触发条件：本站没有 lib/theme.js，却收到了色系推送。 */
      json(res, 501, {
        ok: false,
        channel: o.channel,
        err: '本站没有 lib/theme.js，收不了色系推送（要么补这个文件，要么在 server.js 里传 palette: false）',
      });
      return true;
    }
    if (req.method === 'GET') {
      json(res, 200, { ok: true, channel: o.channel, palette: T.fallback(), keys: T.KEYS });
      return true;
    }
    if (req.method !== 'POST') {
      json(res, 405, { ok: false, err: '这个地址用 GET 取、POST 设' });
      return true;
    }
    let body = '';
    req.on('data', c => { if (body.length < 4096) body += c; });
    req.on('end', () => {
      let v = '';
      try { v = String((JSON.parse(body || '{}') || {}).palette || ''); } catch (e) { /* 坏 JSON */ }

      /* ★★ 写盘必须包 try/catch。
       *   2026-11-25 实测：codesrv 的 /app/data 属主是 root、进程是 1000，
       *   写 theme.json 抛 EACCES —— 异常发生在 'end' 回调里，没人接，
       *   **整个进程直接退出**。一个"换个颜色"的请求把源码站打挂了，
       *   而且是 502 而不是报错，现场看起来像"网络问题"。
       *   任何写操作都要假设它会失败：失败返回 500，进程继续活。 */
      let ok = false;
      let err = '';
      try { ok = T.setDefault(v); }
      catch (e) { err = String(e && e.message || e).slice(0, 120); }

      if (ok) return json(res, 200, { ok: true, channel: o.channel, palette: v });
      json(res, err ? 500 : 400, { ok: false, err: err || ('色系名不对：' + v.slice(0, 20)) });
    });
    return true;
  }

  if (pathname === '/api/channel/summary') {
    let data = {};
    if (typeof o.summary === 'function') {
      try { data = (await o.summary()) || {}; }
      catch (e) {
        json(res, 200, { ok: false, channel: o.channel, label: o.label, err: String(e && e.message || e).slice(0, 160) });
        return true;
      }
    }
    json(res, 200, {
      ok: true,
      channel: o.channel,
      label: o.label || o.channel,
      at: Math.floor(Date.now() / 1000),
      data,
    });
    return true;
  }

  if (pathname === '/api/channel/backup') {
    if (req.method !== 'POST') {
      json(res, 405, { ok: false, err: '这个地址只能用 POST' });
      return true;
    }
    if (!o.db) {
      json(res, 200, { ok: true, channel: o.channel, skipped: true, err: '这个频道没有数据库，不用备份' });
      return true;
    }
    if (o.__busy) {
      json(res, 429, { ok: false, channel: o.channel, err: '这个频道正在备份，等一下再试' });
      return true;
    }
    o.__busy = true;
    try {
      const dir = path.join(String(o.dataDir || './data'), 'backups');
      try { fs.mkdirSync(dir, { recursive: true }); } catch (e) { /* 已存在 */ }

      const name = `${o.channel}-${stamp()}.db`;
      const out = path.join(dir, name);
      try {
        const target = out.replace(/\\/g, '/').replace(/'/g, "''");
        o.db().exec(`VACUUM INTO '${target}'`);
      } catch (e) {
        json(res, 500, { ok: false, channel: o.channel, err: '备份没做成：' + String(e && e.message || e).slice(0, 200) });
        return true;
      }

      let size = 0;
      try { size = fs.statSync(out).size; } catch (e) { size = 0; }
      const keep = o.keep === undefined ? 7 : Number(o.keep);
      let pruned = 0;
      if (keep > 0) pruned = prune(dir, o.channel, keep);

      json(res, 200, {
        ok: true, channel: o.channel, label: o.label || o.channel,
        name, size, at: Math.floor(Date.now() / 1000), pruned,
      });
      return true;
    } finally {
      o.__busy = false;
    }
  }

  if (pathname === '/api/channel/backup/file') {
    const f = String(new URL(req.url, 'http://x').searchParams.get('f') || '');
    if (!NAME_RE.test(f) || !f.startsWith(String(o.channel) + '-')) {
      json(res, 400, { ok: false, err: '文件名不对' });
      return true;
    }
    const file = path.join(String(o.dataDir || './data'), 'backups', f);
    let st;
    try { st = fs.statSync(file); } catch (e) {
      json(res, 404, { ok: false, err: '没有这份备份' });
      return true;
    }
    res.writeHead(200, {
      'content-type': 'application/vnd.sqlite3',
      'content-length': st.size,
      'content-disposition': `attachment; filename="${f}"`,
      'cache-control': 'no-store',
    });
    const rs = fs.createReadStream(file);
    rs.on('error', () => { try { res.destroy(); } catch (e) { /* 已断开 */ } });
    rs.pipe(res);
    return true;
  }

  json(res, 404, { ok: false, err: '没有这个接口' });
  return true;
}

function prune(dir, channel, keep) {
  let names = [];
  try {
    names = fs.readdirSync(dir)
      .filter(f => NAME_RE.test(f) && f.startsWith(String(channel) + '-'))
      .map(f => ({ f, m: fs.statSync(path.join(dir, f)).mtimeMs }))
      .sort((a, b) => b.m - a.m);
  } catch (e) { return 0; }
  let n = 0;
  for (const x of names.slice(keep)) {
    try { fs.unlinkSync(path.join(dir, x.f)); n++; } catch (e) { /* 删不掉就算了 */ }
  }
  return n;
}

module.exports = { mount, enabled: !!KEY, KEY_SET: !!KEY, NAME_RE, stamp };

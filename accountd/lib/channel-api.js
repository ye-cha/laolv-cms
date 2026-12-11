/* AUTO-GENERATED from shared/channel-api.js (5893e247d6b7) — 不要直接改这个文件，改 shared/channel-api.js 后跑 node shared/gen-channel-api.js */
'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const KEY = String(process.env.CHANNEL_ADMIN_KEY || '');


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

  
  if (o.palette !== false && pathname === '/api/channel/theme') {
    const T = themeMod();
    if (!T) {
      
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
      try { v = String((JSON.parse(body || '{}') || {}).palette || ''); } catch (e) {  }

      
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
      try { fs.mkdirSync(dir, { recursive: true }); } catch (e) {  }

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
    rs.on('error', () => { try { res.destroy(); } catch (e) {  } });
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
    try { fs.unlinkSync(path.join(dir, x.f)); n++; } catch (e) {  }
  }
  return n;
}

module.exports = { mount, enabled: !!KEY, KEY_SET: !!KEY, NAME_RE, stamp };

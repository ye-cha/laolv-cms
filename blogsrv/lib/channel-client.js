'use strict';

const http = require('http');
const INST = require('./installed');

const NET = {
  bbs: (process.env.CH_BBS || 'http://bbssrv:3400').replace(/\/$/, ''),
  dir: (process.env.CH_DIR || 'http://dirsrv:3611').replace(/\/$/, ''),
  code: (process.env.CH_CODE || 'http://codesrv:3600').replace(/\/$/, ''),
  stat: (process.env.CH_STAT || 'http://mini-stats:3100').replace(/\/$/, ''),
  account: (process.env.CH_ACCOUNT || 'http://accountd:3200').replace(/\/$/, ''),
};

const KEY = String(process.env.CHANNEL_ADMIN_KEY || '');
const TIMEOUT = Number(process.env.CH_TIMEOUT_MS || 1500);

const META = {
  blog: { name: '博客', admin: '/admin/posts', file: 'content.db', note: '文章、页面、评论、设置' },
  bbs: { name: '论坛', admin: '/admin/bbs', file: 'bbs.db', note: '板块、主题、回复、私信、举报' },
  dir: { name: '博客集', admin: '/admin/dir', file: 'dir.db', note: '收录的站、维度、评级、审核队列' },
  theme: { name: '主题站', admin: '/admin/theme', file: 'dir.db', note: '主题包（与博客集同一个库）' },
  code: { name: '源码站', admin: '/admin/code', file: '', note: '产品信息写在代码里，没有数据库' },
  stat: { name: '统计', admin: '/admin/platform', file: 'stats.db', note: '站点、访问记录、事件、热力图' },
  account: { name: '账号', admin: '/admin/users', file: 'account.db', note: '用户名、密码哈希、角色（七站共用）' },
};

const SAME_AS_DIR = { theme: 'dir' };

const ALWAYS = ['account'];

function targets() {
  const out = [];
  for (const k of INST.installed()) {
    if (k === 'core' || k === 'blog') continue;   // 博客自己不用问自己
    if (SAME_AS_DIR[k]) continue;                 // 主题站跟博客集同一个服务，只问一次
    if (!NET[k]) continue;
    out.push(k);
  }
  for (const k of ALWAYS) if (NET[k] && !out.includes(k)) out.push(k);
  return out;
}

function get(base, pathname, method, timeoutMs) {
  return new Promise(resolve => {
    let done = false;
    const finish = (v) => { if (!done) { done = true; resolve(v); } };
    if (!KEY) return finish({ ok: false, off: true, err: '没有配置 CHANNEL_ADMIN_KEY' });
    let req;
    try {
      const u = new URL(base + pathname);
      req = http.request({
        method: method || 'GET',
        hostname: u.hostname,
        port: u.port || 80,
        path: u.pathname + u.search,
        timeout: Number(timeoutMs) || TIMEOUT,
        headers: { 'x-channel-key': KEY, accept: 'application/json' },
      }, res => {
        let b = '';
        res.setEncoding('utf8');
        res.on('data', d => { b += d; if (b.length > 8 * 1024 * 1024) req.destroy(); });
        res.on('end', () => {
          let j = null;
          try { j = JSON.parse(b); } catch (e) { /* 非 JSON：多半是反代回的错误页 */ }
          if (!j) return finish({ ok: false, err: 'HTTP ' + res.statusCode });
          if (res.statusCode === 403) return finish({ ok: false, off: true, err: '密钥对不上（两边的 CHANNEL_ADMIN_KEY 不是同一个）' });
          finish(j);
        });
      });
      req.on('timeout', () => { req.destroy(); finish({ ok: false, err: '超时' }); });
      req.on('error', () => finish({ ok: false, err: '连不上' }));
      req.end();
    } catch (e) { finish({ ok: false, err: '地址填得不对' }); }
  });
}

let cache = { at: 0, val: null };
const TTL = 60000;

async function allSummaries(force) {
  const now = Date.now();
  if (!force && cache.val && now - cache.at < TTL) return cache.val;

  const want = targets();
  const out = {};
  const rs = await Promise.all(want.map(k => get(NET[k], '/api/channel/summary')));
  want.forEach((k, i) => { out[k] = rs[i]; });
  for (const alias of Object.keys(SAME_AS_DIR)) {
    if (out[SAME_AS_DIR[alias]]) out[alias] = out[SAME_AS_DIR[alias]];
  }

  cache = { at: now, val: out };
  return out;
}

function bust() { cache = { at: 0, val: null }; }


function makeBackup(key) {
  const base = NET[key];
  if (!base) return Promise.resolve({ ok: false, err: '这个频道没有配置内网地址' });
  return get(base, '/api/channel/backup', 'POST', Number(process.env.CH_BACKUP_TIMEOUT_MS || 180000));
}

function fetchBackupFile(key, name, destPath) {
  return new Promise(resolve => {
    const base = NET[key];
    if (!base || !KEY) return resolve({ ok: false, err: '没有配置内网地址或密钥' });
    let u;
    try { u = new URL(base + '/api/channel/backup/file?f=' + encodeURIComponent(name)); }
    catch (e) { return resolve({ ok: false, err: '地址不对' }); }

    const fs = require('fs');
    const tmp = destPath + '.part';
    const ws = fs.createWriteStream(tmp);
    let settled = false;
    const fin = (v) => {
      if (settled) return;
      settled = true;
      try { ws.destroy(); } catch (e) { /* 已关 */ }
      if (!v.ok) { try { fs.unlinkSync(tmp); } catch (e) { /* 没有就算 */ } }
      resolve(v);
    };

    let req;
    try {
      req = http.request({
        hostname: u.hostname, port: u.port || 80, path: u.pathname + u.search,
        timeout: 60000, headers: { 'x-channel-key': KEY },
      }, res => {
        if (res.statusCode !== 200) {
          let b = '';
          res.setEncoding('utf8');
          res.on('data', d => { b += d; });
          res.on('end', () => fin({ ok: false, err: 'HTTP ' + res.statusCode + ' ' + b.slice(0, 120) }));
          return;
        }
        let bytes = 0;
        res.on('data', d => { bytes += d.length; });
        res.on('end', () => {
          ws.end(() => {
            if (!bytes) return fin({ ok: false, err: '拿到的是空文件' });
            try { fs.renameSync(tmp, destPath); } catch (e) { return fin({ ok: false, err: '写文件失败' }); }
            fin({ ok: true, size: bytes });
          });
        });
        res.on('error', () => fin({ ok: false, err: '传输中断' }));
        res.pipe(ws);
      });
      req.on('timeout', () => { req.destroy(); fin({ ok: false, err: '下载超时' }); });
      req.on('error', (e) => fin({ ok: false, err: '连不上：' + (e && e.code || '') }));
      req.end();
    } catch (e) { fin({ ok: false, err: '请求发不出去' }); }
  });
}

module.exports = {
  META, NET, SAME_AS_DIR, ALWAYS, targets, KEY_SET: !!KEY,
  allSummaries, bust, makeBackup, fetchBackupFile,
};

'use strict';



const fs = require('fs');
const path = require('path');
const T = require('./theme');

const KEY = String(process.env.CHANNEL_ADMIN_KEY || '');
const TIMEOUT = Number(process.env.CH_TIMEOUT_MS || 2000);

const NET = {
  bbs: (process.env.CH_BBS || 'http://bbssrv:3400').replace(/\/$/, ''),
  dir: (process.env.CH_DIR || 'http://dirsrv:3611').replace(/\/$/, ''),
  code: (process.env.CH_CODE || 'http://codesrv:3600').replace(/\/$/, ''),
  stat: (process.env.CH_STAT || 'http://mini-stats:3100').replace(/\/$/, ''),
};

const LABEL = { bbs: '论坛', dir: '博客集 / 主题站', code: '源码站', stat: '统计' };

function installed() {
  try { return require('./installed').installed(); } catch (e) { return ['bbs', 'dir', 'code', 'stat']; }
}


function pushOne(name, palette) {
  return new Promise(resolve => {
    const base = NET[name];
    if (!base) return resolve({ name, ok: false, err: '没有配置地址' });
    if (!KEY) return resolve({ name, ok: false, err: '没有配置 CHANNEL_ADMIN_KEY' });

    let done = false;
    const fin = v => { if (!done) { done = true; resolve(v); } };

    let u;
    try { u = new URL(base + '/api/channel/theme'); }
    catch (e) { return fin({ name, ok: false, err: '地址不合法' }); }

    const body = Buffer.from(JSON.stringify({ palette }), 'utf8');
    let req;
    try {
      req = require('http').request({
        method: 'POST',
        hostname: u.hostname,
        port: u.port || 80,
        path: u.pathname,
        timeout: TIMEOUT,
        headers: {
          'x-channel-key': KEY,
          'content-type': 'application/json',
          'content-length': body.length,
        },
      }, res => {
        let b = '';
        res.setEncoding('utf8');
        res.on('data', c => { if (b.length < 4096) b += c; });
        res.on('end', () => {
          let j = null;
          try { j = JSON.parse(b); } catch (e) {  }
          if (res.statusCode === 200 && j && j.ok) fin({ name, ok: true });
          else fin({ name, ok: false, err: (j && j.err) || ('HTTP ' + res.statusCode) });
        });
      });
    } catch (e) {
      return fin({ name, ok: false, err: String(e.message || e) });
    }
    req.on('timeout', () => { req.destroy(); fin({ name, ok: false, err: '超时（' + TIMEOUT + 'ms）' }); });
    req.on('error', e => fin({ name, ok: false, err: String(e.message || e) }));
    req.end(body);
  });
}


async function apply(palette) {
  const self = T.setDefault(palette);
  if (!self) return { palette, self: false, channels: [] };

  
  const list = installed().filter(k => NET[k] && k !== 'blog');
  const uniq = [...new Set(list)];

  const channels = await Promise.all(uniq.map(async k => {
    const r = await pushOne(k, palette);
    return { ...r, label: LABEL[k] || k };
  }));

  return { palette, self, channels };
}

module.exports = { apply, pushOne, NET };

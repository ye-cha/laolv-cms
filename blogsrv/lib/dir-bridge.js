'use strict';

const BLOG_API = (process.env.BLOG_API || 'http://dirsrv:3611').replace(/\/$/, '');
const BLOG_WEB = (process.env.BLOG_PUBLIC_ORIGIN || 'https://blog.laolv.org').replace(/\/$/, '');

const TIMEOUT = 900;
let cache = { at: 0, val: null };
const TTL = 60000;

function get(pathname) {
  return new Promise(resolve => {
    let done = false;
    const finish = (v) => { if (!done) { done = true; resolve(v); } };
    let req;
    try {
      req = require('http').get(BLOG_API + pathname, res => {
        let b = '';
        res.setEncoding('utf8');
        res.on('data', d => { b += d; if (b.length > 512 * 1024) req.destroy(); });
        res.on('end', () => {
          let j = null;
          try { j = JSON.parse(b); } catch (e) { /* 非 JSON：多半是反向代理回的错误页 */ }
          if (!j) return finish({ ok: false, err: 'HTTP ' + res.statusCode });
          finish(j);
        });
      });
      req.on('timeout', () => { req.destroy(); finish({ ok: false, err: 'timeout' }); });
      req.on('error', () => finish({ ok: false, err: 'offline' }));
      setTimeout(() => { try { req.destroy(); } catch (e) {} finish({ ok: false, err: 'timeout' }); }, TIMEOUT);
    } catch (e) { finish({ ok: false, err: 'offline' }); }
  });
}

async function summary(force) {
  const now = Date.now();
  if (!force && cache.val && now - cache.at < TTL) return cache.val;
  const r = await get('/api/v1/stats');
  cache = { at: now, val: r };
  return r;
}

function bust() { cache = { at: 0, val: null }; }

module.exports = { summary, bust, BLOG_API, BLOG_WEB };

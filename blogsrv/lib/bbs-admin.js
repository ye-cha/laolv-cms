'use strict';

const http = require('http');


const ORIGIN = (process.env.BBS_ORIGIN || process.env.CH_BBS || 'http://bbssrv:3400')
  .replace(/\/$/, '');
const KEY = process.env.BBS_ADMIN_KEY || '';
const TIMEOUT = Number(process.env.BBS_TIMEOUT_MS || 1200);

function call(method, path, body) {
  return new Promise(resolve => {
    if (!KEY) {
      return resolve({ ok: false, off: true, err: '论坛管理接口未启用：博客侧没有配置 BBS_ADMIN_KEY' });
    }
    let u;
    try { u = new URL(ORIGIN + path); } catch (e) {
      return resolve({ ok: false, off: true, err: 'BBS_ORIGIN 填得不对，论坛连不上' });
    }
    const payload = body ? Buffer.from(JSON.stringify(body)) : null;
    const headers = { accept: 'application/json', 'x-bbs-key': KEY };
    if (payload) {
      headers['content-type'] = 'application/json';
      headers['content-length'] = payload.length;
    }
    const r = http.request({
      method, hostname: u.hostname, port: u.port || 80,
      path: u.pathname + u.search, timeout: TIMEOUT, headers,
    }, res => {
      let b = '';
      res.setEncoding('utf8');
      res.on('data', d => { b += d; if (b.length > 2 * 1024 * 1024) r.destroy(); });
      res.on('end', () => {
        let j = null;
        try { j = JSON.parse(b); } catch (e) {  }
        if (!j) return resolve({ ok: false, err: '论坛返回的内容看不懂（HTTP ' + res.statusCode + '）' });
        if (res.statusCode === 401) return resolve({ ok: false, off: true, err: '密钥对不上：两个服务的 BBS_ADMIN_KEY 不是同一个' });
        if (res.statusCode === 503) return resolve({ ok: false, off: true, err: '论坛侧没有启用管理接口（BBS_ADMIN_KEY 为空）' });
        resolve(Object.assign({ status: res.statusCode }, j));
      });
    });
    r.on('timeout', () => { r.destroy(); resolve({ ok: false, err: '论坛服务响应超时' }); });
    r.on('error', () => resolve({ ok: false, err: '论坛服务连不上（可能正在重启）' }));
    if (payload) r.write(payload);
    r.end();
  });
}

let cache = { at: 0, val: null };
const TTL = 60000;

async function summary(force) {
  const now = Date.now();
  if (!force && cache.val && now - cache.at < TTL) return cache.val;
  const r = await call('GET', '/api/mod/summary');
  cache = { at: now, val: r };
  return r;
}
function bust() { cache = { at: 0, val: null }; }

async function pageData(url) {
  const sp = url.searchParams;
  const tab = sp.get('tab') || 'overview';
  const q = (sp.get('q') || '').trim();
  const sum = await summary(true);
  if (!sum.ok) return { ok: false, off: !!sum.off, err: sum.err, tab, q };

  const page = Math.max(Number(sp.get('page')) || 1, 1);

  let rows = [];
  let total = 0;
  let cats = [];
  
  let deletedPosts = [];

  if (tab === 'reports') {
    
    rows = (await call('GET', '/api/mod/reports?status=pending')).data || [];
  } else if (tab === 'review') {
    rows = (await call('GET', '/api/mod/pending')).data || [];
  } else if (tab === 'bans') {
    rows = (await call('GET', '/api/mod/bans')).data || [];
  } else if (tab === 'cats') {
    cats = (await call('GET', '/api/mod/cats')).data || [];
  } else if (tab === 'topics') {
    const qs = new URLSearchParams({
      q, catId: sp.get('catId') || '', state: sp.get('state') || '',
      limit: '40', offset: String((page - 1) * 40),
    });
    const r = await call('GET', '/api/mod/admin/topics?' + qs);
    rows = (r.data && r.data.rows) || [];
    total = (r.data && r.data.total) || 0;
    cats = (await call('GET', '/api/mod/cats')).data || [];
    if ((sp.get('state') || '') === 'deleted') {
      const qp = new URLSearchParams({
        q, catId: sp.get('catId') || '', limit: '40', offset: String((page - 1) * 40),
      });
      const rp = await call('GET', '/api/mod/admin/posts?' + qp);
      deletedPosts = (rp.data && rp.data.rows) || [];
    }
  } else if (tab === 'users') {
    const qs = new URLSearchParams({
      q, limit: '50', offset: String((page - 1) * 50),
    });
    const r = await call('GET', '/api/mod/admin/users?' + qs);
    rows = (r.data && r.data.rows) || [];
    total = (r.data && r.data.total) || 0;
  } else if (tab === 'orphans') {
    
    const r = await call('GET', '/api/mod/orphans?limit=50');
    rows = r.data || [];
    total = rows.length;
  } else if (tab === 'modlog') {
    
    const qs = new URLSearchParams({ limit: '50', offset: String((page - 1) * 50) });
    const r = await call('GET', '/api/mod/modlog?' + qs);
    rows = r.data || [];
    total = Number(r.total) || 0;
  }

  
  let logs = [];
  
  let pts = null;
  if (tab === 'settings') {
    const r = await call('GET', '/api/mod/points');
    if (r.ok) pts = r;
  }
  if (tab === 'overview') {
    const r = await call('GET', '/api/mod/modlog?limit=8');
    logs = r.data || [];
  }

  return { ok: true, sum: sum.data, rows, cats, total, q, tab, page, logs, deletedPosts, pts };
}

module.exports = {
  ORIGIN,
  enabled: !!KEY,
  bust, summary, pageData,
  reports: (status) => call('GET', '/api/mod/reports?status=' + encodeURIComponent(status || 'open')),
  pending: () => call('GET', '/api/mod/pending'),
  bans: () => call('GET', '/api/mod/bans'),
  topics: (q) => call('GET', '/api/mod/topics?q=' + encodeURIComponent(q || '')),
  cats: () => call('GET', '/api/mod/cats'),
  handleReport: (id, action, by) => call('POST', '/api/mod/report/handle', { id, action, by }),
  topicAct: (id, action, extra, by) => call('POST', '/api/mod/topic/act', Object.assign({ id, action, by }, extra || {})),
  postAct: (id, action, by) => call('POST', '/api/mod/post/act', { id, action, by }),
  ban: (user, hours, reason, by) => call('POST', '/api/mod/ban', { user, hours, reason, by }),
  unban: (user, by) => call('POST', '/api/mod/unban', { user, by }),
  setReview: (n, by) => call('POST', '/api/mod/setting', { reviewFirst: n, by }),
  
  setMail: (flags, by) => call('POST', '/api/mod/mail', Object.assign({}, flags, { by })),
  
  setLimits: (v, by) => call('POST', '/api/mod/limit', Object.assign({}, v, { by })),
  
  points: () => call('GET', '/api/mod/points'),
  setPoints: (v, by) => call('POST', '/api/mod/points', Object.assign({}, v, { by })),
  
  setIntro: (id, by) => call('POST', '/api/mod/setting', { introTopic: id, by }),

  createCat: (b) => call('POST', '/api/mod/cat/create', b),
  updateCat: (id, b) => call('POST', '/api/mod/cat/update', Object.assign({ id }, b)),
  deleteCat: (id) => call('POST', '/api/mod/cat/delete', { id }),
  moveCat: (id, dir) => call('POST', '/api/mod/cat/move', { id, dir }),
  purgeUser: (user) => call('POST', '/api/mod/user/purge', { user }),
  bulkTopics: (ids, action, by) => call('POST', '/api/mod/topics/bulk', { ids, action, by }),
};

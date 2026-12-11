'use strict';

const fs = require('fs');
const path = require('path');
const CH = require('./chrome');


const BBS_ORIGIN = (process.env.BBS_ORIGIN || process.env.CH_BBS || 'http://bbssrv:3400')
  .replace(/\/$/, '');
const BBS_KEY = process.env.BBS_ADMIN_KEY || '';
const STAT_ORIGIN = (process.env.STAT_ORIGIN || '').replace(/\/$/, '');
const STAT_CANDIDATES = [...new Set([
  STAT_ORIGIN, 'http://mini-stats:3100', 'http://127.0.0.1:3100',
].filter(Boolean))];
let statBase = null;   
let _ikeyLoaded = false, _ikey = '';
function internalKey() {
  if (_ikeyLoaded) return _ikey;
  _ikeyLoaded = true;
  if (process.env.INTERNAL_KEY) { _ikey = String(process.env.INTERNAL_KEY); return _ikey; }
  try {
    const dir = path.dirname(String(process.env.CONTENT_DB || path.join(__dirname, '..', 'data', 'content.db')));
    _ikey = fs.readFileSync(path.join(dir, '.internal_key'), 'utf8').trim();
  } catch (e) { _ikey = ''; }
  return _ikey;
}
const TIMEOUT = Number(process.env.CH_TIMEOUT_MS || 900);
const TTL = 30 * 1000;


function baseOf(key, fallback) {
  const ch = (CH.channelsOf() || []).find(c => c.key === key);
  return (ch ? CH.baseOf(ch) : fallback).replace(/\/$/, '');
}

const BBS_WEB = baseOf('bbs', 'https://bbs.laolv.org');
const STAT_WEB = baseOf('stat', 'https://stat.laolv.org');

async function getJson(url, headers) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), TIMEOUT);
  try {
    const r = await fetch(url, { signal: ctl.signal, headers: Object.assign({ accept: 'application/json' }, headers || {}) });
    if (!r.ok) return null;
    return await r.json();
  } catch (e) {
    return null;
  } finally {
    clearTimeout(timer);
  }
}


const forumCache = new Map();   

async function forumUser(username) {
  const name = String(username || '').trim();
  if (!name || !BBS_KEY) return null;

  const hit = forumCache.get(name);
  if (hit && Date.now() - hit.t < TTL) return hit.v;

  const j = await getJson(`${BBS_ORIGIN}/api/mod/user?name=${encodeURIComponent(name)}`,
    { 'x-bbs-key': BBS_KEY });
  if (!j || !j.ok || !j.data) return null;

  const d = j.data;
  const v = {
    name,
    counts: d.counts || { favs: 0, topics: 0, posts: 0, views: 0 },
    favs: (d.favs || []).map(x => ({ ...x, href: `${BBS_WEB}/topic/${x.id}` })),
    topics: (d.topics || []).map(x => ({ ...x, href: `${BBS_WEB}/topic/${x.id}` })),
    posts: (d.posts || []).map(x => ({ ...x, href: `${BBS_WEB}/topic/${x.topicId}#p${x.floor}` })),
    views: (d.views || []).map(x => ({ ...x, href: `${BBS_WEB}/topic/${x.id}` })),
    pm: {
      unread: Number((d.pm && d.pm.unread) || 0),
      threads: ((d.pm && d.pm.threads) || []).map(x => ({
        peer: String(x.peer || ''),
        at: Number(x.at) || 0,
        unread: Number(x.unread) || 0,
        mine: !!x.mine,
        href: `${BBS_WEB}/messages/${encodeURIComponent(x.peer)}`,
      })),
    },
    meHref: `${BBS_WEB}/user/${encodeURIComponent(name)}`,
    
    notifUnread: Number(d.notifUnread || 0),
    notifications: (d.notifications || []).map(x => ({
      id: Number(x.id) || 0,
      kind: x.kind === 'mention' ? 'mention' : 'reply',
      title: String(x.title || ''),
      excerpt: String(x.excerpt || ''),
      readAt: Number(x.readAt) || 0,
      at: Number(x.at) || 0,
      href: `${BBS_WEB}/topic/${Number(x.topicId) || 0}`
        + (Number(x.floor) > 1 ? '#p' + Number(x.floor) : ''),
    })),
  };
  forumCache.set(name, { t: Date.now(), v });
  if (forumCache.size > 500) forumCache.clear();
  return v;
}


async function statSites(cookie) {
  if (!cookie) return null;
  let j = null;
  for (const base of (statBase ? [statBase] : STAT_CANDIDATES)) {
    j = await getJson(`${base}/api/sites`, { cookie: String(cookie).slice(0, 4000) });
    if (j && j.ok) { statBase = base; break; }
    j = null;
  }
  if (!j) return null;
  const sites = (j.sites || []).map(s => ({
    id: s.id,
    name: s.name,
    domain: s.domain,
    enabled: !!s.enabled,
    uv: Number(s.uv || 0),
    ip: Number(s.ip || 0),
    pv: Number(s.pv || 0),
    pvTotal: Number(s.pv_total || 0),
    adminHref: `${STAT_WEB}/admin?site=${encodeURIComponent(s.id)}`,
  }));
  sites.sort((a, b) => b.uv - a.uv || b.pvTotal - a.pvTotal || a.name.localeCompare(b.name));
  return { sites, base: STAT_WEB };
}

async function statAddSite(cookie, { domain, name }) {
  if (!cookie) return { ok: false, err: 'bad' };
  const body = JSON.stringify({ domain: String(domain || '').slice(0, 200), name: String(name || '').slice(0, 100) });
  let lastErr = '统计服务连不上';
  for (const base of (statBase ? [statBase] : STAT_CANDIDATES)) {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), 3000);   
    try {
      const r = await fetch(`${base}/api/sites`, {
        method: 'POST',
        signal: ctl.signal,
        headers: {
          accept: 'application/json', 'content-type': 'application/json',
          cookie: String(cookie).slice(0, 4000),
          ...(internalKey() ? { 'x-internal-key': internalKey() } : {}),
        },
        body,
      });
      const j = await r.json().catch(() => null);
      if (!j) { lastErr = '统计服务没有正常返回'; continue; }
      statBase = base;
      return j.ok ? { ok: true, id: j.id } : { ok: false, err: j.err || '添加失败' };
    } catch (e) {
      lastErr = '统计服务连不上';
    } finally {
      clearTimeout(timer);
    }
  }
  return { ok: false, err: lastErr };
}

function bustForum() { forumCache.clear(); }

module.exports = {
  BBS_WEB, STAT_WEB,
  forumUser, statSites, statAddSite, bustForum,
};

'use strict';

const fs = require('fs');
const path = require('path');
const CH = require('./chrome');

/**
 * 论坛的内网地址。
 *
 * ★★★ 2026-11-28 修一个"同一个论坛两个变量名"的坑（老吕问「是两套系统？」时查出来的）。
 *
 * 三个站（blogsrv / xuecha-blog / xuecha-test）的 `run-container.sh` 全都只配
 * `CH_BBS=http://bbssrv:3400`，但这个文件读的是 `BBS_ORIGIN`。
 * 于是：
 *   · blogsrv   —— 容器里**恰好**还有一份 `BBS_ORIGIN`（别的脚本给的）→ 能通
 *   · xuecha-*  —— 没有 → 回落到 `127.0.0.1:3400` → **容器里没有论坛**
 *                 → 用户中心显示「论坛通知暂时取不到」（降级，不报错，
 *                    所以这个故障一直没人发现）
 *
 * ⇒ 取值顺序：`BBS_ORIGIN`（旧名，保留兼容）→ `CH_BBS`（各站实际都配了这个）
 *   → `bbssrv:3400`（容器网络里的服务名）。
 *   ★ 最后那档不要再用 `127.0.0.1:3400`：容器之间靠服务名，
 *     写回环地址只有"博客和论坛在同一个容器"时才成立，那是错的前提。
 *
 * ★ 同一个服务的两个变量名本身就是 bug 源（记忆里「部署必须成对」那类）。
 *   这里不删旧名 —— `/opt/blogsrv` 还有脚本依赖它；但要让**新名生效**。
 */
const BBS_ORIGIN = (process.env.BBS_ORIGIN || process.env.CH_BBS || 'http://bbssrv:3400')
  .replace(/\/$/, '');
const BBS_KEY = process.env.BBS_ADMIN_KEY || '';
const STAT_ORIGIN = (process.env.STAT_ORIGIN || '').replace(/\/$/, '');
const STAT_CANDIDATES = [...new Set([
  STAT_ORIGIN, 'http://mini-stats:3100', 'http://127.0.0.1:3100',
].filter(Boolean))];
let statBase = null;   // 探测成功的基址（进程内缓存）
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

/* ★ 走 channelsOf()（2026-12-05）：用户中心里的「话题 / 收藏 / 通知」链接
   都用 BBS_WEB 拼地址。拿全量 CHANNELS 的话，SITE_CHANNEL_LINKS 配的
   `bbs=https://chake.org/` 不生效 —— 茶客博客的读者点「我的话题」会被送到
   laolv 的论坛，人在这站却跳到别人家。与 searchBbs() 是同一个坑。 */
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


const forumCache = new Map();   // username → { t, v }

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
    /* ── 论坛通知（2026-11-28 新增）────────────────────────────────────
     * 老吕：「论坛有 2 个通知，是两套系统？合成一个。」
     * 这里把论坛的回复/@ 通知一起带回来，用户中心 `/user/notifications`
     * 与博客自己的评论通知合并展示 —— 一个页面看全部通知。
     *
     * ★ 链接指向**论坛**的对应楼层（`/topic/<id>#p<floor>`），
     *   点过去论坛会把这条标成已读（论坛的通知页有"看一眼就清净"）。
     *   跨站不写：用户中心不去改论坛的已读状态，避免多一条跨站写通路。
     */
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
    const timer = setTimeout(() => ctl.abort(), 3000);   // 建站要写库，比读慢，给 3 秒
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

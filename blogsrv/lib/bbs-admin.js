'use strict';

const http = require('http');

/* ★ 2026-11-28：与 lib/channels.js 同一套取值顺序。
   原来只有 `BBS_ORIGIN || 127.0.0.1:3400` —— 而三个站的 run-container.sh
   都只配 `CH_BBS`，且容器之间靠服务名而不是回环地址。
   ⇒ BBS_ORIGIN（旧名）→ CH_BBS（实际配的）→ bbssrv:3400（服务名）。 */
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
        try { j = JSON.parse(b); } catch (e) { /* 非 JSON（多半是代理回的错误页） */ }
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
  /* P0-7：已删回复。只有切到「已删」才拉 —— 正常帖子在主题页看，
     全站回复列出来既慢又没用。 */
  let deletedPosts = [];

  if (tab === 'reports') {
    /* ★ P0-6 四态化（2026-12-11）：这里原来传 status=open，而库里迁移后
       只剩 pending/wip/resolved/rejected —— 后台「举报」页会永远空着，
       看着像"最近没人举报"，实际是筛不到。默认值就是 pending+wip。 */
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
    /* 零回复主题（P0-7）。不分页：超 24 小时没人回的帖按定义不会多到需要翻页，
       真超过 50 条说明该做的事是"去回帖"，不是"往后翻"。 */
    const r = await call('GET', '/api/mod/orphans?limit=50');
    rows = r.data || [];
    total = rows.length;
  } else if (tab === 'modlog') {
    /* 版主留痕（2026-11-25）。分页 50 条一页 —— 一次拉全部在日志长了以后会超时，
       而这一页的用途是"翻查最近发生了什么"，不是导出。 */
    const qs = new URLSearchParams({ limit: '50', offset: String((page - 1) * 50) });
    const r = await call('GET', '/api/mod/modlog?' + qs);
    rows = r.data || [];
    total = Number(r.total) || 0;
  }

  /* 概览页顺带要最近几条管理操作（2026-11-25）。
     ★ 只在 overview 拉，别的 tab 不拉 —— 每个 tab 多一次内网往返，
       而 tab 之间切换是最频繁的动作。 */
  let logs = [];
  /* P2-3：积分规则只在「设置」页拉（规则 + 阶梯 + 分数榜）。
     ★ 同上，不放进 summary：那会让每个 tab 都多一次往返，
       而积分设置一周也未必点一次。 */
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
  /* 邮件通知站点开关（2026-11-25）。三个值一起传：分开传会出现
     "总开关改了、子开关没改"的中间态，用户看到的页面和行为对不上。 */
  setMail: (flags, by) => call('POST', '/api/mod/mail', Object.assign({}, flags, { by })),
  /* 三条限流规则（P0-6）。一次传三个：分开传会出现"主题上限改了、回帖上限还是旧的"，
     而管理员以为自己改的是一整套。 */
  setLimits: (v, by) => call('POST', '/api/mod/limit', Object.assign({}, v, { by })),
  /* P2-3 积分规则（2026-12-12）。
     ★ 只传**要改的项**（后台表单里没填的输入框不发），论坛侧 `saveRules`
       按白名单合并，没传的保持原值 —— 一次把五项全发一遍的话，
       某个输入框被清空就等于把它改成了 0（"发主题 +0 分"这种静默失效）。 */
  points: () => call('GET', '/api/mod/points'),
  setPoints: (v, by) => call('POST', '/api/mod/points', Object.assign({}, v, { by })),
  /* 新人引导卡里的「自我介绍」主题（P0-8）。0 = 不出现那一项 ——
     不做"点了 404"的按钮，宁可少一项。 */
  setIntro: (id, by) => call('POST', '/api/mod/setting', { introTopic: id, by }),

  createCat: (b) => call('POST', '/api/mod/cat/create', b),
  updateCat: (id, b) => call('POST', '/api/mod/cat/update', Object.assign({ id }, b)),
  deleteCat: (id) => call('POST', '/api/mod/cat/delete', { id }),
  moveCat: (id, dir) => call('POST', '/api/mod/cat/move', { id, dir }),
  purgeUser: (user) => call('POST', '/api/mod/user/purge', { user }),
  bulkTopics: (ids, action, by) => call('POST', '/api/mod/topics/bulk', { ids, action, by }),
};

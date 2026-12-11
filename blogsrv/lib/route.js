'use strict';

const RESERVED = new Set([
  'login', 'register', 'user', 'admin', 'feed', 'sitemap.xml', 'search', 'healthz',
  'page', 'category', 'tag', 'archives', 'themes', 'plugins', 'uploads', 'install',
  'logout', 'count', 'sitemap', 'pages', 'svg-dl', 'comment', 'comment-vote', 'links', 'contact',
  /* ★ latest（2026-12-04）：博客频道首页改成推介页以后，「全部文章」需要一个
     独立地址 —— 原来聚合页就是 `/`，现在 `/` 是推介页。这个 slug 必须保留，
     否则有人写一篇 slug 叫 `latest` 的文章就把入口抢了。 */
  'latest',
  /* ★ domains（2026-12-04）：申领/查看自己博客地址的页面。
     同一条理由：这个 slug 不许任何人写文章占用 —— 一旦被占，
     「去开通我的博客」这个链接就会打开一篇文章。 */
  'domains',
  /* ★ help（2026-12-05）：在线帮助页。同一条理由 —— slug `help` 不许被文章占用，
     否则顶栏/后台的「使用帮助」会打开一篇别人的文章。 */
  'help',
  /* ★ my（2026-12-11 老吕）：个人管理后台的统一入口。
     必须占位 —— 一篇 slug 叫 `my` 的文章会把 /my 抢走，
     用户点「我的」打开的是别人的文章，比 404 更难受。 */
  'my',
  /* ★ subscribe / unsubscribe（2026-12-12，P1-7）：订阅与退订。
     两个都必须占位，理由同上 —— 一篇 slug 叫 `unsubscribe` 的文章
     会把退订地址抢走，而那个地址是印在**已经发出去的邮件**里的，
     抢了之后所有退订链接都会打开一篇文章（人点退订看到文章 = 会去点举报）。 */
  'subscribe', 'unsubscribe',
  /* ★ member（2026-12-12，P2-2）：会员订阅页。
     必须占位 —— 一篇 slug 叫 `member` 的文章会把订阅入口抢走，
     而付费墙的提示里到处都是指到 /member 的链接。 */
  'member',
]);

function resolve(path, query, langs) {
  const segs = String(path || '').split('/').filter(s => s !== '');
  const q = query || new URLSearchParams();

  if (segs.length === 0) {
    return { kind: 'home', page: pageOf(q) };
  }

  const head = segs[0].toLowerCase();

  if (head === 'healthz') return { kind: 'health' };

  if (Array.isArray(langs) && langs.includes(head) && head !== 'zh') {
    const r = resolve('/' + segs.slice(1).join('/'), q, langs);
    r.lang = head;
    return r;
  }

  if (head === 'category' || head === 'tag') {
    const type = head === 'category' ? 'category' : 'tag';
    if (!segs[1]) {
      return { kind: type === 'tag' ? 'tags_index' : 'cats_index' };
    }
    let page = 1;
    if (segs[2] === 'page' && segs[3] && /^\d+$/.test(segs[3])) page = Math.max(1, Number(segs[3]));
    return { kind: 'meta_list', type, slug: segs[1], page };
  }

  if (head === 'archives') {
    if (!segs[1]) return { kind: 'archives_overview' };
    const y = Number(segs[1]);
    const m = segs[2] && /^\d+$/.test(segs[2]) ? Number(segs[2]) : 0;
    if (!Number.isInteger(y) || y < 1970 || y > 2200 || m < 0 || m > 12) return { kind: '404' };
    /* ★ 归档翻页段：有月份是 /archives/2026/11/page/2/，无月份是 /archives/2026/page/2/。
       以前这里不解析 page，server 又写死 page:1 —— 归档第二页永远打不开。 */
    let page = 1;
    if (segs[3] === 'page' && segs[4] && /^\d+$/.test(segs[4])) page = Math.max(1, Number(segs[4]));
    else if (segs[2] === 'page' && segs[3] && /^\d+$/.test(segs[3])) page = Math.max(1, Number(segs[3]));
    return { kind: 'archives_list', year: y, month: m, page };
  }

  if (head === 'search') {
    /* ★ 搜索翻页走 query `?page=N`，和首页/标签的路径式 page/2 不同。 */
    return { kind: 'search', q: String(q.get('q') || '').trim(), page: pageOf(q) };
  }

  if (head === 'feed') return { kind: 'feed' };
  /* 全部文章（2026-12-04）：博客频道首页是推介页，文章流挪到这里。
     `/latest/page/2` 走路径式翻页，与首页一致。 */
  if (head === 'latest') {
    let page = 1;
    if (segs[1] === 'page' && segs[2] && /^\d+$/.test(segs[2])) page = Math.max(1, Number(segs[2]));
    else if (segs[1] && /^\d+$/.test(segs[1])) page = Math.max(1, Number(segs[1]));
    return { kind: 'latest', page };
  }
  if (head === 'sitemap.xml') return { kind: 'sitemap' };
  if (head === 'sitemap' || head === 'sitemap.html') return { kind: 'sitemap_page' };
  if (head === 'pages') return { kind: 'pages_list' };
  if (head === 'links') return { kind: 'links' };
  /* 联系页（2026-12-02）。企业站域名/企业站版式由 lib/corp-route.js 先接管，
     这里的 /contact 只服务博客；没配坐标与联系方式时 views.contactPage 返回 null → 404。 */
  if (head === 'contact') return { kind: 'contact' };
  /* 在线帮助（2026-12-05 老吕第 2 条）：面向完全不会用的小白，
     逐步展示开通/发博客/分类/标签/Markdown。全站同一个地址，不按博客分。 */
  if (head === 'help') return { kind: 'help' };

  /* 邮件订阅（2026-12-12，P1-7）。
     ★ `/subscribe/confirm?t=…` 是确认信里的链接，`/unsubscribe?t=…` 是每封信底部的退订链接。
       三条都在这里收口，server 里只负责取 token 和渲染 —— 页面自己去判断谁有效。 */
  if (head === 'subscribe') {
    return { kind: 'subscribe', act: (segs[1] || '').toLowerCase() };
  }
  if (head === 'unsubscribe') return { kind: 'unsubscribe' };

  /* 会员订阅（2026-12-12，P2-2）。`/member/order` 是 POST 端点，
     由 server 在同一个 kind 里按 act 分派 —— 两处各判一次路径迟早会不一致。 */
  if (head === 'member') return { kind: 'member', act: (segs[1] || '').toLowerCase() };

  if (head === 'login') return { kind: 'login' };
  if (head === 'register') return { kind: 'register' };
  /* 申领博客地址（2026-12-04 老吕第 2 条）：没开通的账号在这里挑名字，
     已开通的在这里看到自己的地址与后台入口。`/domains/claim` 是 POST 端点。 */
  if (head === 'domains') return { kind: 'domains', act: (segs[1] || '').toLowerCase() };
  if (head === 'logout') return { kind: 'logout' };
  if (head === 'comment') return { kind: 'comment' };
  if (head === 'comment-vote') return { kind: 'comment_vote' };

  if (head === 'user') {
    const sub = (segs[1] || 'profile').toLowerCase();
    return { kind: 'user', sub };
  }

  /* ── /my · 个人管理后台（2026-12-11 老吕）───────────────────────────────
     老吕：「所有的个人管理也在一个后台，也参考前面的原则（不装后台就没有管理），
            启用 laolv.org/my 来进行管理。」

     ★ 这里是 `/my` 的**唯一入口**，但**不复制一套个人中心**：
       全部落到 kind:'user'，与 /user /account 完全同一份代码、同一份数据。
       三套地址一条实现 —— 复制一套的后果是改一处忘两处，
       那种"两个地方看到的收藏数不一样"的 bug 会一直长出来。
     ★ sub 默认为 profile（总览）；`/my/sites`、`/my/forum` 之类照旧。
     ★ viaMy 只是给视图一个信号：菜单里的链接要写 /my 前缀（见 uc.js 的 ucBase）。
       它不影响权限、不影响数据 —— 三个入口看到的必须是同一个人的同一份东西。
     ★ `?p=` 老写法也认（/account?p=forum 历史链接还能用），见下面的 account 分支。 */
  if (head === 'my') {
    const sub = (segs[1] || 'profile').toLowerCase();
    return { kind: 'user', sub, viaMy: true };
  }

  if (head === 'account') {
    const p = String(q.get('p') || '').toLowerCase();
    const MAP = {
      '': 'profile', overview: 'profile', security: 'profile', password: 'profile',
      sites: 'sites', site: 'sites',
      favorites: 'favorites', fav: 'favorites',
      notifications: 'notifications', notify: 'notifications',
      comments: 'comments', notes: 'notes', forum: 'forum', history: 'history',
      messages: 'messages', inbox: 'messages', pm: 'messages',
    };
    return { kind: 'user', sub: MAP[p] || (segs[1] || 'profile').toLowerCase(), viaAccount: true };
  }

  if (head === 'page' && segs[1] && /^\d+$/.test(segs[1])) {
    return { kind: 'home', page: Math.max(1, Number(segs[1])) };
  }

  if (segs.length === 1) {
    const last = segs[0];
    if (/\.html$/i.test(last)) {
      const slug = last.slice(0, -5);
      if (!slug || RESERVED.has(slug.toLowerCase())) return { kind: '404' };
      return { kind: 'single', slug };
    }
  }

  return { kind: '404' };
}

function pageOf(q) {
  const n = Number(q.get('page') || 1);
  return Number.isInteger(n) && n > 0 ? n : 1;
}

function prefix(lang) {
  return !lang || lang === 'zh' ? '' : '/' + lang;
}

function postUrl(lang, slug) {
  return prefix(lang) + '/' + encodeURIComponent(slug) + '.html';
}

const FIXED_PAGE = new Set(['links']);

function pagePath(lang, slug) {
  const s = String(slug || '');
  if (FIXED_PAGE.has(s.toLowerCase())) return prefix(lang) + '/' + encodeURIComponent(s);
  return postUrl(lang, s);
}

function metaUrl(lang, type, slug) {
  return prefix(lang) + '/' + type + '/' + encodeURIComponent(slug) + '/';
}

function pageUrl(lang, base, page) {
  if (!page || page <= 1) return base;
  const tail = base.endsWith('/') ? 'page/' + page + '/' : '/page/' + page;
  return prefix(lang) + base.replace(prefix(lang), '') + tail;
}

module.exports = { resolve, prefix, postUrl, pagePath, FIXED_PAGE, metaUrl, pageUrl, RESERVED, pageOf };

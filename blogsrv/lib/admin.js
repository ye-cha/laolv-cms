'use strict';

const { esc } = require('./md');
const A = require('./admin-db');
const D = require('./db');
const TIME = require('./time');   // 库里 UTC → 显示北京时间（唯一真源）
const T = require('./theme');   // 配色（默认色 + 访客 cookie）

/**
 * 后台顶栏上那个站名。
 * ★ 2026-12-07 老吕第 3 条：企业站租户必须显示**他公司自己的名字**。
 *   原来只有 site.name（平台级），于是「无色」的后台顶栏写着"茶客" ——
 *   客户第一次登录就看见别人的品牌，比前台露品牌更难受。
 *   取值链：企业站 → corp.brand（后台填的） → 租户站名 → 平台 site.name。
 */
const SITE = () => {
  try {
    const b = require('./blog-host').current();
    if (b && String(b.kind || '') === 'corp') {
      const br = String(D.opt('corp.brand', '') || '').trim();
      if (br) return br;
      if (b.title) return String(b.title);
    }
  } catch (e) { /* 单站部署没有作用域 */ }
  return D.opt('site.name', '老吕') || '老吕';
};


const INST = require('./installed');

/**
 * 哪些菜单项"正在被使用"（2026-12-03）
 *
 * ★★★ 为什么必须查这个：`hideWith` 是"我们猜客户不需要"。
 *   线上实测（laolv.org）踩到：全装站因为 modules 里有 corp，
 *   主站的「页面」被藏 —— 而上面有 4 个已发布的页面，客户天天在用。
 *   藏掉一个在用的功能，不管理由多正确，客户只会觉得"东西没了"。
 *   ⇒ 有内容的项一律**不隐藏**。宁可两个入口都在（客户能自己分清），
 *     也不能把一个在用的入口拿走。
 *
 * 判据用"这一项管辖的内容有没有数据"：
 *   pages → contents 里有没有 type='page' 且未删除的
 * 查不到（库没建好）就当"没在用" —— 那时菜单也不该少东西，但更不该崩。
 */
function menuInUse() {
  const out = [];
  try {
    const d = D.open();
    /* ★ 加 blog 条件（2026-12-04）：主站有 4 个页面 ⇒ pages 项不算"没用"。
       不隔离的话，主站有页面就让**每个租户**的菜单都强制显示「页面」，
       而博主那边一页都没有 —— 又是一个"看见入口、进去是空表"。 */
    let bid = 1;
    try { bid = Number(A.blogId()) || 1; } catch (e) { bid = 1; }
    const n = d.prepare("SELECT COUNT(*) c FROM contents WHERE type='page' AND deleted_at IS NULL"
      + " AND COALESCE(blog_id,1) = ?").get(bid);
    if (Number(n && n.c) > 0) out.push('pages');
  } catch (e) { /* 库还没建：当作没在用 */ }
  return out;
}

/**
 * @param {string} [role] 当前这一屏后台的**视角角色**（默认 admin）。
 *   ★ 2026-12-04 为什么要有这个参数：`/admin` 原来只有超管能进，
 *     所以角色写死 'admin' 不会错。现在博主也能进自己子域的 `/admin`，
 *     写死 'admin' 的后果是**新用户第一眼看到 20 项菜单**，
 *     点「用户」看到全站账号、点「设置」能改主站配置 —— 权限是好的（另有闸门），
 *     但菜单先骗了他一次，那比直接不给更糟。
 *   ⇒ 租户博主传 'author'：只剩 仪表盘/文章/页面/媒体/分类标签/评论。
 */
function menu(role, tenant, platform, kind) {
  const r = INST.resolve();
  /* ★ force：客户在「模块管理」里强制显示的项（覆盖 hideWith，2026-12-03）。
     存 options.admin.menu_force，逗号分隔的菜单 key。
     读失败就当没设 —— 菜单少一项不影响安全，但不能因此把后台搞崩。 */
  let force = [];
  try {
    const raw = String(D.opt('admin.menu_force', '') || '').trim();
    if (raw) force = raw.split(',').map(x => x.trim()).filter(Boolean);
  } catch (e) { force = []; }
  return INST.menuFor({
    installed: r.installed,
    status: moduleStatus(),
    /* 认不出的角色一律当 viewer（menuFor 内部有兜底），不给它比 admin 更大。
       `role || 'admin'` 保留老调用点的语义。 */
    role: role || 'admin',
    /* 租户博主：评论必须能管（见 modules.js 里 grant 的注释）。
       其余 editor/admin 项（导入/论坛/博客集/企业站/外观/设置…）都不给。 */
    grant: (role || 'admin') === 'author' ? ['comments'] : [],
    tenant: !!tenant,
    /* ★ 站点形态（2026-12-07）：企业站租户只看到企业站那套菜单。
       取不到作用域（脚本/单测）时是 undefined，menuFor 不启用白名单 ——
       等价于改造前的行为。
       ★ 传了 kind 就用传的（老吕第 2 条：同一个站左右切换博客/企业站），
         没传才退回站点自己的形态。覆盖值只可能来自 server.js 的白名单校验，
         这里不再自己猜。 */
    kind: String(kind || '').trim().toLowerCase() || (() => {
      try { const b = require('./blog-host').current(); return b ? String(b.kind || 'blog') : ''; }
      catch (e) { return ''; }
    })(),
    /* platform：多租户站的**主站**。只有这里才有「博客」平台列表 ——
       子域管自己就够了，单博客站更没有"多个博客"这件事（见 modules.js）。 */
    platform: !!platform,
    force,
    inUse: menuInUse(),
  });
}

let _status = {};
let _statusAt = 0;

function moduleStatus() {
  return _status;
}

function statusAge() {
  return _statusAt ? Math.round((Date.now() - _statusAt) / 1000) : null;
}

function refreshStatus(timeoutMs) {
  const r = INST.resolve();
  const jobs = [];
  for (const key of r.installed) {
    const p = INST.MODULES[key] && INST.MODULES[key].probe;
    if (!p || !p.url) continue;                      // 博客就是后台自己，永远在线
    jobs.push([key, (p.env && process.env[p.env]) || p.url]);
  }
  if (!jobs.length) { _status = {}; _statusAt = Date.now(); return Promise.resolve(_status); }

  const budget = Number(timeoutMs || 800);
  return Promise.all(jobs.map(([key, url]) => new Promise(resolve => {
    const ctl = new AbortController();
    const t = setTimeout(() => { ctl.abort(); resolve([key, 'down']); }, budget);
    fetch(url, { method: 'GET', signal: ctl.signal })
      .then(resp => resolve([key, (resp.ok || resp.status === 204) ? 'ok' : 'down']))
      .catch(() => resolve([key, 'down']))
      .finally(() => clearTimeout(t));
  }))).then(pairs => {
    const next = { ..._status };
    for (const [k, v] of pairs) next[k] = v;
    _status = next; _statusAt = Date.now();
    return _status;
  }).catch(() => _status);
}

const ICONS = {
  dash: '<path d="M3 3h6v6H3zM11 3h6v4h-6zM11 9h6v8h-6zM3 11h6v6H3z"/>',
  post: '<path d="M4 4h12v3H4zM4 9h12M4 13h12M4 17h7"/>',
  media: '<rect x="3" y="4" width="14" height="12" rx="1.5"/><circle cx="7" cy="8" r="1.4"/><path d="M3 13l4-3 3 2.5 3-2.5 4 3.5"/>',
  page: '<path d="M5 3h7l3 3v11H5z"/><path d="M12 3v3h3"/>',
  comment: '<path d="M3 5h14v9H8l-4 3v-3H3z"/>',
  globe: '<circle cx="10" cy="10" r="7"/><path d="M3 10h14M10 3c2.5 2.5 2.5 11.5 0 14M10 3c-2.5 2.5-2.5 11.5 0 14"/>',
  appearance: '<path d="M10 3a7 7 0 100 14 2 2 0 001.6-3.2 2 2 0 011.6-3.2h1.6A3.2 3.2 0 0018 7.4 4.4 4.4 0 0013.6 3z"/><circle cx="6.6" cy="8" r=".9" fill="currentColor"/><circle cx="9.4" cy="5.6" r=".9" fill="currentColor"/>',
  users: '<circle cx="8" cy="7" r="3"/><path d="M2.5 17c0-3 2.5-4.6 5.5-4.6s5.5 1.6 5.5 4.6"/><path d="M14 5.2a2.7 2.7 0 010 5M16.4 17c0-2-.6-3.2-1.6-4"/>',
  settings: '<circle cx="10" cy="10" r="2.6"/><path d="M10 2.6v2M10 15.4v2M2.6 10h2M15.4 10h2M4.8 4.8l1.4 1.4M13.8 13.8l1.4 1.4M15.2 4.8l-1.4 1.4M6.2 13.8l-1.4 1.4"/>',
  view: '<path d="M1.8 10S4.6 4.6 10 4.6 18.2 10 18.2 10 15.4 15.4 10 15.4 1.8 10 1.8 10z"/><circle cx="10" cy="10" r="2.4"/>',
  bbs: '<path d="M3.4 4.6h13.2v8.2H8.6L5 15.8v-3H3.4z"/><path d="M6.4 7.6h7.2M6.4 10.2h4.6"/>',
  shield: '<path d="M10 2.6 4.2 4.9v4.7c0 3.5 2.4 6.5 5.8 7.7 3.4-1.2 5.8-4.2 5.8-7.7V4.9L10 2.6Z"/><path d="M7.5 9.9 9.4 11.8l3.3-3.5"/>',
  upload: '<path d="M10 13.4V3.6M6.2 7.4 10 3.6l3.8 3.8"/><path d="M3.6 12.6v3.8h12.8v-3.8"/>',
  dir: '<path d="M4 3.6h4.6v12.8H4zM9.6 3.6h4.6v12.8H9.6z"/><path d="M15.4 5.2l2.6.6-2.8 10.4-2.6-.6"/>',
  list: '<path d="M3 5h2M7 5h10M3 10h2M7 10h10M3 15h2M7 15h10"/>',
  download: '<path d="M10 3.6v9.8M6.2 9.8 10 13.6l3.8-3.8"/><path d="M3.6 16.4h12.8"/>',
  plug: '<path d="M7 3v4M13 3v4"/><path d="M5 7h10v3a5 5 0 01-10 0z"/><path d="M10 15v2.4"/>',
  code: '<path d="M6.4 6.6 3 10l3.4 3.4M13.6 6.6 17 10l-3.4 3.4"/><path d="M11.4 4.4 8.6 15.6"/>',
  theme: '<rect x="3" y="3.6" width="14" height="12.8" rx="1.4"/><path d="M3 7.4h14M7.6 7.4v9"/>',
  /* help（2026-12-05）：后台顶栏「使用帮助」用。问号 + 圆，比一本书更好认。 */
  help: '<circle cx="10" cy="10" r="7.2"/><path d="M7.9 8.1a2.2 2.2 0 013.9 1.3c0 1.5-1.9 1.7-1.9 3.1"/><circle cx="9.9" cy="15" r=".95" fill="currentColor" stroke="none"/>',
  /* mail（2026-12-12）：邮件订阅菜单用。信封比"信封带箭头"更好认 ——
     带箭头的那个在这个尺寸上会糊成一个方块。 */
  mail: '<rect x="2.8" y="4.6" width="14.4" height="10.8" rx="1.5"/><path d="M3.2 6 10 10.6 16.8 6"/>',
  /* member（2026-12-12，P2-2）：会员与付费墙。一把锁最好认 ——
     这一页做的事就是"把文章的后面锁起来"。 */
  member: '<rect x="4.6" y="8.8" width="10.8" height="7.6" rx="1.5"/><path d="M7.2 8.8V6.7a2.8 2.8 0 015.6 0v2.1"/><circle cx="10" cy="12.4" r="1.1" fill="currentColor" stroke="none"/>',
};

function icon(name, size = 18) {
  const d = ICONS[name] || ICONS.dash;
  return `<svg viewBox="0 0 20 20" width="${size}" height="${size}" fill="none" stroke="currentColor"
    stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
}


/**
 * 顶栏的「＋ 某某」按钮（2026-12-03）
 *
 * ★ 原来写死「＋ 写文章」。纯企业站的客户点进去是博客的文章编辑器，
 *   保存后前台什么都不会出现 —— 他以为坏了。
 *   现在按装的模块给：
 *     · 只装企业站 → 「＋ 添加茶品」，落到 /admin/corp/products
 *     · 装了博客   → 「＋ 写文章」，保持不变
 *   ★ 两者都装时给「写文章」：博客是主前台，企业站的内容在侧栏里已经一步可达。
 */
function newBtn(kind) {
  const r = INST.resolve();
  const has = k => (r.installed || []).includes(k);
  /* ★ 现在还要认「当前在哪套后台」（2026-12-07 老吕第 2 条）：
     同一个站切换成企业站视图时，「＋」当然应该加茶品，不是写一篇博客文章。 */
  if (has('corp') && (String(kind || '').toLowerCase() === 'corp' || !has('blog'))) {
    return '<a class="abar-new" href="/admin/corp/products">＋ 添加茶品</a>';
  }
  return '<a class="abar-new" href="/admin/posts/new">＋ 写文章</a>';
}

/**
 * 左侧「产品切换」（2026-12-07 老吕第 5 条）
 * ---------------------------------------------------------------------------
 * 老吕：「后台可以和博客用一个，只是判断权限，有博客有茶企才都显示，
 *        左侧菜单做左右切换，互不影响。」
 *
 * 所以不是两套后台，是**一套后台 + 一个切换器**：
 * 同一个账号既有博客又有企业站时，侧栏顶部横排两个按钮，
 * 当前那个高亮（不是链接），另一个跳到对方子域的 /admin。
 *
 * ★ 只有 1 个站的人**不显示**这个条 —— 摆一个只有他自己、点了没反应的
 *   切换器，比不摆更让人困惑（"我是不是还有别的没开通？"）。
 * ★ 切换是整页跳转，不是 iframe：两个站本来就是两个主机、两套权限，
 *   套在一个壳里会出现"地址栏是 A、内容是 B"的错位。
 */
function productSwitch(o) {
  try {
    const me = o && o.me;
    if (!me || !me.id) return '';
    const BH = require('./blog-host');
    const base = String(BH.baseDomain() || '');
    if (!base) return '';
    const list = BH.blogListOfUser(me.id) || [];
    if (list.length < 2) return '';                 // ★ 只有一个站：不摆
    const cur = BH.current() || {};
    const curId = Number(cur.id || 0);
    const ORDER = { blog: 1, corp: 2 };
    const NAME = { blog: '博客', corp: '企业站' };
    /* ★ 同名去重（2026-12-07）：标签原来只按 kind 取，一个人有两个企业站时
       会渲染成「企业站」「企业站」两颗一模一样的药丸，点了才知道去的是哪个。
       判据：这一个人的列表里，同一个 kind 出现超过一次 → 改用站名（title）。
       只有一个的 kind 仍然用「博客 / 企业站」——那是最省字的说法。 */
    const kindCount = {};
    for (const b of list) {
      const k = String(b.kind || '') === 'corp' ? 'corp' : 'blog';
      kindCount[k] = (kindCount[k] || 0) + 1;
    }
    const items = list.slice()
      .sort((a, b) => (ORDER[String(a.kind || 'blog')] || 9) - (ORDER[String(b.kind || 'blog')] || 9)
        || (Number(a.id) || 0) - (Number(b.id) || 0))
      .map(b => {
        const k = String(b.kind || '') === 'corp' ? 'corp' : 'blog';
        const own = String(b.title || '').trim();
        const label = (kindCount[k] > 1 && own) ? own : NAME[k];
        const sub = String(b.subdomain || '');
        const title = NAME[k] + ' · ' + sub + '.' + base;
        if (Number(b.id) === curId) {
          return `<span class="on" title="${esc(title)}">${esc(label)}</span>`;
        }
        return `<a href="https://${esc(sub)}.${esc(base)}/admin" title="${esc(title)}">${esc(label)}</a>`;
      }).join('');
    if (!items) return '';
    return `<div class="am-prod" aria-label="切换产品">${items}</div>`;
  } catch (e) {
    /* 渲染失败就当没有切换器：后台本身要能出来，不能因为这一条白屏 */
    console.error('[admin] 产品切换器渲染失败：' + (e && e.message));
    return '';
  }
}

/**
 * 左侧「博客 ⇄ 企业站」后台切换（2026-12-07 老吕第 2 条）
 * ---------------------------------------------------------------------------
 * 老吕：「博客和企业站的管理后台，都在左侧栏，做成左右切换。」
 *
 * 与上面 productSwitch 的区别（两件不同的事，别混）：
 *   · productSwitch = 换**站点**（我名下开了三个站，去哪个站的后台）
 *     → 换主机、换权限，必须整页跳到另一个子域。
 *   · kindSwitch    = 换**视图**（同一个站，我想管博客那摊还是企业站那摊）
 *     → 主机不变、权限不变，只换侧栏那一套菜单。
 *
 * ★ 什么时候才出现：装了「博客」也装了「企业站」。
 *   只装一种的人摆这个条 = 摆一个点了没反应的按钮，
 *   而且会让他怀疑"我是不是还有一半功能没开通"。
 * ★ 切过去落到 /admin（对方的仪表盘），不是原地重绘 ——
 *   原地重绘会出现"地址栏是 /admin/corp/settings、菜单却是企业站"这种
 *   张冠李戴的一屏。换视图就回起点，人是能预期的。
 */
function kindSwitch(o) {
  try {
    /* o.kind 只有 page() 会传；uninstalled/forbidden 那两条壳子没有，
       跟着也就没有切换条 —— 那两个页面本来就不该给导航。 */
    const cur = String((o && o.kind) || '').toLowerCase();
    if (cur !== 'blog' && cur !== 'corp') return '';
    const r = INST.resolve();
    const has = k => (r.installed || []).includes(k);
    if (!has('blog') || !has('corp')) return '';      // ★ 只有一种形态：不摆
    /* 长短两份字：宽侧栏用全称，761–1180 的 56px 图标条里换成 2 字简称
       （44px 宽只装得下 2 个汉字，装不下「企业站」3 个）。CSS 只切显示哪一份。 */
    const LABEL = { blog: ['博客', '博客', '博客后台'], corp: ['企业站', '企业', '企业站后台'] };
    const items = ['blog', 'corp'].map(k => {
      const L = LABEL[k];
      const inner = `<span class="am-k-long">${esc(L[0])}</span><span class="am-k-s">${esc(L[1])}</span>`;
      return k === cur
        ? `<span class="on" aria-current="true" title="${esc(L[2])}">${inner}</span>`
        /* 带 ?as= 就行：server.js 会把它翻成一次 cookie 再 302 回 /admin。
           不直接在链接上写死结果 —— 那样每点一个菜单项模式就丢了。 */
        : `<a href="/admin?as=${k}" title="切到${esc(L[2])}">${inner}</a>`;
    }).join('');
    return `<div class="am-prod am-kind" aria-label="切换后台">${items}</div>`;
  } catch (e) {
    /* 渲染失败当没有：后台本身必须能出来，不能为一条切换器白屏 */
    console.error('[admin] 后台切换器渲染失败：' + (e && e.message));
    return '';
  }
}

/**
 * 侧栏顶部只出**一条**切换器（2026-12-07 老吕反馈「后台有 2 个这个」）
 * ---------------------------------------------------------------------------
 * 病因：productSwitch 和 kindSwitch 都能渲染出「博客｜企业站」两颗药丸，
 *   外观一模一样（同一个 .am-prod 类），于是侧栏上并排出现两条。
 *   它们的语义其实不同：
 *     · productSwitch → 换**站**（去另一个子域，内容真的在那边）
 *     · kindSwitch    → 换**视图**（同一个站，换一套侧栏菜单）
 *
 * 判据（按"哪个更真实"排优先级）：
 *   ① 名下博客站、企业站**各至少一个** → 换站条。点「博客」就真的到博客站，
 *      那是用户能理解的"我另一个站"。这时再叠一条换视图的，纯属重复。
 *   ② 只有一个站，但这个站装了两种模块 → 换视图条（company.chake.org
 *      这种"企业站里也想管博客"的场景，productSwitch 因为只有 1 个站而不出）。
 *   ③ 多个站但全是一个 kind → 还是换站（至少能来回切），标签已用站名区分。
 */
/* ── 频道切换条（2026-12-11 老吕）────────────────────────────────────────
   老吕：「所有的管理进入一个后台，但可以切换，不安装后台就没有管理的原则。」

   ★ 这条回答的是「可以切换」：后台是同一个壳，但装了哪几个频道就在顶栏
     给几个入口，一点就过去，不用记哪个频道在哪个子域名。
   ★ 只显示**真装了的**频道（`has()`），这是「不装就没有管理」在 UI 上的半边；
     另半边是线路由闸门（installed.has(ownerOf(path))），两道都在才算成立。
   ★ 只有一个频道时**整条不渲染**：单博客站的顶栏不该多出一排"只有我自己的切换器"，
     那看起来像坏了。与 productSwitch 的「一个站不摆」同一条口径。
   ★ 当前所在的那个不高亮成链接，渲染成 `.on` 的静态标签 ——
     点了没反应的链接比没有链接更让人困惑。
   ★ 企业站（corp）也在这里，但它是**同一个站的两套视图**，所以与 switchBar
     的换站条并不冲突：那条在「一个人有两个站」时出现，这条在「装了多个频道」时出现。 */
function channelBar(o) {
  const r = INST.resolve();
  const has = k => (r.installed || []).includes(k);
  const active = String(o.active || '');

  /* owned = 这个频道自己的菜单 key（用来判"当前在这"）；
     href = 后台里这个频道的入口。
     ★ blog 的入口是 /admin 而不是 /admin/posts：仪表盘也算博客后台的一部分，
       从论坛点回博客应该落在仪表盘上（那里有今天的全貌）。 */
  const DEFS = [
    { k: 'blog', label: '博客', icon: 'post', href: '/admin', owned: ['dash', 'posts', 'pages', 'media', 'taxonomy', 'blogset', 'comments', 'import', 'appearance'] },
    { k: 'corp', label: '企业站', icon: 'globe', href: '/admin/corp', owned: ['corp', 'plugins'] },
    { k: 'bbs', label: '论坛', icon: 'bbs', href: '/admin/bbs', owned: ['bbs'] },
    { k: 'dir', label: '博客集', icon: 'dir', href: '/admin/dir', owned: ['dir'] },
    { k: 'theme', label: '主题站', icon: 'theme', href: '/admin/theme', owned: ['theme'] },
    { k: 'code', label: '源码站', icon: 'code', href: '/admin/code', owned: ['code'] },
    { k: 'stat', label: '统计', icon: 'shield', href: '/admin/platform', owned: ['platform'] },
  ];

  const list = DEFS.filter(d => has(d.k));
  if (list.length < 2) return '';                 // ★ 只有一个频道：不摆

  const chips = list.map(d => {
    const on = d.owned.includes(active);
    const st = (o.moduleStatus && o.moduleStatus[d.k]) || '';
    /* 服务连不上时给个红点 —— 与左侧菜单的 .am-down 同一个意思，
       但这里更早看见：还没点进去就知道"论坛那边挂了"。 */
    const dot = st === 'down' ? '<i class="achan-dot" title="服务连不上"></i>' : '';
    if (on) return `<span class="achan-i on" aria-current="page">${icon(d.icon, 14)}<b>${esc(d.label)}</b></span>`;
    return `<a class="achan-i" href="${esc(d.href)}" title="${esc(d.label)}">${icon(d.icon, 14)}<span>${esc(d.label)}</span>${dot}</a>`;
  }).join('');

  return `<nav class="achan" aria-label="频道切换">${chips}</nav>`;
}

function switchBar(o) {
  const kinds = (() => {
    try {
      const me = o && o.me;
      if (!me || !me.id) return null;
      const BH = require('./blog-host');
      if (!String(BH.baseDomain() || '')) return null;
      const list = BH.blogListOfUser(me.id) || [];
      const s = {};
      for (const b of list) s[String(b.kind || '') === 'corp' ? 'corp' : 'blog'] = 1;
      return s;
    } catch (e) { return null; }
  })();

  /* ① 两种站都有：一条换站条就够 */
  if (kinds && kinds.blog && kinds.corp) return productSwitch(o);
  /* ② 单站双模块：换视图 */
  const k = kindSwitch(o);
  if (k) return k;
  /* ③ 兜底：多站同 kind（或取不到租户信息时的换站条） */
  return productSwitch(o);
}

function shell(o) {
  /* `o.role` 由 ADMIN.page 从 server.js 的闸门透传下来（'admin' / 'author'）。
     单博客站永远是 admin，所以老站这里逐字节不变。 */
  const nav = menu(o.role, o.tenant, o.platform, o.kind).map(m => {
    if (m.head) return `<div class="am-group">${esc(m.head)}</div>`;
    const on = o.active === m.key ? ' on' : '';

    const n = o.badges && o.badges[m.key];
    const badge = m.badge && n > 0 ? `<span class="am-badge">${n > 99 ? '99+' : n}</span>` : '';

    const down = m.down ? `<span class="am-down" title="服务连不上，点进去看排查步骤" aria-label="服务连不上"></span>` : '';

    /* ★ 二级菜单（2026-12-02 重规划）
       三种项：
         · `{head:'内容'}` —— 分组小标题，不是链接
         · `{href,label}` —— 普通项，`currentPath` 精确相等才高亮
         · `{href,label,badge}` —— 带未读数（留言这类）
       ★ 原来只认 href，且 currentPath 是各页写死的常量（企业站整站都写 '/admin/corp'），
         普通页靠"第一项刚好等于它"蒙对；一旦子项变多就全部不亮，等于没有定位。
         现在企业站每个功能一个真实路径，写什么路径就是哪一项亮。 */
    const sub = m.sub && o.active === m.key
      ? `<div class="am-sub">${m.sub.map(s => {
          if (s.head) return `<div class="am-sub-h">${esc(s.head)}</div>`;
          const bn = s.badge && o.badges ? o.badges[s.badge] : 0;
          const bd = bn > 0 ? `<span class="am-badge">${bn > 99 ? '99+' : bn}</span>` : '';
          return `<a href="${s.href}"${o.currentPath === s.href ? ' class="on"' : ''}>${esc(s.label)}${bd}</a>`;
        }).join('')}</div>`
      : '';
    /* ★ title 不是装饰（2026-12-02）：761–1180px 侧栏收成 56px 图标条
       （`.am-i span{display:none}`），只剩图标。没有 title 就只能靠猜 ——
       而且那时企业站的二级菜单也被藏了，图标是唯一入口。 */
    return `<a class="am-i${on}${m.down ? ' is-down' : ''}" href="${m.href}" title="${esc(m.label)}">${icon(m.icon)}<span>${esc(m.label)}</span>${down}${badge}</a>${sub}`;
  }).join('');

  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(o.title)} · ${esc(SITE())} 后台</title>
<meta name="robots" content="noindex,nofollow">
<!-- ★ 2026-11-24 第 3 条：后台也要吃公用 token。
     顺序必须是 tokens 在前、admin 在后 —— admin.css 里 --blue* 是 var(--brand*)，
     同特异性下后来的胜，所以后台自己的密度/中性色能盖住公用那套。
     不带 tokens 的后果：色系切了前台变、后台还是蓝的（以前就是这样）。 -->
${T.boot()}
<link rel="stylesheet" href="/tokens.css">
<link rel="stylesheet" href="/admin.css?v=${esc(o.build || '1')}">
<style>${T.inlineCss()}</style>
${o.extraHead || ''}
</head>
<body class="admin${o.wide ? ' wide' : ''}">

<header class="abar">
  <button type="button" class="abar-burger" id="burger" aria-label="展开菜单" aria-expanded="false">
    <svg viewBox="0 0 20 20" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M3 6h14M3 10h14M3 14h14"/></svg>
  </button>
  <a class="abar-brand" href="/admin">
    <img src="/mark-white.svg" width="20" height="20" alt="">
    <span>${esc(SITE())}</span>
  </a>
  ${channelBar(o)}
  <a class="abar-link" href="/" target="_blank" rel="noopener">${icon('view', 15)}查看站点</a>
  <!-- 使用帮助（2026-12-05 老吕第 2 条）：小白卡住时第一眼要能找到的地方。
       开新窗口 —— 他多半是边看帮助边照着操作，抢掉当前页等于让他重新找到刚才那一步。 -->
  <a class="abar-link" href="/help" target="_blank" rel="noopener">${icon('help', 15)}使用帮助</a>
  <div class="abar-right">
    ${newBtn(o.kind)}
    <span class="abar-me">${esc((o.me && (o.me.nickname || o.me.username)) || '')}</span>
    <a class="abar-out" href="/logout">退出</a>
  </div>
</header>

<div class="awrap">
  <nav class="amenu" aria-label="后台菜单">
    ${switchBar(o)}
    ${nav}
  </nav>
  <main class="amain">
    ${o.notice || ''}
    ${o.body}
  </main>
</div>

<script src="/admin.js?v=${esc(o.build || '1')}" defer></script>
${o.extraBody || ''}
</body>
</html>`;
}


function fmtDate(s) {
  if (!s) return '—';
  const v = TIME.minute(s);
  return v || String(s).slice(0, 16);
}

const STATUS_LABEL = { publish: '已发布', draft: '草稿', private: '私密', trash: '回收站' };

function notice(kind, text) {
  if (!text) return '';
  return `<div class="anote ${kind || 'ok'}">${esc(text)}</div>`;
}

function pager(base, page, pages) {
  if (pages <= 1) return '';
  const q = k => (base.includes('?') ? '&' : '?') + k;
  const out = [];
  if (page > 1) out.push(`<a href="${esc(base + q('page=' + (page - 1)))}">‹ 上一页</a>`);
  const from = Math.max(1, page - 2), to = Math.min(pages, page + 2);
  if (from > 1) out.push(`<a href="${esc(base + q('page=1'))}">1</a>`, '<span class="gap">…</span>');
  for (let i = from; i <= to; i++) {
    out.push(i === page ? `<span class="cur">${i}</span>`
      : `<a href="${esc(base + q('page=' + i))}">${i}</a>`);
  }
  if (to < pages) out.push('<span class="gap">…</span>', `<a href="${esc(base + q('page=' + pages))}">${pages}</a>`);
  if (page < pages) out.push(`<a href="${esc(base + q('page=' + (page + 1)))}">下一页 ›</a>`);
  return `<div class="apager">${out.join('')}</div>`;
}

function kb(n) {
  if (n < 1024) return n + ' B';
  if (n < 1024 * 1024) return (n / 1024).toFixed(0) + ' KB';
  return (n / 1024 / 1024).toFixed(1) + ' MB';
}

module.exports = {
  shell, icon, fmtDate, STATUS_LABEL, notice, pager, kb, SITE, esc,
  menu, moduleStatus, refreshStatus, statusAge, uninstalled,
};


function route(pathname) {
  if (pathname === '/admin' || pathname === '/admin/') return { k: 'dash' };

  let m;
  if ((m = /^\/admin\/posts\/(\d+)$/.exec(pathname))) return { k: 'edit', id: Number(m[1]) };
  if (pathname === '/admin/posts/new') return { k: 'edit', id: 0 };
  if (pathname === '/admin/posts') return { k: 'posts' };
  if (pathname === '/admin/pages') return { k: 'pages' };
  if (pathname === '/admin/import') return { k: 'import' };
  /* 邮件订阅（2026-12-12，P1-7）。列表页与它的 POST 端点分开：
     POST 走 /admin/subscribers/do，在 server.js 里 ADMIN.page 之前被截走。 */
  if (pathname === '/admin/subscribers') return { k: 'subscribers' };
  if (pathname === '/admin/media') return { k: 'media' };
  /* ★ 回收站（2026-12-08 媒体改造）：单独一个地址，不塞进媒体库当 tab。
     理由：它的语义是"删除的东西"，与"在用的东西"不是同一个列表 ——
     合成一页后，客户点「删除」会以为东西没了，其实还在同一页下面躺着，
     "删没删掉"这件事就说不清了。 */
  if (pathname === '/admin/media/trash') return { k: 'mediaTrash' };
  if (pathname === '/admin/cats') return { k: 'cats' };
  if (pathname === '/admin/tags') return { k: 'tags' };
  /* 博客设置（2026-12-04）：租户博主改自己那一行 blogs（名字/简介）。
     主站上这页不存在（ADMIN.page 里 return null → 404），菜单也不给。 */
  if (pathname === '/admin/blog') return { k: 'blogset' };
  /* 会员与付费墙（2026-12-12，P2-2）：价格 / 名单 / 手动开通 / 收费文章清单。
     一页管全 —— 价格与名单分两页时，站主改完价要去另一页确认"生效了没"，
     而漏看的那一页永远是没人当界面的那边。 */
  if (pathname === '/admin/member') return { k: 'member' };
  /* 平台博客列表（2026-12-05）：多租户站的主站才能进。
     子域里这一页没有意义（子域只看自己），所以按 platform 拒掉 ——
     光靠菜单不显示是不够的，地址栏能直接打进来（与「藏菜单不算拦」同一条）。 */
  if (pathname === '/admin/blogs') return { k: 'blogs' };
  /* 平台企业站列表（2026-12-09 老吕）
     ★ 与 /admin/blogs 对称，也要在 case 里再判 platform ——
       地址栏能直接打进来，光藏菜单不算拦（同 /admin/blogs 的理由）。
     ★ 路径是 /admin/corps（复数），**不会**被 `/admin/corp` 的规则吃掉：
       下面的匹配是 `p === '/admin/corp' || p.startsWith('/admin/corp/')`，
       `/admin/corps` 两个都不满足。 */
  if (pathname === '/admin/corps') return { k: 'corps' };
  /* 订单审核（2026-12-07 老吕第 1 条）：平台超管收钱的地方。
     与 /admin/blogs 同一个理由 —— 地址栏能直接打进来，所以 case 里还要再判 platform。 */
  if (pathname === '/admin/orders') return { k: 'orders' };
  /* 导出（2026-12-07）：不加这一条，进到导出页左侧菜单没有任何一项是亮的，
     用户会以为点错了地方（备份页就是这样：它在 /admin/backup，靠这一行点亮）。 */
  if (pathname === '/admin/export') return { k: 'export' };
  if (pathname === '/admin/comments') return { k: 'comments' };
  if (pathname === '/admin/i18n') return { k: 'i18n' };
  if (pathname === '/admin/appearance') return { k: 'appearance' };
  if (pathname === '/admin/users/roles') return { k: 'userRoles' };
  /* 单个用户：**独立页**，不是列表里的浮层。
   *
   * 2026-11-25 老吕：「后台所有的操作方式统一。」改角色 / 重置密码 / 删除
   * 这三件事各要填字段，塞进列表的浮层里会盖住别的行、滚动时跟着跑、
   * 保存后刷新就丢了位置 —— 而且一个用户列表上会同时存在 21 个浮层。
   * 按规范 §4.1：≥3 个字段或分几步填 → 独立页面（WordPress 的 user-edit.php 同款）。
   * 必须排在 '/admin/users' 之前，否则先被它吃掉。 */
  if ((m = /^\/admin\/users\/(\d+)$/.exec(pathname))) return { k: 'userEdit', id: Number(m[1]) };
  if (pathname === '/admin/users') return { k: 'users' };
  if (pathname === '/admin/security') return { k: 'security' };
  if (pathname === '/admin/settings') return { k: 'settings' };
  if (pathname === '/admin/bbs') return { k: 'bbs' };
  if (pathname === '/admin/dir') return { k: 'dir' };
  if (pathname === '/admin/platform') return { k: 'platform' };
  if (pathname === '/admin/audit') return { k: 'audit' };
  /* AI 待审（2026-12-04）：老吕定「不审、先发、后台给列表」，
     所以这是一页**事后工单**，不是审核台。归属 core，任何装了博客的站都有。 */
  if (pathname === '/admin/ai') return { k: 'ai' };
  if (pathname === '/admin/backup') return { k: 'backup' };
  if (pathname === '/admin/modules') return { k: 'modules' };
  /* 企业站（2026-12-02 重规划）。必须排在通用规则之前，否则会被当成别的页面。
     ★ 语法是 `/admin/corp/<page>`，子页名必须是字母 —— 但 `/admin/corp/do` 是
       表单提交的端点（POST），这里必须排除，否则 GET 一个 do 会走进页面渲染。
     ★ 只认 `lib/admin-corp.js` 的 PAGES 里有的 key；认不出的走页面内的兜底（回概览），
       不返回 404 —— 客户手改地址栏很常见。 */
  if (pathname === '/admin/corp' || pathname === '/admin/corp/') return { k: 'corp', sub: '' };
  /* ★ 插件页是 /admin/corp/plugin，但它是**独立页面**（不是 admin-corp 的一个 tab）：
     插件管理要跨主题、跨插件，放回 admin-corp 里会让那个文件越来越胖。
     ⇒ 在 sub 判断之前先拦掉。 */
  if (pathname === '/admin/corp/plugin' || pathname === '/admin/corp/plugin/') return { k: 'plugins' };
  {
    const m2 = /^\/admin\/corp\/([a-z]+)$/.exec(pathname);
    if (m2 && m2[1] !== 'do') return { k: 'corp', sub: m2[1] };
  }
  /* 门店（2026-12-07）：茶馆/茶楼/茶会所的预约、点单、储值。
     ★ 必须是 `/admin/shop` 与 `/admin/shop/<sub>` 两种：
       概览页就是 `/admin/shop` 本身（没有 sub），六个子页才带 sub。
     ★ `/admin/shop/do` 是表单端点（POST），这里排除 ——
       不排除的话 GET 一个 do 会走进页面渲染，返回一张半空的页。 */
  if (pathname === '/admin/shop' || pathname === '/admin/shop/') return { k: 'shop', sub: '' };
  {
    const m2 = /^\/admin\/shop\/([a-z]+)$/.exec(pathname);
    if (m2 && m2[1] !== 'do') return { k: 'shop', sub: m2[1] };
  }
  if (pathname === '/admin/code') return { k: 'code' };
  if (pathname === '/admin/theme') return { k: 'theme' };
  return null;
}

function pendingComments() {
  /* ★ 待审数必须按博客算（2026-12-04）：这是菜单上的红点。
     不隔离的后果不是"数字不准"，而是**博主看见别人的评论有 12 条待审、
     自己的 0 条**，然后去点，进去发现一条都没有 —— 他会以为评论丢了。
     ★ 直接复用 `A.commentCounts()`：那是评论页自己用的那一份，
       两处各写一条 SQL 必然有一天分叉（列表 1 条、红点 12 条）。 */
  try { return Number(A.commentCounts().pending) || 0; } catch (e) { return 0; }
}

function page(ctx) {
  ctx.moduleStatus = moduleStatus();
  const r = route(ctx.pathname);
  if (!r) return null;

  const owner = INST.ownerOf(ctx.pathname);
  if (!INST.has(owner)) { ctx.missingModule = owner; return null; }

  const P = require('./admin-pages');
  const M = require('./admin-more');
  const BV = require('./admin-bbs');
  const PF = require('./admin-platform');
  const DR = require('./admin-dir');

  let view;
  switch (r.k) {
    case 'dash': view = P.dashboard(ctx); break;
    case 'posts': view = P.listPage(ctx, 'post'); break;
    case 'pages': view = P.listPage(ctx, 'page'); break;
    case 'import': view = require('./admin-import').page(ctx); break;
    /* 邮件订阅（2026-12-12，P1-7）
       ★ 没装 blog 模块的站（纯企业站）菜单里没有这一项，但地址栏能直接打进来 ——
         `onlyWith: ['blog']` 只控菜单。这里再挡一次（与 /admin/blogs 的
         "藏菜单不算拦"同一条）。没装就返回 null → 404，不要给一张空名单，
         空名单会被理解成"我的订阅者全丢了"。 */
    case 'subscribers':
      view = INST.has('blog') ? require('./admin-subscribe').page(ctx) : null;
      break;
    case 'edit': view = P.editor(ctx, r.id || null); break;
    case 'media': view = M.mediaPage(ctx); break;
    case 'mediaTrash': view = M.mediaTrashPage(ctx); break;
    case 'cats': view = M.metaPage(ctx, 'category'); break;
    case 'tags': view = M.metaPage(ctx, 'tag'); break;
    case 'blogset': view = M.blogsetPage(ctx); break;
    /* ★ 会员页不做 tenantOnly：单站模式的 laolv.org 自己也卖会员（blog_id=1）。
       多租户下按当前主机取 blogId（见 lib/admin-member.js 的 curBid）。 */
    case 'member': view = require('./admin-member').page(ctx); break;
    case 'blogs': view = ctx.platform ? M.blogsPage(ctx) : null; break;
    /* 平台企业站列表（2026-12-09 老吕）。非平台一律 null → 404，
       与 /admin/blogs 同一个口径。
       ★ 再加 INST.has('corp')：没装企业站模块的平台站，这一页只能是空列表，
         而空列表会被误读成"我的企业站全丢了"。菜单侧有 onlyWith:['corp']，
         这里再挡一次地址栏直打（与 /admin/blogs 的"藏菜单不算拦"同一条）。 */
    case 'corps':
      view = (ctx.platform && INST.has('corp')) ? M.corpSitesPage(ctx) : null;
      break;
    case 'orders': view = ctx.platform ? require('./admin-orders').ordersPage(ctx) : null; break;
    case 'comments': view = M.commentsPage(ctx); break;
    /* ★ 多语言已停用（2026-12-08）：菜单项删了，但地址栏还能直接打进来 ——
       老收藏夹、老链接、教程里的截图都会把人送到这里。
       给 404 会像"系统坏了"；跳回仪表盘带一句话，人才知道是"这个功能下掉了"。 */
    case 'i18n':
      view = D.i18nOn() ? M.i18nPage(ctx)
        : { redirect: '/admin?msg=' + encodeURIComponent('多语言功能已停用，全站只用中文') };
      break;
    case 'appearance': view = M.appearancePage(ctx); break;
    case 'users': view = require('./admin-users').page(ctx); break;
    case 'security': view = require('./admin-security').page(ctx); break;
    case 'userRoles': view = require('./admin-users').rolesPage(ctx); break;
    case 'userEdit': view = require('./admin-users').userPage(ctx, r.id || 0); break;
    case 'settings': view = M.settingsPage(ctx); break;
    case 'audit': view = require('./admin-extra').auditPage(ctx); break;
    case 'ai': view = require('./admin-ai').page(ctx); break;
    case 'backup': view = require('./admin-extra').backupPage(ctx); break;
    case 'modules': view = require('./admin-extra').modulesPage(ctx); break;
    case 'code': view = require('./admin-channels').codePage(ctx); break;
    case 'theme': view = require('./admin-channels').themePage(ctx); break;
    /* ★★ 主站不该有"本站的企业站"（2026-12-09 老吕）
       ------------------------------------------------------------------
       老吕：「chake.org/admin 这里面的企业站管理，应该是企业站**全局**管理后台，
              不应该是单个企业站管理。」

       平台的 `/admin/corp` 打开的是 **blog_id=1（主站自己）** 那一份 ——
       主站根本没有企业站内容，于是客户看到的是一张全空的"茶品/案例/留言"，
       标题却写着"企业站"，他会以为"我的企业站数据丢了"。
       正确去处是列表页 `/admin/corps`（看所有企业站，再点进各自的后台）。

       ★ 用 302 不用 301：跳转方向取决于"主站算不算平台"这个判据，
         以后要是允许主站在本机也挂一个企业站，301 会被浏览器永久记住，
         改回来还得让客户清缓存。
       ★ `/admin/corp/do` 是 POST 提交端点，在 server.js 里 ADMIN.page **之前**
         就被截走处理了，不会走到这里 —— 所以这里只需管 GET 页面。 */
    case 'corp':
      view = ctx.platform ? { redirect: '/admin/corps' }
        : require('./admin-corp').page(ctx, r.sub);
      break;
    case 'shop': view = require('./store-admin').page(ctx, r.sub); break;
    case 'plugins': view = require('./admin-plugins').pluginsPage(ctx); break;
    case 'bbs': view = BV.page(ctx, ctx.bbsData); break;
    case 'platform': view = PF.page(ctx); break;
    case 'dir': view = DR.page(ctx); break;
    default: return null;
  }
  if (!view) return null;
  /* ★ 页面可以直接要求跳转（2026-12-02）：企业站老地址 `?tab=` → 新路径。
     必须在下面拼 shell 之前返回 —— 它没有 title/body，当普通视图用会拼出半张空页。 */
  if (view.redirect) return view;

  const q = ctx.url.searchParams;
  const note = q.get('err') ? notice('err', q.get('err'))
    : q.get('msg') ? notice('ok', q.get('msg'))
      : q.get('saved') ? notice('ok', '已保存。') : '';

  const sum = ctx.bbsSummary;
  const bbsPending = sum && sum.ok
    ? (Number(sum.data.openReports || 0) + Number(sum.data.pendingTopics || 0))
    : 0;

  const dsum = ctx.dirSummary;
  const dirPending = dsum && dsum.ok ? Number(dsum.pending || 0) : 0;

  const bbsReports = sum && sum.ok ? Number(sum.data.openReports || 0) : 0;

  return shell({
    ...view,
    me: ctx.me,
    build: ctx.build,
    role: ctx.adminRole || 'admin',
    tenant: !!ctx.tenant,
    /* platform：主站 + 多租户站（server.js 的 adminScope 算出来的）。
       决定菜单里出不出现「博客」那一项（见 modules.js 的 platformOnly）。 */
    platform: !!ctx.platform,
    /* kind：当前在看哪套后台（'blog' | 'corp'）。
       ★★★ 唯一出口（2026-12-07）：菜单、顶栏「＋」按钮、侧栏切换条
         三处都要知道"现在是哪套"，所以在这里**一次算定**，一起往下传。
         原来只有 menu() 内部自己兜底（取不到就退回站点的 kind），
         结果 kind 为空时：菜单按企业站给（企业站/门店），
         顶栏却给「＋ 写文章」—— 一个页面两套说法，客户点了保存到哪里都不知道。
       ★ server.js 算 cookie 覆盖、这里兜站点本形，两段拼成完整答案。 */
    kind: (() => {
      const k = String(ctx.kind || '').trim().toLowerCase();
      if (k === 'blog' || k === 'corp') return k;
      try {
        const b = require('./blog-host').current();
        return b ? String(b.kind || '').trim().toLowerCase() : '';
      } catch (e) { return ''; }
    })(),
    notice: note,
    badges: {
      pendingComments: pendingComments(),
      pendingUsers: ctx.pendingUsers || 0,
      bbsPending,
      bbsReports,
      dirPending,
      corpUnread: (() => { try { return require('./corp').unreadCount(); } catch (e) { return 0; } })(),
      /* 待审订单（2026-12-07）：有人打钱了就红 —— 这是唯一一个"红点代表钱"的地方，
         所以它必须**真的**只数待审，不能把已驳回也算进去。 */
      orderPending: (() => { try { return require('./billing').pendingCount(); } catch (e) { return 0; } })(),
    },
    pendingComments: pendingComments(),
  });
}

function uninstalled(o) {
  const mod = o.mod || {};
  const body = `
<div class="ahead"><h1 class="ah1">这个模块没有安装</h1></div>
<section class="acard">
  <div class="acard-h"><h2>${esc(mod.name || '该模块')}</h2><span class="atag draft">未安装</span></div>
  <div class="acard-b">
    <p class="amuted" style="margin:0 0 14px;line-height:1.75">
      这一份部署里没有装「${esc(mod.name || '该模块')}」，所以 <code>${esc(o.pathname)}</code> 这个地址不存在。
    </p>
    <p class="amuted" style="margin:0 0 16px;line-height:1.75">
      需要的话去<b>模块管理</b>里装上 —— 装完菜单里就会出现它，不用重启。
    </p>
    <a class="abtn" href="/admin/modules">去模块管理</a>
    <a class="abtn abtn-ghost" href="/admin">回仪表盘</a>
  </div>
</section>`;
  return shell({
    title: '模块未安装', active: '', body,
    me: o.me, build: o.build, currentPath: o.pathname,
  });
}

function forbidden(me) {
  return `<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>无权访问</title><meta name="robots" content="noindex">
<link rel="stylesheet" href="/tokens.css">
<link rel="stylesheet" href="/admin.css">
</head><body class="admin"><div class="a403">
<img src="/mark-white.svg" width="28" height="28" alt="">
<h1>需要管理员权限</h1>
<p>当前登录的是 <b>${esc((me && (me.nickname || me.username)) || '')}</b>，这个账号不是管理员。</p>
<p class="amuted">如果你认为这是误判，用管理员账号登录后再试。</p>
<div class="a403-act">
  <a class="abtn" href="/">回到站点</a>
  <a class="abtn" href="/logout">换个账号登录</a>
</div>
</div></body></html>`;
}

module.exports.page = page;
module.exports.forbidden = forbidden;
module.exports.route = route;

/* AUTO-GENERATED from shared/modules.js (24c1ffccb003) — 不要直接改这个文件，改 shared/modules.js 后跑 node shared/gen-modules.js */
'use strict';

/* 分组顺序 = 侧栏从上到下的顺序。
   ★ 「门店」放在「频道」之后、「用户」之前（2026-12-07）：
     它是每天开门就要用的东西，但又不是内容也不是外观，
     单独一组比塞进「系统」里好 —— 埋在最后一组等于没有。 */
const GROUPS = ['内容', '外观', '频道', '门店', '用户', '系统'];

const MODULES = {
  core: {
    key: 'core',
    name: '核心',
    always: true,
    about: {
      what: '账号、权限、设置、审计、备份 —— 装任何频道之前先有这些',
      needs: '无（这套程序自带）',
      data: 'users 表（账号真源在 accountd）、options 表',
    },
    menu: [
      { key: 'dash', href: '/admin', label: '仪表盘', icon: 'dash', exact: true, group: null },
      {
        key: 'users', href: '/admin/users', label: '用户', icon: 'users', group: '用户', minRole: 'admin',
        sub: [
          { href: '/admin/users', label: '所有用户' },
          { href: '/admin/users?status=pending', label: '注册审核', badge: 'pendingUsers' },
          { href: '/admin/users/roles', label: '角色与权限' },
        ],
      },
      { key: 'security', href: '/admin/security', label: '安全', icon: 'shield', group: '系统', minRole: 'admin' },
      /* 「博客」平台列表（2026-12-05）
         ★ 为什么必须有这一项：后台按主机做了隔离（博主的后台只看自己那一份），
           于是**超管在主站的「文章」里看到 0 篇** —— 主站确实没有文章，
           268 篇都在 11 个租户博客里。不改数据层（那会让"隔离"漏掉一半），
           而是给平台一个"从这里进去管每个博客"的入口。
         ★ platformOnly：只在多租户站的**主站**出现。单博客站（laolv/学茶网）
           没有"多个博客"这件事，多一项点是 404。
         ★ 分组用「用户」而不是「内容」：core 模块里没有「内容」组头，
           在这里插一个会和 blog 模块的「内容」组头撞成两个。博客本来就是用户开的。 */
      { key: 'blogs', href: '/admin/blogs', label: '博客', icon: 'doc', group: null, minRole: 'admin', platformOnly: true },
      /* 「企业站」平台列表（2026-12-09 老吕）
         ------------------------------------------------------------------
         老吕：「chake.org/admin 这里面的企业站管理，应该是**企业站全局管理后台**，
                不应该是单个企业站管理。ynwuse.chake.org/admin 这里的企业站管理，
                才是单个企业站管理，跳转的博客也是单个博客管理。」

         ★ 原来主站这个位置是**空的**，而 corp 模块的 18 项单站菜单全都冒了出来 ——
           因为 menuFor 的 kind 分流要求「kind 非空」才生效，而主站的
           `BH.current()` 是 null → kind='' → 一律不分流，整套单站菜单漏进平台后台。
           判据：模拟主站跑一遍 menuFor，能数出 18 项 /admin/corp/* —— 那就是它。
         ★ 现在：主站只留这一项（列表页），corp 的单站项全部 platformHide。
           与「博客」严格对称：博客 / 企业站 两个列表 → 点「进后台」跳到站自己的
           `/admin/corp`（子域主机、子域权限），平台后台里不出现任何单站数据页。
         ★ 分组同上（group: null），紧挨「博客」—— 两件同类的事摆一起。 */
      { key: 'corps', href: '/admin/corps', label: '企业站', icon: 'globe', group: null, minRole: 'admin', platformOnly: true, onlyWith: ['corp'] },
      { key: 'settings', href: '/admin/settings', label: '设置', icon: 'settings', group: '系统', minRole: 'admin' },
      /* AI 待审（2026-12-04）：茶客 AI 流水线的**事后工单**。
         ★ 放在「系统」组而不是「内容」组：它不是写内容的地方，
           是"已经发出去的东西，看一眼要不要撤"，性质跟审计更近。
         ★★ 这里原来写的是「这条流水线在 core 里，不存在"没装"的状态」——
           2026-12-08 逐项访问证明这句是错的：101（company.laolv.org）的代码里
           既没有 `/admin/ai` 这条路由，也没有 `lib/admin-ai.js`，
           菜单却照旧给了这一项 → 客户点进去是 404。
           菜单按"安装"生成不等于按"代码在不在"生成。所以改成能力判据：
           哪台的 lib/admin-ai.js 真存在才显示哪台。 */
      { key: 'aiReview', href: '/admin/ai', label: 'AI 待审', icon: 'list', group: '系统', minRole: 'admin', onlyIf: 'admin-ai' },
      { key: 'audit', href: '/admin/audit', label: '操作审计', icon: 'list', group: '系统', minRole: 'admin' },
      /* 导出（2026-12-07）：内容和留言是站主的，得有个真能点的按钮。
         ★ 挨着「备份与恢复」放：备份是**平台帮你留底**，导出是**你自己拿走** ——
           同一个焦虑的两个答案，分开摆用户得猜哪个才是「我的数据」。
         ★ 不带 minRole：博客租户是 author、企业站租户是 editor，
           卡在 admin 等于只有平台超管能导自己的站，荒谬。 */
      /* 门店（2026-12-07）：茶馆 / 茶楼 / 茶会所的预约、点单、储值。
         ★ 顺序 = 门店一天的动线（看板 → 预约 → 台单 → 建档 → 会员 → 账），
           不是按数据库表排 —— 服务员早上第一个屏幕要能直接开台。
         ★ onlyWith: ['corp']：没装企业站的站不会冒出这七个页签。
           ★★ 这里一开始写成了 `requires: ['corp']` —— 那是**模块级**依赖字段，
             菜单项根本不认它（menuFor 只处理 onlyWith / hideWith / onlyIf）。
             现象：纯博客站的后台里照样出现「门店」，点进去是一张空台位看板。
             判据（三种角色各跑一遍 menuFor）当场抓出来了，靠眼睛看不出来。
         ★ 必须与 lib/installed.js 的 ROUTE_OWNER 对账：那里漏登记
           `/admin/shop`，ownerOf 会兜底成 core（恒装）→ 纯博客站也能进门店后台。
           这是那个文件注释里点名的同一类"漏一行就静默放行"。 */
      {
        key: 'shop', href: '/admin/shop', label: '门店', icon: 'list', group: '门店', onlyWith: ['corp'],
        kinds: ['corp'],
        /* ★ platformHide（2026-12-09）：门店是**某个站**的台位与台单，
           多租户主站自己没有门店。不藏的话主站后台会多出一张空台位看板，
           而它管的是"所有站"，不是"我这个店" —— 与 corp 那 18 项同一个理由。 */
        platformHide: true,
        /* ★ onlyIf: 'store-admin'（2026-12-08）：这一项的页面由 lib/store-admin.js
           渲染，而那个文件**只在 43 上有**，101（后月）从来没有。
           不加判据的话，101 的侧栏会多出一个「门店」，点进去是空页。
           详见 menuFor 里 onlyIf 的长注释。 */
        onlyIf: 'store-admin',
        sub: [
          { href: '/admin/shop', label: '台位看板' },
          { href: '/admin/shop/bookings', label: '预约' },
          { href: '/admin/shop/orders', label: '台单' },
          { href: '/admin/shop/tables', label: '台位建档' },
          { href: '/admin/shop/menus', label: '茶单' },
          { href: '/admin/shop/members', label: '会员与储值' },
          { href: '/admin/shop/report', label: '日报' },
        ],
      },
      { key: 'export', href: '/admin/export', label: '导出数据', icon: 'download', group: '系统' },
      { key: 'backup', href: '/admin/backup', label: '备份与恢复', icon: 'download', group: '系统', minRole: 'admin' },
      { key: 'modules', href: '/admin/modules', label: '模块管理', icon: 'plug', group: '系统', minRole: 'admin' },
    ],
  },

  /* ── 内容内核（2026-12-03 新增）───────────────────────────────────────
     ★ 为什么要有它：原来 `corp requires blog`，于是"只想做企业站"的客户
       装了企业站，后台必然多出「文章/页面/评论/导入/多语言/主题与色系」六个菜单，
       其中一半他用不到（评论、导入、多语言），另一半被企业站自己的功能顶掉（页面 vs 专页）。
       见 docs/平台-重构-laolvcms.md 第 7 章。

     ★ content 不带任何前台页面，也不带频道分组标题。它只提供"内容要用的公共抽屉"：
       媒体库（图片/附件的家）、分类与标签（metas 表，博客与企业站共用一张表）。
       所以纯博客和纯企业站的菜单里都会出现这三项，且只出现一次。

     ★ 依赖方向：blog → content → core，corp → content → core。
       这样 blog 与 corp 是**并列**的两条前台路线，而不是"corp 挂在 blog 上"。
       两者都装时，各自的分组都在，公共项由 content 出一次（不会重复）。 */
  content: {
    key: 'content',
    name: '内容',
    requires: ['core'],
    /* ★ always：客户不该选它（2026-12-03）。
       它只有媒体库与分类标签，博客和企业站都要用；让客户勾选只会产生
       "装了企业站但没有媒体库"这种半残状态。always 的模块不出现在
       安装向导与模块管理的可选列表里（见 install.js / notInstalled）。 */
    always: true,
    probe: null,
    about: {
      what: '媒体库、分类与标签 —— 写内容要用的公共抽屉，博客与企业站共用',
      needs: '无（随核心一起装）',
      data: 'content.db 的 metas 表（分类/标签）、uploads/（图片与附件）',
    },
    menu: [
      { key: 'media', href: '/admin/media', label: '媒体库', icon: 'media', group: '内容', minRole: 'author' },
      {
        key: 'taxonomy', href: '/admin/cats', label: '分类与标签', icon: 'list', group: '内容', minRole: 'author',
        sub: [
          { href: '/admin/cats', label: '分类' },
          { href: '/admin/tags', label: '标签' },
        ],
      },
    ],
  },

  blog: {
    key: 'blog',
    name: '博客',
    requires: ['content'],             // ★ 原来是 ['core']：媒体库/分类标签属于内容内核
    probe: null,                       // 博客就是后台自己，永远在线
    about: {
      what: '文章、独立页面、评论、多语言、导入、主题与色系',
      needs: '一个域名（如 example.com）',
      data: 'content.db（文章/页面/评论）、themes/（版式与色系）',
    },
    menu: [
      {
        /* ★★ kinds: ['blog']（2026-12-07 老吕第 2 条）：
           这一项只在「博客」那套后台里出现。
           企业站租户（kind=corp）装了 blog 模块也不该在 `/admin` 看到「文章」——
           他要写的是茶品和专页，不是博客文章。两套菜单互不影响，靠这个字段。
           ★ 不写 kinds = 两边都显示（共用项：媒体库、分类标签、系统组）。 */
        key: 'posts', href: '/admin/posts', label: '文章', icon: 'post', group: '内容', minRole: 'author',
        kinds: ['blog'],
        sub: [
          { href: '/admin/posts', label: '所有文章' },
          { href: '/admin/posts/new', label: '写文章' },
        ],
      },
      /* ★★ 「页面」与「专页」是同一件事的两种叫法（2026-12-03）
         blog 的 page 与企业站的 doc 都往 contents 里写长文，入口不同、模板不同。
         两个都装时客户会问"我该在哪个里写"—— 用 hideWith 把 blog 那份藏掉，
         只留企业站的「专页」。企业站不装时它照常出现，博客客户不受影响。 */
      { key: 'pages', href: '/admin/pages', label: '页面', icon: 'page', group: '内容', minRole: 'author',
        hideWith: ['corp'], kinds: ['blog'] },
      /* ★ 「博客设置」只出现在**租户博主**的后台（2026-12-04）：
         改的是 `blogs` 表里自己那一行的 name/desc，不是平台 options。
         主站没有"这件事"（它的博客名就是站点名，在「设置」里），
         所以 `tenantOnly` 一挡，超管那边不会凭空多一个入口。
         ★ 为什么它必须存在：标题是浏览器标签页和页头里显示的那行字。
           没有这个页面，博主注册时随手填的名字就跟他一辈子 ——
           那不叫"完整独立的博客"，叫"临时占位"。 */
      { key: 'blogset', href: '/admin/blog', label: '博客设置', icon: 'settings', group: '内容', minRole: 'author', tenantOnly: true, kinds: ['blog'] },
      /* 会员与付费墙（2026-12-12，P2-2）
         ------------------------------------------------------------------
         ★ 不做 tenantOnly：单站模式的站**自己也要卖会员**（laolv.org、xuecha.org），
           它们的 blog_id 是 1、没有子域，加 tenantOnly 就等于"主站永远用不了"。
           多租户下页内按当前主机取 blogId（lib/admin-member.js 的 curBid），
           所以子域博主看到的只能是自己的名单。
         ★ minRole 给 author：能写文章的人才能给文章设价 —— 付费墙本来就是
           给博主变现的，卡在 editor 会让"写文章的人"和"定价的人"分成两个角色。 */
      { key: 'member', href: '/admin/member', label: '会员与付费墙', icon: 'member', group: '内容', minRole: 'author', kinds: ['blog'] },
      /* ★ 评论/导入/多语言都带 onlyWith: ['blog']（2026-12-03）：
         它们属于博客这条前台路线。纯企业站的客户没有评论区、不导 Wordpress、
         也不做内容翻译 —— 菜单里出现这三项，他就会点进去问"这是干什么的"。
         ★ 注意：这三项**写在 blog 模块里**，而 blog 装了才渲染，
           所以 onlyWith 在这里其实恒为真，是"冗余保险"。
           真正起作用的是 7.3 那套"企业站客户根本不装 blog"的模块组合。
           留着它的意义：将来若有别的模块复用同一份菜单定义，这层判断还在。 */
      { key: 'comments', href: '/admin/comments', label: '评论', icon: 'comment', group: '内容', badge: 'pendingComments', minRole: 'editor', onlyWith: ['blog'], kinds: ['blog'] },
      /* 邮件订阅（2026-12-12，P1-7）
         ------------------------------------------------------------------
         ★ 与「评论」「导入」同一档：博客那条前台路线上的东西，
           企业站客户没有订阅者名单，菜单里出现只会点进去问"这是干什么的"。
         ★ 没有配 SMTP 时这一页仍然在，但页面上会明说"没配发信参数所以不发信" ——
           比"菜单项消失"好：消失之后客户会以为这版程序没有订阅功能，
           跑去装插件；而在页面上看到"缺 SMTP_HOST"他就知道要找谁配。
           （这与邮件订阅的**前台按钮**不同：前台按钮点了必然失败，
             所以整个区块不出现；后台这一页是给管理员看的说明书。） */
      { key: 'subscribers', href: '/admin/subscribers', label: '邮件订阅', icon: 'mail', group: '内容', minRole: 'editor', onlyWith: ['blog'], kinds: ['blog'] },
      { key: 'import', href: '/admin/import', label: '导入', icon: 'upload', group: '内容', minRole: 'editor', onlyWith: ['blog'], kinds: ['blog'] },
      /* 主题与色系 / 多语言也是博客那套（2026-12-07）：
         ★ 企业站换主题在「企业站 → 主题」（/admin/corp/theme），五套 corp 主题；
           这里的 /admin/appearance 是**博客版式**（6 款 + corp* 变体），
           两件不同的事。企业站客户看见「主题与色系」会点进去发现六款博客版式，
           以为是给我换官网皮肤的，换完前台没变 —— 最容易变成"以为是 bug"。 */
      { key: 'appearance', href: '/admin/appearance', label: '主题与色系', icon: 'appearance', group: '外观', minRole: 'admin', kinds: ['blog'] },
      /* ★ 「多语言」已下线（2026-12-08 老吕：「博客、茶企等所有的翻译功能先都不要」）
         ------------------------------------------------------------------
         不是隐藏、不是按站关：整条删掉。理由与 db.js 的 I18N_ON 同源 ——
         菜单是五个服务共用的一份定义，做成 option 就得为每个站各算一遍，
         而"要不要翻译"是产品决定，不是某个客户的配置。
         ★ 页面本身还在（lib/admin-more.js 的 i18nPage），但 admin.js 里
           已改成 `D.i18nOn() ? 页面 : 跳回仪表盘`，地址能进也不会给出半开状态。
         ★ 要恢复：把这一行加回来 + db.js 的 I18N_ON 改 true，再重跑 gen-modules.js。
      */
    ],
  },

  bbs: {
    key: 'bbs',
    name: '论坛',
    requires: ['core'],
    probe: { url: 'http://bbssrv:3400/health', env: 'BBS_ORIGIN', label: '论坛服务' },
    about: {
      what: '板块、发帖、回复、私信、通知、举报、禁言',
      needs: '一个子域名（如 bbs.example.com）',
      data: '自己的 SQLite（bbs.db），与博客库完全分开',
    },
    menu: [
      {
        key: 'bbs', href: '/admin/bbs', label: '论坛', icon: 'bbs', group: '频道', badge: 'bbsPending', minRole: 'editor',
        sub: [
          { href: '/admin/bbs?tab=overview', label: '概览' },
          { href: '/admin/bbs?tab=cats', label: '板块管理' },
          { href: '/admin/bbs?tab=topics', label: '帖子管理' },
          { href: '/admin/bbs?tab=users', label: '论坛用户' },
          { href: '/admin/bbs?tab=reports', label: '举报', badge: 'bbsReports' },
          { href: '/admin/bbs?tab=review', label: '待审' },
          { href: '/admin/bbs?tab=bans', label: '禁言' },
          { href: '/admin/bbs?tab=settings', label: '论坛设置' },
        ],
      },
    ],
  },

  dir: {
    key: 'dir',
    name: '博客集',
    requires: ['blog'],                 // ★ 它的后台寄宿在博客后台里，没博客就没后台
    probe: { url: 'http://dirsrv:3611/health', env: 'DIR_ORIGIN', label: '博客集服务' },
    about: {
      what: '收录别人的博客：提交、自动审核、评级、维度分类、巡检下架',
      needs: '先装博客（后台寄宿在博客里），再给它一个子域名',
      data: 'dir.db（站点/维度/评级/审核队列）',
    },
    menu: [
      { key: 'dir', href: '/admin/dir', label: '博客集', icon: 'dir', group: '频道', badge: 'dirPending', minRole: 'editor' },
    ],
  },

  code: {
    key: 'code',
    name: '源码',
    requires: ['core'],
    probe: { url: 'http://codesrv:3600/health', env: 'CODE_ORIGIN', label: '源码服务' },
    about: {
      what: '产品列表、版本、下载地址、更新日志、下载计数',
      needs: '一个子域名（如 mycode.example.com）',
      data: 'products 配置 + 下载计数表',
    },
    menu: [
      { key: 'code', href: '/admin/code', label: '源码站', icon: 'code', group: '频道', minRole: 'admin' },
    ],
  },

  theme: {
    key: 'theme',
    name: '主题站',
    requires: ['dir'],                  // 三个域名一个服务，主题站复用博客集的卡片/详情/搜索
    probe: { url: 'http://dirsrv:3611/health', env: 'DIR_ORIGIN', label: '主题站服务' },
    about: {
      what: 'WordPress / Typecho 主题的上架、版本、截图、打包下载',
      needs: '先装博客集（同一个服务跑三个域名）',
      data: 'themes 表 + themes/ 打包产物',
    },
    menu: [
      { key: 'theme', href: '/admin/theme', label: '主题站', icon: 'theme', group: '频道', minRole: 'admin' },
    ],
  },

  stat: {
    key: 'stat',
    name: '统计',
    requires: ['core'],
    probe: { url: 'http://mini-stats:3100/health', env: 'STAT_ORIGIN', label: '统计服务' },
    about: {
      what: '访问统计（29 个报表）+ 管人管站（并到这个后台）',
      needs: '一个子域名（如 stat.example.com）；报表页是独立后台，不在这个菜单里',
      data: 'stats.db（站点/访问/事件）',
    },
    menu: [
      {
        key: 'platform', href: '/admin/platform', label: '统计管理', icon: 'shield', group: '频道', minRole: 'admin',
        sub: [
          { href: '/admin/platform?tab=users', label: '用户' },
          { href: '/admin/platform?tab=sites', label: '网站' },
          { href: '/admin/platform?tab=audit', label: '审计' },
          { href: '/admin/platform?tab=settings', label: '设置' },
        ],
      },
    ],
  },
  /**
   * 企业站功能包（2026-12-02）
   *
   * ★★ `defaultOff: true` —— 这是本模块与其它模块**唯一的不同**，也是最容易出事的地方：
   *    `resolveModules()` 在"没有显式声明"时是**默认全装**的。
   *    如果 corp 不带这个标记，七个站点后台会凭空多出一整列「企业站」菜单，
   *    而它们根本没有产品/案例数据 —— 菜单点进去是空列表，看起来像坏了。
   *    `resolveModules()` 里对 defaultOff 的处理见函数内注释。
   *
   * ★ 它是挂在 blog 之上的功能包，不是独立服务：同进程、同一个 content.db。
   */
  corp: {
    key: 'corp',
    name: '企业站',
    requires: ['content'],             // ★ 原来是 ['blog']：企业站不该被博客绑住（见 content 模块注释）
    defaultOff: true,
    about: {
      what: '产品、案例、招聘、留言收件箱、页面模板、首页区块 —— 把内容库变成企业官网',
      needs: '一个域名 + 企业信息（名称/电话/地址）',
      data: '复用 content.db 的 contents（type=product/case/job）；新增 corp_forms、corp_messages 两张表',
    },
    /* ★★★ 菜单按「客户想改什么」分四组，不按技术对象分（2026-12-02 重规划）
       ------------------------------------------------------------------
       老吕：「企业后台管理要从新规划，要方便管理。参考竞品的后台管理，把功能分类；
               结合我们前台，把功能管理菜单做成清晰易用。」
       原来是一行菜单 + 页内 10 个横向页签平铺（产品/案例/招聘/下载/专页/留言/
       网站设置/首页区块/表单/主题）：客户要在一条滚动条里找，而且"改首页那句话"
       藏在「网站设置」的 45 个字段中间。
       现在：侧栏直接展开四组（内容 / 网站 / 消息 / 设置），一个功能一个地址，
       地址栏能看出自己在哪，前台每个栏目都能在后台找到同名的入口。
       ★ href 一律用真实路径，不用 `?tab=` —— 侧栏高亮是拿 pathname 比的，
         用 query 的话每项都"不高亮"，等于没有定位。旧的 `?tab=` 仍然可用（见 admin-corp.js）。 */
    menu: [
      /* ★★★ 企业后台菜单重做（2026-12-08 老吕：「企业后台管理分类、布局要重新做，
         要更简单更容易找」）
         ------------------------------------------------------------------
         上一版是**一个「企业站」+ 18 个子页**，子页里再分 6 组。
         后果是三层嵌套：侧栏 → 企业站 → 内容/网站/消息/商店/扩展/设置 → 具体页。
         客户想改首页那句话，要先点开「企业站」、再在 18 行里找「首页」，
         而且侧栏高亮只亮在「企业站」那一行 —— 他一会儿就不知道自己站在哪。

         现在：**一层**。子页全部提拔成侧栏一级项，按"客户想改什么"分四组，
         组名与前台栏目同名（内容/网站/消息/商店），点一下就到位、高亮就在那一行。
         ★ 只保留一个 sub（商店那五项）：它们是同一件事的五个侧面，
           平铺会把侧栏撑到 20 行，反而更难找 —— "简单"不是"行数少"，
           是"一件事一个地方"。

         ★ href 一律真实路径，不用 `?tab=`：侧栏高亮是拿 pathname 比的，
           用 query 的话每项都"不高亮"，等于没有定位。
           旧的 `?tab=` 仍然可用（见 admin-corp.js），老书签不会断。

         ★ 组名为什么用「网站」不用「设置」：侧栏最下面已经有一个「系统」组，
           里面还有一项叫「设置」。两个"设置"并排，客户每次都要试一次才知道
           哪个管官网。 */
      { key: 'corp', href: '/admin/corp', label: '概览', icon: 'dash', group: '内容', minRole: 'editor', kinds: ['corp'], platformHide: true },
      { key: 'corpProducts', href: '/admin/corp/products', label: '茶品', icon: 'post', group: '内容', minRole: 'editor', kinds: ['corp'], platformHide: true },
      { key: 'corpCases', href: '/admin/corp/cases', label: '案例', icon: 'list', group: '内容', minRole: 'editor', kinds: ['corp'], platformHide: true },
      { key: 'corpDocs', href: '/admin/corp/docs', label: '专页', icon: 'page', group: '内容', minRole: 'editor', kinds: ['corp'], platformHide: true },
      { key: 'corpMore', href: '/admin/corp/more', label: '招聘与资料', icon: 'download', group: '内容', minRole: 'editor', kinds: ['corp'], platformHide: true },

      { key: 'corpHome', href: '/admin/corp/home', label: '首页', icon: 'view', group: '外观', minRole: 'editor', kinds: ['corp'], platformHide: true },
      { key: 'corpNav', href: '/admin/corp/nav', label: '导航与栏目', icon: 'dir', group: '外观', minRole: 'editor', kinds: ['corp'], platformHide: true },
      { key: 'corpTheme', href: '/admin/corp/theme', label: '主题', icon: 'theme', group: '外观', minRole: 'editor', kinds: ['corp'], platformHide: true },

      /* ★ 留言/表单归「内容」不归「门店」（2026-12-08）
         ------------------------------------------------------------------
         它们本来就该跟文章、页面待在一起：本质都是"站上来了新东西，你看一眼"。
         原来放在「门店」组里，导致「门店」组变成 门店/表单/商店/留言 四行，
         组名叫门店、里面三行跟门店没关系，客户在组里找东西要一个个试。 */

      { key: 'corpMessages', href: '/admin/corp/messages', label: '留言', icon: 'comment', group: '内容', badge: 'corpUnread', minRole: 'editor', kinds: ['corp'], platformHide: true },
      { key: 'corpForms', href: '/admin/corp/forms', label: '表单', icon: 'upload', group: '内容', minRole: 'editor', kinds: ['corp'], platformHide: true },

      /* ★★★ 改名「商城」，与 core 的「门店」拉开（2026-12-08）
         ------------------------------------------------------------------
         原来这一项叫「商店」，紧挨着 core 那条叫「门店」的 —— 两个词差一个字，
         都是两字，都在「门店」组里并排，客户看到的是：
             ［门店］ ［商店］
         点进去才知道：左边管台位、预约、台单（人来店里喝茶），
                       右边管库存、订单、优惠券、支付（货从仓库发走）。
         一个到店、一个发货，是两码事，名字必须能区分开。
         ★ 为什么右边叫「商城」而不是左边叫「到店」：老吕的客户是茶企，
           "商城"是他们嘴里的话（"我那个商城"），"到店"是我们发明的词。 */
      { key: 'corpShop', href: '/admin/corp/shop', label: '商城', icon: 'view', group: '门店', minRole: 'editor', kinds: ['corp'], platformHide: true,
        sub: [
          { href: '/admin/corp/shop', label: '商城设置', exact: true },
          { href: '/admin/corp/stock', label: '库存' },
          { href: '/admin/corp/orders', label: '订单' },
          { href: '/admin/corp/coupons', label: '优惠券' },
          { href: '/admin/corp/pay', label: '支付方式' },
        ] },

      { key: 'corpSettings', href: '/admin/corp/settings', label: '基本信息', icon: 'settings', group: '系统', minRole: 'editor', kinds: ['corp'], platformHide: true },
      { key: 'corpContact', href: '/admin/corp/contact', label: '联系方式与地图', icon: 'globe', group: '系统', minRole: 'editor', kinds: ['corp'], platformHide: true },
      { key: 'corpSeo', href: '/admin/corp/seo', label: '搜索与分享', icon: 'code', group: '系统', minRole: 'editor', kinds: ['corp'], platformHide: true },
      { key: 'corpPlugin', href: '/admin/corp/plugin', label: '插件', icon: 'plug', group: '系统', minRole: 'editor', kinds: ['corp'], platformHide: true },
    ],
  },

};

const ORDER = Object.keys(MODULES);

/* ── 内核版本（G2 的唯一真源，2026-12-11）────────────────────────────────
   全站升级计划 G2：「四款各打印 laolvcore 版本，四个版本号相同」。
   ★ 为什么版本号放在这里而不是四份 package.json：
     四个壳**不是四套代码**，是同一份内核（blogsrv）+ 四份 site.config.js。
     版本号写四份就会出现"改了三个、漏了一个"，那正是这轮要消灭的分叉。
     放一份、由 shared/gen-modules.js 复制到每个程序目录 —— 复制出来的文件
     头部带 hash，谁偷偷改过一眼能看出来（gate 也在查这个 hash）。
   ★ 升版本的时机：只在内核接口（模块表 / 菜单表 / ROUTE_OWNER / 数据库迁移）
     有不兼容变化时才动它。改文案、加一个菜单项不算。 */
const VERSION = '1.0.0';

const ROLES = {
  admin: { key: 'admin', name: '超级管理员', rank: 40 },
  editor: { key: 'editor', name: '编辑', rank: 30 },
  author: { key: 'author', name: '作者', rank: 20 },
  viewer: { key: 'viewer', name: '只读', rank: 10 },
};
const ROLE_KEYS = ['admin', 'editor', 'author', 'viewer'];

function resolveModules(o) {
  const opt = o || {};
  const all = ORDER.slice();
  let declared = null;
  let source = 'all';

  if (Array.isArray(opt.configured) && opt.configured.length) {
    declared = opt.configured.slice();
    source = 'config';
  } else if (typeof opt.env === 'string' && opt.env.trim()) {
    declared = opt.env.split(',').map(x => x.trim()).filter(Boolean);
    source = 'env';
  }

  if (!declared) {
    /* ★★ 没有显式声明时：装「除 defaultOff 以外」的全部（2026-12-02）。
       原来这里无条件返回 all —— 加了企业站之后，七个博客站的后台会凭空
       多出一列「企业站」菜单，点进去是空列表，看起来像坏了。
       defaultOff 的模块必须显式写进 site.config.js 或 options.admin.modules 才装。 */
    const auto = all.filter(k => !(MODULES[k] && MODULES[k].defaultOff));
    return { installed: auto, declared: auto, added: [], unknown: [], source };
  }

  const unknown = declared.filter(k => !MODULES[k]);
  const set = new Set(declared.filter(k => MODULES[k]));
  /* ★ 原来只写死 set.add('core')（2026-12-03）。现在有 content 也是 always，
     写死一个就会漏 —— 客户声明 modules=corp，content 不进来，媒体库就没了。
     ⇒ 一律按 always 标记加，新增恒装模块时不用再改这一行。 */
  for (const k of ORDER) if (MODULES[k] && MODULES[k].always) set.add(k);

  const added = [];
  let grew = true;
  while (grew) {
    grew = false;
    for (const k of Array.from(set)) {
      for (const dep of (MODULES[k].requires || [])) {
        if (!set.has(dep)) { set.add(dep); added.push(dep); grew = true; }
      }
    }
  }

  const installed = all.filter(k => set.has(k));
  return { installed, declared: declared.slice(), added, unknown, source };
}

/**
 * 生成侧栏菜单。
 *
 * @param {{installed:string[], status:object, role:string, force?:string[], inUse?:string[]}} o
 *   `force` = 客户在「模块管理」里强制显示的菜单 key（覆盖 hideWith）。
 *   `inUse` = **正在被使用的**菜单 key —— 命中 hideWith 也不隐藏（见下方 ★★★）。
 *
 * ★★ `onlyWith` / `hideWith`（2026-12-03 新增）
 * ----------------------------------------------------------------------------
 * 老吕：「用户只有企业站，就只显示企业后台和用户等公用管理。」
 *
 * 光靠"模块装不装"做不到 —— 因为有些菜单属于 A 模块，但只有装了 B 才该出现：
 *   · 评论：属于 blog，但纯企业站客户不该看到（他没有任何评论区）
 *   · 多语言：属于 blog，企业站客户看到会觉得"跟我无关"
 *   · 页面：属于 blog，但装了企业站就有「专页」，两个入口是同一件事
 *
 * 两个字段的分工（不要混用）：
 *   onlyWith: ['blog']  列出的模块**任一**在装才显示（正向必要条件）
 *   hideWith: ['corp']  列出的模块**任一**在装就隐藏（互斥，用于"同一件事两个入口"）
 *
 * ★★★ **hideWith 绝不能对"已经在用"的项生效。**
 *   2026-12-03 线上实测踩到：laolv.org 是全装站（modules 里有 corp），
 *   于是主站的「页面」被藏了 —— 而它上面有 **4 个已发布的页面**，
 *   客户第二天上班会发现一个天天用的菜单不见了。这不是"优化"，是**拿走功能**。
 *   ⇒ `inUse` 里的 key 一律不隐藏。调用方按"这一项管辖的内容有没有数据"来算
 *     （见 admin.js 的 menu()：type='page' 有记录就算在用）。
 *   原则：**我们猜客户不需要，但客户已经在用 —— 那就不要动。**
 */
/**
 * 某个模块文件在本机是否存在（onlyIf 的判据，见 menuFor 里的长注释）
 * ----------------------------------------------------------------------------
 * 不 require、只 resolve：菜单渲染可能在每次后台请求里跑一遍，
 * 执行模块顶层代码（可能开库、可能起定时器）是不能接受的副作用。
 * ★ 传进来的名字不带 .js：写 'store-admin' 而不是 './store-admin.js'，
 *   路径拼接在这里统一做 —— 菜单定义里出现相对路径，一是 JSON 不友好，
 *   二是五个服务的 __dirname 各不相同，写死相对路径必然有一处错。
 */
function canResolve(name) {
  try {
    require.resolve('./' + String(name).replace(/\.js$/, ''));
    return true;
  } catch (e) { return false; }
}

function menuFor(o) {
  const opt = o || {};
  const installed = new Set(opt.installed || ORDER);
  const status = opt.status || {};
  const roleRank = (ROLES[opt.role] || ROLES.viewer).rank;
  const force = new Set(opt.force || []);
  const inUse = new Set(opt.inUse || []);
  /* ★ grant：显式授予的 key，**忽略 minRole 门槛**（2026-12-04）
     用途只有一个：租户博主的后台（见 server.js 的 adminScope）。
     「评论」的 minRole 是 editor —— 那是**平台**的语义（评论审核是编辑的活）。
     可博主自己博客下的评论不归平台编辑管，他必须能处理。
     ★ 为什么不做成把 minRole 改成 author：那会顺带把主站「作者」角色
       放进评论台，平台侧的权限口径就变了。只给这一档开，别处不动。 */
  const grant = new Set(opt.grant || []);
  /* tenantOnly：只在"当前是某个租户子域"时出现（2026-12-04）。
     用途是「博客设置」——它改的是 blogs 表里自己那一行，
     主站没有这件事，不该在超管菜单里多一个点了会 404 的项。 */
  const tenant = !!opt.tenant;
  /* platformOnly：只在"多租户站的**主站**"出现（2026-12-05）。
     用途是「博客」平台列表 —— 那是"管这一站下面所有博客"的地方，
     子域里没有这件事（子域管自己就够了），单博客站更没有。
     ★ 与 tenantOnly 正好互补：一个只在平台出现，一个只在租户出现。
       两个都不写 = 两边都出现（绝大多数菜单项属于这一类）。 */
  const platform = !!opt.platform;
  /* ★★★ platformHide：在"多租户主站"上**不出现**（2026-12-09 老吕）
     ------------------------------------------------------------------
     老吕：「chake.org/admin 这里面的企业站管理，应该是企业站**全局**管理后台，
            不应该是单个企业站管理。」

     为什么需要这个字段，而不是复用现有的 `kinds` 分流：
       主站的 `BH.current()` 是 null（裸域）→ kind = '' → 下面的 kinds 分流
       `if (kind && ...)` **不生效**。于是 corp 的 18 项单站菜单 + 门店 +
       商城，整套漏进平台后台，点进去改的是主站 id=1 的数据 ——
       平台超管以为自己看到的是"所有企业站"，其实是"主站自己那一份空壳"。

     ★ 与 tenantOnly 的区别（这两个容易混）：
       tenantOnly：**只在租户出现**。单博客站（laolv.org，platform=false）也拿不到，
                   但 laolv.org 是"博客+企业站左右切换"的单站，它**需要**企业站菜单。
       platformHide：**只在多租户主站消失**。laolv.org 的 platform 是 false，
                   所以它不受影响 —— 这正是我们要的边界。
     ★ 与 platformOnly 正好一对：那个是"只在主站出现"（博客/企业站列表），
       这个是"只在主站消失"（所有单站功能页）。 */
  const platformHide = platform;
  /* ★★★ kind：站点形态（'blog' | 'corp' | ''）（2026-12-07 老吕第 2 条）
     ------------------------------------------------------------------
     老吕：「博客和企业站的管理后台，都在左侧栏，做成左右切换。」
     原来 admin.js 一直在传 `kind`，但**这里从来没读过它** ——
     于是企业站租户的侧栏里，「文章」「评论」「博客设置」「导入」「主题与色系」
     和「企业站」「门店」混在一起，两套后台搅成一锅。
     （又一类"传了参数没人读"，与 `requires` vs `onlyWith` 同源。）

     ★ 只认显式写了 `kinds` 的菜单项：没写 = 两边都显示。
       共用项（媒体库、分类标签、用户、系统组）不加 kinds，
       否则每加一个共用项就要回来补一次，迟早漏。
     ★ kind 为空（脚本 / 单测 / 单博客站）时**不分流**，
       等价于改造前的行为 —— 绝不因为"取不到形态"就把菜单砍掉一半。 */
  const kind = String(opt.kind || '').trim().toLowerCase();
  const hidden = [];                       // 被 hideWith 压掉的项，回传给调用方展示

  const items = [];
  for (const key of ORDER) {
    if (!installed.has(key)) continue;
    const mod = MODULES[key];
    for (const m of (mod.menu || [])) {
      if (!m.href) { if (m.group) items.push({ head: m.group, module: key }); continue; }
      if (m.tenantOnly && !tenant) continue;
      if (m.platformOnly && !platform) continue;
      /* platformHide：多租户主站上不出现（见上方 platformHide 的长注释）。
         ★ 放在 kinds 分流**之前**：主站 kind 是空串，那条分流对它无效，
           只有这一行能挡住单站菜单漏进平台后台。 */
      if (m.platformHide && platformHide) continue;
      /* kind 分流：只有显式写了 kinds 的项才受约束（见上面 kind 的注释） */
      if (kind && Array.isArray(m.kinds) && m.kinds.length && m.kinds.indexOf(kind) < 0) continue;
      if (!grant.has(m.key) && m.minRole && (ROLES[m.minRole] || ROLES.admin).rank > roleRank) continue;

      /* ★★★ onlyIf：这一项**依赖某个本机文件真的存在**（2026-12-08）
         ------------------------------------------------------------------
         为什么需要它：`core` 里有一项「门店」（台位/预约/台单/会员），
         它的页面由 `lib/store-admin.js` 渲染。而 **store-admin.js 只在 43
         那台机器上有，101（后月）从来没有这个文件**。
         后果：两份 modules.js 一模一样，101 的侧栏却会多出一个「门店」，
         点进去 route() 认得出 `/admin/shop`、page() 却 require 不到模块 →
         空页/500。这正是老吕说的"后台链接前台访问不了，好多 404"。

         ★ 为什么不是给 101 单独留一份改过的 modules.js：那两份就分叉了。
           下次谁跑一次 `gen-modules.js`，101 会被覆盖回"带门店"的版本，
           404 原样复发，而且**没有任何报错**。这类"改在正确的地方、
           却被另一个流程覆盖回去"的坑，这项目已经踩过（见 RULES-1）。

         ★ 判据是「模块文件能否被解析」而不是「require 它」：
           require 会执行模块顶层代码（可能连数据库），菜单渲染不该有副作用。
           `require.resolve` 只查文件在不在，够用且零副作用。
         ★ 写字符串（模块名，不含 .js / 路径）：JSON 友好，脚本生成时不会被吞。 */
      if (m.onlyIf && !canResolve(m.onlyIf)) continue;

      /* onlyWith：列出的模块任一在装才出现 */
      if (Array.isArray(m.onlyWith) && m.onlyWith.length) {
        if (!m.onlyWith.some(k => installed.has(k))) continue;
      }
      /* hideWith：列出的模块任一在装就隐藏 —— 除非客户强制显示，或它在被使用 */
      if (Array.isArray(m.hideWith) && m.hideWith.length) {
        const hit = m.hideWith.filter(k => installed.has(k));
        if (hit.length && !force.has(m.key) && !inUse.has(m.key)) {
          hidden.push({ key: m.key, label: m.label, href: m.href, by: hit });
          continue;
        }
      }
      items.push({ ...m, module: key, down: status[key] === 'down' });
    }
  }

  const heads = items.filter(x => !x.group);
  const byGroup = new Map();
  for (const x of items) {
    if (!x.group) continue;
    if (!byGroup.has(x.group)) byGroup.set(x.group, []);
    byGroup.get(x.group).push(x);
  }

  const out = heads.slice();
  const seen = new Set();
  const pushGroup = (g) => {
    out.push({ head: g });
    for (const x of byGroup.get(g)) out.push(x);
    seen.add(g);
  };
  for (const g of GROUPS) if (byGroup.has(g)) pushGroup(g);
  for (const g of byGroup.keys()) if (!seen.has(g)) pushGroup(g);
  /* ★ 被 hideWith 压掉的项挂成数组属性，不改返回类型（2026-12-03）：
     调用点（admin.js 的 menu()）拿到的是数组并直接 .map()，
     改成 {items, hidden} 会连带改渲染层。数组上挂属性既向后兼容又能传出来。
     模块管理页用 out.hidden 列出"因装了 X 而隐藏"的项，客户可一键强制显示。 */
  out.hidden = hidden;
  return out;
}

function notInstalled(installed) {
  const set = new Set(installed || []);
  return ORDER.filter(k => !MODULES[k].always && !set.has(k)).map(k => MODULES[k]);
}

module.exports = {
  VERSION,
  MODULES, ORDER, GROUPS, ROLES, ROLE_KEYS,
  resolveModules, menuFor, notInstalled,
};

/* ★ 命令行直接打版本：`node lib/modules.js --version`。
   G2 的验收动作就是"四款各打印一次版本号"，没有这条就只能靠 require —— 
   而 require 在 shell 里要写成一行 node -e，验收脚本里很难看得清。 */
if (require.main === module && process.argv.includes('--version')) {
  process.stdout.write(VERSION + '\n');
}

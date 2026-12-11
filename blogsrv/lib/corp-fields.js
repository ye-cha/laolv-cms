'use strict';
/* ============================================================================
   企业站 · 可配置字段真源（2026-12-02）
   ----------------------------------------------------------------------------
   老吕：「这些企业站是给客户用的，用户要在后台添加网站内容，要方便快速，
           做成博客系统一样的，非常容易管理，所有内容都可以设置。」

   ★ 为什么要有这张表
     前台五个主题一共读四十多个 `corp.*` 选项（首屏三段小标、四格优势、
     工艺配图、案例导语、留言区文案、栏目名…），但后台只暴露了其中 20 个，
     而且平铺在一张卡里。结果就是：客户改不了首页任何一句话，
     只能找我们改代码 —— 那不叫"给客户用的网站"。

   ★ 结构
     GROUPS[] → 每组一张卡；fields[] → 一个输入框。
     后台按这张表**生成表单**，前台仍用 `o(key)` 读 options。
     加一个可配置项 = 这里加一行，不用碰后台模板。

   ★ 字段类型 t
     text | textarea | html（允许 <br> <span>）| image | num | switch | lines
     · image  ：输入框 + 「上传」按钮（走 /admin-api/upload），也允许直接粘地址
     · switch ：开 / 关（存 '1' / ''）
     · lines  ：一行一条的纯文本，视图自己按行拆

   ★ ph 是**留空时前台会显示什么**，不是输入提示。客户看到它就知道
     "我不填也好看"，这比写十条说明有用。
   ========================================================================== */

const GROUPS = [
  /* ── 1. 基本信息 ─────────────────────────────────────────────────────── */
  {
    key: 'basic', name: '基本信息', desc: '页头、页脚、浏览器标题里出现的那些字。改了立刻生效。',
    fields: [
      /* ★ placeholder 不许是后月的真实资料（2026-12-07 老吕第 3 条）：
         占位符会原样显示在输入框里，客户截图问我"这是什么意思"的时候，
         答案不该是另一家公司。这里改成中性示例：某某茶业。 */
      { k: 'brand', label: '公司简称', t: 'text', ph: '某某茶业', hint: '页头就是这几个字（文字 logo）、页脚、分享卡片标题都用它；不填则用站点名' },
      { k: 'brand_en', label: '西文名', t: 'text', ph: 'MOUCHA', hint: '页头 logo 右侧的小字；可以留空' },
      { k: 'company', label: '公司全称', t: 'text', ph: '某某茶业有限公司', hint: '页脚版权行、结构化数据里的公司名' },
      { k: 'slogan', label: '一句话定位', t: 'text', ph: '知后味，岁月香', hint: '首页标题、分享卡片都会用' },
      { k: 'since', label: '起始年份', t: 'text', ph: '2015', hint: '页脚「©2009–2026」里的起始年' },
      { k: 'icp', label: '备案号', t: 'text', ph: '滇ICP备12004999号-1', hint: '页脚最下面一行；没有就留空' },
      { k: 'about_short', label: '页脚一句话', t: 'text', ph: '一句话说清你做什么茶、给谁喝。', hint: '页脚左侧那段小字；留空则不显示' },
    ],
  },

  /* ── 2. 首页内容 ─────────────────────────────────────────────────────── */
  {
    key: 'home', name: '首页内容', desc: '第一屏到最下面每一段文字。留空就用括号里的默认文案，不会变成空白。',
    fields: [
      /* ★ 这两项的措辞按 2026-12-02 的教训重写：
         客户最容易犯的错是把**白底商品图**传进「去背景」那一项，
         结果首屏又是一块白方块。所以这里不写"建议"，直接写清"什么样的图不行"。 */
      { k: 'hero_img', label: '首屏整屏背景图', t: 'image', ph: '',
        hint: '★ 要横向场景照（茶山、茶席、厂房实拍，2000×1200 以上）。'
          + '白底商品图不行——整屏铺满会是一张放大的白块。留空则不显示背景。' },
      { k: 'hero_pic', label: '首屏产品图（透明底 / 可选）', t: 'image', ph: '',
        hint: '只收「背景已经透明」的 png / webp（不是白底！）。'
          + '留空就用主题自带的印章茶饼（纯图形，不会糊）。别传白底商品图——会和米色版面打架。' },
      /* ★ 图和链接必须对得上（2026-12-02）：只换图不换产品，会出现
         "看到的是 A，点进去是 B" —— 客户不会发现，访客会。 */
      { k: 'hero_pic_slug', label: '首屏产品（别名）', t: 'text', ph: '',
        hint: '上面那张图是哪个产品，填它的「别名」（在产品的编辑页顶部能看到，如 lan-lan）。留空 = 第一个产品。★ 必须与图一致' },
      { k: 'hero_tag_l', label: '首屏小标 · 左', t: 'text', ph: '产地', hint: '首屏最上面那三个小标签；留空则不显示' },
      { k: 'hero_tag_b', label: '首屏小标 · 中', t: 'text', ph: '始于 2015', hint: '' },
      { k: 'hero_tag_r', label: '首屏小标 · 右', t: 'text', ph: '自有初制所六座', hint: '' },
      { k: 'hero_title', label: '首屏主标题', t: 'html', ph: '把一座山头，<br>做成你能<span>天天喝</span>的口粮', hint: '可以用 <br> 换行、<span> 上色' },
      { k: 'hero_title_plain', label: '首屏主标题（纯文本）', t: 'text', ph: '', hint: '深色/杂志主题用不了 HTML 时用这一条；留空则自动去掉上一行的标记' },
      { k: 'hero_desc', label: '首屏副标题', t: 'textarea', rows: 3, ph: '不追名山，只做喝得住的口粮茶。', hint: '主标题下面那一两行' },
      { k: 'hero_p_name', label: '首屏浮片 · 茶名', t: 'text', ph: '易武正山 · 生饼', hint: '首屏右下角那张小卡片' },
      { k: 'hero_p_area', label: '首屏浮片 · 产区', t: 'text', ph: '易武', hint: '' },
      { k: 'hero_p_year', label: '首屏浮片 · 年份', t: 'text', ph: '2026 春', hint: '' },
      { k: 'hero_p_craft', label: '首屏浮片 · 工艺', t: 'text', ph: '石磨压制', hint: '' },
      { k: 'hero_p_note', label: '首屏浮片 · 备注', t: 'text', ph: '古树春料', hint: '' },

      { k: 'stats', label: '数据条（四个数字）', t: 'lines', rows: 5, ph: '2015 | 第一款众筹古树普洱\n15 | 款众筹茶\n4 | 大茶类：生熟红白\n50+ | 众筹股东', hint: '一行一个，格式「数字 | 说明」。最多显示四个' },

      { k: 'block_products_desc', label: '茶品区 · 说明', t: 'textarea', rows: 2, ph: '按山头分，按年份排。每一款都标清楚是哪片林子、哪一天采的。', hint: '茶品列表上方那句' },
      { k: 'block_products_n', label: '茶品区 · 显示几款', t: 'num', ph: '4', hint: '首页最多排几个产品卡（4 或 8 最整齐）' },

      { k: 'advantage_title', label: '优势区 · 标题', t: 'text', ph: '为什么是森林茶', hint: '' },
      {
        k: 'advantage', label: '优势四格', t: 'lines', rows: 6,
        ph: 'pin | 山头直采 | 六座初制所直接对茶农收鲜叶，不经二道贩子。\nfactory | 自有初制所 | 杀青、揉捻、晒青全程自己盯。\nclock | 做熟做透 | 新茶放够时间再卖。\ncode | 一饼一码 | 扫码能查到山头、采摘日、炒制人。',
        hint: '一行一格，格式「图标 | 标题 | 说明」。图标可选 pin / factory / clock / code，留空用第一枚；说明可省',
      },
      { k: 'adv_1', label: '优势一（三格版）', t: 'textarea', rows: 3, ph: '生态包括森林覆盖率、水、土壤三个维度。古茶园里不使用农药、化肥、催化剂。', hint: '杂志式 / 红色主题用的大段文字' },
      { k: 'adv_2', label: '优势二（三格版）', t: 'textarea', rows: 3, ph: '去掉湿寒靠的是工艺：杀熟杀透，新生茶也不湿寒，新茶就能喝、可以多喝。', hint: '' },
      { k: 'adv_3', label: '优势三（三格版）', t: 'textarea', rows: 3, ph: '鲜叶都是自己亲自守采的，当天夜里手工炒制。', hint: '' },

      { k: 'craft_title', label: '工艺区 · 标题', t: 'text', ph: '一片叶子到一饼茶', hint: '' },
      { k: 'craft_pic', label: '工艺区 · 配图', t: 'image', ph: '', hint: '竖图或方图；留空则只排文字步骤' },
      {
        k: 'craft', label: '工艺步骤', t: 'lines', rows: 6,
        ph: '采：只采春秋两季 | 春茶在清明前后，秋茶在白露之后。夏茶不采。\n炒：锅温看得见 | 铁锅烧到约 200 度下叶，一锅四到五斤。\n晒：靠太阳 | 摊在竹席上，日光萎凋四到六小时。\n压：石磨 357 克 | 松紧适中，撬得开、醒得快。',
        hint: '一行一步，格式「标题 | 说明」。最多显示六步',
      },
      { k: 'about_p1', label: '关于区 · 第一段', t: 'textarea', rows: 4, ph: '', hint: '森林茶主题关于区的正文段落' },
      { k: 'about_p2', label: '关于区 · 第二段', t: 'textarea', rows: 4, ph: '', hint: '' },
      {
        k: 'facts', label: '关于区 · 数据（四行）', t: 'lines', rows: 6,
        ph: '6 座 | 分布于易武、布朗、景迈、临沧、勐宋、倚邦\n412 吨 | 十六年累计出库毛茶\n1,200 户 | 长期合作的茶农\nSC 认证 | 食品生产许可，每批附第三方检测',
        hint: '一行一条，格式「大数字 | 说明」。显示在关于区右侧',
      },

      { k: 'case_title', label: '案例区 · 标题', t: 'text', ph: '合作案例', hint: '' },
      { k: 'case_desc', label: '案例区 · 说明', t: 'textarea', rows: 2, ph: '茶空间、企业礼、连锁茶饮。同样的毛茶，三种用法。', hint: '' },
      { k: 'case_lead', label: '案例页 · 导语', t: 'textarea', rows: 2, ph: '', hint: '案例列表页顶部那段话' },

      { k: 'about_title', label: '关于区 · 标题', t: 'html', ph: '我们不是茶商，<br>是替你把山头盯住的人', hint: '可以用 <br> 换行' },
      { k: 'about_long', label: '关于区 · 正文', t: 'textarea', rows: 5, ph: '', hint: '两三段就够；太长会盖掉下面的资讯区' },
      { k: 'about_quote', label: '关于区 · 引用语', t: 'textarea', rows: 2, ph: '"茶这东西，讲不出来的时候，就只能靠喝。所以我们把力气都花在杯子里。"', hint: '' },
      { k: 'quote_text', label: '整段引用 · 正文', t: 'textarea', rows: 3, ph: '', hint: '杂志式主题里那句大字；留空不显示' },
      { k: 'quote_by', label: '整段引用 · 署名', t: 'text', ph: '', hint: '' },
      { k: 'manifesto', label: '宣言（深色主题）', t: 'textarea', rows: 3, ph: '', hint: '深色主题首屏下方那句大字；其他主题不用' },

      { k: 'news_title', label: '资讯区 · 标题', t: 'text', ph: '茶事', hint: '' },
      { k: 'news_desc', label: '资讯区 · 说明', t: 'textarea', rows: 2, ph: '山头的变化、工艺的争论、还有我们自己没想明白的问题。', hint: '' },

      { k: 'cta_title', label: '留言区 · 标题', t: 'text', ph: '要样品，或者聊聊合作', hint: '首页最下面那一块' },
      { k: 'cta_desc', label: '留言区 · 说明', t: 'textarea', rows: 3, ph: '留个电话，我们寄 20 克样品（运费我们出）。批发、定制、贴牌都能谈。', hint: '' },
      { k: 'form_hint', label: '表单下方提示', t: 'text', ph: '', hint: '例如「我们不会把你的电话给别人」' },
    ],
  },
  /* ★ 招聘与专页各拆出一个单字段组（2026-12-02 后台重规划）
     这两项原来混在「首页内容」的 45 个字段里，而它们**不属于首页**：
     job_how 在 /job/ 列表页顶部，doc_foot 在专页长文末尾。
     客户的动线是"我要改招聘说明 → 点招聘"，不是"去首页那 45 项里翻"。
     拆组之后，后台的「招聘与资料」「专页」两页各自能改到自己那句。 */
  {
    key: 'job', name: '招聘页', desc: '招聘列表页顶部的说明文字。',
    fields: [
      { k: 'job_how', label: '招聘页 · 说明', t: 'textarea', rows: 3, ph: '',
        hint: '招聘列表页顶部那段；留空显示默认那句' },
    ],
  },
  {
    key: 'doc', name: '专页', desc: '专页（品牌故事、资质这类长文）页脚的一句。',
    fields: [
      { k: 'doc_foot', label: '专页 · 底部提示', t: 'text', ph: '还有别的想问？直接留言，我们看完了就回。',
        hint: '品牌故事这类长文页的末尾' },
    ],
  },

  /* ── 3. 联系方式 ─────────────────────────────────────────────────────── */
  {
    key: 'contact', name: '联系方式', desc: '页头、页脚、留言区、联系页都从这里取。',
    fields: [
      { k: 'tel', label: '联系电话', t: 'text', ph: '0691-5510888', hint: '页头那一串；手机上点一下就能拨号' },
      { k: 'mail', label: '邮箱', t: 'text', ph: '', hint: '留空则不显示' },
      { k: 'wechat', label: '微信号', t: 'text', ph: '', hint: '页脚与客服浮窗会显示' },
      { k: 'qrcode', label: '微信二维码', t: 'image', ph: '', hint: '客服浮窗里点开二维码用；留空则不显示二维码' },
      { k: 'hours', label: '营业时间 · 第一行', t: 'text', ph: '周一至周六', hint: '' },
      { k: 'hours2', label: '营业时间 · 第二行', t: 'text', ph: '9:00 – 18:00', hint: '' },
      { k: 'addr', label: '地址（短）', t: 'text', ph: '某某县某某路 1 号', hint: '页脚用，一行放得下' },
      { k: 'addr_full', label: '地址（完整）', t: 'text', ph: '某某省某某市某某区某某路 1 号', hint: '联系页与地图卡用；也是「复制地址」复制的内容' },
      { k: 'addr2', label: '第二地址 / 门店', t: 'text', ph: '', hint: '有分店就填，可留空' },
    ],
  },

  /* ── 4. 位置与地图 ───────────────────────────────────────────────────── */
  {
    key: 'loc', name: '位置与地图', desc: '填了纬经度，联系页就会出现地图卡和「一键导航」。',
    fields: [
      { k: 'lat', label: '纬度', t: 'text', ph: '21.961404', hint: '★ 用高德/腾讯地图取点（GCJ-02），别用 GPS 原始坐标，差 100–700 米' },
      { k: 'lng', label: '经度', t: 'text', ph: '100.443327', hint: '' },
      { k: 'zoom', label: '缩放级别', t: 'num', ph: '16', hint: '15 大约一个街区，17 能看到门牌。留空用 16' },
      { k: 'map_name', label: '地图上的地点名', t: 'text', ph: '', hint: '留空用公司简称' },
    ],
  },

  /* ── 5. 栏目与导航 ───────────────────────────────────────────────────── */
  {
    key: 'nav', name: '栏目与导航', desc: '导航上那几个栏目叫什么、显不显示。改完前台导航立刻变。',
    fields: [
      /* ★ topbar 从「首页内容」挪到这一组（2026-12-02）：它是页头最上面那条提示条，
         客户想改它时会去「导航与栏目」，不会想到去首页的 42 个字段里翻。 */
      { k: 'topbar', label: '页头顶部提示条', t: 'text', ph: '',
        hint: '页头最上面那条细窄的文字条，例如「春茶预售中」；留空不显示' },
      { k: 'label_product', label: '产品栏目名', t: 'text', ph: '茶品', hint: '默认「产品」；茶企常改成「茶品」' },
      { k: 'label_case', label: '案例栏目名', t: 'text', ph: '茶山基地', hint: '默认「案例」；也可以叫「客户」「项目」' },
      { k: 'label_job', label: '招聘栏目名', t: 'text', ph: '招聘', hint: '' },
      { k: 'label_download', label: '下载栏目名', t: 'text', ph: '资料', hint: '' },
      { k: 'label_doc', label: '专页栏目名', t: 'text', ph: '关于', hint: '品牌故事 / 资质这类长文的栏目名' },
      { k: 'show_job', label: '显示招聘栏目', t: 'switch', hint: '关掉后导航里不出现，招聘页也不出内容' },
      { k: 'show_download', label: '显示下载栏目', t: 'switch', hint: '没有公开文件就关掉，别摆一个点了没用的入口' },
      { k: 'list_desc_product', label: '产品页 · 导语', t: 'textarea', rows: 2, ph: '', hint: '列表页顶部那段话' },
      { k: 'list_desc_case', label: '案例页 · 导语', t: 'textarea', rows: 2, ph: '', hint: '' },
      { k: 'list_desc_doc', label: '专页 · 导语', t: 'textarea', rows: 2, ph: '', hint: '' },
      { k: 'contact_lead', label: '联系页 · 导语', t: 'textarea', rows: 2, ph: '', hint: '联系页地图上方那句' },
    ],
  },

  /* ── 6. 主题演示（2026-12-04）───────────────────────────────────────────
     ★ 这一组**不在"网站设置"里按组渲染**，它在「主题」页单独出一张卡
       （后台 themeTab）。放在这里只为一件事：让 `demo_home` 进 FIELDS，
       于是后台保存白名单与渲染控件都自动认它（唯一真源，不另抄一份）。
     分组键必须是 'demo'：保存后 server.js 按 GPAGE 跳回 /admin/corp/theme#g-demo。 */
  {
    key: 'demo', name: '主题演示', desc: '把五套主题做成一页给客户挑；也可以直接把首页换成那一页。',
    fields: [
      { k: 'demo_home', label: '首页显示主题总览', t: 'switch',
        hint: '打开后 company 首页变成"选一套主题"（就是 /demo 那一页）。'
          + '正式品牌首页仍在 /demo/<当前主题>/ 能打开，内容一条不丢。'
          + '给客户看样板、或做招商演示时打开；平时关着。' },
    ],
  },

  /* ── 7. SEO ──────────────────────────────────────────────────────────── */
  {
    key: 'seo', name: '搜索与分享', desc: '搜索引擎和微信分享时显示什么。留空会自动用公司名 + 定位。',
    fields: [
      { k: 'seo_title', label: '首页标题', t: 'text', ph: '', hint: '留空自动：「公司简称 · 一句话定位」。60 字以内' },
      { k: 'seo_desc', label: '首页描述', t: 'textarea', rows: 3, ph: '', hint: '搜索结果里那两行。40–160 字最好' },
      { k: 'og_image', label: '分享缩略图', t: 'image', ph: '', hint: '微信/朋友圈转发时显示的图，建议 1200×630' },
    ],
  },
];

/* 扁平表：key → 字段定义（后台渲染与闸门都用它） */
const FIELDS = {};
for (const g of GROUPS) for (const f of g.fields) FIELDS[f.k] = Object.assign({ group: g.key }, f);

const raw = k => {
  try { return String(require('./db').opt('corp.' + k, '') || ''); } catch (e) { return ''; }
};

/** 读一个配置项（去空白；没有就是空串，前台自己兜默认值） */
function get(k) { return raw(k).trim(); }

/**
 * 通用「一行一条」解析（数据条 / 优势 / 工艺 / 关于数据共用）。
 *
 * ★ 兼容两种历史格式：
 *   ① 纯文本 `a | b | c` —— 后台给客户填的格式；
 *   ② JSON 数组 —— 上一版直接存 JSON，已经配过内容的站不能被打断。
 * ★ 也不接受"只填数字不填说明"：只有一个大数字没有注解，读者不知道它在说什么。
 *
 * @param {string} k      配置键（自动补 corp. 前缀）
 * @param {Array}  fb     一条都没填时用的默认数组
 * @param {string[]} cols 列名，如 ['n','t']
 */
function lines(k, fb, cols) {
  const src = (k ? get(k) : '').trim();
  let arr = [];
  if (src) {
    if (src.startsWith('[')) {
      try { arr = JSON.parse(src); } catch (e) { arr = []; }
    } else {
      arr = src.split('\n').map(ln => String(ln).trim()).filter(Boolean).map(ln => {
        const parts = ln.split(/[|｜\t]/).map(s => String(s).trim());
        const row = {};
        (cols || []).forEach((c, i) => { row[c] = parts[i] || ''; });
        return row;
      });
    }
  }
  if (!Array.isArray(arr) || !arr.length) arr = fb || [];
  return arr.filter(x => x && String(x[cols[0]] || '').trim());
}

/** 数据条专用：列名固定 n / t，最多四个 */
function stats(list, fallback) {
  const src = list !== undefined && list !== null && list !== '' ? String(list) : get('stats');
  let arr = lines('', fallback, ['n', 't']);
  if (src) {
    const s = src.trim();
    if (s.startsWith('[')) {
      try { arr = JSON.parse(s); } catch (e) { arr = []; }
    } else {
      arr = s.split('\n').map(ln => String(ln).trim()).filter(Boolean).map(ln => {
        const parts = ln.split(/[|｜\t]/).map(x => String(x).trim());
        return { n: parts[0] || '', t: parts.slice(1).join(' ') || '', u: '' };
      });
    }
  }
  if (!Array.isArray(arr) || !arr.length) arr = fallback || [];
  return arr.filter(x => x && String(x.n || '').trim()).slice(0, 4)
    .map(x => ({ n: String(x.n).trim(), u: String(x.u || '').trim(), t: String(x.t || '').trim() }));
}

/**
 * 组内小标题：首页那一组有四十多项，一串排下来客户会看累。
 * 按 key 前缀归成「第一屏 / 数据条 / 茶品区 / …」，
 * 渲染时遇到分类变化就插一行小标题。规则比给每个字段手写 sub 更好维护。
 */
const SUB_RULES = [
  [/^hero_/, '第一屏'],
  [/^(stats|topbar)$/, '第一屏'],
  [/^block_products/, '茶品区'],
  [/^(advantage|adv_)/, '优势区'],
  [/^craft/, '工艺区'],
  [/^case_/, '案例区'],
  [/^(about_|quote_|manifesto)/, '关于区'],
  [/^news_/, '资讯区'],
  [/^(cta_|form_hint)/, '留言区'],
];
function subOf(k) {
  for (const [re, name] of SUB_RULES) if (re.test(k)) return name;
  return '其他文案';
}

module.exports = { GROUPS, FIELDS, get, lines, stats, subOf };

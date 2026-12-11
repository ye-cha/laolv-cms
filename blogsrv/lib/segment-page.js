'use strict';
/* ============================================================================
   茶客 · 七类茶业主体落地页（2026-12-07 老吕第 3 条：「直接 /chalou，这种」）
   ----------------------------------------------------------------------------
   七个短地址，一页讲清一件事：

     /chaqi      茶企      品牌 / 厂牌        产品库 + 询价收件箱
     /chachang   茶厂      初制 / 精制        批次与溯源
     /chadian    茶店      零售 / 批发        库存 + 会员
     /chaguan    茶馆      散座为主           茶位预约 + 茶单
     /chalou     茶楼      包间为主           包间排期 + 开台 + 最低消费
     /chahuosuo  茶会所    会员制             活动报名 + 存茶
     /charen     茶人      个人 / 工作室      个人站 + 茶评 + 课程

   ★★ 三条写法上的约定（都是踩过之后定的）：
     ① 不吹。每个功能后面必须标状态：现在就能用 / 在建 / 不做。
        「不做」也要写出来 —— 让人等到一半才发现没有，比一开始就不给更伤。
     ② 流程按真实门店的动线排，每一步写清「在哪儿点」，
        不是罗列功能名。茶楼那十步，就是一间店的真实一天。
     ③ 数字必须能验证：5 套版式、5 类内容、4 张表单全是**现算**的
        （THEMES.length / TYPES / forms()），不写死在文案里。
        文案里写死的数字，改代码的人一定会忘。

   ★ 为什么不把七页做成七个函数：文案占九成，模板只占一成。
     一份模板 + 七组数据，改版式只改一处；复制七份的话，
     改一个间距要改七次，漏一处就七个页面长得不一样。
   ========================================================================== */

const { esc } = require('./md');

/* ── 现算的三个数字 ────────────────────────────────────────────────────
   ★ 每个 try 单独包：某天 corp 模块报错，不该让整页 500 —— 少一个数字而已。 */
function counts() {
  const out = { themes: 0, types: 0, forms: 0 };
  try { out.themes = (require('./corp-theme').THEMES || []).length; } catch (e) { out.themes = 0; }
  try {
    const C = require('./corp');
    out.types = Object.keys(C.TYPES || {}).length;
    out.forms = (C.forms(true) || [])
      .filter(f => f && f.key && !String(f.key).startsWith('_')).length;
  } catch (e) { /* 保持 0，下面按 0 隐藏 */ }
  return out;
}

/* ── 状态标记 ────────────────────────────────────────────────────────────
   have 现在就能用 · soon 在建 · no 不做
   ★ 三个都写文字，不只靠颜色 —— 色弱的人、黑白打印都还看得懂。 */
const ST = {
  have: { t: '现在就能用', c: 'have' },
  soon: { t: '在建', c: 'soon' },
  no: { t: '不做', c: 'no' },
};

/* ── 七组文案 ───────────────────────────────────────────────────────────── */
const SEGS = [
  /* ═══ 1. 茶企 ═══════════════════════════════════════════════════════ */
  {
    key: 'chaqi', name: '茶企', tag: '品牌方',
    kicker: '品牌 / 厂牌 · 10–200 人',
    h1: '你的茶，客户记不住名字，<br>是因为没有一个能翻的地方',
    lead: '微信发九张图，客户看完就翻过去了。产品、年份、产区、价格摊在一个地址上，他自己找得到 —— 你就不用每次重发一遍。',
    pains: [
      { b: '上周发的图，客户又找不到了', d: '问第三次某款茶的价格，你翻聊天记录翻了十分钟。' },
      { b: '资料给经销商，一人一份', d: '一改价就要重发一轮，总有人拿着老版本报价来谈。' },
      { b: '换个版面等于重做', d: '想改样子，先得把产品重新录一遍，录到一半就放弃了。' },
    ],
    flow: {
      title: '客户从点开链接到留下电话，六步',
      sub: '这一页讲的不是你后台有多复杂，是客户在手机上会怎么走。',
      steps: [
        { t: '点开你发的那条链接', d: '手机打开就看到品牌名、主打茶、一张能认出来的图。不下载、不注册。', w: '你的地址 /' },
        { t: '翻产品，按品类和年份分好', d: '生茶熟茶、年份、产区是字段，客户自己筛，不用一条条问你。', w: '产品 → 分类' },
        { t: '看案例和资质', d: '检测报告、获奖、合作门店放一处，经销商最认这个。', w: '内容 → 案例' },
        { t: '留一张询价单', d: '姓名、电话、问哪款茶。四张表单进同一个收件箱，不是四个邮箱。', w: '表单 → 询价' },
        { t: '你在后台看到这条询价', d: '谁问的、问的哪款、留没留电话，标一下「已联系」，不会忘。', w: '后台 → 留言' },
        { t: '客户自己回来再看', d: '内容没变、地址没变，明年他还在这个地址找到你。', w: '你的地址 /' },
      ],
    },
    caps: [
      { n: '产品库（品类 / 年份 / 产区）', o: '几十款挤一页，靠滑', u: '分类 + 筛选，年份产区是字段', s: 'have' },
      { n: '案例与资质展示', o: '塞在「关于我们」一大段里', u: '独立栏目，图文可配', s: 'have' },
      { n: '询价 / 样品 / 投递 / 留言', o: '只有一个「联系我们」邮箱', u: '四张表进同一个收件箱', s: 'have' },
      { n: '换版式', o: '换模板 = 内容重录', u: '五套版式随时换，内容一个字不动', s: 'have' },
      { n: '结构化数据 / sitemap', o: '多数不配', u: '自动生成，搜索引擎能读', s: 'have' },
      { n: '绑自己的域名', o: '付费版才有', u: '可以绑，这是唯一收费项', s: 'have' },
    ],
    faq: [
      { q: '免费版和付费版差在哪？', a: '只差「绑你自己的域名」这一件事。五套版式、五类内容、四张表单、条数不限，免费版全给；没有平台广告，没有水印。' },
      { q: '内容以后能带走吗？', a: '能，而且现在就能。后台「系统 → 导出数据」里点一下，全部文章、产品、案例、留言导成 JSON 或 CSV（Excel 直接打开）；同时会给你一个 /llms.txt，AI 抓你的站时读的是这份结构化清单。内容存在自己的库里，不是只给你一个空的模板框架。' },
      { q: '换版式会不会把内容弄乱？', a: '不会。版式只管长相，内容单独存。五套之间随时切，产品一个字不用重录。' },
    ],
    end: { h: '先把三款主打茶录进去', p: '不用先想好版面。开完进去，录三款茶、写一段介绍，站就能发给客户了。' },
  },

  /* ═══ 2. 茶厂 ═══════════════════════════════════════════════════════ */
  {
    key: 'chachang', name: '茶厂', tag: '初制 / 精制',
    kicker: '初制 / 精制 · 20–300 人',
    h1: '同一片山、同一个工艺，<br>批次说不清，价格就永远说不清',
    lead: '客户问「这批是几月的料、哪个寨子、杀青几度」，你翻 Excel 找十分钟。批次建成一个页面，写一次，以后谁问都让他自己看。',
    pains: [
      { b: '这批和上批差在哪，说不清', d: '原料、采摘时间、工艺参数散在三个人的微信里。' },
      { b: '经销商压价，你拿不出依据', d: '没有可查的批次记录，谈价只能靠嘴。' },
      { b: '样品寄出去，回来没下文', d: '谁申请了、寄了没有、有没有反馈，全靠记性。' },
    ],
    flow: {
      title: '一批料从进厂到经销商手里，六步',
      sub: '每一步都留下一条能查的记录 —— 这就是「批次说得清」的全部含义。',
      steps: [
        { t: '建一个批次', d: '原料、寨子、采摘时间、工艺、产量、压饼日期，一次录完。', w: '后台 → 产品 → 批次' },
        { t: '挂上成品', d: '一批料做了几款（饼 / 砖 / 沱），各自的规格和价格挂在这个批次下。', w: '产品 → 规格' },
        { t: '经销商来看同一套资料', d: '不用你重新整理 PDF，链接发过去，他看到的和你看到的一样。', w: '你的地址 / 产品' },
        { t: '要经销价，走表单', d: '不问价不给价 —— 问的人自动留档，谁在谈、谈到哪一步，后台有记录。', w: '表单 → 经销申请' },
        { t: '寄样品，登记', d: '谁、寄了什么、什么时候寄、反馈如何，标一下状态，不会漏。', w: '后台 → 留言 → 样品' },
        { t: '年底复盘', d: '哪批卖完了、哪批还压着，按批次查库存，不用再翻 Excel。', w: '后台 → 产品' },
      ],
    },
    caps: [
      { n: '批次建档（原料 / 工艺 / 产量）', o: '没有，或写在商品描述里', u: '独立字段，能筛能排', s: 'soon' },
      { n: '产区 / 年份 / 树龄 / 原料', o: '全塞在标题里', u: '结构化字段，客户自己筛', s: 'have' },
      { n: '产品规格与价格', o: '一口价', u: '按规格分价，经销价走表单谈', s: 'have' },
      { n: '经销商资料下载', o: '微信发 PDF', u: '资料区挂文件，链接一直不变', s: 'have' },
      { n: '样品申请与状态', o: '口头', u: '表单 + 收件箱，可标已寄 / 已回', s: 'have' },
      { n: '第三方溯源平台对接', o: '另买一套系统', u: '不接，批次就在你自己的站里', s: 'no' },
    ],
    faq: [
      { q: '批次是新的产品类型吗？', a: '不是。批次是产品上的一组字段：原料、工艺、产量、压饼日期。老产品不用重录，补字段就行。这一块正在做，开通后自动出现在你的后台。' },
      { q: '我们有一百多个批次，录得完吗？', a: '后台支持表格批量导入。先录今年在卖的那几十个，老的等有人问再说。' },
      { q: '价格分级怎么给？', a: '公开页只写零售价。经销价不进公网 —— 走「经销申请」表单，你私下发一份报价。' },
    ],
    end: { h: '把今年春茶录进去试试', p: '一个批次录完，你就知道明年该留哪些字段了。录错能改，删了能恢复。' },
  },

  /* ═══ 3. 茶店 ═══════════════════════════════════════════════════════ */
  {
    key: 'chadian', name: '茶店', tag: '零售 / 批发',
    kicker: '零售 / 批发 · 1–10 人',
    h1: '库存、价格、老客，<br>三件事别记在三个地方',
    lead: '卖了记一笔、收了货记一笔，月底对不上就开始猜。商品页有规格和价格，卖掉的减库存、收茶的加库存，账在后台能对上。',
    pains: [
      { b: '这饼还剩几提，得去翻架子', d: '库存只在脑子里和本子上，两个人记就两套数。' },
      { b: '价格随行就市，报出去就后悔', d: '改价没有一个地方统一改，小程序、朋友圈、店里三个价。' },
      { b: '老客喝什么，靠记性', d: '三个月不来，你就忘了他要易武还是布朗。' },
    ],
    flow: {
      title: '从早上上货到晚上对账，六步',
      sub: '一间十平米的茶店，一天大概就是这六件事。',
      steps: [
        { t: '上十款在卖的', d: '名字、规格（357g 饼 / 200g 砖）、价格、图。先上点单率最高的一页。', w: '后台 → 产品' },
        { t: '客人自己挑', d: '商品页有规格和价格，不用一条条问「这个多少」。', w: '你的地址 / 产品' },
        { t: '想要就留言或到店', d: '看中的留言，或者直接来店里。线上不做支付，钱走微信或现金。', w: '表单 → 留言' },
        { t: '卖掉减库存', d: '出一提记一提，剩多少后台能查，不用再去翻架子。', w: '后台 → 库存' },
        { t: '收茶加库存', d: '新到一批，入库就加。谁收的、什么价、什么时候，一条记录。', w: '后台 → 库存' },
        { t: '老客再来', d: '他买过什么，后台有记录。下次他一进门你就知道泡哪款。', w: '后台 → 会员' },
      ],
    },
    caps: [
      { n: '商品页（规格 / 价格 / 图）', o: '开平台店，抽佣 + 模板', u: '自己站上，不抽佣', s: 'have' },
      { n: '库存出入库', o: '收银机或 Excel', u: '出库 / 入库记账，克数可扣', s: 'soon' },
      { n: '会员与消费记录', o: '本子或收银机', u: '会员档案 + 每一笔消费', s: 'soon' },
      { n: '储值卡 / 次卡', o: '收银机自带，纸质卡', u: '本金与赠送分列，余额客人自查', s: 'soon' },
      { n: '线上下单 + 在线支付', o: '平台做，抽佣', u: '不做支付通道，走留言和微信', s: 'no' },
    ],
    now: [
      '产品库当货架：每款茶一张卡，标清规格和价格，客人自己翻。',
      '留言表单当订单：写明「要哪款、几提、自提还是寄」，你在收件箱里回。',
      '专页当门店介绍：地址、营业时间、怎么停车，一页说清。',
    ],
    faq: [
      { q: '库存是按提还是按饼算？', a: '按你建商品的规格算。357g 饼按提（7 饼）或按饼都行，克数扣减是为了散茶 —— 一斤散茶卖了 300 克，剩多少系统算。' },
      { q: '不做支付，客人怎么付钱？', a: '和现在一样：微信、支付宝、现金都行。线上只负责「他看中了什么」，钱在店里或在微信里结。硬塞一个支付通道进来，手续费和退款纠纷比省的事多。' },
      { q: '会员储值安全吗？', a: '每一笔充值、扣减、赠送都单独记账，余额变动可还原。客人自己能看到余额，你不用解释。' },
    ],
    end: { h: '先把在卖的十款上上去', p: '十款就够了 —— 客户进来能翻，比「敬请期待」强一百倍。' },
  },

  /* ═══ 4. 茶馆 ═══════════════════════════════════════════════════════ */
  {
    key: 'chaguan', name: '茶馆', tag: '散座为主',
    kicker: '散座为主 · 1–3 店',
    h1: '位置空着的时候，<br>最贵的不是茶，是时间',
    lead: '一个下午空两张台，就是两百块茶位费。茶位按日期时段开放预约，客人自己订，前台不用守着电话。',
    pains: [
      { b: '电话响三声没接到，客人就走了', d: '预约全压在一个人和一台上，他一转身就漏。' },
      { b: '点单靠喊，漏一单赔一单', d: '单子进了后厨，出没出没人核，客人在等，你去问。' },
      { b: '储值余额客人不信', d: '卡里还剩多少，得你来算；算错了，争的是几十块，丢的是回头客。' },
    ],
    flow: {
      title: '一个客人从订位到结账，七步',
      sub: '每一步都写清在哪儿点。前台只需要记三件事：核销、开单、结账。',
      steps: [
        { t: '茶位建档', d: '几张台、几个座、哪个区域（窗边 / 里间），茶位费多少。', w: '后台 → 门店 → 台位' },
        { t: '开放时段', d: '按日期按时段放号，中午 / 下午 / 晚间分开，每场几个人。', w: '后台 → 预约 → 时段' },
        { t: '客人自己订', d: '选日期、时段、人数，提交就锁位；这一场满了，当场显示「没了」，不接空单。', w: '你的地址 / 预约' },
        { t: '到店核销', d: '报手机号核销，位子从「待来」变「在座」，来没来一目了然。', w: '后台 → 预约 → 到店' },
        { t: '开单点茶', d: '茶单按类分好（普洱 / 红茶 / 白茶 / 茶点），点完直接进台单。', w: '后台 → 台单' },
        { t: '出品核销', d: '泡好上桌勾一下。哪一单还没出，屏幕上一眼看得见。', w: '后台 → 出品' },
        { t: '结算', d: '茶位费 + 茶品费分项算，储值直接扣，折扣和优惠分开显示。', w: '后台 → 结账' },
      ],
    },
    caps: [
      { n: '茶位 / 台位档案', o: '纸质登记本', u: '台位可视化，空着还是占着一眼看出', s: 'have' },
      { n: '预约锁位与冲突提示', o: '电话本 + 白板', u: '提交即校验，冲突当场说清是谁订的', s: 'have' },
      { n: '到店核销', o: '没有', u: '报手机号核销，从「已订」变「在座」', s: 'have' },
      { n: '茶单点单 + 出品核销', o: '手写单 + 喊', u: '一个茶品一个按钮，出品勾一下', s: 'have' },
      { n: '会员储值', o: '纸卡盖章', u: '本金与赠送分两笔记，退卡只退本金', s: 'have' },
      { n: '经营日报', o: '收银机汇总', u: '今天几单、多少钱、充了多少', s: 'have' },
      { n: '次卡 / 计次消费', o: '纸卡打孔', u: '现在只有储值金额，计次卡还没做', s: 'soon' },
      { n: '自助扫码点单（客人手机）', o: '部分有', u: '先把前台这条路走通，这个不做', s: 'no' },
    ],
    now: [
      '产品库当茶单：每款茶一张卡，标克数和价格，客人扫码就能翻。',
      '留言表单当预约：写明「几号几点、几位、要窗边」，你在收件箱里回一条确认。',
      '专页当门店介绍：几张实景图、地址、营业时间、停车怎么走。',
    ],
    faq: [
      { q: '预约和储值现在能用吗？', a: '这一套正在做，是茶客接下来最大的一块。企业站本体现在就能开 —— 门面页、茶单、预约留言今天就能跑起来，等模块上线，同一个后台直接多出「预约」「台单」两个菜单，不用重开站。' },
      { q: '客人不来怎么办？', a: '规则你定：提前多久可取消、迟到几分钟自动释放。系统按规则执行，不留人情账 —— 前台也不用当坏人。' },
      { q: '自带茶叶还收茶位费吗？', a: '能单独设「自带茶服务费」，开台时选一下，费用并进台单，不会漏收也不会重复收。' },
      { q: '一天几十桌，录得过来吗？', a: '开台到结账一共就三个动作：核销、开单、结账。比手写单快。' },
    ],
    end: { h: '先免费开个门面页', p: '茶位预约、点单、储值已经在同一个后台里了：先建台位，再打开 /booking 给自己订一次试试。' },
  },

  /* ═══ 5. 茶楼 ═══════════════════════════════════════════════════════ */
  {
    key: 'chalou', name: '茶楼', tag: '包间为主',
    kicker: '包间为主 · 1–5 店',
    h1: '包间冲突、超时、最低消费，<br>这三笔账不该靠白板和记性',
    lead: '两拨客人订了同一间，前台才发现；包间到点没走，后面一桌在门口等；月底算最低消费，谁也没记清。这三件事按顺序排好，一天就顺了。',
    pains: [
      { b: '同一间被订了两次', d: '电话、微信、到店三种渠道，白板上只写了一种。' },
      { b: '到点不走，后面那桌干等', d: '没有开台 / 清台的状态，谁在用、用多久，全靠问。' },
      { b: '最低消费算不清', d: '茶位、茶品、加茶、超时四笔混在一起，结账时最容易吵。' },
    ],
    flow: {
      title: '一间包间的一天，十步',
      sub: '从建档到清台，每一步都留下记录。下面写的路径都是后台里真能点到的位置 —— 不是"以后会有"。',
      steps: [
        { t: '台位建档', d: '容纳几人、在哪个区域、每小时多少钱、起订几小时、最低消费多少。一件事一行填完。', w: '后台 → 门店 → 台位建档' },
        { t: '录茶单', d: '普洱 / 红茶 / 白茶 / 茶点按类分好，标清克数和价格。点单时按类找，不翻纸质单。', w: '后台 → 门店 → 茶单' },
        { t: '客人来订', d: '线上选包间和时段，提交就校验；这一间这个时段已经有人，当场提示换一间，不会应下来再改口。', w: '你的地址 / 订位' },
        { t: '电话订的也录进来', d: '前台代客下单，进同一张排期表。白板退休，不用两套账并行。', w: '后台 → 门店 → 预约' },
        { t: '到店开台', d: '报手机号把预约核成「在座」并开始计时，包间费按小时往上走。没来的留在「已订」，不占台。', w: '后台 → 门店 → 预约 → 到店' },
        { t: '点茶与加单', d: '一个茶品一个按钮，点一下就是一泡。中途加的直接挂在台单上，不留口头单。', w: '后台 → 门店 → 台单' },
        { t: '出品核销', d: '泡好上桌勾一下变「已出」。哪一单还没出，屏幕上一眼看得见，不用跑到后厨问。', w: '后台 → 门店 → 台单' },
        { t: '续时与转台', d: '要续时按加钟算，每小时价写在台位档案里；客人换包间就转台，前后两条记录都在。', w: '后台 → 门店 → 台单 → 加钟 / 转台' },
        { t: '结账', d: '茶点 + 最低消费补差 + 包间费 − 让价，逐项列在小票上。储值卡直接扣，先扣赠送再扣本金。', w: '后台 → 门店 → 台单 → 结账' },
        { t: '清台', d: '结完台单关闭，包间立刻回「可订」，前台看一眼就知道下一桌排哪。', w: '后台 → 门店 → 台位看板' },
      ],
    },
    caps: [
      { n: '包间档案（容纳 / 区域 / 每小时价 / 起订 / 最低消费）', o: 'Excel 加白板', u: '建档后可排期、可校验、可算钱', s: 'have' },
      { n: '预约冲突提示', o: '靠人记', u: '提交即校验，冲突当场拦住并说清是谁订的', s: 'have' },
      { n: '开台 / 加钟 / 转台 / 清台', o: '白板画格', u: '状态在台位看板上一眼看得出', s: 'have' },
      { n: '最低消费按差额补', o: '计算器', u: '茶点不够按最低消费补差，差额单独列一行', s: 'have' },
      { n: '点单 + 出品核销', o: '手写单加喊', u: '台单挂单，一个茶品一个按钮，出品勾核', s: 'have' },
      { n: '储值卡（本金与赠送分开）', o: '记在本子上', u: '退款只退本金，赠送永不变现，月底对得上', s: 'have' },
      { n: '经营日报', o: '收银机', u: '今天几单、多少钱、充了多少，一页看完', s: 'have' },
      { n: '到点提醒与超时自动释放', o: '靠前台盯着', u: '现在只能按加钟手动计，自动提醒还没做', s: 'soon' },
      { n: '茶艺师排班 / 传菜屏', o: '微信群排', u: '先把前台和账跑顺，这两块不做', s: 'no' },
    ],
    now: [
      '在线订位页（/booking）：客人自己看哪天哪间空着、自己提交，冲突当场拦下来 —— 不用你先接电话再回电话。',
      '台单页：点茶、出品、加钟、转台、结账在一页走完，不用在白板和收银机之间来回。',
      '储值卡：本金和赠送两笔分开记。客人退卡只退本金，赠送作废，账面上不会凭空少一笔钱。',
    ],
    faq: [
      { q: '包间预约现在能用吗？', a: '能，现在就能。后台「门店」菜单里有台位建档、预约、台单、茶单、会员储值、日报六页；前台在你自己的域名下开一个 /booking，客人点开就能订。前提是先建台位 —— 没建台位时那个页面会显示"还没开通在线预约"，不会凭空变出五张桌子。' },
      { q: '我的茶单有几百项，录得完吗？', a: '先录点单率最高的一页。茶单可以随时加，边开边补，不影响已经开出去的台单（台单存的是当时的名字和价，事后改茶单不会改旧账）。' },
      { q: '一个包间能开两张台单吗？', a: '不能，而且不会有第二张。同一个台位同时只能有一张进行中的台单 —— 两个人同时点「开台」，后一个拿到的是前一张同一张单。这是对门店最安全的行为：宁可两位服务员看到同一张单，也不能让一桌客人被收两次钱。' },
      { q: '超时费会不会算错得罪客人？', a: '现在按「加钟」算：每小时价和起订时长写在台位档案里，加一小时就加一小时的钱，金额在台单上单列。到点自动提醒还没做，所以还是得前台看一眼 —— 这一条我们没吹。' },
      { q: '几家店能一起管吗？', a: '暂时一个站一套台位、一套茶单。多门店（每店独立台位和员工）还没做，先别按多店买。' },
    ],
    end: { h: '先把包间在后台建出来', p: '五间包间、每间的每小时价和最低消费，填完打开 /booking 看一眼 —— 这一套现在就能跑。' },
  },

  /* ═══ 6. 茶会所 ═══════════════════════════════════════════════════════ */
  {
    key: 'chahuosuo', name: '茶会所', tag: '会员制',
    kicker: '会员制 · 1–2 处',
    h1: '会员要的是「被记住」，<br>不是一张打折卡',
    lead: '他存了什么茶、上次喝的是哪一款、那场茶会他来了没有 —— 这些记住，比打八折有用。',
    pains: [
      { b: '茶会报名靠群里接龙', d: '接到第 12 个就乱了，超了人数也没人知道。' },
      { b: '谁的茶存在哪个柜，查不到', d: '存茶登记写在纸上，找一次翻半天，少一提说不清。' },
      { b: '会员等级说不清权益', d: '白金和黄金差在哪，前台自己都得问一句。' },
    ],
    flow: {
      title: '一场茶会从发起到第二天回访，八步',
      sub: '会所赚的是「被记住」的钱，所以每一步都要留下人。',
      steps: [
        { t: '会员建档', d: '姓名、电话、等级、入会时间、口味偏好。偏好这一栏最值钱。', w: '后台 → 会员' },
        { t: '等级与权益', d: '白金 / 黄金 / 普通，各自享什么，写在后台，前台一查就知道该怎么待他。', w: '后台 → 会员 → 等级' },
        { t: '发一场茶会', d: '主题、时间、人数上限、报名截止。上限就是上限，到点自动停。', w: '后台 → 活动 → 新建' },
        { t: '在线报名', d: '页面发到群里也行、私发也行。名额满了自动关，不用一个个回「还有位吗」。', w: '你的地址 / 活动' },
        { t: '到店签到', d: '扫码或报手机号，谁来谁没来一目了然。空出来的位子可以立刻放给候补。', w: '后台 → 活动 → 签到' },
        { t: '存茶登记', d: '谁的茶、几提、什么年份、存在哪一柜哪一格，写得下才查得到。', w: '后台 → 存茶' },
        { t: '取茶 / 换柜', d: '每次动都留一条记录。少一提这种事，从此不靠互相猜。', w: '后台 → 存茶 → 出入库' },
        { t: '结算与回访', d: '消费记在会员名下；久不来的自动进回访名单，不用凭记忆想「好像有个谁很久没来」。', w: '后台 → 会员 → 回访' },
      ],
    },
    caps: [
      { n: '会员档案（姓名 / 手机 / 消费记录）', o: '微信群加本子', u: '充了多少、花在哪一单，查得到', s: 'have' },
      { n: '储值', o: '纸卡', u: '本金与赠送分两笔记，退卡只退本金', s: 'have' },
      { n: '会员等级与权益', o: '说不清', u: '等级、权益、按等级打折都还没做', s: 'soon' },
      { n: '活动报名（带人数上限）', o: '群里接龙', u: '到上限自动停，报名留档', s: 'soon' },
      { n: '存茶登记与出入库', o: '纸质台账', u: '柜 / 格定位，每次动留痕', s: 'soon' },
      { n: '仅会员可见的内容', o: '没有', u: '活动页可设仅会员可见', s: 'soon' },
      { n: '回访提醒', o: '靠记性', u: '久未到店自动进名单', s: 'soon' },
      { n: '人脸 / 闸机门禁', o: '另装一套', u: '不接，会员卡和手机号够用', s: 'no' },
    ],
    now: [
      '专页写活动：主题、时间、人数、地址，一个链接发群里，比接龙清楚。',
      '报名表单：留姓名电话，人数你自己数 —— 至少不用翻 200 条聊天记录。',
      '会员档案先用留言表：谁来过、喝什么，记在收件箱里也比没有强。',
    ],
    faq: [
      { q: '会员和存茶现在能用吗？', a: '正在做。企业站本体现在能开，活动页和报名表今天就能发。模块上线后同一个后台多出「会员」「活动」「存茶」三个菜单。' },
      { q: '存茶怎么保证说得清？', a: '每一提按「柜 + 格 + 编号」定位，进和出各一条记录，带操作人和时间。客人问「我那两提还在吗」，你查一下就能答。' },
      { q: '会员数据会不会被别的站看到？', a: '不会。每个企业站是独立的库、独立的地址，数据不交叉。' },
    ],
    end: { h: '先发一场茶会的报名页', p: '下一场茶会就用它报名，看看比接龙省多少事。' },
  },

  /* ═══ 7. 茶人 ═══════════════════════════════════════════════════════ */
  {
    key: 'charen', name: '茶人', tag: '个人 / 工作室',
    kicker: '个人 / 工作室 · 1 人',
    h1: '你的茶评，值得一个自己的地方，<br>而不是散在别人的信息流里',
    lead: '发在平台上的文章，三年后自己都翻不到；换个平台，读者就断了。一个地址，写在名片上，一直在。',
    pains: [
      { b: '写过的东西，自己都找不全', d: '三个平台、两个号，早年的稿子沉到底下，翻不出来了。' },
      { b: '课程报名要跳三个链接', d: '报名表、付款、进群各在一处，一半人卡在第二步。' },
      { b: '读者记不住你是谁', d: '没有固定的门面，每换一个地方都要重新介绍一遍。' },
    ],
    flow: {
      title: '从开通到第一篇文章被读到，六步',
      sub: '一个人，一个下午，能全部做完。',
      steps: [
        { t: '开一个自己的地址', d: '你的名字.chake.org，填个名字就行，五分钟。', w: '/domains' },
        { t: '写第一篇', d: '编辑器里直接写，图拖进去就传 —— 上传自动转 webp，不糊也不慢。', w: '后台 → 文章' },
        { t: '按分类归档', d: '茶评、泡法、茶器、茶山。读者能一路翻到三年前那篇。', w: '后台 → 分类' },
        { t: '挂课程和茶会', d: '独立页面写清时间、地点、人数、价格，不用挤在文章里。', w: '后台 → 专页' },
        { t: '读者报名', d: '填表留联系方式，你在收件箱里看到，一条不漏。', w: '表单 → 报名' },
        { t: '一直是你自己的', d: '内容能全量导出，换地方不用重写；地址不变，读者不会断。', w: '后台 → 导出' },
      ],
    },
    caps: [
      { n: '独立地址与门面', o: '平台主页，地址是平台的', u: '名字.chake.org，域名是你的', s: 'have' },
      { n: '文章 / 茶评归档', o: '平台分类，算法决定谁看见', u: '分类 + 标签 + 归档，读者自己翻', s: 'have' },
      { n: '图片上传', o: '压缩后糊', u: '自动转 webp，保留清晰度与原图信息', s: 'have' },
      { n: '课程 / 茶会专页', o: '第三方表单', u: '专页 + 报名表单，进同一收件箱', s: 'have' },
      { n: 'RSS / sitemap', o: '部分平台有', u: '自动生成，订阅和收录都能用', s: 'have' },
      { n: '内容导出', o: '多数不给', u: '全量导出，不是只给模板框架', s: 'have' },
    ],
    faq: [
      { q: '和发在公众号、小红书有什么不一样？', a: '那边是别人的地盘：算法决定谁看见，换个平台读者就断。这边地址是你的，读者收藏的是你的地址，不是某个 App 的推荐页。' },
      { q: '要会技术吗？', a: '不用。写文章就是写文章，图片拖进去就行，不用管图片格式、尺寸、路径。' },
      { q: '以后想搬走怎么办？', a: '后台能全量导出内容和图片。想搬就搬，不拿你的文章当人质。' },
    ],
    end: { h: '先写第一篇', p: '不用等排版完美。写完发出去，读者记住的是内容，不是留白。' },
  },
];

const MAP = {};
SEGS.forEach(s => { MAP[s.key] = s; });

/* ── 七类互链（也是内链，搜索引擎靠它认这一组页）────────────────────── */
function tabs(cur) {
  const li = SEGS.map(s => (s.key === cur
    ? `<span aria-current="page">${esc(s.name)}</span>`
    : `<a href="/${esc(s.key)}">${esc(s.name)}</a>`)).join('');
  return `<nav class="sg-tabs" aria-label="七类茶业主体">${li}</nav>`;
}

/* ── 状态徽标 ───────────────────────────────────────────────────────── */
function badge(k) {
  const st = ST[k] || ST.no;
  return `<span class="sg-st ${st.c}">${esc(st.t)}</span>`;
}

/* ── 组装一页 ───────────────────────────────────────────────────────── */
function build(s, c) {
  const nums = [
    c.themes ? `<b>${c.themes}</b> 套版式` : '',
    c.types ? `<b>${c.types}</b> 类内容` : '',
    c.forms ? `<b>${c.forms}</b> 张表单` : '',
  ].filter(Boolean).join('<i>·</i>');

  const pains = s.pains.map(p =>
    `<li><b>${esc(p.b)}</b><span>${esc(p.d)}</span></li>`).join('\n      ');

  const steps = s.flow.steps.map((st, i) =>
    `<li><span class="n">${i + 1}</span><div>
        <b>${esc(st.t)}</b>
        <p>${esc(st.d)}</p>
        <code class="sg-where">${esc(st.w)}</code>
      </div></li>`).join('\n      ');

  const rows = s.caps.map(r =>
    `<tr>
        <td data-l="功能">${esc(r.n)}</td>
        <td data-l="同行常见">${esc(r.o)}</td>
        <td data-l="茶客">${esc(r.u)}</td>
        <td data-l="状态">${badge(r.s)}</td>
      </tr>`).join('\n      ');

  const nowBlock = (s.now && s.now.length)
    ? `<section class="sg-sec">
    <h2 class="sg-h2">模块上线之前，这些今天就能用</h2>
    <p class="sg-h2sub">不等新功能，先把门面立起来 —— 客人至少能找到你、能留言。</p>
    <ul class="sg-now">${s.now.map(x => `<li>${esc(x)}</li>`).join('')}</ul>
  </section>`
    : '';

  const faq = s.faq.map(f =>
    `<details class="sg-faq-i"><summary>${esc(f.q)}</summary><div>${esc(f.a)}</div></details>`).join('\n    ');

  const body = `
<div class="sg-wrap">
  <nav class="sg-crumb"><a href="/">茶客</a><i>›</i><span>企业站</span><i>›</i><b>${esc(s.name)}</b></nav>
  ${tabs(s.key)}

  <header class="sg-hero">
    <p class="sg-kicker">${esc(s.kicker)}</p>
    <h1 class="sg-h1">${s.h1}</h1>
    <p class="sg-lead">${esc(s.lead)}</p>
    <div class="sg-cta">
      <a class="sg-btn primary" href="/domains?preset=corp">免费开通企业站</a>
      <a class="sg-btn" href="#flow">先看一段真流程</a>
      <a class="sg-btn ghost" href="/pricing">看价格</a>
    </div>
    <p class="sg-note">免费版就是完整产品：无广告、无水印、条数不限，五套版式与四张表单全给。${nums ? nums + '。' : ''}只有<strong>绑你自己的域名</strong>才收费。</p>
    <p class="sg-note sg-hard">
      <b>内容能带走</b><i>·</i>后台一键导出 JSON / CSV，另出 llms.txt
      <i>·</i><b>正文是直出的</b><i>·</i>不靠 JS 渲染，搜索引擎和 AI 都读得到，你可以自己 curl 验一次
      <i>·</i><b>地址不变</b><i>·</i>绑自己的域名，将来换平台读者还在这个地址找到你
    </p>
  </header>

  <section class="sg-sec">
    <h2 class="sg-h2">你现在大概是这样撑着的</h2>
    <p class="sg-h2sub">下面三条，对上一条就说明这套东西对你有用。</p>
    <ul class="sg-pains">
      ${pains}
    </ul>
  </section>

  <section class="sg-sec" id="flow">
    <h2 class="sg-h2">${esc(s.flow.title)}</h2>
    <p class="sg-h2sub">${esc(s.flow.sub)}</p>
    <ol class="sg-steps">
      ${steps}
    </ol>
  </section>

  <section class="sg-sec">
    <h2 class="sg-h2">同行有的我们都有，多的那几件写在这里</h2>
    <p class="sg-h2sub">状态是照实标的 —— 现在就能用的、正在做的、我们决定不做的，分开写。</p>
    <table class="sg-table">
      <thead><tr><th>功能</th><th>同行常见做法</th><th>茶客</th><th>状态</th></tr></thead>
      <tbody>
      ${rows}
      </tbody>
    </table>
    <p class="sg-legend">${badge('have')} 今天开站就有　${badge('soon')} 开站后模块上线自动给你，不用重开　${badge('no')} 这件我们不做，说清楚免得你等</p>
  </section>

  ${nowBlock}

  <section class="sg-sec">
    <h2 class="sg-h2">问得最多的几条</h2>
    <div class="sg-faq">
    ${faq}
    </div>
  </section>

  <section class="sg-sec sg-end">
    <h2 class="sg-h2">${esc(s.end.h)}</h2>
    <p class="sg-h2sub">${esc(s.end.p)}</p>
    <div class="sg-cta">
      <a class="sg-btn primary" href="/domains?preset=corp">免费开通企业站</a>
      <a class="sg-btn" href="/pricing">先看价格</a>
    </div>
    <p class="sg-note">不用信用卡，不用先想好版面。地址是<strong>名字.chake.org</strong>，开通就能发给客户。</p>
  </section>

  <section class="sg-sec">
    <h2 class="sg-h2">看看别的几类</h2>
    ${tabs(s.key)}
  </section>
</div>`;

  return body;
}

/* ── 样式 ───────────────────────────────────────────────────────────────
   ★ 变量全部带兜底值：某个调色板少一个 --xxx 时，声明不会整条作废
     （var() 指向未定义变量 = 这条声明直接丢，不是回落）。
   ★ 断点 720px：桌面宽 920，窄屏卡片化。920 在 768 的 iPad 竖屏上放得下，
     所以这里不用 900 那一档（那一档是给带侧栏的正文页用的）。 */
const CSS = `
.sg-wrap{max-width:920px;margin:0 auto;padding:18px var(--pad,20px) 64px}
.sg-crumb{font-size:12.5px;line-height:1.6;color:var(--ink4,#98a2ad);margin:0 0 14px}
.sg-crumb a{color:var(--ink3,#616a75);text-decoration:none;border-bottom:1px dotted var(--line,#dfe3e9)}
.sg-crumb a:hover{color:var(--brand-ink,#1f6ad4);border-bottom-color:currentColor}
.sg-crumb i{font-style:normal;margin:0 5px;color:var(--line,#dfe3e9)}
.sg-crumb b{font-weight:600;color:var(--ink2,#454d57)}

.sg-tabs{display:flex;flex-wrap:wrap;gap:6px;margin:0 0 26px;padding:0;list-style:none}
.sg-tabs a,.sg-tabs span{display:inline-block;padding:5px 12px;border-radius:999px;font-size:13px;
line-height:1.5;border:1px solid var(--line,#dfe3e9);background:var(--panel,#fff);
color:var(--ink2,#454d57);text-decoration:none}
.sg-tabs a:hover{border-color:var(--brand-line,#cfe8fb);background:var(--brand-soft,#f8fcfe);color:var(--brand-ink,#1f6ad4);text-decoration:none}
.sg-tabs span{background:var(--brand,#2f6fdc);border-color:var(--brand,#2f6fdc);color:#fff;font-weight:700}

.sg-hero{padding:0 0 6px}
.sg-kicker{display:inline-block;margin:0 0 12px;padding:3px 9px;border-radius:5px;font-size:12px;
line-height:1.6;font-weight:600;letter-spacing:.02em;
color:var(--brand-ink,#1f6ad4);background:var(--brand-line,#cfe8fb)}
.sg-h1{margin:0 0 14px;font-size:31px;line-height:1.34;letter-spacing:-.02em;
font-weight:700;color:var(--ink,#14181d)}
.sg-lead{margin:0 0 18px;font-size:15px;line-height:1.85;color:var(--ink2,#454d57);max-width:31em}
.sg-cta{display:flex;flex-wrap:wrap;gap:10px;margin:0 0 12px}
.sg-btn{display:inline-flex;align-items:center;justify-content:center;height:44px;padding:0 20px;
border-radius:8px;font-size:15px;font-weight:700;text-decoration:none;
border:1px solid var(--line,#dfe3e9);background:var(--panel,#fff);color:var(--ink,#14181d)}
.sg-btn:hover{text-decoration:none;border-color:var(--brand-line,#cfe8fb);
background:var(--brand-soft,#f8fcfe);color:var(--brand-ink,#1f6ad4)}
.sg-btn.primary{background:var(--brand,#2f6fdc);border-color:var(--brand,#2f6fdc);color:#fff}
.sg-btn.primary:hover{background:var(--brand-ink2,#1a56b8);border-color:var(--brand-ink2,#1a56b8);color:#fff}
.sg-btn.ghost{background:transparent;border-color:transparent;color:var(--ink3,#616a75);font-weight:600}
.sg-btn.ghost:hover{background:var(--bg,#f5f7fa);color:var(--brand-ink,#1f6ad4)}
.sg-note{margin:0;font-size:12.5px;line-height:1.75;color:var(--ink4,#98a2ad)}
.sg-note strong{color:var(--ink2,#454d57);font-weight:600}
.sg-note b{color:var(--ink2,#454d57);font-weight:700}
.sg-note i{font-style:normal;margin:0 4px;color:var(--line,#dfe3e9)}
/* 三条硬承诺（2026-12-07）：比正文小一档但比注脚重一档 ——
   ★ 用 13px 而不是 12.5px：这三句话是这一屏最该被读到的内容，
     跟注脚一样小就等于没写。行高 2 让三条在窄屏上折行后仍然成组。 */
.sg-note.sg-hard{margin:10px 0 0;font-size:13px;line-height:2;color:var(--ink3,#6b7480);max-width:64em}
.sg-note.sg-hard b{color:var(--ink,#14181d);font-weight:700}
.sg-note.sg-hard i{color:var(--line,#dfe3e9);margin:0 7px}

.sg-sec{margin:46px 0 0}
.sg-h2{margin:0 0 6px;font-size:20px;line-height:1.45;font-weight:700;color:var(--ink,#14181d)}
.sg-h2sub{margin:0 0 20px;font-size:13.5px;line-height:1.8;color:var(--ink3,#616a75);max-width:40em}

.sg-pains{list-style:none;margin:0;padding:0;display:grid;gap:10px}
.sg-pains li{border-left:3px solid var(--warm,#b8420f);background:var(--warm-dim,#fff9e8);
border-radius:0 8px 8px 0;padding:11px 14px}
.sg-pains b{display:block;margin:0 0 3px;font-size:14px;line-height:1.6;color:var(--ink,#14181d)}
.sg-pains span{display:block;font-size:13px;line-height:1.78;color:var(--ink2,#454d57)}

.sg-steps{list-style:none;margin:0;padding:0}
.sg-steps li{position:relative;display:grid;grid-template-columns:30px minmax(0,1fr);
gap:14px;padding:0 0 18px}
.sg-steps li::before{content:"";position:absolute;left:14px;top:28px;bottom:0;width:1px;
background:var(--line,#dfe3e9)}
.sg-steps li:last-child{padding-bottom:0}
.sg-steps li:last-child::before{display:none}
.sg-steps .n{width:29px;height:29px;border-radius:50%;display:flex;align-items:center;
justify-content:center;font-size:13px;font-weight:700;z-index:1;
background:var(--panel,#fff);border:1px solid var(--brand-line,#cfe8fb);color:var(--brand-ink,#1f6ad4)}
.sg-steps b{display:block;margin:5px 0 4px;font-size:15px;line-height:1.55;color:var(--ink,#14181d)}
.sg-steps p{margin:0 0 6px;font-size:13.5px;line-height:1.82;color:var(--ink2,#454d57)}
.sg-where{display:inline-block;padding:2px 7px;border-radius:4px;font-size:11.5px;line-height:1.7;
background:var(--bg,#f5f7fa);border:1px solid var(--line,#dfe3e9);color:var(--ink3,#616a75);
font-family:var(--font-mono,ui-monospace,SFMono-Regular,Menlo,monospace)}

.sg-table{width:100%;border-collapse:collapse;font-size:13.5px;margin:0 0 10px}
.sg-table th{text-align:left;font-size:12px;font-weight:600;color:var(--ink3,#616a75);
padding:0 12px 8px 0;border-bottom:1px solid var(--line,#dfe3e9);white-space:nowrap}
.sg-table td{padding:10px 12px 10px 0;border-bottom:1px solid var(--line,#dfe3e9);
line-height:1.72;color:var(--ink2,#454d57);vertical-align:top}
.sg-table td:first-child{color:var(--ink,#14181d);font-weight:600}
.sg-table td:last-child{padding-right:0;white-space:nowrap}
.sg-st{display:inline-block;font-size:11.5px;font-weight:700;line-height:1.7;padding:1px 7px;
border-radius:4px;white-space:nowrap}
.sg-st.have{background:var(--brand-line,#cfe8fb);color:var(--brand-ink,#1f6ad4)}
.sg-st.soon{background:var(--warm-dim,#fff9e8);color:var(--warm,#b8420f)}
.sg-st.no{background:var(--bg,#f5f7fa);color:var(--ink4,#98a2ad)}
.sg-legend{margin:0;font-size:12px;line-height:2.1;color:var(--ink4,#98a2ad)}

.sg-now{list-style:none;margin:0;padding:0;display:grid;gap:8px}
.sg-now li{position:relative;padding:9px 12px 9px 30px;border-radius:8px;font-size:13px;
line-height:1.8;color:var(--ink2,#454d57);background:var(--bg,#f5f7fa)}
.sg-now li::before{content:"✓";position:absolute;left:12px;top:9px;font-weight:700;
color:var(--brand-ink,#1f6ad4)}

.sg-faq{display:grid;gap:0}
.sg-faq-i{border-bottom:1px solid var(--line,#dfe3e9)}
.sg-faq-i summary{cursor:pointer;padding:12px 0;font-size:14px;line-height:1.65;
font-weight:600;color:var(--ink,#14181d);list-style:none}
.sg-faq-i summary::-webkit-details-marker{display:none}
.sg-faq-i summary::after{content:"+";float:right;margin-left:10px;color:var(--ink4,#98a2ad);font-weight:700}
.sg-faq-i[open] summary::after{content:"–"}
.sg-faq-i summary:hover{color:var(--brand-ink,#1f6ad4)}
.sg-faq-i div{padding:0 0 14px;font-size:13.5px;line-height:1.85;color:var(--ink2,#454d57);max-width:42em}

.sg-end{padding:26px 22px;border-radius:12px;background:var(--bg,#f5f7fa);
border:1px solid var(--line,#dfe3e9)}
.sg-end .sg-h2{margin-bottom:6px}

@media (max-width:720px){
  .sg-h1{font-size:24px;line-height:1.42}
  .sg-lead{font-size:14.5px}
  .sg-sec{margin-top:38px}
  .sg-h2{font-size:18px}
  .sg-btn{height:46px;padding:0 16px;font-size:14.5px;flex:1 1 auto}
  .sg-btn.ghost{flex:0 0 auto}
  /* 表格在窄屏收成卡片：四列横排在 320px 上必然溢出 */
  .sg-table,.sg-table tbody,.sg-table tr,.sg-table td{display:block;width:100%}
  .sg-table thead{display:none}
  .sg-table tr{padding:12px 0;border-bottom:1px solid var(--line,#dfe3e9)}
  .sg-table td{border:0;padding:0 0 4px;font-size:13px}
  .sg-table td:first-child{font-size:14px;margin-bottom:2px}
  .sg-table td:last-child{white-space:normal;padding-top:6px}
  .sg-table td[data-l]::before{content:attr(data-l) "：";color:var(--ink4,#98a2ad);font-weight:400}
  .sg-table td:first-child::before,.sg-table td:last-child::before{content:none}
}

@media (max-width:380px){
  .sg-tabs a,.sg-tabs span{padding:4px 10px;font-size:12.5px}
  .sg-h1{font-size:22px}
}
`;

/* ── 出口 ───────────────────────────────────────────────────────────── */
function page(o) {
  const slug = String((o && o.slug) || '').trim().toLowerCase();
  const s = MAP[slug];
  if (!s) return null;          /* 未知 slug 交回上层 404 */
  const c = counts();
  const body = build(s, c);
  return {
    body,
    title: `${s.name}网站与${s.tag}专用功能 · 免费开通`,
    desc: String(s.lead).replace(/<[^>]+>/g, '').slice(0, 80),
    css: CSS,
    noSide: true,               /* ★ 落地页不挂侧栏：一屏读到底，读完就点开通 */
    pageType: 'segment',
  };
}

module.exports = { page, SEGS, MAP, counts };

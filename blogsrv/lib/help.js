'use strict';
/**
 * 在线帮助 · /help（2026-12-05 老吕第 2 条）
 * ===========================================================================
 * 老吕原话：
 *   「做一个在线帮助页面，要假设所有的用户都是小白，把分裂管理、发博客、tag
 *     这些，所有的管理等都一步一步展示给用户，包括 markdown 代码帮助。」
 *
 * ── 三条写作纪律（都是自找麻烦换来的）─────────────────────────────────
 * ① **只写真实存在的东西**。菜单名、按钮名、字段名全部对着代码抄：
 *    租户博主的后台就是「仪表盘 / 文章 / 页面 / 博客设置 / 媒体库 /
 *    分类与标签 / 评论」这七项（见 shared/modules.js 的 menuFor）。
 *    帮助里写一个不存在的菜单，比没有帮助更糟 —— 读者会以为是自己瞎了。
 * ② **Markdown 示例用真渲染器输出**。右边那一栏是 `MD.render(src)` 的
 *    真实结果，不是手写 HTML。这样"文档说支持"和"实现支持"永远不可能分家
 *    （项目里 md.js 只支持 h1–h6/列表/引用/表格/代码/行内样式，**没有**嵌套
 *    列表、任务列表、脚注 —— 手写 HTML 的文档会悄悄承诺它们）。
 * ③ **每一步都要说清"在哪儿"**。小白卡住的原因九成不是"看不懂要做什么"，
 *    而是"这个按钮在哪个角落"。所以每步都带一条面包屑：
 *    后台左侧 → 文章 → 写文章。
 *
 * ── 为什么不用 md 文件写整页 ──────────────────────────────────────────
 * 帮助页需要「打什么 / 显示成什么」的双栏对照，需要锚点目录，需要"位置"徽标。
 * 这些在纯 Markdown 里表达不出来，硬塞会变成一坨嵌套 HTML 的字符串。
 * 所以正文是拼的，但**凡是有示例的地方都交给 md.js 渲染**。
 */

const MD = require('./md');
const esc = MD.esc;

/* 版式版本号：改了帮助内容就让锚点缓存失效（css 走 ?v=，避免读者看到旧样式） */
const REV = '20261205a';

/* ── 小工具 ─────────────────────────────────────────────────────────── */

/** 「它在哪儿」的面包屑。小白最缺的就是这个。 */
function where(path) {
  const parts = String(path).split('→').map(s => s.trim());
  return `<p class="hp-where"><span class="hp-where-i" aria-hidden="true">◎</span>`
    + parts.map((s, i) => (i ? '<span class="hp-sep" aria-hidden="true">→</span>' : '')
      + `<b>${esc(s)}</b>`).join('')
    + `</p>`;
}

/** 章节外壳。id 用于目录跳转。 */
function sec(id, n, title, inner, note) {
  return `<section class="hp-sec" id="${esc(id)}">
  <h2 class="hp-h2"><span class="hp-num">${esc(n)}</span>${esc(title)}</h2>
  ${note ? `<p class="hp-lead">${note}</p>` : ''}
  ${inner}
</section>`;
}

/** 步骤列表。items: [{t:标题, d:说明(html), w:面包屑}] */
function steps(items) {
  return `<ol class="hp-steps">${items.map((it, i) => `<li>
    <div class="hp-step-n" aria-hidden="true">${i + 1}</div>
    <div class="hp-step-b">
      <h3 class="hp-h3">${it.t}</h3>
      ${it.w ? where(it.w) : ''}
      ${it.d ? `<div class="hp-p">${it.d}</div>` : ''}
    </div>
  </li>`).join('')}</ol>`;
}

/** 单行命令/字段样式 */
function kbd(s) { return `<code class="hp-code">${esc(s)}</code>`; }

/** 提示块。kind: tip / warn / why */
function note(kind, html) {
  const label = { tip: '小提示', warn: '注意', why: '为什么这样' }[kind] || '提示';
  return `<div class="hp-note hp-${kind}"><b class="hp-note-t">${label}</b>${html}</div>`;
}

/* ── Markdown 速查：打什么 → 显示成什么（右栏是真渲染）───────────── */
const MD_ITEMS = [
  {
    name: '大标题',
    src: ['## 这一泡茶', '', '正文从这里开始。'].join('\n'),
    use: '给文章分大段用。一个 `##` 就是一段的开头。',
  },
  {
    name: '小标题',
    src: ['### 水温', '', '沸水，稍微晾一下。'].join('\n'),
    use: '大段里再分小节用 `###`。标题最多用到六个 `#`，但平时两级够用。',
  },
  {
    name: '把字加粗',
    src: '**这句话是重点**，其他照常写。',
    use: '两边各两个星号 `**`。不要整段加粗 —— 全加粗等于全不加粗。',
  },
  {
    name: '把字变斜',
    src: '这本书的名字叫 *《茶经》*，作者陆羽。',
    use: '两边各一个星号 `*`。中文用斜体效果不明显，建议只用来标书名。',
  },
  {
    name: '划掉不要的字',
    src: '原价 ~~398~~，现价 298。',
    use: '两边各两个波浪号 `~~`。',
  },
  {
    name: '做一个链接',
    src: '详细的可以看 [我的另一篇文章](/about.html)。',
    use: '方括号里写**读者看到的字**，圆括号里写**地址**。站内文章写 `/<别名>.html`。',
  },
  {
    name: '插一张图',
    src: '![一杯生普](/uploads/202612/example.webp)',
    use: '方括号里写"这张图是什么"（给看不到图的人念），圆括号里写图片地址。'
      + '**不用记格式** —— 在编辑器里粘贴或拖进来，会自动写好这一行。',
  },
  {
    name: '列几条',
    src: ['- 第一件事', '- 第二件事', '- 第三件事'].join('\n'),
    use: '行首写一个 `-`，后面空一格。要换成圆点、方块，系统自己会按主题样式渲染。',
  },
  {
    name: '排顺序',
    src: ['1. 烧水', '2. 温杯', '3. 投茶'].join('\n'),
    use: '行首写 `1.` `2.`，后面空一格。数字不用管顺序，写错系统会自己排。',
  },
  {
    name: '引一段别人的话',
    src: '> 茶之为饮，发乎神农氏。\n> —— 陆羽《茶经》',
    use: '行首写一个 `>`，后面空一格。每行都要写。',
  },
  {
    name: '做一张表格',
    src: ['| 茶 | 年份 | 产区 |', '| --- | --- | --- |', '| 易武 | 2026 | 勐腊 |',
      '| 老班章 | 2025 | 勐海 |'].join('\n'),
    use: '第一行是表头，第二行是 `|---|` 分隔线（几个竖线就是几列），'
      + '第三行开始是内容。表格在手机上会横向滚动，列别太多。',
  },
  {
    name: '分一条线',
    src: ['上面一段。', '', '---', '', '下面一段。'].join('\n'),
    use: '单独一行写三个减号 `---`，会把上下文隔开一条横线。',
  },
  {
    name: '贴一段代码',
    src: ['```', 'const tea = "生普";', 'console.log(tea);', '```'].join('\n'),
    use: '上下各三个反引号，中间原样保留缩进与换行。写茶不用它，但技术博客常用。',
  },
  {
    name: '行内代码',
    src: '配置文件叫 `config.json`，放在根目录。',
    use: '一个反引号包住一小段字，会变成等宽字体。适合写文件名、参数名。',
  },
];

/** 反引号写法 → 行内代码样式。
 *  MD_ITEMS 的 `use` 是纯文本（不是 HTML），里面用反引号标「要打的符号」，
 *  直接塞页面会把反引号原样显示出来 —— 读者看到 `**` 会以为要连反引号一起打。
 *  先整体转义再换回来，所以 `/<别名>.html` 里的尖括号是安全的。 */
function tick(s) {
  return esc(String(s)).replace(/`([^`]+)`/g, (m, c) => `<code class="hp-code">${c}</code>`);
}

function mdTable() {
  const rows = MD_ITEMS.map((it) => {
    /* ★ 右栏必须是真渲染结果。`MD.render` 输出的是块级元素（p/h2/table…），
       直接塞进 <td> 会破版，所以套一层 div 由 CSS 把它压成行内级排版。 */
    const out = MD.render(it.src);
    return `<div class="hp-md-row">
  <div class="hp-md-name">${esc(it.name)}</div>
  <div class="hp-md-src"><pre><code>${esc(it.src)}</code></pre>
    <p class="hp-md-use">${tick(it.use)}</p></div>
  <div class="hp-md-out"><div class="hp-md-rendered">${out}</div></div>
</div>`;
  }).join('\n');
  return `<div class="hp-md" role="table" aria-label="Markdown 打法和效果对照">
  <div class="hp-md-head" role="row">
    <div role="columnheader">做什么</div>
    <div role="columnheader">你在编辑器里这样打</div>
    <div role="columnheader">发出来是这样的</div>
  </div>
  ${rows}
</div>`;
}

/* ── 目录 ───────────────────────────────────────────────────────────── */
const TOC = [
  ['start', '60 秒上手'],
  ['open', '开通自己的博客'],
  ['map', '后台地图：七个菜单各管什么'],
  ['write', '写第一篇·七步'],
  ['md', 'Markdown 速查'],
  ['cats', '分类管理（文章归到哪一类）'],
  ['tags', '标签怎么用'],
  ['status', '发布、草稿、私密'],
  ['image', '传图片（自动转 webp）'],
  ['comments', '管评论'],
  ['pages', '做「关于我」「联系我」这样的独立页'],
  ['look', '改博客名、简介和样子'],
  ['phone', '手机上写'],
  ['faq', '常见问题'],
];

/* ★ 单站模式（2026-12-05）：laolv.org 这类"一个域名就是一个博客"的站，
   没有「开通」这一步 —— 你打开的那一页就是你自己的博客。
   目录里第 2 项换成「进你自己的后台」，正文由 ownSec() 出。
   ★ 其余 13 节两边完全共用：写文章 / 分类 / 标签 / 图片 / 评论 / 页面 / 改样子
     在单站和多租户下操作是一模一样的，没有理由维护两份。 */
const TOC_SINGLE = TOC.map(([id, t]) => [id, id === 'open' ? '进你自己的后台' : t]);

function toc(single) {
  const list = single ? TOC_SINGLE : TOC;
  return `<nav class="hp-toc" aria-label="帮助目录">
  <div class="hp-toc-t">目录</div>
  <ol>${list.map(([id, t], i) => `<li><a href="#${esc(id)}"><span class="hp-toc-n">${String(i + 1).padStart(2, '0')}</span>${esc(t)}</a></li>`).join('')}</ol>
</nav>`;
}

/* ── 各章节 ─────────────────────────────────────────────────────────── */

function startSec(me, single) {
  /* ★ 单站（2026-12-05）：没有「注册并开通」这一步 —— 你已经在自己的博客上了，
     没登录就先去登录，登录了就去后台。 */
  const go = single ? (me ? '/admin' : '/login') : (me ? '/admin' : '/register');
  const goLabel = single ? (me ? '直接进后台' : '先登录') : (me ? '直接进后台' : '注册并开通');
  const card1 = single
    ? `<a class="hp-card" href="#open">
        <b>我要进后台</b>
        <span>地址后面加 /admin，或者点右上角的头像</span>
      </a>`
    : `<a class="hp-card" href="#open">
        <b>我还没开通</b>
        <span>三步开一个自己的地址：注册 → 起名字 → 进后台</span>
      </a>`;
  return `<section class="hp-sec hp-sec-start" id="start">
  <div class="hp-hero">
    <p class="hp-kicker">使用帮助</p>
    <h1 class="hp-h1">从"我什么都不懂"到"发出了第一篇"</h1>
    <p class="hp-lead hp-lead-lg">这份帮助是写给第一次用的人看的。每一步都写清了要点的按钮在哪、填什么。
      看不懂的地方跳到最后，那里有常见问题。</p>
    <div class="hp-cards">
      ${card1}
      <a class="hp-card" href="#write">
        <b>我要写文章</b>
        <span>标题、正文、分类、标签，填完点发布</span>
      </a>
      <a class="hp-card" href="#md">
        <b>写格式不知道怎么打</b>
        <span>加粗、插图、列表、表格，一张对照表</span>
      </a>
      <a class="hp-card" href="#cats">
        <b>文章越写越乱</b>
        <span>用分类和标签把文章收拢起来</span>
      </a>
    </div>
    <p class="hp-cta"><a class="hp-btn" href="${go}">${esc(goLabel)}<span aria-hidden="true">→</span></a></p>
  </div>
</section>`;
}

/**
 * 第 1 节 · 单站版（2026-12-05）：没有「开通」，因为这一页本身就在你自己的博客上。
 * 讲清楚三件小白真正会卡住的事：后台在哪、怎么登录、进去先看哪。
 */
function ownSec(origin) {
  const host = String(origin || '').replace(/^https?:\/\//, '').replace(/\/$/, '');
  const adminUrl = host ? host + '/admin' : '你的地址/admin';
  return sec('open', '01', '进你自己的后台',
    steps([
      {
        t: '打开后台地址',
        w: '浏览器地址栏 → 在网站地址后面加 /admin',
        d: '比如在 ' + kbd(adminUrl) + ' 按回车。'
          + '也可以先进首页，点右上角你自己的头像（没登录时是「登录」两个字）。',
      },
      {
        t: '登录',
        w: '跳到的登录页 → 填账号密码',
        d: '这个博客和同一个账号中心下的其它站共用一个登录状态 —— '
          + '在别处登录过，这里通常直接就是登录好的。'
          + '忘了密码就找站长重置，**别反复试**：连续错几次会被临时锁住。',
      },
      {
        t: '进去先看三个地方',
        w: '后台页面',
        d: '<ul class="hp-ul">'
          + '<li><b>左边</b>是菜单：文章、页面、媒体库、分类与标签、评论都在这里</li>'
          + '<li><b>中间</b>是这一页的内容（仪表盘是今天的阅读和待审评论）</li>'
          + '<li><b>右上角</b>有「查看站点」「使用帮助」和你的账号 —— 改乱了就从这里回去</li>'
          + '</ul>',
      },
    ])
    + note('tip', '后台没有"危险按钮"是不小心的：删文章会先进回收站，'
      + '删分类只解除关联、不删文章。真正动数据的只有「清空回收站」，那个别乱点。'));
}

function openSec() {
  return sec('open', '01', '开通自己的博客',
    steps([
      {
        t: '注册一个账号',
        w: '打开网站 → 右上角「注册」',
        d: '填邮箱或用户名、密码，按提示完成。已经有账号的直接「登录」，跳过这一步。',
      },
      {
        t: '给自己起一个地址',
        w: '登录后 → 打开 /domains（或点首页上「认领你的地址」）',
        d: '输入你想用的名字，比如 ' + kbd('shanli') + '，你的博客地址就是 '
          + kbd('shanli.chake.org') + '。规则很简单：'
          + '<ul class="hp-ul"><li>5 到 20 个字符</li>'
          + '<li>只能用小写字母、数字、减号 <code>-</code>、下划线 <code>_</code></li>'
          + '<li>开头和结尾必须是字母或数字</li></ul>'
          + '填完点「开通」。**名字一旦定下来，自己改不了** —— 想换要找站长，'
          + '而且旧地址要留一个跳转，否则别人收藏的链接就打不开了。',
      },
      {
        t: '进后台',
        w: '地址是 你的名字.chake.org/admin',
        d: '开通成功那一页上就有「进入后台」的按钮，点进去。以后想进后台，'
          + '直接访问 ' + kbd('你的名字.chake.org/admin') + '，或者在博客任意一页的右上角点自己的头像。',
      },
    ])
    + note('tip', '开通是免费的，一个账号只能开一个博客。地址想好了再填，'
      + '取名字之前先打开看有没有人用过 —— 地址冲突时系统会提示换一个。'));
}

function mapSec() {
  const rows = [
    ['仪表盘', '后台左边第一项', '今天有多少阅读、多少评论待审，一眼看完。没事不用来。'],
    ['文章', '内容 → 文章', '「所有文章」列出你写过的全部（含草稿）；「写文章」是新建一篇。'],
    ['页面', '内容 → 页面', '「关于我」「联系方式」这种不按时间排、也不进文章列表的页。'],
    ['博客设置', '内容 → 博客设置', '改博客名字和一句话简介。这里还能看到你的博客地址与状态。'],
    ['媒体库', '内容 → 媒体库', '你上传过的所有图片都在这儿。可以改图片说明、复制地址、删掉不用的。'],
    ['分类与标签', '内容 → 分类与标签', '两个子页：分类、标签。文章可以用它们归类。'],
    ['评论', '内容 → 评论', '读者留言。要审核就点「通过」，广告就点「垃圾」。'],
  ];
  return sec('map', '02', '后台地图：七个菜单各管什么',
    `<p class="hp-lead">后台左边那一条，第一眼看上去很长，其实只有七件事。这一张表看完，你就知道该点哪儿了。</p>
<div class="hp-table-wrap"><table class="hp-table">
  <thead><tr><th>菜单</th><th>在哪儿</th><th>它管什么</th></tr></thead>
  <tbody>${rows.map(([a, b, c]) => `<tr><td><b>${esc(a)}</b></td><td>${esc(b)}</td><td>${esc(c)}</td></tr>`).join('')}</tbody>
</table></div>
${note('why', '你看到的菜单可能比我列的多或少。菜单是按**你被允许做的事**生成的：'
      + '博主只看到这七项；站长还会额外看到「用户 / 设置 / 备份 / 主题与色系」这些平台级菜单。'
      + '少了的项不是坏了，是你暂时不需要。')}`);
}

function writeSec() {
  return sec('write', '03', '写第一篇·七步',
    steps([
      {
        t: '点右上角的「＋ 写文章」',
        w: '后台 → 右上角 ＋ 写文章（或 内容 → 文章 → 写文章）',
        d: '打开的是一个两栏页面：左边写内容，右边放分类、标签、摘要和发布按钮。',
      },
      {
        t: '填标题',
        w: '左栏最上面那个大输入框',
        d: '写人话就行。「今天喝了一泡易武」比「品鉴记录」好 —— 标题是别人决定要不要点开的唯一理由。',
      },
      {
        t: '写正文',
        w: '标题下面的正文框',
        d: '直接写字。想加粗、插图、列清单，用下一节的 Markdown 对照表。'
          + '写完可以先点下面的「预览渲染效果」，看看发出来长什么样。',
      },
      {
        t: '别名（网址）可以留空',
        w: '正文上方「别名（URL）」',
        d: '留空会自动按标题生成一个。你会得到一个 ' + kbd('你的地址/xxx.html') + ' 的链接。'
          + '别名**只用小写英文字母、数字和减号**，写中文会被去掉。'
          + '标题是纯中文、别名又留空时，地址里会用编号代替（例如 ' + kbd('/p123.html') + '）'
          + '—— 能打开，但不好看；想好看就自己填一个英文词。'
          + '**老文章的别名不要改** —— 改了以后，别人收藏的、搜索引擎记住的地址就都失效了。',
      },
      {
        t: '勾分类',
        w: '右栏 → 分类',
        d: '一个文章可以勾多个分类。第一次进来这里是空的，因为还没有分类 —— '
          + '先去第 6 节建两个，再回来勾。',
      },
      {
        t: '选标签（可选）',
        w: '右栏 → 标签 → 「选择标签」',
        d: '标签默认是收起的（标签一多会撑爆侧栏）。点「选择标签」展开，勾几个，'
          + '已选中的会显示在上面。第一次也是空的，先去第 7 节建标签。',
      },
      {
        t: '填摘要，然后点「发布」',
        w: '右栏 → 摘要 / 右栏 → 发布',
        d: '摘要是列表页和分享卡片上那两行字。不填的话系统自动截正文开头 —— '
          + '建议自己写一句，因为自动截出来的常常是半句话。'
          + '最后在右上角选状态「已发布」，点「发布」。'
          + '看到提示就成功了，点顶栏的「查看站点」能看到它。',
      },
    ])
    + note('tip', '不确定就先存成「草稿」。草稿只有你自己看得见，不会出现在博客上，'
      + '想发的时候再进来把状态改成「已发布」。')
    + note('warn', '写完忘了点发布，是新手最常见的一件事。判断方法：'
      + '「所有文章」列表里，标题右边的状态标签写的是「草稿」就还没发出去。'));
}

function mdSec() {
  return sec('md', '04', 'Markdown 速查',
    `<p class="hp-lead">Markdown 就是"用几个符号代替点按钮"。你不用全记，写的时候回头查就行。
      下面每一行：左边是你要打的字，右边是发出去以后的真实样子。</p>
${mdTable()}
${note('why', '右边那一栏不是画出来的图，是系统真的拿左边那段字渲染出来的结果 —— '
    + '也就是说，你在这里看到什么，发出去就是什么。要是某个写法这里没有，就是系统还不支持。')}
${note('warn', '这几件事**不要**指望：列表嵌套（减号下面再缩进一层）、任务清单（减号加方括号）、脚注。'
    + '这三种现在不支持，硬写会原样露出来。')}`);
}

function catsSec() {
  return sec('cats', '05', '分类管理（文章归到哪一类）',
    `<p class="hp-lead">先把"分类"和"标签"分清楚，后面就不会乱：</p>
<div class="hp-vs">
  <div class="hp-vs-c"><b>分类</b><p>像书架的一层。文章**主要**讲什么就归哪一类。一篇文章可以勾多个分类，但通常是 1 个。</p>
    <p class="hp-vs-x">例：品茶笔记 / 茶山行 / 器</p></div>
  <div class="hp-vs-c"><b>标签</b><p>像贴在书上的便签。随便贴几个关键词，用来串起"同一件事的不同文章"。一篇文章可以有很多个。</p>
    <p class="hp-vs-x">例：易武 / 老班章 / 发酵 / 水温</p></div>
</div>
${steps([
      {
        t: '进分类页',
        w: '后台 → 内容 → 分类与标签 → 分类',
        d: '页面上半部分是「新建分类」，下半部分是已有的分类列表。',
      },
      {
        t: '填名字，点新建',
        w: '「新建分类」那张卡片',
        d: '只要一个名字，比如「品茶笔记」。新建完，它立刻出现在写文章页右栏的分类列表里 —— '
          + '不用刷新，也不用重启什么。',
      },
      {
        t: '改名 / 改说明',
        w: '列表每一行右边',
        d: '分类名和它的说明（会显示在分类页顶部，帮读者知道这一栏收什么）都能改。改完点保存。',
      },
      {
        t: '删掉不用的',
        w: '列表每一行右边的「删除」',
        d: '删分类**不会删文章**。文章还在，只是不再属于这个分类，会重新回到"未分类"里。'
          + '删之前系统会问你一次，问的时候看清名字再点。',
      },
      {
        t: '回到文章里勾上',
        w: '文章 → 写文章/编辑 → 右栏「分类」',
        d: '把刚才建的分类勾上，保存。前台顶部导航和文章页底部就会出现这个分类的入口。',
      },
    ])
    + note('tip', '分类别一上来建二十个。先建 3 到 5 个你真会用的，写满 20 篇以后再回头看要不要拆。'
      + '分类太多和没有分类一样，读者还是不知道该点哪个。')
    + note('why', '分类是一个树形结构（分类下面还能有子分类），但**前台只显示第一层**。'
      + '所以把"品茶笔记 / 生普 / 熟普"建成三层，读者只看得到"品茶笔记"。'
      + '这种细粒度用标签更合适。')}`);
}

function tagsSec() {
  return sec('tags', '06', '标签怎么用',
    steps([
      {
        t: '进标签页',
        w: '后台 → 内容 → 分类与标签 → 标签',
        d: '和分类页长得一样：上面新建，下面列表。',
      },
      {
        t: '建几个标签',
        w: '「新建标签」那张卡片',
        d: '标签应该是**你在很多篇文章里都会提到**的词。比如你写了十篇易武，就建一个「易武」；'
          + '只写过一次的"某座小山头"，不值得建标签，写进正文就够了。',
      },
      {
        t: '在文章里选标签',
        w: '文章编辑页 → 右栏 → 标签 → 「选择标签」',
        d: '点开展开标签墙，勾上需要的。已选的会显示在卡片上方，点一下可以取消。'
          + '一篇文章 3 到 6 个标签比较合适。',
      },
      {
        t: '读者怎么用到标签',
        w: '前台',
        d: '文章页底部会列出这篇文章的标签，点任何一个就进到"带这个标签的全部文章"列表。'
          + '博客左边栏也会有一个标签云。',
      },
    ])
    + note('tip', '标签名短一点更好用：「易武」比「易武正山古树茶」好用，'
      + '因为读者扫一眼标签云时不会去读长句子。')
    + note('warn', '别为了凑数给每篇文章都打「茶」「分享」「生活」这种标签 —— '
      + '它们会把标签云塞满，却谁也串不起来。'));
}

function statusSec() {
  return sec('status', '07', '发布、草稿、私密',
    `<p class="hp-lead">写完的文章有三种状态。在文章编辑页右栏的「状态」下拉框里选。</p>
<div class="hp-table-wrap"><table class="hp-table">
  <thead><tr><th>状态</th><th>谁看得见</th><th>什么时候用</th></tr></thead>
  <tbody>
    <tr><td><b>已发布</b></td><td>所有人，包括搜索引擎</td><td>写完了，想让别人看。</td></tr>
    <tr><td><b>草稿</b></td><td>只有你自己（在后台里）</td><td>还没写完，或者想先放一放。</td></tr>
    <tr><td><b>私密</b></td><td>只有你自己（有链接也打不开）</td><td>存一些不想公开的东西，比如定价笔记。</td></tr>
  </tbody>
</table></div>
${steps([
      {
        t: '改一篇已发布的文章',
        w: '内容 → 文章 → 点标题',
        d: '直接打开编辑器改，改完点「保存」或「发布」。前台立刻就是新的，不用做什么"重新生成"。',
      },
      {
        t: '把文章收起来（不删）',
        w: '编辑页 → 右栏 → 状态 → 草稿',
        d: '改成草稿保存，它就从前台消失了，但内容还在后台，随时能再发。'
          + '这比删掉再重写安全得多。',
      },
      {
        t: '真的不要了',
        w: '内容 → 文章 → 列表里的「移到回收站」',
        d: '先进回收站，还能捞回来。回收站里再删一次才是彻底删除。',
      },
    ])}`);
}

function imageSec() {
  return sec('image', '08', '传图片（自动转 webp）',
    `<p class="hp-lead">这件事你不用操心：**你传的任何图片，系统都会自动转成 webp**。
      也就是说你不用先自己压缩、也不用管格式对不对，拖进来就行。</p>
${steps([
      {
        t: '在正文里插一张图（最快的方式）',
        w: '写文章页 → 正文框',
        d: '三个办法任选：<ul class="hp-ul">'
          + '<li><b>粘贴</b>：截图后直接 Ctrl+V 到正文框里</li>'
          + '<li><b>拖进来</b>：把图片文件从文件夹拖到正文框</li>'
          + '<li><b>点工具栏</b>：正文框上方工具栏里的插图按钮，选文件</li>'
          + '</ul>三个办法都会自动上传、自动写好那行 Markdown，你不用记格式。',
      },
      {
        t: '图片会自动变成 webp',
        w: '不用操作',
        d: '上传的同时就转了：体积通常小一大截（一张 2.5MB 的手机照片一般变成 300KB 左右），'
          + '页面打开更快，画质肉眼看不出差别。**动图（GIF）也是动的**，不会变成静止图。',
      },
      {
        t: '想单独管理图片',
        w: '后台 → 内容 → 媒体库',
        d: '你上传过的每一张图都在这儿，按月份分文件夹。可以：'
          + '<ul class="hp-ul"><li>改「说明」—— 就是给看不到图的人念的那句话</li>'
          + '<li>点「复制地址」，把图片用在别的地方</li>'
          + '<li>删掉不用的（删之前确认没有文章在用）</li></ul>',
      },
      {
        t: '正文里已经有别处的图？一键搬过来',
        w: '正文框工具栏 → 「本地化图片」',
        d: '如果正文里粘了别人网站的图片地址，这个按钮会把它们逐张下载到你的站、转成 webp、'
          + '再把地址替换掉。下载失败的那几张保持原样，不会丢。',
      },
    ])
    + note('why', '为什么要转：手机拍的原图常常 3–5MB，一篇文章放 10 张就是 40MB，'
      + '读者用流量打开会以为你的站坏了。webp 同样清晰但小得多，现在的浏览器全都认。')
    + note('warn', '上传有大小上限（单张 12MB）。超过的话先把图缩小一点再传 —— '
      + '手机截图和相机原图最容易超。')}`);
}

function commentsSec() {
  return sec('comments', '09', '管评论',
    steps([
      {
        t: '看待审的',
        w: '后台 → 内容 → 评论',
        d: '左边菜单里「评论」右边的数字，就是等你处理的条数。点进去默认只看待审的。',
      },
      {
        t: '通过 / 标垃圾 / 删除',
        w: '每一条评论右边的按钮',
        d: '「通过」：它才会出现在文章下面。<br>'
          + '「垃圾」：收进垃圾箱，前台不显示，也不通知对方。<br>'
          + '「删除」：直接删掉。<br>'
          + '拿不准就先通过 —— 一条正常的留言被拦下来，比一条广告多留一会儿更伤。',
      },
      {
        t: '一次处理好几条',
        w: '列表上方的批量操作',
        d: '勾上多条，选「批量通过」或「批量标垃圾」，一次处理完。',
      },
      {
        t: '关掉某一篇的评论',
        w: '文章编辑页 → 右栏',
        d: '编辑那篇文章时把「允许评论」取消掉，这一篇下面就只剩已通过的旧评论、不再收新的。',
      },
    ])
    + note('tip', '评论处理有个小技巧：判断一条是广告，看它有没有具体的上下文。'
      + '真的读者会提到你文章里的内容（"你说的那泡"），广告只夸你"博客很棒，欢迎回访"。'));
}

function pagesSec() {
  return sec('pages', '10', '做「关于我」「联系我」这样的独立页',
    `<p class="hp-lead">「页面」和「文章」的区别只有一个：文章按时间排在列表里，页面不会。
      页面有自己的固定地址，适合放「关于我」「投稿须知」「联系方式」。</p>
${steps([
      {
        t: '新建一个页面',
        w: '后台 → 内容 → 页面 → 新建',
        d: '填法和写文章一样：标题、别名、正文。没有分类和标签，因为它不进文章流。',
      },
      {
        t: '起个好记的别名',
        w: '编辑页 → 别名（URL）',
        d: '「关于我」用 ' + kbd('about') + '，地址就是 ' + kbd('你的地址/about.html') + '。'
          + '别名只用小写字母、数字和减号，别用中文。',
      },
      {
        t: '让它出现在导航里',
        w: '保存之后到前台看',
        d: '页面建立后会自动出现在前台顶部导航里。想调顺序或者藏起来，'
          + '在页面列表里能找到对应开关。',
      },
    ])
    + note('tip', '第一篇页面建议就写「关于我」：你是谁、在哪儿、为什么开这个博客。'
      + '这一段是读者决定要不要继续看你的关键，比任何排版都重要。')}`);
}

function lookSec() {
  return sec('look', '11', '改博客名、简介和样子',
    steps([
      {
        t: '改博客名和一句话简介',
        w: '后台 → 内容 → 博客设置',
        d: '博客名显示在浏览器标签页和页头（最多 40 字）；一句话简介用在首页副标题和搜索结果里'
          + '（最多 120 字）。改完点保存，**前台立刻生效**，不用重启。',
      },
      {
        t: '看到自己的地址和后台地址',
        w: '同一个页面的「地址」那一段',
        d: '博客地址、后台地址、开通时间、状态都在这儿。'
          + '这一段也是"想换地址"的说明处 —— 换地址会影响别人的收藏，所以需要找站长处理。',
      },
      {
        t: '主题和配色',
        w: '由站长统一设置',
        d: '配色是全站统一的（不是每个博客一套），所以「主题与色系」这个菜单只出现在站长后台。'
          + '你想换，跟站长说一声。',
      },
    ])
    + note('why', '为什么配色不能自己挑：这套系统的配色是"全站一套色系"，'
      + '换色会同时影响论坛、博客集、统计等几个站，所以只给站长开。博客名、简介、内容这些'
      + '**只属于你**的东西，全部由你自己决定。'));
}

function phoneSec() {
  return sec('phone', '12', '手机上写',
    `<p class="hp-lead">后台在手机上能用，和电脑上是同一套，不用装 App。</p>
${steps([
      {
        t: '用手机浏览器打开后台地址',
        w: '你的名字.chake.org/admin',
        d: '登录后左边菜单会收起来，点左上角的三条横线展开。',
      },
      {
        t: '写文章',
        w: '同上，路径完全一样',
        d: '手机上写长文会比较累，建议：标题和要点先在手机上记下来，回头在电脑上展开。'
          + '插图直接用相机拍的图也行，会自动转 webp 并压小。',
      },
    ])
    + note('tip', '手机上传照片比电脑方便得多 —— 拍了茶汤直接拖进正文，比导到电脑再传快。')}`);
}

function faqSec() {
  const items = [
    ['我点的按钮没反应 / 页面一直转',
      '先刷新一次（Ctrl+R 或下拉刷新）。还不行就退出重新登录 —— 登录状态过期时，'
      + '后台会静默失败，看起来像"点了没反应"。仍然不行，把页面地址发给站长。'],
    ['我写的字发出来变成了别的样子',
      '多半是被 Markdown 符号吃了。比如你写 "2 * 3 * 4" 中间那两个星号会被当成斜体标记。'
      + '解法：把星号换成 ×，或者用反引号包起来写成 <code>2 * 3 * 4</code>。'
      + '想看真实效果，写的时候点「预览渲染效果」。'],
    ['图片传不上去',
      '三种可能：① 单张超过 12MB —— 先缩小；② 网络断了 —— 重试一次；'
      + '③ 格式不是图片（比如把 .heic 改了后缀名，其实是别的文件）。'
      + 'iPhone 的 HEIC 建议先在相册里导出成 JPG。'],
    ['我的文章在博客首页看不到',
      '按顺序检查三件事：① 状态是不是「已发布」（草稿只有你自己看得见）；'
      + '② 发布时间是不是填到了未来；③ 首页是不是按分类筛选过了。'
      + '最快的验证办法：打开 ' + kbd('你的地址/latest') + '，那里是全部文章，不受首页设置影响。'],
    ['忘了密码',
      '在登录页点「忘记密码」按提示重置。收不到邮件的话找站长手动处理 —— '
      + '不要注册一个新账号，你的博客绑在老账号上。'],
    ['能不能把地址从 a.chake.org 换成 b.chake.org',
      '能，但要让站长操作：旧地址需要留一个跳转，否则别人收藏的旧链接、'
      + '搜索引擎记住的地址全部失效。自己改不了，是有意这样设计的。'],
    ['分类删了，文章会不会跟着没',
      '不会。文章还在，只是不再属于那个分类。删之前系统会再问你一次。'],
    ['标签太多了，看着乱',
      '标签页可以删。只删标签本身，文章内容一个字都不动。'
      + '建议只留你真会用第二次的那些。'],
    ['别人能看到我草稿吗',
      '不能。草稿和私密都只有你自己在后台里看得见，前台连地址都不存在（打开是 404）。'],
    ['我的博客会被搜索引擎收录吗',
      '会。不用做任何设置。想确认的话，去搜索引擎搜 "site:你的地址" 看看。'
      + '刚发布的文章一般几天到两周才被收进去。'],
    ['一篇文章能同时属于两个分类吗',
      '能，勾多个就行。但建议主要归属一个 —— 读者在分类页看到同一篇出现两次，会觉得系统乱了。'],
    ['我想把文章搬到别的博客',
      '现在没有一键搬家的功能。可行的办法是复制正文，在新博客里新建一篇粘贴过去。'
      + '图片地址是公共的，粘贴过去还能显示。'],
  ];
  return sec('faq', '13', '常见问题',
    `<p class="hp-lead">这些是新人最常撞到的坑，按遇到麻烦时的顺序排的。</p>
<div class="hp-faq">${items.map(([q, a]) => `<details class="hp-faq-i">
  <summary>${esc(q)}</summary>
  <div class="hp-faq-b">${a}</div>
</details>`).join('')}</div>`);
}

function endSec() {
  return `<section class="hp-sec hp-end" id="end">
  <h2 class="hp-h2"><span class="hp-num">14</span>还不行怎么办</h2>
  <p class="hp-lead">如果上面都试过了还是卡住，别自己反复试 —— 直接找站长，把这两样东西一起发过去，能省下几轮来回：</p>
  <ul class="hp-ul">
    <li>你当时打开的**页面地址**（浏览器地址栏那一整串）</li>
    <li>你点了什么、期望看到什么、实际看到了什么（一句话就够）</li>
  </ul>
  <p class="hp-lead">有了这两样，多数问题看一眼就能定位。没有的话只能猜。</p>
</section>`;
}

/* ── 样式 ───────────────────────────────────────────────────────────────
 * ★ 内联而不是写进共用 CSS：
 *   这些类只服务于这一页，塞进 tokens/blocks 会让另外几个站多背一份死代码。
 * ★ 只用 token 变量，不写死颜色 —— 后台切色系时这一页要跟着变。
 * ★ 中文排版：正文 17px / 行高 1.9（汉字没有西文的 x-height 补偿，
 *   15px 在手机上会糊成一团）；小标题字重 600（雅黑只有常规/粗体两档，
 *   500 会被渲染成常规，白改）。
 */
const CSS = `
.hp{ --hp-w: 760px; --hp-gap: 26px; }
.hp *{ box-sizing: border-box; }
.hp-wrap{ display:grid; grid-template-columns: 212px minmax(0,1fr); gap: 40px;
  max-width: 1060px; margin: 0 auto; padding: 26px 20px 80px; align-items: start; }
@media (max-width: 900px){ .hp-wrap{ grid-template-columns: minmax(0,1fr); gap: 0; padding-top: 12px; } }

/* 目录 */
.hp-toc{ position: sticky; top: 18px; }
.hp-toc-t{ font-size: 13px; font-weight: 700; letter-spacing: .08em; color: var(--ink-3);
  text-transform: uppercase; margin: 0 0 10px; }
.hp-toc ol{ list-style: none; margin: 0; padding: 0; }
.hp-toc li{ margin: 0 0 1px; }
.hp-toc a{ display: flex; gap: 8px; align-items: baseline; padding: 6px 8px;
  border-radius: var(--r-sm); color: var(--ink-2);
  /* ★ 可点必须在静止态就看得出来（老吕的硬规范，2026-11-16）：
     只用 hover 变色的链接 = 让读者拿鼠标试探。这里走"正文内链接"那一档 ——
     常驻细下划线（半透明，不抢正文），hover 时才加深加粗。 */
  text-decoration: underline; text-decoration-color: var(--line-3);
  text-underline-offset: 3px; text-decoration-thickness: 1px;
  border-left: 2px solid transparent; }
.hp-toc a:hover{ background: var(--brand-dim); color: var(--brand-ink); border-left-color: var(--brand);
  text-decoration-color: currentColor; }
.hp-toc-n{ font-size: 11.5px; color: var(--ink-4); font-variant-numeric: tabular-nums; }
@media (max-width: 900px){
  .hp-toc{ position: static; margin: 0 0 22px; border: 1px solid var(--line); border-radius: var(--r-lg);
    padding: 12px 14px; background: var(--card); }
  .hp-toc ol{ columns: 2; column-gap: 18px; }
}

/* 正文 */
.hp{ color: var(--ink); font-size: 17px; line-height: 1.9; }
.hp-sec{ margin: 0 0 52px; scroll-margin-top: 16px; }
.hp-hero{ padding: 14px 0 8px; }
.hp-kicker{ font-size: 12.5px; font-weight: 700; letter-spacing: .12em; color: var(--brand);
  text-transform: uppercase; margin: 0 0 8px; }
.hp-h1{ font-size: 32px; line-height: 1.35; font-weight: 700; letter-spacing: -.01em;
  margin: 0 0 14px; color: var(--ink); }
.hp-h2{ font-size: 23px; line-height: 1.4; font-weight: 700; margin: 0 0 14px;
  padding: 0 0 12px; border-bottom: 1px solid var(--line); color: var(--ink);
  display: flex; align-items: center; gap: 12px; }
.hp-num{ font-size: 13px; font-weight: 700; color: var(--brand); font-variant-numeric: tabular-nums;
  background: var(--brand-dim); border-radius: var(--r-sm); padding: 3px 8px; flex: none; }
.hp-h3{ font-size: 17px; font-weight: 700; margin: 0 0 4px; line-height: 1.6; }
.hp-lead{ color: var(--ink-2); margin: 0 0 18px; }
.hp-lead-lg{ font-size: 17.5px; line-height: 1.85; }
.hp-p{ color: var(--ink-2); }
.hp-p ul{ margin: 8px 0; }
.hp-sec-start .hp-lead{ margin-bottom: 22px; }
.hp a{ color: var(--brand-ink); text-decoration: underline;
  text-decoration-color: var(--brand-line); text-underline-offset: 3px; }
.hp a:hover{ text-decoration-color: currentColor; }
.hp-ul{ margin: 10px 0 10px 0; padding-left: 22px; color: var(--ink-2); }
.hp-ul li{ margin: 4px 0; }

/* 首屏卡片 */
.hp-cards{ display: grid; grid-template-columns: repeat(2, minmax(0,1fr)); gap: 12px; margin: 0 0 24px; }
@media (max-width: 620px){ .hp-cards{ grid-template-columns: minmax(0,1fr); } }
.hp-card{ display: block; padding: 15px 16px; border: 1px solid var(--line); border-radius: var(--r-lg);
  background: var(--card); text-decoration: none; color: var(--ink); transition: border-color .15s, transform .15s; }
/* 整卡即链接：标题用主色 + 常驻箭头，静止态就能看出是能点的（老吕硬规范第 2 档） */
.hp-card b{ display: block; font-size: 16px; margin-bottom: 4px; color: var(--brand-ink); }
.hp-card b::after{ content: " →"; color: var(--brand); font-weight: 700; }
.hp-card span{ display: block; font-size: 14.5px; line-height: 1.7; color: var(--ink-3); }
.hp-card:hover{ border-color: var(--brand); transform: translateY(-1px); }
.hp-cta{ margin: 26px 0 0; }
.hp-btn{ display: inline-flex; align-items: center; gap: 8px; height: 42px; padding: 0 20px;
  background: var(--brand); color: #fff; border-radius: var(--r); font-weight: 700;
  text-decoration: none; }
.hp-btn:hover{ background: var(--brand-deep); }

/* 步骤 */
.hp-steps{ list-style: none; margin: 0; padding: 0; counter-reset: hp; }
.hp-steps li{ display: grid; grid-template-columns: 34px minmax(0,1fr); gap: 14px;
  padding: 0 0 22px; position: relative; }
.hp-steps li:not(:last-child)::before{ content: ""; position: absolute; left: 16px; top: 34px;
  bottom: 0; width: 1px; background: var(--line); }
.hp-step-n{ width: 34px; height: 34px; border-radius: 50%; background: var(--brand-dim);
  color: var(--brand-ink); font-size: 14px; font-weight: 700; display: flex;
  align-items: center; justify-content: center; flex: none; }
.hp-step-b{ padding-top: 3px; }

/* 「在哪儿」面包屑 */
.hp-where{ display: flex; flex-wrap: wrap; align-items: center; gap: 5px; margin: 0 0 7px;
  font-size: 13.5px; color: var(--ink-3); line-height: 1.6; }
.hp-where b{ font-weight: 400; color: var(--ink-2); background: var(--box);
  border: 1px solid var(--line); border-radius: var(--r-sm); padding: 1px 7px; }
.hp-where-i{ color: var(--brand); font-size: 12px; }
.hp-sep{ color: var(--ink-4); }

/* 提示块 */
.hp-note{ margin: 16px 0 0; padding: 12px 14px; border-radius: var(--r); font-size: 15.5px;
  line-height: 1.8; color: var(--ink-2); border-left: 3px solid var(--brand); background: var(--box); }
.hp-note-t{ display: block; font-size: 13px; letter-spacing: .04em; margin-bottom: 3px; color: var(--brand-ink); }
.hp-tip{ border-left-color: var(--ok); } .hp-tip .hp-note-t{ color: var(--ok); }
.hp-warn{ border-left-color: var(--warn); background: var(--warn-dim); } .hp-warn .hp-note-t{ color: var(--warn); }
.hp-why{ border-left-color: var(--ink-4); } .hp-why .hp-note-t{ color: var(--ink-3); }

/* 表格 */
.hp-table-wrap{ overflow-x: auto; margin: 0 0 8px; border: 1px solid var(--line); border-radius: var(--r-lg); }
.hp-table{ border-collapse: collapse; width: 100%; font-size: 15.5px; }
.hp-table th, .hp-table td{ padding: 10px 13px; text-align: left; vertical-align: top;
  border-bottom: 1px solid var(--line-2); line-height: 1.75; }
.hp-table th{ background: var(--box); font-weight: 700; font-size: 14px; color: var(--ink-2); white-space: nowrap; }
.hp-table tr:last-child td{ border-bottom: 0; }
.hp-table td b{ color: var(--brand-ink); }

/* 分类 vs 标签 */
.hp-vs{ display: grid; grid-template-columns: repeat(2, minmax(0,1fr)); gap: 12px; margin: 0 0 22px; }
@media (max-width: 620px){ .hp-vs{ grid-template-columns: minmax(0,1fr); } }
.hp-vs-c{ border: 1px solid var(--line); border-radius: var(--r-lg); padding: 14px 16px; background: var(--card); }
.hp-vs-c b{ font-size: 16px; color: var(--brand-ink); }
.hp-vs-c p{ margin: 6px 0 0; font-size: 15px; line-height: 1.8; color: var(--ink-2); }
.hp-vs-x{ color: var(--ink-3) !important; font-size: 14px !important; }

/* Markdown 对照 */
.hp-md{ border: 1px solid var(--line); border-radius: var(--r-lg); overflow: hidden; margin: 0 0 8px; }
.hp-md-head{ display: grid; grid-template-columns: 96px minmax(0,1fr) minmax(0,1fr); gap: 0;
  background: var(--box); font-size: 12.5px; font-weight: 700; color: var(--ink-3);
  letter-spacing: .04em; border-bottom: 1px solid var(--line); }
.hp-md-head > div{ padding: 9px 12px; }
.hp-md-row{ display: grid; grid-template-columns: 96px minmax(0,1fr) minmax(0,1fr);
  border-bottom: 1px solid var(--line-2); }
.hp-md-row:last-child{ border-bottom: 0; }
.hp-md-name{ padding: 12px; font-size: 14.5px; font-weight: 700; color: var(--ink); background: var(--paper); }
.hp-md-src{ padding: 12px; border-left: 1px solid var(--line-2); border-right: 1px solid var(--line-2);
  min-width: 0; }
.hp-md-src pre{ margin: 0; padding: 9px 11px; background: var(--box); border-radius: var(--r-sm);
  overflow-x: auto; font-size: 12.5px; line-height: 1.65; font-family: ui-monospace, Menlo, Consolas, monospace;
  color: var(--ink-2); white-space: pre; }
.hp-md-src code{ font-size: inherit; }
.hp-md-use{ margin: 7px 0 0; font-size: 13.5px; line-height: 1.7; color: var(--ink-3); }
.hp-md-out{ padding: 12px; min-width: 0; }
.hp-md-rendered{ font-size: 15px; line-height: 1.75; color: var(--ink); }
/* 预览区里的块级元素要压小，否则一个 h2 比行高还高，整张表看着像坏了一半 */
.hp-md-rendered > :first-child{ margin-top: 0; }
.hp-md-rendered > :last-child{ margin-bottom: 0; }
.hp-md-rendered h1, .hp-md-rendered h2, .hp-md-rendered h3,
.hp-md-rendered h4, .hp-md-rendered h5, .hp-md-rendered h6{
  font-size: 16px; font-weight: 700; margin: 0 0 6px; line-height: 1.5; border: 0; padding: 0; }
.hp-md-rendered p{ margin: 0 0 6px; }
.hp-md-rendered ul, .hp-md-rendered ol{ margin: 0 0 6px; padding-left: 20px; }
.hp-md-rendered blockquote{ margin: 0; padding: 4px 0 4px 11px; border-left: 2px solid var(--line-3);
  color: var(--ink-2); }
.hp-md-rendered table{ border-collapse: collapse; font-size: 13.5px; }
.hp-md-rendered th, .hp-md-rendered td{ border: 1px solid var(--line); padding: 3px 7px; }
.hp-md-rendered pre{ margin: 0; padding: 6px 8px; background: var(--box); border-radius: var(--r-sm);
  font-size: 12px; overflow-x: auto; }
.hp-md-rendered code{ font-size: 12.5px; background: var(--box); padding: 1px 4px; border-radius: 3px; }
.hp-md-rendered img{ max-width: 100%; height: auto; border-radius: var(--r-sm); }
.hp-md-rendered hr{ border: 0; border-top: 1px solid var(--line); margin: 8px 0; }
.hp-md-rendered del{ color: var(--ink-3); }
@media (max-width: 760px){
  .hp-md-head{ display: none; }
  .hp-md-row{ grid-template-columns: minmax(0,1fr); }
  .hp-md-name{ background: var(--box); padding: 8px 12px; font-size: 14px; }
  .hp-md-src{ border-left: 0; border-right: 0; border-top: 1px solid var(--line-2); padding-top: 10px; }
  .hp-md-out{ border-top: 1px dashed var(--line-2); padding-top: 10px; }
  .hp-md-out::before{ content: "显示成 →"; display: block; font-size: 12px; color: var(--ink-4); margin-bottom: 4px; }
}

/* FAQ */
.hp-faq{ border: 1px solid var(--line); border-radius: var(--r-lg); overflow: hidden; }
.hp-faq-i{ border-bottom: 1px solid var(--line-2); background: var(--card); }
.hp-faq-i:last-child{ border-bottom: 0; }
.hp-faq-i summary{ cursor: pointer; padding: 13px 16px; font-size: 16px; font-weight: 700;
  color: var(--ink); list-style: none; display: flex; gap: 10px; align-items: flex-start; }
.hp-faq-i summary::-webkit-details-marker{ display: none; }
.hp-faq-i summary::before{ content: "＋"; color: var(--brand); font-weight: 700; flex: none; }
.hp-faq-i[open] summary::before{ content: "－"; }
.hp-faq-i[open] summary{ background: var(--box); }
.hp-faq-b{ padding: 2px 16px 15px 42px; font-size: 15.5px; line-height: 1.85; color: var(--ink-2); }
.hp-faq-b code{ background: var(--box); padding: 1px 5px; border-radius: 3px; font-size: 14px; }

/* 代码片段 */
.hp-code{ background: var(--box); border: 1px solid var(--line-2); border-radius: var(--r-sm);
  padding: 1px 6px; font-size: 14.5px; font-family: ui-monospace, Menlo, Consolas, monospace;
  color: var(--brand-ink); word-break: break-all; }
.hp-end{ border-top: 1px solid var(--line); padding-top: 32px; }
`;

/* ── 组装整页 ─────────────────────────────────────────────────────────── */

/** 把正文里的 **重点** 变成真加粗。
 *  只在「非代码」区做：<pre>/<code> 里的 Markdown 原文必须保持原样，
 *  否则速查表左边那一栏就演示不了「加粗是怎么打的」—— 会把示例本身吃掉。
 *  写正文时随手打 **…** 比手写 <b>…</b> 省事，也不容易漏掉收尾标签。 */
function emph(html) {
  const PROT = /(<pre[\s\S]*?<\/pre>|<code[\s\S]*?<\/code>|<!--[\s\S]*?-->)/g;
  return String(html).split(PROT)
    .map((seg, i) => (i % 2 ? seg : seg.replace(/\*\*([^*\n<>]{1,80})\*\*/g, '<b>$1</b>')))
    .join('');
}

/**
 * @param {object} ctx  { lang, origin, me }
 * @param {object} [opts] { single:true } —— 单站模式（laolv.org 这类"一个域名 = 一个博客"）。
 *   差别只有两处：目录第 2 项文案、第 1 节正文（没有「开通」这一步）。
 *   其余 13 节多租户与单站完全一致，共用同一份实现。
 */
function page(ctx, opts) {
  const c = ctx || {};
  const me = c.me || null;
  const single = !!(opts && opts.single);

  const body = emph(`<style>${CSS}</style>
<div class="hp">
<div class="hp-wrap">
  ${toc(single)}
  <main class="hp-main">
    ${startSec(me, single)}
    ${single ? ownSec(c.origin) : openSec()}
    ${mapSec()}
    ${writeSec()}
    ${mdSec()}
    ${catsSec()}
    ${tagsSec()}
    ${statusSec()}
    ${imageSec()}
    ${commentsSec()}
    ${pagesSec()}
    ${lookSec()}
    ${phoneSec()}
    ${faqSec()}
    ${endSec()}
  </main>
</div>
</div>`);

  return {
    body,
    title: '使用帮助',
    desc: '从开通、写第一篇、Markdown 格式到分类标签管理，一步一步带你上手。写的都是小白能照着做的话。',
    pageType: 'help',
    /* 帮助页自带两栏（目录 + 正文），再套站点侧栏会变成三栏，正文被挤成一条线。
       老吕的规矩：正文宽度只由 --wrap 定，所以这里必须关掉站点侧栏。 */
    noSide: true,
    canonical: (c.origin || '') + '/help',
  };
}

module.exports = { page, REV, MD_ITEMS };

# blogsrv —— 老吕博客（Node 重写版）

替换老站 `laolv.org`（PHP/YeCha）的前端。**URL 规则与老站完全一致**，
所以老站 2932 条已被收录的地址一条都不会 404。

零依赖：只用 `node:http` / `fs` / `path` / `node:sqlite`，`dependencies: {}`。

## 测试环境

| 项 | 值 |
|---|---|
| 域名 | `https://bbs.laolv.org`（CF 橙云 → 101.33.68.124） |
| 容器 | `blogsrv`（node:22-bookworm-slim，`myforum_default` 网络，内部 :3300） |
| 目录 | `/opt/blogsrv`（代码 + `data/content.db` + `data/uploads/`） |
| 反代 | 124 的 Caddy，`/opt/myforum/deploy/Caddyfile` 里的 `bbs.laolv.org` 块 |
| 证书 | 复用 `*.laolv.org` 泛域名（CF Origin CA，到 2041 年） |
| 重启 | `sh /opt/blogsrv/run-container.sh`（**必须带 `-w /app`**，否则 MODULE_NOT_FOUND 无限重启） |

## 数据

| 文件 | 内容 |
|---|---|
| `data/content.db` | 142 内容 + 1136 译文（8 语言 × 142）+ 395 标签 + 83 设置 + 20 评论 |
| `data/uploads/` | 201 个图片 / 39MB，**路径与老站一致**（`/uploads/2026/09/x.webp`） |

> `content.db` 必须是 **`journal_mode=delete`**（单文件），不能是 WAL。
> 容器以 `--read-only` 运行，WAL 模式需要写 `-shm` 文件 → `unable to open database file`。
> 转法：`node -e "const{DatabaseSync}=require('node:sqlite');const d=new DatabaseSync('data/content.db');d.exec('PRAGMA journal_mode=DELETE');d.exec('VACUUM')"`

## 目录

```
blogsrv/
├── server.js            入口：路由分发 + 静态资源 + 登录态
├── lib/
│   ├── md.js            Markdown 渲染（与老站 Markdown.php 逐字节一致，已用 1278 条正文验证）
│   ├── db.js            数据访问（只读连接）
│   ├── route.js         URL 解析（照抄 core/Router.php）
│   ├── layout.js        页面骨架 / 头部 / 侧栏块 / 页脚
│   ├── views.js         各页面正文渲染
│   ├── feed.js          RSS + sitemap（含 hreflang）
│   ├── i18n.js          界面文案（9 语言 × 201 key，来自老站 lang/*.php）
│   └── locales/ui.json  语言包
├── themes/
│   ├── laolv/           基准主题（博客版式）：theme.css + 无 views.js（用 lib/views.js 的基准实现）
│   ├── teadoc/          文档主题（学茶网版式）：theme.css + views.js（整函数覆盖）
│   └── palettes/        九套色系（跨主题共用，只覆盖 --brand*/--ink*/--bg/--panel）
├── public/              site 图标（favicon.ico 多尺寸 / svg / apple-touch / manifest）
├── tools/
│   ├── make-favicon.js  小尺寸 favicon 生成（线宽按尺寸反推，不然 16px 下白线消失）
│   ├── make-icons.js    SVG → PNG / ICO 批量
│   ├── mkico.py         多尺寸 ICO 打包（每档用各自优化过的 PNG）
│   ├── run-container.sh 容器启动（加固参数）
│   ├── add-bbs-caddy.py 给 Caddy 加 bbs 站点（带备份/校验/回滚）
│   ├── check-md.js      Markdown 一致性验收（JS vs 老站 PHP）
│   ├── dump-md.php      在服务器上用老站 PHP 渲染全部正文，作为标准答案
│   └── dump-lang.php    导出老站 9 个语言包
└── _logo-src/           logo 套件原始 SVG（龙藏体已轮廓化）
```

## 验收

```bash
# 1. Markdown 渲染与老站逐字节一致（需要 _ref/md-php.jsonl，见 tools/dump-md.php）
node tools/check-md.js

# 2. 老站全部 URL 可达（2932 条，6 并发约 3~8 分钟）
cd ../legacy-urls && node _verify.js https://bbs.laolv.org --concurrency 6
```

**已通过**：2932/2932 全可达（2924×200 + 8×302 到账号中心），0 失败。

## 与其它服务的关系

| 服务 | 关系 |
|---|---|
| accountd `:3200` | 登录态唯一真源。博客把访客 cookie 转发给 `/api/session`，超时 800ms 就按匿名处理（账号服务挂了不能拖死博客） |
| stat `:3100` | 页面插入采集代码。老站 `options.stats.foot` 指向已下线的 tj.51puer.com，新站用 `stats.origin` + `stats.site_id` 重写 |
| 老站 PHP | 过渡期并存。切流量前两者都读各自的数据，互不影响 |

## 主题：多个博客，各用各的一套（★ 本程序的大优点）

同一个程序可以同时跑很多个博客。每个博客有自己的版式、配色、页面结构，
**互相之间改不坏** —— 这不是"约定小心一点"，是**物理隔离**：

```
lib/views.js               = 基准主题 laolv 的 DOM（laolv 用它）
themes/<name>/views.js     = 该主题自己的 DOM，同名函数【整函数覆盖】
```

| 能力 | 怎么成立 |
|---|---|
| 改 A 站，B 站**字节不变** | 学茶网反复改版期间，laolv 首页始终 202002B、文章页 211404B |
| 加一个博客 = 加一个目录 | `themes/<name>/`（css + 可选 views.js）；没有覆盖的函数自动回退基准 |
| A 站的代码改不到 B 站 | laolv 进程 `require` 不到 `themes/teadoc/views.js`，物理上不可能 |
| 某一套主题能单独拿走 | 主题目录自包含（不引用 `shared/*`），色系是独立文件 |
| 主题写错不会打挂站 | `themeView()` 里 `try/catch` → 回退基准实现 |

**三条不许破的规矩**：

1. 视图差异只写在 `themes/<name>/views.js`，**不许**在 `lib/views.js` 里加 `if (主题名)` 分支
2. 主题视图文件**自包含**（自己 require），不向 `lib/views.js` 要闭包变量
3. 改了 `lib/*.js`（两站共用）→ **两个站都部署**，新增的依赖文件一起带上

完整条文（T1~T8）与踩过的坑见
[`docs/平台-主题视图层与多博客独立.md`](../docs/平台-主题视图层与多博客独立.md)。

验收（两站都要跑，判据不许绑死某一个站）：

```bash
node ../tmp/verify-2sites.js                                          # 13/13
BASE=https://laolv.org       node tools/check-smoke.js                # 102/102
BASE=https://test.xuecha.org node tools/check-smoke.js                # 102/102
```

**改样式前先读 [`docs/theme-spec.md`](docs/theme-spec.md)** —— 那里记了为什么这么写，
包括修掉的结构性 bug（目录与正文重叠）、对比度必须按实际底色算。

核心口径（不读文档也要守住）：

- 正文 17px / 1.78（移动 16px）、行宽 `38em`、段间距 ≥ 行高 0.8 倍
- 字重**只有 400 / 700**（Windows 雅黑只有这两档）
- 正文左对齐，不用 justify
- 输入框 ≥16px（否则 iOS 聚焦放大整页）
- 对比度按**实际底色**算，不是白底
- 文章页目录是 `.article-wrap` 的独立列，不是塞在 `.article` 里
- 宽度只由 `--wrap` / `--pad` 决定；「这页有没有左右栏」决定中栏宽度，不要微调 max-width

验收：

```bash
python <chinese-frontend>/scripts/audit_cn.py themes/laolv/theme.css --css-only   # FAIL 0
python <chinese-frontend>/scripts/audit_cn.py themes/teadoc/theme.css --css-only  # FAIL 0
```

## 未做

- 后台编辑器（内容编辑 / AI 翻译触发）—— 数据可读，写入路径还没做
- 评论提交（20 条历史评论已迁移，只是展示，没有提交接口）
- 用户中心的博客侧页面（收藏/笔记/批注都在老站，表是空的）

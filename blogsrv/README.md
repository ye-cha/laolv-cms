# blogsrv — 内容内核 + 后台 + 主题引擎

`laolvblog` 与 `laolvcom` 共用的那一层。博客和企业站不是两个程序，是同一份代码
装不同的模块：

```
modules: [core, content, blog]   → 博客
modules: [core, content, corp]   → 企业站
```

零运行时依赖：只用 `node:http` / `fs` / `path` / `node:sqlite`，`dependencies: {}`。
要求 **Node ≥ 22.5**（`node:sqlite` 从这个版本才稳定，不是 22.0）。

## 单独跑

```bash
cd blogsrv
CHANNEL_ADMIN_KEY=$(openssl rand -hex 24) \
SITE_CONFIG=../opensource/shells/blog/site.config.js \
node server.js            # → http://127.0.0.1:3300
```

| 变量 | 默认 | 说明 |
|---|---|---|
| `PORT` | `3300` | |
| `PUBLIC_ORIGIN` | `http://127.0.0.1:3300` | canonical / `og:url` / 邮件里的链接都从这里拼。**上公网必须设**，否则分享出去的卡片指着 localhost |
| `SITE_CONFIG` | 空 | 指向 `shells/*/site.config.js`，决定这个进程装哪些模块 |
| `CHANNEL_ADMIN_KEY` | 空 | 后台跨进程调用的共享密钥（论坛、统计的管理页要它） |

第一次访问走安装向导 `/install`，建的第一个账号自动是超管。
数据落在 `data/`：`content.db`（45 张表，见 `db/schema.sql`）+ `uploads/`。

## 三个改了会挂的工程约束

都是踩过的坑，不是"建议"：

**① `content.db` 必须是 `journal_mode=delete`，不能是 WAL。**
容器以 `--read-only` 运行时，WAL 模式要写 `-shm` 文件 → 启动直接
`unable to open database file`。转法：

```bash
node -e "const{DatabaseSync}=require('node:sqlite');const d=new DatabaseSync('data/content.db');d.exec('PRAGMA journal_mode=DELETE');d.exec('VACUUM')"
```

**② 容器挂代码目录时 `-w /app` 必须带上。**
不带的话工作目录是 `/`，`require('./lib/...')` 全部 MODULE_NOT_FOUND，
容器无限重启，而日志只有一行看不出原因。

**③ `lib/*.js` 是多站共用的。**
改它 → 装了这套内核的**每个站都要重新部署**，新增的依赖文件一起带上。
只部署一个站的现象是"另一个站的页面突然 500"。

## 目录

```
blogsrv/
├── server.js            入口：路由分发 + 静态资源 + 登录态
├── lib/                 116 个模块（内容、后台、主题引擎、i18n、支付、导出…）
├── themes/              12 套主题 + palettes（九套色系，跨主题共用）
├── public/              site 图标、静态资源
├── db/schema.sql        45 张表（没有数据，纯 DDL）
├── tools/               闸门与工具（见下）
└── data/                运行时数据（不进仓库：content.db + uploads/）
```

## 主题：多个博客，各用各的一套

同一个程序可以同时跑很多个博客。每个博客有自己的版式、配色、页面结构，
**互相之间改不坏** —— 不是"约定小心一点"，是物理隔离：

```
lib/views.js               = 基准主题的 DOM（没覆盖的函数走这里）
themes/<name>/views.js     = 该主题自己的 DOM，同名函数【整函数覆盖】
```

| 能力 | 怎么成立 |
|---|---|
| 改 A 站，B 站字节不变 | 两站同时改版，A 站的页面字节数不受 B 站影响 |
| 加一个博客 = 加一个目录 | `themes/<name>/`（css + 可选 `views.js`），没覆盖的函数自动回退基准 |
| A 站的代码改不到 B 站 | A 站进程 `require` 不到 B 站的主题目录，物理上不可能 |
| 某一套主题能单独拿走 | 主题目录自包含（不引用 `shared/*`），色系是独立文件 |
| 主题写错不会打挂站 | `themeView()` 里 `try/catch` → 回退基准实现 |

**三条不许破的规矩**：

1. 视图差异只写在 `themes/<name>/views.js`，**不许**在 `lib/views.js` 里加 `if (主题名)` 分支
2. 主题视图文件**自包含**（自己 require），不向 `lib/views.js` 要闭包变量
3. 改 `lib/*.js` → 所有站都部署

**改样式前先读 [`docs/theme-spec.md`](docs/theme-spec.md)** —— 那里记了为什么这么写，
包括修掉的结构性 bug（目录与正文重叠）、对比度必须按实际底色算。

## 中文排版口径（不读文档也要守住）

这套数字是实测出来的，不是审美偏好。改之前先知道自己在改什么：

- 正文 **17px / 1.78**（移动 16px）、行宽 **`38em`**、段间距 ≥ 行高 0.8 倍
- 字重**只有 400 / 700** —— Windows 雅黑只有这两档，写 500 会被替换成 400，看着"没生效"
- 正文左对齐，**不用 justify**（中英文混排会出现大片空洞）
- 输入框字号 ≥16px（否则 iOS 聚焦时整页放大）
- 对比度按**实际底色**算，不是按白底
- 文章页目录是 `.article-wrap` 的独立列，不是塞进 `.article` 里
- 宽度只由 `--wrap` / `--pad` 决定；「这页有没有左右栏」决定中栏宽度，不要逐页调 `max-width`

## 与其他服务的关系

| 服务 | 关系 |
|---|---|
| `accountd :3200` | 登录态唯一真源。博客把访客 cookie 转发给 `/api/session`，超时 800ms 就按匿名处理 —— 账号服务挂了不能拖死博客 |
| `stat2 :3100` | 页面插入采集代码，参数来自 `stats.origin` + `stats.site_id` |
| `bbssrv :3400` | 装了论坛模块时，后台的「论坛」页通过 `CHANNEL_ADMIN_KEY` 调它 |

## 验

```bash
node tools/check-smoke.js           # 冒烟：主要页面 200 + 关键文案在
node tools/check-p02-modules.js     # 模块门控：菜单/路由/个人中心三处
node tools/check-p11-shop.js        # 交易系统 14 项（真 RSA/AES 验签，只换微信服务器）
node tools/check-md.js              # Markdown 渲染一致性
node tools/check-i18n.js            # 界面文案缺漏
```

`tools/` 里还有一批 `dump-*.php` / `fix-*.js`，是历史上的**一次性迁移工具**，
做新部署用不到；留着是因为它们写的判据还在被人参考。

四壳整体验收在 `../opensource/tools/`（能不能起 / 登录链路 / 单壳是不是自己的站）。

## 已知限制

- **评论只有展示与后台管理**，访客提交接口没开放。
- **博客侧的用户中心页面**（收藏 / 笔记 / 批注）还没做，表是空的。
- **内容编辑器的 AI 翻译触发**没有；翻译数据在库里，触发入口未接。

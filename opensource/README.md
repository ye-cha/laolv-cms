# laolv 开源套件 · 一个内核，四个壳

**中文** · [English](README.en.md) · [English docs site](docs-en/index.html)

四款可以各自单独跑、也可以一起跑的个人建站程序：

| 产品 | 干什么 | 模块 | 默认端口 |
|---|---|---|---|
| **laolvblog** | 博客。文章、页面、评论、媒体库、6 款版式 | `blog` | 3300 |
| **laolvforum** | 论坛。板块、发帖、私信、举报、禁言、信任等级 | `bbs` | 3400 |
| **laolvstat** | 网站统计。29 张报表、受访域名、来源、访客画像 | `stat` | 3100 |
| **laolvcom** | 企业站。茶品/产品、案例、专页、留言、5 套官网主题 | `corp` | 3300 |

许可：**MIT**（见 `LICENSE`）。

---

## 一、为什么是「一个内核 + 四个壳」

一开始这是四个各自独立的程序，加起来 11 万行、415 个文件。真正的问题不是代码多，
而是**同一件事被写了四遍**：登录、媒体库、分类标签、后台框架、模块开关。
改一处忘三处，四个站的行为慢慢分叉。

所以改成：

```
        ┌──────────────── laolvcore（内核，一份代码）────────────────┐
        │  账号 · 权限 · 后台框架 · 媒体库 · 分类标签 · 模块开关      │
        │  主题引擎 · 审计 · 备份 · 导出 · 安装向导                  │
        └───────────────────────────┬───────────────────────────────┘
                                    │  四份 site.config.js
        ┌───────────────┬───────────┴──────────┬───────────────┐
     laolvblog       laolvforum            laolvstat        laolvcom
     modules:        modules:              modules:         modules:
     [blog]          [bbs]                 [stat]           [corp]
```

**一个壳 = 一份 `modules` 数组**。装的模块不同，后台菜单、线路由、个人中心页签
三处同时跟着变 —— 不需要注释掉代码，也不需要打包四份产物。

本仓库的 `shells/` 下就是这四份配置。想做一个「博客 + 论坛」的站，把 `bbs`
加进 `shells/blog/site.config.js` 的数组，重启即可。

---

## 二、不装后台就没有管理

这是整套设计的**硬约束**，不是界面上的隐藏。同时成立才作数：

1. **菜单按模块生成** —— `shared/modules.js` 的 `menuFor()` 只给出已装模块的菜单项。
2. **路由按模块拦截** —— `blogsrv/lib/installed.js` 的 `ROUTE_OWNER` 把每条后台路径
   映射到所属模块，没装就 404。只做第 1 条的现象是「菜单里没有，地址栏手打能进」。
3. **个人中心同理** —— `blogsrv/lib/uc.js` 的 `NAV.needs`，装 bbs 才有「我的帖子」，
   装 stat 才有「我的网站」。

三个阶段都测过（`node -e` 直接跑 `menuFor`，四个壳的菜单项分别是 16 / 12 / 12 / 26 项），
不是照着代码看出来的。

---

## 三、一个后台，可以切换

后台是**同一个壳**，装了哪几个频道，顶栏就给几个入口，一点就过去
（`blogsrv/lib/admin.js` 的 `channelBar()`）：

```
[站名]  [博客] [企业站] [论坛] [统计]     查看站点  使用帮助        ＋写文章  老吕 退出
```

- 只显示**真装了的**频道。
- 只有一个频道时整条不渲染 —— 单博客站的顶栏不该多出一排「只有我自己的切换器」。
- 当前所在频道是静态标签而不是链接（点了没反应的链接比没有链接更让人困惑）。
- 服务连不上时给红点，与左侧菜单的 `.am-down` 同一个意思。

个人侧统一走 `/my`（`/user`、`/account` 是历史地址，同一份实现）：

```
/my            总览（资料、改密码、跨频道计数）
/my/favorites  收藏          /my/notes        笔记与批注
/my/notifications 通知       /my/comments     我的评论
/my/messages   私信          /my/forum        我的帖子
/my/history    浏览历史      /my/sites        我的网站（装了 stat 才有）
```

---

## 四、起起来

### 1. 准备

**前提**：Docker（含 `docker compose`）。另外 `laolvctl` 是一个 Node 脚本，
所以要么装 **Node 22+**，要么用下面那条 Docker 命令替代——两种效果完全一样。

```bash
./laolvctl init
```

一条命令生成 `.env`：三个密钥自动填成随机值（24 字节 hex），`LAOLV_SRC`
自动指向仓库根（`opensource/` 的上一级），文件权限 600。密钥不会打印到终端。

<details>
<summary>没装 Node？用 Docker 跑同一条命令</summary>

```bash
# 在 opensource/ 目录里执行。容器里算不出宿主机路径，所以显式告诉它：
ABS="$(cd .. && pwd)"
docker run --rm -v "$ABS":/w -w /w/opensource \
  -u "$(id -u):$(id -g)" -e LAOLV_SRC="$ABS" \
  node:22-alpine node ./laolvctl init
```

`-e LAOLV_SRC` 这一项是必须的：没有它，`.env` 里会写进容器内的 `/w`，
宿主机上没有这个路径，接着 `docker compose up` 会报一个看不出原因的挂载错误。
在容器里 `laolvctl` 检测到这种情况会直接停下来，不会写错值。
</details>

<details>
<summary>想自己掌控密钥（或已经有 .env）</summary>

```bash
cp .env.example .env
# 必填三项（不填起不来，compose 里用的是 ${X:?...}，不是默认值）：
#   CHANNEL_ADMIN_KEY  = openssl rand -hex 24
#   BBS_ADMIN_KEY      = openssl rand -hex 24   ← 换一个，别与上面相同
#   STAT_SALT          = openssl rand -hex 24   ← 生成一次，之后永不改动
$EDITOR .env
```

`LAOLV_SRC` 要指向仓库根（含 `blogsrv/` `bbssrv/` `stat2/` `accountd/`）。
把 `opensource/` 单独拿出去的话，改成绝对路径。
</details>

### 2. 起

```bash
# 只做博客（core 是四壳共用的账号中心，任何组合都要带上）
docker compose --profile core --profile blog up -d

# 博客 + 官网
docker compose --profile core --profile blog --profile corp up -d

# 四款全要
docker compose --profile core --profile blog --profile forum --profile stat --profile corp up -d

# 上公网（按域名分流 + 自动证书）
docker compose --profile core --profile blog --profile proxy up -d
```

**本机自测不用起 caddy**，直接开回环端口：

| 壳 | 地址 |
|---|---|
| 账号 | http://127.0.0.1:8081 |
| 博客 | http://127.0.0.1:8082 |
| 论坛前台 | http://127.0.0.1:8083 |
| 论坛后台 | http://127.0.0.1:8084 |
| 统计 | http://127.0.0.1:8085 |
| 企业站 | http://127.0.0.1:8086 |

### 3. 建第一个账号

第一次访问会走安装向导（`/install`）。账号真源在 `accountd`，
四个壳共用一份 `users` 表 —— 这也是「一个账号登四个站」的实现方式。

---

## 五、目录

```
opensource/
├── LICENSE                  MIT
├── docker-compose.yml       全家桶 + 四个 profile
├── Caddyfile                按 Host 分流（域名走 .env，不写死）
├── .env.example             所有变量与「为什么它不能随便改」
└── shells/
    ├── blog/site.config.js   modules: [core, content, blog]
    ├── forum/site.config.js  modules: [core, content, bbs]
    ├── stat/site.config.js   modules: [core, content, stat]
    └── corp/site.config.js   modules: [core, content, corp]
```

内核在仓库其余目录：`blogsrv/`（后台与内容内核）、`shared/`（模块表，唯一真源）、
`accountd/`（账号）、`bbssrv/`（论坛）、`stat2/`（统计）。

---

## 六、几个刻意的取舍

**不开注册就不给注册。** 论坛的 `reports` / `messages` / `notifications` 三张表
在默认数据里是空的，审核队列与举报闭环没跑过真实流量 —— 所以在这些功能被真用过
之前，论坛壳的默认配置是**关闭开放注册**的。

**交易系统是实现了的，但要你自己填商户配置。** 订单、库存预留、优惠券、退款、
对账导出都在（`blogsrv/lib/pay/`），渠道做成「一个文件 + 一条注册」：
微信 Native / 微信 JSAPI / 支付宝电脑网站 / 支付宝手机网站 / 货到付款，
五个渠道各一个文件，加第六个不用改内核。**没填商户号时结账页不出现该渠道**
（不是点了报错）。闸门 `blogsrv/tools/check-p11-shop.js` 14 项，不 mock 适配器 ——
真 RSA 密钥、真 AES-GCM 解密、真验签，只把微信服务器换掉。

**统计的 `SALT` 一旦改了，历史就断了。** 访客 ID 是对 `salt + ip + ua` 做的哈希，
换盐等于把所有老访客识别成新访客。第一次部署生成一次，写进 `.env` 别动。

**时间存 UTC，展示时转北京时间。** 库里 `published_at` 是 UTC 秒级字符串，
页面上靠 `T.bj()` 加 8 小时再格式化。这样换时区、换服务器、导出 CSV 都不会整体偏 8 小时
（历史上踩过：`published_at` 存北京时间又被当 UTC 加了 8 小时，20:15 显示成次日 04:15）。
迁移老数据时要先把北京时间减 8 小时再入库。

---

## 七、备份：`laolvctl backup --all`

一个开源产品敢让你装，就得让你能把数据完整搬走。

```bash
# 五个库（账号 / 博客 / 企业站 / 统计 / 论坛）一次备完，落到 data/backups/<时间戳>/
node laolvctl backup --all --keep 7

# 只备一个
node laolvctl backup --db blog

# 看已有备份
node laolvctl list
```

- **每个库用 `VACUUM INTO` 取一致快照**，不是 `cp`。`cp` 一个正在写的 SQLite
  （WAL 模式下还有 `-wal`/`-shm`）会拿到**半截事务**，恢复时 `integrity_check` 报一堆错，
  而那一刻你只有这一份备份。
- **每个备份当场验**：`integrity_check` + 关键表行数，任一不符就判失败。
  备份没验 = 不知道有没有备份。
- **「四库同一时间点」的实话**：四个站是四个独立 SQLite 文件，**没有跨库事务**。
  能承诺的是"落在同一个备份窗口内"，窗口大小写在 `manifest.json` 的 `window_ms`，
  每库各自的 `snapshot_at` 也在里面。实测五个库的窗口约 **55ms**。
- 库不存在 = **跳过**，不算失败：只装两个壳的部署也能正常备份，cron 不会天天报红。

放一条 cron（示例，按需改时间）：

```cron
20 4 * * * cd /path/to/laolv-cms/opensource && node laolvctl backup --all --keep 14 >> /var/log/laolv-backup.log 2>&1
```

---

## 八、登录入口配在哪（两种模式，别配错）

登录页只有一个，但它在哪个域上，由 `PUBLIC_ORIGIN_BLOG` 决定：

| 配置 | 模式 | 行为 |
|---|---|---|
| **不配** | 单站（开源默认） | 登录页在**本站**渲染；密码照样转发给账号中心校验，会话种在本站域 |
| 配了（如 `https://example.com`） | 多站 | `/login`、`/register`、`/search` 等未登录跳转 **302 到那个域**，几个站共用一套登录态 |

- 配成跟 `PUBLIC_ORIGIN` 同一个地址会被自动折算成单站模式 —— 否则 `/login`
  会 302 到自己，浏览器直接报"重定向次数过多"。
- 账号只有一套（`accountd`）。单站模式**不是**第二套账号体系：
  密码比对、锁定、审计全在账号中心，统计站只是把会话种到自己的域上。
- `AUTH_LOCAL=1`（读共享的只读账号库）时不显示登录表单 —— 那种部署的会话
  只能由主站创建，给个提交不了的表单只是骗人。

---

## 九、状态

| 项 | 状态 |
|---|---|
| 四壳的模块门控（菜单 / 路由 / 个人中心） | 已实测，四个壳 16 / 12 / 12 / 26 项 |
| 后台频道切换条 | 已实测（多频道出现、单频道不出现） |
| `/my` 个人后台 | 已实测（三入口同一份实现，`/my` 为正式入口） |
| 全家桶 compose | **已实测**：四个壳各自 `docker compose up` 都能在 3 秒内打开 `/login`（闸门 `tools/check-g1-compose.sh`，7/7） |
| 登录链路 | **已实测**：`/login` 表单能提交、会话种在本站域、`/api/me` 认、错密码进不去（`tools/check-g1b-login.sh`，6/6） |
| 备份 | **已实测**：`laolvctl backup --all` 五个库、边写边备仍是一致快照（`tools/check-p1-8-backup.js`，7/7） |
| 论坛开放注册 | **不建议**，见第六节 |
| 交易系统 | **已实现**（订单/库存预留/优惠券/退款/对账/五个渠道，`check-p11-shop.js` 14/14）；商户配置要自己填 |

有问题请开 issue。要求里请写清：哪个壳（modules 是什么）、哪一步、期望与实际。

---

## 十、许可

**MIT**。见 `LICENSE`。

用、改、再发布、商用都可以，不用署名也不用付钱；只要求保留版权声明与许可原文。
没有「社区版 / 企业版」这种功能阉割 —— 仓库里这份代码就是线上跑的那份。

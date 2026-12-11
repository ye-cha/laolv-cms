# bbssrv/ — laolvforum 的**前台**进程

论坛是四款里唯一有**两个进程**的：前台（这个目录，默认 `3400`）渲染板块与帖子，
后台（`blogsrv` 的 forum 壳，默认 `8084`）管人、管版块、管举报。

```
浏览器 ──► 8083 ──► bbssrv:3400        前台：板块 / 帖子 / 私信 / 我的
       └─► 8084 ──► blogsrv:3300       后台：论坛管理（与 blogsrv 同一套后台框架）
```

**为什么前台不能并进 `blogsrv`**：论坛的读请求量级和博客不是一回事，
一个热门帖可能同时几百人在刷。放进同一个进程，一次论坛高峰就把后台一起拖慢。
分开之后前台崩了不影响你在后台改版块。

## 单独跑

```bash
cd bbssrv
BBS_ADMIN_KEY=<openssl rand -hex 24> node server.js     # → http://127.0.0.1:3400
```

第一次访问会看到空板块。数据在 `data/bbs.db`（SQLite，WAL）。

装好后**不要直接暴露到公网**：`3400` 是回环端口，对外应该经由 `docker-compose.yml`
里的 `caddy` 或你自己的 nginx。

## 配置（全部走环境变量，默认值一个都不改生产行为）

### 必填

| 变量 | 说明 |
|---|---|
| `BBS_ADMIN_KEY` | 后台 API 的共享密钥，后台（blogsrv）用它调这个进程。不设 = 后台调不通 |

### 站的身份（装成自己的站必须设这几项）

| 变量 | 默认 | 说明 |
|---|---|---|
| `BBS_SITE_NAME` | `老吕论坛` | 站名。出现在页头、`<title>`、页脚版权 |
| `BBS_SITE_TAGLINE` | 空 | 副标题 |
| `BBS_LOCAL_PAGES` | 关 | 设 `1`：页脚「关于 / 隐私政策 / 服务条款」指向站内，读 `data/pages/<slug>.html` |
| `BBS_BASE` | 空 | 子路径部署时的前缀（`/bbs`）。空 = 站点在根路径 |
| `BBS_NO_CHAN` | 关 | 设 `1`：顶栏**整条频道导航不渲染**（单站部署用） |

> ★ `BBS_SITE_NAME` 的默认值故意保留原样。生产站（bbs.laolv.org）没设这个变量，
> 靠的就是默认值 —— 把默认值改成中性的，等于给生产站改名。所以开源版由
> `docker-compose.yml` 显式传 `BBS_SITE_NAME=${BBS_SITE_NAME:-论坛}`，生产不走 compose，不受影响。

### 认证

| 变量 | 默认 | 说明 |
|---|---|---|
| `ACCOUNTD` | `http://127.0.0.1:3200` | 账号中心。会话校验问它 `/api/session` |
| `AUTH_LOCAL` | 关 | 设 `1`：不请求账号中心，直接查本库（只读挂载的部署用）。此时**不显示登录表单** |
| `AUTH_TIMEOUT_MS` | — | 会话校验超时，默认 800ms。账号中心慢于这个值会退化为匿名，且留痕 |

账号只有一套（`accountd`）。论坛不存密码。

### 首页与列表

`BBS_HOME_TITLE` / `BBS_HOME_SUB` / `BBS_HOME_CTA` / `BBS_HOME_FEED` / `BBS_TOPIC_MAX` /
`BBS_TOPIC_FIRST` / `BBS_RATE_OFF` / `BBS_THEME_COLOR` / `BBS_ICONS` / `BBS_MARK` /
`BBS_BACK_ORIGIN` / `BBS_BACK_LABEL` / `BBS_LANG_SWITCH` —— 见 `views/layout.js` 顶部注释，
每个都写清了"设了会怎样、不设是什么"。

## 页脚那三页

`data/pages/{about,privacy-policy,terms}.html`，随包给了三个中性占位文件，改内容即生效。
没放文件时 `staticPage()` 返回 404 —— 「指向一个死链」比「不挂」更糟，所以别只开开关不给文件。

## 验

```bash
node test/all.js          # 13 个测试文件，各自独立子进程（db.js 是单例，同进程会互相污染）
node tools/check-p05.js   # 各阶段闸门，p05…p23
```

发版前的四壳验收在 `../opensource/tools/`：`check-g1-compose.sh`（能不能起）、
`check-g1b-login.sh`（登录链路）、`check-g1c-pages.sh`（单壳页面是不是自己的站）。

## 已知限制

**默认关闭开放注册。** `reports` / `messages` / `notifications` 三张表在默认数据里是空的，
审核队列与举报闭环没跑过真实流量。在它们被真用过之前（见 `opensource/README.md` 第六节），
论坛壳的默认配置不给开放注册。

**邮件通知需要自己配 SMTP。** 没配 `SMTP_HOST` / `SMTP_PORT` / `SMTP_FROM` 时启动日志会
明说"邮件通知未启用"，不会静默失败。

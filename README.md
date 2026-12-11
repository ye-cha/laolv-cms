# laolv CMS

四款可以各自单独跑、也可以一起跑的个人建站程序。**一个内核 + 四个壳。**

| 壳 | 干什么 | 模块 | 端口 |
|---|---|---|---|
| **laolvblog** | 博客。文章、页面、评论、媒体库、6 款版式 | `blog` | 3300 |
| **laolvforum** | 论坛。板块、发帖、私信、举报、禁言、信任等级 | `bbs` | 3400 |
| **laolvstat** | 网站统计。29 张报表、受访域名、来源、访客画像 | `stat` | 3100 |
| **laolvcom** | 企业站。产品、案例、专页、留言、5 套官网主题 | `corp` | 3300 |

许可 **MIT**。

---

## 为什么是「一个内核 + 四个壳」

一开始这是四个各自独立的程序，加起来 11 万行、415 个文件。真正的问题不是代码多，
而是**同一件事被写了四遍**：登录、媒体库、分类标签、后台框架、模块开关。
改一处忘三处，四个站的行为慢慢分叉。

现在内核只有一份（`blogsrv/` 里的内容内核 + 后台 + `accountd/` 账号），
四款各自只是一份 `opensource/shells/*/site.config.js` 里的 `modules` 数组。

**装的模块不同，后台菜单、路由、个人中心三处同时跟着变。** 不装就没有那个菜单，
也不响应那个地址。不需要注释掉代码，也不是打包四份产物。

---

## 两分钟跑起来

```bash
cd opensource
./laolvctl init                                        # 生成 .env，密钥自动随机，LAOLV_SRC 自动指向仓库根
docker compose --profile core --profile blog up -d     # 只做博客
# docker compose --profile core --profile blog --profile forum --profile stat --profile corp up -d   # 四款全要
```

需要 Docker 和 **Node 22+**（`laolvctl` 是 Node 脚本）。没装 Node 的话，
`opensource/README.md` 里有一条等价的 Docker 命令，效果一样。

第一次访问走安装向导 `/install`，建的第一个账号自动是超管。
账号真源在 `accountd`，四个壳共用一份 `users` 表 —— 这就是「一个账号登四个站」。

**完整文档在 [`opensource/README.md`](opensource/README.md)**：目录结构、Caddy 按域名分流、
两种登录模式（账号中心 / 单机直读本站库）、备份与恢复、以及几条刻意的取舍。
英文文档：[`opensource/README.en.md`](opensource/README.en.md)，另有离线文档站 `opensource/docs-en/`。

更新记录见 [`CHANGELOG.md`](opensource/CHANGELOG.md)。

---

## 目录

```
opensource/        compose、Caddyfile、.env.example、四个壳的 site.config.js、文档、闸门
blogsrv/           内容内核 + 后台 + 主题引擎（laolvblog 与 laolvcom 共用）
bbssrv/            论坛（laolvforum）
stat2/             统计（laolvstat）
accountd/          账号中心（四壳共用）
shared/            模块表与前端产物的**真源**（改完跑 shared/gen-*.js 生成到各程序）
```

`shared/` 里的东西是生成源：各程序的 `lib/modules.js`、`lib/shell.js`、`lib/icons.js`
都是它生成的产物（文件头写着 AUTO-GENERATED）。**要改模块表或页头页脚，改 `shared/` 再跑生成器**，
不要直接改产物——下次生成会被覆盖。

---

## 验收方式

不靠"看代码觉得对"。发布前跑的是真容器里的闸门：

| 闸门 | 脚本 | 结果 |
|---|---|---|
| 四壳各自起得来 | `opensource/tools/check-g1-compose.sh` | **7/7**，四个壳的 `/login` 全部 1–3 秒内 200（门槛 60 秒） |
| 登录链路真的通 | `opensource/tools/check-g1b-login.sh` | **6/6**，建号→POST→cookie→`/api/me`→`/admin`→错密码被拒 |
| 英文文档完整 | `opensource/tools/check-docs-i18n.js` | 见脚本输出 |
| 备份能恢复 | `opensource/tools/check-p1-8-backup.js` | 见脚本输出 |

---

## 已知限制

- **交易系统（订单/支付/优惠券/退款）只有表结构，一行订单也没有。** 本版本不宣传"能做电商"。
- 论坛审核体系（举报闭环 / 信任等级 / 软删恢复）尚不完整，所以默认不开放注册
  （`reports` / `messages` / `notifications` 三张表没跑过真实流量）。
- 客户端自动更新、手机原生 App 不在本期范围。响应式 + 小程序够用。

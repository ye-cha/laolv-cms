# accountd —— laolv 账号中心

**一个用户中心：这套账号可以被任意多个站共用 —— 同域的子域也好，不同域也好。**

零依赖：只用 Node 内置的 `http` / `crypto` / `node:sqlite`，`dependencies` 是空对象。
不需要 `npm install`，不需要 MySQL，不需要 Redis。

---

## 为什么是「独立服务 + SQLite」而不是「塞进统计系统」

| 方案 | 问题 |
|---|---|
| 账号表放统计的 SQLite 里 | 博客要读账号，就得去连统计的库 —— 两个服务耦合，统计重启博客登录跟着抖 |
| 账号放 MySQL，Node 连它 | 需要 `mysql2`，破了零依赖 |
| **独立进程 + 自己一个 SQLite 文件** | 谁都能来问，但谁都改不了它的库；它挂了只影响登录，不影响统计采集 |

第三种的代价是每次校验会话多一次本地 HTTP（127.0.0.1，约 0.3ms）。这个代价换来的是
「统计和博客可以各自重启、各自升级，账号永远在线」。

---

## 部署结构

```
                    ┌──────────────────────────────┐
   浏览器 ──https──▶ │ nginx (example.com / stats.*)│
                    └───────┬──────────────┬───────┘
                            │              │
              /account-api/ │              │ /
                            ▼              ▼
                  ┌──────────────┐  ┌──────────────┐
                  │  accountd    │  │  stat / blog │
                  │ 127.0.0.1:3200│  │  各自端口    │
                  │ account.db   │◀─┤ 需要用户时来问│
                  └──────────────┘  └──────────────┘
                        ▲
                        │ Cookie: lvsess  Domain=.example.com
                        └── 浏览器在任一子域登录，其它子域自动是登录态
```

- 服务：`/path/to/accountd`，systemd 单元 `accountd.service`，只监听 `127.0.0.1:3200`
- 数据库：`/path/to/accountd/data/account.db`（SQLite，WAL）
- 反向代理：`https://example.com/account-api/*` → `http://127.0.0.1:3200/api/*`
- 会话 Cookie：`lvsess`，`Domain=.example.com`、`HttpOnly`、`Secure`、`SameSite=Lax`、30 天

**跨子域共享的全部秘密就是那个 `Domain=.example.com`** —— 不是加密、不是 token 交换。
浏览器只会把 cookie 发给匹配 Domain 的域，所以设成 `.example.com` 后，
`stats.example.com` 和 `example.com` 拿到的就是同一个 `lvsess`。

---

## 接口

前缀：直连 `http://127.0.0.1:3200`，经 nginx 为 `https://example.com/account-api`。

### 账号自身

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/health` `/api/health` | 健康检查（含 PHP 校验器可用性） |
| POST | `/api/register` | 注册申请：`username` `pw` `siteName`(必填) `siteUrl`(必填) `email` `nickname` `reason` |
| POST | `/api/login` | 登录：`login`（账号或邮箱）+ `pw` |
| POST | `/api/logout` | 登出，清 cookie |
| GET | `/api/session` | 当前登录态（**各站靠这个判断**） |
| POST | `/api/password` | 改密码：`old` + `pw`（改完踢掉其它设备，保留当前） |
| POST | `/api/profile` | 改资料：`nickname` `bio` `avatar` `website` `social` |
| GET | `/api/users/:id` | 公开资料（昵称/头像/签名，不含邮箱） |

### 超管（`role=admin`）

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/api/admin/users` | 列表，支持 `?kw=` 搜索、`?status=pending\|active\|disabled` |
| POST | `/api/admin/users` | 直接建号（密码留空自动生成并返回一次） |
| PATCH | `/api/admin/users/:id` | 审核 `approved` / 停用 `status` / 改角色 `role` / 改等级 `tier` / 重置密码 `pw` |
| DELETE | `/api/admin/users/:id` | 删号（级联删会话与站点归属） |
| GET | `/api/admin/stats` | 简况（用户数、待审核、在线、站点数） |

### 各站怎么接入

```js
// 1) 判断当前访客是谁：把他的 cookie 原样转发过来
const r = await fetch('http://127.0.0.1:3200/api/session', {
  headers: { cookie: req.headers.cookie || '' },
});
const { loggedIn, user } = await r.json();

// 2) 页面里的登录/注册表单直接 POST 到 /account-api/login
//    （同域，浏览器自动带 cookie，前端不用管跨域）
```

**不要自己实现登录。** 各站只做三件事：转发 cookie 问 `session`、把登录表单指到
`/account-api/login`、登出时调 `/account-api/logout`。

---

## 密码：scrypt 为主，bcrypt 自愈升级

| 来源 | 算法 | 处理 |
|---|---|---|
| 新注册 / 改密码 | **scrypt**（`node:crypto`，N=16384 r=8 p=1） | 直接验证 |
| 从 PHP 老站迁来的账号 | **bcrypt**（`$2y$10$…`，PHP 产的） | 登录时调一次系统 PHP 验，通过后**立刻改写成 scrypt** |

Node 内置 crypto 没有 blowfish，纯 JS 实现 bcrypt 需要硬编码 1042 个 S 盒常量，
写错了就是密码验证错误（这种 bug 上线后极难发现），不值得。

**必须知道的代价**：如果一个老账号**从未在新系统登录过**，而服务器的 PHP 被删掉了，
那它就验不了密码 —— 只能由管理员重置。

> 线上服务器有 PHP 8.3（给别的站用），所以迁过来的 4 个账号现在都能用老密码登录，
> 谁登录一次谁就永久独立。**老吕自己那个 admin 号登录一次，这件事就彻底解决了。**

---

## 运维

```bash
# 看账号
node tools/create-user.js --list

# 建号（密码留空自动生成并打印一次）
node tools/create-user.js --new boss --pw 'xxx' --role admin

# 重置密码（老站 bcrypt 账号在这台机器没 PHP 时的唯一出路）
node tools/create-user.js --reset laolv

# 审核 / 停用 / 启用 / 删号
node tools/create-user.js --approve 5
node tools/create-user.js --disable 5
node tools/create-user.js --delete 5

# 自测（35 条断言，会在库里造临时账号并自己清理）
node test/selftest.js

# 备份（一个文件，直接拷走即完整）
systemctl stop accountd && cp /path/to/accountd/data/account.db /backup/ && systemctl start accountd
# 或者不停机：
node -e "const{DatabaseSync}=require('node:sqlite');new DatabaseSync('/path/to/accountd/data/account.db').exec(\"VACUUM INTO '/backup/account.db'\")"
```

## 安全口径

- 连错 8 次锁 15 分钟（内存计数，重启清零 —— 攻击者控制不了你什么时候重启）
- 登录失败文案不区分「账号不存在」和「密码错」，且账号不存在时也照样跑一次哈希（防时序侧信道）
- 会话 token 32 字节随机，存在 `sessions` 表；改密码/停用/删号立刻失效
- `last_seen` 节流 5 分钟更新一次，避免每次请求都写 WAL
- 超管防锁死四条：不能停用自己 / 不能撤自己的超管 / 不能删自己 / 最后一个超管降不掉
- 审计表 `audit` 记录每一次注册、审核、改密、建号、删号（谁、什么时候、对谁）

## 已知边界

- 没有邮件通道：找回密码靠管理员 CLI 重置，不做「发送重置链接」
- 没有 2FA
- `sites` 表（账号 ↔ 站点归属）已建好但还没被统计系统写入，等 stat 接入时用

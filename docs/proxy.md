# 域名与 HTTPS

本机 `http://127.0.0.1:8082` 只适合自己看。给别人访问要解决三件事：域名、证书、程序得知道自己的对外地址。

第三件最容易被忽略，但它决定了很多「看起来像 bug」的行为：邮件里的链接、分享出去的地址、登录后跳回哪里。

## 先弄清三个地址

| 变量 | 是什么 | 配错会怎样 |
|---|---|---|
| `PUBLIC_ORIGIN` | 账号中心的对外地址（也是主站） | 登录后跳回 `localhost`，邮件里的链接打不开 |
| `BLOG_ORIGIN` / `BBS_ORIGIN` / `STAT_ORIGIN` / `CORP_ORIGIN` | 各频道的对外地址 | 页面 canonical 错、站内绝对链接错、跨站跳转失败 |
| `BLOG_HOST` / `BBS_HOST` / `STAT_HOST` / `CORP_HOST` | Caddy 用的域名 | 只影响 `proxy on`，手写 Nginx 时不读它 |

最小可用配置（单域名，博客）：

```
PUBLIC_ORIGIN=https://blog.example.com
BLOG_ORIGIN=https://blog.example.com
BLOG_HOST=blog.example.com
ACME_EMAIL=you@你的域名
```

多子域（四个频道各一个域名）时，`PUBLIC_ORIGIN` 写主站，其余各写各的：

```
PUBLIC_ORIGIN=https://www.example.com
BLOG_ORIGIN=https://blog.example.com
BBS_ORIGIN=https://bbs.example.com
STAT_ORIGIN=https://stat.example.com
CORP_ORIGIN=https://www.example.com

COOKIE_DOMAIN=.example.com
```

`COOKIE_DOMAIN` 写父域，四个子域才能共用一次登录。

## 方式一：Caddy 自动签证书（最省事）

前提三条，缺一不可：

1. 域名 A 记录指向这台机器；
2. 80 与 443 端口空着（没被别的 Nginx/Apache 占）；
3. `.env` 里 `*_HOST` 是真实域名，不是 `example.com` 占位值。

```bash
./laolvctl proxy on
```

它做三件事：叠加 `compose.proxy.yml` 起一个 Caddy 容器、读 `Caddyfile`（域名全部来自 `.env`）、自动申请 Let's Encrypt 证书。

```bash
./laolvctl proxy status    # 看 Caddy 有没有起来
./laolvctl proxy off       # 撤掉，退回纯回环端口
```

`laolvctl` 会先检查域名是不是占位值 —— 是 `example.com` 就直接拒绝，因为用占位域名申请证书必然失败，还容易被 Let's Encrypt 限流。

证书续期是 Caddy 自己做的，不用管。

## 方式二：挂到已有 Nginx 后面

服务器上已经有 Nginx（跑着别的站）时，不要再起 Caddy，直接用 Nginx 反代到回环端口。

```nginx
server {
    listen 443 ssl http2;
    server_name blog.example.com;

    ssl_certificate     /etc/letsencrypt/live/blog.example.com/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/blog.example.com/privkey.pem;

    client_max_body_size 20m;          # 上传图片，别用默认的 1m

    location / {
        proxy_pass http://127.0.0.1:8082;
        proxy_http_version 1.1;
        proxy_set_header Host              $host;
        proxy_set_header X-Real-IP         $remote_addr;
        proxy_set_header X-Forwarded-For   $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }
}
```

四个 `proxy_set_header` 都不能省：

- `Host` 丢了 → 程序认不出你在访问哪个站（多站同机时直接串站）；
- `X-Forwarded-Proto` 丢了 → 程序以为还是 http，会把 https 用户重定向回 http，形成循环；
- `X-Real-IP` 丢了 → 统计里所有访客都是 `127.0.0.1`，日志也看不出真实来源；
- `client_max_body_size` 太小 → 传图报 413，用户只看到「上传失败」。

## 多频道同机：反代要指向各自的端口

| 频道 | 反代目标 |
|---|---|
| 博客 | `127.0.0.1:8082` |
| 论坛前台 | `127.0.0.1:8083` |
| 论坛后台 | `127.0.0.1:8084` |
| 统计 | `127.0.0.1:8085` |
| 统计后台 | `127.0.0.1:8087` |
| 企业站 | `127.0.0.1:8086` |

论坛和统计是前后台分离的：**后台必须也挂在域名上**，否则管理员在公网点「管理」会跳到 `127.0.0.1:8084`，那只有服务器本机能开。

## 后台里的跨站块

博客后台的「统计 / 博客集 / 频道」几页是 iframe 嵌入。它们读这几个变量：

```
STAT_PUBLIC_ORIGIN=https://stat.example.com
DIR_PUBLIC_ORIGIN=https://blog.example.com
BLOG_PUBLIC_ORIGIN=https://blog.example.com
```

没配的时候，那几页会显示「没有这个站」的提示页，而不是嵌一个打不开的框 —— 这是刻意的：宁可告诉你没配，也不给你一个白屏。

## 登录回跳的白名单

程序只允许跳回自己的域名。白名单来自 `BACK_HOSTS`，默认是本机 + `PUBLIC_ORIGIN` 的域名。

多域名部署时显式写上，否则登录后跳回会被拦成首页：

```
BACK_HOSTS=example.com,www.example.com,blog.example.com,bbs.example.com,stat.example.com
```

## 常见问题

**打开域名后跳到 `127.0.0.1:8082`** —— `PUBLIC_ORIGIN` 还是回环地址。改成 `https://你的域名` 后重启容器。

**重定向循环 / 提示不安全** —— 反代没传 `X-Forwarded-Proto`，或者 `PUBLIC_ORIGIN` 写的是 `http://` 而实际是 https。

**502** —— 反代指向的端口没起。先 `docker compose ps` 确认容器在跑，再 `curl 127.0.0.1:8082` 从服务器本机试。

**证书签不下来** —— 域名没解析、80 端口被占、或者短时间反复申请被限流。先用 `curl -I http://你的域名` 确认 80 能到达。

**后台某几页是「提示页」** —— 上面说的 `*_PUBLIC_ORIGIN` 没配。

**上传大文件失败** —— 反代的 `client_max_body_size` 太小（Caddy 没有这个限制，Nginx 默认 1m）。

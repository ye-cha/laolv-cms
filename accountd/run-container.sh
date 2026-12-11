#!/bin/sh
# accountd —— 账号服务（laolv.org 的登录/注册/资料真源）
#
# ★ 为什么它必须和博客分开跑、而且必须在 124 上
#   老站（PHP/YeCha）那台上有个 PHP 版 accountd，博客一直通过
#   https://laolv.org/account-api/* 反代过去。一旦 laolv.org 指向新站，
#   这条反代就变成"自己打自己"（死循环），账号服务立刻消失 ——
#   登录/注册/用户中心全废。所以账号服务必须先在本机立起来，再切域名。
#
# ★ 为什么容器里要装 PHP
#   老站密码是 PHP 产的 bcrypt（$2y$10$…），Node 内置 crypto 没有 blowfish。
#   本服务的设计是「登录时用系统 PHP 验一次，通过后立刻改写为 scrypt」——
#   老用户无感、不用改密码，验过一次就永久脱离 PHP。
#   没有 PHP 的话，4 个老账号里"从没登录过"的几个就再也登不进来。
#   php-cli 只在这条升级路径上用，约 20MB，装一次即可（docker restart 不丢）。
#
# 重建容器后必须重跑下面的 apt 安装，否则启动日志会显示
#   php=不可用（bcrypt 账号需重置密码）
set -e

# ★ 跨频道管理接口密钥（2026-11-24）：备份要含所有频道、仪表盘要各频道数据，
#   六个容器必须用**同一个** CHANNEL_ADMIN_KEY。
#   从环境读，不写死在脚本里 —— 这个密钥能导走整个库，进了 git 就等于公开了。
: "${CHANNEL_ADMIN_KEY:?先 export CHANNEL_ADMIN_KEY=<和别的频道一致的值>}"

# ★ 内存上限（2026-12-04）：本机物理内存只 1.9G、swap 已用近 1G，
#   不设上限时任一容器失控会随机杀掉 caddy / blogsrv。
#   swap 故意给到 2 倍（256m 内存 + 256m 换出）：swap 等于内存时是**禁用换出**，
#   峰值一到就硬 OOM；留一半换出空间，冷页换出去比被杀好。
#   实测本服务常驻 9M，256M 有 28 倍余量。
: "${CHANNEL_ADMIN_KEY:?先 export CHANNEL_ADMIN_KEY=<和别的频道一致的值>}"

APP=/opt/accountd
NET=myforum_default

docker rm -f accountd 2>/dev/null || true

docker run -d --name accountd \
  --restart unless-stopped \
  --network $NET \
  -w /app \
  -e NODE_ENV=production \
  -e HOST=0.0.0.0 \
  -e PORT=3200 \
  -e CHANNEL_ADMIN_KEY="$CHANNEL_ADMIN_KEY" \
  -e DB_FILE=/app/data/account.db \
  -e PUBLIC_ORIGIN=https://laolv.org \
  -e COOKIE_DOMAIN=.laolv.org \
  -e DEVICE_AUTH="${DEVICE_AUTH:-off}" \
  -v $APP:/app \
  --memory 256m \
  --memory-swap 512m \
  node:22-bookworm-slim node server.js

# ★ DEVICE_AUTH 默认 off，开之前必须先登记设备，顺序不能换：
#     ① 本脚本（off）部署       ② 本人去 /admin/security 登记设备
#     ③ 确认设备列表里有         ④ DEVICE_AUTH=on 重建
#   反过来会死锁：改密码要设备 → 修它又要过 L3 → 也要设备。
#   开的时候：CHANNEL_ADMIN_KEY=xxx DEVICE_AUTH=on sh run-container.sh
#   救援：docker exec accountd node /app/tools/device-cli.js revoke-all --user <名字>

# 装 PHP（bcrypt 校验用）。已经装过的话 apt 会秒退。
docker exec accountd sh -c 'command -v php >/dev/null 2>&1 || (apt-get update -qq && apt-get install -y -qq php-cli)' || true
docker restart accountd >/dev/null

sleep 3
docker ps --filter name=accountd --format '  {{.Names}}  {{.Status}}'
docker logs accountd --tail 6 2>&1 | grep -E 'listening|db=|cookie=|php=' | sed 's/^/  /'

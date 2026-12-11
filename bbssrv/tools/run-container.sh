#!/bin/sh
# bbssrv —— 老吕论坛，bbs.laolv.org
#
# 与 stat / blogsrv 同一套路：宿主机没有 Node，一切跑容器。
#
# ★ 与前两个站的区别：论坛**要写库**（发帖/回帖），所以
#   代码 /app :ro（被注入也改不了程序）
#   数据 /app/data :rw（bbs.db + 以后的 uploads）
#   论坛用 WAL（一写多读）；stat 也是 WAL + data rw，这条路验证过。
#   如果哪天改成整个 /app:ro 而没单独挂 data，会报 unable to open database file。
#
# ★ 必须带 -w /app：不带的话 `node server.js` 会去找 /server.js → MODULE_NOT_FOUND
#   → 容器无限重启（stat 那边踩过两次）。
#
# ★ ACCOUNTD 走内网容器名，不能写 https://laolv.org/account-api ——
#   那是"经 CF 回到本机"的路，绕一圈还可能自己打自己。
set -e

# ★ 跨频道管理接口密钥（2026-11-24）：备份要含所有频道、仪表盘要各频道数据，
#   六个容器必须用**同一个** CHANNEL_ADMIN_KEY。
#   从环境读，不写死在脚本里 —— 这个密钥能导走整个库，进了 git 就等于公开了。
: "${CHANNEL_ADMIN_KEY:?先 export CHANNEL_ADMIN_KEY=<和别的频道一致的值>}"

APP=/opt/bbssrv
NET=myforum_default

docker rm -f bbssrv 2>/dev/null || true

docker run -d --name bbssrv \
  --restart unless-stopped \
  --network $NET \
  -w /app \
  -e NODE_ENV=production \
  -e HOST=0.0.0.0 \
  -e PORT=3400 \
  -e CHANNEL_ADMIN_KEY="$CHANNEL_ADMIN_KEY" \
  -e PUBLIC_ORIGIN=https://bbs.laolv.org \
  -e BLOG_ORIGIN=https://laolv.org \
  -e BBS_DB=/app/data/bbs.db \
  -e ACCOUNTD=http://accountd:3200 \
  -e AUTH_TIMEOUT_MS=800 \
  -v $APP:/app:ro \
  -v $APP/data:/app/data:rw \
  --read-only \
  --tmpfs /tmp:noexec,nosuid,size=32m \
  --user 1000:1000 \
  --cap-drop ALL \
  --security-opt no-new-privileges \
  --memory 256m \
  --memory-swap 512m \
  node:22-bookworm-slim \
  node server.js

sleep 3
docker ps --filter name=bbssrv --format '{{.Names}} {{.Status}}'

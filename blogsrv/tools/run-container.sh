#!/bin/sh
# blogsrv —— 老吕博客新站（Node 重写版），bbs.laolv.org 测试环境
#
# 与 stat 一样用容器跑（这台宿主机没有 Node，也不该为它装）。
#
# ★ 读写边界（2026-11-22 起有后台，需要写）
#   代码  /app      → :ro     只读。被注入也改不了程序。
#   数据  /app/data → :rw     可写。content.db + uploads（后台保存文章、传图都落这）。
#   要把 data 单独再挂一次 rw，因为 --read-only 会让整个根文件系统只读，
#   只有显式挂载的卷能写。两层挂在同一路径上，后挂的（rw）覆盖前面的（ro）。
#
# ★ 库必须是 journal_mode=delete
#   --read-only 下 WAL 要写 -shm 文件，会报 unable to open database file。
#   迁移时已经转过 delete，换机器时记得重新确认。
#
# 必须带 -w /app：不带的话 `node server.js` 会去找 /server.js → MODULE_NOT_FOUND
# → 容器无限重启（stat 那边踩过两次，这里提前写死）。
set -e

# ★ 跨频道管理接口密钥（2026-11-24）：备份要含所有频道、仪表盘要各频道数据，
#   六个容器必须用**同一个** CHANNEL_ADMIN_KEY。
#   从环境读，不写死在脚本里 —— 这个密钥能导走整个库，进了 git 就等于公开了。
: "${CHANNEL_ADMIN_KEY:?先 export CHANNEL_ADMIN_KEY=<和别的频道一致的值>}"

APP=/opt/blogsrv
NET=myforum_default

docker rm -f blogsrv 2>/dev/null || true

# ★ 两个 env 的来历，别改回去
#   ACCOUNTD：2026-11-22 从 https://laolv.org/account-api 改成内网直连 accountd:3200。
#     那个旧地址是「经 CF 回到老站」的路径，laolv.org 一旦指向本机就是自己打自己（死循环）。
#     本地账号库用的是老站 bcrypt 哈希，登录行为与老站一致，切换对用户无感。
#   THEME：只是兜底 —— 库里 blog.theme 有值就以库为准（后台「外观」可切）。
#     之前它排在 env 前面且模块加载时冻结，导致后台怎么点都不生效。
#
docker run -d --name blogsrv \
  --restart unless-stopped \
  --network $NET \
  -w /app \
  -e NODE_ENV=production \
  -e HOST=0.0.0.0 \
  -e PORT=3300 \
  -e CHANNEL_ADMIN_KEY="$CHANNEL_ADMIN_KEY" \
  -e CH_BBS=http://bbssrv:3400 -e CH_DIR=http://dirsrv:3611 \
  -e CH_CODE=http://codesrv:3600 -e CH_STAT=http://mini-stats:3100 \
  -e CH_ACCOUNT=http://accountd:3200 \
  -e PUBLIC_ORIGIN=https://bbs.laolv.org \
  -e CONTENT_DB=/app/data/content.db \
  -e UPLOAD_DIR=/app/data/uploads \
  -e ACCOUNTD=http://accountd:3200 \
  -e THEME=deepblue \
  -v $APP:/app:ro \
  -v $APP/data:/app/data:rw \
  --read-only \
  --tmpfs /tmp:noexec,nosuid,size=32m \
  --user 1000:1000 \
  --cap-drop ALL \
  --security-opt no-new-privileges \
  --memory 384m \
  --memory-swap 768m \
  node:22-bookworm-slim \
  node server.js

sleep 3
docker ps --filter name=blogsrv --format '{{.Names}} {{.Status}}'

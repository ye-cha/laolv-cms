#!/bin/sh
# mini-stats v2 · 安全加固启动脚本
#
# 目标（老吕的要求）：除了数据库，所有文件都不可写；数据库做访问隔离。
#
# 做到的几件事，逐条对应：
#
#   ① 根文件系统只读      --read-only      代码、模板、静态资源都改不了。
#                                            即使应用被拿下，也挂不了马、改不了页面。
#   ② 只有 data 目录可写   -v ...:/app/data:rw
#                                            这是唯一需要写的地方（SQLite）。
#   ③ 代码目录显式只读     -v ...:/app:ro   双保险：即使去掉 --read-only，
#                                            挂载本身还是 ro。
#   ④ 非 root 运行         --user 1000:1000  进程挂掉也拿不到 root。
#   ⑤ 去掉所有 capability  --cap-drop ALL    不需要 bind、不需要 raw socket。
#   ⑥ 禁止提权             no-new-privileges setuid 程序也提不了权。
#   ⑦ /tmp 独立内存盘      --tmpfs          不落盘、不可执行。
#   ⑧ 数据库权限 700/600   见下面 chmod     只有该 uid 能读，同机其他用户读不到。
#
# 用法：
#   sh tools/run-hardened.sh            # 用默认参数启动
#   sh tools/run-hardened.sh --dry-run  # 只打印将执行的命令
#
# 注意：SALT 必须与历史一致，否则原有 ip_hash 全部失效（历史 IP 数会突然归零）。

set -e

APP_DIR="${APP_DIR:-/opt/mini-stats-v2}"
NAME="${NAME:-mini-stats}"
NETWORK="${NETWORK:-myforum_default}"
UID_GID="${UID_GID:-1000:1000}"
SALT_KEEP="${SALT:-4e54fa8d6bef4d9aa183f1c0d4119d69}"
ORIGIN="${PUBLIC_ORIGIN:-https://stat.laolv.org}"
IMAGE="${IMAGE:-node:22-bookworm-slim}"

# 数据库目录权限：只有运行用户能进能读
chmod 700 "$APP_DIR/data" 2>/dev/null || true
chmod 600 "$APP_DIR"/data/*.db "$APP_DIR"/data/*.db-wal "$APP_DIR"/data/*.db-shm 2>/dev/null || true
chown -R "$UID_GID" "$APP_DIR/data" 2>/dev/null || true

CMD="docker run -d \
  --name $NAME \
  --restart unless-stopped \
  --network $NETWORK \
  --user $UID_GID \
  --read-only \
  --tmpfs /tmp:rw,noexec,nosuid,size=64m \
  --cap-drop ALL \
  --security-opt no-new-privileges \
  -w /app \
  -v $APP_DIR:/app:ro \
  -v $APP_DIR/data:/app/data:rw \
  -e HOST=0.0.0.0 \
  -e DB_FILE=/app/data/stats.db \
  -e SALT=$SALT_KEEP \
  -e PUBLIC_ORIGIN=$ORIGIN \
  $IMAGE node server.js"

if [ "$1" = "--dry-run" ]; then
  echo "$CMD"
  exit 0
fi

docker rm -f "$NAME" >/dev/null 2>&1 || true
eval "$CMD" >/dev/null
sleep 4
docker ps --filter "name=$NAME" --format '  状态: {{.Status}}  镜像: {{.Image}}'
docker inspect "$NAME" --format '  只读根: {{.HostConfig.ReadonlyRootfs}}  CapDrop: {{.HostConfig.CapDrop}}  用户: {{.Config.User}}'

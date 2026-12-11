#!/bin/sh

set -e

APP_DIR="${APP_DIR:-/opt/mini-stats-v2}"
NAME="${NAME:-mini-stats}"
NETWORK="${NETWORK:-myforum_default}"
UID_GID="${UID_GID:-1000:1000}"
SALT_KEEP="${SALT:-4e54fa8d6bef4d9aa183f1c0d4119d69}"
ORIGIN="${PUBLIC_ORIGIN:-https://stat.laolv.org}"
IMAGE="${IMAGE:-node:22-bookworm-slim}"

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

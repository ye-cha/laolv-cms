#!/bin/sh
set -e

: "${CHANNEL_ADMIN_KEY:?先 export CHANNEL_ADMIN_KEY=<和别的频道一致的值>}"

APP=/opt/dirsrv
NET=myforum_default

docker rm -f dirsrv 2>/dev/null || true

docker run -d --name dirsrv \
  --restart unless-stopped \
  --network $NET \
  -w /app \
  -e NODE_ENV=production \
  -e HOST=0.0.0.0 \
  -e PORT=3611 \
  -e CHANNEL_ADMIN_KEY="$CHANNEL_ADMIN_KEY" \
  -e DIR_DB=/app/data/dir.db \
  -e ACCOUNTD=http://accountd:3200 \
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
docker ps --filter name=dirsrv --format '{{.Names}} {{.Status}}'

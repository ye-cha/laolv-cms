#!/bin/sh
set -e

: "${CHANNEL_ADMIN_KEY:?先 export CHANNEL_ADMIN_KEY=<和别的频道一致的值>}"

APP=/opt/blogsrv
NET=myforum_default

docker rm -f blogsrv 2>/dev/null || true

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

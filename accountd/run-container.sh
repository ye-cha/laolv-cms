#!/bin/sh
set -e

: "${CHANNEL_ADMIN_KEY:?先 export CHANNEL_ADMIN_KEY=<和别的频道一致的值>}"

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

docker exec accountd sh -c 'command -v php >/dev/null 2>&1 || (apt-get update -qq && apt-get install -y -qq php-cli)' || true
docker restart accountd >/dev/null

sleep 3
docker ps --filter name=accountd --format '  {{.Names}}  {{.Status}}'
docker logs accountd --tail 6 2>&1 | grep -E 'listening|db=|cookie=|php=' | sed 's/^/  /'

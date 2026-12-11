#!/bin/bash

set -u
C=mini-stats
ROOT=/opt/mini-stats-v2
LOG=/var/log/mini-stats-masked.log

OUT=$(docker exec $C node /app/tools/mark-masked.js --apply 2>&1)
{
  echo "=== $(date -u '+%F %T UTC') ==="
  echo "$OUT" | grep -E '命中 vid|明细改为|删除假会话|行级备份|当天汇总'
} >> "$LOG"

if echo "$OUT" | grep -qE '明细改为 bot_masked：[1-9]'; then
  docker exec $C node /app/tools/reagg.js --apply --no-backup 2>&1 \
    | grep -E '明细 [0-9]+ 行|写入后|伪装流量判定' >> "$LOG"
  echo "已重建聚合" >> "$LOG"
else
  echo "无改动，跳过重算" >> "$LOG"
fi

ls -1t "$ROOT"/data/rollback/mask-*.json 2>/dev/null | tail -n +15 | xargs -r rm -f

if [ -f "$LOG" ] && [ "$(stat -c%s "$LOG")" -gt 2097152 ]; then
  tail -n 500 "$LOG" > "$LOG.tmp" && mv "$LOG.tmp" "$LOG"
fi

#!/bin/sh
set -u

set -a
. /etc/environment 2>/dev/null || true
set +a

NODE=/opt/node22/bin/node
APP=/opt/chake-blog
LOG=/var/log/chake-ai.log

if [ -f "$LOG" ] && [ "$(stat -c %s "$LOG" 2>/dev/null || echo 0)" -gt 2097152 ]; then
  mv -f "$LOG" "$LOG.1"
fi

cd "$APP" || exit 1
{
  echo "──── $(date '+%F %T')  $*"
  "$NODE" tools/ai-run.js "$@" 2>&1
  echo "──── rc=$?"
} >> "$LOG" 2>&1

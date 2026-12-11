#!/bin/sh
# mini-stats v2 每日备份：VACUUM INTO 一致性快照 -> integrity_check -> gzip -> 保留 14 天
# 由 /etc/cron.d/mini-stats-backup 每日 04:15 调用；手动执行同样安全
set -eu
DIR=${DATA_DIR:-/opt/mini-stats/data}
CONTAINER=${CONTAINER:-mini-stats}
NAME="backup-$(date +%Y%m%d-%H%M).db"
STAMP="$(date '+%F %T')"

snap() {
  docker exec -e OUT="$NAME" "$CONTAINER" node -e '
    const { DatabaseSync } = require("node:sqlite");
    const db = new DatabaseSync("/app/data/stats.db");
    db.exec("VACUUM INTO \x27/app/data/" + process.env.OUT + "\x27");
  ' 2>/dev/null
}

check() {
  docker exec -e OUT="$NAME" "$CONTAINER" node -e '
    const { DatabaseSync } = require("node:sqlite");
    const db = new DatabaseSync("/app/data/" + process.env.OUT);
    const ic = Object.values(db.prepare("PRAGMA integrity_check").get())[0];
    const sites = db.prepare("SELECT count(*) c FROM sites").get().c;
    const ses = db.prepare("SELECT count(*) c FROM sessions").get().c;
    console.log(ic + " sites=" + sites + " sessions=" + ses);
    process.exit(ic === "ok" ? 0 : 1);
  ' 2>/dev/null
}

if ! snap; then echo "$STAMP FAIL 快照未生成"; exit 1; fi
RES="$(check)" || { echo "$STAMP FAIL integrity_check: $RES"; rm -f "$DIR/$NAME"; exit 1; }

gzip -9 -f "$DIR/$NAME"
SZ="$(du -h "$DIR/$NAME.gz" | cut -f1)"
DEL="$(find "$DIR" -maxdepth 1 -name 'backup-*.db.gz' -mtime +14 -print -delete | wc -l)"
echo "$STAMP OK $NAME.gz $SZ ($RES) 清理过期 ${DEL} 个"

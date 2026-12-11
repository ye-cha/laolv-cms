#!/bin/sh
set -eu
DIR=/opt/mini-stats-v2/data
NAME="backup-$(date +%Y%m%d-%H%M).db"
STAMP="$(date '+%F %T')"

snap() {
  docker exec -e OUT="$NAME" mini-stats node -e '
    const { DatabaseSync } = require("node:sqlite");
    const db = new DatabaseSync("/app/data/stats.db");
    db.exec("VACUUM INTO \x27/app/data/" + process.env.OUT + "\x27");
  ' 2>/dev/null
}

check() {
  docker exec -e OUT="$NAME" mini-stats node -e '
    const { DatabaseSync } = require("node:sqlite");
    const db = new DatabaseSync("/app/data/" + process.env.OUT, { readOnly: true });
    const ic = db.prepare("PRAGMA integrity_check").get();
    const sites = db.prepare("SELECT count(*) c FROM sites").get().c;
    const users = db.prepare("SELECT count(*) c FROM users").get().c;
    const sess = db.prepare("SELECT count(*) c FROM sessions").get().c;
    const ok = Object.values(ic)[0];
    console.log(ok + " sites=" + sites + " users=" + users + " sessions=" + sess);
    process.exit(ok === "ok" ? 0 : 1);
  ' 2>/dev/null
}

if ! snap; then
  echo "$STAMP FAIL snapshot 未生成"
  exit 1
fi

RES="$(check)" || { echo "$STAMP FAIL integrity_check: $RES"; rm -f "$DIR/$NAME"; exit 1; }

gzip -9 -f "$DIR/$NAME"
SZ="$(du -h "$DIR/$NAME.gz" | cut -f1)"
DEL="$(find "$DIR" -maxdepth 1 -name 'backup-*.db.gz' -mtime +14 -print -delete | wc -l)"

echo "$STAMP OK $NAME.gz $SZ 清理过期 $DEL 个 | $RES"

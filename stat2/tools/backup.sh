#!/bin/sh
# mini-stats v2 每日备份: WAL 安全快照 -> integrity_check -> gzip -> 保留 14 天
# 由 /etc/cron.d/mini-stats-backup 每日 04:15 调用; 手动执行同样安全
#
# 注意 DIR 必须指向**容器实际挂载的目录**。v1→v2 迁移时这个路径变了，
# 如果没改，snap() 会因为读容器内 /app/data（新目录）而"看起来成功"，
# 但 gzip 和清理会在旧目录找文件 → 报错退出 → 备份从来没生成。
# 这种"半成功"的备份最危险：以为有备份，真出事时发现没有。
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
# 保留 14 天
DEL="$(find "$DIR" -maxdepth 1 -name 'backup-*.db.gz' -mtime +14 -print -delete | wc -l)"

echo "$STAMP OK $NAME.gz $SZ 清理过期 $DEL 个 | $RES"

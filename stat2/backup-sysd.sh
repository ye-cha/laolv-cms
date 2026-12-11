#!/bin/sh
# ============================================================================
# mini-stats 每日备份（systemd 直跑版，43.155.166.26）
#
# 和 101 上的容器版区别：不再 docker exec，直接读本地库。
# 逻辑保持不变 —— 先 VACUUM INTO 出干净快照，再 integrity_check，全过了才 gzip 并清理旧备份。
#
# ★ 为什么要"半成功最危险"这句注释：旧版曾出现 DIR 指向旧目录，
#   snap 因为读容器内路径而"看起来成功"，gzip 却在旧目录找不到文件 → 备份从来没生成。
#   所以这里每一步都 set -eu，失败就非零退出，让 cron 日志里能看到 FAIL。
#
# 部署：/etc/cron.d/mini-stats-backup → 15 4 * * * ubuntu sh /opt/mini-stats/backup-sysd.sh
# ============================================================================
set -eu
DIR=/opt/mini-stats/data
NAME="backup-$(date +%Y%m%d-%H%M).db"
STAMP="$(date '+%F %T')"

snap() {
  OUT="$NAME" node -e '
    const { DatabaseSync } = require("node:sqlite");
    const db = new DatabaseSync("/opt/mini-stats/data/stats.db");
    db.exec("VACUUM INTO \x27/opt/mini-stats/data/" + process.env.OUT + "\x27");
  ' 2>/dev/null
}

check() {
  OUT="$NAME" node -e '
    const { DatabaseSync } = require("node:sqlite");
    const db = new DatabaseSync("/opt/mini-stats/data/" + process.env.OUT, { readOnly: true });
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

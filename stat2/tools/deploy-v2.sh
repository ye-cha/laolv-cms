#!/bin/bash
# v1 → v2 生产切换
#
# 步骤：停 v1 → 一致性快照 → 迁移 → 起 v2 → 自检
# 任何一步失败都停下并打印，不继续往下走。
set -u

V1_DIR=/opt/mini-stats
V2_DIR=/opt/mini-stats-v2
BAK=/opt/_backup
SALT_KEEP=4e54fa8d6bef4d9aa183f1c0d4119d69
TS=$(date +%Y%m%d-%H%M%S)
LOG=$BAK/deploy-$TS.log

say() { echo "[$(date +%H:%M:%S)] $*" | tee -a "$LOG"; }
die() { say "✗ 失败: $*"; say "排查：v1 目录未动，可用下面命令回滚"; say "  docker rm -f mini-stats && docker run -d --name mini-stats --restart unless-stopped --network myforum_default -v $V1_DIR:/app -e HOST=0.0.0.0 -e SALT=$SALT_KEEP node:22-bookworm-slim"; exit 1; }

say "===== v1 → v2 切换开始 ====="

# 1) 停 v1（数据定格）
say "1/6 停止 v1 容器"
docker stop mini-stats >/dev/null 2>&1 || die "停止失败"
say "  v1 已停（数据不再增长）"

# 2) 一致性快照 + 迁移，一次性在一个临时 node 容器里做
say "2/6 生成快照并迁移（用 node:22 临时容器）"
docker run --rm \
  -v "$V1_DIR/data":/v1:ro \
  -v "$V2_DIR":/v2 \
  node:22-bookworm-slim \
  node -e "
    const {DatabaseSync}=require('node:sqlite');
    const fs=require('fs');
    try{fs.unlinkSync('/v2/data/_v1snap.db')}catch(e){}
    const d=new DatabaseSync('/v1/stats.db',{readOnly:true});
    d.exec(\"VACUUM INTO '/v2/data/_v1snap.db'\");
    d.close();
    console.log('  快照 ok');
  " 2>&1 | grep -v Experimental | tee -a "$LOG"
[ -f "$V2_DIR/data/_v1snap.db" ] || die "快照没生成"

say "  执行迁移脚本"
docker run --rm -v "$V2_DIR":/app -w /app node:22-bookworm-slim \
  node tools/migrate-v1.js /app/data/_v1snap.db /app/data/stats.db 2>&1 \
  | grep -v Experimental | grep -v trace-warnings | tee -a "$LOG"
MIG_OK=${PIPESTATUS[0]}
[ "$MIG_OK" = "0" ] || die "迁移脚本报错"
[ -f "$V2_DIR/data/stats.db" ] || die "v2 库没生成"

# 3) 备份 v1 数据文件（容器已停，直接拷）
say "3/6 备份 v1 数据文件"
mkdir -p "$BAK"
cp "$V1_DIR/data/stats.db" "$BAK/v1-final-$TS.db" 2>/dev/null && say "  v1 库已备份" || say "  ⚠ v1 库备份失败（快照仍可用）"

# 4) 删除旧容器，起 v2（同名同网络，Caddy 反代靠容器名）
say "4/6 启动 v2 容器"
docker rm -f mini-stats >/dev/null 2>&1
# ★ 必须带 -w /app。
#   镜像 node:22-bookworm-slim 的默认工作目录是 /，不带 -w 时
#   `node server.js` 会被解析成 /server.js → MODULE_NOT_FOUND → 容器反复重启。
#   这个坑第一次部署就踩了，线上挂了约 40 秒。
docker run -d \
  --name mini-stats \
  --restart unless-stopped \
  --network myforum_default \
  -w /app \
  -v "$V2_DIR":/app \
  -e HOST=0.0.0.0 \
  -e SALT="$SALT_KEEP" \
  -e PUBLIC_ORIGIN=https://stat.laolv.org \
  node:22-bookworm-slim \
  node server.js >>"$LOG" 2>&1
sleep 6

# ★ 不能只看 `docker ps` 有没有这个名字 —— 正在 Restarting 的容器也会出现，
#   会被误判成"启动成功"。必须检查状态里是 Up。
STATUS=$(docker ps --filter name=mini-stats --format '{{.Status}}')
say "  容器状态: $STATUS"
case "$STATUS" in
  Up*) say "  容器已运行" ;;
  *) say "  ✗ 容器没正常运行（$STATUS），下面是日志："
     docker logs mini-stats --tail 15 2>&1 | grep -v Experimental | tee -a "$LOG"
     die "容器启动失败" ;;
esac

# 5) 容器内自检
say "5/6 容器内自检"
docker exec mini-stats node -e "
  const http=require('http');
  http.get('http://127.0.0.1:3100/api/health',r=>{
    let b='';r.on('data',d=>b+=d);
    r.on('end',()=>{console.log('  health:',b.slice(0,200));process.exit(r.statusCode===200?0:1)});
  }).on('error',e=>{console.log('  ERR',e.message);process.exit(1)});
" 2>&1 | grep -v Experimental | tee -a "$LOG" || die "容器内 3100 不通"

# 6) 清掉中间文件
say "6/6 清理中间文件"
rm -f "$V2_DIR/data/_v1snap.db" "$V1_DIR/_inspect.js" "$V1_DIR/_baseline.js" "$V1_DIR/_snapshot.js" 2>/dev/null
say "===== 切换完成 ====="
say "回滚命令（如需）："
say "  docker rm -f mini-stats && docker run -d --name mini-stats --restart unless-stopped --network myforum_default -v $V1_DIR:/app -e HOST=0.0.0.0 -e SALT=$SALT_KEEP node:22-bookworm-slim"
say "  并将 $BAK/v1-final-$TS.db 复制回 $V1_DIR/data/stats.db"

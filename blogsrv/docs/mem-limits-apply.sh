#!/bin/sh
# ============================================================================
# 容器内存上限 · 一键恢复（2026-12-04）
# ----------------------------------------------------------------------------
# 为什么需要这个脚本：
#   `docker update --memory` 改的是**容器实例**的配置，容器被 `docker rm -f`
#   重建（run-container.sh / docker compose up）之后上限就没了 ——
#   而"没了"的表现是没有报错，只是 OOM 时又开始随机杀进程。
#
# 用法：容器重建后跑一次。幂等，可重复执行。
#   sh /root/mem-limits/apply.sh
#
# 值怎么定的：实测 RSS × 8~30，取整到 128/256/384/512。
#   swap 一律给 2 倍 —— swap 等于 memory 是**禁用换出**，峰值一到就硬 OOM；
#   留一半换出空间，冷页换出去比被杀好。
#
# ★ 由本项目 run-container.sh 管理的四个（accountd/bbssrv/dirsrv/blogsrv）
#   脚本里已写死同样的值，重建后自动生效，不需要跑这里。
#   本脚本覆盖的是**由 compose 或别的项目重建**的那些。
# ============================================================================
set -e

echo "=== 应用内存上限（失败不影响其它）==="

# ── 本项目脚本已覆盖，这里重复一次只为对账 ──
for n in accountd bbssrv dirsrv; do
  docker update --memory=256m --memory-swap=512m "$n" >/dev/null 2>&1 || echo "skip $n"
done
docker update --memory=384m --memory-swap=768m blogsrv >/dev/null 2>&1 || echo "skip blogsrv"

# ── 同套 Node 服务 ──
docker update --memory=256m --memory-swap=512m codesrv navidrome >/dev/null 2>&1 || echo "skip codesrv/navidrome"
docker update --memory=128m --memory-swap=256m release-daemon >/dev/null 2>&1 || echo "skip release-daemon"

# ── 统计：VACUUM 493MB 库要余量，别按常驻 20M 给 ──
docker update --memory=512m --memory-swap=1024m mini-stats >/dev/null 2>&1 || echo "skip mini-stats"

# ── 演示站后端（wordpress / typecho / mariadb）──
docker update --memory=384m --memory-swap=768m wp-demo >/dev/null 2>&1 || echo "skip wp-demo"
docker update --memory=256m --memory-swap=512m tc-demo demo-db >/dev/null 2>&1 || echo "skip tc-demo/demo-db"

# ── 论坛（myforum compose 管理，最重的一个）──
docker update --memory=256m --memory-swap=512m myforum-caddy-1 >/dev/null 2>&1 || echo "skip caddy"
docker update --memory=384m --memory-swap=768m myforum-db-1 >/dev/null 2>&1 || echo "skip pg"
docker update --memory=128m --memory-swap=256m myforum-redis-1 >/dev/null 2>&1 || echo "skip redis"
docker update --memory=512m --memory-swap=1024m myforum-app-1 >/dev/null 2>&1 || echo "skip app"

# ── 本站两套 xuecha 博客 ──
docker update --memory=384m --memory-swap=768m xuecha-blog xuecha-test >/dev/null 2>&1 || echo "skip xuecha"

echo
echo "=== 对账（memory / swap，MB）==="
docker ps -a --format '{{.Names}}' | while read n; do
  docker inspect "$n" --format "{{.Name}} {{.HostConfig.Memory}} {{.HostConfig.MemorySwap}}"
done | awk '{printf "%-22s %5d %5d\n", $1, $2/1048576, $3/1048576}'

echo
echo "=== 仍无上限的容器（应为空）==="
docker ps -a --format '{{.Names}}' | while read n; do
  docker inspect "$n" --format "{{.Name}} {{.HostConfig.Memory}}"
done | awk '$2==0' || true
echo "done."

#!/usr/bin/env bash
# =============================================================================
# G1 闸门：四个壳分别 `docker compose up`，**60 秒内**能打开
# -----------------------------------------------------------------------------
# 文档 §9 G1 原文：「cd <款> && docker compose up -d；60s 内 curl -w %{http_code} = 200」
#
# ★ 判据落在 `/login` 而不是 `/`，因为只有它四个壳都有：
#   `/login` 属于 core 模块（恒装），四个壳必然渲染得出来。
#   而 `/` 是博客首页 —— 企业站壳、论坛壳、统计壳**本来就没有博客首页**，
#   拿它当判据会把"设计如此"判成"起不来"。判据必须落在恒装路径上。
#   `/` 的真实状态码仍然打出来，供人对照（信息，不判决）。
#
# ★★ 资源红线（老吕：验收不许压垮服务器）：
#   机器上本来跑着别的服务，所以这里是**一次只起一个壳**、跑完立刻 down -v，
#   并且每次起之前看 MemAvailable，低于门槛就判 FAIL 并停下 ——
#   不许"硬跑把别人的服务挤死"。
# =============================================================================
set -uo pipefail

BASE="${BASE:-/opt/laolv-open}"
SRC="$BASE/src"
COMPOSE_DIR="$SRC/opensource"
MIN_AVAIL_MB="${MIN_AVAIL_MB:-150}"
DEADLINE="${DEADLINE:-60}"

say()  { printf '%s\n' "$*"; }
avail_mb() { awk '/MemAvailable/{printf "%d", $2/1024}' /proc/meminfo; }

DC() { ( cd "$COMPOSE_DIR" && docker compose "$@" ); }

ROWS=()
add() { ROWS+=("$1|$2|$3"); }

cleanup() {
  # 不留容器、不留网络：这一条本身也是验收项（跑完探一次，见 T5）
  DC --profile core --profile blog --profile forum --profile stat --profile corp down -v --remove-orphans >/dev/null 2>&1
}
trap cleanup EXIT

if [ ! -f "$COMPOSE_DIR/docker-compose.yml" ]; then
  say "找不到 $COMPOSE_DIR/docker-compose.yml —— 源码没铺好，无法验收"
  exit 2
fi

# ── 起一个壳并计时 ───────────────────────────────────────────────────────────
run_shell() {
  local shell="$1" port="$2"
  local t0 t1 code elapsed avail
  avail=$(avail_mb)
  if [ "$avail" -lt "$MIN_AVAIL_MB" ]; then
    add "$shell" "FAIL" "内存只剩 ${avail}MB（门槛 ${MIN_AVAIL_MB}MB），为不挤垮机器跳过 —— 跳过的意思是不通过"
    return
  fi

  t0=$(date +%s)
  if ! DC --profile core --profile "$shell" up -d >/tmp/g1-$shell.log 2>&1; then
    add "$shell" "FAIL" "docker compose up 失败（日志末 3 行：$(tail -3 /tmp/g1-$shell.log | tr '\n' ' '))"
    cleanup
    return
  fi

  code=000
  while [ $(( $(date +%s) - t0 )) -lt "$DEADLINE" ]; do
    code=$(curl -s -o /dev/null -m 3 -w '%{http_code}' "http://127.0.0.1:$port/login" 2>/dev/null || echo 000)
    [ "$code" = "200" ] && break
    sleep 1
  done
  t1=$(date +%s); elapsed=$(( t1 - t0 ))

  local home
  home=$(curl -s -o /dev/null -m 3 -w '%{http_code}' "http://127.0.0.1:$port/" 2>/dev/null || echo 000)

  if [ "$code" = "200" ] && [ "$elapsed" -le "$DEADLINE" ]; then
    add "$shell" "PASS" "${elapsed}s 内 /login 200（首页 / 返回 $home，信息项）"
  else
    add "$shell" "FAIL" "${elapsed}s 后 /login 仍是 $code（日志末 3 行：$(tail -3 /tmp/g1-$shell.log | tr '\n' ' ')）"
  fi

  cleanup
  sleep 1
}

# ── T0：挂载点先查（fresh clone 最容易漏的一步）─────────────────────────────
# ★★ 为什么单列一项：四个服务都把 `<程序>:/app` 挂进来，再把数据目录挂到 /app/data。
#    `read_only: true` 下 runc 不能新建挂载点，若源码目录里没有 `data/`，
#    报的是一句完全看不懂的 `mkdirat /app/data: read-only file system`，
#    四个壳全红而根因只有一个空目录。把它变成一条能读懂的判据。
MISS=""
for prog in accountd blogsrv bbssrv stat2; do
  [ -d "$SRC/$prog/data" ] || MISS="$MISS $prog"
done
if [ -n "$MISS" ]; then
  add "T0" "FAIL" "源码目录缺 data/：$MISS（read_only 下无法创建挂载点，必然起不来；git clone 后应有 data/.gitignore 占位）"
else
  add "T0" "PASS" "四个程序的 data/ 挂载点都在"
fi
if ( cd "$COMPOSE_DIR" && docker compose config -q >/tmp/g1-config.log 2>&1 ); then
  N=$( ( cd "$COMPOSE_DIR" && docker compose --profile core --profile blog --profile forum --profile stat --profile corp config --services ) 2>/dev/null | wc -l )
  add "T0b" "PASS" "compose 配置能解析，五个 profile 合起来 ${N} 个服务"
else
  add "T0b" "FAIL" "compose 配置解析失败：$(tail -3 /tmp/g1-config.log | tr '\n' ' ')"
fi

# ── T1..T4：四个壳逐个起 ────────────────────────────────────────────────────
run_shell blog  9082
run_shell forum 9084
run_shell stat  9085
run_shell corp  9086

# ── T5：跑完不留残留（容器与网络都要清干净）─────────────────────────────────
LEFT=$(docker ps -a --filter "label=com.docker.compose.project=laolv" --format '{{.Names}}' 2>/dev/null | wc -l)
NET=$(docker network ls --filter name=laolv --format '{{.Name}}' 2>/dev/null | grep -c '^laolv$' || true)
if [ "$LEFT" -eq 0 ] && [ "$NET" -eq 0 ]; then
  add "T5" "PASS" "跑完没有残留容器与网络"
else
  add "T5" "FAIL" "残留：容器 ${LEFT} 个、网络 ${NET} 个"
fi

# ── 汇总 ────────────────────────────────────────────────────────────────────
say ""
say "── G1 / P0-1 四壳 compose 60 秒闸门 ──"
bad=0
for r in "${ROWS[@]}"; do
  id="${r%%|*}"; rest="${r#*|}"; st="${rest%%|*}"; msg="${rest#*|}"
  printf '  %-4s %-4s %s %s\n' "$st" "$id" "" "$msg"
  [ "$st" = "FAIL" ] && bad=$(( bad + 1 ))
done
total=${#ROWS[@]}
say "合计 ${total} 项：通过 $(( total - bad ))，失败 ${bad}"
say "判决：$([ "$bad" -eq 0 ] && echo PASS || echo FAIL)"
exit $([ "$bad" -eq 0 ] && echo 0 || echo 1)

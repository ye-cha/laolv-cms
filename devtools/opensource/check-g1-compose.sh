#!/usr/bin/env bash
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
  DC --profile core --profile blog --profile forum --profile stat --profile corp down -v --remove-orphans >/dev/null 2>&1
}
trap cleanup EXIT

if [ ! -f "$COMPOSE_DIR/docker-compose.yml" ]; then
  say "找不到 $COMPOSE_DIR/docker-compose.yml —— 源码没铺好，无法验收"
  exit 2
fi

run_shell() {
  local shell="$1" svc="$2" iport="$3"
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

  local port
  port=$(DC --profile core --profile "$shell" port "$svc" "$iport" 2>/dev/null | awk -F: 'NF{print $NF; exit}')
  case "$port" in
    ''|*[!0-9]*)
      add "$shell" "FAIL" "读不到 $svc 的实际端口（\`docker compose port $svc $iport\` 空）—— 判据没有数据源，判不了"
      cleanup
      return
      ;;
  esac

  code=""; note=""
  while [ $(( $(date +%s) - t0 )) -lt "$DEADLINE" ]; do
    code=$(curl -s -o /dev/null -m 3 -w '%{http_code}' "http://127.0.0.1:$port/login" 2>/dev/null)
    [ -z "$code" ] && code=000
    [ "$code" = "200" ] && break
    if [ "$code" = "302" ]; then
      local loc
      loc=$(curl -s -o /dev/null -m 3 -w '%{redirect_url}' "http://127.0.0.1:$port/login" 2>/dev/null)
      case "$loc" in
        *://localhost[:/]*|*://127.0.0.1[:/]*|*://*laolv.org[:/]*|*://*.example.com[:/]*)
          note="（/login 302 跳到 $loc —— 登录页在别的壳上，设计如此）"; break ;;
      esac
    fi
    sleep 1
  done
  t1=$(date +%s); elapsed=$(( t1 - t0 ))

  local home
  home=$(curl -s -o /dev/null -m 3 -w '%{http_code}' "http://127.0.0.1:$port/" 2>/dev/null)
  [ -z "$home" ] && home=000

  if [ "$code" = "200" ] && [ "$elapsed" -le "$DEADLINE" ]; then
    add "$shell" "PASS" "${elapsed}s 内 /login 200（首页 / 返回 $home，信息项）"
  elif [ -n "$note" ] && [ "$elapsed" -le "$DEADLINE" ]; then
    add "$shell" "PASS" "${elapsed}s 内 /login 302${note}（首页 / 返回 $home）"
  else
    add "$shell" "FAIL" "${elapsed}s 后 /login 仍是 $code（日志末 3 行：$(tail -3 /tmp/g1-$shell.log | tr '\n' ' ')）"
  fi

  cleanup
  sleep 1
}

MISS=""
for prog in accountd blogsrv bbssrv stat2; do
  [ -d "$SRC/$prog/data" ] || MISS="$MISS $prog"
done
if [ -n "$MISS" ]; then
  add "T0" "FAIL" "源码目录缺 data/：$MISS（/app 是只读 bind，/app/data 挂载点必须预先存在，否则必然起不来；占位文件应为 data/.gitkeep）"
else
  add "T0" "PASS" "四个程序的 data/ 挂载点都在"
fi
if ( cd "$COMPOSE_DIR" && docker compose config -q >/tmp/g1-config.log 2>&1 ); then
  N=$( ( cd "$COMPOSE_DIR" && docker compose --profile core --profile blog --profile forum --profile stat --profile corp config --services ) 2>/dev/null | wc -l )
  add "T0b" "PASS" "compose 配置能解析，五个 profile 合起来 ${N} 个服务"
else
  add "T0b" "FAIL" "compose 配置解析失败：$(tail -3 /tmp/g1-config.log | tr '\n' ' ')"
fi

run_shell blog  app-blog 3300
run_shell forum bbssrv   3400
run_shell stat  app-stat 3100
run_shell corp  app-corp 3300

LEFT=$(docker ps -a --filter "label=com.docker.compose.project=laolv" --format '{{.Names}}' 2>/dev/null | wc -l)
NET=$(docker network ls --filter name=laolv --format '{{.Name}}' 2>/dev/null | grep -c '^laolv$' || true)
if [ "$LEFT" -eq 0 ] && [ "$NET" -eq 0 ]; then
  add "T5" "PASS" "跑完没有残留容器与网络"
else
  add "T5" "FAIL" "残留：容器 ${LEFT} 个、网络 ${NET} 个"
fi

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

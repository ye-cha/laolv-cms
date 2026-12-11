#!/usr/bin/env bash
# 四包独立验收：每个包单独解压 → init → up → 探活 → 品牌检查 → down -v
# 用法：sudo ./check-pack.sh /path/to/assets
set -uo pipefail

ASSETS="${1:-$(cd "$(dirname "$0")/../dist/_assets" && pwd)}"
BASE="${BASE:-/opt/laolv-open/gate}"
MIN_AVAIL_MB="${MIN_AVAIL_MB:-350}"
DEADLINE="${DEADLINE:-90}"
DOCKER="${DOCKER:-docker}"

say() { printf '%s\n' "$*"; }
avail() { awk '/MemAvailable/{printf "%d", $2/1024}' /proc/meminfo; }

ROWS=()
add() { ROWS+=("$1|$2|$3"); }

cleanup() {
  for k in blog forum stat corp; do
    ( cd "$BASE/$k" 2>/dev/null && $DOCKER compose down -v --remove-orphans >/dev/null 2>&1 )
  done
}
trap cleanup EXIT

probe() {
  local port="$1" path="$2" want="$3" i code
  for ((i = 0; i < DEADLINE; i += 3)); do
    code=$(curl -s -o /tmp/gp.body -w '%{http_code}' --max-time 8 "http://127.0.0.1:$port$path" 2>/dev/null)
    if [ "$code" = "$want" ]; then
      echo ok
      return 0
    fi
    sleep 3
  done
  echo "$code"
  return 1
}

brand_check() {
  local html="$1" bad
  bad=$(grep -o "laolv\.org\|老吕" "$html" 2>/dev/null | sort -u | tr '\n' ' ')
  if [ -n "$bad" ]; then echo "$bad"; else echo ok; fi
}

for k in blog forum stat corp; do
  a=$(avail)
  if [ "$a" -lt "$MIN_AVAIL_MB" ]; then
    add "$k" "FAIL" "内存只剩 ${a}MB，跳过即不通过"
    continue
  fi

  rm -rf "$BASE/$k"
  mkdir -p "$BASE/$k"
  tar xzf "$ASSETS/laolv-$k-1.1.0.tgz" -C "$BASE/$k" --strip-components=1
  ( cd "$BASE/$k" && ./laolvctl init >/tmp/gp.init 2>&1 )
  if [ ! -f "$BASE/$k/.env" ]; then
    add "$k" "FAIL" "init 没生成 .env：$(tail -1 /tmp/gp.init)"
    continue
  fi

  ( cd "$BASE/$k" && $DOCKER compose up -d >/tmp/gp.up 2>&1 )
  if [ $? -ne 0 ]; then
    add "$k" "FAIL" "compose up 失败：$(tail -2 /tmp/gp.up | tr '\n' ' ')"
    continue
  fi

  case "$k" in
    blog) P1="8082:/login:200" P2="8082:/:200" ;;
    forum) P1="8084:/login:200" P2="8083:/:200" ;;
    stat) P1="8087:/login:200" P2="8085:/:200" ;;
    corp) P1="8086:/login:200" P2="8086:/:200" ;;
  esac

  ok=1
  for spec in "$P1" "$P2"; do
    IFS=: read -r port path want <<<"$spec"
    r=$(probe "$port" "$path" "$want") || ok=0
    add "$k" "$path" "$r"
  done

  code=$(curl -s -o /tmp/gp.html -w '%{http_code}' --max-time 8 "http://127.0.0.1:${P1%%:*}/" 2>/dev/null)
  b=$(brand_check /tmp/gp.html)
  add "$k" "brand" "$b"
  [ "$b" = "ok" ] || ok=0

  cnt=$($DOCKER ps --filter "name=laolv-" --format '{{.Names}}' | wc -l)
  add "$k" "容器" "$cnt 个"
  [ "$cnt" -ge 2 ] || ok=0

  ( cd "$BASE/$k" && $DOCKER compose down -v >/dev/null 2>&1 )
  add "$k" "结论" "$([ "$ok" = 1 ] && echo PASS || echo FAIL)"
done

say ""
say "包 | 项 | 结果"
for r in "${ROWS[@]}"; do say "$r" | tr '|' '\t'; done

fails=$(printf '%s\n' "${ROWS[@]}" | grep -c "|FAIL$")
say ""
say "结论：$([ "$fails" = 0 ] && echo "全部通过" || echo "$fails 项失败")"
[ "$fails" = 0 ]

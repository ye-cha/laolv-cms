#!/usr/bin/env bash
set -uo pipefail

ASSETS="${1:-${ASSETS:-$(cd "$(dirname "$0")/../dist/_assets" 2>/dev/null && pwd)}}"
BASE="${BASE:-/opt/laolv-open/gate}"
MIN_AVAIL_MB="${MIN_AVAIL_MB:-350}"
DEADLINE="${DEADLINE:-90}"
DOCKER="${DOCKER:-docker}"
TMP="${BASE}/.gp"
mkdir -p "$BASE" 2>/dev/null || true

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
    code=$(curl -s -o $TMP.body -w '%{http_code}' --max-time 8 "http://127.0.0.1:$port$path" 2>/dev/null)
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

say "资产目录：${ASSETS:-（空）}"
if [ -z "${ASSETS:-}" ] || [ ! -d "$ASSETS" ]; then
  say "FAIL：资产目录不存在（ASSETS=${ASSETS:-空}）—— 这项不算通过，是这一轮根本没跑"
  exit 2
fi
for k in blog forum stat corp; do
  if [ ! -f "$ASSETS/laolv-$k-1.1.0.tgz" ]; then
    say "FAIL：缺资产 laolv-$k-1.1.0.tgz"
    exit 2
  fi
done

for k in blog forum stat corp; do
  a=$(avail)
  if [ "$a" -lt "$MIN_AVAIL_MB" ]; then
    add "$k" "结论" "FAIL"
    add "$k" "原因" "内存只剩 ${a}MB，跳过即不通过"
    continue
  fi

  rm -rf "$BASE/$k"
  mkdir -p "$BASE/$k"
  if ! tar xzf "$ASSETS/laolv-$k-1.1.0.tgz" -C "$BASE/$k" --strip-components=1 2>$TMP.tar; then
    add "$k" "结论" "FAIL"
    add "$k" "原因" "解包失败：$(tail -1 $TMP.tar)"
    continue
  fi
  if [ ! -f "$BASE/$k/README.md" ]; then
    add "$k" "结论" "FAIL"
    add "$k" "原因" "包内没有 README.md"
    continue
  fi
  u=$(grep -c 'undefined' "$BASE/$k/README.md" 2>/dev/null || true)
  if [ "${u:-0}" != "0" ]; then
    add "$k" "结论" "FAIL"
    add "$k" "原因" "README 里有 ${u} 处 undefined —— 模板变量没填，用户照抄会失败"
    continue
  fi
  add "$k" "README" "ok"
  ( cd "$BASE/$k" && ./laolvctl init >$TMP.init 2>&1 )
  if [ ! -f "$BASE/$k/.env" ]; then
    add "$k" "结论" "FAIL"
    add "$k" "原因" "init 没生成 .env：$(tail -1 $TMP.init)"
    continue
  fi

  ( cd "$BASE/$k" && $DOCKER compose up -d >$TMP.up 2>&1 )
  if [ $? -ne 0 ]; then
    add "$k" "结论" "FAIL"
    add "$k" "原因" "compose up 失败：$(tail -2 $TMP.up | tr '\n' ' ')"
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

  code=$(curl -s -o $TMP.html -w '%{http_code}' --max-time 8 "http://127.0.0.1:${P1%%:*}/" 2>/dev/null)
  b=$(brand_check $TMP.html)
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

fails=$(printf '%s\n' "${ROWS[@]}" | awk -F'|' '$NF=="FAIL"' | wc -l)
passes=$(printf '%s\n' "${ROWS[@]}" | awk -F'|' '$2=="结论" && $NF=="PASS"' | wc -l)
say ""
say "四包结论 PASS ${passes}/4，失败行 ${fails} 项"
if [ "$fails" = 0 ] && [ "$passes" = 4 ]; then
  say "结论：四个包全部通过"
  exit 0
fi
say "结论：不通过（0 项通过不是通过；跳过、解包失败、起不来都算失败）"
exit 1

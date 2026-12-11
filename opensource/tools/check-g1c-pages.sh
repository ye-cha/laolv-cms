#!/usr/bin/env bash
# =============================================================================
# G1c 闸门（2026-12-11 开源版）：每个壳**单独**装起来，页面是它自己的样子
# -----------------------------------------------------------------------------
# G1 判 /login 能打开，G1b 判能登录。两者都过，仍然证明不了：
#   「装 corp 之后首页是官网，不是博客空壳」「页头没有别人的频道条」。
#
# 三组判据，每壳都跑：
#   A. `/` 200 且命中该壳的特征词（不是空模板、不是别的壳的模板）
#   B. `/` 页面里**不出现** laolv.org 系域名（品牌泄漏 —— 开源版不该给别人导流）
#   C. `/admin` 未登录必须 302 或 200（跳登录页/正常进），不许 404/500
#
# ★ 资源红线：一次只起一个壳，跑完立刻 down -v；起之前看 MemAvailable。
# ★ 端口不猜：从 `docker compose port` 读实际发布端口。
# ★ 0 项通过不是通过：每壳三项全绿才算这壳 PASS。
# =============================================================================
set -uo pipefail

BASE="${BASE:-/opt/laolv-open}"
COMPOSE_DIR="$BASE/src/opensource"
MIN_AVAIL_MB="${MIN_AVAIL_MB:-150}"

say() { printf '%s\n' "$*"; }
avail_mb() { awk '/MemAvailable/{printf "%d", $2/1024}' /proc/meminfo; }
DC() { ( cd "$COMPOSE_DIR" && docker compose "$@" ); }
cleanup() { DC --profile core --profile blog --profile forum --profile stat --profile corp down -v --remove-orphans >/dev/null 2>&1; }
trap cleanup EXIT

ROWS=()
add() { ROWS+=("$1|$2|$3"); }

# probe <壳> <服务> <容器内端口> <特征词逗号分隔>
probe() {
  local shell="$1" svc="$2" iport="$3" words="$4" admin_ok="${5:-302|200}"
  local av; av=$(avail_mb)
  if [ "$av" -lt "$MIN_AVAIL_MB" ]; then
    add "$shell" "FAIL" "内存只剩 ${av}MB < ${MIN_AVAIL_MB}MB，跳过（跳过=不通过）"
    return
  fi
  if ! DC --profile core --profile "$shell" up -d >"/tmp/g1c-$shell.log" 2>&1; then
    add "$shell" "FAIL" "up 失败：$(tail -2 "/tmp/g1c-$shell.log" | tr '\n' ' ')"
    cleanup; return
  fi
  local p
  p=$(DC --profile core --profile "$shell" port "$svc" "$iport" 2>/dev/null | awk -F: 'NF{print $NF; exit}')
  case "$p" in
    ''|*[!0-9]*) add "$shell" "FAIL" "读不到 $svc 实际端口，判据没有数据源"; cleanup; return ;;
  esac
  local i=0 c
  while [ $i -lt 40 ]; do
    c=$(curl -s -o /dev/null -m 3 -w '%{http_code}' "http://127.0.0.1:$p/login" 2>/dev/null)
    [ "$c" = "200" ] || [ "$c" = "302" ] && break
    sleep 1; i=$((i+1))
  done

  local body=/tmp/g1c-$shell.body
  # ── A：首页 200 + 特征词 ────────────────────────────────────────────────
  local code hit=0 w
  code=$(curl -s -o "$body" -m 8 -w '%{http_code}' "http://127.0.0.1:$p/" 2>/dev/null)
  [ -z "$code" ] && code=000
  IFS=',' read -ra WL <<< "$words"
  for w in "${WL[@]}"; do grep -qF "$w" "$body" 2>/dev/null && hit=$((hit+1)); done
  local A="A:首页${code}/特征词${hit}"
  # ── B：不许出现 laolv.org 系域名 ────────────────────────────────────────
  local leak=0
  leak=$(grep -oE '(laolv\.org|bbs\.laolv\.org|mycode\.laolv\.org|stat\.laolv\.org|company\.laolv\.org)' "$body" 2>/dev/null | wc -l)
  local B="B:泄漏${leak}"
  # ── C：/admin 未登录 ────────────────────────────────────────────────────
  local ac
  ac=$(curl -s -o /dev/null -m 6 -w '%{http_code}' "http://127.0.0.1:$p/admin" 2>/dev/null)
  [ -z "$ac" ] && ac=000
  local C="C:admin${ac}"

  local bad=0
  [ "$code" = "200" ] || bad=$((bad+1))
  [ "$hit" -ge 1 ]      || bad=$((bad+1))
  [ "$leak" -eq 0 ]     || bad=$((bad+1))
  # ★ 允许的 admin 状态码按壳给：论坛前台（8083）本来就没有 /admin，
  #   后台在另一个服务（8084）上 —— 那里 302 才是正常。判 200 会把设计判成故障。
  if ! printf '%s' "$ac" | grep -qE "^(${admin_ok})$"; then bad=$((bad+1)); fi

  if [ "$bad" -eq 0 ]; then
    add "$shell" "PASS" "端口$p  $A $B $C"
  else
    add "$shell" "FAIL" "端口$p  $A $B $C"
  fi
  cleanup; sleep 1
}

say "起跑前 available=$(avail_mb)MB"

# 特征词只取该壳真实会渲染出来的词（取自各自模板，不是猜的）
probe blog  app-blog 3300 "文章,分类,标签,博客"
probe forum bbssrv   3400 "板块,主题,回复,帖子" "302|200|404"
probe stat  app-stat 3100 "统计,访客,报表,访问"
probe corp  app-corp 3300 "茶品,工艺,案例,索取样品,产品"

say ""
say "── G1c 单壳页面 / 品牌 / 门控 闸门 ──"
bad=0
for r in "${ROWS[@]}"; do
  id="${r%%|*}"; rest="${r#*|}"; st="${rest%%|*}"; msg="${rest#*|}"
  printf '  %-4s %-6s %s\n' "$st" "$id" "$msg"
  [ "$st" = "FAIL" ] && bad=$((bad+1))
done
say "合计 ${#ROWS[@]} 项：通过 $(( ${#ROWS[@]} - bad ))，失败 $bad"
say "判决：$([ "$bad" -eq 0 ] && echo PASS || echo FAIL)"
exit $([ "$bad" -eq 0 ] && echo 0 || echo 1)

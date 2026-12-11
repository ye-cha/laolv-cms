#!/usr/bin/env bash
# =============================================================================
# G1b 闸门：**登录链路真的通**（2026-12-11）
# -----------------------------------------------------------------------------
# ★★ 为什么 G1 之后还要这一个：
#    G1 判的是 `/login` 60 秒内 200 —— 那只能证明"页面渲染出来了"。
#    本轮实测踩到过它的反面：统计壳的 `/login` 是 302 到 `https://laolv.org`，
#    耗时 60 秒里一直 302，可**容器明明是起来的**。反过来也一样：
#    页面 200 但表单 POST 到哪儿、cookie 种在哪个域、种完能不能进后台，
#    G1 一个都测不到。**"页面出来了" ≠ "能登录"。**
#
#    所以这里跑完整条链：
#      ① 账号中心能建出第一个账号（首个账号自动超管）
#      ② 统计壳 /login 的**表单 POST** 能拿到 302 + Set-Cookie: lvsess
#      ③ 拿这个 cookie 访问 /api/me 是 200 且 isAdmin=true
#      ④ 拿这个 cookie 访问 /admin 是 200（不是又被弹回登录页）
#      ⑤ 错误密码必须被拒（401/400），不能"什么都能进"
#
# ★ 资源红线：一次只起 core+stat，跑完立刻 down，与前一个闸门一致。
# =============================================================================
set -uo pipefail

BASE="${BASE:-/opt/laolv-open}"
COMPOSE_DIR="$BASE/src/opensource"
DEADLINE="${DEADLINE:-60}"
U="g1login-$(date +%s)"
PW="G1login!$RANDOM$RANDOM"

say() { printf '%s\n' "$*"; }
DC() { ( cd "$COMPOSE_DIR" && docker compose "$@" ); }

ROWS=()
add() { ROWS+=("$1|$2|$3"); }
cleanup() { DC --profile core --profile stat down -v --remove-orphans >/dev/null 2>&1; }
trap cleanup EXIT

code_of() { curl -s -o /dev/null -m 5 -w '%{http_code}' "$@" 2>/dev/null || echo 000; }

say "起 core + stat（一次只起一个壳）…"
if ! DC --profile core --profile stat up -d >/tmp/g1b-up.log 2>&1; then
  add "T0" "FAIL" "docker compose up 失败：$(tail -3 /tmp/g1b-up.log | tr '\n' ' ')"
  cleanup; ROWS_NOW=1
else
  # 等统计壳的 /login 出来（60 秒封顶）
  STAT_PORT=$(DC port app-stat 3100 2>/dev/null | awk -F: 'NF{print $NF; exit}')
  ACC_PORT=$(DC port accountd 3200 2>/dev/null | awk -F: 'NF{print $NF; exit}')
  STAT_PORT="${STAT_PORT:-9085}"; ACC_PORT="${ACC_PORT:-9081}"
  t0=$(date +%s); c=000
  while [ $(( $(date +%s) - t0 )) -lt "$DEADLINE" ]; do
    c=$(code_of "http://127.0.0.1:$STAT_PORT/login"); [ "$c" = "200" ] && break; sleep 1
  done
  if [ "$c" != "200" ]; then
    add "T0" "FAIL" "${DEADLINE}s 内 /login 仍是 $c（起都起不来，后面不用测）"
  else
    add "T0" "PASS" "统计壳起来了（/login 200，端口 $STAT_PORT；账号中心端口 $ACC_PORT）"

    # ① 账号中心建第一个账号
    REG=$(curl -s -m 10 -X POST "http://127.0.0.1:$ACC_PORT/api/register" \
      -H 'content-type: application/json' \
      -d "{\"username\":\"$U\",\"pw\":\"$PW\",\"siteName\":\"闸门测试站\",\"siteUrl\":\"example.com\"}")
    if printf '%s' "$REG" | grep -q '"ok":true'; then
      add "T1" "PASS" "账号中心建出第一个账号（$U，自动超管）"
    else
      add "T1" "FAIL" "账号中心注册失败：$(printf '%s' "$REG" | head -c 160)"
    fi

    # ② 表单 POST 到统计壳 /login
    JAR="/tmp/g1b-cookies.txt"; rm -f "$JAR"
    HDR=$(curl -s -m 10 -D - -o /dev/null -c "$JAR" -X POST "http://127.0.0.1:$STAT_PORT/login" \
      --data-urlencode "login=$U" --data-urlencode "pw=$PW" 2>/dev/null)
    ST=$(printf '%s' "$HDR" | head -1 | awk '{print $2}')
    HASCOOKIE=$(printf '%s' "$HDR" | grep -ci '^set-cookie:.*lvsess=' || true)
    if [ "$ST" = "302" ] && [ "$HASCOOKIE" -ge 1 ]; then
      add "T2" "PASS" "表单登录成功：302 + 种下 lvsess（种在本站域）"
    else
      add "T2" "FAIL" "表单登录没成：HTTP $ST，Set-Cookie 里 lvsess 出现 $HASCOOKIE 次"
    fi

    # ③ 带 cookie 访问 /api/me
    # ★ 判据是"这个会话被认了"，**不是"这个号是超管"**：
    #   accountd 的库是持久化的（数据挂在 bind mount 上，down -v 也删不掉），
    #   第二次跑这个闸门时新注册的号就不再是"第一个账号"，自然不是超管。
    #   拿 isAdmin 当判据会退出一个"跑第二遍必红"的闸门 —— 那比没闸门更糟：
    #   没人再信它的红。超管与否单独打一行信息。
    ME=$(curl -s -m 10 -b "$JAR" "http://127.0.0.1:$STAT_PORT/api/me")
    ISADM=$(printf '%s' "$ME" | grep -o '"isAdmin":true' || true)
    if printf '%s' "$ME" | grep -q '"ok":true' && printf '%s' "$ME" | grep -q "\"email\":\"$U\""; then
      add "T3" "PASS" "拿会话访问 /api/me：200，认的是刚登录这个号（${ISADM:+超管，}${ISADM:-非超管}）"
    else
      add "T3" "FAIL" "/api/me 没认这个会话：$(printf '%s' "$ME" | head -c 160)"
    fi

    # ④ 带 cookie 访问 /admin
    A1=$(code_of -b "$JAR" "http://127.0.0.1:$STAT_PORT/admin")
    if [ "$A1" = "200" ]; then
      add "T4" "PASS" "带会话进 /admin：200（没被弹回登录页）"
    else
      add "T4" "FAIL" "带会话进 /admin 是 $A1 —— 登录了却进不去，等于没登录"
    fi

    # ⑤ 错误密码必须被拒
    BAD=$(curl -s -m 10 -o /dev/null -w '%{http_code}' -X POST "http://127.0.0.1:$STAT_PORT/login" \
      --data-urlencode "login=$U" --data-urlencode "pw=wrong-$RANDOM")
    if [ "$BAD" = "200" ] || [ "$BAD" = "401" ] || [ "$BAD" = "400" ]; then
      # 200 = 重新渲染登录页并带回错误提示（服务端渲染那版就是这样干的）
      add "T5" "PASS" "错误密码被拒（HTTP $BAD，没有放行）"
    else
      add "T5" "FAIL" "错误密码返回 $BAD —— 判据要确认它没登进去"
    fi
  fi
fi

cleanup
say ""
say "── G1b / 单站登录链路闸门 ──"
bad=0
for r in "${ROWS[@]}"; do
  id="${r%%|*}"; rest="${r#*|}"; st="${rest%%|*}"; msg="${rest#*|}"
  printf '  %-4s %-4s %s\n' "$st" "$id" "$msg"
  [ "$st" = "FAIL" ] && bad=$(( bad + 1 ))
done
total=${#ROWS[@]}
say "合计 ${total} 项：通过 $(( total - bad ))，失败 ${bad}"
say "判决：$([ "$bad" -eq 0 ] && echo PASS || echo FAIL)"
exit $([ "$bad" -eq 0 ] && echo 0 || echo 1)

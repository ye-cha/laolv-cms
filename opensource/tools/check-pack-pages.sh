#!/usr/bin/env bash
# 页面验收：对一个**已经 compose up 起来**的包，打真实的 HTTP 页面做判定。
# 判据来自 opensource/PAGE-SPEC.md：head 八字段、canonical 的 host 是本站、
# 页面里没有作者的域名/名字、/admin 未登录不放行、页面里没有模板残留的 undefined。
#
# 用法：check-pack-pages.sh <包解压目录> [标签]
#   包的 .env 与 compose.yml 必须已就绪，容器必须已在跑（不负责起停）。
# 输出：每行 `<标签>|<项>|<结果>`，结果 ok 或 FAIL/原因。退出码：全过 0，否则 1。
set -uo pipefail

DIR="${1:?用法: check-pack-pages.sh <包解压目录> [标签]}"
LABEL="${2:-$(basename "$DIR")}"
[ -d "$DIR" ] || { echo "$LABEL|结论|FAIL 目录不存在: $DIR"; exit 2; }
[ -f "$DIR/compose.yml" ] || { echo "$LABEL|结论|FAIL 包里没有 compose.yml"; exit 2; }

TMPD="$(mktemp -d)"
trap 'rm -rf "$TMPD"' EXIT

fail=0
row() { printf '%s|%s|%s\n' "$LABEL" "$1" "$2"; }
bad() { row "$1" "FAIL $2"; fail=1; }

# .env 里的 PUBLIC_ORIGIN 的 host，用于判 canonical 是否指向本站
ORIGIN_HOST=""
if [ -f "$DIR/.env" ]; then
  ORIGIN_HOST=$(sed -n 's/^PUBLIC_ORIGIN=//p' "$DIR/.env" | head -1 | sed -E 's#^[a-z]+://##; s#/.*$##; s#:[0-9]+$##')
fi

# 对外端口：compose.yml 里 127.0.0.1:${XXX_PORT:-NNNN}:iport，排除账号中心
PORTS=$(grep -oE '127\.0\.0\.1:\$\{[A-Z_]+:-[0-9]+\}:[0-9]+' "$DIR/compose.yml" 2>/dev/null \
  | grep -v 'ACCOUNT_PORT' | sed -E 's/.*:-([0-9]+)\}.*/\1/' | sort -u)
[ -n "$PORTS" ] || { row 结论 "FAIL compose.yml 里找不到对外端口"; exit 2; }

has() { grep -qiE "$1" "$2"; }

check_page() {
  local port="$1" html="$TMPD/p$1.html" code
  code=$(curl -s -o "$html" -w '%{http_code}' --max-time 10 "http://127.0.0.1:$port/" 2>/dev/null)
  code=${code:-000}
  if [ "$code" != "200" ]; then bad "端口 $port 首页" "HTTP $code"; return; fi

  local miss=""
  has '<meta[^>]+charset="?utf-8' "$html" || miss="$miss charset"
  has '<meta[^>]+name="viewport"' "$html"   || miss="$miss viewport"
  has '<title>[^<[:space:]][^<]*</title>' "$html" || miss="$miss title"
  has 'name="description"[^>]*content="[^"]+"|content="[^"]+"[^>]*name="description"' "$html" || miss="$miss description"
  has 'property="og:title"[^>]*content="[^"]+"|content="[^"]+"[^>]*property="og:title"' "$html" || miss="$miss og:title"
  has 'property="og:description"[^>]*content="[^"]+"|content="[^"]+"[^>]*property="og:description"' "$html" || miss="$miss og:description"
  has 'property="og:url"[^>]*content="[^"]+"|content="[^"]+"[^>]*property="og:url"' "$html" || miss="$miss og:url"
  has 'rel="canonical"[^>]*href="[^"]+"|href="[^"]+"[^>]*rel="canonical"' "$html" || miss="$miss canonical"
  if [ -n "$miss" ]; then bad "端口 $port head" "缺:$miss"; else row "端口 $port head" "ok"; fi

  # canonical 的 host 必须是本站，不许指向别人的域名
  local canon chost
  canon=$(sed -n 's/.*rel="canonical"[^>]*href="\([^"]*\)".*/\1/p; s/.*href="\([^"]*\)"[^>]*rel="canonical".*/\1/p' "$html" | head -1)
  chost=$(printf '%s' "$canon" | sed -E 's#^[a-z]+://##; s#/.*$##; s#:[0-9]+$##')
  if [ -z "$canon" ]; then
    bad "端口 $port canonical" "空"
  elif [ -z "$chost" ]; then
    bad "端口 $port canonical" "取不到 host（$canon）"
  else
    case "$chost" in
      localhost|127.0.0.1) row "端口 $port canonical" "ok ($chost)" ;;
      *)
        if [ -n "$ORIGIN_HOST" ] && [ "$chost" = "$ORIGIN_HOST" ]; then
          row "端口 $port canonical" "ok ($chost)"
        else
          bad "端口 $port canonical" "指向 $chost，本站是 ${ORIGIN_HOST:-?}"
        fi ;;
    esac
  fi

  # 页面里不许出现作者域名 / 作者名字 / 模板没填的 undefined
  local dirty
  dirty=$(grep -oE 'laolv\.org|老吕|undefined-' "$html" 2>/dev/null | sort -u | tr '\n' ' ')
  if [ -n "$dirty" ]; then bad "端口 $port 品牌" "$dirty"; else row "端口 $port 品牌" "ok"; fi
}

check_admin() {
  local port="$1" hdr="$TMPD/a$1.hdr" html="$TMPD/a$1.html" code loc
  code=$(curl -s -o "$html" -D "$hdr" -w '%{http_code}' --max-time 10 "http://127.0.0.1:$port/admin" 2>/dev/null)
  code=${code:-000}
  case "$code" in
    3??|000)
      if [ "$code" = "000" ]; then bad "端口 $port /admin" "连不上"; return; fi
      loc=$(sed -n 's/^[Ll]ocation: //p' "$hdr" | tr -d '\r' | head -1)
      case "$loc" in
        *login*|*\/auth*) row "端口 $port /admin" "ok ($code → 登录)" ;;
        *) bad "端口 $port /admin" "$code → $loc" ;;
      esac ;;
    404)
      # 这个端口没有后台入口（论坛前台就没有 /admin）—— 打不开就是对的
      row "端口 $port /admin" "ok (404 无此后台)" ;;
    200)
      if has 'type="password"' "$html"; then row "端口 $port /admin" "ok (200 登录表单)"
      else bad "端口 $port /admin" "200 直接进后台，未登录被放行"; fi ;;
    *) bad "端口 $port /admin" "HTTP $code" ;;
  esac
}

for p in $PORTS; do
  check_page "$p"
  check_admin "$p"
done

exit $([ "$fail" = 0 ] && echo 0 || echo 1)

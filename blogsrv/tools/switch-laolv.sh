#!/bin/sh
# laolv.org 从老 PHP 站切到新站（blogsrv + accountd）
#
# 为什么必须分两步（2026-11-22 踩到的顺序问题）：
#   bbs.laolv.org 现在解析到本机（124），laolv.org 还解析到老站。
#   如果**先**把 bbs 改成 301 → laolv.org，而 laolv.org 仍在老站，
#   等于把所有 bbs 访客反向送回老站 —— 越切越退。
#   所以 bbs 的 301 必须等 laolv.org 真的指到本机之后再上。
#
# 用法：
#   sh tools/switch-laolv.sh prepare    # 只加 laolv.org 的 vhost（随时可跑，安全）
#   sh tools/switch-laolv.sh finalize   # DNS 指过来之后：bbs→301 + 改 PUBLIC_ORIGIN + 统计归位
#   sh tools/switch-laolv.sh status     # 看现在到哪一步了
#
# 前置（finalize 才有要求）：
#   · accountd 容器在跑，日志显示 php=可用（老站 bcrypt 密码靠它校验一次）
#   · laolv.org 的 A 记录 / CF 回源已指到本机
set -e

CF=/opt/myforum/deploy/Caddyfile
CADDY=myforum-caddy-1
ACTION="${1:-status}"

MYIP=$(curl -s --max-time 6 https://api.ipify.org 2>/dev/null || echo 101.33.68.124)
RESOLVED=$(getent hosts laolv.org 2>/dev/null | awk '{print $1}' | head -1)
[ -n "$RESOLVED" ] || RESOLVED="(解析失败)"

# 回源判据：访问 https://laolv.org/healthz 拿到 service:"blogsrv" 就说明回源已到本机。
#
# ★ 为什么不再比 A 记录（2026-11-22 修正）：
#   laolv.org 走 Cloudflare 橙云，公网 DNS 永远解析到 CF 的 IP，不可能解析出 124。
#   老判据在这种情况下永远返回"未切换" → finalize 被自己的闸门挡死，
#   而实际上回源早就过来了（CF 后台改的是回源 IP，不是公网 A 记录）。
#   直接问"这个域名现在吐的是不是我们的应用"，比猜 IP 更接近真实。
#   老站是 PHP，没有 /healthz，也永远不会返回 blogsrv。
origin_ready() {
  curl -s --max-time 12 https://laolv.org/healthz 2>/dev/null | grep -q '"service":"blogsrv"'
}

# A 记录直连本机也算就绪（不挂 CF 的部署方式）
dns_ready() {
  case "$RESOLVED" in
    "$MYIP"|101.33.68.124) return 0 ;;
    *) return 1 ;;
  esac
}

is_ready() {
  origin_ready && return 0
  dns_ready && return 0
  return 1
}

show_status() {
  echo "本机 IP           : $MYIP"
  echo "laolv.org 解析    : $RESOLVED"
  if origin_ready; then
    echo "回源状态          : 已到本机（/healthz 返回 blogsrv）"
  elif dns_ready; then
    echo "回源状态          : A 记录直连本机（/healthz 未验通，查 Caddy）"
  else
    echo "回源状态          : 仍指向老站"
  fi
  echo "accountd          : $(docker ps --filter name=accountd --format '{{.Status}}' | head -1)"
  docker logs accountd --tail 12 2>&1 | grep -o 'php=[^ ]*' | tail -1 | sed 's/^/  php             : /'
  echo "Caddy laolv 块    : $(grep -c '^laolv\.org {' "$CF" 2>/dev/null || true)"
  echo "bbs 已 301 到主域 : $(grep -A4 '^bbs\.laolv\.org {' "$CF" 2>/dev/null | grep -c 'redir https://laolv.org' || true)"
}

reload_caddy() {
  docker exec $CADDY caddy validate --config /etc/caddy/Caddyfile 2>&1 | tail -2 | sed 's/^/   /'
  # ★ 不能用 `caddy reload`：它会带一个 Origin 头（http://:2019），
  #   被 Caddy admin API 的跨源检查拒绝 → HTTP 403 client is not allowed。
  #   直接 POST Caddyfile 到 admin API（容器内 localhost:2019），不带 Origin。
  docker exec $CADDY sh -c \
    'wget -qO- --header="Content-Type: text/caddyfile" --post-file=/etc/caddy/Caddyfile http://localhost:2019/load 2>&1' \
    | tail -2 | sed 's/^/   /'
  echo "   reload 完成"
}

do_prepare() {
  echo "① 备份 Caddyfile"
  cp "$CF" "$CF.bak-laolv-$(date +%Y%m%d-%H%M%S)"

  echo "② 检查 accountd"
  docker ps --filter name=accountd --format '{{.Status}}' | grep -q Up \
    || { echo "  accountd 没在跑：先 sh /opt/accountd/run-container.sh"; exit 1; }
  docker logs accountd --tail 20 2>&1 | grep -q 'php=可用' \
    || { echo "  accountd 没检测到 PHP：老站 bcrypt 密码将无法校验"; exit 1; }
  echo "  accountd up + php 可用"

  if grep -q '^laolv\.org {' "$CF"; then
    echo "③ laolv.org 块已存在，跳过"
  else
    echo "③ 插入 laolv.org 块（放在 bbs 块之前）"
    python3 - "$CF" <<'PY'
import io, sys
p = sys.argv[1]
BLOCK = '''# laolv.org · 博客正式站（2026-11-22 从老 PHP/YeCha 站切换）
# 反向代理到 blogsrv 容器（myforum_default 网络内按容器名解析）。
# 证书复用 *.laolv.org 泛域名（CF Origin CA，到 2041 年）。
laolv.org {
\ttls /etc/caddy/certs/laolv.org.pem /etc/caddy/certs/laolv.org.key
\tencode zstd gzip
\theader {
\t\tX-Content-Type-Options "nosniff"
\t\tReferrer-Policy "strict-origin-when-cross-origin"
\t\tStrict-Transport-Security "max-age=31536000"
\t}
\t# 账号服务：本机 accountd 容器（内网直连）。
\t# 绝不能写 https://laolv.org —— 域名一旦指到本机，这条反代就是自己打自己。
\thandle /account-api/* {
\t\treverse_proxy accountd:3200
\t}

\treverse_proxy blogsrv:3300 {
\t\theader_up X-Real-IP {http.request.header.CF-Connecting-IP}
\t\theader_up X-Forwarded-For {http.request.header.CF-Connecting-IP}
\t\theader_up X-Forwarded-Proto https
\t}
}

# www → 主域（CF 层已 301 过一次，这里兜住直连源站的情况）
www.laolv.org {
\ttls /etc/caddy/certs/laolv.org.pem /etc/caddy/certs/laolv.org.key
\tredir https://laolv.org{uri} permanent
}

'''
s = io.open(p, encoding='utf-8').read()
i = s.find('# bbs.laolv.org')
if i < 0:
    print('  找不到 bbs 块作为插入锚点'); sys.exit(2)
io.open(p, 'w', encoding='utf-8').write(s[:i] + BLOCK + s[i:])
print('  已插入 laolv.org + www.laolv.org')
PY
  fi

  echo "④ 校验并重载"
  reload_caddy

  echo "⑤ 本机自测（Host: laolv.org 打本机）"
  docker exec $CADDY sh -c 'wget -qO- --no-check-certificate --header "Host: laolv.org" https://127.0.0.1/ 2>/dev/null | grep -o "<title>[^<]*</title>" | head -1' | sed 's/^/   首页: /'
  docker exec $CADDY sh -c 'wget -qO- --no-check-certificate --header "Host: laolv.org" https://127.0.0.1/account-api/health 2>/dev/null' | sed 's/^/   账号: /'
  echo
  echo "prepare 完成。laolv.org 回源一旦到 $MYIP 就走新站。"
  if ! is_ready; then
    echo "  现在回源还在老站。老吕改完解析后跑：sh $0 finalize"
  fi
}

do_finalize() {
  echo "① 再确认回源"
  show_status
  if ! is_ready; then
    echo "  laolv.org 还没到本机（解析 $RESOLVED）。先改解析/回源，否则 bbs 的 301 会把访客送回老站。"
    exit 1
  fi

  echo "② 先把博客自己指向正式域名（必须在 bbs 301 之前）"
  echo "   原因：canonical / og:url / feed / sitemap 都用 PUBLIC_ORIGIN 拼。"
  echo "   如果顺序反过来，laolv.org 已经走新站、但页面里还自指 bbs，"
  echo "   等于把 laolv 的权重送给一个即将 301 的域名，白丢一轮收录。"
  sed -i 's|PUBLIC_ORIGIN=https://bbs.laolv.org|PUBLIC_ORIGIN=https://laolv.org|' /opt/blogsrv/run-container.sh
  grep -E 'PUBLIC_ORIGIN|ACCOUNTD' /opt/blogsrv/run-container.sh | sed 's/^/   /'
  sh /opt/blogsrv/run-container.sh 2>&1 | tail -5 | sed 's/^/   /'
  sleep 4
  echo -n "   laolv.org sitemap 域名: "
  docker exec $CADDY sh -c 'wget -qO- --no-check-certificate --header "Host: laolv.org" https://127.0.0.1/sitemap.xml 2>/dev/null' | grep -o '<loc>[^<]*</loc>' | head -1 | sed 's/<[^>]*>//g'

  echo "③ bbs.laolv.org 改成 301 → laolv.org"
  if grep -A6 '^bbs\.laolv\.org {' "$CF" | grep -q 'redir https://laolv.org'; then
    echo "  已改过，跳过"
  else
    python3 - "$CF" <<'PY'
import io, re, sys
p = sys.argv[1]
s = io.open(p, encoding='utf-8').read()
NEW = '''# bbs.laolv.org · 旧测试域名，永久重定向到正式域名
# 老读者收藏的 bbs 链接不能直接 404；301 也把权重带过去。
bbs.laolv.org {
\ttls /etc/caddy/certs/laolv.org.pem /etc/caddy/certs/laolv.org.key
\tredir https://laolv.org{uri} permanent
}
'''
m = re.search(r'(?:#[^\n]*\n)*bbs\.laolv\.org\s*\{', s)
if not m:
    print('  找不到 bbs 块'); sys.exit(2)
start = m.start()
i = s.index('{', start); depth = 0; j = i
while j < len(s):
    if s[j] == '{': depth += 1
    elif s[j] == '}':
        depth -= 1
        if depth == 0: break
    j += 1
io.open(p, 'w', encoding='utf-8').write(s[:start] + NEW.rstrip('\n') + s[j+1:])
print('  bbs 已改为 301')
PY
  fi
  reload_caddy

  echo "④ 统计站点归位（laolv.org 用 cd4df9c5，域名匹配才不会被 /collect 拒）"
  docker exec blogsrv node -e '
    const {DatabaseSync}=require("node:sqlite");
    const d=new DatabaseSync("/app/data/content.db");
    const set=(k,v)=>{const c=d.prepare("SELECT name FROM options WHERE name=?").get(k);
      if(c)d.prepare("UPDATE options SET value=? WHERE name=?").run(String(v),k);
      else d.prepare("INSERT INTO options (name,value,autoload) VALUES (?,?,1)").run(k,String(v));};
    set("stats.site_id","cd4df9c5");
    set("stats.origin","https://stat.laolv.org");
    set("stats.enabled","1");
    console.log("   stats.site_id = cd4df9c5（laolv.org）");
  ' 2>&1 | grep -v Warning | sed 's/^/ /'
  docker restart blogsrv >/dev/null
  sleep 4

  echo "⑤ 验证"
  curl -s --max-time 15 -o /dev/null -w "   https://laolv.org/        %{http_code}\n" https://laolv.org/
  curl -s --max-time 15 -o /dev/null -w "   https://laolv.org/links    %{http_code}\n" https://laolv.org/links
  curl -s --max-time 15 "https://laolv.org/account-api/health" | sed 's/^/   账号: /'
  echo
  curl -s --max-time 15 -o /dev/null -w "   https://bbs.laolv.org/     %{http_code}（应 301）\n" https://bbs.laolv.org/
  echo "finalize 完成。"
}

case "$ACTION" in
  prepare) do_prepare ;;
  finalize) do_finalize ;;
  status) show_status ;;
  *) echo "用法: sh $0 {prepare|finalize|status}"; exit 1 ;;
esac

#!/bin/bash
set -u
PORT=${PORT:-8097}
CODE=${CODE:-/opt/laolv-test}
DIR=${DIR:-/opt/install-test}
NODE=${NODE:-/opt/node22/bin/node}
BASE="http://127.0.0.1:$PORT"
PASS=0; FAIL=0; SRV=""
ok()  { echo "  PASS  $1"; PASS=$((PASS+1)); }
no()  { echo "  FAIL  $1"; FAIL=$((FAIL+1)); }
cleanup() { [ -n "$SRV" ] && kill "$SRV" 2>/dev/null; wait "$SRV" 2>/dev/null; }
trap cleanup EXIT

rm -rf "$DIR"; mkdir -p "$DIR/data"
cp /opt/laolv-test/data/content.db "$DIR/data/content.db" 2>/dev/null || {
  echo "拿不到基准库，闸门无法判定（不是通过）"; exit 2; }
"$NODE" -e '
const {DatabaseSync}=require("node:sqlite");
const d=new DatabaseSync("'"$DIR"'/data/content.db");
for (const k of ["site.name","site.subtitle","admin.modules","install.done_at"]) {
  try { d.prepare("DELETE FROM options WHERE name=?").run(k); } catch(e){}
}
d.prepare("DELETE FROM sessions").run();
d.prepare("DELETE FROM users").run();
' 2>/dev/null
cd "$CODE" || exit 2
PORT=$PORT CONTENT_DB="$DIR/data/content.db" AUTH_LOCAL=1 HOST=127.0.0.1 \
  PUBLIC_ORIGIN="$BASE" ACCOUNTD="$BASE" "$NODE" server.js >"$DIR/log.txt" 2>&1 &
SRV=$!
for i in $(seq 1 60); do
  code=$(curl -s -o /dev/null -w '%{http_code}' "$BASE/login" 2>/dev/null)
  [ "$code" = "200" ] && break
  sleep 0.5
done

step2=$($NODE -e '
const h=require("'"$CODE"'/lib/install.js");
process.stdout.write(h.page({step:3, form:{siteName:"闸门测试站", modules:["blog"]}}));
' 2>/dev/null)
if echo "$step2" | grep -q 'name="pw"'; then
  if echo "$step2" | grep -q 'name="pw" value="[^"]'; then
    no "T1 密码框里有预填值（不许给默认密码）"
  elif echo "$step2" | grep -q 'name="pw"[^>]*required'; then
    no "T1 密码框还是必填（留空应由系统生成）"
  else
    ok "T1 第 3 步不给默认密码，留空由系统生成"
  fi
else
  no "T1 第 3 步找不到密码框"
fi

curl -s -o /dev/null -c "$DIR/c.txt" -X POST "$BASE/install" \
  -H "Origin: $BASE" -d 'step=1&go=next&siteName=闸门测试站' 
code2=$(curl -s -o "$DIR/s2.html" -w '%{http_code}' -c "$DIR/c.txt" -X POST "$BASE/install" \
  -H "Origin: $BASE" -d 'step=2&go=next&siteName=闸门测试站&preset=blog')
grep -q 'name="pw"' "$DIR/s2.html" && ok "T2 前两步走完到第 3 步（HTTP $code2）" || no "T2 第 3 步没出来（HTTP $code2）"

wc1=$(curl -s -o "$DIR/s3.html" -w '%{http_code}' -b "$DIR/c.txt" -X POST "$BASE/install" \
  -H "Origin: $BASE" -d 'step=3&go=next&siteName=闸门测试站&modules=blog&username=guanzhu&pw=12345678')
if [ "$wc1" = "400" ] && grep -q '太常见' "$DIR/s3.html"; then
  ok "T3 弱口令 12345678 被拒（HTTP 400）"
else
  no "T3 弱口令没被拒（HTTP $wc1）"
fi

wc2=$(curl -s -o "$DIR/s4.html" -w '%{http_code}' -b "$DIR/c.txt" -X POST "$BASE/install" \
  -H "Origin: $BASE" -d 'step=3&go=next&siteName=闸门测试站&modules=blog&username=guanzhu&pw=')
GENPW=$(grep -o '<code style="font-size:19px[^>]*>[^<]*</code>' "$DIR/s4.html" | sed 's/.*>\([^<]*\)<.*/\1/')
if [ "$wc2" = "200" ] && [ -n "$GENPW" ]; then
  ok "T4 装完显示一次性口令（长度 ${#GENPW}）"
else
  no "T4 没显示一次性口令（HTTP $wc2）"
fi

curl -s -o /dev/null -c "$DIR/u.txt" -X POST "$BASE/login" \
  -H "Origin: $BASE" --data-urlencode "username=guanzhu" --data-urlencode "password=$GENPW"
wc3=$(curl -s -o "$DIR/admin.html" -w '%{http_code}' -b "$DIR/u.txt" "$BASE/admin")
if [ "$wc3" = "428" ] && grep -q '一次性密码' "$DIR/admin.html"; then
  ok "T5 一次性口令进后台被拦（HTTP 428）"
else
  no "T5 一次性口令没被拦住（HTTP $wc3）"
fi

curl -s -o /dev/null -b "$DIR/u.txt" -c "$DIR/u.txt" -X POST "$BASE/user/password" \
  -H "Origin: $BASE" --data-urlencode "old=$GENPW" --data-urlencode 'pw=GuanZhu-2026-x' --data-urlencode 'pw2=GuanZhu-2026-x'
flag=$("$NODE" -e '
const {DatabaseSync}=require("node:sqlite");
const d=new DatabaseSync("'"$DIR"'/data/content.db",{readOnly:true});
const r=d.prepare("SELECT must_change_pw m FROM users WHERE username=?").get("guanzhu");
process.stdout.write(String(r?r.m:"none"));
' 2>/dev/null)
[ "$flag" = "0" ] && ok "T6 改密后 must_change_pw 清零" || no "T6 改密后标记还是 $flag（会让用户永远进不去）"

curl -s -o /dev/null -c "$DIR/u2.txt" -X POST "$BASE/login" \
  -H "Origin: $BASE" --data-urlencode 'username=guanzhu' --data-urlencode 'password=GuanZhu-2026-x'
wc4=$(curl -s -o /dev/null -w '%{http_code}' -b "$DIR/u2.txt" "$BASE/admin")
[ "$wc4" = "200" ] && ok "T7 改密后进后台放行（HTTP 200）" || no "T7 改密后进后台仍是 HTTP $wc4"

curl -s -o /dev/null -w '%{http_code}' -c "$DIR/u3.txt" -X POST "$BASE/login" \
  -H "Origin: $BASE" --data-urlencode 'username=guanzhu' --data-urlencode "password=$GENPW" > "$DIR/old.txt"
old_code=$(cat "$DIR/old.txt")
[ "$old_code" != "302" ] && ok "T8 旧一次性口令已失效（HTTP $old_code）" || no "T8 旧口令还能登录"

echo
echo "── G10 / P0-12 安装向导闸门 ──"
echo "合计 $((PASS+FAIL)) 项：通过 $PASS，失败 $FAIL"
if [ "$FAIL" -eq 0 ]; then echo "判决：PASS"; exit 0; else echo "判决：FAIL"; exit 1; fi

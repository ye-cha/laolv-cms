#!/usr/bin/env python3
# 把 bbs.laolv.org 从「301 到 laolv.org」改成反代 bbssrv:3400
# 带备份、带校验、失败回滚 —— 这个文件一坏，四个站全掉（Caddy 是共用入口）
import re, shutil, subprocess, sys, time

F = '/opt/myforum/deploy/Caddyfile'
BAK = F + '.bak-' + time.strftime('%Y%m%d%H%M%S')

src = open(F, encoding='utf-8').read()

m = re.search(r'^bbs\.laolv\.org\s*\{[\s\S]*?^\}\s*$', src, re.M)
if not m:
    print('FAIL: 没找到 bbs.laolv.org 块'); sys.exit(1)

old = m.group(0)
if 'reverse_proxy bbssrv' in old:
    print('SKIP: 已经是反代 bbssrv'); sys.exit(0)

new = '''bbs.laolv.org {
	tls /etc/caddy/certs/laolv.org.pem /etc/caddy/certs/laolv.org.key
	reverse_proxy bbssrv:3400
}'''

print('--- 旧 ---'); print(old)
print('--- 新 ---'); print(new)

shutil.copy2(F, BAK)
print('备份:', BAK)

out = src[:m.start()] + new + src[m.end():]
open(F, 'w', encoding='utf-8').write(out)

# 括号平衡的粗校验（Caddyfile 没有本地校验器，只能先看结构）
if out.count('{') != out.count('}'):
    print('FAIL: 括号不平衡，回滚'); shutil.copy2(BAK, F); sys.exit(1)

# ★ Caddy 跑在容器 myforum-caddy-1 里，admin 2019 **没有映射到宿主机**
#   （docker ps 只显示 2019/tcp，没有 ->）。所以宿主机上 wget localhost:2019 必然连不上（rc=4）。
#   加载必须在容器内做。
CHK = subprocess.run(['docker', 'exec', 'myforum-caddy-1', 'grep', '-c', 'reverse_proxy bbssrv',
                      '/etc/caddy/Caddyfile'], capture_output=True, text=True)
print('容器内已看到新配置:', CHK.stdout.strip() or '0', '(0 说明宿主机文件没挂进容器，先查 mount)')

r = subprocess.run(
    ['docker', 'exec', 'myforum-caddy-1', 'wget', '-q', '-O', '-',
     '--post-file=/etc/caddy/Caddyfile', '--header=Content-Type: text/caddyfile',
     'http://localhost:2019/load'],
    capture_output=True, text=True)
print('load rc=', r.returncode, r.stdout.strip()[:200], r.stderr.strip()[:200])

if r.returncode != 0:
    print('FAIL: 加载失败，回滚'); shutil.copy2(BAK, F)
    subprocess.run(['docker', 'exec', 'myforum-caddy-1', 'wget', '-q', '-O', '-',
                    '--post-file=/etc/caddy/Caddyfile', '--header=Content-Type: text/caddyfile',
                    'http://localhost:2019/load'], capture_output=True, text=True)
    sys.exit(1)

print('OK: 已加载')
print(open(F, encoding='utf-8').read()[-1200:])

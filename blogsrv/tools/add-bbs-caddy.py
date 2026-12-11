#!/usr/bin/env python3
"""
给 124 的 Caddy 加 bbs.laolv.org（博客新站测试环境）

为什么改宿主机文件而不是容器内文件：
  /opt/myforum/deploy/Caddyfile 是 bind mount 挂进容器的。
  改容器内那份等于改挂载源（同一次写入），但明确改宿主机路径更不容易搞错，
  而且容器重建后配置不会丢。

为什么复用 laolv.org.pem：
  那张证书的 SAN 是 DNS:*.laolv.org, DNS:laolv.org（CF Origin 证书，到 2041 年），
  已经覆盖 bbs.laolv.org，不需要单独申请。

用法：sudo python3 add-bbs-caddy.py [--apply]
"""
import io, os, shutil, subprocess, sys, time

CONF = '/opt/myforum/deploy/Caddyfile'
MARK = 'bbs.laolv.org · 博客新站'
APPLY = '--apply' in sys.argv

BLOCK = '''# %s（Node 重写版，2026-11-22 建测试环境）
# 反向代理到 blogsrv 容器（myforum_default 网络内按容器名解析）。
# 证书复用 *.laolv.org 泛域名，与原站同证书。
bbs.laolv.org {
\ttls /etc/caddy/certs/laolv.org.pem /etc/caddy/certs/laolv.org.key
\tencode zstd gzip
\theader {
\t\tX-Content-Type-Options "nosniff"
\t\tReferrer-Policy "strict-origin-when-cross-origin"
\t\tStrict-Transport-Security "max-age=31536000"
\t}
\treverse_proxy blogsrv:3300 {
\t\theader_up X-Real-IP {http.request.header.CF-Connecting-IP}
\t\theader_up X-Forwarded-For {http.request.header.CF-Connecting-IP}
\t\theader_up X-Forwarded-Proto https
\t}
}

''' % MARK

src = io.open(CONF, encoding='utf-8').read()

if MARK in src:
    print('已经加过了，跳过')
    sys.exit(0)

# 插到 stat.laolv.org 块之前（同属 laolv 家族，放一起好找）
anchor = '# stat.laolv.org · mini-stats'
if anchor in src:
    new = src.replace(anchor, BLOCK + anchor, 1)
else:
    # 兜底：追加到末尾
    new = src.rstrip() + '\n\n' + BLOCK

if not APPLY:
    print('=== 将要插入 ===')
    print(BLOCK)
    print('（预演。加 --apply 才写）')
    sys.exit(0)

bak = CONF + '.bak-' + time.strftime('%Y%m%d-%H%M%S')
shutil.copy2(CONF, bak)
print('备份:', bak)

io.open(CONF, 'w', encoding='utf-8').write(new)
print('已写入', CONF)

# 校验 + 重载（容器内 caddy）
r = subprocess.run(
    ['docker', 'exec', 'myforum-caddy-1', 'caddy', 'validate', '--config', '/etc/caddy/Caddyfile'],
    capture_output=True, text=True)
out = (r.stdout or '') + (r.stderr or '')
print('validate:', out.strip()[:600])
if r.returncode != 0:
    shutil.copy2(bak, CONF)
    print('!! 校验失败，已回滚')
    sys.exit(1)

r2 = subprocess.run(
    ['docker', 'exec', 'myforum-caddy-1', 'caddy', 'reload', '--config', '/etc/caddy/Caddyfile'],
    capture_output=True, text=True)
print('reload:', ((r2.stdout or '') + (r2.stderr or '')).strip()[:400])
if r2.returncode != 0:
    print('!! reload 失败，配置已写入但未生效；可 docker restart myforum-caddy-1')
    sys.exit(1)
print('✓ 已生效')

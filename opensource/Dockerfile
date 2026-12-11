# =============================================================================
# laolv 全家桶 · 基础镜像
# -----------------------------------------------------------------------------
# 这个镜像只做一件事：**把挂载点先建好**。
#
# ★★ 为什么必须有它（2026-12-11 G1 闸门抓出来的）：
#    compose 里四个服务都带 `read_only: true`（与线上七个站同一套安全基线）。
#    rootfs 只读时，runc **不能在容器根里新建挂载点**，于是
#      `error mounting "/opt/laolv-open/data/accountd" to rootfs at "/app/data":
#       mkdirat ... /app/data: read-only file system`
#    —— 四个壳一个都起不来，`docker compose up` 100% 失败。
#
#    解法不是把 read_only 关掉（那是拿安全换能跑，等于把基线拆了），
#    而是把 `/app` 与 `/app/data` 先烤进镜像：挂载点本来就在，就不需要新建。
#
# ★ 镜像里不装任何依赖：四个程序都只用 node 内置模块（node:sqlite / http 等），
#   所以没有 `npm ci` 这一步 —— 也就不存在"构建要联网"的问题。
# =============================================================================
FROM node:22-bookworm-slim

# 与 compose 的 `user: "${LAOLV_UID:-1000}:${LAOLV_GID:-1000}"` 对齐：
# 目录属主给 1000，容器里那个非 root 用户才写得进 data。
# /shell：四个壳的 site.config.js 挂载点（挂**目录**不挂文件，
#   read_only 下 runc 建不出文件挂载点）；镜像里先把这个目录建好。
RUN mkdir -p /app/data /shell && chown -R 1000:1000 /app /shell

WORKDIR /app

# ★ 这里只放默认命令。**建库这一步不写在这儿**：
#   bbssrv / stat2 / accountd 的 db.js 自己会 CREATE TABLE（库文件不存在也能建），
#   只有 blogsrv 需要先跑 tools/init-db.js（它的 lib/db.js 是 readOnly 打开的）。
#   三个壳在 compose 里各自覆盖 command 来加这一步 —— 放通用 CMD 里会对着
#   不存在的文件报错，日志里全是噪音，真正的问题反而被埋掉。
CMD ["node", "server.js"]

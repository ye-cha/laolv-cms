# =============================================================================
# laolv 全家桶 · 基础镜像
# -----------------------------------------------------------------------------
# 这个镜像只做一件事：**把挂载点先建好**。
#
# ★★ 为什么必须有它（2026-12-11 端到端验收获客修正过的结论）：
#    compose 里每个壳都这么挂：
#      - ${LAOLV_SRC}/stat2:/app:ro            ← 程序目录，只读
#      - ${LAOLV_DATA}/stat:/app/data:rw       ← 数据目录，嵌套在上面那个只读挂载里
#    **嵌套挂载的目标必须先存在**：不存在时 runc 要在上层的只读 bind 里新建目录，
#    于是报
#      `error mounting ".../data/stat" to rootfs at "/app/data":
#       make mountpoint "/app/data": mkdirat ... read-only file system`
#    四个壳一个都起不来，`docker compose up` 100% 失败。
#
#    ★ 这条报错曾经被归因成 "read_only: true 导致不能建挂载点"，**是错的** ——
#      那次 /app 本身就是只读 bind，跟 read_only 无关。真正的修法有两条，两条都要：
#      ① 仓库里必须有 `stat2/data` 这类空目录（git 不存空目录，用 .gitkeep 占位）；
#      ② 镜像里把 /app 与 /app/data 先建好，覆盖"程序目录没有挂进来"的用法。
#      关掉 read_only 不是解法（那是拿安全换能跑）。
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

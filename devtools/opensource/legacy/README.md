# 失效判据（历史存档）

这里的四个脚本是 laolv 1.0.x 时代的验收闸门，**对 1.1.0 及以后无效**。

## 为什么留着

它们记录了「当年判过什么」—— 比如 `check-g1d-page-spec.py` 里的 head 八字段与
canonical host 判定，正是现在 `opensource/tools/check-pack-pages.sh` 的来源。
出问题时可以先看当年是怎么写的。

## 为什么不能跑

它们在 1.0.x 的模型下工作：

```
$BASE/src/opensource/docker-compose.yml
docker compose --profile core --profile blog up -d
```

1.1.0 改成了「每包一份 `compose.yml`，没有 profile」，上面那个文件与那个命令都不存在了。
硬跑的结果是：在还留着 1.0.x 快照的机器上能「通过」，但通过的是旧架构 ——
**这种通过比失败更危险**，所以搬到这里，别放进 `opensource/tools/`。

## 现在应该用哪个

| 当年想验的 | 现在用什么 |
|---|---|
| 四包能不能各自起来 | `opensource/tools/check-pack.sh` |
| 页面 head 字段 / canonical / 品牌 | `opensource/tools/check-pack-pages.sh`（`check-pack.sh` 已接入） |
| 登录链路、首个管理员 | 同上（`/login` 200 + `/admin` 未登录不放行） |
| 在线装第二个频道 | `opensource/tools/check-pack-install.sh` |

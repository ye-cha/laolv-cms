# 在线文档（正文源）

这 13 页是 <https://mycode.laolv.org/docs> 的正文源，Markdown 格式，由源码站（codesrv）的 `/docs` 路由渲染。

- 渲染器：`codesrv/lib/md.js`（零依赖，只支持文档里实际用到的语法）
- 章节顺序与分组：`codesrv/lib/docs-chapters.js`
- 样式：`codesrv/public/site.css` 里的 `.dc-*` 段

## 加一页

1. 在 `codesrv/docs/` 放一个 `.md`（标题用一级标题）；
2. 在 `docs-chapters.js` 的 `CHAPTERS` 里加一条（`slug` / `file` / `title` / `group` / `desc`）；
3. 本地 `node codesrv/server.js` 起来看，再部署。

## 写的时候注意

- 站内链接写 `/docs/<slug>`，锚点写 `#h-<序号>`（序号是渲染器按标题顺序生成的，改标题会变，改完要复查）。
- 不要写裸露的邮箱地址：线上走 Cloudflare，会把 `xx@yy.com` 整段替换成混淆链接，代码块里也会被替换，正文会少一行。
- 命令必须是能跑的：写了 `cp .env.example .env` 这种步骤，闸门（`opensource/tools/check-pack.sh`）会照着跑一遍。

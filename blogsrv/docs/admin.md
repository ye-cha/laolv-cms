# 后台与编辑器

> 2026-11-22 建。菜单结构照 WordPress 的分类与顺序，视觉用 DeepBlue（与前台同色系）。

## 一、入口与权限

| 路径 | 说明 |
|---|---|
| `/admin` | 仪表盘 |
| `/admin/posts` | 文章列表（状态筛选 / 搜索 / 分类筛选 / 批量 / 分页） |
| `/admin/posts/new` | 写文章 |
| `/admin/posts/:id` | 编辑 |
| `/admin/pages` | 页面（与文章同一套渲染，`type=page`） |
| `/admin/media` | 媒体库 |
| `/admin/cats` `/admin/tags` | 分类 / 标签 |
| `/admin/comments` | 评论 |
| `/admin/i18n` | 多语言覆盖总览 |
| `/admin/appearance` | 主题切换、侧栏选项 |
| `/admin/users` | 用户（转发账号中心） |
| `/admin/settings` | 站点 / 博主 / 社交 / 列表 / 统计代码 |

**三条鉴权规则**：

1. 未登录访问 `/admin*` → 302 到 `/login?back=原路径`
2. 登录但不是 `role=admin` → 403 页（不暴露后台有什么）
3. **所有 `/admin-api/*` 在接口层再校验一次超管** —— 页面能藏，接口不能只靠藏

## 二、读写边界（重要）

前台是 `readOnly: true` 的数据库连接，**这是安全边界不是疏忽**：

```
lib/db.js        只读  → 前台所有页面
lib/admin-db.js  可写  → 只有 /admin 与 /admin-api 用
```

容器挂载相应拆成两层（`tools/run-container.sh`）：

```sh
-v $APP:/app:ro            # 代码只读，被注入也改不了程序
-v $APP/data:/app/data:rw  # 库 + 上传目录可写
--read-only
```

`--read-only` 下 **WAL 不可用**（要写 `-shm`），库必须是 `journal_mode=delete`。
换机器部署时先确认：`PRAGMA journal_mode` 应为 `delete`。

## 三、编辑器

### 3.1 工具栏

15 个按钮，分四组：

| 组 | 按钮 |
|---|---|
| 标题 | H2 / H3 |
| 行内 | **加粗** / *斜体* / ~~删除线~~ / `行内代码` |
| 插入 | 链接 / 图片 / 表格 |
| 块级 | 引用 / 代码块 / 无序列表 / 有序列表 / 分隔线 |
| 图片 | 下载远程图片（一键本地化） |

快捷键：`Ctrl+B` 加粗、`Ctrl+I` 斜体、`Ctrl+K` 链接、`Tab` 缩进、`Shift+Tab` 反缩进。

### 3.2 图片全部转 webp（为什么放在浏览器）

服务器**没有 cwebp / ImageMagick**，而这套是零依赖，纯 JS 写 WebP 编码器不现实。
浏览器 `canvas.toBlob('image/webp', 0.86)` 原生支持，所以：

```
选图 / 粘贴 / 拖入  →  canvas 转 webp（长边 ≤2560）  →  上传  →  服务端只存
```

实测：24KB PNG → 12.9KB webp（−46%）。

**三条兜底**（不能因为一个格式把写作卡住）：

- 转失败 → 原格式上传
- 转完反而更大 → 用原图
- GIF / SVG 不转（动图会丢帧、矢量不该栅格化）

### 3.3 远程图片本地化

前端 `fetch` 跨域图片会被 CORS 拦（对方没给 `Access-Control-Allow-Origin`），
所以走服务端代理：

```
POST /admin-api/proxy-image {url}  →  服务端抓（无同源限制）
  →  二进制返给前端  →  canvas 转 webp  →  POST /admin-api/upload
```

「↓图」按钮会扫正文里所有 `![](http...)`，逐张处理，**失败的那几张保持原样**（不丢内容）。

### 3.4 预览

`POST /admin-api/preview {md}` → 服务端用**和前台同一个 `lib/md.js`** 渲染。
为什么不前端渲染：会变成两套 Markdown 实现，迟早不一致。
`md.js` 与老站 PHP 是 1278/1278 逐字节比对的，改它就破坏了那个保证，所以预览只读它、不改它。

## 四、踩过的坑

| 坑 | 现象 | 原因 |
|---|---|---|
| `position: sticky` 在 `overflow: hidden` 里 | 工具栏跑到正文下方 7px、和 textarea 重叠 | `overflow:hidden` 创建了不滚动的滚动容器，sticky 相对它算位置。改成普通流 + 正文内部滚 |
| `.awrap` 在手机列方向 `align-items: flex-start` | 760 视口下主区只有 340px | column 方向 align-items 控水平，flex-start 不拉伸 → `stretch` |
| 新建文章点「发布」存成草稿 | 按钮和结果不一致 | 状态取了 `#fStatus` 下拉框的值，而新建时下拉框默认"草稿"。**必须由按钮显式指定** |
| `contents` 表少列 | `table contents has no column named comments_num` | 真实表有一堆 NOT NULL 列（words/content_format/template/order/featured/allow_comment/password）+ 归档要用的 `pub_y`/`pub_m`，少一个就 1299 |
| 保存成功但归档页找不到 | 文章不出现 | `pub_y` / `pub_m` 为 NULL。归档页按年月分组，NULL 整篇消失 |

## 五、账号中心的两个路径版本

accountd 在两种部署里路由不同：

| 部署 | 登录 | 会话 |
|---|---|---|
| 本地开发版 | `/api/login` | `/api/session` |
| 线上部署版 | `/login` | `/session` |

**拼错不会报错，只会让人永远匿名**（表现是"登录了但右上角还显示登录按钮"）。
所以 `server.js` 的 `session()` 与 `lib/auth.js` 的 `forward()` 都按顺序探测一次，
把能用的路径缓存在进程里，之后直连。

线上由 Caddy 把 `bbs.laolv.org/account-api/*` 反代到 `laolv.org`（Cookie 是
`Domain=.laolv.org`，全站共用登录态）。重载 Caddy 时**不要带 Origin 头**：

```sh
docker exec myforum-caddy-1 curl -sS -X POST http://localhost:2019/load \
  -H 'Content-Type: text/caddyfile' --data-binary @/etc/caddy/Caddyfile
# 带 Origin 会 403（admin API 的 origin 检查）
```

## 六、验收命令

```sh
# 后台布局（6 档宽度 × 5 个页面：菜单宽度/溢出/触摸目标/表单溢出/对比度）
node tools/admin-check.js http://127.0.0.1:3500 1440,1180,760,390

# 编辑器全链路（工具栏/H2/加粗/webp 上传/魔数/保存/列表/前台可访问 + 自动清理）
node tools/admin-editor-test.js

# 截图（带登录）
MSYS_NO_PATHCONV=1 node tools/shot-admin.js /admin dash 1440
```

**测试账号**：本地 `laolv` / `test12345`（重置过本地 account 库；
线上账号密码见你自己的记录，别写进代码）。

# 二次开发

这套程序的结构是「一份源，分发到五个服务」。理解这一点，改代码就不会改漏。

## 三层结构

```
shared/                    ← 源。CSS、图标、菜单、壳、皮肤都在这里
├── tokens.css  blocks.css  shell.css  palettes.css
├── modules.js               后台模块与菜单清单
├── shell.js  skins.js  theme.js
├── icons/                   图标源
└── gen-*.js                 分发脚本

blogsrv/ bbssrv/ stat2/ codesrv/ dirsrv/
├── lib/modules.js          ← 生成物（文件头写着 AUTO-GENERATED）
├── public/tokens.css …     ← 生成物
└── server.js               业务代码，手写

src/shells/<key>/site.config.js   ← 频道模块清单，一行
```

**规则只有一条**：带 `AUTO-GENERATED from shared/xxx` 头的文件不要直接改 —— 下次跑生成脚本会被覆盖。改 `shared/` 里的源，然后跑对应的 `gen-*.js`。

## 生成物与它们的命令

| 脚本 | 生成什么 | 写到哪 |
|---|---|---|
| `node shared/gen-css.js` | `tokens.css` / `blocks.css` / `shell.css` / `palettes.css` | 五个服务的 `public/` |
| `node shared/gen-modules.js` | `lib/modules.js`（后台菜单与模块） | 五个服务 |
| `node shared/gen-shell.js` | `lib/shell.js` / `skins.js` / `theme.js` + `public/shell.css` | `blogsrv` `bbssrv` `stat2` `codesrv` `dirsrv` |
| `node shared/gen-icons.js` | 图标集 | 各服务 `lib/icons.js` |
| `node shared/gen-nav.js` | 导航数据 | 各服务 |
| `node shared/gen-channel-api.js` | 跨频道管理接口 | 各服务 |
| `node shared/gen-tags.js` / `gen-media.js` / `gen-webp.js` | 标签、媒体、图片转换 | 各服务 |

加 `--check` 只比对不写入，用来做一致性校验：

```bash
node shared/gen-modules.js --check    # 有服务里的副本与源不一致时退非 0
```

改完记得**跑一遍全部**（脚本之间会互相引用）：

```bash
for f in shared/gen-*.js; do node "$f"; done
```

## 模块系统：后台菜单从哪来

`shared/modules.js` 导出 `MODULES`，键就是模块：

| 模块 | 名称 | 说明 |
|---|---|---|
| `core` | 核心 | 账号、权限、设置、审计、备份。`always: true`，任何频道都有 |
| `content` | 内容 | 内容底座（文章/页面/分类的通用部分） |
| `blog` | 博客 | 文章、分类、评论、订阅 |
| `bbs` | 论坛 | 板块、主题、楼层、审核 |
| `dir` | 博客集 | 目录站（多站点聚合） |
| `code` | 源码 | 源码站（发布物清单） |
| `theme` | 主题站 | 主题/皮肤管理 |
| `stat` | 统计 | 报表、实时、漏斗 |
| `corp` | 企业站 | 官网、产品、案例 |

每个模块的 `menu` 数组决定后台左侧出现什么：

```js
// shared/modules.js 里某个模块的菜单项（结构示意）
{
  key: 'orders',
  href: '/admin/orders',
  label: '订单',
  icon: 'cart',
  group: '门店',        // 归到哪一组（内容/外观/频道/门店/用户/系统）
  minRole: 'admin',     // 最低角色
  sub: [                // 二级菜单，可选
    { href: '/admin/orders?status=paid', label: '已付款' },
  ],
}
```

角色从高到低：`admin`(40) → `editor`(30) → `author`(20) → `viewer`(10)。

## 加一个后台页

后台不是「一个页面一个文件」，而是 `lib/admin.js` 里的一张路由表 + 一个 switch 分发。加一页是四步，`server.js` 通常不用动。

**第一步：写页面模块。** 照着 `lib/admin-extra.js` 里 `auditPage(ctx)` 的形态写：

```js
// lib/admin-foo.js
'use strict';
function esc(s) { /* 照抄现成的转义函数 */ }
function fooPage(ctx) {
  return { body: '<h1>我的页面</h1><p>...</p>' };   // view：body 由外壳统一套
}
module.exports = { fooPage };
```

**第二步：在 `lib/admin.js` 的 `route()` 里加一行路径映射。**

```js
if (pathname === '/admin/foo') return { k: 'foo' };
```

**第三步：在同文件的 `switch (r.k)` 里加分发。**

```js
case 'foo': view = require('./admin-foo').fooPage(ctx); break;
```

**第四步：加菜单**（`shared/modules.js`，见上一节），然后 `node shared/gen-modules.js`。

刷新后台就能看到。要处理表单提交，再在 `server.js` 的 `/admin/...` 分支里加一个 POST 判断 —— 照抄插件页那段：取 `session(req)` 验角色 → `readForm(req)` 读表单 → 调模块的处理函数 → `redirect(res, url, 303)`。

**菜单和路由要同时存在**：只有菜单没有路由，点了 404；只有路由没有菜单，用户找不到入口。

## 加一个前台路由

前台也是同一套 `if (pathname === ...)` 分发。区别是要套前台的外壳（`L.layout` 或频道自己的壳）：

```js
if (pathname === '/feed.xml') {
  const xml = buildFeed();
  return text(res, xml, 'application/rss+xml; charset=utf-8', 200, 'public, max-age=600');
}
```

注意三点：

- **带 `Cache-Control`**：前台响应走浏览器与反代缓存，别一把 `no-store` 把缓存全废掉；
- **走统一的 `text()` / `html()` 封装**：压缩、ETag、安全头都在里面；
- **鉴权先看 `session(req)`**：别自己读 cookie。

## 加接口（给别的频道或前端用）

跨频道接口的约定在 `shared/channel-api.js`，由 `gen-channel-api.js` 分发到每个服务。加接口时改 `shared/` 里的源，再跑生成脚本 —— 这样四个服务里的实现永远一致。

`CHANNEL_ADMIN_KEY` 就是这套接口的通行证。这也解释了为什么它**上线后不能改**：改了所有跨频道调用一起 401。

## 多语言

统计站（`stat2`）带完整的语言包：`stat2/locales/zh-CN.json` 与 `en.json`，实现是 `lib/i18n.js`：

```js
const i18n = require('./lib/i18n');
i18n.t('网站统计')     // zh-CN 直接返回中文原文；en 查表返回 Analytics
```

**中文原文就是 key**，所以漏翻不会显示 `missing.key` 这种东西，只会显示中文。加一门语言 = 在 `locales/` 放一个 `xx.json`，键用中文原文，再在 `LOCALES` 里登记。

当前语言不是全局变量，而是请求上下文（`AsyncLocalStorage`），由 `runWith()` 设置、`currentLocale()` 读取 —— 所以并发请求不会串语言。

写文案时注意：**不要把品牌名写成翻译键**。曾经有个地方写成 `t('老吕统计')`，结果英文站把作者名当成了待翻译的词 —— 站名要走环境变量（`STAT_SITE_NAME` / `BBS_SITE_NAME`），不是翻译。

博客后台的多语言是另一套开关（`lib/db.js` 里的 `I18N_ON` + `/admin/i18n` 页面），负责内容的多语言版本，与界面语言不是一回事。

## 数据表与迁移

每个频道一个 SQLite，用 Node 内置的 `node:sqlite`（v22 起）：

```js
const { DatabaseSync } = require('node:sqlite');
const db = new DatabaseSync('/app/data/content.db');
```

加字段的规矩（踩过坑，写下来）：

1. **迁移挂在可写连接上**，不要挂业务请求路径 —— 否则每次读请求都可能触发一次 ALTER；
2. **幂等**：先查 `pragma_table_info('表名')` 看列在不在，不在才 `ALTER TABLE`；
3. **`node:sqlite` 是同步的**，大查询不要放在启动路径上，会把启动拖到超时。

```js
const cols = db.prepare("select name from pragma_table_info('blogs')").all().map(r => r.name);
if (!cols.includes('cover_alt')) db.exec('ALTER TABLE blogs ADD COLUMN cover_alt TEXT');
```

## 权限检查放在两个地方

- **菜单层**：`minRole` 控制「看不看得见」；
- **路由层**：页面自己再查一次 `me.role`，控制「调不调得动」。

只做菜单层是不够的 —— 用户可以直接敲 URL。两侧都要有，这是硬要求。

## 改完要做的三件事

```bash
# 1) 语法（node --check 查不出模板字符串里的语法错误，所以每改一个文件都过一遍）
for f in $(find blogsrv -name '*.js' -not -path '*/data/*'); do node --check "$f" || echo "FAIL $f"; done

# 2) 生成物一致（改过 shared/ 才有必要）
node shared/gen-modules.js --check && node shared/gen-css.js --check

# 3) 起容器看真效果（别只看代码）
docker compose up -d --build && docker compose logs -f app-blog
```

`node --check` 有两个查不出的地方：模板字符串里写了反引号、SQL 注释里的 `*/` —— 这两种都会截断字符串，语法检查却过。改完要看日志里有没有 `SyntaxError`，或者直接 `node -e "require('./server.js')"` 试加载。

## 五个不要

1. **不要直接改 `AUTO-GENERATED` 文件** —— 下次生成就没了。
2. **不要在容器里改代码** —— `src/` 是只读挂载，改了也写不进去。
3. **不要改 `data/` 里的库结构当成迁移** —— 手动 ALTER 一次，别的机器就没有这一列。
4. **不要把密钥写进代码** —— 走 `.env`，容器里读 `process.env`。
5. **不要在一个频道里 require 另一个频道的 `lib/`** —— 跨频道走 HTTP 接口（`CHANNEL_ADMIN_KEY`），否则打包时依赖会断裂。

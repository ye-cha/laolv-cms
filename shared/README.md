# shared/ — 生成源（改这里，然后跑生成器）

这个目录里的文件**不直接被任何程序加载**。每个程序里的副本都是生成出来的，
文件头写着 `AUTO-GENERATED from shared/xxx`。

一句话规则：

> **改 `shared/` 里的文件 → 跑对应的 `gen-*.js` → 提交两边。
> 直接改程序里的副本 = 改一次生效一次，下次跑生成器就被覆盖回来。**

## 源 → 生成器 → 产物

| 源文件 | 生成器 | 产物（各程序内） |
|---|---|---|
| `nav.json` + `chrome.js` | `gen-nav.js` | `lib/chrome.js` + `lib/nav.data.json` |
| `modules.js` | `gen-modules.js` | `lib/modules.js` |
| `shell.js` / `skins.js` / `theme.js` | `gen-shell.js` | `lib/{shell,skins,theme}.js` |
| `shell.css` + `palette-picker.css` | `gen-shell.js` | `public/shell.css` |
| `tokens.css` / `blocks.css` / `map.css` | `gen-css.js` | `public/{tokens,blocks,map,palettes}.css` |
| `tag-slug.js` | `gen-tags.js` | `lib/tag-slug.js` |
| `media-name.js` | `gen-media.js` | `lib/media-name.js` |
| `webp.js` | `gen-webp.js` | `lib/webp.js` |
| `channel-api.js` | `gen-channel-api.js` | `lib/channel-api.js` |
| 图标源（`blogsrv/public/` 里的 svg） | `gen-icons.js` | `lib/icons.js` |

分发目标：`blogsrv` `bbssrv` `stat2` `codesrv` `dirsrv`（目录不存在会自动跳过，
所以只装一部分的生产机上跑生成器也不会报错）。

## 怎么跑

```bash
# 全跑（推荐，顺序由脚本自己处理）
for g in shared/gen-*.js; do node "$g" || exit 1; done

# 只改了一处，就只跑那一处
node shared/gen-nav.js       # 改了 nav.json / chrome.js
node shared/gen-shell.js     # 改了 shell.js / shell.css / skins / theme

# 判据：不改文件，只核对产物是否与源同步（CI 用这个）
node shared/gen-shell.js --check
node shared/gen-modules.js --check
```

`--check` 不一致时退出码非 0 —— 用它代替"我看了一眼应该对"。

## 为什么要有这一层

四款程序共用一个内核，但它们是**四个独立进程、四份独立目录**，不能互相
`require` 上级路径（容器里没有那个目录）。所以共用代码只能靠"分发副本"。

代价是副本会漂移。真实发生过：`lib/chrome.js` 三处副本分别 31565 / 31503 字节，
差 62 字节 —— 谁都不会注意，但两个站的行为就是不一样。生成器头部带内容哈希，
就是为了让"不同步"这件事**可查**：

```
/* AUTO-GENERATED from shared/chrome.js (570f75912b3c) — 不要直接改这个文件 ... */
```

## 收纳判断

放 `shared/` 的条件是**两个以上程序要用**。只有一个程序用的东西不要放进来 ——
`shared/` 每多一个文件，就多一处"要记得跑生成器"的负担。

`palettes-build.js` 是例外：它不被分发，只在构建期被 `gen-shell.js` 调用，
把色系索引烘焙进 `theme.js`（详见该文件顶部注释）。

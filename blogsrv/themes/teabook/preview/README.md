# 主题示例页 · 怎么看

三个静态页，**双击就能看**（不需要服务器、不需要联网）：

| 文件 | 是什么 |
|---|---|
| `index.html` | 首页：书封 + 三种优势 |
| `article.html` | 文章页：三栏文档式 |
| `catalog.html` | 目录页：三章 27 篇 |

## ★ 为什么之前打开是"乱的"

原先这三页引用的是 `../../../public/tokens.css` 和 `../theme.css` —— 相对路径跨了三级目录。
双击（`file://`）或从盘符根打开时能命中，但**只要换成任何带根目录的静态服务**
（预览面板、`python -m http.server`、部署后的地址），这些路径就全部 404/403，
样式一个都没加载 → 页面裸奔，看起来就是"乱的"。

文件本身一直是好的，坏的是引用方式。

## 现在的做法：`assets/` 自包含

```
preview/
├── index.html        引用 assets/*.css（同目录，无上级路径）
├── article.html
├── catalog.html
├── build.js          从真源单向同步到 assets/
└── assets/           tokens / blocks / shell / palettes / theme
```

`assets/` 里每个文件首行带源文件哈希：

```
/* SYNCED from public/tokens.css @fdd7c66e4146 — 不要改这个文件 */
```

**不要手改 `assets/`** —— 改了会被下次同步覆盖，而且示例页会跟真实主题不一致。

## 改了主题之后要重新同步

```bash
node blogsrv/themes/teabook/preview/build.js          # 同步
node blogsrv/themes/teabook/preview/build.js --check  # 只检查（发现漂移就报错）
```

## 验证样式真的生效了

```bash
node tmp/verify-preview-css.js                        # file:// 方式，13/13
NO_PROXY_PW=1 node tmp/verify-preview-css.js http://127.0.0.1:3390   # http 方式，13/13
node tmp/audit-teabook.js                             # 主题规范审计，32/32
```

判据不只看"有没有 200"，而是量计算样式：`--brand` 有值、`--bk-wrap` 是 1372px、
字体不是 `Times New Roman`、正文 15.8/1.98/686。CSS 没加载时这四项全都不会成立。

## 这目录不进生产

`preview/` 是评审用的，不进任何容器部署路径。主题定稿后它留在仓库里当"版式说明书"。

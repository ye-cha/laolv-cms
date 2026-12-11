# 主题与外观

外观分两层，别混：**色系**（palette，只管颜色）和**版式**（layout，管结构与排版）。换颜色不用改模板，换版式不用重做配色。

## 色系：改一套颜色

色系是一组 CSS 变量。基准色写在 `blogsrv/themes/laolv/theme.css` 的 `:root` 里，其他色系是对它的覆盖块：

```
blogsrv/themes/
├── laolv/theme.css          ← 基准色（base: true），:root 里定义 --brand 等
└── palettes/
    ├── _index.json          ← 色系清单：key / 名称 / 描述 / 色板
    ├── amber.css
    ├── crimson.css
    ├── tea.css
    └── …                    共九套（laolv 是基准，没有单独文件）
```

`palettes/<key>.css` 里写的就是一个覆盖块，构建时会被 scope 成 `[data-palette="<key>"]`：

```css
/* palettes/tea.css 的形态 */
:root {
  --brand:      #3e7c46;
  --brand-deep: #33693a;
  --brand-ink:  #2c5c33;
  --brand-dim:  #eef5ef;
  --head-bg:    var(--brand);
}
```

**新增一套颜色，三步：**

1. `themes/palettes/<key>.css` —— 复制 `tea.css`，改色值；
2. `themes/palettes/_index.json` —— 在 `items` 里加一项（`key`、`name_zh`、`name_en`、`desc`、`swatch` 三个色值）；
3. `node shared/gen-css.js` —— 把新的色系 css 分发到五个服务的 `public/palettes.css`。

后台「外观」页会自动出现这一套，访客也能在页头切换。

**命名注意**：`name` 是历史字段，中英混排（「墨 Ink」）在纯英文页面会被读屏念成中文。新加的色系请写 `name_zh` / `name_en`，切换器按语言取，取不到才回落 `name`。

## 版式：换一套结构

`themes/` 下的目录就是一套版式：`jianbai`（简白）、`laolv`（默认）、`liumo`（离墨）、`kangri`（抗战记忆），企业站另有 `corp-*` 四套。每套是一个 `theme.css` 加自己的模板片段。

切换方式：后台「外观」→ 选版式；或者 URL 带 `?l=<layout>` 临时看（只对管理员生效）。

**改版式要连着看三个地方**，否则会出现「首页变了、文章页没变」：

- `theme.css`：颜色与排版规则；
- 模板：列表页、详情页、单页的 HTML 结构；
- `site.config.js` 里这个频道用哪套 layout。

## CSS 变量的层级

```
shared/tokens.css     基础变量（--bg / --ink / --line / --brand …）
   ↓ 被色系覆盖
palettes/<key>.css    [data-palette=key] 下的同名字覆盖
   ↓ 被版式覆盖
themes/<layout>/theme.css   版式自己的间距、字号、栅格
```

所以**改颜色改 palettes，不要改 tokens**；改 tokens 等于把九套色系的基准一起动了。

## 一个坑，值得单独说

`var(--x)` 指向一个**没定义**的变量时，整条声明都会作废 —— 不是「回落到默认值」，是这条 CSS 直接不生效。

```css
/* 如果 --brand-deep 没定义，下面这条 border-color 完全不生效 */
.card { border-color: var(--brand-deep); }
```

症状是「颜色不生效、但同一条规则里的其他属性生效」。改颜色前先 grep 变量真源：

```bash
grep -rn "\-\-brand-deep:" shared blogsrv/themes | head
```

## 图标

`shared/icons/` 是源，`node shared/gen-icons.js` 分发到各服务的 `lib/icons.js`。加图标：放 SVG 到源目录 → 跑生成 → 在菜单项的 `icon` 字段引用。

图标要求：单色线条、`viewBox="0 0 24 24"`、不写死 `fill` 颜色（用 `currentColor`），否则换色系时图标不跟着变。

## 站标与页头

站名、标识、页头配色在 `shared/skins.js`：

```js
// 结构示意
code: { name: '源码', host: 'mycode.laolv.org', mark: '/mark-white.svg', ... }
```

站名走环境变量（`BBS_SITE_NAME` / `STAT_SITE_NAME`），不写死在皮肤里 —— 别人装这套程序，页头不该出现作者的名字。

## 前端规范（这个项目自己守的几条）

写模板和样式时按这几条来，改出来的东西才跟现有页面一致：

- **可点的东西在静止状态就要看得出来**：标题是链接就用主色 + 细虚线底边；整卡可点就给箭头；正文链接用主色 + 常驻细下划线。不要只靠 hover 变色表达「这里能点」。
- **中文排版按中文来**：正文 16px / 行高 1.85，行宽 35–40 字；不要用英文的 1.5 行高配 14px。
- **不要写死颜色**：一律走变量，否则换色系时这一处不跟着变。
- **手机上不许横向溢出**：新加区块在 390px 宽度下过一遍。

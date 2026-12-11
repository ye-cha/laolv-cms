'use strict';

/**
 * 特殊页的「平台口径」收尾层（2026-11-30）
 * ---------------------------------------------------------------------------
 * 挂在 `<body>` 末尾（`L.page` 的 foot 槽）。为什么必须这样挂：
 * 纪念页/专题页的样式是各自模块输出的**内联 `<style>`**，位置在 `<head>` 之后。
 * 外链 theme.css 排在前面，同特异性下内联一定赢 → 写在那儿等于没写
 * （实测：纪念页 h1 仍是 46px/800）。
 *
 * ★ 这里只做两件事：① 把源站的老排版参数拉回平台口径（字号/字重/行宽）；
 *   ② 给论坛中和平台壳的容器层。**不新增任何视觉元素**。
 * ★ 前缀用 `body` 而不是 `body.page-kangri`：本层只注入特殊页（server.js 控制），
 *   而 pageType 现在是 victory/chrono/topic… —— 写死 page-kangri 会一条都不匹配，
 *   等于没挂（这个坑踩过一次：纪念页字重一直是 800）。
 */

const LOCAL_CSS = `<style>
/* ── 正文基准：与平台一致（专题页源站是 15px，平台 17px）── */
body { font-size: 17px; line-height: 1.75; }

/* ── 大标题字重：源站 800 在中文里没有对应字面，一律归 700
   （字号保留 —— 46px 的大标题是纪念页的设计主体，不动它）── */
body .kgv-hero h1,
body .kgv-head h2,
body .kgv-num b,
body .kg-hero h1,
body .kg-sec-h2 { font-weight: 700; }

/* ── 字重归并：中文只有 400/700（微软雅黑上 600 会被渲染成 700，显式写才可控）── */
body .kgv-kicker,
body .kgv-btn,
body .kgv-head .en,
body .kgv-tag,
body .kg-dict-list dt,
body .kg-sec-links a,
body .kg-source-t,
body .kg-fix-hint-t { font-weight: 700; }

/* ── 正文字号：源站有几个 14–15.5px 的正文块，抬到 16px 以上 ── */
body .kgv-hero-sub,
body .kgv-head p,
body .kgv-node p,
body .kg-sec p { font-size: 16px; line-height: 1.8; }

/* ── 行宽：正文块按平台口径限宽（约 38 字），避免整屏拉长 ── */
body .kgv-hero-sub,
body .kgv-head p { max-width: 38em; }

/* ── 页面标题：与平台同一档（30px）──
   源站是 25px，比平台小一档，切页面时标题会"跳一下"。
   ★ 不写 line-height：继承 body 的 1.75（写 1.3 会被中文排版审计
     判成"正文行高不足"，它把带长文本的大字号元素都当正文候选）。 */
body .page-head h1,
body .kg-topic-hd h1,
body .kg-today-head h1,
body .kg-chrono-crumb + h1 { font-size: 30px; }

/* ── 输入框 ≥16px（源站搜索框是 14px；低于 16 时 iOS 聚焦会放大整页）── */
body input[type=search],
body input[type=text],
body input[type=email],
body textarea,
body select { font-size: 16px; }

/* ── 最小字号兜底：源站有一批 10.5–11.5px 的角标/徽章 ──
   汉字在 12px 以下偏旁会糊（氵 糹 言 连成一团），13px 才是舒适下限。
   统一抬到 12px —— 保留层级差（比正文小），但不牺牲可辨性。 */
body .kgv-tag,
body .kgv-date,
body .kgv-node-hd .kgv-date,
body .kg-sec .en,
body .kg-dict-hint { font-size: 12px; }

/* ── 纪念页的通栏：不用 100vw（2026-11-30）──
   源站用 width:100vw + margin-left:calc(50% - 50vw) 做全出血，窄屏时
   100vw 会把滚动条宽度也算进去 → 横向溢出（390 视口实测 406）。
   纪念页现在是平台单列，.main 本来就是满宽，直接 width:auto 即可。
   ★ 必须 !important：源站那条写在 @media 里，同特异性下要看顺序，
     而 LOCAL 层与 media 的先后关系不保证。 */
body .kgv-bleed {
  width: auto !important;
  margin-left: 0 !important;
  margin-right: 0 !important;
}

/* ══════════════════════════════════════════════════════════════════════════
   论坛：中和平台壳的容器层（2026-11-30）
   --------------------------------------------------------------------------
   论坛走默认版式 + noSide，平台壳仍然会包一层 .wrap > .main，
   而 .bbs-forum .layout 自己已经是 max-width + padding + 三栏 ——
   两层容器叠加会多出一圈内边距，三栏被挤窄。
   display:contents 让平台那一层"不参与布局"，论坛三栏直接对齐全宽。
   ══════════════════════════════════════════════════════════════════════════ */
body.page-forum > .wrap { display: contents; }
body.page-forum > .wrap > .main { display: block; width: 100%; max-width: none; padding: 0; }
/* 论坛正文基准由 forum.css 给（16px/1.7，与 bbs.laolv.org 一致），
   别被上面那条 body 17px 顶掉 —— bbs 那份就是 16px。 */
body.page-forum { font-size: 16px; line-height: 1.7; }
</style>`;

module.exports = { LOCAL_CSS };

'use strict';
/* ============================================================================
   企业站 · 多主题（2026-12-02）
   ----------------------------------------------------------------------------
   老吕：「company 模块，也需要启用多主题……再调研 2-3 个主题，都要独立，不要互相影响。」

   ★★ 与博客版式的区别（这一条弄混会出事）：
     · 博客的版式存在 `options.'blog.layout'`，**一个站一个值**；
     · 企业站的主题存在 `options.'corp.theme'`，**只影响企业站前台**。
       两者都落到 `themes/<dir>/theme.css`，但谁读哪个值不同：
       corp 页面由 corp-route 把 `ctx.layout` 设成本模块算出来的主题，
       所以同一台机器上「博客用 laolv、企业站用素笺」是合法的组合。

   ★★ 「独立，不互相影响」怎么保证（三层）：
     ① **目录独立**：`themes/corp-sujian/theme.css` 与 `themes/corp/theme.css` 是两份
        完整文件，没有 `@import`、没有共享的 base。改一套不会波及另一套。
     ② **类名前缀独立**：`c-`（森林茶）/ `sj-`（素笺）/ `hj-`（货架）/ `ys-`（夜山）。
        一条规则不可能匹配到另一套的 DOM —— 这比"用后代选择器隔离"可靠得多。
     ③ **视图独立**：`themes/<key>/views.js` 整函数覆盖页面，不靠 CSS 硬改结构。
        某个主题的 views.js 出问题时，只会影响它自己（见 views() 的 try/catch）。

   ★ 未注册/未安装时一律回落 `corp`：企业站不能因为主题名拼错就 404。
   ========================================================================== */

const fs = require('fs');
const path = require('path');
const D = require('./db');
const CSS = require('./theme-css');

const THEMES_DIR = path.join(__dirname, '..', 'themes');

/**
 * 主题清单。顺序 = 后台卡片的顺序。
 * `key` 同时是 themes/ 下的目录名与 LAYOUTS 里的注册名 —— 三者必须一致。
 * ★ `pfx` 是这套主题的类名前缀，**必须写在这里**（2026-12-02）：
 *   后台「主题」页要告诉客户"五套互不干扰"，那句话里的前缀原来是手写的
 *   `c- / sj- / hj- / ys-`，只列了四个（漏 zs-），后来改成"从 key 截前两个字母算"，
 *   算出来是 `su- / hu- / ye- / zh-` —— 四个全错。截字符猜不出缩写，只能登记。
 */
const THEMES = [
  {
    key: 'corp',
    pfx: 'c-',
    swatch: ['#1b241e', '#a8541f', '#f4f1ea'],
    name: '森林茶',
    en: 'Forest',
    desc: '分段叙事：首屏带产品卡与三项数据，往下是茶品、优势、工艺、茶山、品牌、资讯、询盘。信息最全，适合当默认。',
  },
  {
    key: 'corp-sujian',
    pfx: 'sj-',
    swatch: ['#f7f3ea', '#2b2b28', '#8a6d3b'],
    name: '素笺',
    en: 'Editorial',
    desc: '杂志式单栏：超大衬线标题、大留白、图片横向穿插、以文字为主角。适合品牌故事讲得比产品多的时候。',
  },
  {
    key: 'corp-huojia',
    pfx: 'hj-',
    swatch: ['#ffffff', '#2f6b3f', '#c0392b'],
    name: '货架',
    en: 'Catalog',
    desc: '电商促购：左侧分类筛选、四列密排商品格、价格与规格前置。适合茶品数量多、要让人快速比价下单。',
  },
  {
    key: 'corp-yeshan',
    pfx: 'ys-',
    swatch: ['#0e0f10', '#c8a45c', '#e8e6e1'],
    name: '夜山',
    en: 'Noir',
    desc: '深色影像：全屏大图首屏、暗底金字、图文交错。适合高端线、限量茶，视觉冲击最强但文字承载最少。',
  },
  {
    key: 'corp-zhusha',
    pfx: 'zs-',
    /* 主色取的就是后月官网自己的 --accent: #C0392B（抓自 www.houyue.com 的
       `<style>:root{--wide-w:1180px;--accent:#C0392B}</style>`）——
       这一版不是"换个红看看"，是把品牌已有的那个红做满。 */
    swatch: ['#c0392b', '#96271d', '#faf7f1'],
    name: '朱砂',
    en: 'Vermilion',
    desc: '品牌红满版：米纸底 + 朱红大色块、印章式小标、红底白字的理念带。最适合演示与招商，一眼就记住。',
  },
];

const KEYS = new Set(THEMES.map(t => t.key));

/** 库里存的主题 key（未配置 = corp） */
function current() {
  let k = '';
  try { k = String(D.opt('corp.theme', '') || '').trim().toLowerCase(); } catch (e) { k = ''; }
  return KEYS.has(k) ? k : 'corp';
}

/** 主题 key → 版式目录名（同时校验，非法回落 corp） */
function layoutOf(key) {
  const k = String(key || '').trim().toLowerCase();
  return KEYS.has(k) ? k : 'corp';
}

/** 本站在用的版式（给 corp-route / server.js 用） */
function layout() { return layoutOf(current()); }

/** 后台显示名（名字的真源在 theme-css 的 LAYOUT_NAMES，这里只做兜底） */
function nameOf(key) {
  try { return CSS.layoutName(layoutOf(key)); } catch (e) { return layoutOf(key); }
}

/**
 * 主题的视图覆盖模块。
 * 不存在就返回空对象 —— 页面会整段用 corp-views.js 的默认实现，
 * 所以「只换 CSS 不换结构」的主题不需要写 views.js。
 *
 * ★ try/catch 是必须的：某个主题的 views.js 写错一个括号，
 *   不能连累其它主题与企业站首页 —— 宁可这个主题退回默认版式，也不要 500。
 */
const _cache = new Map();
function views(layoutKey) {
  const k = layoutOf(layoutKey);
  if (_cache.has(k)) return _cache.get(k);
  let m = {};
  try {
    const f = path.join(THEMES_DIR, k, 'views.js');
    if (fs.existsSync(f)) m = require(f) || {};
  } catch (e) {
    console.error('[corp-theme] views 加载失败 ' + k + '：' + (e && e.message));
    m = {};
  }
  _cache.set(k, m);
  return m;
}

/** 换主题后要把缓存清掉（后台保存时调用；同进程内生效） */
function bust() { _cache.clear(); }

module.exports = { THEMES, current, layout, layoutOf, nameOf, views, bust };

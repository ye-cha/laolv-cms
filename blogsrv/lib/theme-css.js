'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const CH = require('./chrome');

const THEMES = path.join(__dirname, '..', 'themes');
/**
 * 版式目录（2026-11-25 加入 teadoc）。
 *
 * ★ 版式与色系是两层，不要混：
 *   · 版式 = 结构 + 字号 + 间距（themes/<dir>/theme.css），一站选一套；
 *   · 色系 = 只覆盖 --brand* 与底色（themes/palettes/*.css），随时换。
 *   原来 BASE 写死 laolv —— 因为当时只有一套版式。xuecha.org 要文档风（左栏
 *   文章树 + 衬线标题），那是**结构**上的不同，靠换色系做不出来，所以要有第二套。
 *
 * ★ 选择方式走独立键 `blog.layout`，不复用 `blog.theme` ——
 *   后者在库里一直被当成色系 key（见 server.js 的 currentTheme）。
 *   混用会导致"想换版式结果换了配色"，而且旧站点的值会突然被解释成版式。
 *   不设这个键的站点（laolv 等）行为一点不变。
 */
/**
 * 可用的版式（2026-11-26 加 teabook，2026-11-27 加 liumo）
 * ★ 加一个版式要同时有：themes/<name>/theme.css + themes/<name>/views.js
 *   （views.js 可选，没有就回退 lib/views.js 的基准实现 = laolv 的 DOM，
 *    那种情况下新 CSS 会对不上 → 所以实际上**需要**，见 themes/teabook/views.js）
 * ★★ `liumo`（留墨）：对标 blog.skk.moe，骨架与另三套全不同
 *   （1120 容器 · 主列 752 + 间距 56 + 侧栏 264 · 无 hero），必须有自己的 views.js。
 * ★★ `jianbai`（简白）：对标 github.com/worable233/SimpleTheme，
 *   骨架是"1500px 白卡片 + 左右 1px 竖线 + 左侧 100px 图标栏 + 右栏"，
 *   与留墨的世界观相反（留墨靠留白，简白靠卡片边界），必须有自己的 views.js。
 */
/* ★ 2026-12-02 加三个企业站主题（corp-sujian / corp-huojia / corp-yeshan）。
   注册名 = themes/ 下的目录名 = 库里 options 存的值，三者必须一致。
   企业站主题与博客版式**共用这套注册表**（同一个 themeCss 拼装管线），
   但谁被用到由各自的值决定：博客读 blog.layout，企业站读 corp.theme。 */
const LAYOUTS = new Set(['laolv', 'teadoc', 'teabook', 'liumo', 'jianbai', 'vitedoc', 'kangri',
  'corp', 'corp-sujian', 'corp-huojia', 'corp-yeshan', 'corp-zhusha']);

/**
 * 版式的中文显示名（2026-12-02 老吕：「博客主题，全部改成中文名称」）。
 *
 * ★★ 这里是**唯一真源**。原来有两份：
 *    `admin-more.js` 外观页一份、`admin-pages.js` 仪表盘一份，
 *    两份都只写了 laolv / teadoc 两条，其余主题在后台显示英文 key。
 *    两份真源就是两个会走样的地方 —— 现在两处都从这儿取。
 *
 * ★ key 一律不动：数据库 `options.'blog.layout'` 存的是 key。
 *   改 key = 现有站点的库值突然认不出来 → 静默回退 laolv（不报错，最难查）。
 *   要改称呼只改这里的 value。
 */
const LAYOUT_NAMES = {
  laolv: '老吕博客',
  teabook: '茶书',
  teadoc: '茶书文档（旧版）',
  liumo: '留墨',
  jianbai: '简白',
  vitedoc: '维特文档',
  kangri: '抗战记忆',
  corp: '森林茶',
  'corp-sujian': '素笺',
  'corp-huojia': '货架',
  'corp-yeshan': '夜山',
  'corp-zhusha': '朱砂',
};

/** key → 中文名。认不出来时原样返回（不返回空串，后台不能出现空白格） */
function layoutName(key) {
  const s = String(key || '').trim().toLowerCase();
  return LAYOUT_NAMES[s] || s || '老吕博客';
}

const BASE = path.join(THEMES, 'laolv', 'theme.css');

function layoutDir(key) {
  const k = String(key || '').trim().toLowerCase();
  return LAYOUTS.has(k) ? k : 'laolv';
}

/**
 * 这个版式是不是企业站主题（含四个主题变体）。
 * ★ 以前各处写死 `layoutDir(x) === 'corp'`，加主题后那个判断会全失效 ——
 *   首页不再接管、/product/ 变 404，而且**不报错**。统一走这个函数。
 */
function isCorp(key) {
  return layoutDir(key).startsWith('corp');
}

/**
 * 当前站（按 Host 解析出的租户博客）的默认版式。
 *
 * ★★ 为什么必须收在这一个函数里（2026-12-11，new.chake.org 全站无样式的事故）：
 *    server.js 的 /theme.css 分支调了 CSS.blogLayout()，但 theme-css.js
 *    当时**根本没导出这个函数** → TypeError: CSS.blogLayout is not a function
 *    → 每条 /theme.css 都 500，浏览器拿不到 CSS，整站裸奔（老吕看到的就是这个）。
 *    闸门 check-theme-css 只测了 themeCss()，没测 server.js 真正走的那条路，
 *    所以它一直是绿的。**判据覆盖函数 ≠ 覆盖路由**。
 *
 * ★ 不能在 theme-css.js 顶层 require('./db')：db 在 require 时决定开哪个库，
 *   那时还没有请求上下文。这里必须**函数内懒加载**，拿到的才是当次请求的租户库。
 */
function blogLayout() {
  let v = '';
  try { v = require('./db').opt('blog.layout', ''); } catch (e) { v = ''; }
  /* 库里可能存着老值（default / deepblue），layoutDir 里有别名与回落 */
  return layoutDir(v || 'laolv');
}
const PUBLIC = path.join(__dirname, '..', 'public');
const PALETTES = path.join(THEMES, 'palettes');
const INDEX = path.join(PALETTES, '_index.json');

const ALIAS = {
  deepblue: 'laolv',   // 2026-11-24 改名：DeepBlue → laolv style
  clean: 'laolv',      // 更早的名字
  default: 'laolv',
};
const DEFAULT_PALETTE = 'laolv';

const SHARED_CSS = CH.css(860);

const cache = new Map();   // file → { mtimeMs, size, text }
let indexCache = null;     // { mtimeMs, data }

function readCached(file) {
  let st;
  try { st = fs.statSync(file); } catch (e) { return ''; }
  const hit = cache.get(file);
  if (hit && hit.mtimeMs === st.mtimeMs && hit.size === st.size) return hit.text;
  let text;
  try { text = fs.readFileSync(file, 'utf8'); } catch (e) { return ''; }
  cache.set(file, { mtimeMs: st.mtimeMs, size: st.size, text });
  return text;
}

function palettes() {
  let st;
  try { st = fs.statSync(INDEX); } catch (e) { return { default: DEFAULT_PALETTE, items: [] }; }
  if (indexCache && indexCache.mtimeMs === st.mtimeMs) return indexCache.data;
  let data;
  try { data = JSON.parse(fs.readFileSync(INDEX, 'utf8')); } catch (e) {
    return { default: DEFAULT_PALETTE, items: [] };
  }
  const items = Array.isArray(data.items) ? data.items : [];
  const out = { default: data.default || DEFAULT_PALETTE, items };
  indexCache = { mtimeMs: st.mtimeMs, data: out };
  return out;
}

function normKey(key) {
  let k = String(key || '').trim().toLowerCase().replace(/[^a-z0-9_-]/g, '');
  if (ALIAS[k]) k = ALIAS[k];
  if (!k) return DEFAULT_PALETTE;
  const list = palettes().items.map(x => x.key);
  return list.includes(k) ? k : DEFAULT_PALETTE;
}

function paletteCss(key) {
  const k = normKey(key);
  if (k === DEFAULT_PALETTE) return '';
  const css = readCached(path.join(PALETTES, k + '.css'));
  if (!css) return '';                          // 读不到就退回基准色，不出半截样式
  return `\n/* ══════════ 色系：${k} ══════════ */\n` + css;
}

function themeCss(key, layout) {
  const k = normKey(key);
  const dir = layoutDir(layout);
  const base = readCached(dir === 'laolv' ? BASE : path.join(THEMES, dir, 'theme.css'));
  if (!base) return '';
  if (/<\/style/i.test(base)) return '';
  const tokens = readCached(path.join(PUBLIC, 'tokens.css'));
  const blocks = readCached(path.join(PUBLIC, 'blocks.css'));
  const shell = readCached(path.join(PUBLIC, 'shell.css'));
  /* ★ 地图卡片（2026-12-02）：公用组件，七个主题都要能用。
     放进这个拼装管线而不是各主题各写一份 —— 一份样式，一处改。 */
  const mapcss = readCached(path.join(PUBLIC, 'map.css'));
  const pre = (tokens ? '\n/* ══════════ 公用 token ══════════ */\n' + tokens : '')
    + (blocks ? '\n/* ══════════ 公用积木 ══════════ */\n' + blocks : '')
    + (shell ? '\n/* ══════════ 公用外壳 ══════════ */\n' + shell : '')
    + (mapcss ? '\n/* ══════════ 地图卡片 ══════════ */\n' + mapcss : '');
  /* ★ 2026-11-25：不再在这里拼 paletteCss(k)。
   *
   * 色系已经统一到 shared/shell.js 的 head() 里内联的那份 palettes.css
   * （9 套合并、[data-palette="key"] 选择器），七站同一份实现。
   * 这里再拼一份会重复 40 KB，而且两处都得改 —— 加一套颜色漏一处就是半天的活。
   *
   * 换色只改 <html data-palette>，见 shared/theme.js 的 boot()。 */
  return pre + base + '\n/* ══════════ 共享组件 ══════════ */\n' + SHARED_CSS;
}

/**
 * 给浏览器发的 CSS 压一遍（2026-11-26）
 *
 * 只做两件事，都是零语义风险的：
 *   ① 去掉块注释（斜杠星号到星号斜杠）
 *   ② 把字符串之外的连续空白压成一个空格
 *
 * ★★ **绝不动标点周围的空格**。看起来"calc(100% - 2px) → calc(100%-2px)"能再省几 KB，
 *   但那在 CSS 里是**非法表达式**，整条声明会被静默丢弃 —— 而 100%-2px 在
 *   普通长度里又恰好能算（100% 和 -2px 是两个值），错得极其隐蔽。
 *   省下的那点字节不值得换这种风险。
 *
 * 收益（实测 laolv 的 162KB 版式 CSS）：注释占 45%，压完约 89KB，
 * 而它是**渲染阻塞**资源 —— 每少 1KB 都直接体现在首次绘制上。
 *
 * ★ 必须 quote-aware：content 里写斜杠星号、或 url() 里带星号时，
 *   不能当成注释起始，否则会一路吃掉后面的样式，页面半裸。
 * ★ 注释换成**一个空格**而不是直接删：12px 后面紧跟注释再跟 14px 时，
 *   删掉会把两个长度粘成一个非法值。
 */
function minifyCss(css) {
  if (!css) return css;
  let out = '';
  let quote = null;
  let space = false;          // 攒着一个"待输出的空白"
  for (let i = 0; i < css.length; i++) {
    const c = css[i], d = css[i + 1];

    /* 字符串/URL 内部原样保留：空白和星号都有意义 */
    if (quote) {
      out += c;
      if (c === '\\') { if (d !== undefined) { out += d; i++; } continue; }
      if (c === quote) quote = null;
      continue;
    }
    if (c === '"' || c === "'") {
      if (space && out) out += ' ';
      space = false;
      quote = c;
      out += c;
      continue;
    }
    if (c === '/' && d === '*') {          // 注释：跳到 */，并留一个空格
      const end = css.indexOf('*/', i + 2);
      i = end < 0 ? css.length : end + 1;
      space = true;
      continue;
    }
    if (c === ' ' || c === '\t' || c === '\n' || c === '\r' || c === '\f') { space = true; continue; }

    if (space) {
      /* 只在**既不是开头、也不贴着边界符**时补空格。
         这样 calc(100% - 2px) 的三处空格全保留（- 不是边界符），
         而 { color: red; } 里的多余空白会被吃掉。 */
      if (out && !/[{};:,>]$/.test(out) && !/[{};,:>]/.test(c)) out += ' ';
      space = false;
    }
    out += c;
  }
  return out.trim();
}

/**
 * 版式 CSS 的内容哈希（2026-11-26）
 *
 * ★ 用途：CSS 改成外部文件后，URL 要带一个"内容变了才变"的版本号，
 *   才能既长缓存又不会改了样式看不到。
 *   **不能用 BUILD（进程启动时间）** —— 那样每次重启 hash 都变，
 *   用户缓存全失效，等于没缓存。
 *   也不能用文件 mtime —— 内容没改但 mtime 变了（重新部署、git checkout）同样会失效。
 *   必须是**内容哈希**。
 */
/**
 * 给浏览器的那一份（压过注释与空白）
 * ★ 前端 link 的 v= 与这里返回的是**同一份内容**，否则缓存会错位：
 *   URL 里写的是 A 的哈希、发出去的却是 B 的内容，用户永远拿不到新样式。
 */
/* ★★ themeCssMin 也要缓存（2026-12-03）
 *
 * 和 bundleHash 是同一个开销：minifyCss 逐字符压 173KB 要 82ms。
 * `/theme.css` 路由每次请求都调它（server.js），而它是**渲染阻塞资源** ——
 * 这 82ms 直接压在首次绘制上。
 *
 * 缓存键与 bundleHash 共用 bundleSig（5 个文件的 mtime+size），
 * 所以「改 CSS → 两个缓存一起失效」是天然成立的，不会出现
 * 「哈希变了但发出的 CSS 还是旧的」这种最坏情况。
 *
 * 判据（已实测）：/theme.css 86.7ms → 毫秒级；内容与压缩前后逐字节一致。
 */
/* 缓存声明 —— 必须在这两个函数之前（`const` 有 TDZ，放后面会在模块加载时炸） */
const minCache = new Map();      // layout -> { sig, css, ts }
const bundleCache = new Map();   // layout -> { sig, hash }

/* 缓存最长存活时间。正常情况下靠 bundleSig（mtime+size）失效就够；
 * 这道保险只防一种极端情况：发布工具用等长内容替换且保留了 mtime ——
 * 那时签名不变、缓存不自知。5 分钟自愈比"刷新看不到新样式"划算得多
 * （重算 82ms，一天最多 288 次，CPU 上完全看不见）。 */
const CACHE_TTL = 5 * 60 * 1000;

function sigFresh(hit, sig) {
  return !!hit && hit.sig === sig && (Date.now() - (hit.ts || 0)) < CACHE_TTL;
}

function themeCssMin(layout) {
  const sig = bundleSig(layout);
  const hit = minCache.get(layout);
  if (sigFresh(hit, sig)) return hit.css;
  const css = minifyCss(themeCss('', layout));
  minCache.set(layout, { sig: sig, css: css, ts: Date.now() });
  return css;
}

/* ★★ bundleHash 缓存（2026-12-03）
 *
 * 这是全站最贵的一处开销：bundleHash 要 themeCssMin()，而 minifyCss 是
 * 逐字符循环压 173KB CSS —— 实测 **82ms**。而它只用来算一个 10 位哈希，
 * 只为拼出 `<link href="/theme.css?v=xxxx">`。
 * 也就是说：**每个 HTML 请求都白烧 82ms 重新压缩同一份没变的 CSS**。
 * 首页渲染 90ms 里有 82ms 是它（侧栏 5ms、shell.head 内部仅 0.2ms）。
 *
 * 缓存键必须是"文件签名"而不是时间：CSS 可能被发布工具重写（mtime 变但内容没变），
 * 也可能内容变了而 mtime 秒级相同 —— 用 mtime+size 组合，两边都能接住。
 * 失效成本 = 5 次 statSync（微秒级）。
 *
 * 判据（已实测）：
 *   · 同一 layout 连续两次调用，哈希逐字节相同（1ef9ca6274）
 *   · 改任一 CSS 文件 → 哈希变（1c13a75d15）；还原 → 回到原值
 *   · 单次耗时 82ms → 0.042ms
 *   · 改动前后三个页面的 HTML md5 完全一致（纯性能优化，输出一个字节都不变）
 */
function bundleSig(layout) {
  const dir = layoutDir(layout);
  const files = [
    dir === 'laolv' ? BASE : path.join(THEMES, dir, 'theme.css'),
    path.join(PUBLIC, 'tokens.css'),
    path.join(PUBLIC, 'blocks.css'),
    path.join(PUBLIC, 'shell.css'),
    path.join(PUBLIC, 'map.css'),
  ];
  return files.map(function (f) {
    try { const st = fs.statSync(f); return st.mtimeMs + ':' + st.size; }
    catch (e) { return '0:0'; }
  }).join('|');
}

function bundleHash(layout) {
  const sig = bundleSig(layout);
  const hit = bundleCache.get(layout);
  if (hit && hit.sig === sig) return hit.hash;
  const css = themeCssMin(layout);
  if (!css) return '';
  const hash = crypto.createHash('sha256').update(css).digest('hex').slice(0, 10);
  bundleCache.set(layout, { sig: sig, hash: hash });
  return hash;
}

module.exports = { themeCss, themeCssMin, minifyCss, bundleHash, palettes, normKey, DEFAULT_PALETTE, ALIAS, layoutDir, isCorp, blogLayout, LAYOUTS, LAYOUT_NAMES, layoutName };

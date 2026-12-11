/* AUTO-GENERATED from shared/theme.js (ad5fc635863f) — 不要直接改这个文件，改 shared/theme.js 后跑 node shared/gen-shell.js */
'use strict';

/*
 * 配色（色系）的运行时解析 —— 七站共用同一份实现。
 *
 * ★ 这份文件是**生成物**：真源是 shared/theme.js，由 shared/gen-shell.js
 *   复制到各站 lib/theme.js。不要改各站的副本。
 *
 * ── 两层来源 ────────────────────────────────────────────────────────
 *
 * 1. 站长的**默认色**：后台「外观」选一个，写到各站自己的 data/theme.json。
 *    为什么是文件不是数据库：codesrv 根本没有数据库；这个值只有一个字段，
 *    丢了也只是回到默认蓝。写入方是 blogsrv 统一推送，各站只读。
 *
 * 2. 访客**自己的选择**：Cookie `lv_pal`，点页脚色点就存 30 天。
 *    优先于默认色 —— 这就是"用户可以在前台自由切换颜色"。
 *
 * ── 生效方式：一个属性 + 一份 CSS，不换任何 <link> ───────────────────
 *
 * 9 套色系的规则全在同一个 palettes.css 里，选择器是 `[data-palette="key"]`。
 * 换色只改 `<html data-palette>`：同步生效、零网络请求、没有那一帧白。
 *
 * ★ 默认色 + 访客 cookie 都由 shared/shell.js 的 head() 里一段内联脚本决定，
 *   在第一次绘制前就位。为什么不各自改 5 个 layout 的 <html 标签>：
 *   那要改五处、还得把 req 一路传进每个 page() —— 而这里一处实现，七站生效。
 *
 * ★ 关掉 JS 时：默认色照样生效，页面完整可读；只是不能自己换色。
 *   这符合本站底线"关掉 JS 也能读完整篇"。
 */

const fs = require('fs');
const path = require('path');

/* 色系清单是**构建期烘焙**的（见 shared/gen-shell.js 的 palettesIndexSrc）。
 * 运行期不能去读 blogsrv/themes/palettes/ —— 别的容器里没有那个目录。 */
/* 各站 lib/ 下是生成好的 palettes-index.js；直接从 shared/ 直接跑时还没有它，
 * 就退回读源索引（只发生在本地调试，容器里一定走前者）。 */
let PB;
try { PB = require('./palettes-index'); }
catch (e) { PB = require('./palettes-build').index(); }

const COOKIE = 'lv_pal';
const DEFAULT = PB.default || 'laolv';
const KEYS = (PB.items || []).map(x => x.key);
const KINDS = new Set(KEYS);

/** 各站的 data/theme.json（没有 data 目录的服务会自动建） */
function file() {
  const dir = process.env.THEME_DIR || process.env.DATA_DIR || path.join(__dirname, '..', 'data');
  return path.join(dir, 'theme.json');
}

let _cache = null;
let _cacheAt = 0;
const TTL = 5000;   // 5 秒。推送方写入后会当场清缓存，这个 TTL 只是兜底

/** 站长的默认色（读不到就是 laolv —— 不让页面因为配置缺失而崩） */
function fallback() {
  const now = Date.now();
  if (_cache !== null && now - _cacheAt < TTL) return _cache;
  let v = DEFAULT;
  try {
    const j = JSON.parse(fs.readFileSync(file(), 'utf8'));
    if (j && KINDS.has(j.palette)) v = j.palette;
  } catch (e) { /* 文件不存在 / 坏了 → 默认蓝 */ }
  _cache = v;
  _cacheAt = now;
  return v;
}

/** 写默认色。只有 blogsrv 的推送接口会调它。 */
function setDefault(key) {
  const k = String(key || '').trim();
  if (!KINDS.has(k)) return false;
  const f = file();
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, JSON.stringify({ palette: k, at: Math.floor(Date.now() / 1000) }) + '\n');
  _cache = k;
  _cacheAt = Date.now();
  return true;
}

/**
 * palettes.css 的**正文**（各站都是内联进 <style>，不是 <link>）。
 *
 * 为什么内联：七站的 CSS 全是内联的（tokens + blocks + shell + 自己的）。
 * 多一个 <link> 就多一次请求；内联后顺序天然是"最后写"，色系一定覆盖得住。
 * 40 KB 的文本按 mtime 缓存，不每次请求都读盘。
 */
let _cssText = null;
let _cssMtime = 0;
function inlineCss() {
  const f = path.join(__dirname, '..', 'public', 'palettes.css');
  try {
    const st = fs.statSync(f);
    if (_cssText === null || st.mtimeMs !== _cssMtime) {
      _cssText = fs.readFileSync(f, 'utf8');
      _cssMtime = st.mtimeMs;
    }
  } catch (e) { return ''; }
  return _cssText;
}

/**
 * 自己选的颜色要**跨子域**记住。
 *
 * 老吕 2026-11-25 的场景：在 laolv.org 挑了墨色，去 bbs.laolv.org 应该还是墨色。
 * 只写 `path=/` 得到的是 host-only cookie，换个子域就丢了 —— 实测就是
 * 博客是墨色、论坛还是默认的板岩。
 *
 * 所以取"最后两段"当域：bbs.laolv.org → .laolv.org，laolv.org → .laolv.org。
 * 点太少的（localhost、127.0.0.1、ip）不加 domain —— 加了浏览器直接不认这个 cookie。
 * 别人装这套主题时同样是"整个主域共用"，这也符合直觉。
 */
const COOKIE_DOMAIN_JS = 'function dom(){var h=location.hostname,p=h.split(".");'
  + 'if(p.length<2||/^[\\d.]+$/.test(h)||h==="localhost")return "";'
  + 'var two=p.slice(-2).join("."),sld=/^(com|net|org|gov|edu)\\.(cn|tw|hk|mo|uk|jp)$/.test(two);'
  + 'var base=sld?p.slice(-3).join("."):two;'
  + 'return ";domain=."+base;}';

/**
 * 首屏前把 data-palette 定下来（默认色 + cookie 覆盖）。
 *
 * 必须是 <style> **之前**的内联脚本：属性在第一次绘制前就位，不会闪一下蓝再变。
 * 不取任何资源、不动布局，几十字节。
 */
function boot() {
  return '<script>!function(){var d=' + JSON.stringify(fallback())
    + ',k=' + JSON.stringify(KEYS)
    + ',m=document.cookie.match(/(?:^|;\\s*)' + COOKIE + '=([^;]*)/)'
    + ',v=m?decodeURIComponent(m[1]):""'
    + ';document.documentElement.setAttribute("data-palette",k.indexOf(v)>=0?v:d)}();</script>';
}

/**
 * 页脚那排色点。
 *
 * 为什么放页脚：读完文章才有空挑颜色。放页头会跟导航抢注意力，
 * 而"换个颜色"不是每次访问都要做的动作。
 *
 * 默认 hidden，由脚本打开 —— 没有 JS 时这排点不出现，页面照样完整。
 */
/**
 * 配色切换器的界面文字（2026-11-27）
 *
 * ★ 老吕问「多语言翻译没移过来？」时查出来的：这一小块一直是硬编码中文，
 *   英文/日文页面上也写着「配色 / 恢复默认」。
 * ★ 为什么字典写在这里而不是走各站的 i18n：
 *   theme.js 是**七站共用的生成器**，不该 require 任何一个站的 i18n。
 *   这里只有两个词，内联一份 9 语言最小字典，比跨站依赖干净。
 */
const SW_TEXT = {
  zh: { cap: '配色', reset: '恢复默认' },
  tw: { cap: '配色', reset: '恢復預設' },
  en: { cap: 'Color', reset: 'Reset' },
  ja: { cap: '配色', reset: '初期化' },
  ko: { cap: '색상', reset: '기본값' },
  fr: { cap: 'Couleur', reset: 'Défaut' },
  es: { cap: 'Color', reset: 'Predeterminado' },
  ru: { cap: 'Цвет', reset: 'Сбросить' },
  ar: { cap: 'اللون', reset: 'إعادة تعيين' },
};

function switcher(lang) {
  const W = SW_TEXT[lang] || SW_TEXT.zh;
  /* ★ 色系名按语言取（2026-11-27）：`name` 是「墨 Ink」这种中英混排，
     纯英文页面上读屏会念出「墨」。优先用 name_zh / name_en，
     取不到才回落 name —— 老配置（只有 name）不受影响。 */
  const zh = !lang || lang === 'zh' || lang === 'tw';
  /* ★ 中文页面**保持原值**（「墨 Ink」这种中英混排是原本的设计，不动它）；
     只有非中文才换成纯外文名。这样 laolv / 学茶网中文页的字节不发生变化，
     而英文页面上读屏不会再念出「墨」。 */
  const palName = (it) => (zh ? (it.name || it.key) : (it.name_en || it.name || it.key)) || it.key;
  const cur = fallback();
  const dots = (PB.items || []).map(it => {
    const c = (it.swatch && it.swatch[0]) || '#999';
    const nm = palName(it);
    return '<button type="button" class="pl-dot' + (it.key === cur ? ' on' : '') + '"'
      + ' data-palette="' + it.key + '" style="--c:' + c + '"'
      + ' aria-pressed="' + (it.key === cur) + '"'
      + ' aria-label="' + nm + '" title="' + nm + '"></button>';
  }).join('');
  return '<div class="pl-pick" data-pl hidden role="group" aria-label="' + W.cap + '">'
    + '<span class="pl-pick-t">' + W.cap + '</span>' + dots
    + '<button type="button" class="pl-reset" data-pl-reset hidden>' + W.reset + '</button>'
    + '</div>';
}

/** 页脚脚本：点一下换属性 + 存 cookie，不刷新页面 */
function script() {
  return '<script>!function(){' + COOKIE_DOMAIN_JS
    + 'var b=document.querySelector("[data-pl]");if(!b)return;'
    + 'b.hidden=false;var r=document.documentElement,d=b.querySelectorAll(".pl-dot"),'
    + 'x=b.querySelector("[data-pl-reset]");'
    + 'function sync(k){for(var i=0;i<d.length;i++){var on=d[i].getAttribute("data-palette")===k;'
    + 'd[i].classList.toggle("on",on);d[i].setAttribute("aria-pressed",String(on));}'
    + 'if(x)x.hidden=(k==="' + DEFAULT + '");}'
    + 'sync(r.getAttribute("data-palette"));'
    + 'b.addEventListener("click",function(e){var t=e.target,'
    + 'o=t.closest?t.closest(".pl-dot"):null;'
    + 'if(o){e.preventDefault();var k=o.getAttribute("data-palette");'
    + 'r.setAttribute("data-palette",k);'
    + 'document.cookie="' + COOKIE + '="+encodeURIComponent(k)+";path=/;max-age=2592000;samesite=lax"+dom();'
    + 'sync(k);return;}'
    + 'var q=t.closest?t.closest("[data-pl-reset]"):null;'
    + 'if(q){e.preventDefault();document.cookie="' + COOKIE + '=;path=/;max-age=0"+dom();location.reload();}});'
    + '}();</script>';
}

/** 后台色卡用：清单给出去，省得调用方自己读生成物 */
function list() { return PB.items || []; }

module.exports = {
  COOKIE, DEFAULT, KEYS, KINDS,
  fallback, setDefault, inlineCss, boot, switcher, switcherText: (lang) => (SW_TEXT[lang] || SW_TEXT.zh), script, list, file,
};

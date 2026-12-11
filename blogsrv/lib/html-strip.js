'use strict';
/* ============================================================================
   html-strip.js —— 输出到浏览器的注释统一清洗（2026-12-11）
   ----------------------------------------------------------------------------
   老吕：「页面的注释全部清除」。这里清理三类：

     ① HTML 注释      `<!-- … -->`
     ② 内联 CSS 注释  `<style>` 里的星斜杠注释（palettes.css 是内联的，40KB 全是设计说明）
     ③ 内联 JS 注释   `<script>` 里的双斜杠与块注释（见 lib/js-strip.js，带编译校验兜底）

   ★★ 为什么放在"响应出口"一处做，而不是逐个模板去删：
     注释散在 layout.js（统计段、footer 段）、comments.js（蜜罐）、admin-pages.js、
     admin.js、install.js、public/palettes.css 等至少 8 处，而且以后新代码还会冒出来。
     逐个删必漏一处 —— 铁律「判据分散几处 = 必漏一处，收口唯一出口」。

   ★★ 必须保护的容器（剥了就是改坏用户内容）：
     · `<pre>` / `<code>`  —— 文章里的代码示例，里面的 `<!-- x -->` 是**示例文本**
     · `<textarea>`        —— 编辑框回填的原文
     · `<script>`          —— HTML 注释剥离时整体跳过（里面是 JS，JS 自己那套另行处理）
   ★ 不保护的：`<style>`（CSS 注释纯粹是给人看的，剥了零影响）

   判据（可复跑，见 tools/check-page-clean.js）：
     线上任意页面 → HTML 注释 0、`<style>` 内 CSS 注释 0、内联 JS 注释 0，
     且所有内联脚本仍能通过 V8 编译。
   ========================================================================== */

const { stripScriptsInHtml } = require('./js-strip');

/* ① HTML 注释：先整体跳过 pre/code/textarea/script，再删注释 */
const COMMENT_KEEP_RE =
  /(<pre\b[^>]*>[\s\S]*?<\/pre>|<code\b[^>]*>[\s\S]*?<\/code>|<textarea\b[^>]*>[\s\S]*?<\/textarea>|<script\b[^>]*>[\s\S]*?<\/script>)|<!--[\s\S]*?-->/gi;

/**
 * 剥 CSS 注释（引号内的星斜杠不算注释）。
 *
 * ★ 必须 quote-aware：`content` 里写字面量、或 url() 里带星号时，
 *   不能当成注释起始，否则会一路吃掉后面的样式，页面半裸。
 * ★ 注释换成**一个空格**而不是删掉：`12px` 与 `14px` 之间的注释若直接删，
 *   会把两个长度粘成一个非法值。
 */
function stripCssComments(css) {
  if (typeof css !== 'string' || css.indexOf('/*') === -1) return css;
  let out = '', quote = null;
  for (let i = 0; i < css.length; i++) {
    const c = css[i], d = css[i + 1];
    if (quote) {
      out += c;
      if (c === '\\') { if (d !== undefined) { out += d; i++; } continue; }
      if (c === quote) quote = null;
      continue;
    }
    if (c === '"' || c === "'") { quote = c; out += c; continue; }
    if (c === '/' && d === '*') {
      const end = css.indexOf('*/', i + 2);
      i = end < 0 ? css.length : end + 1;
      out += ' ';
      continue;
    }
    out += c;
  }
  return out;
}

const STYLE_RE = /<style\b([^>]*)>([\s\S]*?)<\/style>/gi;

/**
 * 清洗一段 HTML。幂等：跑两次与跑一次结果相同。
 * @param {string} s
 * @returns {string}
 */
function stripComments(s) {
  /* 快路径：绝大多数片段（JSON 接口、纯文本）什么都不含，一次 indexOf 就返回 */
  if (typeof s !== 'string'
    || (s.indexOf('<!--') === -1 && s.indexOf('<style') === -1 && s.indexOf('<script') === -1)) return s;

  let out = s;

  /* ② 先处理 <style>（此时 script/pre 内容还没被 ① 动过，顺序无依赖） */
  if (out.indexOf('<style') !== -1) {
    out = out.replace(STYLE_RE, (m, attr, css) => `<style${attr}>${stripCssComments(css)}</style>`);
  }

  /* ① HTML 注释（保护 pre/code/textarea/script） */
  if (out.indexOf('<!--') !== -1) {
    out = out.replace(COMMENT_KEEP_RE, (m, keep) => (keep === undefined ? '' : keep));
  }

  /* ③ 内联 JS 注释 */
  if (out.indexOf('<script') !== -1) {
    out = stripScriptsInHtml(out);
  }

  return out;
}

module.exports = { stripComments, stripCssComments };

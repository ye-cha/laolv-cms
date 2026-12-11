'use strict';
/* ============================================================================
   js-strip.js —— 剥掉内联 <script> 里的注释（2026-12-11）
   ----------------------------------------------------------------------------
   老吕：「页面的注释全部清除」。HTML 注释与内联 CSS 注释已在 server.js 的
   stripComments() 里统一处理；剩下内联 JS 里的双斜杠说明与星斜杠块注释
   还在页面源码里露着（实测文章页一篇就有 14 处）。

   为什么不用正则一把梭：
     · `https://…` 里的 `//` 不是注释，删了 URL 就断；
     · 正则字面量 `/a\/b/.test(x)` 里的 `\/` 也不是注释；
     · 模板字符串里 `` `${a}//${b}` `` 是文本，不是注释。
   所以这里是一个**字符级状态机**，认字符串/模板/正则/注释四种状态。

   ★★ 安全兜底（这条是这个模块存在的理由）：
     剥完必须能被 V8 **编译通过**（用 vm.Script 编译，不执行）。
     编译不过就**原样返回**，一个字符都不改。
     ⇒ 最坏结果只是"这段脚本的注释没剥掉"，绝不会把页面脚本弄坏。
     ★ 编译不通过也可能本来就是坏的（页面里本来就有语法错），那种情况原样返回同样正确。

   ★ 缓存：同一段脚本在列表页/详情页反复出现，剥一次就够了。
     key 用内容 sha1，value 是剥好的文本；上限 500 条，超了清空。
     （不清空会随文章数线性涨内存；500 条 × 平均 2KB ≈ 1MB，够用且安全。）

   ★ 只处理真 JS：`type="application/ld+json"` 等 JSON 脚本**跳过** ——
     它是数据不是代码，剥 `//` 会把 `"url":"https://…"` 打成 `"url":"https:`。
   ========================================================================== */

const crypto = require('crypto');
const vm = require('vm');

/* 这些 Token 之后出现的 `/` 是**正则起始**，不是除号。
   反过来：`)` `]` 标识符 数字 之后出现的 `/` 是除号。 */
const REGEX_PREV = new Set([
  '(', ',', '=', ':', '[', '!', '&', '|', '?', '{', '}', ';', '+', '-', '*', '%',
  '<', '>', '~', '^', '=>',
]);
const REGEX_KEYWORDS = new Set([
  'return', 'typeof', 'instanceof', 'in', 'of', 'new', 'delete', 'void',
  'throw', 'case', 'do', 'else', 'yield', 'await',
]);

/**
 * 剥 JS 注释。失败（编译不过）时返回原文。
 * @param {string} code
 * @returns {string}
 */
function stripJsComments(code) {
  if (typeof code !== 'string' || (code.indexOf('//') === -1 && code.indexOf('/*') === -1)) return code;
  /* ★ 老式写法 `<script><!-- … //--></script>`：`<!--` 在 JS 里是"注释到行尾"的
     legacy 语法，剥掉后面的 `//-->` 会让 `var a=1` 变成注释的一部分 ——
     编译能过（所以兜底拦不住），但**赋值不执行了**。这种脚本整段不动。 */
  if (code.indexOf('<!--') !== -1) return code;

  let out = '';
  let i = 0;
  const n = code.length;
  let last = '';            // 上一个有意义的 token（用于判断 / 是正则还是除号）
  let lastWord = '';
  let guardPrev = -1;       // ★ 防死循环：某一轮 i 没前进就强推一格

  const push = (s) => { out += s; };

  while (i < n) {
    /* ★★ 防御（2026-12-11 真出过事）：状态机里任何一条路径忘记让 i 前进，
       就会在这个 while 里原地打转、out 无限增长，几秒内把 Node 堆吃满
       （实测 4GB / 63 秒后 FATAL）。这里兜底：本轮起点与上轮相同就强推一格。
       正常路径永远走不到这个分支。 */
    if (i === guardPrev) { push(code[i]); i++; continue; }
    guardPrev = i;

    const c = code[i], d = code[i + 1];

    /* ── 字符串 ── */
    if (c === '"' || c === "'") {
      const q = c;
      push(c); i++;
      while (i < n) {
        const ch = code[i];
        push(ch);
        if (ch === '\\') { if (i + 1 < n) { push(code[i + 1]); i += 2; continue; } i++; break; }
        i++;
        if (ch === q) break;
      }
      last = 'str'; lastWord = '';
      continue;
    }

    /* ── 模板字符串（含 ${} 嵌套）── */
    if (c === '`') {
      push(c); i++;
      let depth = 0;
      while (i < n) {
        const ch = code[i];
        if (ch === '\\') { push(ch); if (i + 1 < n) { push(code[i + 1]); i += 2; continue; } i++; continue; }
        if (ch === '$' && code[i + 1] === '{') { push('${'); i += 2; depth++; continue; }
        if (ch === '}' && depth > 0) { push('}'); i++; depth--; continue; }
        push(ch); i++;
        if (ch === '`' && depth === 0) break;
      }
      last = 'str'; lastWord = '';
      continue;
    }

    /* ── 注释 ── */
    if (c === '/' && d === '/') {
      const nl = code.indexOf('\n', i);
      i = nl === -1 ? n : nl;
      /* ★ 行注释吃掉后要留一个换行占位：否则 `a//x\nb` 会粘成 `ab`。
         这里不动 i，下一轮会把 \n 原样 push，所以不用额外处理。 */
      continue;
    }
    if (c === '/' && d === '*') {
      const end = code.indexOf('*/', i + 2);
      i = end === -1 ? n : end + 2;
      push(' ');   /* 块注释换成空格：`1` + 注释 + `+2` 直接删会变成 `1+2`，语义变了 */
      continue;
    }

    /* ── 正则字面量 ── */
    if (c === '/') {
      const prevIsRegex = REGEX_PREV.has(last) || REGEX_KEYWORDS.has(lastWord);
      if (prevIsRegex) {
        push(c); i++;
        let inClass = false;
        while (i < n) {
          const ch = code[i];
          push(ch);
          if (ch === '\\') { if (i + 1 < n) { push(code[i + 1]); i += 2; continue; } i++; continue; }
          if (ch === '[') inClass = true;
          else if (ch === ']') inClass = false;
          else if (ch === '/' && !inClass) { i++; break; }
          else if (ch === '\n') { break; }   /* 非法正则，别吃太远 */
          i++;
        }
        /* 后面的 flags */
        while (i < n && /[a-z]/i.test(code[i])) { push(code[i]); i++; }
        last = 'regex'; lastWord = '';
        continue;
      }
    }

    /* ── 普通字符 ── */
    push(c);
    if (!/\s/.test(c)) {
      if (/[A-Za-z_$]/.test(c)) {
        let w = c, j = i + 1;
        while (j < n && /[A-Za-z0-9_$]/.test(code[j])) { w += code[j]; j++; }
        if (j > i + 1) push(w.slice(1));
        i = j;              /* ★ 单字符 token 也要把 i 推到 j，否则原地打转 */
        lastWord = w; last = 'word';
        continue;
      }
      lastWord = '';
      last = c;
    }
    i++;
  }

  /* ★★ 兜底：编译不过就原样返回（不执行，只编译） */
  try {
    new vm.Script(out, { filename: 'inline.js' });
  } catch (_) {
    return code;
  }
  return out;
}

/* 缓存：内容 sha1 → 结果。上限 500，超了整体清空（简单，不会无限涨）。 */
const cache = new Map();
const CACHE_MAX = 500;

function stripCached(code) {
  if (typeof code !== 'string' || !code) return code;
  const key = crypto.createHash('sha1').update(code).digest('hex');
  const hit = cache.get(key);
  if (hit !== undefined) return hit;
  const val = stripJsComments(code);
  if (cache.size >= CACHE_MAX) cache.clear();
  cache.set(key, val);
  return val;
}

/* 非 JS 的 script 类型：原样放过 */
const NON_JS_TYPE = /^(application\/(ld\+json|json)|text\/(template|plain|html)|importmap)$/i;

/**
 * 处理 HTML 里所有 <script>：
 *   · 无 type / text/javascript / module → 剥注释
 *     （module 里可能有 import/export，vm.Script 编译不了 → 会自动原样返回，安全）
 *   · JSON、模板、importmap → 一个字都不动
 * @param {string} htmlStr
 * @returns {string}
 */
function stripScriptsInHtml(htmlStr) {
  if (typeof htmlStr !== 'string' || htmlStr.indexOf('<script') === -1) return htmlStr;
  return htmlStr.replace(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi, (m, attr, body) => {
    const t = /type\s*=\s*["']?([^"'\s>]+)/i.exec(attr);
    if (t && NON_JS_TYPE.test(t[1])) return m;
    if (!body || body.indexOf('//') === -1 && body.indexOf('/*') === -1) return m;
    return `<script${attr}>${stripCached(body)}</script>`;
  });
}

module.exports = { stripJsComments, stripScriptsInHtml };

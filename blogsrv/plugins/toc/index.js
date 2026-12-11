'use strict';
/* ============================================================================
   插件 · 本页目录（toc）
   ----------------------------------------------------------------------------
   ★ 为什么值得做成插件：长文没有目录，读者滚到一半就不知道自己在哪。
     但短文章加目录是噪音 —— 所以有 `minHeadings`（默认 3 个标题以上才显示）。
   ★ 纯服务端解析标题生成，不依赖前端 JS 渲染列表；
     只有"跟随滚动高亮当前节"用十几行内联脚本。关掉 JS 也能用（能点、能跳）。
   ========================================================================== */

const esc = s => String(s == null ? '' : s)
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;').replace(/'/g, '&#39;');

/** 从正文 HTML 里抽 h2/h3 → [{level,id,text}] */
function headings(html) {
  const out = [];
  const re = /<h([23])([^>]*)>([\s\S]*?)<\/h\1>/gi;
  let m;
  while ((m = re.exec(String(html || '')))) {
    const attrs = m[2] || '';
    const text = m[3].replace(/<[^>]+>/g, '').trim();
    if (!text) continue;
    let id = (attrs.match(/\bid=["']([^"']+)["']/) || [])[1];
    if (!id) {
      /* 没有 id 就按文本生成一个稳定的 —— 用中文原文做锚点最稳，
         转义留给浏览器（href 里 encodeURIComponent）。 */
      id = 'h-' + text.replace(/\s+/g, '-').slice(0, 40);
    }
    out.push({ level: Number(m[1]), id, text });
  }
  return out;
}

function render(p) {
  const ctx = (p && p.ctx) || {};
  const st = (p && p.settings) || {};
  const min = Math.max(1, Number(st.minHeadings) || 3);
  const sticky = String(st.sticky || '') === '1' || st.sticky === true;

  const content = ctx.content || (ctx.post && ctx.post.content) || '';
  const list = headings(content);
  if (list.length < min) return '';          // ★ 不够长 → 空串 → 不留空容器

  const items = list.map(h => `<li class="pl-toc-l${h.level}">
  <a href="#${esc(encodeURIComponent(h.id))}">${esc(h.text)}</a></li>`).join('');

  return `<nav class="pl-toc${sticky ? ' is-sticky' : ''}" aria-label="本页目录">
  <b class="pl-toc-t">本页目录</b>
  <ol class="pl-toc-l">${items}</ol>
</nav>`;
}

module.exports = { render, headings };

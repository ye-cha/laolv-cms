/* ============================================================================
   老吕论坛 · Markdown 编辑器（与博客后台 /admin 的编辑器同一套，2026-11-23）
   ----------------------------------------------------------------------------
   老吕的要求是"编辑器和博客编辑器一致"，所以这里不是重新设计，而是把
   blogsrv/public/editor.js 搬过来，保留同一套按钮、同一套快捷键、同一套行为：
     · 工具栏分三组：行内样式 / 块级结构 / 插入
     · Ctrl+B / Ctrl+I / Ctrl+K
     · Tab 缩进两格、Shift+Tab 反缩进
     · 粘贴图片、拖入图片直接上传
     · 上传前在浏览器转 webp（服务器没有 cwebp，且这套是零依赖）

   与博客的三处必要差异（不是风格差异，是运行环境差异）：
     1. 上传走论坛自己的 /api/upload，不碰博客的 /admin-api/upload
        —— 论坛用户不是博客管理员，不该拿到博客后台的上传通道。
     2. 没有「把远程图片下载到本站」（↓图）按钮：那个功能要服务端代理抓任意
        URL，在对外开放的论坛上等于给了一个 SSRF 入口。博客后台是管理员自用，风险不同。
     3. 预览按钮在下面由页面自己接（发帖页有预览，回复框没有）。

   零依赖口径不变：图片只在本机 canvas 转码，服务端只管存。
   ========================================================================== */
(function () {
  'use strict';

  const MAX_SIDE = 2560;   // 长边上限：正文里不需要 6000px
  const QUALITY = 0.86;    // webp 画质：肉眼无损与体积的平衡点

  const $ = (s, r) => (r || document).querySelector(s);
  const $$ = (s, r) => Array.from((r || document).querySelectorAll(s));

  // ── 图片：任意图 → webp ──────────────────────────────
  async function toWebp(input) {
    // GIF 不转：动图转 webp 会丢帧（浏览器只编单帧）
    if (input.type === 'image/gif') return input;
    if (input.type === 'image/svg+xml') return input;   // 矢量图不栅格化

    let bmp;
    try {
      bmp = await createImageBitmap(input);
    } catch (e) {
      return input;   // 浏览器解不开的格式就原样传
    }

    const scale = Math.min(1, MAX_SIDE / Math.max(bmp.width, bmp.height));
    const w = Math.max(1, Math.round(bmp.width * scale));
    const h = Math.max(1, Math.round(bmp.height * scale));

    const cv = document.createElement('canvas');
    cv.width = w; cv.height = h;
    const ctx = cv.getContext('2d');
    if (!ctx) return input;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(bmp, 0, 0, w, h);
    if (bmp.close) bmp.close();

    const blob = await new Promise(res => cv.toBlob(res, 'image/webp', QUALITY));
    if (!blob || blob.type !== 'image/webp') return input;
    // 转完比原图还大就用原图（小图转 webp 有时反而更大）
    if (input.size && blob.size > input.size * 1.02) return input;
    return blob;
  }

  async function upload(blob, filename, ctx) {
    const q = new URLSearchParams({ name: filename || '' });
    if (ctx && ctx.alt) q.set('alt', ctx.alt);
    if (ctx && ctx.title) q.set('title', ctx.title);
    const res = await fetch('/api/upload?' + q.toString(), {
      method: 'POST',
      headers: { 'content-type': 'application/octet-stream' },
      credentials: 'same-origin',
      body: blob,
    });
    const j = await res.json().catch(() => null);
    if (!res.ok || !j || !j.ok) throw new Error((j && j.err) || '上传失败');
    return j;
  }

  /**
   * 从"这张图被插在哪"推出 alt —— 老吕 2026-11-24：「图片根据上下文意思，
   * 全部要做好 alt 设置」。
   *
   * 顺序：光标所在行 → 往上最近一行有字的 → 文章标题。
   * 为什么不弹窗让用户每次手填：写十张图要弹十次，第二次就开始乱点了；
   * 而拖动图片的那一刻，光标旁边那句话本来就是这张图的上下文。
   * 算错了也不怕 —— 插入后在正文里就是 `![文字](url)`，改起来比弹窗快。
   */
  function contextText(ta) {
    const v = String(ta.value || '');
    const s = ta.selectionStart || 0;
    const strip = t => t
      .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')          // 已有图片
      .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')        // 链接只留文字
      .replace(/^[\s>#]+/, '')
      .replace(/^\s*(?:[-*+]|\d+\.)\s+/, '')
      .replace(/[*_`\[\]{}#|~]/g, '')
      .replace(/\s+/g, ' ')
      .trim();
    const lineAt = pos => {
      const ls = v.lastIndexOf('\n', pos - 1) + 1;
      let le = v.indexOf('\n', pos);
      if (le === -1) le = v.length;
      return strip(v.slice(ls, le));
    };
    const cur = lineAt(s);
    if (cur.length >= 2) return cur;
    // 光标在空行（最常见：另起一行插图）→ 往上找最近一句有字的
    let i = s;
    for (let n = 0; n < 6 && i > 0; n++) {
      const p = v.lastIndexOf('\n', i - 1);
      if (p < 0) break;
      const line = lineAt(p);
      if (line.length >= 2) return line;
      i = p;
    }
    return '';
  }

  function imageContext(ta, file) {
    const box = document.querySelector('input[name="title"]');
    const title = ((box && box.value) || '').trim();
    let ctx = contextText(ta);
    if (ctx.length > 40) ctx = ctx.slice(0, 40).replace(/[，。；：、,.;:\s]+$/, '');
    return { alt: ctx, title, name: (file && file.name) || '' };
  }

  async function insertImage(ta, file) {
    const box = ta.closest('.aeditor');
    const bar = box && box.querySelector('[data-bar]');
    const old = bar ? bar.style.opacity : '';
    if (bar) bar.style.opacity = '.5';
    try {
      const webp = await toWebp(file);
      const ctx = imageContext(ta, file);
      const out = await upload(webp, file.name || 'image', ctx);
      const alt = (out.alt || ctx.alt || ctx.title || '图片').replace(/[\[\]]/g, '');
      insertAt(ta, '\n![' + alt + '](' + out.url + ')\n');
    } catch (e) {
      alert('图片上传失败：' + e.message);
    } finally {
      if (bar) bar.style.opacity = old || '';
    }
  }

  // ── 工具栏定义（与博客完全一致）───────────────────────
  const BTN = [
    { t: 'h2', title: '二级标题', view: 'H2' },
    { t: 'h3', title: '三级标题', view: 'H3' },
    { sep: 1 },
    { t: 'bold', title: '加粗（Ctrl+B）', view: 'B' },
    { t: 'italic', title: '斜体（Ctrl+I）', view: 'I', italic: 1 },
    { t: 'strike', title: '删除线', view: 'S', strike: 1 },
    { t: 'code', title: '行内代码', view: '</>' },
    { sep: 1 },
    { t: 'link', title: '链接（Ctrl+K）', icon: 'link' },
    { t: 'image', title: '插入图片（自动转 webp）', icon: 'image' },
    { t: 'table', title: '插入表格', icon: 'table' },
    { sep: 1 },
    { t: 'quote', title: '引用', icon: 'quote' },
    { t: 'codeblock', title: '代码块', icon: 'code' },
    { t: 'ul', title: '无序列表', icon: 'ul' },
    { t: 'ol', title: '有序列表', icon: 'ol' },
    { t: 'hr', title: '分隔线', icon: 'hr' },
  ];

  const SVG = {
    link: '<path d="M8.4 11.6a3.2 3.2 0 004.6 0l2.2-2.2a3.2 3.2 0 00-4.6-4.6l-1.1 1.1"/><path d="M11.6 8.4a3.2 3.2 0 00-4.6 0l-2.2 2.2a3.2 3.2 0 004.6 4.6l1.1-1.1"/>',
    image: '<rect x="3" y="4" width="14" height="12" rx="1.5"/><circle cx="7" cy="8" r="1.3"/><path d="M3 13l4-3 3 2.5 3-2.5 4 3.5"/>',
    table: '<rect x="3" y="4" width="14" height="12" rx="1"/><path d="M3 8h14M3 12h14M8 4v12"/>',
    quote: '<path d="M4 6h4v5H5a2 2 0 01-1-2zm8 0h4v5h-3a2 2 0 01-1-2z"/>',
    code: '<path d="M7 6l-3 4 3 4M13 6l3 4-3 4"/>',
    ul: '<circle cx="5" cy="6" r=".9" fill="currentColor"/><circle cx="5" cy="10" r=".9" fill="currentColor"/><circle cx="5" cy="14" r=".9" fill="currentColor"/><path d="M8 6h9M8 10h9M8 14h9"/>',
    ol: '<path d="M4.5 5.5h1v3M4 8.5h2M4 12h1.6l-1.6 2h2"/><path d="M8.6 6h8M8.6 10h8M8.6 14h8"/>',
    hr: '<path d="M3 10h14"/>',
  };

  function svg(name) {
    return '<svg viewBox="0 0 20 20" width="15" height="15" fill="none" stroke="currentColor" ' +
      'stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">' + (SVG[name] || '') + '</svg>';
  }

  // ── 文本操作 ─────────────────────────────────────────
  function insertAt(ta, text) {
    const s = ta.selectionStart;
    ta.setRangeText(text, s, ta.selectionEnd, 'end');
    ta.focus();
    ta.dispatchEvent(new Event('input', { bubbles: true }));
  }

  function wrap(ta, before, after, placeholder) {
    const s = ta.selectionStart, e = ta.selectionEnd;
    const sel = ta.value.slice(s, e) || placeholder || '';
    const out = before + sel + after;
    ta.setRangeText(out, s, e, 'end');
    // 有占位符时选中它，方便直接打字覆盖
    if (!ta.value.slice(s, e - (e - s)) && placeholder) {
      ta.selectionStart = s + before.length;
      ta.selectionEnd = s + before.length + placeholder.length;
    }
    ta.focus();
    ta.dispatchEvent(new Event('input', { bubbles: true }));
  }

  function prefixLines(ta, prefix, numbered) {
    const s = ta.selectionStart, e = ta.selectionEnd;
    const v = ta.value;
    const lineStart = v.lastIndexOf('\n', s - 1) + 1;
    let lineEnd = v.indexOf('\n', e);
    if (lineEnd === -1) lineEnd = v.length;
    const block = v.slice(lineStart, lineEnd);
    const out = block.split('\n').map((l, i) =>
      numbered ? (i + 1) + '. ' + l.replace(/^(\d+\.\s*|[-*]\s+)/, '')
        : '- ' + l.replace(/^(\d+\.\s*|[-*]\s+)/, '')
    ).join('\n');
    ta.setRangeText(out, lineStart, lineEnd, 'end');
    ta.focus();
    ta.dispatchEvent(new Event('input', { bubbles: true }));
  }

  // ── 挂一套工具栏到 .aeditor ──────────────────────────
  function mount(box) {
    const ta = box.querySelector('.aed-text');
    const bar = box.querySelector('[data-bar]');
    if (!ta || !bar || bar.dataset.mounted) return;
    bar.dataset.mounted = '1';

    const pick = document.createElement('input');
    pick.type = 'file';
    pick.accept = 'image/*';
    pick.multiple = true;
    pick.hidden = true;
    box.appendChild(pick);

    pick.addEventListener('change', async () => {
      for (const f of Array.from(pick.files || [])) await insertImage(ta, f);
      pick.value = '';
    });

    for (const b of BTN) {
      if (b.sep) {
        const s = document.createElement('span');
        s.className = 'aed-sep';
        bar.appendChild(s);
        continue;
      }
      const el = document.createElement('button');
      el.type = 'button';
      el.className = 'aed-b' + (b.italic || b.strike ? ' text' : '');
      if (b.strike) el.style.textDecoration = 'line-through';
      if (b.italic) el.style.fontStyle = 'italic';
      el.title = b.title || '';
      el.setAttribute('aria-label', b.title || '');
      el.innerHTML = b.icon ? svg(b.icon) : (b.view || '');
      el.addEventListener('click', () => {
        switch (b.t) {
          case 'h2': wrap(ta, '## ', '', '二级标题'); break;
          case 'h3': wrap(ta, '### ', '', '三级标题'); break;
          case 'bold': wrap(ta, '**', '**', '粗体'); break;
          case 'italic': wrap(ta, '*', '*', '斜体'); break;
          case 'strike': wrap(ta, '~~', '~~', '删除线'); break;
          case 'code': wrap(ta, '`', '`', 'code'); break;
          case 'link': wrap(ta, '[', '](https://)', '链接文字'); break;
          case 'image': pick.click(); break;
          case 'table': insertAt(ta, '\n| 列一 | 列二 | 列三 |\n|---|---|---|\n| 内容 | 内容 | 内容 |\n'); break;
          case 'quote': prefixLines(ta, '> ', false); break;
          case 'codeblock': wrap(ta, '\n```\n', '\n```\n', '代码'); break;
          case 'ul': prefixLines(ta, '- ', false); break;
          case 'ol': prefixLines(ta, '', true); break;
          case 'hr': insertAt(ta, '\n---\n'); break;
        }
      });
      bar.appendChild(el);
    }

    // 粘贴图片：从截图工具/网页直接 Ctrl+V
    ta.addEventListener('paste', async e => {
      const items = Array.from((e.clipboardData && e.clipboardData.items) || []);
      const imgs = items.filter(it => it.type && it.type.startsWith('image/'));
      if (!imgs.length) return;
      e.preventDefault();
      for (const it of imgs) {
        const f = it.getAsFile();
        if (f) await insertImage(ta, f);
      }
    });

    // 拖入图片
    ta.addEventListener('dragover', e => { e.preventDefault(); });
    ta.addEventListener('drop', async e => {
      const files = Array.from((e.dataTransfer && e.dataTransfer.files) || [])
        .filter(f => f.type.startsWith('image/'));
      if (!files.length) return;
      e.preventDefault();
      for (const f of files) await insertImage(ta, f);
    });

    // 快捷键
    ta.addEventListener('keydown', e => {
      if (!(e.ctrlKey || e.metaKey)) return;
      const k = e.key.toLowerCase();
      if (k === 'b') { e.preventDefault(); wrap(ta, '**', '**', '粗体'); }
      else if (k === 'i') { e.preventDefault(); wrap(ta, '*', '*', '斜体'); }
      else if (k === 'k') { e.preventDefault(); wrap(ta, '[', '](https://)', '链接文字'); }
    });

    // Tab 缩进（代码块里很常用）；Shift+Tab 反缩进
    ta.addEventListener('keydown', e => {
      if (e.key !== 'Tab') return;
      e.preventDefault();
      const s = ta.selectionStart, en = ta.selectionEnd;
      if (e.shiftKey) {
        const before = ta.value.slice(Math.max(0, s - 2), s);
        if (before === '  ') ta.setRangeText('', s - 2, s, 'end');
      } else {
        ta.setRangeText('  ', s, en, 'end');
      }
    });

    /* 字数统计：博客编辑器底部有一个"0 字"，这里跟着做。
       按"字符数（不含空格）"算 —— 中文写作里"字数"和"字符数"是同一件事，
       而按字节或按词算在这类短帖上只会给出让人困惑的数字。
       ★ 属性 data-stat 挂在 textarea 上（不是容器上），两处都读一下，
         免得模板换写法时又变成永远 0 字。 */
    const statId = ta.dataset.stat || box.dataset.stat;
    const stat = statId ? document.getElementById(statId) : null;
    if (stat) {
      const update = () => {
        const n = ta.value.replace(/\s/g, '').length;
        stat.textContent = n + ' 字';
      };
      ta.addEventListener('input', update);
      update();
    }
  }

  function boot() {
    $$('.aeditor').forEach(mount);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();

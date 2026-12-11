/* ============================================================================
   Markdown 编辑器 · 工具栏 + 图片本地化 + webp
   ----------------------------------------------------------------------------
   为什么图片转换放在浏览器：
     服务器没有 cwebp / ImageMagick，而这套是零依赖，
     纯 JS 实现 WebP 编码器不现实。浏览器 canvas.toBlob('image/webp') 原生支持，
     画质可控、体积小，转完只上传结果 —— 服务端只管存。

   为什么远程图片要走服务端代理：
     前端 fetch 跨域图片会被 CORS 拦（对方没给 Access-Control-Allow-Origin）。
     服务端抓不受同源策略限制。抓回来交给 canvas 转 webp 再上传。

   两条链路都容错：转 webp 失败 → 退回原格式上传，不能因为一个格式就把写作卡住。
   ========================================================================== */

/** 图片工具：暴露给 admin.js 也用（媒体库上传走同一条路） */
(function (global) {
  'use strict';

  /**
   * ★★ 2026-11-26 从 2560 降到 1600。
   *
   * 正文列在桌面上只有 **680 CSS px**（实测），DPR2 的屏幕最多需要 1360。
   * 存 2560 意味着**每张图多占 2 倍像素**，而像素直接换算成字节：
   * 原来最长边 2560、q0.86，单张 500KB~1.5MB 很常见，
   * 一篇文章 5 张图就是 3.4MB —— 这是"图片加载久"的根源。
   *
   * 1600 = 680×2 再留 18% 余量：高分屏够锐，放大看也不糊，
   * 而在 DPR1 的机器上最多只会下到 720 档（见 lib/img-deco.js 的 srcset）。
   * ★ 长边而不是宽：竖拍的手机照也一起收敛，不会出现 1080×1920 里 1920 被留下的情况。
   * ★ 画质 0.86→0.82：这两个数字在正文尺寸下肉眼分不出，体积差 15~20%。
   */
  const MAX_SIDE = 1600;
  const QUALITY = 0.82;

  /**
   * 任意图片（File / Blob）→ webp Blob
   * @returns {Promise<Blob>} 失败时返回原 blob（宁可大一点，不能让用户传不上去）
   */
  async function toWebp(input) {
    // GIF 不转：动图转 webp 会丢帧（浏览器只编单帧）
    if (input.type === 'image/gif') return input;
    if (input.type === 'image/svg+xml') return input;   // 矢量图不栅格化

    let bmp;
    try {
      bmp = await createImageBitmap(input);
    } catch (e) {
      return input;   // 浏览器解不开的格式（某些 webp/avif）就原样传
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
    // 有些浏览器（极老的 Safari）不支持 webp 编码，toBlob 会给 null 或 PNG
    if (!blob || blob.type !== 'image/webp') return input;
    // 转完比原图还大就用原图（小图转 webp 有时反而更大）
    if (input.size && blob.size > input.size * 1.02) return input;
    return blob;
  }

  /** 上传一个 blob，返回 { url, bytes, alt }。ctx = { alt, title } 决定文件名与 alt */
  async function upload(blob, filename, ctx) {
    const q = new URLSearchParams({ name: filename || '' });
    if (ctx && ctx.alt) q.set('alt', ctx.alt);
    if (ctx && ctx.title) q.set('title', ctx.title);
    const res = await fetch('/admin-api/upload?' + q.toString(), {
      method: 'POST',
      headers: { 'content-type': 'application/octet-stream' },
      credentials: 'same-origin',
      body: blob,
    });
    const j = await res.json().catch(() => null);
    if (!res.ok || !j || !j.ok) throw new Error((j && j.err) || '上传失败');
    return j;
  }

  /** 远程图 → 服务端代理抓 → canvas 转 webp → 上传。返回本地 URL */
  async function localize(src) {
    const res = await fetch('/admin-api/proxy-image', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify({ url: src }),
    });
    if (!res.ok) {
      let msg = '下载失败';
      try { const j = await res.json(); msg = j.err || msg; } catch (e) { /* 二进制响应 */ }
      throw new Error(msg);
    }
    const raw = await res.blob();
    const webp = await toWebp(raw);
    const name = (src.split('/').pop() || 'remote').split('?')[0].replace(/\.[^.]+$/, '');
    const out = await upload(webp, name);
    return out;
  }

  /** 数据地址（粘贴网页时经常带 base64 图）→ blob */
  async function dataUrlToBlob(dataUrl) {
    const r = await fetch(dataUrl);
    return r.blob();
  }

  global.MSImage = { toWebp, upload, localize, dataUrlToBlob, QUALITY, MAX_SIDE };
})(window);

/* ============================================================================
   编辑器本体
   ========================================================================== */
(function () {
  'use strict';

  const $ = (s, r) => (r || document).querySelector(s);
  const $$ = (s, r) => Array.from((r || document).querySelectorAll(s));

  // ── 工具栏定义 ───────────────────────────────────────
  // 分三组：行内样式 / 块级结构 / 插入。用 | 分隔
  const BTN = [
    { t: 'h2', label: 'H2', title: '二级标题', view: 'H2' },
    { t: 'h3', label: 'H3', title: '三级标题', view: 'H3' },
    { sep: 1 },
    { t: 'bold', label: 'B', title: '加粗（Ctrl+B）', view: 'B' },
    { t: 'italic', label: 'I', title: '斜体（Ctrl+I）', view: 'I', italic: 1 },
    { t: 'strike', label: 'S', title: '删除线', view: 'S', strike: 1 },
    { t: 'code', label: '</>', title: '行内代码', mono: 1 },
    { sep: 1 },
    { t: 'link', title: '链接（Ctrl+K）', icon: 'link' },
    { t: 'image', title: '插入图片（上传时自动转 webp）', icon: 'image' },
    { t: 'table', title: '插入表格', icon: 'table' },
    { sep: 1 },
    { t: 'quote', title: '引用', icon: 'quote' },
    { t: 'codeblock', title: '代码块', icon: 'code' },
    { t: 'ul', title: '无序列表', icon: 'ul' },
    { t: 'ol', title: '有序列表', icon: 'ol' },
    { t: 'hr', title: '分隔线', icon: 'hr' },
    { sep: 1 },
    { t: 'localize', title: '把远程图片下载到本站并转 webp', label: '↓图', localize: 1 },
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

  /** 包出选区 */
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

  /** 给每一行加前缀（列表、引用） */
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

  function insertAt(ta, text) {
    const s = ta.selectionStart;
    ta.setRangeText(text, s, ta.selectionEnd, 'end');
    ta.focus();
    ta.dispatchEvent(new Event('input', { bubbles: true }));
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

  // ── 图片插入 ─────────────────────────────────────────
  async function insertImage(ta, file) {
    const bar = ta.closest('.aeditor').querySelector('[data-bar]');
    const old = bar.style.opacity;
    bar.style.opacity = '.5';
    try {
      const webp = await window.MSImage.toWebp(file);
      const ctx = imageContext(ta, file);
      const out = await window.MSImage.upload(webp, file.name || 'image', ctx);
      // 用服务端清洗过的 alt（去标记、截 60 字），它一定非空
      const alt = (out.alt || ctx.alt || ctx.title || '图片').replace(/[\[\]]/g, '');
      insertAt(ta, '\n![' + alt + '](' + out.url + ')\n');
    } catch (e) {
      alert('图片上传失败：' + e.message);
    } finally {
      bar.style.opacity = old || '';
    }
  }

  /** 把正文里的远程图片全部本地化（下载 → webp → 上传 → 替换 URL） */
  async function localizeAll(ta, btn) {
    const re = /!\[([^\]]*)\]\((https?:\/\/[^)\s]+)\)/g;
    const list = [];
    let m;
    while ((m = re.exec(ta.value))) list.push({ full: m[0], alt: m[1], url: m[2] });
    if (!list.length) { alert('正文里没有远程图片（http 开头的图片地址）。'); return; }

    const ok = confirm('找到 ' + list.length + ' 张远程图片。\n\n' +
      '会逐张下载到本站、转成 webp 再替换地址。\n' +
      '下载失败的那几张保持原样，不会丢。\n\n继续？');
    if (!ok) return;

    const old = btn.textContent;
    let done = 0, fail = 0;
    for (let i = 0; i < list.length; i++) {
      const it = list[i];
      btn.textContent = (i + 1) + '/' + list.length;
      try {
        const out = await window.MSImage.localize(it.url);
        // 只替换这一张的确切地址（同一个 URL 出现多次一起换）
        ta.value = ta.value.split(it.url).join(out.url);
        done++;
      } catch (e) {
        fail++;
        console.warn('[localize]', it.url, e.message);
      }
    }
    btn.textContent = old;
    ta.dispatchEvent(new Event('input', { bubbles: true }));
    alert('完成：本地化 ' + done + ' 张' + (fail ? ('，失败 ' + fail + ' 张（地址未改动）') : ''));
  }

  // ── 每个编辑器挂一套 ──────────────────────────────────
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
      el.className = 'aed-b' + (b.mono || b.italic || b.strike ? ' text' : '');
      if (b.strike) el.style.textDecoration = 'line-through';
      if (b.italic) el.style.fontStyle = 'italic';
      el.title = b.title || '';
      el.setAttribute('aria-label', b.title || b.t || '');
      el.innerHTML = b.icon ? svg(b.icon) : (b.label || b.view || '');
      el.addEventListener('click', async () => {
        switch (b.t) {
          case 'h2': wrap(ta, '## ', '', '二级标题'); break;
          case 'h3': wrap(ta, '### ', '', '三级标题'); break;
          case 'bold': wrap(ta, '**', '**', '粗体'); break;
          case 'italic': wrap(ta, '*', '*', '斜体'); break;
          case 'strike': wrap(ta, '~~', '~~', '删除线'); break;
          case 'code': wrap(ta, '`', '`', 'code'); break;
          case 'link': wrap(ta, '[', '](https://)', '链接文字'); break;
          case 'image': pick.click(); break;
          case 'table':
            insertAt(ta, '\n| 列一 | 列二 | 列三 |\n|---|---|---|\n| 内容 | 内容 | 内容 |\n');
            break;
          case 'quote': prefixLines(ta, '> ', false); break;
          case 'codeblock': wrap(ta, '\n```\n', '\n```\n', '代码'); break;
          case 'ul': prefixLines(ta, '- ', false); break;
          case 'ol': prefixLines(ta, '', true); break;
          case 'hr': insertAt(ta, '\n---\n'); break;
          case 'localize': await localizeAll(ta, el); break;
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
        if (before === '  ') { ta.setRangeText('', s - 2, s, 'end'); }
      } else {
        ta.setRangeText('  ', s, en, 'end');
      }
    });
  }

  function boot() {
    $$('.aeditor').forEach(mount);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();

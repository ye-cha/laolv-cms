
(function () {
  'use strict';

  const MAX_SIDE = 2560;   
  const QUALITY = 0.86;    

  const $ = (s, r) => (r || document).querySelector(s);
  const $$ = (s, r) => Array.from((r || document).querySelectorAll(s));

  
  async function toWebp(input) {
    
    if (input.type === 'image/gif') return input;
    if (input.type === 'image/svg+xml') return input;   

    let bmp;
    try {
      bmp = await createImageBitmap(input);
    } catch (e) {
      return input;   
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

  
  function contextText(ta) {
    const v = String(ta.value || '');
    const s = ta.selectionStart || 0;
    const strip = t => t
      .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')          
      .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')        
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

    
    ta.addEventListener('dragover', e => { e.preventDefault(); });
    ta.addEventListener('drop', async e => {
      const files = Array.from((e.dataTransfer && e.dataTransfer.files) || [])
        .filter(f => f.type.startsWith('image/'));
      if (!files.length) return;
      e.preventDefault();
      for (const f of files) await insertImage(ta, f);
    });

    
    ta.addEventListener('keydown', e => {
      if (!(e.ctrlKey || e.metaKey)) return;
      const k = e.key.toLowerCase();
      if (k === 'b') { e.preventDefault(); wrap(ta, '**', '**', '粗体'); }
      else if (k === 'i') { e.preventDefault(); wrap(ta, '*', '*', '斜体'); }
      else if (k === 'k') { e.preventDefault(); wrap(ta, '[', '](https://)', '链接文字'); }
    });

    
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

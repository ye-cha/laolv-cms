/**
 * 博客前端交互（极小：只有目录高亮 + 语言下拉收起）
 *
 * 为什么这么少：正文与列表全部服务端渲染，关掉 JS 一切照常可读。
 * 这里只做两件"增强"的事 —— 不做就是不那么顺手，做了才更好：
 *   1. 目录随滚动高亮当前章节（IntersectionObserver）
 *   2. 点外面 / Esc 收起语言菜单
 */
(function () {
  'use strict';

  /* ── 1. 目录高亮 ──────────────────────────────────────────────
     用 IntersectionObserver 而不是 scroll 事件：
     scroll 里算 getBoundingClientRect 会在长文上掉帧（142 篇里最长的 1.5 万字）。
     观察每个 h2，进入"顶部 25% ~ 40%"这条带就算当前章节。

     ★ 同一个锚点在页面上有两份：左栏目录（桌面）+ 折叠目录（窄屏）。
       所以 map 里存的是**数组**，高亮时两份一起变。
       上一版用 map[id] = a 直接赋值，后写的（窄屏折叠版，display:none）
       覆盖了先写的（左栏），结果桌面上左栏永远不变色。 */
  function initToc() {
    var links = document.querySelectorAll('[data-toc]');
    if (!links.length) return;

    var map = {};
    links.forEach(function (a) {
      var id = a.getAttribute('data-toc');
      (map[id] || (map[id] = [])).push(a);
    });

    var heads = [];
    Object.keys(map).forEach(function (id) {
      var el = document.getElementById(id);
      if (el) heads.push(el);
    });
    if (!heads.length) return;

    /** 把当前项滚进它所在滚动容器的可视区（左栏 sticky 时目录可能比视口长） */
    function keepVisible(a) {
      var box = a.parentElement;
      while (box && box !== document.body) {
        var cs = getComputedStyle(box);
        if (/(auto|scroll)/.test(cs.overflowY) && box.scrollHeight > box.clientHeight + 4) break;
        box = box.parentElement;
      }
      if (!box || box === document.body) return;
      if (box.offsetParent === null) return;   // 隐藏的（窄屏折叠版）不处理
      var r = a.getBoundingClientRect(), br = box.getBoundingClientRect();
      if (r.top < br.top || r.bottom > br.bottom) {
        box.scrollTop += r.top - br.top - (box.clientHeight - r.height) / 2;
      }
    }

    var current = null;
    function setOn(id) {
      if (current === id) return;
      if (current && map[current]) {
        map[current].forEach(function (a) { a.classList.remove('on'); });
      }
      current = id;
      if (map[id]) {
        map[id].forEach(function (a) { a.classList.add('on'); });
        // 只对"看得见的那份"做滚动，隐藏的那份参与滚动会把页面拽走
        for (var i = 0; i < map[id].length; i++) {
          if (map[id][i].offsetParent !== null) { keepVisible(map[id][i]); break; }
        }
      }
    }

    // 顶部留出吸顶头部的高度，避免"刚滚过标题就高亮下一个"
    var io = new IntersectionObserver(function (entries) {
      // 取所有当前可见的标题里最靠上的那个
      var visible = entries.filter(function (e) { return e.isIntersecting; });
      if (visible.length) {
        visible.sort(function (a, b) { return a.boundingClientRect.top - b.boundingClientRect.top; });
        setOn(visible[0].target.id);
      }
    }, { rootMargin: '-15% 0px -70% 0px', threshold: 0 });

    heads.forEach(function (h) { io.observe(h); });

    // 滚到最底时高亮最后一节（最后一个 h2 可能永远进不了观察带）
    window.addEventListener('scroll', function () {
      if (window.innerHeight + window.scrollY >= document.body.offsetHeight - 60) {
        setOn(heads[heads.length - 1].id);
      }
    }, { passive: true });
  }

  /* ── 2. 语言菜单：点外面 / Esc 收起 ────────────────────────── */
  function initLang() {
    var dd = document.querySelector('.lang');
    if (!dd) return;
    document.addEventListener('click', function (e) {
      if (dd.open && !dd.contains(e.target)) dd.open = false;
    });
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && dd.open) {
        dd.open = false;
        var s = dd.querySelector('summary');
        if (s) s.focus();
      }
    });
  }

  /* ── 3. 锚点跳转后把焦点交给标题（键盘/读屏用户才知道跳到了哪）── */
  function initAnchorFocus() {
    if (!location.hash) return;
    var id = decodeURIComponent(location.hash.slice(1));
    var el = document.getElementById(id);
    if (!el) return;
    if (!el.hasAttribute('tabindex')) el.setAttribute('tabindex', '-1');
    // 延迟到浏览器完成滚动再聚焦，否则会被滚动打断
    setTimeout(function () { el.focus({ preventScroll: true }); }, 60);
  }

  /* ── 4. 代码块：长行内代码升级成块 + 复制按钮 ─────────────────
     为什么这两件事必须在前端做：
       · md.js 的渲染结果与老站 PHP **逐字节比对**（1278/1278，tools/check-md.js 守着）。
         在渲染器里加 <div class="code-bar"> 会让这个一致性全破，
         而那套一致性是老文章排版不变形的唯一保障。
       · 所以内容保持纯 <pre><code>，装饰（工具条、升级长代码）全部是增强：
         关掉 JS，代码依然完整可读，只是没有复制按钮。

     长行内代码的判定：>= 60 字符且不含换行。
     这批老文章里有 136~420 字符的 HTML 片段被存成了**行内** code，
     在正文宽度里会折成 4~5 行碎片；升级成块之后才读得出结构。 */
  var COPY_ICON = '<svg viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><rect x="5.5" y="5.5" width="8" height="8" rx="1.5"/><path d="M10.5 5.5V4a1.5 1.5 0 0 0-1.5-1.5H4A1.5 1.5 0 0 0 2.5 4v5A1.5 1.5 0 0 0 4 10.5h1.5"/></svg>';
  var OK_ICON = '<svg viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M3 8.5 6.5 12 13 4.5"/></svg>';

  /** 取代码纯文本：必须排除工具条，否则会把"复制/已复制"这几个字一起复制进去 */
  function codeText(box) {
    var bar = box.querySelector('.code-bar');
    if (!bar) return box.textContent;
    var clone = box.cloneNode(true);
    var b2 = clone.querySelector('.code-bar');
    if (b2) b2.parentNode.removeChild(b2);
    return clone.textContent;
  }

  /** 给一个代码容器加工具条（复制）。语言标从 code.className 的 language-xx 取 */
  function addBar(box, codeCode) {
    if (box.querySelector('.code-bar')) return;
    var bar = document.createElement('div');
    bar.className = 'code-bar';

    var lang = codeCode && /language-([\w+#-]+)/.exec(codeCode.className || '');
    if (lang) {
      var l = document.createElement('span');
      l.className = 'code-lang';
      l.textContent = lang[1];
      bar.appendChild(l);
    }

    var btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'cp-btn';
    btn.innerHTML = COPY_ICON + '<span>复制</span>';
    btn.setAttribute('aria-label', '复制代码');
    btn.addEventListener('click', function () {
      var text = codeText(box);
      var done = function () {
        btn.classList.add('done');
        btn.innerHTML = OK_ICON + '<span>已复制</span>';
        setTimeout(function () {
          btn.classList.remove('done');
          btn.innerHTML = COPY_ICON + '<span>复制</span>';
        }, 1600);
      };
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(text).then(done, fallback);
      } else { fallback(); }
      // 老浏览器 / 非安全上下文（http）没有 clipboard API → 退回 execCommand
      function fallback() {
        var ta = document.createElement('textarea');
        ta.value = text;
        ta.setAttribute('readonly', '');
        ta.style.cssText = 'position:fixed;top:-1000px;opacity:0';
        document.body.appendChild(ta);
        ta.select();
        try { document.execCommand('copy'); done(); } catch (e) { /* 复制不了就静默 */ }
        document.body.removeChild(ta);
      }
    });
    bar.appendChild(btn);
    box.insertBefore(bar, box.firstChild);
    box.classList.add('has-bar');
  }

  function initCode() {
    var root = document.querySelector('.article-content');
    if (!root) return;

    // 1) 围栏代码块：直接加工具条
    root.querySelectorAll('pre').forEach(function (pre) {
      addBar(pre, pre.querySelector('code'));
    });

    // 2) 超长行内 code → 升级成块并加工具条
    root.querySelectorAll('code').forEach(function (c) {
      if (c.closest('pre')) return;             // 已经是块里的，跳过
      if (c.classList.contains('code-block')) return;
      var t = c.textContent || '';
      if (t.length < 60 || t.indexOf('\n') >= 0) return;
      c.classList.add('code-block');
      addBar(c, c);
    });
  }

  /* ── 5. 阅读辅助四件套（2026-11-27）──────────────────────────
     暗黑 / 字体 / 阅读模式 / 换色。
     ★ 全部存在 localStorage，key 前缀 xc- 与老站一致 —— 
       老站用户迁过来时偏好能接上。
     ★ 首屏闪烁（FOUC）问题：暗黑与字号要在 <html> 上尽早生效，
       所以 head 里还有一小段内联脚本负责"读偏好 + 打标记"，
       这里只负责"点按钮时改"。 */
  function initTools() {
    var d = document.documentElement;

    var dark = document.getElementById('darkToggle');
    if (dark) {
      var syncDark = function () {
        dark.setAttribute('aria-pressed', d.classList.contains('dark') ? 'true' : 'false');
      };
      syncDark();
      dark.addEventListener('click', function () {
        var on = d.classList.toggle('dark');
        try { localStorage.setItem('xc-dark', on ? '1' : '0'); } catch (e) { }
        syncDark();
      });
    }

    /* 字体三档：15 / 16.5 / 18。写在 --reading-font-size 上，
       正文与目录都读这个变量（见 CSS 的 .article-content）。 */
    /* 三档：15.8（默认=老站原值）/ 17 / 18.5。
       ★ 默认停在第 0 档 —— 老吕要的是"默认就是原来的大小"，
         想放大才点按钮。上一版默认停在 16.5（第 1 档）是错的。 */
    var FONT = ['15.8px', '17px', '18.5px'];
    var ft = document.getElementById('fontToggle');
    var fIdx = 0;
    try { var s0 = parseInt(localStorage.getItem('xc-font') || '0', 10); if (!isNaN(s0)) fIdx = s0; } catch (e) { }
    fIdx = Math.max(0, Math.min(FONT.length - 1, fIdx));
    if (ft) {
      ft.addEventListener('click', function () {
        fIdx = (fIdx + 1) % FONT.length;
        d.style.setProperty('--reading-font-size', FONT[fIdx]);
        try { localStorage.setItem('xc-font', String(fIdx)); } catch (e) { }
        ft.setAttribute('data-lv', String(fIdx));
      });
      ft.setAttribute('data-lv', String(fIdx));
    }

    /* 阅读模式：隐藏左右栏，正文居中铺满 */
    var rt = document.getElementById('readToggle');
    if (rt) {
      var syncRead = function () {
        rt.setAttribute('aria-pressed', document.body.classList.contains('reading-mode') ? 'true' : 'false');
      };
      syncRead();
      rt.addEventListener('click', function () {
        var on = document.body.classList.toggle('reading-mode');
        try { localStorage.setItem('xc-reading', on ? '1' : '0'); } catch (e) { }
        syncRead();
      });
    }

    /* ── 页面配色：9 套全给（2026-11-27 第二次修正）─────────────
       ★★ 上一版做成"绿系 ↔ 暖纸"两色 toggle —— 那是我自己想的。
          这套主题一共 **9 套**（页脚那排色点就是它们，老吕原话「底部不是有么」），
          做成两色循环等于把 9 选 1 降级成开关，另外 7 套永远点不到。
       现在：点 🎨 弹面板，9 个色点一屏看完。机制与页脚完全一致：
       改 <html data-palette> + 写 cookie，零网络请求。 */
    var pb = document.getElementById('palToggle');
    var panel = document.getElementById('uxPalPanel');
    if (pb && panel) {
      var dots = panel.querySelectorAll('.pl-dot');
      var setCookie = function (k) {
        /* ★ 必须带 domain=.主域：否则在 laolv.org 选的色到 bbs.laolv.org 就没了。
           取不到主域时退回不带 domain（同域仍生效）。 */
        var host = location.hostname;
        var parts = host.split('.');
        var dom = parts.length > 2 ? ';domain=.' + parts.slice(-2).join('.') : '';
        try {
          document.cookie = 'lv_pal=' + encodeURIComponent(k)
            + ';path=/;max-age=2592000;samesite=lax' + dom;
        } catch (e) { }
      };
      var syncPal = function (k) {
        for (var i = 0; i < dots.length; i++) {
          var on = dots[i].getAttribute('data-palette') === k;
          dots[i].classList.toggle('on', on);
          dots[i].setAttribute('aria-pressed', String(on));
        }
      };
      syncPal(d.getAttribute('data-palette') || '');
      pb.addEventListener('click', function (e) {
        e.stopPropagation();
        var willOpen = panel.hidden;
        panel.hidden = !willOpen;
        pb.setAttribute('aria-expanded', String(willOpen));
      });
      panel.addEventListener('click', function (e) {
        e.stopPropagation();
        var t = e.target.closest ? e.target.closest('.pl-dot') : null;
        if (!t) return;
        var k = t.getAttribute('data-palette');
        d.setAttribute('data-palette', k);
        setCookie(k);
        syncPal(k);
        panel.hidden = true;
        pb.setAttribute('aria-expanded', 'false');
      });
      /* 点空白处 / Esc 收起 —— 浮层不能"打开了关不掉" */
      document.addEventListener('click', function () {
        if (!panel.hidden) { panel.hidden = true; pb.setAttribute('aria-expanded', 'false'); }
      });
      document.addEventListener('keydown', function (e) {
        if (e.key === 'Escape' && !panel.hidden) {
          panel.hidden = true;
          pb.setAttribute('aria-expanded', 'false');
          pb.focus();
        }
      });
    }
  }

  /* ── 复制地址（地图卡片上的「复制地址」按钮）────────────────────────────
   * 用事件委托，因为地图卡片可能出现在任何页面（企业站 /contact、博客 /contact、
   * 以后某个产品详情页）。一个 handler 管所有 [data-copy]。
   * ★ 复制的是**完整地址原文**（含省市区街道），不是"省略版" —— 用户拿去粘到
   *   导航 App、微信、快递单里都必须能直接用（老吕定过的"小白可用"口径）。
   * ★ 没有 clipboard API（http 页面）时退回 execCommand；再不行就把文字选中，
   *   至少让他能 Ctrl+C —— 不弹"复制失败请手动复制"这种要用户动手的提示。 */
  function initCopy() {
    document.addEventListener('click', function (e) {
      var btn = e.target && e.target.closest ? e.target.closest('[data-copy]') : null;
      if (!btn) return;
      e.preventDefault();
      var text = btn.getAttribute('data-copy') || '';
      if (!text) return;
      var done = function () {
        var old = btn.textContent;
        btn.textContent = '已复制';
        btn.classList.add('is-done');
        setTimeout(function () { btn.textContent = old; btn.classList.remove('is-done'); }, 1600);
      };
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(text).then(done, function () { fallback(); });
      } else { fallback(); }
      function fallback() {
        try {
          var ta = document.createElement('textarea');
          ta.value = text;
          ta.setAttribute('readonly', '');
          ta.style.cssText = 'position:fixed;left:-9999px;top:0';
          document.body.appendChild(ta);
          ta.select();
          var ok = document.execCommand('copy');
          document.body.removeChild(ta);
          if (ok) done();
        } catch (err) { /* 静默：选中原文，用户自己复制 */ }
      }
    });
  }

  function boot() {
    initToc();
    initLang();
    initAnchorFocus();
    initCode();
    initTools();
    initCopy();
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();

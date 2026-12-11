
(function () {
  'use strict';

  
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

    
    function keepVisible(a) {
      var box = a.parentElement;
      while (box && box !== document.body) {
        var cs = getComputedStyle(box);
        if (/(auto|scroll)/.test(cs.overflowY) && box.scrollHeight > box.clientHeight + 4) break;
        box = box.parentElement;
      }
      if (!box || box === document.body) return;
      if (box.offsetParent === null) return;   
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
        
        for (var i = 0; i < map[id].length; i++) {
          if (map[id][i].offsetParent !== null) { keepVisible(map[id][i]); break; }
        }
      }
    }

    
    var io = new IntersectionObserver(function (entries) {
      
      var visible = entries.filter(function (e) { return e.isIntersecting; });
      if (visible.length) {
        visible.sort(function (a, b) { return a.boundingClientRect.top - b.boundingClientRect.top; });
        setOn(visible[0].target.id);
      }
    }, { rootMargin: '-15% 0px -70% 0px', threshold: 0 });

    heads.forEach(function (h) { io.observe(h); });

    
    window.addEventListener('scroll', function () {
      if (window.innerHeight + window.scrollY >= document.body.offsetHeight - 60) {
        setOn(heads[heads.length - 1].id);
      }
    }, { passive: true });
  }

  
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

  
  function initAnchorFocus() {
    if (!location.hash) return;
    var id = decodeURIComponent(location.hash.slice(1));
    var el = document.getElementById(id);
    if (!el) return;
    if (!el.hasAttribute('tabindex')) el.setAttribute('tabindex', '-1');
    
    setTimeout(function () { el.focus({ preventScroll: true }); }, 60);
  }

  
  var COPY_ICON = '<svg viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><rect x="5.5" y="5.5" width="8" height="8" rx="1.5"/><path d="M10.5 5.5V4a1.5 1.5 0 0 0-1.5-1.5H4A1.5 1.5 0 0 0 2.5 4v5A1.5 1.5 0 0 0 4 10.5h1.5"/></svg>';
  var OK_ICON = '<svg viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M3 8.5 6.5 12 13 4.5"/></svg>';

  
  function codeText(box) {
    var bar = box.querySelector('.code-bar');
    if (!bar) return box.textContent;
    var clone = box.cloneNode(true);
    var b2 = clone.querySelector('.code-bar');
    if (b2) b2.parentNode.removeChild(b2);
    return clone.textContent;
  }

  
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
      
      function fallback() {
        var ta = document.createElement('textarea');
        ta.value = text;
        ta.setAttribute('readonly', '');
        ta.style.cssText = 'position:fixed;top:-1000px;opacity:0';
        document.body.appendChild(ta);
        ta.select();
        try { document.execCommand('copy'); done(); } catch (e) {  }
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

    
    root.querySelectorAll('pre').forEach(function (pre) {
      addBar(pre, pre.querySelector('code'));
    });

    
    root.querySelectorAll('code').forEach(function (c) {
      if (c.closest('pre')) return;             
      if (c.classList.contains('code-block')) return;
      var t = c.textContent || '';
      if (t.length < 60 || t.indexOf('\n') >= 0) return;
      c.classList.add('code-block');
      addBar(c, c);
    });
  }

  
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

    
    var pb = document.getElementById('palToggle');
    var panel = document.getElementById('uxPalPanel');
    if (pb && panel) {
      var dots = panel.querySelectorAll('.pl-dot');
      var setCookie = function (k) {
        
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
        } catch (err) {  }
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

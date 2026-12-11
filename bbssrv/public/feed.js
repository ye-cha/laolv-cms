
(function () {
  'use strict';

  var feeds = document.querySelectorAll('[data-more]');
  if (!feeds.length || !window.fetch) return;

  function box(html) {
    var d = document.createElement('div');
    d.innerHTML = html || '';
    return d;
  }

  Array.prototype.forEach.call(feeds, function (feed) {
    var url = feed.getAttribute('data-more');
    if (!url) return;

    var kind = feed.getAttribute('data-kind') === 'floors' ? 'floors' : 'list';
    var bar = feed.querySelector('.feed-more');
    var btn = feed.querySelector('[data-more-btn]');
    var retry = feed.querySelector('[data-retry]');
    var tip = feed.querySelector('.feed-more-t');

    var pages = parseInt(feed.getAttribute('data-pages') || '1', 10) || 1;
    var page = parseInt(feed.getAttribute('data-page') || '1', 10) || 1;
    var after = parseInt(feed.getAttribute('data-after') || '0', 10) || 0;
    var total = parseInt(feed.getAttribute('data-total') || '0', 10) || 0;

    var busy = false, done = false, tries = 0, io = null;
    var seen = {};                        

    
    feed.classList.add('is-js');

    function say(s) { if (tip) tip.textContent = s || ''; }

    function finish(msg) {
      done = true;
      if (btn) btn.hidden = true;
      if (retry) retry.hidden = true;
      if (io) { io.disconnect(); io = null; }
      say(msg || '');
    }

    function fail() {
      busy = false;
      say('没能加载出来。');
      if (btn) btn.hidden = true;
      if (retry) retry.hidden = false;
    }

    
    function seek() {
      var h = String(location.hash || '').replace(/^#/, '');
      if (!h || kind !== 'floors') return;
      var el = document.getElementById(h);
      if (el) { el.scrollIntoView(); return; }
      if (done || tries >= 20) return;
      tries++;
      load();
    }

    function load() {
      if (busy || done) return;
      var u, next = 0;

      if (kind === 'floors') {
        u = url + '&after=' + after + '&limit=20';
      } else {
        next = page + 1;
        if (next > pages || seen[next]) { finish('已经到底了'); return; }
        u = url + (url.indexOf('?') < 0 ? '?' : '&') + 'page=' + next;
      }

      busy = true;
      say('正在加载…');
      if (retry) retry.hidden = true;

      fetch(u, { credentials: 'same-origin' })
        .then(function (r) { return r.json(); })
        .then(function (j) {
          if (!j || !j.ok) throw new Error((j && j.err) || 'load failed');
          var src = box(j.html);

          if (kind === 'floors') {
            var wrap = feed.querySelector('.post-list-wrap');
            var last = after, added = 0, items = src.querySelectorAll('article');
            for (var i = 0; i < items.length; i++) {
              var it = items[i];
              var f = parseInt(String(it.id || '').replace(/^p/, ''), 10) || 0;
              if (f && f > last) { wrap.appendChild(it); added++; }
            }
            after = parseInt(j.after, 10) || after;
            feed.setAttribute('data-after', String(after));
            feed.setAttribute('data-shown', String(added ? after : after));
            busy = false;
            if (j.more) { say(''); } else { finish('已经到最后一层了'); }
          } else {
            var list = feed.querySelector('[data-rows]');
            if (!list) {
              
              list = document.createElement('ol');
              list.className = 'post-list';
              list.setAttribute('data-rows', '');
              feed.insertBefore(list, bar || null);
            }
            var lis = src.querySelectorAll('li');
            for (var k = 0; k < lis.length; k++) list.appendChild(lis[k]);
            page = parseInt(j.page, 10) || next;
            seen[page] = 1;
            feed.setAttribute('data-page', String(page));
            pages = parseInt(j.pages, 10) || pages;
            busy = false;
            if (j.more && page < pages) say('');
            else finish('已经到底了');
          }
          seek();
        })
        .catch(function () { fail(); });
    }

    
    if (btn) btn.addEventListener('click', load);
    if (retry) retry.addEventListener('click', function () { busy = false; done = false; load(); });

    if (bar && 'IntersectionObserver' in window) {
      io = new IntersectionObserver(function (es) {
        for (var i = 0; i < es.length; i++) if (es[i].isIntersecting) load();
      }, { rootMargin: '600px 0px' });
      io.observe(bar);
    }

    
    if (location.hash) setTimeout(seek, 0);

    if (kind === 'floors' && total && after >= total) finish('已经到最后一层了');
    if (kind === 'list' && page >= pages) finish('已经到底了');
  });
})();

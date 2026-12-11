/* ============================================================================
   后台交互（零依赖，一个文件）
   ----------------------------------------------------------------------------
   原则：
     · 所有写操作都走 POST /admin-api/*，失败必须有可见提示（不能静默）
     · 危险操作（永久删除）二次确认，普通操作（移到回收站）不弹窗 ——
       回收站本身可逆，每次弹窗只会训练用户闭眼点"确定"
     · 表单按钮在请求期间禁用，避免连点造成重复文章
   ========================================================================== */
(function () {
  'use strict';

  const $ = (s, r) => (r || document).querySelector(s);
  const $$ = (s, r) => Array.from((r || document).querySelectorAll(s));

  // ── 通用请求 ──────────────────────────────────────────
  async function api(path, body) {
    const res = await fetch('/admin-api/' + path, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify(body || {}),
    });
    let j = null;
    try { j = await res.json(); } catch (e) { /* 非 JSON 说明服务端挂了 */ }
    if (!res.ok || !j || !j.ok) {
      throw new Error((j && j.err) || ('请求失败（HTTP ' + res.status + '）'));
    }
    return j;
  }

  /** 顶部飘一个提示。用 fixed 而不是 alert：不打断操作流 */
  function toast(msg, kind) {
    let el = $('#atoast');
    if (!el) {
      el = document.createElement('div');
      el.id = 'atoast';
      el.setAttribute('role', 'status');
      el.style.cssText = [
        'position:fixed', 'left:50%', 'bottom:24px', 'transform:translateX(-50%)',
        'z-index:200', 'padding:10px 18px', 'border-radius:6px',
        'font:14px/1.5 -apple-system,"Microsoft YaHei",sans-serif',
        'box-shadow:0 8px 24px -6px rgba(20,32,42,.3)',
        'transition:opacity .2s', 'max-width:min(90vw,460px)',
      ].join(';');
      document.body.appendChild(el);
    }
    el.textContent = msg;
    el.style.background = kind === 'err' ? '#b3261e' : kind === 'warn' ? '#9a6a00' : '#12613a';
    el.style.color = '#fff';
    el.style.opacity = '1';
    clearTimeout(el._t);
    el._t = setTimeout(() => { el.style.opacity = '0'; }, kind === 'err' ? 4000 : 2200);
  }

  /** 按钮忙碌态：请求期间禁用，防止连点 */
  async function busy(btn, fn) {
    if (!btn) return fn();
    const old = btn.textContent;
    btn.disabled = true;
    btn.textContent = '处理中…';
    try { return await fn(); }
    finally { btn.disabled = false; btn.textContent = old; }
  }

  // ── 手机菜单抽屉 ──────────────────────────────────────
  function initBurger() {
    const burger = $('#burger');
    const menu = $('.amenu');
    if (!burger || !menu) return;
    burger.addEventListener('click', () => {
      const open = menu.classList.toggle('open');
      burger.setAttribute('aria-expanded', open ? 'true' : 'false');
    });
  }

  // ── 列表页：全选 / 批量 / 单条 ────────────────────────
  function initList() {
    const all = $('#checkAll');
    const boxes = () => $$('input[name="ids"]');
    const counter = $('#bulkCount');

    function refresh() {
      const n = boxes().filter(b => b.checked).length;
      if (counter) counter.textContent = n ? ('已选 ' + n + ' 篇') : '';
    }

    if (all) {
      all.addEventListener('change', () => {
        boxes().forEach(b => { b.checked = all.checked; });
        refresh();
      });
    }
    document.addEventListener('change', e => {
      if (e.target && e.target.name === 'ids') {
        refresh();
        if (all) all.checked = boxes().every(b => b.checked);
      }
    });

    const bulkGo = $('#bulkGo');
    if (bulkGo) {
      bulkGo.addEventListener('click', async () => {
        const act = $('#bulkAct').value;
        const ids = boxes().filter(b => b.checked).map(b => Number(b.value));
        if (!act) return toast('先选一个操作', 'warn');
        if (!ids.length) return toast('先选中文章', 'warn');
        await busy(bulkGo, async () => {
          try {
            for (const id of ids) await api('status', { id, status: act });
            toast('已处理 ' + ids.length + ' 篇');
            setTimeout(() => location.reload(), 500);
          } catch (err) { toast(err.message, 'err'); }
        });
      });
    }

    // 单条：移到回收站 / 永久删除
    document.addEventListener('click', async e => {
      const t = e.target.closest('button[data-act]');
      if (!t) return;
      const id = Number(t.dataset.id);
      const act = t.dataset.act;
      if (act === 'purge') {
        if (!confirm('永久删除这一篇？文章、译文、分类关联都会删掉，无法恢复。')) return;
        await busy(t, async () => {
          try { await api('delete', { id }); toast('已删除'); setTimeout(() => location.reload(), 400); }
          catch (err) { toast(err.message, 'err'); }
        });
        return;
      }
      await busy(t, async () => {
        try { await api('status', { id, status: 'trash' }); toast('已移到回收站'); setTimeout(() => location.reload(), 400); }
        catch (err) { toast(err.message, 'err'); }
      });
    });
  }

  // ── 分类 / 标签页 ─────────────────────────────────────
  function initMeta() {
    const newBtn = $('#newMetaBtn');
    if (newBtn) {
      newBtn.addEventListener('click', () => busy(newBtn, async () => {
        const name = $('#newMetaName').value.trim();
        if (!name) return toast('名称不能为空', 'warn');
        try {
          await api('meta/save', { type: newBtn.dataset.type, name, slug: $('#newMetaSlug').value.trim() });
          toast('已新建');
          setTimeout(() => location.reload(), 400);
        } catch (err) { toast(err.message, 'err'); }
      }));
    }

    document.addEventListener('click', async e => {
      const save = e.target.closest('button[data-meta-save]');
      if (save) {
        const id = Number(save.dataset.metaSave);
        const name = $('input[data-id="' + id + '"][data-k="name"]').value.trim();
        await busy(save, async () => {
          try { await api('meta/save', { id, name }); toast('已保存'); }
          catch (err) { toast(err.message, 'err'); }
        });
        return;
      }
      const del = e.target.closest('button[data-meta-del]');
      if (del) {
        const id = Number(del.dataset.metaDel);
        const name = del.dataset.name || '';
        if (!confirm('删除「' + name + '」？\n它与文章的关联也会解除，但文章本身不会删。')) return;
        await busy(del, async () => {
          try { await api('meta/delete', { id }); toast('已删除'); setTimeout(() => location.reload(), 400); }
          catch (err) { toast(err.message, 'err'); }
        });
      }
    });
  }

  // ── 媒体库 ────────────────────────────────────────────
  function initMedia() {
    const pick = $('#mediaPick');
    if (!pick) return;

    const trigger = () => pick.click();
    ['#mediaUploadBtn', '#mediaUploadBtn2'].forEach(s => {
      const b = $(s); if (b) b.addEventListener('click', trigger);
    });

    pick.addEventListener('change', async () => {
      const files = Array.from(pick.files || []);
      if (!files.length) return;
      let ok = 0;
      for (const f of files) {
        try {
          const blob = await window.MSImage.toWebp(f);            // 统一走 webp
          const fd = new FormData();
          fd.append('file', blob, (f.name || 'image').replace(/\.[^.]+$/, '') + '.webp');
          const res = await fetch('/admin-api/upload?name=' + encodeURIComponent(f.name || ''), {
            method: 'POST', body: blob, credentials: 'same-origin',
            headers: { 'content-type': 'application/octet-stream' },
          });
          const j = await res.json();
          if (!j.ok) throw new Error(j.err || '上传失败');
          ok++;
        } catch (err) { toast((f.name || '图片') + '：' + err.message, 'err'); }
      }
      if (ok) { toast('已上传 ' + ok + ' 张'); setTimeout(() => location.reload(), 500); }
      pick.value = '';
    // ── alt 就地编辑 ──
    // 失焦保存（不是"输一个字存一次"）：alt 是一句话，边打边存会把
    // "易武" 这类半截词写进索引，语义化索引的中间态没有意义。
    const saveAlt = async (inp) => {
      const url = inp.dataset.altFor;
      const alt = inp.value.trim();
      if (inp.dataset.saved === alt) return;
      try {
        const res = await fetch('/admin-api/media-alt', {
          method: 'POST', headers: { 'content-type': 'application/json' },
          credentials: 'same-origin', body: JSON.stringify({ url, alt }),
        });
        const j = await res.json().catch(() => null);
        if (!res.ok || !j || !j.ok) throw new Error((j && j.err) || '保存失败');
        inp.dataset.saved = alt;
        const fig = inp.closest('.amedia-i');
        if (fig) {
          fig.classList.toggle('is-noalt', !alt);
          const miss = fig.querySelector('.amedia-miss');
          if (miss) miss.remove();
          const img = fig.querySelector('img');
          if (img) img.alt = alt || '图片';
        }
        toast(alt ? 'alt 已保存' : '已记为装饰图（alt 留空）');
      } catch (err) { toast(err.message, 'err'); }
    };
    document.addEventListener('change', e => {
      const inp = e.target.closest && e.target.closest('.amedia-alt');
      if (inp) saveAlt(inp);
    });
    // 回车 = 存 + 离开，接着补下一张
    document.addEventListener('keydown', e => {
      if (e.key === 'Enter' && e.target.classList && e.target.classList.contains('amedia-alt')) {
        e.preventDefault(); e.target.blur();
      }
    });
    // 打开页面时记下每格的原值，避免"没改也存一次"
    document.querySelectorAll('.amedia-alt').forEach(i => { i.dataset.saved = i.value.trim(); });

    });

    // ── 删除一张图 ──
    // 两次确认：第一次问"确定删吗"，若还有文章引用，第二次把**标题列出来**再问。
    // 只弹一次"还有 3 篇在用，仍要删？"等于没说 —— 人需要知道是哪 3 篇，
    // 才能判断自己是不是正在改那篇。
    const delMedia = async (url, force) => {
      const res = await fetch('/admin-api/media-del', {
        method: 'POST', headers: { 'content-type': 'application/json' },
        credentials: 'same-origin', body: JSON.stringify({ url, force: !!force }),
      });
      return { res, j: await res.json().catch(() => null) };
    };

    document.addEventListener('click', async e => {
      const del = e.target.closest('button[data-del-media]');
      if (del) {
        const url = del.dataset.delMedia;
        const name = url.split('/').pop();
        /* ★ 文案改了（2026-12-08 媒体改造）：删除不再"不能撤销"，
           而是移入回收站。确认框里必须说清新规则 ——
           人看到"会进回收站"才敢点，看到"不能撤销"会直接关掉页面。 */
        if (!confirm('把这张图片移到回收站？\n\n' + name +
          '\n\n不会立刻从磁盘删除，30 天内在「媒体库 › 回收站」还能恢复。')) return;
        try {
          let r = await delMedia(url);
          if (r.res.status === 409) {
            const list = (r.j.refs || []).map(x => '· ' + x.title).join('\n');
            const n = r.j.refs ? r.j.refs.length : 0;
            if (!confirm('还有 ' + n + ' 篇内容在引用它：\n\n' + list +
              '\n\n删除之后那些页面会显示成破图。确定还要移入回收站？')) return;
            r = await delMedia(url, true);
          }
          if (!r.res.ok || !r.j || !r.j.ok) throw new Error((r.j && r.j.err) || '删除失败');
          const fig = del.closest('.amedia-i');
          if (fig) fig.remove();
          toast((r.j && r.j.msg) || '已移入回收站');
        } catch (err) { toast(err.message, 'err'); }
        return;
      }

      /* ── 回收站：恢复 / 彻底删除 / 清空（2026-12-08）────────────────────
         ★ 三个动作都走 /admin-api/media-*，服务端会按 blog_id 再校验一遍归属 ——
           前端藏按钮只是省事，不能当权限。 */
      const rs = e.target.closest('button[data-restore]');
      if (rs) {
        const id = Number(rs.dataset.restore);
        rs.disabled = true;
        try {
          const res = await fetch('/admin-api/media-restore', {
            method: 'POST', headers: { 'content-type': 'application/json' },
            credentials: 'same-origin', body: JSON.stringify({ id }),
          });
          const j = await res.json().catch(() => null);
          if (!res.ok || !j || !j.ok) throw new Error((j && j.err) || '恢复失败');
          const tr = rs.closest('tr');
          if (tr) tr.remove();
          toast(j.msg || '已恢复');
        } catch (err) { rs.disabled = false; toast(err.message, 'err'); }
        return;
      }

      const pg = e.target.closest('button[data-purge]');
      if (pg) {
        const id = Number(pg.dataset.purge);
        if (!confirm('彻底删除这一项？\n\n文件会真的从磁盘抹掉，无法恢复。')) return;
        pg.disabled = true;
        try {
          const res = await fetch('/admin-api/media-purge', {
            method: 'POST', headers: { 'content-type': 'application/json' },
            credentials: 'same-origin', body: JSON.stringify({ id }),
          });
          const j = await res.json().catch(() => null);
          if (!res.ok || !j || !j.ok) throw new Error((j && j.err) || '删除失败');
          const tr = pg.closest('tr');
          if (tr) tr.remove();
          toast(j.msg || '已彻底删除');
        } catch (err) { pg.disabled = false; toast(err.message, 'err'); }
        return;
      }

      const em = e.target.closest('#mediaEmptyBtn');
      if (em) {
        if (!confirm('清空回收站？\n\n里面的文件会真的从磁盘抹掉，无法恢复。')) return;
        em.disabled = true;
        try {
          const res = await fetch('/admin-api/media-empty', {
            method: 'POST', headers: { 'content-type': 'application/json' }, credentials: 'same-origin',
          });
          const j = await res.json().catch(() => null);
          if (!res.ok || !j || !j.ok) throw new Error((j && j.err) || '清空失败');
          document.querySelectorAll('.amedia-trash tbody tr').forEach(t => t.remove());
          toast(j.msg || '已清空');
        } catch (err) { em.disabled = false; toast(err.message, 'err'); }
        return;
      }

      /* 登记存量 / 清扫无记录文件（2026-12-08）
         ★ 「清扫」是不可逆动作（文件被移进回收站），所以必须二次确认，
           并且把数量先说清楚 —— 第一次跑可能就是全库。 */
      const bf = e.target.closest('#mediaBackfillBtn');
      if (bf) {
        bf.disabled = true;
        try {
          const res = await fetch('/admin-api/media-backfill', {
            method: 'POST', headers: { 'content-type': 'application/json' }, credentials: 'same-origin',
          });
          const j = await res.json().catch(() => null);
          if (!res.ok || !j || !j.ok) throw new Error((j && j.err) || '登记失败');
          toast(j.msg || '已登记');
          setTimeout(() => location.reload(), 800);
        } catch (err) { bf.disabled = false; toast(err.message, 'err'); }
        return;
      }

      const sw = e.target.closest('#mediaSweepBtn');
      if (sw) {
        if (!confirm('清扫"目录里有、数据库里没有记录"的文件？\n\n' +
          '这些文件会被移进回收站（不是直接删），30 天内还能恢复。\n\n' +
          '如果你刚手工往 uploads 里拷过图，请先点「登记存量」，否则会一起被清走。')) return;
        sw.disabled = true;
        try {
          const res = await fetch('/admin-api/media-sweep', {
            method: 'POST', headers: { 'content-type': 'application/json' }, credentials: 'same-origin',
          });
          const j = await res.json().catch(() => null);
          if (!res.ok || !j || !j.ok) throw new Error((j && j.err) || '清扫失败');
          alert(j.msg || '已清扫');
          setTimeout(() => location.reload(), 300);
        } catch (err) { sw.disabled = false; toast(err.message, 'err'); }
        return;
      }

      const cp = e.target.closest('button[data-copy]');
      if (cp) {
        const u = location.origin + cp.dataset.copy;
        try { await navigator.clipboard.writeText(u); toast('已复制完整地址'); }
        catch (err) {
          // 非安全上下文没有 clipboard API → 退回 textarea
          const ta = document.createElement('textarea');
          ta.value = u; ta.style.cssText = 'position:fixed;top:-999px';
          document.body.appendChild(ta); ta.select();
          try { document.execCommand('copy'); toast('已复制完整地址'); } catch (e2) { toast('复制失败，请手动选', 'err'); }
          document.body.removeChild(ta);
        }
        return;
      }
    });
  }

  /* ── 状态标签：三种形态只有一个可见，**不用 hidden 藏**（2026-12-02）──
   *
   * 老吕：「不管选择哪个主题都是显示当前，不对，应该是这样：当前主题显示当前，
   * 其他主题显示：选用这个主题。」
   *
   * ★ 起因是两个错叠在一起：
   *   ① 服务端对每张卡都写 `当前`，只靠 `hidden` 藏起来；
   *   ② `.atag{display:inline-flex}` 压过浏览器默认的 `[hidden]{display:none}`，
   *      于是藏不住 —— 一屏八个「当前」。
   *   ② 已经用 `.atag[hidden]` 补救过，但那种修法**依赖 CSS 生效**：
   *      admin.css 缓存 4 小时，用户看到的还是旧样式，就会再报一次同样的 bug。
   *
   * ⇒ 现在改成**文案本身是对的**：非当前的卡在 HTML 里就写着「选用这个主题」。
   *   即使 CSS 一个字都没加载，也不会出现"全都是当前"。
   *   JS 只负责在点击时把状态改到「待应用」，`.atag` 的显隐不再参与判断。
   */
  const TAG_CLASS = { now: 'atag publish', pending: 'atag draft', pick: 'atag pick' };
  function paintTags(sel, target) {
    document.querySelectorAll(sel).forEach(card => {
      const tag = card.querySelector('[data-tag]');
      if (!tag) return;
      /* ★ data-tag-base 在 `<span>` 上，不在卡片 label 上 ——
         从 card 读会永远拿到 null（= pick），于是点别的卡会把"当前"那张
         也改成"选用这个主题"，等于把唯一一句真话擦掉了。 */
      const base = tag.getAttribute('data-tag-base') === 'now' ? 'now' : 'pick';
      /* 已生效的那张永远显示「当前/默认」——点了它也不代表改变什么；
         被点中的另一张显示「待应用」，保存后才变「当前」。 */
      const state = (card === target && base !== 'now') ? 'pending' : base;
      tag.className = TAG_CLASS[state];
      tag.textContent = state === 'now'
        ? (tag.dataset.tNow || '当前')
        : state === 'pending' ? '待应用'
        : (tag.dataset.tPick || '选用这个主题');
    });
  }

  // ── 外观（默认色系）────────────────────────────────────
  function initAppearance() {
    const saveTheme = $('#saveTheme');

    /* 点色卡 → **卡片立刻变成选中态**。
     *
     * 老吕 2026-11-25：「选择新主题，选定的主题没有变可激活样式，我还以为没有选中，
     * 下面的文字变了，我才知选定了。」
     *
     * 原因是原来只改了下面那行小字（"待应用：xxx"），卡片本身的 `.on` 高亮是
     * 服务端渲染的、点完不会动 —— 用户的视线在卡片上，而他看不到任何反馈。
     * 现在三件事一起做：把 .on 挪过去、"待应用"标签给新选的、"默认"标签留在原值上。
     */
    const after = (el) => {
      if (!el) return;
      const target = el.closest ? el.closest('.atheme') : null;
      const name = target ? (target.querySelector('b') || {}).textContent : el.value;
      const preview = $('#palettePreview');
      if (preview) preview.href = '/?palette=' + encodeURIComponent(el.value);
      const now = $('#paletteNow');
      if (now) now.textContent = '待应用：' + (name || el.value);

      document.querySelectorAll('.atheme[data-key]').forEach(card => {
        card.classList.toggle('on', card === target);
      });
      /* 「默认」标签表示**服务器当前**的默认值；被点中的那张显示「待应用」，
         保存并 reload 之后才变「默认」。 */
      paintTags('.atheme[data-key]', target);
    };

    document.querySelectorAll('input[name="palette"]').forEach(r => {
      r.addEventListener('change', () => after(r));
      // 键盘/点标签都可能不触发 change（Safari 某些情况），补一个 click
      r.addEventListener('click', () => after(r));
    });

    if (saveTheme) {
      saveTheme.addEventListener('click', () => busy(saveTheme, async () => {
        const sel = $('input[name="palette"]:checked');
        if (!sel) return toast('先选一个色系', 'warn');
        const card = sel.closest('.atheme');
        const name = card ? (card.querySelector('b') || {}).textContent : sel.value;
        try {
          const r = await api('palette', { palette: sel.value });

          /* 七个频道的结果要**说出来**。
           * 只报"已切换"会掩盖"论坛没跟上"这种半失败 —— 那才是最难查的：
           * 博客变了、论坛没变，看起来像缓存，其实推失败了。 */
          const box = $('#paletteSync');
          if (box && r && Array.isArray(r.channels) && r.channels.length) {
            const bad = r.channels.filter(x => !x.ok);
            box.hidden = false;
            box.className = 'apal-sync ' + (bad.length ? 'warn' : 'ok');
            box.textContent = bad.length
              ? `已切到「${name}」，但 ${bad.map(x => x.label + '：' + x.err).join('；')} 没跟上，可以再点一次应用`
              : `已切到「${name}」，${r.channels.map(x => x.label).join('、')} 都到位了`;
          }

          toast(bad0(r) ? `已切到「${name}」，有频道没跟上（见上方提示）` : `已切到「${name}」，七个频道同时生效`);
          setTimeout(() => location.reload(), 900);
        } catch (err) { toast(err.message, 'err'); }
      }));
    }

    function bad0(r) { return r && r.failed > 0; }

    /* 版式：点卡片立刻选中（与色系同一套交互，老吕定过"点了卡片不动就是没选中"） */
    const saveLayout = $('#saveLayout');
    if (saveLayout) {
      document.querySelectorAll('.alayout').forEach(card => {
        card.addEventListener('click', () => {
          const radio = card.querySelector('input[name="layout"]');
          if (radio && !radio.checked) radio.checked = true;
          document.querySelectorAll('.alayout').forEach(c => c.classList.toggle('on', c === card));
          /* ★ 不再把「当前」挪到刚点的卡：点了只是选中，还没保存。
             原实现让标签跟着跑，等于向用户谎报"已经生效了"。 */
          paintTags('.alayout[data-key]', card);
        });
      });
      saveLayout.addEventListener('click', () => busy(saveLayout, async () => {
        const sel = $('input[name="layout"]:checked');
        if (!sel) return toast('先选一个版式', 'warn');
        try {
          const r = await api('layout', { layout: sel.value });
          if (!r || r.ok === false) throw new Error((r && r.err) || '保存失败');
          /* ★ 这里**不报"七个频道同时生效"** —— 版式只属于这个博客。
             照抄色系那句会让人以为论坛也跟着变了。 */
          toast('版式已应用，只影响本站');
          setTimeout(() => location.reload(), 700);
        } catch (err) { toast(err.message, 'err'); }
      }));
    }

    const saveSide = $('#saveSideOpt');
    if (saveSide) {
      saveSide.addEventListener('click', () => busy(saveSide, async () => {
        const n = Math.min(30, Math.max(1, Number($('#latestN').value) || 8));
        try {
          const cur = await fetch('/admin-api/sideopt', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' }).catch(() => null);
          // 直接改 JSON 里的 latest_n：其余键必须保留，所以先读再合
          await api('option', {
            name: 'theme.options',
            value: await mergeLatestN(n),
          });
          toast('已保存');
        } catch (err) { toast(err.message, 'err'); }
      }));
    }

    async function mergeLatestN(n) {
      // theme.options 是一整块 JSON，只改 latest_n，别把别的键冲掉
      const raw = document.body.dataset.themeOptions;
      let o = {};
      try { o = JSON.parse(raw || '{}') || {}; } catch (e) { o = {}; }
      o.latest_n = n;
      return JSON.stringify(o);
    }
  }

  // ── 评论管理 ──────────────────────────────────────────
  /**
   * 三块交互：单选（通过/退回/垃圾/删除）、批量、设置。
   *
   * 单条操作用事件委托，因为评论行是服务端渲染的、条数不定；
   * 批量用页签里的 checkbox 集合（name=cids），不动文章页那套 name=ids ——
   * 两个列表页在同一份 admin.js 里，选择器混用会互相污染。
   */
  function initComments() {
    const bulkGo = $('#cmBulkGo');
    const checkAll = $('#cmCheckAll');
    if (!bulkGo && !checkAll) return;

    const boxes = () => $$('input[name="cids"]');

    function refresh() {
      const n = boxes().filter(b => b.checked).length;
      const el = $('#cmBulkCount');
      if (el) el.textContent = n ? ('已选 ' + n + ' 条') : '';
    }
    if (checkAll) {
      checkAll.addEventListener('change', () => {
        boxes().forEach(b => { b.checked = checkAll.checked; });
        refresh();
      });
    }
    document.addEventListener('change', e => {
      if (e.target && e.target.name === 'cids') {
        refresh();
        if (checkAll) checkAll.checked = boxes().length > 0 && boxes().every(b => b.checked);
      }
    });

    if (bulkGo) {
      bulkGo.addEventListener('click', async () => {
        const act = $('#cmBulkAct').value;
        const ids = boxes().filter(b => b.checked).map(b => Number(b.value));
        if (!act) return toast('先选一个操作', 'warn');
        if (!ids.length) return toast('先选中评论', 'warn');
        if (act === 'delete' && !confirm('彻底删除选中的 ' + ids.length + ' 条评论？无法恢复。')) return;
        await busy(bulkGo, async () => {
          try {
            const r = await api('comment/bulk', { ids, act });
            toast('已处理 ' + (r.n || ids.length) + ' 条');
            setTimeout(() => location.reload(), 500);
          } catch (err) { toast(err.message, 'err'); }
        });
      });
    }

    document.addEventListener('click', async e => {
      const st = e.target.closest('button[data-cm-act]');
      if (st) {
        const id = Number(st.dataset.id);
        await busy(st, async () => {
          try {
            await api('comment/status', { id, status: st.dataset.cmAct });
            toast(st.dataset.cmAct === 'approved' ? '已通过，前台可见' : '已更新');
            setTimeout(() => location.reload(), 400);
          } catch (err) { toast(err.message, 'err'); }
        });
        return;
      }
      const del = e.target.closest('button[data-cm-del]');
      if (del) {
        if (!confirm('删除 ' + (del.dataset.name || '') + ' 的这条评论？它的回复会被保留成顶层评论。')) return;
        await busy(del, async () => {
          try {
            await api('comment/delete', { id: Number(del.dataset.cmDel) });
            toast('已删除');
            setTimeout(() => location.reload(), 400);
          } catch (err) { toast(err.message, 'err'); }
        });
        return;
      }
      const save = e.target.closest('#cmSaveSettings');
      if (save) {
        await busy(save, async () => {
          try {
            await api('comment/settings', {
              moderation: $('#cmMod').checked,
              maxLinks: Number($('#cmMaxLinks').value) || 0,
              blacklist: $('#cmBlack').value,
              banned: $('#cmBanned').value,
            });
            toast('评论设置已保存');
          } catch (err) { toast(err.message, 'err'); }
        });
      }
    });
  }

  // ── 统计设置 ──────────────────────────────────────────
  function initStats() {
    const btn = $('#statSave');
    if (!btn) return;
    btn.addEventListener('click', () => busy(btn, async () => {
      try {
        await api('stat/settings', {
          enabled: $('#statEnabled').checked,
          siteId: $('[name="stats.site_id"]').value,
          origin: $('[name="stats.origin"]').value,
        });
        toast('统计设置已保存，前台立即生效');
        // 预览要跟着变，否则用户看到的是旧代码，会怀疑没存上
        setTimeout(() => location.reload(), 600);
      } catch (err) { toast(err.message, 'err'); }
    }));
  }

  // ── 友链 ──────────────────────────────────────────────
  function initLinks() {
    const btn = $('#linksSave');
    if (!btn) return;
    btn.addEventListener('click', () => busy(btn, async () => {
      try {
        const r = await api('links/save', { text: $('#linksText').value });
        // 有被丢掉的条目必须说出来，否则用户以为 20 条都存上了
        if (r.dropped && r.dropped.length) {
          toast('已保存 ' + r.count + ' 条；' + r.dropped.length + ' 行网址格式不对被跳过：' + r.dropped[0], 'warn');
        } else {
          toast('已保存 ' + r.count + ' 条友链');
        }
        setTimeout(() => location.reload(), 900);
      } catch (err) { toast(err.message, 'err'); }
    }));
  }

  // ── 设置 ──────────────────────────────────────────────
  function initSettings() {
    const btn = $('#saveSettings');
    if (!btn) return;
    btn.addEventListener('click', () => busy(btn, async () => {
      // 统计卡的三个字段（enabled / site_id / origin）走各自的专用接口：
      // 那边的 site_id 有格式校验，混进这个大表单保存就等于绕过了校验。
      const inputs = $$('.amain [name]')
        /* ★ 加 `map.`（2026-12-02）：漏了它，设置页「位置与地图」那几格填了
           保存成功、toast 还说"已保存 N 项"，但值根本没写库（前端按前缀挑字段）。 */
        .filter(el => /^(site|blogger|stats|theme|map)\./.test(el.name))
        .filter(el => el.name !== 'stats.site_id' && el.name !== 'stats.origin');
      const pairs = inputs.map(el => [el.name, el.value]);
      try {
        for (const [name, value] of pairs) await api('option', { name, value });
        toast('已保存 ' + pairs.length + ' 项');
      } catch (err) { toast(err.message, 'err'); }
    }));
  }

  // ── 编辑器（列表/表单部分；工具栏在 editor.js）──────────
  function initEditor() {
    const form = $('#editForm');
    if (!form) return;

    // 语言页签
    $$('.alang').forEach(t => {
      t.addEventListener('click', () => {
        const lang = t.dataset.lang;
        $$('.alang').forEach(x => x.classList.toggle('on', x === t));
        $$('.alang-panel').forEach(p => { p.hidden = p.dataset.lang !== lang; });

        // 点「中文」时没有对应面板（中文正文就是上面的主编辑器）。
        // 不处理的话点了毫无变化，用户会以为页签坏了 —— 滚回去并聚焦标题。
        if (lang === 'zh') {
          const ti = $('#fTitle');
          if (ti) {
            ti.scrollIntoView({ block: 'center', behavior: 'smooth' });
            setTimeout(() => ti.focus({ preventScroll: true }), 260);
          }
        }
      });
    });

    // ── 标签：默认收起，只显示已选的 ──────────────────────
    /**
     * 备选标签 395 个，平铺开会把侧栏撑成一堵墙（下面的「摘要」「发布」被顶走）。
     * 现在：已选的常显 + 可点 × 取消；完整列表默认 hidden，点「选择标签」才展开。
     *
     * 取消勾选仍然靠 checkbox —— #tagSel 里的 × 只是把对应的 checkbox 取消掉再重画，
     * 这样"提交哪些标签"永远只有一个真相来源（表单里的 checkbox），不会出现
     * 界面上删了、提交时还在的情况。
     */
    function initTagPicker() {
      const pick = $('#tagPick');
      const sel = $('#tagSel');
      const toggle = $('#tagToggle');
      const count = $('#tagToggleN');
      if (!pick || !sel || !toggle) return;

      const LABEL = el => (el.textContent || '').replace(/\s+/g, ' ').trim();

      function render() {
        const on = $$('#tagPick input[name="tags"]').filter(cb => cb.checked);
        sel.innerHTML = on.length
          ? on.map(cb => {
            const name = LABEL(cb.closest('.atag-chip'));
            return '<button type="button" class="atag-on" data-tag-off="' + cb.value + '">' +
              name.replace(/[<>&"]/g, c => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' }[c])) +
              '<span aria-hidden="true">×</span></button>';
          }).join('')
          : '<p class="amuted asmall">还没有选标签。标签是可选的，不影响发布。</p>';
        if (count) count.textContent = on.length ? on.length : '';
        toggle.classList.toggle('has', on.length > 0);
        pick.hidden = toggle.getAttribute('aria-expanded') !== 'true';
      }

      toggle.addEventListener('click', () => {
        const open = toggle.getAttribute('aria-expanded') === 'true';
        toggle.setAttribute('aria-expanded', open ? 'false' : 'true');
        // 大列表一次铺开要滚动，展开时把卡片拉进视野，否则用户以为没反应
        pick.hidden = open;
        if (!open) pick.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
      });

      // chip 勾选态跟着 checkbox 走（原来这段散在 initEditor 里）
      pick.addEventListener('change', e => {
        if (e.target && e.target.name === 'tags') {
          e.target.closest('.atag-chip').classList.toggle('on', e.target.checked);
          render();
        }
      });

      // × 取消：找同一个 value 的 checkbox 取消勾选，再走一遍渲染
      sel.addEventListener('click', e => {
        const b = e.target.closest('button[data-tag-off]');
        if (!b) return;
        const cb = $$('#tagPick input[name="tags"]').find(x => x.value === b.dataset.tagOff);
        if (cb) { cb.checked = false; cb.closest('.atag-chip').classList.remove('on'); }
        render();
      });

      // 给外面（新建标签那段）留个口子，新建完要重画
      window.__tagRender = render;
      render();
    }
    initTagPicker();

    // 新标签：输入逗号分隔，回车创建后勾上
    const newTags = $('#newTags');
    if (newTags) {
      newTags.addEventListener('keydown', async e => {
        if (e.key !== 'Enter') return;
        e.preventDefault();
        const names = newTags.value.split(/[,，]/).map(s => s.trim()).filter(Boolean);
        if (!names.length) return;
        const box = $('#tagPick');
        for (const name of names) {
          try {
            const r = await api('meta/save', { type: 'tag', name });
            const label = document.createElement('label');
            label.className = 'atag-chip on';
            label.innerHTML = '<input type="checkbox" name="tags" value="' + r.id + '" checked> ' +
              name.replace(/[<>&"]/g, c => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' }[c]));
            box.appendChild(label);
          } catch (err) { toast('「' + name + '」创建失败：' + err.message, 'err'); }
        }
        newTags.value = '';
        if (window.__tagRender) window.__tagRender();
        else box.querySelectorAll('input[type="checkbox"]').forEach(cb => {
          cb.addEventListener('change', () => cb.closest('.atag-chip').classList.toggle('on', cb.checked));
        });
      });
    }

    // 保存
    /**
     * 保存
     *
     * ★ status 必须由调用方显式给（'draft' / 'publish'）。
     *   之前写成 `status || $('#fStatus').value`，而新建时下拉框默认是"草稿"，
     *   于是点"发布"存下去的还是草稿 —— 按钮和结果不一致是最容易让人怀疑系统坏了的事。
     *   现在两个按钮各自指定状态，下拉框只作为"编辑已有文章时的状态显示"。
     */
    /**
     * @param {string} status 'draft' | 'publish'
     * @param {Element} btn
     * @param {boolean} goBack 存完是否回列表（「发布并返回」用）
     */
    async function save(status, btn, goBack) {
      status = status || $('#fStatus').value || 'draft';
      // 下拉框跟着走，避免界面上显示"草稿"但实际已发布
      $('#fStatus').value = status === 'trash' ? 'draft' : status;
      /* ★★ 2026-12-02：原来这里写死 `type === 'page' ? 'page' : 'post'`，
         企业站的 product / case / job 一律被改成 post 提交 ——
         后台保存显示成功，企业站列表却查不到（列表按 type 过滤）。
         这是"两处各写一份判定"的典型后果：编辑器认了新类型，提交这层又改回去。
         现在只做白名单校验，认得出就原样带上。 */
      /* ★ 必须与后台白名单一致：这里漏 download / doc，
         新建下载或专页时 type 被改成 post，保存后列表里找不到。 */
      const TYPES = ['page', 'post', 'product', 'case', 'job', 'download', 'doc'];
      const rawType = form.dataset.type || 'post';
      const payload = {
        id: Number(form.dataset.id) || 0,
        type: TYPES.includes(rawType) ? rawType : 'post',
        title: $('#fTitle').value,
        slug: $('#fSlug').value,
        excerpt: $('[name="excerpt"]').value,
        content: $('#fContent').value,
        status: status,
        cats: $$('input[name="cats"]:checked').map(x => Number(x.value)),
        tags: $$('input[name="tags"]:checked').map(x => Number(x.value)),
        tr: {},
      };
      /* 企业站专属字段：只有这些输入框存在时才带上（普通文章没有它们，
         传空字符串会把已有值清掉，所以用 has 判断而不是 ?? ''） */
      const fDesc = $('[name="description"]');
      if (fDesc) payload.description = fDesc.value;
      const fSpecs = $('[name="specs"]');
      if (fSpecs) payload.specs = fSpecs.value;
      const fCover = $('[name="cover"]');
      if (fCover) payload.cover = fCover.value;
      const fFeat = $('[name="featured"]');
      if (fFeat) payload.featured = fFeat.checked ? 1 : 0;
      const fFile = $('[name="file_url"]');
      if (fFile) payload.file_url = fFile.value;
      const fSize = $('[name="file_size"]');
      if (fSize) payload.file_size = fSize.value;
      /* 付费墙（2026-12-12，P2-2）。卡片不在页面上（页面/产品/下载）就不带这个键 ——
         ★ 服务端只在 `pw` **确实出现**时才动库：不带它的旧客户端
           （脚本导入、AI 生成、接口批量）不该顺手把别人的收费设置删掉。 */
      const fPwOn = $('#pwOn');
      if (fPwOn) {
        const numv = (sel, d) => {
          const el = $(sel);
          const v = el ? Number(String(el.value).trim()) : NaN;
          return Number.isFinite(v) ? v : d;
        };
        payload.pw = {
          on: !!fPwOn.checked,
          free_pct: numv('#pwPct', 35),
          free_chars: numv('#pwChars', 0),
          price: numv('#pwPrice', 0),
          note: (($('#pwNote') || {}).value || ''),
        };
      }
      // 译文：只有填了标题的才提交（空标签页不该造出一条空译文）
      $$('[data-tr]').forEach(el => {
        const lang = el.dataset.tr;
        payload.tr[lang] = payload.tr[lang] || {};
        payload.tr[lang][el.dataset.k] = el.value;
      });
      for (const l of Object.keys(payload.tr)) {
        if (!String(payload.tr[l].title || '').trim()) delete payload.tr[l];
      }

      await busy(btn, async () => {
        try {
          const r = await api('save', payload);
          toast(payload.status === 'publish' ? '已发布' : '已保存');
          /* 企业站的类型留在企业站列表，别跳回博客文章列表（会找不到自己刚存的东西） */
          /* 存完回到自己那一栏（草稿也回，否则客户会找不到刚存的东西）
             ★ 2026-12-02：地址从 `?tab=` 改成真实路径，与侧栏菜单同一套。 */
          const CORP_TABS = {
            product: '/admin/corp/products', case: '/admin/corp/cases',
            job: '/admin/corp/more', download: '/admin/corp/more', doc: '/admin/corp/docs',
          };
          const backTab = CORP_TABS[payload.type];
          /* ①「发布并返回」：直接走，先 replaceState 再跳会多一次无意义的地址变化 */
          if (goBack && backTab) { location.href = backTab + '?saved=1'; return; }
          if (backTab && !payload.id) {
            setTimeout(() => { location.href = backTab; }, 700);
          }
          // 新建成功后换成编辑地址，否则第二次保存会又建一篇
          if (!payload.id && r.id) {
            form.dataset.id = r.id;
            history.replaceState(null, '', '/admin/posts/' + r.id);
          }
        } catch (err) { toast(err.message, 'err'); }
      });
    }

    $$('#saveDraft').forEach(b => b.addEventListener('click', () => save('draft', b)));
    const sb = $('#saveBack');
    if (sb) sb.addEventListener('click', () => save('publish', sb, true));
    form.addEventListener('submit', e => {
      e.preventDefault();
      save('publish', $('#savePublish'));
    });

    /* ── 规格参数：两列输入（2026-12-02）─────────────────────────────
     *
     * 客户不会写「参数名: 值」这种语法。所以界面上是两列输入框 + 删行按钮，
     * 提交前由这里拼回后台认的 `名字: 值` 文本（服务端一行没改）。
     *
     * ★ hidden 的 textarea 是**唯一提交源**：行只是它的可视化。
     *   否则"界面上改了、提交的还是旧值"这种不一致会很难查。
     */
    const specRows = $('#specRows');
    if (specRows) {
      const hidden = $('#specsValue');
      const sync = () => {
        const lines = $$('#specRows .aspec-row').map(r => {
          const k = (r.querySelector('.aspec-k').value || '').trim();
          const v = (r.querySelector('.aspec-v').value || '').trim();
          return k && v ? k + ': ' + v : '';   // 只填一半的行丢掉，不留空参数
        }).filter(Boolean);
        if (hidden) hidden.value = lines.join('\n');
        const n = $$('#specRows .aspec-row').length;
        $('#specAdd').textContent = n >= 12 ? '＋ 加一行（已经够多了）' : '＋ 加一行';
      };
      const rowHtml = () => '<div class="aspec-row">'
        + '<input type="text" class="aspec-k" placeholder="参数名" aria-label="参数名">'
        + '<input type="text" class="aspec-v" placeholder="值" aria-label="参数值">'
        + '<button type="button" class="aspec-x" aria-label="删掉这一行" title="删掉这一行">×</button></div>';

      $('#specAdd').addEventListener('click', () => {
        if ($$('#specRows .aspec-row').length >= 20) return;
        specRows.insertAdjacentHTML('beforeend', rowHtml());
        const last = specRows.lastElementChild.querySelector('.aspec-k');
        if (last) last.focus();
        sync();
      });
      specRows.addEventListener('click', e => {
        const x = e.target.closest('.aspec-x');
        if (!x) return;
        const row = x.closest('.aspec-row');
        if (row) row.remove();
        if (!$$('#specRows .aspec-row').length) specRows.insertAdjacentHTML('beforeend', rowHtml());
        sync();
      });
      specRows.addEventListener('input', sync);
      sync();

      // 批量粘贴：从 Excel 复制的两列是制表符分隔，也兼容竖线与冒号
      const bBtn = $('#specBulkBtn'), bWrap = $('#specBulkWrap'), bApply = $('#specBulkApply'), bText = $('#specBulk');
      if (bBtn) bBtn.addEventListener('click', () => { bWrap.hidden = !bWrap.hidden; if (!bWrap.hidden) bText.focus(); });
      if (bApply) bApply.addEventListener('click', () => {
        const lines = String(bText.value || '').split('\n').map(x => x.trim()).filter(Boolean);
        const rows = [];
        for (const ln of lines) {
          const parts = ln.split(/\t|[|｜]|[:：]/).map(x => x.trim());
          if (parts.length < 2) continue;
          const k = parts[0], v = parts.slice(1).join(' ');
          if (k && v) rows.push('<div class="aspec-row">'
            + '<input type="text" class="aspec-k" value="' + k.replace(/"/g, '&quot;') + '" aria-label="参数名">'
            + '<input type="text" class="aspec-v" value="' + v.replace(/"/g, '&quot;') + '" aria-label="参数值">'
            + '<button type="button" class="aspec-x" aria-label="删掉这一行">×</button></div>');
        }
        if (!rows.length) { toast('没认出任何一行，检查一下是不是两列', 'err'); return; }
        specRows.innerHTML = rows.join('');
        sync();
        bWrap.hidden = true;
        bText.value = '';
        toast('已换成 ' + rows.length + ' 行');
      });
    }

  /** 往 textarea 的光标处插一段文字，并保持"段与段之间一空行"的 Markdown 习惯。
   *  ★ 不用 `fc.value += text`：人可能正写到一半、光标在句子中间，
   *    追加到末尾会让"用这一段"落到一个他自己都找不到的位置。 */
  function insertAtCursor(ta, text) {
    const s = String(ta.value || '');
    const a = ta.selectionStart == null ? s.length : ta.selectionStart;
    const b = ta.selectionEnd == null ? a : ta.selectionEnd;
    const before = s.slice(0, a);
    const after = s.slice(b);
    /* 前后各补空行（不是硬加：已经有了就不重复加），否则插进去会和上一段黏成一行 */
    const lead = !before || /\n\s*\n$/.test(before) ? '' : (/\n$/.test(before) ? '\n' : '\n\n');
    const tail = !after || /^\s*\n/.test(after) ? '\n' : '\n\n';
    const ins = lead + text.trim() + tail;
    ta.value = before + ins + after;
    const pos = (before + ins).length;
    ta.setSelectionRange(pos, pos);
    ta.dispatchEvent(new Event('input', { bubbles: true }));
  }

  /** 当前选区（拿不到返回 null） */
  function selectedRange(ta) {
    if (ta.selectionStart == null || ta.selectionEnd == null) return null;
    if (ta.selectionEnd <= ta.selectionStart) return null;
    return { text: String(ta.value || '').slice(ta.selectionStart, ta.selectionEnd) };
  }

  /** 光标所在的那一段（以空行为界）。没有光标位置就取最后一段。 */
  function paragraphAtCursor(ta) {
    const s = String(ta.value || '');
    const pos = ta.selectionStart == null ? s.length : ta.selectionStart;
    const blocks = s.split(/\n{2,}/);
    let acc = 0;
    for (const b of blocks) {
      const end = acc + b.length;
      if (pos >= acc && pos <= end + 2) return b;
      acc = end + 2;
    }
    return blocks[blocks.length - 1] || '';
  }

  // 预览：走服务端渲染（和前台同一份 md.js，所见即所得）
    const pv = $('#btnPreview');
    if (pv) {
      pv.addEventListener('click', async () => {
        const modal = $('#previewModal');
        const body = $('#previewBody');
        body.innerHTML = '<p class="amuted">渲染中…</p>';
        modal.hidden = false;
        try {
          const res = await fetch('/admin-api/preview', {
            method: 'POST', headers: { 'content-type': 'application/json' },
            credentials: 'same-origin', body: JSON.stringify({ md: $('#fContent').value }),
          });
          const j = await res.json();
          body.innerHTML = j.ok ? j.html : '<p class="amuted">渲染失败：' + (j.err || '') + '</p>';
        } catch (err) { body.innerHTML = '<p class="amuted">渲染失败</p>'; }
      });
    }
    const pvClose = $('#previewClose');
    if (pvClose) pvClose.addEventListener('click', () => { $('#previewModal').hidden = true; });
    const pvModal = $('#previewModal');
    if (pvModal) pvModal.addEventListener('click', e => { if (e.target === pvModal) pvModal.hidden = true; });

    const fc = $('#fContent');
    const stat = $('#edStat');
    if (fc && stat) {
      const upd = () => { stat.textContent = fc.value.length.toLocaleString('zh-CN') + ' 字'; };
      fc.addEventListener('input', upd); upd();
    }

    /* ── P2-4 AI 建议（2026-12-12）───────────────────────────────────────
       ★★ 这一段的全部要点：**只有人点了「用这一段」，字才会进正文**。
         没有"全部采用"，没有"自动插入"，也没有"生成后自动保存"。
         多一个"全部采用"按钮，人就会闭眼点它 —— 那一刻逐句确认就没了。
       ★ 建议不进 textarea 之前是**纯 DOM**，刷新页面就没了，也不落库。
       ★ 失败只 toast + 把列表清空/保留原样，**草稿一个字节不动**：
         这条靠的是"建议走另一条通路"，不是靠 try/catch 兜住。 */
    const aiBtns = $('#aiBtns');
    if (aiBtns && fc) {
      const panel = $('#aiPanel');
      const list = $('#aiList');
      let cur = [];               // 当前这批建议（只在内存里）

      function paint() {
        if (!cur.length) { list.innerHTML = ''; panel.hidden = true; return; }
        list.innerHTML = '';
        cur.forEach((it, i) => {
          const box = document.createElement('div');
          box.className = 'ai-item';
          const p = document.createElement('p');
          p.className = 'ai-text';
          /* ★ 用 textContent 而不是 innerHTML：模型返回的东西一律当**纯文本**。
             innerHTML 会把 <img onerror=…> 执行掉 —— 而 AI 输出是外部内容，
             它是这页上唯一"由别人决定内容"的地方。 */
          p.textContent = it.text;
          const bar = document.createElement('div');
          bar.className = 'ai-bar';
          const use = document.createElement('button');
          use.type = 'button';
          use.className = 'abtn sm';
          use.textContent = '用这一段';
          const no = document.createElement('button');
          no.type = 'button';
          no.className = 'abtn ghost sm';
          no.textContent = '不要';
          bar.appendChild(use); bar.appendChild(no);
          box.appendChild(p); box.appendChild(bar);
          list.appendChild(box);

          use.addEventListener('click', () => {
            insertAtCursor(fc, it.text);
            cur.splice(i, 1);
            paint();
            fc.focus();
            toast('已加到正文，记得自己再读一遍');
          });
          no.addEventListener('click', () => {
            cur.splice(i, 1);
            paint();
          });
        });
        panel.hidden = false;
      }

      $('#aiClose').addEventListener('click', () => { cur = []; paint(); });

      aiBtns.addEventListener('click', async ev => {
        const b = ev.target.closest('[data-ai]');
        if (!b) return;
        const kind = b.getAttribute('data-ai');
        const text = String(fc.value || '');
        /* 润色：优先用**选中的**那一段（用户心里的"这一段"就是他选中的那段），
           没选中就用光标所在段。整篇送去润色既慢又不是他要的。 */
        let draft = text;
        if (kind === 'polish') {
          const sel = selectedRange(fc);
          draft = sel && sel.text.trim() ? sel.text : paragraphAtCursor(fc);
          if (String(draft).trim().length < 12) {
            toast('先选中要润色的那一段，或者把光标放到那一段里', 'err');
            return;
          }
        }
        const titleEl = $('#fTitle');
        b.disabled = true;
        const old = b.textContent;
        b.textContent = '想…';
        try {
          const j = await api('ai/suggest', {
            kind,
            title: titleEl ? titleEl.value : '',
            draft,
            n: 3,
          });
          cur = (j.items || []).slice();
          if (!cur.length) { toast('这次没给出可用的段落，再点一次试试', 'err'); paint(); return; }
          paint();
        } catch (err) {
          /* ★ 失败时说清"草稿没动" —— 这是用户此刻唯一想知道的事。
             只报"请求失败"会让他不敢继续写。 */
          toast(String(err && err.message || 'AI 没成功') + '（草稿没动）', 'err');
        } finally {
          b.disabled = false;
          b.textContent = old;
        }
      });
    }
  }

  /* ── 侧栏滚动位置记忆 ────────────────────────────────────
   *
   * 老吕 2026-11-25：「我操作论坛管理，左侧导航栏已经拉到合适的位置，
   * 右侧操作后，左侧又回到了顶部，我又要去拉左侧菜单。」
   *
   * 根因：左侧 `.amenu` 是**独立滚动容器**（height:100vh-bar、overflow-y:auto），
   * 而每次点菜单都是整页跳转 —— 浏览器只恢复"文档"的滚动位置，
   * 容器内部那个 scrollTop 不在它的记忆范围内，于是一律回到 0。
   *
   * 存哪：sessionStorage，不是 localStorage。
   *   同一个标签页里翻来翻去要记住（这是老吕的场景）；
   *   换一个标签页/明天再来，应该从顶部开始（他关心的是"这次在管什么"）。
   *
   * ★ 只在**菜单点击**和**滚动停下**时写，不监听每一次 scroll 事件：
   *   scroll 一秒能触发几十次，每次都写 storage 是白耗（而且同步 API 会卡主线程）。
   */
  const MENU_KEY = 'admin.menuScroll';

  function initMenuScroll() {
    const menu = $('.amenu');
    if (!menu) return;

    // 手机上的抽屉菜单是展开式（height:auto），没有内部滚动，不参与
    const restorable = () => getComputedStyle(menu).overflowY === 'auto';

    // 1. 恢复。先恢复再画，避免"先看到顶部再跳下去"的闪烁
    try {
      const v = Number(sessionStorage.getItem(MENU_KEY) || 0);
      if (v > 0 && restorable()) menu.scrollTop = v;
    } catch (e) { /* 隐私模式下 sessionStorage 会抛，无视 */ }

    // 2. 记录：滚动停下 150ms 后写一次
    let t = 0;
    menu.addEventListener('scroll', () => {
      clearTimeout(t);
      t = setTimeout(() => {
        try { sessionStorage.setItem(MENU_KEY, String(menu.scrollTop)); } catch (e) { /* 同上 */ }
      }, 150);
    }, { passive: true });

    // 3. 点菜单项时**立刻**写：跳转可能发生在 150ms 定时器之前，
    //    只靠 scroll 防抖会丢掉最后一次位置（点了之后马上 load 新页）。
    menu.addEventListener('click', (e) => {
      const a = e.target.closest && e.target.closest('a[href]');
      if (!a) return;
      try { sessionStorage.setItem(MENU_KEY, String(menu.scrollTop)); } catch (e) { /* 同上 */ }
    });
  }

  /* ── 普通表单的二次确认（不写内联 onclick）───────────────
   *
   * 后台的危险动作分两种：
   *   · 走 /admin-api 的（删文章、删图片）—— 各自有 confirm，已在各 init 里
   *   · 走传统 POST 表单的（删板块、删用户）—— 表单提交前需要同样一句确认
   *
   * 用 `data-confirm="要问的话"` 标记，这里统一接管。
   * 为什么不用 onclick="return confirm(...)"：那要求把用户输入（板块名）
   * 塞进 HTML 属性里，引号和尖括号都要转义两层，很容易漏成 XSS 口子。
   * 属性值是纯文本，交给这里处理，模板里只有 esc() 一层。
   */
  function initConfirmForms() {
    document.addEventListener('submit', (e) => {
      const f = e.target;
      if (!f || !f.dataset || !f.dataset.confirm) return;
      if (!window.confirm(f.dataset.confirm)) e.preventDefault();
    });
  }


  /* ── 发布（2026-12-01）─────────────────────────────────────────────
     后台点按钮 → 这里发一条 /admin-api/release 请求 →
     blogsrv 再转发给独立的发布服务（127.0.0.1:3499）。
     ★ 浏览器永远拿不到执行 shell 的能力：它能选的只有 action / module / only，
       三个都受白名单限制，且真正执行的那个进程没有 shell。
     ★ 只推单站（2026-12-01 老吕定）：全量推会一次改 11 个点，
       出问题难定位；要全量走命令行。
     ★ 回滚的"上一版是哪个"由备份目录里的 .bak-meta.json 回答：
       面板上写清「.bak-xxx / v几 / 谁推的 / 什么时候」，不让人猜。 */
  function initRelease() {
    const out = document.getElementById('relOut');
    const modSel = document.getElementById('relModule');
    const tarSel = document.getElementById('relTarget');
    const infoBox = document.getElementById('relInfo');
    const btnPanel = document.getElementById('relPanel');
    const btnStatus = document.getElementById('relStatus');
    const btnCheck = document.getElementById('relCheck');
    const btnPush = document.getElementById('relPush');
    const btnHist = document.getElementById('relHistory');
    const histBox = document.getElementById('relHist');
    if (!out || !btnStatus) return;

    const bus = [btnPanel, btnStatus, btnCheck, btnPush, btnHist].filter(Boolean);
    let META = null;
    const lock = (v) => bus.forEach(b => { b.disabled = v; });
    const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g,
      c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const t16 = (s) => String(s || '').replace('T', ' ').slice(0, 16);
    /* 备份目录名是 12 位 UTC 时间戳（202611301727）→ 本地时间；
       老备份没有 .bak-meta.json，只能靠它说"这是什么时候的"。 */
    const stampTime = (s) => {
      const m = /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})$/.exec(String(s || '').replace(/^pre-/, ''));
      if (!m) return '';
      const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]));
      const p = (n) => String(n).padStart(2, '0');
      return `${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
    };

    function show(text, isErr) {
      out.style.display = 'block';
      out.textContent = text;
      out.style.color = isErr ? 'var(--err, #b3261e)' : '';
    }

    /* 所有发布请求都走这里：失败提示必须带原因，不能只说"失败了" */
    async function send(payload) {
      const res = await fetch('/admin-api/release', {
        method: 'POST', headers: { 'content-type': 'application/json' },
        credentials: 'same-origin', body: JSON.stringify(payload),
      });
      const j = await res.json().catch(() => null);
      if (!j) throw new Error('返回格式不对（HTTP ' + res.status + '）');
      if (!j.ok && j.err) {
        const e = new Error(j.err + (j.targets ? '\n可选部署点：' + j.targets.join(', ') : '')
          + (j.modules ? '\n可选模块：' + j.modules.join(', ') : ''));
        e.targets = j.targets; e.modules = j.modules;
        throw e;
      }
      if (!j.ok) {
        /* 命令跑了但退出码非 0：把输出也带上，否则看不出错在哪一步 */
        const e = new Error('命令失败（' + (j.args || []).join(' ') + '）\n' + (j.out || '') + (j.err ? '\n[stderr]\n' + j.err : ''));
        throw e;
      }
      return j;
    }

    /* ── 面板：当前版本 + 可用备份 ── */
    function renderInfo(d) {
      if (!d || !d.targets || !d.targets.length) { infoBox.hidden = true; return; }
      const t = d.targets[0];
      const inst = t.installed || {};
      const cur = Object.keys(inst).length
        ? Object.entries(inst).map(([k, v]) => {
          const m = (d.modules || {})[k];
          const latest = m ? m.version : null;
          const behind = latest !== null && latest !== v;
          return `<b>${esc(k)}</b> v${esc(v)}`
            + (behind ? ` <span style="color:var(--warn, #9a6a00)">（真源已 v${esc(latest)}，落后）</span>` : '');
        }).join('、')
        : '<span class="amuted">未记录</span>';

      const baks = t.baks || [];
      const baksHtml = baks.length ? baks.map((b) => {
        /* ★ "上一版是哪个"必须写在脸上（2026-12-01）：老备份没有 meta，
           至少用目录名里的时间说清楚它是什么时候的 */
        const hasMeta = b.version !== null && b.version !== undefined;
        const ver = hasMeta ? ('v' + b.version + (b.module ? ' · ' + b.module : '')) : '版本未记录';
        const who = hasMeta
          ? (b.by ? esc(b.by) : '未记录谁推的') + (b.at ? ' · ' + esc(t16(b.at)) : '')
          : '旧备份 · ' + esc(stampTime(b.stamp) || '?') + ' 生成（早于流水功能）';
        return `<li class="arel-bak">
          <span class="arel-bak-n"><code>${esc(b.dir)}</code></span>
          <span class="arel-bak-v">${esc(ver)}</span>
          <span class="arel-bak-w amuted">${who}</span>
          <button class="abtn abtn-sm" data-rollback="${esc(b.stamp)}">回到这一版</button>
        </li>`;
      }).join('') : '<li class="amuted asmall">还没有备份（第一次推送后才有）</li>';

      infoBox.hidden = false;
      infoBox.innerHTML = `<div class="arel-now">
        <div><b>${esc(t.label)}</b> <span class="amuted">${esc(t.dir)} · ${esc(t.host || '')}</span></div>
        <div style="margin-top:6px">当前装的：${cur}
          ${t.at ? `<span class="amuted asmall">（记录于 ${esc(t16(t.at))}）</span>` : ''}</div>
      </div>
      <div class="arel-baks">
        <div class="amuted asmall" style="margin:0 0 6px">
          可回滚的备份（新→旧）：
          <b>回滚前会先把当前状态另存一份</b>，所以回滚本身也能再回滚。
        </div>
        <ul class="arel-bak-list">${baksHtml}</ul>
      </div>`;
    }

    async function loadMeta() {
      const j = await send({ action: 'info', meta: true });
      const d = j.data || {};
      META = d;
      const cur = modSel.value, curT = tarSel.value;
      modSel.innerHTML = '<option value="">— 模块 —</option>'
        + Object.entries(d.modules || {}).map(([k, m]) =>
          `<option value="${esc(k)}">${esc(k)} · ${esc(m.name || '')} v${esc(m.version)}</option>`).join('');
      tarSel.innerHTML = '<option value="">— 部署点 —</option>'
        + (d.targets || []).map(t =>
          `<option value="${esc(t.key)}">${esc(t.label)}${(t.modules || []).length ? '（' + esc((t.modules || []).join(',')) + '）' : ''}</option>`).join('');
      if (cur) modSel.value = cur;
      if (curT) tarSel.value = curT;
      syncPush();
    }

    /* 选部署点就把它装的模块带出来 —— 一个站基本只装一个模块，
       让人再选一次模块纯属多余（选错了推错模块更糟） */
    function pickModuleOf(key) {
      const t = ((META || {}).targets || []).find(x => x.key === key);
      const ms = (t && t.modules) || [];
      if (ms.length === 1 && modSel.value !== ms[0]) modSel.value = ms[0];
    }

    function syncPush() {
      btnPush.disabled = !(modSel.value && tarSel.value);
    }

    async function loadPanel() {
      const only = tarSel.value;
      if (!only) { infoBox.hidden = true; show('先选一个部署点（只会查这一个站，几秒钟）'); return; }
      lock(true);
      show('正在读 ' + only + ' 的版本与备份…');
      try {
        const j = await send({ action: 'info', only });
        out.style.display = 'none';
        renderInfo(j.data);
      } catch (e) { show('✗ ' + e.message, true); }
      finally { lock(false); syncPush(); }
    }

    /* ── 推送：只推选中的那一个站，二次确认写明版本和目标 ── */
    async function doPush() {
      const m = modSel.value, t = tarSel.value;
      if (!m || !t) return;
      const mod = (modSel.selectedOptions[0] || {}).textContent || m;
      const tLabel = ((META || {}).targets || []).reduce((a, x) => (x.key === t ? x.label : a), t);
      if (!window.confirm('确定把 ' + mod + ' 推到 ' + tLabel + ' 吗？\n\n'
        + '会覆盖该站代码并重启服务。推送前会自动备份，推错了可以回到上一版。')) return;
      lock(true);
      show('推行中…（要校验上百个文件、打包、重启、探活，一两分钟）');
      try {
        const j = await send({ action: 'push', module: m, only: t });
        /* ★ 先刷新面板，再把结果写上去（2026-12-01）：反过来的话
           loadPanel 的"正在读…"会把刚出的推送结果盖掉，等于什么都没显示 */
        await loadPanel();
        show('✓ ' + (j.args || []).join(' ') + '  （' + Math.round((j.ms || 0) / 1000) + 's）\n\n' + (j.out || ''), false);
      } catch (e) { show('✗ ' + e.message, true); }
      finally { lock(false); syncPush(); }
    }

    /* ── 回滚：按钮上写清回到哪一版，确认框里再重复一遍 ── */
    async function doRollback(stamp) {
      const t = tarSel.value;
      if (!t || !stamp) return;
      const li = infoBox.querySelector('[data-rollback="' + stamp + '"]');
      const line = li ? li.parentElement.textContent.replace(/\s+/g, ' ').trim()
        .replace(/ ?回到这一版 ?$/, '') : ('.bak-' + stamp);
      const tLabel = ((META || {}).targets || []).reduce((a, x) => (x.key === t ? x.label : a), t);
      if (!window.confirm('把 ' + tLabel + ' 回滚到这一版？\n\n' + line + '\n\n'
        + '回滚会重启服务；当前状态会先另存一份备份，回滚错了可以再回滚回来。')) return;
      lock(true);
      show('回滚中…（换代码 + 重启 + 探活，一分钟内）');
      try {
        const j = await send({ action: 'rollback', only: t, from: stamp });
        await loadPanel();
        show('✓ ' + (j.args || []).join(' ') + '  （' + Math.round((j.ms || 0) / 1000) + 's）\n\n' + (j.out || ''), false);
      } catch (e) { show('✗ ' + e.message, true); }
      finally { lock(false); syncPush(); }
    }

    /* ── 发布流水 ── */
    async function doHistory() {
      lock(true);
      histBox.innerHTML = '<p class="amuted asmall" style="margin:0">读取中…</p>';
      try {
        const j = await send({ action: 'history', limit: 30 });
        const rows = j.data || [];
        if (!rows.length) { histBox.innerHTML = '<p class="amuted asmall" style="margin:0">还没有流水（第一次推送之后才有）。</p>'; return; }
        histBox.innerHTML = `<div class="atable-wrap"><table class="atable">
          <thead><tr><th>时间</th><th>谁</th><th>动作</th><th>模块</th><th>部署点</th><th>结果</th></tr></thead>
          <tbody>${rows.map(h => {
    const items = h.items || [];
    const isRb = h.action === 'rollback';
    return items.length ? items.map(i => `<tr>
      <td class="anowrap amuted asmall">${esc(t16(h.at))}</td>
      <td>${esc(h.by || '')}</td>
      <td><code class="asmall">${esc(h.action || '')}</code></td>
      <td class="asmall">${esc(i.module || (h.modules || []).join(' '))}${!isRb && i.version != null ? ' v' + esc(i.version) : ''}</td>
      <td class="asmall">${esc(i.target)}${isRb
        ? (i.version != null ? `<span class="amuted"> → v${esc(i.version)}</span>` : '')
        : (i.from != null && i.from !== i.version ? `<span class="amuted">（原 v${esc(i.from)}）</span>` : '')}</td>
      <td class="asmall">${i.ok ? '<span style="color:var(--ok, #1a7f4b)">成功</span>' : '<span style="color:var(--err, #b3261e)">失败</span>'}
        ${i.bak ? `<span class="amuted"> · ${esc(i.bak)}</span>` : ''}</td>
    </tr>`).join('') : `<tr><td class="anowrap amuted asmall">${esc(t16(h.at))}</td><td>${esc(h.by || '')}</td>
      <td><code class="asmall">${esc(h.action || '')}</code></td><td class="asmall">${esc((h.modules || []).join(' '))}</td>
      <td>—</td><td class="asmall">—</td></tr>`;
  }).join('')}</tbody></table></div>`;
      } catch (e) { histBox.innerHTML = `<p class="asmall" style="margin:0;color:var(--err, #b3261e)">✗ ${esc(e.message)}</p>`; }
      finally { lock(false); syncPush(); }
    }

    async function doStatus() {
      lock(true);
      show('读取各站版本…（要挨个连服务器，十几秒）');
      try {
        const j = await send({ action: 'status' });
        show('✓ ' + Math.round((j.ms || 0) / 1000) + 's\n\n' + (j.out || ''), false);
      } catch (e) { show('✗ ' + e.message, true); }
      finally { lock(false); syncPush(); }
    }

    async function doCheck() {
      lock(true);
      show('只做语法校验…');
      try {
        const j = await send({ action: 'check' });
        show('✓ ' + Math.round((j.ms || 0) / 1000) + 's\n\n' + (j.out || ''), false);
      } catch (e) { show('✗ ' + e.message, true); }
      finally { lock(false); syncPush(); }
    }

    modSel.addEventListener('change', syncPush);
    tarSel.addEventListener('change', () => { pickModuleOf(tarSel.value); syncPush(); loadPanel(); });
    btnPanel.addEventListener('click', loadPanel);
    btnStatus.addEventListener('click', doStatus);
    btnCheck.addEventListener('click', doCheck);
    btnPush.addEventListener('click', doPush);
    btnHist.addEventListener('click', doHistory);
    infoBox.addEventListener('click', (e) => {
      const b = e.target.closest('[data-rollback]');
      if (b) doRollback(b.dataset.rollback);
    });

    /* 进页面只填下拉（--meta 不探站，秒回）；要看版本得自己点 */
    loadMeta().catch(e => show('✗ 发布服务不可用：' + e.message, true));
  }

  /* ── 设置页的图片上传（2026-12-02）───────────────────────────────────
   *
   * 老吕：「用户要在后台添加网站内容，要方便快速。」——原来「封面图」是一个
   * 要粘 /uploads/… 地址的文本框，等于要求客户先去媒体库上传、复制地址、再回来粘。
   * 这对我们自己不算事，对客户就是"不会用"。
   *
   * 现在每个图片字段右边一个「上传图片」按钮：选图 → 转 webp → 上传 → 回填地址
   * + 即时预览。地址框仍然可编辑（老图直接粘地址也还行）。
   *
   * ★ 用事件委托，因为设置页有 6 张表单、字段是服务端生成的，数量不固定。
   * ★ 复用媒体库那套 window.MSImage.toWebp，不另写压图逻辑。
   */
  function initFieldUpload() {
    document.addEventListener('click', async (e) => {
      const btn = e.target && e.target.closest ? e.target.closest('[data-upload-for]') : null;
      if (!btn) return;
      const input = document.getElementById(btn.dataset.uploadFor);
      if (!input) return;
      const prev = document.getElementById('pv_' + btn.dataset.uploadFor);
      /* data-upload-any=1：下载中心那种附件（pdf/zip/office），不压图、不预览 */
      const any = btn.dataset.uploadAny === '1';
      const file = await new Promise(resolve => {
        const pick = document.createElement('input');
        pick.type = 'file';
        pick.accept = any
          ? '.pdf,.zip,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.txt,.csv'
          : 'image/*';
        pick.addEventListener('change', () => resolve(pick.files && pick.files[0]));
        pick.click();
      });
      if (!file) return;
      const old = btn.textContent;
      btn.disabled = true;
      btn.textContent = '上传中…';
      try {
        let blob = file;
        if (!any) {
          try { if (window.MSImage && window.MSImage.toWebp) blob = await window.MSImage.toWebp(file); } catch (err) { blob = file; }
        }
        const res = await fetch('/admin-api/upload?name=' + encodeURIComponent(file.name || ''), {
          method: 'POST', body: blob, credentials: 'same-origin',
          headers: { 'content-type': 'application/octet-stream' },
        });
        const j = await res.json();
        if (!j.ok) throw new Error(j.err || '上传失败');
        input.value = j.url;
        if (prev && !j.doc) { prev.src = j.url; prev.hidden = false; }
        if (j.doc) {
          /* 附件：顺手把大小填进「文件大小」框，客户不用自己去查 */
          const sz = $('#fSize');
          if (sz && !sz.value.trim()) {
            const kb = (j.bytes || 0) / 1024;
            sz.value = kb >= 1024 ? (kb / 1024).toFixed(1) + ' MB' : Math.max(1, Math.round(kb)) + ' KB';
          }
          toast('已上传附件（' + Math.round((j.bytes || 0) / 1024) + ' KB）');
        } else {
          toast('已上传（' + Math.round((j.bytes || 0) / 1024) + ' KB）');
        }
      } catch (err) {
        toast(err.message, 'err');
      } finally {
        btn.disabled = false;
        btn.textContent = old;
      }
    });
  }

  // ── 启动 ──────────────────────────────────────────────
  function boot() {
    initConfirmForms();
    initMenuScroll();
    initBurger();
    initList();
    initMeta();
    initMedia();
    initAppearance();
    initComments();
    initStats();
    initLinks();
    initSettings();
    initFieldUpload();
    initEditor();
    initRelease();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();

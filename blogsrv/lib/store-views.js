'use strict';
/* ============================================================================
   茶客 · 门店前台预约页（2026-12-07）
   ----------------------------------------------------------------------------
   老吕：「找真实的茶楼等，按照他们的网站流程一步一步做完，但要比他们的更好用。」

   真实茶楼网站的预约页通常只有一张"姓名 + 电话 + 时间"的表，客人填完不知道
   到底订上没订上，店家还得打电话回去问"您几位、要包间还是散台"。
   这一版的差别就三处，都是"少一次电话"：

     ① **当场看得见空位**：先看这天的台位，哪些时段已经被订了一目了然
     ② **当场校验冲突**：时段被占了，就在原地说"「竹」14:00–16:00 被订了"，
        而不是收下表单再打电话说"不好意思没位置"
     ③ **客人说的话店家能读到**：备注（要安静的位置 / 带小孩）直接进行程表

   ★★ 样式**完全自给**，不借主题的 c-* 类（2026-12-07 查出来的坑）：
     `.c-wrap` `.c-sec` `.c-fld` `.c-btn` **只有 themes/corp 定义**，
     另外四套主题（sujian / huojia / yeshan / zhusha）根本没有这些类 ——
     直接照抄 defContactPage 的骨架，换上主题就是一张没有边距、没有表单样式的裸页。
     这和 lib/shop-views.js 里结账页"不走主题"是同一个判断：
     **收单的页面应该只有一个样子** —— 清楚、少干扰、不容易填错。
     所以这里全用 bk- 前缀自己定义，只借 tokens 里的变量（五个主题共用）。

   ★ 纯 SSR：没有 JS 也能预约。选日期是 GET 回本页（?date=），
     提交是 POST 303 回本页带 sent=1。
     ★ 为什么不用 fetch + JSON：门店的客人常在手机上、地铁里、
       JS 被拦的环境下打开，而"预约"是这站唯一真正要成交的动作。
       一个被拦了 JS 就失效的预约表，等于没有预约表。
   ========================================================================== */

const S = require('./store');
const V = require('./corp-views');
const { esc } = require('./md');

const CSS = `
.bk-sec{padding:clamp(34px,5vw,58px) var(--pad,20px) clamp(46px,6vw,72px)}
.bk-wrap{max-width:var(--wrap,1100px);margin:0 auto}
.bk-h1{margin:0 0 10px;font-size:clamp(25px,3.4vw,33px);line-height:1.3;font-weight:700;color:var(--ink,#14181d);letter-spacing:-.01em}
.bk-h1 small{display:block;font-size:12px;font-weight:400;letter-spacing:.14em;text-transform:uppercase;color:var(--ink-4,#9aa2ad);margin:0 0 6px}
.bk-lead{max-width:42em;font-size:16px;line-height:1.9;color:var(--ink-2,#4b5563);margin:0 0 clamp(22px,3vw,32px)}

/* 空位卡 */
.bk-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(212px,1fr));gap:12px;margin:0 0 clamp(24px,3vw,32px)}
.bk-tb{border:1px solid var(--line,#e3e6eb);border-radius:10px;padding:14px 16px;background:var(--panel,#fff)}
.bk-tb.on{border-color:var(--brand,#2f6fdc);box-shadow:0 0 0 1px var(--brand,#2f6fdc) inset}
.bk-tb-n{font-weight:700;font-size:15px;margin:0 0 5px;color:var(--ink,#14181d);
  display:flex;gap:8px;align-items:center;flex-wrap:wrap;line-height:1.4}
.bk-tb-n em{font-style:normal;font-size:11.5px;font-weight:400;color:var(--ink-3,#8b939e);
  border:1px solid var(--line,#e3e6eb);border-radius:20px;padding:1px 7px;white-space:nowrap}
.bk-tb-m{font-size:13px;color:var(--ink-2,#4b5563);line-height:1.75;margin:0}
.bk-tb-busy{color:#a33;font-size:13px;margin:4px 0 0;line-height:1.6}
.bk-tb-free{color:#2a7a4b;font-size:13px;margin:4px 0 0}

/* 表单 */
.bk-form{margin:0;border:1px solid var(--line,#e3e6eb);border-radius:12px;
  padding:clamp(18px,2.6vw,26px);background:var(--panel,#fff)}
.bk-form-h{margin:0 0 16px;font-size:15px;font-weight:700;color:var(--ink,#14181d)}
.bk-row{display:grid;grid-template-columns:1fr 1fr;gap:14px;margin:0 0 14px}
.bk-fld{display:flex;flex-direction:column;gap:7px;min-width:0}
.bk-fld>label,.bk-fld>span{font-size:13.5px;color:var(--ink-3,#8b939e);line-height:1.4}
.bk-fld>label i{font-style:normal;color:#b4452e}
/* ★★ 表单控件字号必须 ≥16px（2026-12-07 实测 15px 改的）：
   iOS Safari 在 <input> 字号小于 16px 时，**一聚焦就自动放大整页**，
   客人回不到原来的位置，还以为点错了。这是移动端表单最常见的坑，
   而且桌面浏览器完全看不出来（量测要按 390 视口跑才抓得到）。 */
.bk-fld input,.bk-fld select,.bk-fld textarea{
  width:100%;box-sizing:border-box;padding:11px 12px;font-size:16px;font-family:inherit;
  color:var(--ink,#14181d);background:#fff;
  border:1px solid var(--line-2,#d6dae2);border-radius:8px;line-height:1.5;
  transition:border-color .15s,box-shadow .15s}
.bk-fld textarea{min-height:76px;resize:vertical;line-height:1.7}
.bk-fld input:focus,.bk-fld select:focus,.bk-fld textarea:focus{
  outline:none;border-color:var(--brand,#2f6fdc);box-shadow:0 0 0 3px var(--brand-dim,rgba(47,111,220,.12))}
.bk-fld input::placeholder,.bk-fld textarea::placeholder{color:var(--ink-4,#9aa2ad)}

.bk-btn{display:inline-flex;align-items:center;justify-content:center;gap:7px;
  padding:12px 26px;font-size:15.5px;font-weight:700;font-family:inherit;
  border:1px solid transparent;border-radius:8px;cursor:pointer;text-decoration:none;
  background:var(--brand-ink,#1f4f8f);color:#fff;line-height:1.3}
.bk-btn:hover{background:var(--brand-deep,#18406f);color:#fff;text-decoration:none}
.bk-btn-g{background:transparent;color:var(--brand-ink,#1f4f8f);border-color:var(--brand-line,#c7d6ea)}
.bk-btn-g:hover{background:var(--brand-dim,rgba(47,111,220,.08));color:var(--brand-ink,#1f4f8f)}
.bk-acts{margin:20px 0 0;display:flex;gap:12px;align-items:center;flex-wrap:wrap}
.bk-note{font-size:13px;color:var(--ink-3,#8b939e);line-height:1.85;margin:16px 0 0}

/* 提示条 */
.bk-ok,.bk-err{margin:0 0 22px;padding:14px 16px;border-radius:8px;line-height:1.85;font-size:14.5px}
.bk-ok{background:rgba(42,122,75,.08);border:1px solid rgba(42,122,75,.24);color:#1f5f39}
.bk-err{background:rgba(170,40,40,.07);border:1px solid rgba(170,40,40,.22);color:#8d2020}

@media (max-width:640px){
  .bk-row{grid-template-columns:1fr}
  .bk-btn{width:100%}
  .bk-acts .bk-btn{width:100%}
}
`;

/** 这天的已占时段（booked / seated 才占位，已走的不算） */
function busyOf(list) {
  return (list || []).filter(b => {
    const s = String(b.status);
    return s === 'booked' || s === 'seated';
  });
}

function bookingPage(ctx, q) {
  const en = String((ctx && ctx.lang) || 'zh') === 'en';
  const day = String((q && q.get('date')) || '') || S.bjToday();
  const sent = String((q && q.get('sent')) || '') === '1';
  const err = String((q && q.get('err')) || '');
  const want = String((q && q.get('table')) || '');

  let board = [];
  let bk = [];
  try { board = S.tableBoard(day); } catch (e) { board = []; }
  try { bk = S.bookingsOf(day); } catch (e) { bk = []; }
  /* ★★★ 前台**绝不**自动播种（2026-12-07 抓出来的）。
     原来这里有一句 `if (!board.length) S.seedIfEmpty()`，意思是"店里还没台位就先播一套样板"。
     它造成两个后果，都是真事：
       ① 一个纯品牌站（茶农/茶厂，本来就不做堂饮）只要有人手输 /booking，
          库里就凭空多出 5 张桌子和 8 个茶品 —— **客人访问改变了店里的数据**，
          这是最不该发生的一类副作用；
       ② 样板按"当前租户"播，而脚本/无请求上下文的调用里租户会退回 1，
          我在做离线量测时就往主站（blog_id=1）播了一整套。
     正确的位置是后台那个「装一套样板台位和茶单」按钮（server.js 的 op=seed）：
     **由店主主动点，不替客户做决定**。前台没台位就老老实实说"还没开通预约"。 */
  const noTables = !board.length;

  /* ★★ 「正在使用」只对**今天**成立（2026-12-07 实测抓出来的）：
     tableBoard() 里的 t.order 是 openOrderOf(t.id)，**不带日期** ——
     台位上今天有一张没结的台单，明天的卡片也会写「正在使用」。
     客人查明天的位子，看到「正在使用」只会以为系统坏了。
     明天的占用只由当天预约决定，这就是 isToday 的由来。 */
  const isToday = day === S.bjToday();
  const cards = board.map(t => {
    const busy = busyOf(t.bookings);
    const live = isToday && !!t.order;
    return `<div class="bk-tb${String(want) === String(t.id) ? ' on' : ''}">
  <p class="bk-tb-n">${esc(t.name)}<em>${Number(t.seats)} 位${t.kind === 'room' ? ' · 包间' : ''}</em></p>
  <p class="bk-tb-m">${t.kind === 'room'
      ? esc(S.yuan(t.price_fen)) + ' 元/小时 · 起订 ' + Number(t.min_hours) + ' 小时'
        + (Number(t.min_fen) > 0 ? ' · 最低消费 ' + esc(S.yuan(t.min_fen)) + ' 元' : '')
      : '散台 · 按茶单点'}</p>
  ${live ? '<p class="bk-tb-busy">正在使用</p>'
      : busy.length
        ? '<p class="bk-tb-busy">已订：' + busy.map(b => esc(b.start + '–' + b.end)).join('、') + '</p>'
        : '<p class="bk-tb-free">这天全天空着</p>'}
</div>`;
  }).join('');

  const opts = board.map(t => {
    const busy = busyOf(t.bookings);
    const tag = busy.length ? '（已订 ' + busy.map(b => b.start + '–' + b.end).join('、') + '）' : '';
    return `<option value="${Number(t.id)}"${String(want) === String(t.id) ? ' selected' : ''}>${esc(t.name)} · ${Number(t.seats)} 位${tag}</option>`;
  }).join('');

  /* 没台位 → 一张解释页。★ 不渲染空表单：一个"提交了必然失败"的表单
     比没有表单更糟 —— 客人填完手机号才被告知没订上。 */
  if (noTables) {
    const brand0 = (function () { try { return require('./corp').brand() || ''; } catch (e) { return ''; } })();
    return {
      title: (en ? 'Book a table' : '订个位置') + (brand0 ? ' · ' + brand0 : ''),
      desc: '在线预约台位与包间。',
      body: V.head({ ...ctx, active: 'booking' })
        + '<main><section class="bk-sec"><div class="bk-wrap">'
        + '<h1 class="bk-h1"><small>Reserve</small>' + (en ? 'Book a table' : '订个位置') + '</h1>'
        + '<p class="bk-lead">' + (en
          ? 'Online booking is not open yet — please call us.'
          : '这家店还没有开通在线预约，先打个电话给我们吧。') + '</p>'
        + '<p class="bk-note">' + (en
          ? 'If you are the owner: add your tables in Admin → Shop → Tables, and this page starts working.'
          : '如果你是店里的管理员：进后台「门店 → 台位建档」把桌子录进去，这个页面立刻就能用。') + '</p>'
        + '</div></section></main>' + V.foot(ctx) + V.serviceFab(ctx),
      bare: true, noSide: true, pageType: 'corp-booking',
      extraCss: CSS,
    };
  }

  const inner = `<section class="bk-sec">
  <div class="bk-wrap">
    <h1 class="bk-h1"><small>Reserve</small>${en ? 'Book a table' : '订个位置'}</h1>
    <p class="bk-lead">${en
      ? 'Pick a day and party size, see which tables are still free, leave a phone number. You get a confirmation right here — no callback needed.'
      : '选日子和人数，看一眼哪张台还空着，填个电话就行。提交后当场显示已经订上，我们不再打电话回头确认。'}</p>

    ${sent ? `<div class="bk-ok"><b>订上了。</b>${esc(day)} ${esc(String((q && q.get('tname')) || ''))} 的位置已经记下，到店报手机号就行。要改时间就打我们电话。</div>` : ''}
    ${err ? `<div class="bk-err"><b>没订上：</b>${esc(err)}</div>` : ''}

    <form method="get" action="/booking" class="bk-row" style="align-items:end;margin-bottom:22px">
      <div class="bk-fld" style="max-width:220px">
        <label for="bk-day">看哪一天</label>
        <input id="bk-day" type="date" name="date" value="${esc(day)}">
      </div>
      <div class="bk-fld" style="max-width:150px;justify-content:flex-end">
        <button type="submit" class="bk-btn bk-btn-g">看空位</button>
      </div>
    </form>

    <div class="bk-grid">${cards || '<p class="bk-tb-m">还没有台位，直接打电话订吧。</p>'}</div>

    <form method="post" action="/booking" class="bk-form">
      <p class="bk-form-h">填一下，我们就给你留着</p>
      <input type="hidden" name="date" value="${esc(day)}">
      <div class="bk-row">
        <div class="bk-fld"><label for="bk-t">选台位 <i>*</i></label>
          <select id="bk-t" name="table_id" required>
            ${opts || '<option value="">这站还没设台位</option>'}
          </select></div>
        <div class="bk-fld"><label for="bk-p">几位 <i>*</i></label>
          <input id="bk-p" type="number" name="people" min="1" max="40" value="2" required></div>
      </div>
      <div class="bk-row">
        <div class="bk-fld"><label for="bk-s">从几点 <i>*</i></label>
          <input id="bk-s" type="time" name="start" value="14:00" required></div>
        <div class="bk-fld"><label for="bk-e">到几点 <i>*</i></label>
          <input id="bk-e" type="time" name="end" value="16:00" required></div>
      </div>
      <div class="bk-row">
        <div class="bk-fld"><label for="bk-n">怎么称呼 <i>*</i></label>
          <input id="bk-n" type="text" name="name" placeholder="王先生" required></div>
        <div class="bk-fld"><label for="bk-ph">手机 <i>*</i></label>
          <input id="bk-ph" type="tel" name="phone" placeholder="13800000000" required></div>
      </div>
      <div class="bk-fld"><label for="bk-note">还有什么要说</label>
        <textarea id="bk-note" name="note" rows="2"
          placeholder="要安静的位置 / 带小孩 / 自带茶 / 需要茶点"></textarea></div>
      <div class="bk-acts">
        <button type="submit" class="bk-btn">${en ? 'Reserve' : '就订这个'}</button>
        <span class="bk-note" style="margin:0">不用注册、不用付定金，到店报手机号。</span>
      </div>
    </form>

    <p class="bk-note">包间按小时计费，起订时长写在上面；散台按茶单点。
      订了来不了，打个电话说一声，我们把位置留给别人。</p>
  </div>
</section>`;

  let brand = '';
  try { brand = require('./corp').brand() || ''; } catch (e) { brand = ''; }

  return {
    title: (en ? 'Book a table' : '订个位置') + (brand ? ' · ' + brand : ''),
    desc: '在线预约台位与包间，当场看得见空位。',
    body: V.head({ ...ctx, active: 'booking' }) + '<main>' + inner + '</main>' + V.foot(ctx) + V.serviceFab(ctx),
    bare: true, noSide: true, pageType: 'corp-booking',
    extraCss: CSS,
  };
}

/**
 * 处理提交。返回 { redirect } —— **不抛异常**：
 * 预约是给客人填的表，失败必须能说清"被谁订了、几点到几点"。
 */
function submit(body) {
  const b = body || {};
  const day = String(b.date || '').trim() || S.bjToday();
  const r = S.bookingSave({
    date: day, start: b.start, end: b.end, table_id: b.table_id,
    name: b.name, phone: b.phone, people: b.people,
    source: 'web', note: b.note,
  });
  const base = '/booking?date=' + encodeURIComponent(day);
  if (!r.ok) return { redirect: base + '&err=' + encodeURIComponent(r.err || '没订上，换个时段试试') };
  /* 成功时把台位名带回去，让提示里能说"二楼「竹」的位置已经记下" */
  let tname = '';
  try { tname = String((S.tableById(b.table_id) || {}).name || ''); } catch (e) { tname = ''; }
  return {
    redirect: base + '&sent=1&table=' + encodeURIComponent(String(b.table_id || ''))
      + '&tname=' + encodeURIComponent(tname),
  };
}

module.exports = { bookingPage, submit, CSS };

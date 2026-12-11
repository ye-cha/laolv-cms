'use strict';
/* ============================================================================
   茶客 · 门店后台（茶馆 / 茶楼 / 茶会所）（2026-12-07）
   ----------------------------------------------------------------------------
   六个页签，照着门店一天的动线排，不按"数据库表"排：

     概览（台位看板）→ 预约 → 台单 → 台位 → 茶单 → 会员 → 日报

   ★ 为什么"概览"是台位看板而不是数字大屏：
     茶楼前台早上八点开门，第一件要做的事是"看哪张台空着"，
     不是"看上个月卖了多少"。统计放最后一页（日报），
     **开门第一个屏幕必须是能直接干活的东西**。

   ★ 门店没有"删除"这个概念，只有"作废"：删掉一张台单等于钱不见了。
     所以台单只能 void（撤销），不能 DELETE；茶单可以删（明细存了快照）。

   ★ 所有写操作走 `/admin/shop/do`，一个端点 + op 分发 ——
     六个页面各写一个 POST 端点，权限校验与 sameOrigin 就有六处，
     迟早漏一处（那种漏是**静默**的）。
   ========================================================================== */

const S = require('./store');
const { esc } = require('./md');

const yuan = S.yuan;
const money = (f) => '<b>' + yuan(f) + '</b> <span class="amuted" style="font-weight:400">元</span>';

const PAY_NAME = { cash: '现金', wx: '微信', alipay: '支付宝', stored: '储值卡', free: '免单' };

/* 状态 → 中文 + atag 样式名 */
const BK_ST = {
  booked: ['已约', 'pick'],
  seated: ['在店', 'publish'],
  done: ['已走', 'draft'],
  cancel: ['已取消', 'draft'],
  noshow: ['未到', 'danger'],
};

function fmtDate(d) {
  const s = String(d || '');
  return s.length === 10 ? s.slice(5).replace('-', ' 月 ') + ' 日' : s;
}

/* ── 概览：台位看板 ─────────────────────────────────────────────────────── */
function boardPage(ctx, date) {
  const dt = date || S.bjToday();
  const board = S.tableBoard(dt);
  const bks = S.bookingsOf(dt);
  const rep = S.dailyReport(dt);

  const cards = board.map(t => {
    const od = t.order;
    const live = !!od;
    /* 台位状态三档，**每档都写文字**，不只靠颜色 ——
       色盲的服务员看到两块颜色差不多的卡片会开错台。 */
    const st = live ? '在用' : (t.bookings.length ? '已预约' : '空闲');
    const stCls = live ? 'publish' : (t.bookings.length ? 'pick' : 'draft');
    const bk = t.bookings[0];
    const extra = live
      ? `<div class="amuted" style="font-size:12.5px;margin-top:4px">${esc(od.guest || '散客')}
           ${od.people ? '· ' + Number(od.people) + ' 位' : ''} · ${esc(String(od.opened_at || '').slice(11, 16))} 开台</div>
         <div style="margin-top:8px;font-size:13px">已点 ${money(od.total_fen)}</div>`
      : bk
        ? `<div class="amuted" style="font-size:12.5px;margin-top:4px">${esc(bk.start)}–${esc(bk.end)} · ${esc(bk.name)}
             · ${Number(bk.people)} 位</div>`
        : `<div class="amuted" style="font-size:12.5px;margin-top:4px">${Number(t.seats)} 个位${t.kind === 'room' ? ' · ' + yuan(t.price_fen) + ' 元/时' : ''}</div>`;

    const acts = live
      ? `<a class="abtn primary abtn-sm" href="/admin/shop/order?id=${Number(od.id)}">点单 / 结账</a>`
      : bk
        ? `<form method="post" action="/admin/shop/do" style="display:inline">
             <input type="hidden" name="op" value="seat"><input type="hidden" name="id" value="${Number(bk.id)}">
             <button class="abtn primary abtn-sm" type="submit">开台</button></form>
           <form method="post" action="/admin/shop/do" style="display:inline">
             <input type="hidden" name="op" value="walkin"><input type="hidden" name="table_id" value="${Number(t.id)}">
             <button class="abtn abtn-ghost abtn-sm" type="submit">散客开台</button></form>`
        : `<form method="post" action="/admin/shop/do" style="display:inline">
             <input type="hidden" name="op" value="walkin"><input type="hidden" name="table_id" value="${Number(t.id)}">
             <button class="abtn abtn-ghost abtn-sm" type="submit">开台</button></form>`;

    return `<div class="acard" style="margin:0">
  <div class="acard-h"><h2>${esc(t.name)}</h2><span class="atag ${stCls}">${st}</span></div>
  <div class="acard-b">
    <div class="amuted" style="font-size:12px">${esc(t.zone || '')}${t.kind === 'room' ? ' · 包间' : ' · 散台'}</div>
    ${extra}
    <div style="margin-top:12px;display:flex;gap:6px;flex-wrap:wrap">${acts}</div>
  </div>
</div>`;
  }).join('');

  const bkRows = bks.length ? bks.map(b => {
    const st = BK_ST[String(b.status)] || ['?', 'draft'];
    return `<tr>
  <td class="anowrap"><b>${esc(b.start)}–${esc(b.end)}</b></td>
  <td class="anowrap">${esc(b.table_name || '—')}</td>
  <td class="anowrap">${esc(b.name)}<div class="amuted" style="font-size:12px">${esc(b.phone)}</div></td>
  <td class="anowrap" style="font-size:12.5px">${Number(b.people)} 位${
      Number(b.deposit_fen) ? '<div class="amuted" style="font-size:12px">定金 ' + yuan(b.deposit_fen) + ' 元</div>' : ''}</td>
  <td class="anowrap"><span class="atag ${st[1]}">${st[0]}</span></td>
  <td class="anowrap aright" style="white-space:nowrap">
    ${String(b.status) === 'booked' ? `
    <form method="post" action="/admin/shop/do" style="display:inline"><input type="hidden" name="op" value="seat">
      <input type="hidden" name="id" value="${Number(b.id)}"><button class="abtn primary abtn-sm" type="submit">到店开台</button></form>
    <form method="post" action="/admin/shop/do" style="display:inline"><input type="hidden" name="op" value="bkst">
      <input type="hidden" name="id" value="${Number(b.id)}"><input type="hidden" name="st" value="cancel">
      <button class="abtn abtn-ghost abtn-sm" type="submit">取消</button></form>
    <form method="post" action="/admin/shop/do" style="display:inline"><input type="hidden" name="op" value="bkst">
      <input type="hidden" name="id" value="${Number(b.id)}"><input type="hidden" name="st" value="noshow">
      <button class="abtn abtn-ghost abtn-sm" type="submit">未到</button></form>` : ''}
  </td>
</tr>`;
  }).join('') : '';

  return {
    title: '门店',
    body: `
<div class="ahead">
  <h1 class="ah1">今天 · ${esc(fmtDate(dt))}</h1>
  <span class="amuted">${board.length} 个台位 · ${board.filter(t => t.order).length} 台在用 · ${bks.filter(b => String(b.status) === 'booked').length} 条待客</span>
</div>
<div class="anote" style="display:flex;gap:10px;flex-wrap:wrap;align-items:center">
  <form method="get" action="/admin/shop" style="display:flex;gap:8px;align-items:center;margin:0">
    <input type="date" name="date" value="${esc(dt)}" class="ainput" style="width:auto"
      onchange="this.form.submit()">
    <noscript><button class="abtn abtn-sm" type="submit">查看</button></noscript>
  </form>
  <span class="amuted" style="font-size:13px">换一天看历史台位与预约。</span>
</div>

<div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(238px,1fr));gap:12px;margin:0 0 22px">
${cards || '<div class="acard" style="margin:0"><div class="acard-b"><p class="amuted" style="margin:0">还没有台位。<a href="/admin/shop/tables">先去建档 →</a></p></div></div>'}
</div>

${bks.length ? `<section class="acard">
  <div class="acard-h"><h2>这天的预约</h2><span class="amuted">按开始时间排</span></div>
  <div class="acard-b" style="padding:0;overflow-x:auto">
    <table class="atable">
      <thead><tr><th>时段</th><th>台位</th><th>客人</th><th>人数</th><th>状态</th><th class="aright"></th></tr></thead>
      <tbody>${bkRows}</tbody>
    </table>
  </div>
</section>` : ''}

<section class="acard">
  <div class="acard-h"><h2>这天的账</h2><span class="amuted">已结账 ${rep.orders} 单</span></div>
  <div class="acard-b">
    <p style="margin:0 0 10px;font-size:15px">营业额 ${money(rep.total_fen)}
      <span class="amuted" style="font-size:13px;margin-left:10px">茶点 ${yuan(rep.items_fen)} + 包间 ${yuan(rep.room_fen)}${
        rep.discount_fen ? ' − 让价 ' + yuan(rep.discount_fen) : ''}</span></p>
    <p class="amuted" style="margin:0;font-size:13px;line-height:1.9">
      ${Object.keys(rep.byPay).length ? '收款方式：' + Object.keys(rep.byPay).map(k => (PAY_NAME[k] || k) + ' ' + yuan(rep.byPay[k]) + ' 元').join(' · ') : '还没有收款记录'}<br>
      当天充值本金 ${yuan(rep.recharge_fen)} 元，送出 ${yuan(rep.gift_fen)} 元，储值消费 ${yuan(rep.stored_spend_fen)} 元
    </p>
    <p style="margin:14px 0 0"><a class="abtn abtn-ghost abtn-sm" href="/admin/shop/report?date=${esc(dt)}">看这天的明细 →</a>
      <a class="abtn abtn-ghost abtn-sm" href="/admin/shop/bookings?date=${esc(dt)}">代客下单 →</a></p>
  </div>
</section>`,
    currentPath: '/admin/shop',
  };
}

/* ── 台位 ───────────────────────────────────────────────────────────────── */
function tablesPage(ctx) {
  const list = S.tables(false);
  const editId = Number(ctx.url.searchParams.get('edit') || 0);
  const cur = editId ? S.tableById(editId) : null;

  const rows = list.map(t => `<tr>
  <td><b>${esc(t.name)}</b>${t.zone ? `<div class="amuted" style="font-size:12px">${esc(t.zone)}</div>` : ''}</td>
  <td class="anowrap">${t.kind === 'room' ? '包间' : '散台'}</td>
  <td class="anowrap">${Number(t.seats)} 位</td>
  <td class="anowrap">${t.kind === 'room' ? yuan(t.price_fen) + ' 元/时 · 起订 ' + Number(t.min_hours) + ' 小时' : '按茶单算'}${
    Number(t.min_fen) > 0 ? '<div class="amuted" style="font-size:12px">最低消费 ' + yuan(t.min_fen) + ' 元</div>' : ''}</td>
  <td class="anowrap">${Number(t.enabled) ? '<span class="atag publish">启用</span>' : '<span class="atag draft">停用</span>'}</td>
  <td class="anowrap aright" style="white-space:nowrap">
    <a class="abtn abtn-ghost abtn-sm" href="/admin/shop/tables?edit=${Number(t.id)}">改</a>
    <form method="post" action="/admin/shop/do" style="display:inline"
      onsubmit="return confirm('删掉「${esc(t.name).replace(/'/g, '')}」？有台单在用的话删不掉。')">
      <input type="hidden" name="op" value="table_del"><input type="hidden" name="id" value="${Number(t.id)}">
      <button class="abtn abtn-ghost abtn-sm" type="submit">删</button></form>
  </td>
</tr>`).join('');

  const f = cur || {};
  return {
    title: '台位',
    body: `
<div class="ahead"><h1 class="ah1">台位与包间</h1>
  <span class="amuted">${list.length} 个 · 散台按茶单算，包间按小时</span></div>
<p class="amuted" style="margin:-8px 0 18px;line-height:1.8">
  散台（<b>table</b>）不按时间收费，只算茶单；包间（<b>room</b>）有每小时价与起订时长，
  开台时自动带上起订金额。名字重复会被拦下来 —— 服务员靠名字认台，两张「竹」必然开错。
</p>
<p class="amuted" style="margin:-8px 0 18px;line-height:1.8">
  <b>最低消费</b>只对茶点消费算，<b>不含包间费</b>：这一间要喝够多少钱的茶，没喝够结账补差额，
  差额在台单上单独列一行（不是把茶点金额抬上去 —— 那样"卖了多少钱茶"就成假数了）。
  散台留 0。
</p>

<section class="acard">
  <div class="acard-h"><h2>${cur ? '改「' + esc(cur.name) + '」' : '新增台位'}</h2>
    ${cur ? '<a class="amuted" style="font-size:13px" href="/admin/shop/tables">取消编辑</a>' : ''}</div>
  <div class="acard-b">
    <form method="post" action="/admin/shop/do" class="aform">
      <input type="hidden" name="op" value="table_save">
      <input type="hidden" name="id" value="${Number(f.id || 0)}">
      <div class="aset-grid">
        <label class="afield"><span>名称</span>
          <input class="ainput" name="name" value="${esc(f.name || '')}" placeholder="二楼「竹」" required></label>
        <label class="afield"><span>类型</span>
          <select class="ainput" name="kind">
            <option value="table"${String(f.kind || '') !== 'room' ? ' selected' : ''}>散台（按茶单）</option>
            <option value="room"${String(f.kind) === 'room' ? ' selected' : ''}>包间（按小时）</option>
          </select></label>
        <label class="afield"><span>座位数</span>
          <input class="ainput" name="seats" type="number" min="1" value="${Number(f.seats || 4)}"></label>
        <label class="afield"><span>每小时价（元）</span>
          <input class="ainput" name="price" type="number" min="0" step="1" value="${yuan(f.price_fen || 0)}"
            placeholder="散台填 0"></label>
        <label class="afield"><span>起订时长（小时）</span>
          <input class="ainput" name="min_hours" type="number" min="0.5" step="0.5" value="${Number(f.min_hours || 1)}"></label>
        <label class="afield"><span>最低消费（元，0 = 不设）</span>
          <input class="ainput" name="min" type="number" min="0" step="10" value="${Number(yuan(f.min_fen || 0))}"
            placeholder="包间填，散台留 0"></label>
        <label class="afield"><span>分区</span>
          <input class="ainput" name="zone" value="${esc(f.zone || '')}" placeholder="一楼 / 二楼 / 露台"></label>
        <label class="afield"><span>排序</span>
          <input class="ainput" name="sort" type="number" value="${Number(f.sort || 0)}"></label>
        <label class="afield"><span>状态</span>
          <select class="ainput" name="enabled">
            <option value="1"${f.enabled === undefined || Number(f.enabled) ? ' selected' : ''}>启用</option>
            <option value="0"${f.enabled !== undefined && !Number(f.enabled) ? ' selected' : ''}>停用</option>
          </select></label>
      </div>
      <p style="margin:16px 0 0"><button class="abtn primary" type="submit">${cur ? '保存修改' : '加一个台位'}</button></p>
    </form>
  </div>
</section>

<section class="acard">
  <div class="acard-h"><h2>现有台位</h2></div>
  <div class="acard-b" style="padding:0;overflow-x:auto">
    ${list.length ? `<table class="atable">
      <thead><tr><th>名称</th><th>类型</th><th>座位</th><th>计费</th><th>状态</th><th class="aright"></th></tr></thead>
      <tbody>${rows}</tbody></table>`
      : '<p class="amuted" style="padding:18px 22px;margin:0">还没有台位。上面加一个，或者 <a href="/admin/shop/do">点这里</a> 装一套样板。</p>'}
  </div>
</section>`,
    currentPath: '/admin/shop/tables',
  };
}

/* ── 茶单 ───────────────────────────────────────────────────────────────── */
function menusPage(ctx) {
  const list = S.menus(false);
  const editId = Number(ctx.url.searchParams.get('edit') || 0);
  const cur = editId ? S.menuById(editId) : null;
  const cats = [];
  list.forEach(m => { if (cats.indexOf(String(m.cat)) < 0) cats.push(String(m.cat)); });

  /* 按分类分组显示：客人翻茶单是"先看分类再挑"，后台排成一张大平表
     老板改价时要一行行找。 */
  const groups = cats.map(c => {
    const rows = list.filter(m => String(m.cat) === c).map(m => `<tr>
  <td><b>${esc(m.name)}</b>${m.desc ? `<div class="amuted" style="font-size:12px">${esc(m.desc)}</div>` : ''}</td>
  <td class="anowrap">${m.spec ? esc(m.spec) : '—'}</td>
  <td class="anowrap aright">${yuan(m.price_fen)} 元${m.unit ? ' / ' + esc(m.unit) : ''}</td>
  <td class="anowrap">${Number(m.enabled) ? '' : '<span class="atag draft">下架</span>'}</td>
  <td class="anowrap aright" style="white-space:nowrap">
    <a class="abtn abtn-ghost abtn-sm" href="/admin/shop/menus?edit=${Number(m.id)}">改</a>
    <form method="post" action="/admin/shop/do" style="display:inline" onsubmit="return confirm('删掉「${esc(m.name).replace(/'/g, '')}」？已经开出去的台单不受影响，账里存的是当时的价。')">
      <input type="hidden" name="op" value="menu_del"><input type="hidden" name="id" value="${Number(m.id)}">
      <button class="abtn abtn-ghost abtn-sm" type="submit">删</button></form>
  </td></tr>`).join('');
    return `<tr><td colspan="5" style="background:var(--panel2,#f6f7f9);font-weight:700;font-size:12.5px">${esc(c)}</td></tr>${rows}`;
  }).join('');

  const f = cur || {};
  return {
    title: '茶单',
    body: `
<div class="ahead"><h1 class="ah1">茶单</h1><span class="amuted">${list.length} 款 · ${cats.length} 个分类</span></div>
<p class="amuted" style="margin:-8px 0 18px;line-height:1.8">
  改价只影响<b>以后</b>开的台单。已经开出去的单存的是当时的名称和价格 ——
  菜单下架、涨价都不会让三个月前那一泡变成 0 元，也不会莫名其妙变贵。
</p>

<section class="acard">
  <div class="acard-h"><h2>${cur ? '改「' + esc(cur.name) + '」' : '新增茶品'}</h2>
    ${cur ? '<a class="amuted" style="font-size:13px" href="/admin/shop/menus">取消编辑</a>' : ''}</div>
  <div class="acard-b">
    <form method="post" action="/admin/shop/do" class="aform">
      <input type="hidden" name="op" value="menu_save">
      <input type="hidden" name="id" value="${Number(f.id || 0)}">
      <div class="aset-grid">
        <label class="afield"><span>名称</span>
          <input class="ainput" name="name" value="${esc(f.name || '')}" placeholder="2026 春 生茶" required></label>
        <label class="afield"><span>分类</span>
          <input class="ainput" name="cat" value="${esc(f.cat || '普洱茶')}" list="shop-cats" placeholder="普洱茶 / 白茶 / 茶点">
          <datalist id="shop-cats">${cats.map(c => '<option value="' + esc(c) + '">').join('')}</datalist></label>
        <label class="afield"><span>价格（元）</span>
          <input class="ainput" name="price" type="number" min="0" step="1" value="${yuan(f.price_fen || 0)}" required></label>
        <label class="afield"><span>单位</span>
          <input class="ainput" name="unit" value="${esc(f.unit || '泡')}" placeholder="泡 / 壶 / 位 / 份"></label>
        <label class="afield"><span>规格</span>
          <input class="ainput" name="spec" value="${esc(f.spec || '')}" placeholder="8g×2 / 357g"></label>
        <label class="afield"><span>排序</span>
          <input class="ainput" name="sort" type="number" value="${Number(f.sort || 0)}"></label>
        <label class="afield" style="grid-column:1/-1"><span>一句话介绍（客人看得见）</span>
          <input class="ainput" name="desc" value="${esc(f.desc || '')}" placeholder="勐海古树春料，前段甜，三泡后起喉韵。"></label>
        <label class="afield"><span>状态</span>
          <select class="ainput" name="enabled">
            <option value="1"${f.enabled === undefined || Number(f.enabled) ? ' selected' : ''}>上架</option>
            <option value="0"${f.enabled !== undefined && !Number(f.enabled) ? ' selected' : ''}>下架</option>
          </select></label>
      </div>
      <p style="margin:16px 0 0"><button class="abtn primary" type="submit">${cur ? '保存修改' : '加进茶单'}</button>
        ${!list.length ? '<a class="abtn abtn-ghost" href="/admin/shop/menus?seed=1">装一套样板茶单</a>' : ''}</p>
    </form>
  </div>
</section>

<section class="acard">
  <div class="acard-h"><h2>在卖的</h2></div>
  <div class="acard-b" style="padding:0;overflow-x:auto">
    ${list.length ? `<table class="atable">
      <thead><tr><th>茶品</th><th>规格</th><th class="aright">价格</th><th>状态</th><th class="aright"></th></tr></thead>
      <tbody>${groups}</tbody></table>` : '<p class="amuted" style="padding:18px 22px;margin:0">茶单还是空的。</p>'}
  </div>
</section>`,
    currentPath: '/admin/shop/menus',
  };
}

/* ── 预约 ───────────────────────────────────────────────────────────────── */
function bookingsPage(ctx) {
  const dt = ctx.url.searchParams.get('date') || S.bjToday();
  const list = S.bookingsOf(dt);
  const ts = S.tables(true);

  const rows = list.map(b => {
    const st = BK_ST[String(b.status)] || ['?', 'draft'];
    return `<tr>
  <td class="anowrap"><b>${esc(b.start)}–${esc(b.end)}</b></td>
  <td class="anowrap">${esc(b.table_name || '—')}</td>
  <td class="anowrap">${esc(b.name)}<div class="amuted" style="font-size:12px">${esc(b.phone)}</div></td>
  <td class="anowrap">${Number(b.people)} 位</td>
  <td class="anowrap" style="font-size:12px">${b.source === 'phone' ? '电话' : b.source === 'walkin' ? '到店' : '线上'}${
      Number(b.deposit_fen) ? '<div class="amuted">定金 ' + yuan(b.deposit_fen) + '</div>' : ''}</td>
  <td class="anowrap"><span class="atag ${st[1]}">${st[0]}</span></td>
  <td class="anowrap aright" style="white-space:nowrap">
    ${String(b.status) === 'booked' ? `<form method="post" action="/admin/shop/do" style="display:inline">
      <input type="hidden" name="op" value="seat"><input type="hidden" name="id" value="${Number(b.id)}">
      <button class="abtn primary abtn-sm" type="submit">开台</button></form>
    <form method="post" action="/admin/shop/do" style="display:inline">
      <input type="hidden" name="op" value="bkst"><input type="hidden" name="id" value="${Number(b.id)}">
      <input type="hidden" name="st" value="noshow"><button class="abtn abtn-ghost abtn-sm" type="submit">未到</button></form>
    <form method="post" action="/admin/shop/do" style="display:inline">
      <input type="hidden" name="op" value="bkst"><input type="hidden" name="id" value="${Number(b.id)}">
      <input type="hidden" name="st" value="cancel"><button class="abtn abtn-ghost abtn-sm" type="submit">取消</button></form>` : ''}
  </td>
</tr>`;
  }).join('');

  return {
    title: '预约',
    body: `
<div class="ahead"><h1 class="ah1">预约 · ${esc(fmtDate(dt))}</h1><span class="amuted">${list.length} 条</span></div>
<div class="anote" style="display:flex;gap:10px;flex-wrap:wrap;align-items:center">
  <form method="get" action="/admin/shop/bookings" style="display:flex;gap:8px;align-items:center;margin:0">
    <input type="date" name="date" value="${esc(dt)}" class="ainput" style="width:auto" onchange="this.form.submit()">
    <noscript><button class="abtn abtn-sm" type="submit">查看</button></noscript>
  </form>
  <span class="amuted" style="font-size:13px">同一台位同时段只收一张单 —— 提交时会当场比对，冲突就告诉你被谁订了。</span>
</div>

<section class="acard">
  <div class="acard-h"><h2>代客下单</h2><span class="amuted">电话订的、微信订的都从这里录</span></div>
  <div class="acard-b">
    <form method="post" action="/admin/shop/do" class="aform">
      <input type="hidden" name="op" value="bk_save">
      <div class="aset-grid">
        <label class="afield"><span>日期</span>
          <input class="ainput" name="date" type="date" value="${esc(dt)}" required></label>
        <label class="afield"><span>开始</span>
          <input class="ainput" name="start" type="time" value="14:00" required></label>
        <label class="afield"><span>结束</span>
          <input class="ainput" name="end" type="time" value="16:00" required></label>
        <label class="afield"><span>台位</span>
          <select class="ainput" name="table_id" required>
            ${ts.map(t => `<option value="${Number(t.id)}">${esc(t.name)}（${Number(t.seats)} 位${t.kind === 'room' ? ' · 包间' : ''}）</option>`).join('')}
          </select></label>
        <label class="afield"><span>称呼</span>
          <input class="ainput" name="name" placeholder="王先生" required></label>
        <label class="afield"><span>手机</span>
          <input class="ainput" name="phone" type="tel" placeholder="13800000000" required></label>
        <label class="afield"><span>人数</span>
          <input class="ainput" name="people" type="number" min="1" value="2"></label>
        <label class="afield"><span>定金（元）</span>
          <input class="ainput" name="deposit" type="number" min="0" step="1" value="0"></label>
        <label class="afield"><span>来源</span>
          <select class="ainput" name="source">
            <option value="phone"${dt ? ' selected' : ''}>电话订的</option>
            <option value="web">线上订的</option>
            <option value="walkin">到店</option>
          </select></label>
        <label class="afield" style="grid-column:1/-1"><span>备注</span>
          <input class="ainput" name="note" placeholder="要安静的位置 / 带小孩 / 自带茶"></label>
      </div>
      <p style="margin:16px 0 0"><button class="abtn primary" type="submit">记下这条预约</button></p>
    </form>
  </div>
</section>

<section class="acard">
  <div class="acard-h"><h2>这天的预约</h2></div>
  <div class="acard-b" style="padding:0;overflow-x:auto">
    ${list.length ? `<table class="atable">
      <thead><tr><th>时段</th><th>台位</th><th>客人</th><th>人数</th><th>来源</th><th>状态</th><th class="aright"></th></tr></thead>
      <tbody>${rows}</tbody></table>` : '<p class="amuted" style="padding:18px 22px;margin:0">这天还没有预约。</p>'}
  </div>
</section>`,
    currentPath: '/admin/shop/bookings',
  };
}

/* ── 台单（点单界面）─────────────────────────────────────────────────────── */
function orderPage(ctx) {
  const id = Number(ctx.url.searchParams.get('id') || 0);
  const od = id ? S.orderById(id) : null;
  if (!od) {
    /* 没指定就列开着的台单 */
    const open = S.tables(true).map(t => S.openOrderOf(t.id)).filter(Boolean);
    const rows = open.map(o => `<tr>
  <td class="anowrap"><b>${esc((S.tableById(o.table_id) || {}).name || '—')}</b></td>
  <td class="anowrap">${esc(o.guest || '散客')}${o.people ? ' · ' + Number(o.people) + ' 位' : ''}</td>
  <td class="anowrap amuted" style="font-size:12.5px">${esc(String(o.opened_at || '').slice(11, 16))} 开台</td>
  <td class="anowrap aright">${money(o.total_fen)}</td>
  <td class="aright"><a class="abtn primary abtn-sm" href="/admin/shop/order?id=${Number(o.id)}">进去点单</a></td>
</tr>`).join('');
    return {
      title: '台单',
      body: `<div class="ahead"><h1 class="ah1">在开的台单</h1><span class="amuted">${open.length} 张</span></div>
${open.length ? `<section class="acard"><div class="acard-b" style="padding:0;overflow-x:auto">
  <table class="atable"><thead><tr><th>台位</th><th>客人</th><th>开台</th><th class="aright">已点</th><th class="aright"></th></tr></thead>
  <tbody>${rows}</tbody></table></div></section>`
      : `<section class="acard"><div class="acard-b"><p class="amuted" style="margin:0">
    现在没有在开的台。去 <a href="/admin/shop">台位看板</a> 开一张。</p></div></section>`}`,
      currentPath: '/admin/shop/orders',
    };
  }

  const tb = S.tableById(od.table_id) || {};
  const items = S.itemsOf(od.id);
  const ms = S.menus(true);
  const cats = [];
  ms.forEach(m => { if (cats.indexOf(String(m.cat)) < 0) cats.push(String(m.cat)); });

  const itemRows = items.map(it => {
    const st = String(it.status);
    return `<tr${st === 'void' ? ' style="opacity:.45;text-decoration:line-through"' : ''}>
  <td><b>${esc(it.name)}</b>${it.note ? `<div class="amuted" style="font-size:12px">${esc(it.note)}</div>` : ''}</td>
  <td class="anowrap aright">${Number(it.qty)} × ${yuan(it.price_fen)}</td>
  <td class="anowrap aright">${yuan(Math.round(Number(it.price_fen) * Number(it.qty)))}</td>
  <td class="anowrap">${st === 'served' ? '<span class="atag publish">已出品</span>'
      : st === 'void' ? '<span class="atag draft">已退</span>' : '<span class="atag pick">待出品</span>'}</td>
  <td class="anowrap aright" style="white-space:nowrap">
    ${st === 'ordered' ? `<form method="post" action="/admin/shop/do" style="display:inline">
      <input type="hidden" name="op" value="item_st"><input type="hidden" name="id" value="${Number(it.id)}">
      <input type="hidden" name="st" value="served"><input type="hidden" name="order" value="${Number(od.id)}">
      <button class="abtn primary abtn-sm" type="submit">出品</button></form>
    <form method="post" action="/admin/shop/do" style="display:inline">
      <input type="hidden" name="op" value="item_st"><input type="hidden" name="id" value="${Number(it.id)}">
      <input type="hidden" name="st" value="void"><input type="hidden" name="order" value="${Number(od.id)}">
      <button class="abtn abtn-ghost abtn-sm" type="submit">退</button></form>` : ''}
    ${st !== 'void' ? `<form method="post" action="/admin/shop/do" style="display:inline">
      <input type="hidden" name="op" value="item_qty"><input type="hidden" name="id" value="${Number(it.id)}">
      <input type="hidden" name="qty" value="${Number(it.qty) + 1}"><input type="hidden" name="order" value="${Number(od.id)}">
      <button class="abtn abtn-ghost abtn-sm" type="submit">+1</button></form>` : ''}
  </td>
</tr>`;
  }).join('');

  /* 茶单按钮：一个茶品一个 form，点一下就是加一泡。不用 JS ——
     JS 被拦时整个点单功能就废了，那是门店最不能接受的事。 */
  const menuBlocks = cats.map(c => {
    const btns = ms.filter(m => String(m.cat) === c).map(m => `<form method="post" action="/admin/shop/do" style="margin:0">
  <input type="hidden" name="op" value="item_add"><input type="hidden" name="order" value="${Number(od.id)}">
  <input type="hidden" name="menu" value="${Number(m.id)}"><input type="hidden" name="qty" value="1">
  <button class="abtn abtn-ghost" type="submit" style="width:100%;justify-content:space-between;display:flex">
    <span>${esc(m.name)}</span><span class="amuted" style="font-weight:400">${yuan(m.price_fen)}</span></button>
  </form>`).join('');
    return `<div style="margin:0 0 14px">
  <div class="amuted" style="font-size:12px;margin:0 0 6px;font-weight:600">${esc(c)}</div>
  <div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(178px,1fr));gap:6px">${btns}</div>
</div>`;
  }).join('');

  const isRoom = String(tb.kind) === 'room';
  return {
    title: '台单',
    body: `
<div class="ahead">
  <h1 class="ah1">${esc(tb.name || '台位')} · ${esc(od.guest || '散客')}</h1>
  <span class="amuted">${od.people ? Number(od.people) + ' 位 · ' : ''}${esc(String(od.opened_at || '').slice(11, 16))} 开台</span>
</div>

<div class="acols" style="align-items:start">
  <section class="acard">
    <div class="acard-h"><h2>这一台点了什么</h2>
      ${isRoom ? `<span class="amuted">包间 ${Number(od.hours)} 小时 · ${yuan(od.room_fen)} 元</span>` : ''}${
        (() => { const tb = od.table_id ? S.tableById(Number(od.table_id)) : null;
          const mn = tb ? Math.round(Number(tb.min_fen) || 0) : 0;
          return mn ? `<span class="amuted">最低消费 ${yuan(mn)} 元</span>` : ''; })()}</div>
    <div class="acard-b" style="padding:0;overflow-x:auto">
      ${items.length ? `<table class="atable">
        <thead><tr><th>茶品</th><th class="aright">数量</th><th class="aright">小计</th><th>出品</th><th class="aright"></th></tr></thead>
        <tbody>${itemRows}</tbody></table>`
        : '<p class="amuted" style="padding:18px 22px;margin:0">还没点东西。右边茶单点一下加一泡。</p>'}
    </div>
  </section>

  <section class="acard">
    <div class="acard-h"><h2>加单</h2><span class="amuted">点一下加一泡</span></div>
    <div class="acard-b">
      ${menuBlocks || '<p class="amuted" style="margin:0">茶单是空的。<a href="/admin/shop/menus">去建茶单 →</a></p>'}
    </div>
  </section>
</div>

${isRoom ? `<section class="acard">
  <div class="acard-h"><h2>包间时间</h2><span class="amuted">已计 ${Number(od.hours)} 小时，${yuan(od.room_fen)} 元</span></div>
  <div class="acard-b">
    <form method="post" action="/admin/shop/do" style="display:flex;gap:8px;flex-wrap:wrap;align-items:end">
      <input type="hidden" name="op" value="add_hour"><input type="hidden" name="order" value="${Number(od.id)}">
      <label class="afield" style="max-width:130px"><span>加钟（小时）</span>
        <input class="ainput" name="hours" type="number" min="0.5" step="0.5" value="1"></label>
      <button class="abtn" type="submit">续时</button>
    </form>
    <form method="post" action="/admin/shop/do" style="display:flex;gap:8px;flex-wrap:wrap;align-items:end;margin-top:12px">
      <input type="hidden" name="op" value="move"><input type="hidden" name="order" value="${Number(od.id)}">
      <label class="afield" style="max-width:200px"><span>转到哪个台</span>
        <select class="ainput" name="table_id">
          ${S.tables(true).filter(t => Number(t.id) !== Number(od.table_id)).map(t =>
            `<option value="${Number(t.id)}">${esc(t.name)}</option>`).join('') || '<option value="">没有别的台位</option>'}
        </select></label>
      <button class="abtn abtn-ghost" type="submit">转台</button>
    </form>
  </div>
</section>` : ''}

<section class="acard">
  <div class="acard-h"><h2>结账</h2><span class="amuted">应收 ${yuan(od.total_fen)} 元</span></div>
  <div class="acard-b">
    <p style="margin:0 0 14px;font-size:13.5px;line-height:1.9">
      茶点 <b>${yuan(od.items_fen)}</b> 元${Number(od.min_top_fen) ? ' ＋ 最低消费补差 <b>' + yuan(od.min_top_fen) + '</b> 元' : ''}${isRoom ? ' ＋ 包间 <b>' + yuan(od.room_fen) + '</b> 元' : ''}${
        Number(od.discount_fen) ? ' − 让价 <b>' + yuan(od.discount_fen) + '</b> 元' : ''}
      ＝ 应收 <b style="font-size:17px">${yuan(od.total_fen)}</b> 元
    </p>
    ${(() => {
      /* 最低消费进度（2026-12-07）：★ 一定要写"还差多少"，不能只写"没达到"。
         前台在客人点单中途就要看到这句话，好提醒"再点一泡就到了"；
         等到结账才告诉客人要补钱，那是吵架的起点。 */
      const tb = od.table_id ? S.tableById(Number(od.table_id)) : null;
      const mn = tb ? Math.round(Number(tb.min_fen) || 0) : 0;
      if (!mn) return '';
      const gap = mn - Number(od.items_fen || 0);
      return gap > 0
        ? '<p class="anote" style="margin:0 0 14px">这间最低消费 <b>' + yuan(mn) + '</b> 元，'
          + '已点 <b>' + yuan(od.items_fen) + '</b> 元，还差 <b>' + yuan(gap) + '</b> 元。'
          + '结账时按最低消费补差，不会少收。</p>'
        : '<p class="anote ok" style="margin:0 0 14px">已达最低消费 <b>' + yuan(mn) + '</b> 元（已点 '
          + yuan(od.items_fen) + ' 元）。</p>';
    })()}
    <form method="post" action="/admin/shop/do" class="aform">
      <input type="hidden" name="op" value="close"><input type="hidden" name="order" value="${Number(od.id)}">
      <div class="aset-grid">
        <label class="afield"><span>让价（元）</span>
          <input class="ainput" name="discount" type="number" min="0" step="1" value="${yuan(od.discount_fen || 0)}"></label>
        <label class="afield"><span>收款方式</span>
          <select class="ainput" name="pay_kind">
            <option value="cash">现金</option><option value="wx">微信</option>
            <option value="alipay">支付宝</option><option value="stored">储值卡</option>
            <option value="free">免单</option>
          </select></label>
        <label class="afield"><span>会员（储值卡必选）</span>
          <select class="ainput" name="member_id">
            <option value="0">不是会员 / 不用储值</option>
            ${S.members('').map(m => `<option value="${Number(m.id)}">${esc(m.name || m.phone)} · 余 ${yuan(Number(m.principal_fen) + Number(m.gift_fen))} 元</option>`).join('')}
          </select></label>
        <label class="afield" style="grid-column:1/-1"><span>备注</span>
          <input class="ainput" name="note" placeholder="可以记客人偏好，下次来好安排"></label>
      </div>
      <p style="margin:16px 0 0">
        <button class="abtn primary" type="submit">结账 ${yuan(od.total_fen)} 元</button>
        <a class="abtn abtn-ghost" href="/admin/shop">回看板</a>
      </p>
    </form>
  </div>
</section>`,
    currentPath: '/admin/shop/orders',
  };
}

/* ── 会员 ───────────────────────────────────────────────────────────────── */
function membersPage(ctx) {
  const kw = String(ctx.url.searchParams.get('q') || '');
  const list = S.members(kw);
  const mid = Number(ctx.url.searchParams.get('id') || 0);
  const m = mid ? S.memberById(mid) : null;
  const wl = mid ? S.walletOf(mid) : [];

  const rows = list.map(x => `<tr>
  <td><b>${esc(x.name || '—')}</b><div class="amuted" style="font-size:12px">${esc(x.phone)}</div></td>
  <td class="anowrap aright">${yuan(x.principal_fen)} 元</td>
  <td class="anowrap aright">${yuan(x.gift_fen)} 元</td>
  <td class="anowrap aright">${yuan(Number(x.principal_fen) + Number(x.gift_fen))} 元</td>
  <td class="anowrap" style="font-size:12.5px">${Number(x.visits)} 次<div class="amuted" style="font-size:12px">累计 ${yuan(x.total_out_fen)} 元</div></td>
  <td class="aright"><a class="abtn abtn-ghost abtn-sm" href="/admin/shop/members?q=${encodeURIComponent(kw)}&id=${Number(x.id)}">明细</a></td>
</tr>`).join('');

  const wlRows = wl.map(w => {
    const k = String(w.kind);
    const label = k === 'recharge' ? '充值' : k === 'spend' ? '消费' : k === 'refund' ? '退卡' : '调整';
    const p = Number(w.principal_fen), g = Number(w.gift_fen);
    /* 金额列：充值是 "+500 / +50"，消费是 "-300 / -0"。零值不显示，
       否则一列全是 "+0" 看不出重点。 */
    const cell = (v) => (v ? (v > 0 ? '+' : '') + yuan(v) : '—');
    return `<tr>
  <td class="anowrap">${esc(String(w.created_at || '').slice(0, 16))}</td>
  <td class="anowrap">${label}</td>
  <td class="anowrap aright">${cell(p)}</td>
  <td class="anowrap aright">${cell(g)}</td>
  <td class="anowrap aright amuted">${yuan(w.p_after_fen)} / ${yuan(w.g_after_fen)}</td>
  <td class="amuted" style="font-size:12px">${esc(w.note || '')}</td>
</tr>`;
  }).join('');

  return {
    title: '会员',
    body: `
<div class="ahead"><h1 class="ah1">会员与储值</h1><span class="amuted">${list.length} 位</span></div>
<div class="anote">
  <b>本金和赠送分开记。</b>充 500 送 50，本金是 500（可退），赠送是 50（不可退、不可提现）。
  合并成一个数字，退卡那天就说不清该退多少 —— 这是茶馆最容易吵起来的地方。
</div>

<section class="acard">
  <div class="acard-h"><h2>充卡</h2><span class="amuted">手机号已在册就自动累加</span></div>
  <div class="acard-b">
    <form method="post" action="/admin/shop/do" class="aform">
      <input type="hidden" name="op" value="recharge">
      <div class="aset-grid">
        <label class="afield"><span>手机号</span>
          <input class="ainput" name="phone" type="tel" placeholder="13800000000" required></label>
        <label class="afield"><span>称呼</span>
          <input class="ainput" name="name" placeholder="王先生"></label>
        <label class="afield"><span>充本金（元）</span>
          <input class="ainput" name="principal" type="number" min="0" step="1" value="500"></label>
        <label class="afield"><span>送（元）</span>
          <input class="ainput" name="gift" type="number" min="0" step="1" value="50"></label>
        <label class="afield" style="grid-column:1/-1"><span>备注</span>
          <input class="ainput" name="note" placeholder="充 500 送 50 · 春季活动"></label>
      </div>
      <p style="margin:16px 0 0"><button class="abtn primary" type="submit">充进去</button></p>
    </form>
  </div>
</section>

<section class="acard">
  <div class="acard-h"><h2>会员</h2>
    <form method="get" action="/admin/shop/members" style="margin:0;display:flex;gap:6px">
      <input class="ainput" name="q" value="${esc(kw)}" placeholder="搜手机或名字" style="width:190px;height:30px">
      <button class="abtn abtn-ghost abtn-sm" type="submit">搜</button>
    </form></div>
  <div class="acard-b" style="padding:0;overflow-x:auto">
    ${list.length ? `<table class="atable">
      <thead><tr><th>会员</th><th class="aright">本金</th><th class="aright">赠送</th><th class="aright">可用余额</th><th>到店</th><th class="aright"></th></tr></thead>
      <tbody>${rows}</tbody></table>` : '<p class="amuted" style="padding:18px 22px;margin:0">还没有会员。上面充第一笔就是开户。</p>'}
  </div>
</section>

${m ? `<section class="acard">
  <div class="acard-h"><h2>${esc(m.name || m.phone)} 的流水</h2>
    <span class="amuted">现在本金 ${yuan(m.principal_fen)} ＋ 赠送 ${yuan(m.gift_fen)} ＝ ${yuan(Number(m.principal_fen) + Number(m.gift_fen))} 元</span></div>
  <div class="acard-b" style="padding:0;overflow-x:auto">
    ${wl.length ? `<table class="atable">
      <thead><tr><th>时间</th><th>类型</th><th class="aright">本金</th><th class="aright">赠送</th><th class="aright">余额（本金/赠送）</th><th>说明</th></tr></thead>
      <tbody>${wlRows}</tbody></table>` : '<p class="amuted" style="padding:18px 22px;margin:0">还没有流水。</p>'}
  </div>
  <div class="acard-b" style="border-top:1px solid var(--line)">
    <form method="post" action="/admin/shop/do" onsubmit="return confirm('确认退卡？退现金 '+${yuan(m.principal_fen)}+' 元，赠送的 '+${yuan(m.gift_fen)}+' 元作废。这个动作会清零余额。')">
      <input type="hidden" name="op" value="refund"><input type="hidden" name="id" value="${Number(m.id)}">
      <input class="ainput" name="note" placeholder="退卡原因（可不填）" style="max-width:320px">
      <button class="abtn abtn-danger" type="submit">退卡（退本金 ${yuan(m.principal_fen)} 元）</button>
    </form>
  </div>
</section>` : ''}`,
    currentPath: '/admin/shop/members',
  };
}

/* ── 日报 ───────────────────────────────────────────────────────────────── */
function reportPage(ctx) {
  const dt = ctx.url.searchParams.get('date') || S.bjToday();
  const r = S.dailyReport(dt);
  const y = Number(dt.slice(0, 4)), mo = Number(dt.slice(5, 7));
  const month = S.monthReport(y, mo);
  const maxV = Math.max(1, ...month.map(x => Number(x.total_fen)));

  const rows = r.list.map(o => `<tr>
  <td class="anowrap">${esc(String(o.closed_at || '').slice(11, 16))}</td>
  <td class="anowrap">${esc((S.tableById(o.table_id) || {}).name || '—')}</td>
  <td class="anowrap">${esc(o.guest || '散客')}${o.people ? ' · ' + Number(o.people) + ' 位' : ''}</td>
  <td class="anowrap aright">${yuan(o.items_fen)}</td>
  <td class="anowrap aright">${yuan(o.room_fen)}</td>
  <td class="anowrap aright">${yuan(o.discount_fen)}</td>
  <td class="anowrap aright"><b>${yuan(o.total_fen)}</b></td>
  <td class="anowrap">${esc(PAY_NAME[String(o.pay_kind)] || o.pay_kind || '—')}</td>
</tr>`).join('');

  /* 月度柱状：纯 CSS 高度，不引图表库 —— 后台多引一个 300KB 的库
     只为了画 30 根柱子，不值得。 */
  const bars = month.map(x => {
    const h = Math.max(2, Math.round(Number(x.total_fen) / maxV * 88));
    const day = String(x.date).slice(8);
    return `<div style="flex:1;min-width:10px;display:flex;flex-direction:column;align-items:center;gap:4px"
      title="${esc(x.date)} · ${yuan(x.total_fen)} 元 / ${x.orders} 单">
      <div style="width:100%;height:${h}px;background:var(--blue-deep,#1f4f8f);border-radius:2px 2px 0 0;opacity:${String(x.date) === dt ? '1' : '.55'}"></div>
      <div class="amuted" style="font-size:10px;line-height:1">${esc(day)}</div>
    </div>`;
  }).join('');

  return {
    title: '日报',
    body: `
<div class="ahead"><h1 class="ah1">日报 · ${esc(fmtDate(dt))}</h1>
  <span class="amuted">${r.orders} 单 · ${r.guests} 位到店</span></div>
<div class="anote" style="display:flex;gap:10px;flex-wrap:wrap;align-items:center">
  <form method="get" action="/admin/shop/report" style="display:flex;gap:8px;align-items:center;margin:0">
    <input type="date" name="date" value="${esc(dt)}" class="ainput" style="width:auto" onchange="this.form.submit()">
    <noscript><button class="abtn abtn-sm" type="submit">查看</button></noscript>
  </form>
  <span class="amuted" style="font-size:13px">按<b>结账时间</b>归日：22 点开台、凌晨 1 点结账，算结账那天。</span>
</div>

<section class="acard">
  <div class="acard-h"><h2>这天的账</h2></div>
  <div class="acard-b">
    <p style="margin:0 0 6px;font-size:30px;font-weight:700;letter-spacing:-.02em">${yuan(r.total_fen)}
      <span class="amuted" style="font-size:14px;font-weight:400">元营业额</span></p>
    <p class="amuted" style="margin:0 0 14px;font-size:13px">
      茶点 ${yuan(r.items_fen)} ＋ 包间 ${yuan(r.room_fen)}${r.discount_fen ? ' − 让价 ' + yuan(r.discount_fen) : ''}
      · 客单价 ${r.orders ? yuan(Math.round(r.total_fen / r.orders)) : 0} 元</p>
    <p class="amuted" style="margin:0;font-size:13px;line-height:2">
      收款：${Object.keys(r.byPay).length ? Object.keys(r.byPay).map(k => (PAY_NAME[k] || k) + ' ' + yuan(r.byPay[k]) + ' 元').join('　') : '—'}<br>
      充值：本金 ${yuan(r.recharge_fen)} 元，<b>送出 ${yuan(r.gift_fen)} 元</b>（这是成本，不是收入）<br>
      储值消费：${yuan(r.stored_spend_fen)} 元
    </p>
  </div>
</section>

${month.length ? `<section class="acard">
  <div class="acard-h"><h2>${y} 年 ${mo} 月</h2><span class="amuted">浅色是别的日子，深色是这天</span></div>
  <div class="acard-b">
    <div style="display:flex;align-items:flex-end;gap:3px;height:112px">${bars}</div>
  </div>
</section>` : ''}

<section class="acard">
  <div class="acard-h"><h2>明细</h2></div>
  <div class="acard-b" style="padding:0;overflow-x:auto">
    ${r.list.length ? `<table class="atable">
      <thead><tr><th>结账</th><th>台位</th><th>客人</th><th class="aright">茶点</th><th class="aright">包间</th><th class="aright">让价</th><th class="aright">实收</th><th>方式</th></tr></thead>
      <tbody>${rows}</tbody></table>` : '<p class="amuted" style="padding:18px 22px;margin:0">这天没有结账记录。</p>'}
  </div>
</section>`,
    currentPath: '/admin/shop/report',
  };
}

/* ── 路由 ───────────────────────────────────────────────────────────────── */
const PAGES = {
  '': boardPage,
  tables: tablesPage,
  menus: menusPage,
  bookings: bookingsPage,
  orders: orderPage,
  order: orderPage,
  members: membersPage,
  report: reportPage,
};

function page(ctx, sub) {
  const k = String(sub || '');
  const fn = PAGES[k] || boardPage;
  const v = fn(ctx, ctx.url.searchParams.get('date') || S.bjToday());
  return { ...v, active: 'shop' };
}

module.exports = { page, PAGES, PAY_NAME, BK_ST };

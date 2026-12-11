'use strict';
/* ============================================================================
   后台 · 插件页（2026-12-03 · B2）
   ----------------------------------------------------------------------------
   老吕：「插件的实现，和用户选择插件的第一放置位置。举例子，店铺地址插件、
          默认放联系我们页面；简易统计系统默认不显示、勾选就能使用。」

   这一页要回答客户的四个问题，缺一个他就会来问：
     ① 这是什么？（manifest.desc）
     ② 现在开没开？（enabled，★ 默认值来自 enabledByDefault）
     ③ 开在哪？（slot，下拉只能选 manifest.allowed 里的）
     ④ 关了会不会丢东西？（不会。数据在原表，重开就回来）

   ★ 版式分两栏：左边"已启用"、右边"可选"。
     客户进来先看自己开了什么，而不是面对十个陌生名字。
     ★ 默认关的插件在"可选"里，一句话说明"勾上会发生什么"。
   ========================================================================== */

const P = require('./plugins');

function esc(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

/** 设置项的输入框（按 manifest.settings 的 t 生成） */
function field(x, val) {
  const v = val == null ? '' : String(val);
  const id = 'ps_' + esc(x.k);
  const lab = `<label for="${id}">${esc(x.label || x.k)}${x.hint ? `<span class="amuted">${esc(x.hint)}</span>` : ''}</label>`;

  if (x.t === 'select') {
    const opts = (x.opts || []).map(o =>
      `<option${o === v ? ' selected' : ''}>${esc(o)}</option>`).join('');
    return `<div class="afield tight">${lab}<select id="${id}" name="s_${esc(x.k)}">${opts}</select></div>`;
  }
  if (x.t === 'switch') {
    /* ★ switch 必须有同名 hidden：不勾选时浏览器根本不提交这个字段，
       开关就永远关不掉（企业站踩过一次）。 */
    return `<div class="afield tight"><label class="achk">
      <input type="hidden" name="s_${esc(x.k)}" value="">
      <input type="checkbox" name="s_${esc(x.k)}" value="1"${v === '1' ? ' checked' : ''}> ${esc(x.label || x.k)}
    </label>${x.hint ? `<span class="amuted asmall">${esc(x.hint)}</span>` : ''}</div>`;
  }
  if (x.t === 'image') {
    return `<div class="afield tight">${lab}
      <input type="text" id="${id}" name="s_${esc(x.k)}" value="${esc(v)}" placeholder="${esc(x.ph || '/uploads/…')}">
    </div>`;
  }
  const type = x.t === 'num' ? 'text' : 'text';
  return `<div class="afield tight">${lab}
    <input type="${type}" id="${id}" name="s_${esc(x.k)}" value="${esc(v)}" placeholder="${esc(x.ph || '')}">
  </div>`;
}

function card(s) {
  const m = s;
  const on = s.enabled;
  const slots = (s.placement.allowed || []);
  const slotSel = slots.length > 1
    ? `<div class="afield tight"><label>放在哪</label>
        <select name="slot">${slots.map(x =>
          `<option value="${esc(x)}"${x === s.slot ? ' selected' : ''}>${esc(P.slotLabel(x))}</option>`).join('')}
        </select></div>`
    : `<p class="amuted asmall" style="margin:0 0 10px">
        位置固定：<b>${esc(P.slotLabel(s.slot))}</b></p>`;

  /* ★ 用 s.schema（字段定义），不是 s.settings（客户填的值）—— 两个都叫 settings 会撞 */
  const settingFields = (s.schema || []).map(x => field(x, (s.settings || {})[x.k])).join('');

  /* 后台自定义区（店铺地址要能加门店，统计要能清空） */
  let custom = '';
  try {
    const mod = require('./../plugins/' + m.dir + '/index.js');
    if (typeof mod.admin === 'function') custom = mod.admin({ settings: s.settings, s });
  } catch (e) {
    custom = `<p class="anote err">插件后台加载失败：${esc(e && e.message)}</p>`;
  }

  return `<section class="acard aplug" id="pl-${esc(m.key)}">
  <div class="acard-h">
    <h2>${esc(m.name)}</h2>
    <span class="atag ${on ? 'publish' : 'draft'}">${on ? '已启用' : '未启用'}</span>
    ${m.enabledByDefault === false && !s.configured ? '<span class="amuted asmall">（默认关闭）</span>' : ''}
  </div>
  <div class="acard-b">
    <p class="aplug-desc">${esc(m.desc || '')}</p>

    <form method="post" action="/admin/corp/plugin/do">
      <input type="hidden" name="op" value="save">
      <input type="hidden" name="plugin" value="${esc(m.key)}">
      <div class="afield tight"><label class="achk">
        <input type="hidden" name="enabled" value="">
        <input type="checkbox" name="enabled" value="1"${on ? ' checked' : ''}> 启用这个插件
      </label></div>
      ${slotSel}
      ${settingFields}
      <button class="abtn primary abtn-sm" type="submit">保存</button>
    </form>

    ${custom ? `<div class="aplug-custom"><h3 class="aplug-h3">数据</h3>${custom}</div>` : ''}

    <p class="amuted asmall" style="margin:12px 0 0;line-height:1.7">
      关掉只是不显示，<b>数据一件都不会删</b>；再打开原来的还在。
    </p>
  </div>
</section>`;
}

function pluginsPage(ctx) {
  const q = ctx.url.searchParams;
  const msg = String(q.get('msg') || '');
  const err = String(q.get('err') || '');

  let list = [];
  try { list = P.all(); } catch (e) { list = []; }

  const on = list.filter(x => x.enabled);
  const off = list.filter(x => !x.enabled);

  const body = `<h1 class="ah1">插件</h1>
${msg ? `<div class="anote">${esc(msg)}</div>` : ''}
${err ? `<div class="anote err">${esc(err)}</div>` : ''}

<p class="amuted" style="margin:-6px 0 18px;line-height:1.75">
  插件是<b>站点里的一小块功能</b>，装上就有，关掉就消失，位置能改。
  和「模块」不一样：模块是多一个频道，插件只是多一块内容。
</p>

<div class="acols">
  <div>
    <h2 class="aplug-group">已启用 <span class="amuted">${on.length}</span></h2>
    ${on.length ? on.map(card).join('') : '<div class="aempty"><p>还没有启用任何插件。右边挑一个。</p></div>'}
  </div>
  <div>
    <h2 class="aplug-group">可选插件 <span class="amuted">${off.length}</span></h2>
    ${off.length ? off.map(card).join('') : '<div class="aempty"><p>全部装上了。</p></div>'}
  </div>
</div>`;

  return { title: '插件', active: 'plugins', body, wide: true, currentPath: '/admin/corp/plugin' };
}

/**
 * 处理插件的 POST（保存 / 门店增删 / 清空统计）。
 * ★ 一切都从这个函数走，页面里不散写业务逻辑 ——
 *   插件多了以后，五六个入口各写一遍校验必然不一致。
 */
function handlePluginPost(C, body, me) {
  const key = String(body.plugin || '').trim();
  const op = String(body.op || 'save').trim();
  const m = P.manifest(key);
  if (!m) return { redirect: '/admin/corp/plugin?err=' + encodeURIComponent('没有这个插件') };

  /* ── 保存（启用 / 位置 / 设置）── */
  if (op === 'save') {
    /* enabled 用"同名 hidden + checkbox"：不勾时 hidden 提交空串 → 关 */
    const enabled = String(body.enabled || '') === '1';

    /* settings 收集：只收 manifest 声明过的键（manifest 里叫 settings，那是字段定义） */
    const settings = {};
    for (const x of (m.settings || [])) {
      const v = body['s_' + x.k];
      if (v !== undefined) settings[x.k] = String(v).slice(0, 2000);
    }
    const r = P.save(key, { enabled, slot: String(body.slot || ''), settings });
    if (!r.ok) return { redirect: '/admin/corp/plugin?err=' + encodeURIComponent(r.err || '保存失败') };
    return {
      redirect: '/admin/corp/plugin?msg=' + encodeURIComponent(
        '「' + m.name + '」已' + (enabled ? '启用' : '关闭')) + '#pl-' + encodeURIComponent(key),
    };
  }

  /* ── 店铺地址：加 / 删 ── */
  if (key === 'store-address' && (op === 'store-add' || op === 'store-del')) {
    const SA = require('./../plugins/store-address');
    SA.ensure();
    const d = require('./admin-db').open();
    if (op === 'store-del') {
      const id = Number(body.id) || 0;
      if (!id) return { redirect: '/admin/corp/plugin?err=' + encodeURIComponent('没有指定门店') };
      d.prepare('DELETE FROM plugin_store WHERE id=?').run(id);
      return { redirect: '/admin/corp/plugin?msg=' + encodeURIComponent('门店已删除') + '#pl-store-address' };
    }
    const name = String(body.name || '').trim().slice(0, 60);
    if (!name) return { redirect: '/admin/corp/plugin?err=' + encodeURIComponent('门店名不能空') + '#pl-store-address' };
    const num = v => {
      const n = parseFloat(String(v || '').trim());
      return Number.isFinite(n) ? n : null;
    };
    d.prepare(`INSERT INTO plugin_store (name,addr,tel,hours,lat,lng,note,sort,on_)
      VALUES (?,?,?,?,?,?,?,?,1)`).run(
      name,
      String(body.addr || '').trim().slice(0, 200),
      String(body.tel || '').trim().slice(0, 40),
      String(body.hours || '').trim().slice(0, 60),
      num(body.lat), num(body.lng),
      String(body.note || '').trim().slice(0, 200),
      Date.now() % 100000,
    );
    return { redirect: '/admin/corp/plugin?msg=' + encodeURIComponent('已添加门店') + '#pl-store-address' };
  }

  /* ── 简易统计：清空 ── */
  if (key === 'simple-stat' && op === 'stat-clear') {
    require('./../plugins/simple-stat').ensure();
    try {
      require('./admin-db').open().prepare('DELETE FROM plugin_stat_daily').run();
      return { redirect: '/admin/corp/plugin?msg=' + encodeURIComponent('访问记录已清空') + '#pl-simple-stat' };
    } catch (e) {
      return { redirect: '/admin/corp/plugin?err=' + encodeURIComponent('清空失败：' + e.message) };
    }
  }

  /* ── 四个"图片列表"型插件的增删（2026-12-03 · B8）──────────────────
     ★ 它们的后台操作结构完全一样（加一条 / 删一条），所以用一张表驱动，
       不写四套 if。新增同类插件时只要在 TABLE 里加一行。 */
  const LISTY = {
    gallery: { table: 'plugin_gallery', add: 'gal-add', del: 'gal-del', cols: ['url', 'caption'] },
    'cert-wall': { table: 'plugin_cert', add: 'cert-add', del: 'cert-del', cols: ['url', 'caption'] },
    team: { table: 'plugin_team', add: 'team-add', del: 'team-del', cols: ['name', 'title', 'bio', 'photo'] },
    'client-logo': { table: 'plugin_client', add: 'cli-add', del: 'cli-del', cols: ['name', 'logo', 'url'] },
  };
  const spec = LISTY[key];
  if (spec && (op === spec.add || op === spec.del)) {
    try { require('./../plugins/' + key).ensure(); } catch (e) { /* 表已存在 */ }
    const d = require('./admin-db').open();
    if (op === spec.del) {
      d.prepare('DELETE FROM ' + spec.table + ' WHERE id=?').run(Number(body.id) || 0);
      return { redirect: '/admin/corp/plugin?msg=' + encodeURIComponent('已删除') + '#pl-' + key };
    }
    /* 加：只收声明的列；空串也存（空串的行在渲染时按"没数据"跳过） */
    const vals = spec.cols.map(c => String(body[c] == null ? '' : body[c]).trim().slice(0, 400));
    const ph = spec.cols.map(() => '?').join(',');
    d.prepare('INSERT INTO ' + spec.table + ' (' + spec.cols.join(',') + ',sort,on_) VALUES (' + ph + ',?,1)')
      .run(...vals, Date.now() % 100000);
    return { redirect: '/admin/corp/plugin?msg=' + encodeURIComponent('已添加') + '#pl-' + key };
  }

  return { redirect: '/admin/corp/plugin?err=' + encodeURIComponent('不认识的操作：' + op) };
}

module.exports = { pluginsPage, handlePluginPost };

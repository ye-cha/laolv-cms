'use strict';

const { esc, icon, notice } = require('./admin');

const ACC = (process.env.ACCOUNTD || 'http://127.0.0.1:3200').replace(/\/$/, '');
const TIMEOUT = Number(process.env.ACC_TIMEOUT_MS || 1500);
const TIME = require('./time');        // unix 秒 → 北京时间（唯一真源）

const ROLES = [
  { key: 'admin', name: '超级管理员', desc: '全部权限，含装/卸模块、管用户、改设置' },
  { key: 'editor', name: '编辑', desc: '管所有内容与评论、审帖；不能改设置、不能管用户' },
  { key: 'author', name: '作者', desc: '只写自己的文章、传图；不能审评论' },
  { key: 'viewer', name: '只读', desc: '只能看后台数据，所有写操作隐藏' },
];
const ROLE_LABEL = Object.fromEntries(ROLES.map(r => [r.key, r.name]));

let ACC_MODE = null;        // null | 'raw' | 'strip'

function accCandidates(path) {
  const p = String(path || '');
  const strip = p.replace(/^\/api(?=\/)/, '');
  return strip === p ? [p] : [p, strip];
}

async function accFetch(cookie, method, fullPath, body) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), TIMEOUT);
  try {
    const r = await fetch(ACC + fullPath, {
      method,
      signal: ctl.signal,
      headers: {
        accept: 'application/json',
        cookie: String(cookie || '').slice(0, 4000),
        ...(body ? { 'content-type': 'application/json' } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    const j = await r.json().catch(() => null);
    return { status: r.status, json: j };
  } catch (e) {
    return { status: 0, json: null, offline: true };
  } finally {
    clearTimeout(t);
  }
}

async function acc(cookie, method, path, body) {
  const cands = accCandidates(path);
  let r = null;

  if (ACC_MODE) {
    r = await accFetch(cookie, method, ACC_MODE === 'strip' ? cands[cands.length - 1] : cands[0], body);
  } else {
    for (let i = 0; i < cands.length; i++) {
      const one = await accFetch(cookie, method, cands[i], body);
      if (one.offline) return { ok: false, err: '账号服务连不上', offline: true };
      if (one.status !== 404) {
        ACC_MODE = i === 0 ? 'raw' : 'strip';
        r = one;
        break;
      }
      r = one;   // 全 404 时留最后一个，下面报"没有这个接口"
    }
  }

  if (!r) return { ok: false, err: '账号服务连不上', offline: true };
  if (r.offline) return { ok: false, err: '账号服务连不上', offline: true };
  const j = r.json;
  if (!j) return { ok: false, err: '账号服务没有正常返回' };
  if (r.status === 401) return { ok: false, err: '登录已过期，请重新登录' };
  if (r.status === 403) return { ok: false, err: '账号服务说你不是管理员' };
  if (r.status === 404) return { ok: false, err: '账号服务没有这个接口（版本不匹配？）' };
  return j;
}


async function fetchUsers(cookie, q) {
  /* ★ 独立站（AUTH_LOCAL=1）：用户在本库，不问账号中心。 */
  if (String(process.env.AUTH_LOCAL || '') === '1') {
    return require('./admin-users-local').fetchUsers(cookie, q);
  }
  const p = new URLSearchParams();
  if (q.kw) p.set('kw', q.kw);
  if (q.status) p.set('status', q.status);
  const j = await acc(cookie, 'GET', '/api/admin/users' + (p.toString() ? '?' + p : ''));
  if (!j || !j.ok) return { ok: false, err: (j && j.err) || '取不到用户列表', offline: !!(j && j.offline) };
  return { ok: true, users: j.users || [], pending: Number(j.pending || 0) };
}

async function act(cookie, form) {
  /* ★ 同上：所有用户操作写本库。form.meId 用来拦"删除自己"。 */
  if (String(process.env.AUTH_LOCAL || '') === '1') {
    return require('./admin-users-local').act(cookie, form);
  }
  const op = String(form.op || '');
  const id = Number(form.id) || 0;

  if (op === 'approve') return pick(await acc(cookie, 'PATCH', `/api/admin/users/${id}`, { approved: 1 }), '已通过审核');
  if (op === 'reject') return pick(await acc(cookie, 'PATCH', `/api/admin/users/${id}`, { approved: 0 }), '已驳回');
  if (op === 'disable') return pick(await acc(cookie, 'PATCH', `/api/admin/users/${id}`, { status: 'disabled' }), '已停用');
  if (op === 'enable') return pick(await acc(cookie, 'PATCH', `/api/admin/users/${id}`, { status: 'active' }), '已启用');
  if (op === 'role') {
    const role = String(form.role || '');
    if (!ROLE_LABEL[role]) return { ok: false, err: '角色不对' };
    return pick(await acc(cookie, 'PATCH', `/api/admin/users/${id}`, { role }), `已改为「${ROLE_LABEL[role]}」`);
  }
  if (op === 'resetpw') {
    const r = await acc(cookie, 'PATCH', `/api/admin/users/${id}`, { pw: String(form.pw || '') });
    if (!r || !r.ok) return { ok: false, err: (r && r.err) || '重置失败' };
    return r.password
      ? { ok: true, msg: `新密码已生成，只显示这一次：${r.password}`, strong: true }
      : { ok: true, msg: '密码已重置' };
  }
  if (op === 'delete') {
    if (String(form.confirm || '') !== 'delete') return { ok: false, err: '删除要勾选确认' };
    return pick(await acc(cookie, 'DELETE', `/api/admin/users/${id}`, null), '已删除');
  }
  if (op === 'create') {
    const r = await acc(cookie, 'POST', '/api/admin/users', {
      username: String(form.username || '').trim(),
      email: String(form.email || '').trim(),
      nickname: String(form.nickname || '').trim(),
      role: String(form.role || 'user'),
      pw: String(form.pw || ''),
    });
    if (!r || !r.ok) return { ok: false, err: (r && r.err) || '创建失败' };
    return r.password
      ? {
        ok: true, msg: `已创建，初始密码只显示这一次：${r.password}`, strong: true,
        /* ★ P0-12：把口令本身也带出来，装站向导要在"装好了"那屏显示一次。
           原来只有 msg 里有，调用方 parse 字符串取密码 —— 那种写法迟早出错。 */
        password: r.password, mustChangePw: r.mustChangePw !== false,
      }
      : { ok: true, msg: '已创建', mustChangePw: false };
  }
  return { ok: false, err: '不认识的操作' };
}

function pick(r, okMsg) {
  if (!r || !r.ok) return { ok: false, err: (r && r.err) || '操作失败' };
  return { ok: true, msg: okMsg };
}


/* ★ 直接用 TIME.fromSec，不要自己 new Date(ts*1000).toISOString() ——
   那得到的是 UTC 时间（容器跑 UTC），后台显示会少 8 小时。 */
function fmtTs(ts) {
  return TIME.fromSec(ts);
}

function createdOf(u) {
  if (!u) return 0;
  return u.createdAt || u.created_at || 0;
}


function actForm(op, fields, label, cls) {
  const hidden = Object.entries(fields || {})
    .map(([k, v]) => `<input type="hidden" name="${esc(k)}" value="${esc(String(v))}">`).join('');
  return `<form method="post" action="/admin/users/do" class="ainline">${hidden}
    <button type="submit" name="op" value="${esc(op)}"${cls ? ` class="${esc(cls)}"` : ''}>${esc(label)}</button>
  </form>`;
}

/** 「现在确认」按钮：走一遍 WebAuthn 验证，成功后有 5 分钟窗口 */
function gateScript() {
  return `
<script>
(function () {
  var btn = document.getElementById('dev-confirm');
  if (!btn) return;
  var said = document.getElementById('dev-said');
  function say(t, bad) { if (said) { said.textContent = t; said.style.color = bad ? '#c0392b' : '#2f7d32'; } }
  function post(u, b) {
    return fetch(u, { method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'same-origin', body: JSON.stringify(b || {}) })
      .then(function (r) { return r.json().catch(function () { return { ok: false, err: '服务没有返回 JSON' }; }); });
  }
  function b64u(buf) {
    var s = '', a = new Uint8Array(buf);
    for (var i = 0; i < a.length; i++) s += String.fromCharCode(a[i]);
    return btoa(s).replace(/\\+/g, '-').replace(/\\//g, '_').replace(/=+$/, '');
  }
  function unb64u(s) {
    s = String(s).replace(/-/g, '+').replace(/_/g, '/');
    while (s.length % 4) s += '=';
    var bin = atob(s), a = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) a[i] = bin.charCodeAt(i);
    return a;
  }
  btn.addEventListener('click', function () {
    btn.disabled = true;
    say('等一下…');
    post('/account-api/device/verify/options', { action: 'admin_users' }).then(function (o) {
      if (!o.ok) throw new Error(o.err || '拿不到验证挑战');
      var pk = o.publicKey;
      pk.challenge = unb64u(pk.challenge);
      pk.allowCredentials = (pk.allowCredentials || []).map(function (c) { return { type: c.type, id: unb64u(c.id) }; });
      return navigator.credentials.get({ publicKey: pk }).then(function (cred) {
        var res = cred.response;
        return post('/account-api/device/verify', {
          challengeId: o.challengeId, action: 'admin_users',
          credId: cred.id || b64u(cred.rawId),
          clientDataJSON: b64u(res.clientDataJSON),
          authenticatorData: b64u(res.authenticatorData),
          signature: b64u(res.signature),
        });
      });
    }).then(function (v) {
      if (!v || !v.ok) throw new Error((v && v.err) || '验证没通过');
      btn.textContent = '已确认';
      btn.disabled = true;
      say('5 分钟内不用再确认');
    }).catch(function (e) {
      btn.disabled = false;
      if (e && e.name === 'NotAllowedError') say('取消了，或者这台设备没有可用的指纹 / 面容', true);
      else say((e && e.message) || '确认没成功', true);
    });
  });
})();
</script>`;
}

/**
 * 单个用户的操作页（/admin/users/:id）。
 *
 * 为什么单独一页而不是列表里的浮层：
 *   改角色、重置密码、删除用户这三件事各要填字段。塞进列表的 `<details>` 浮层里
 *   会同时存在 21 个浮层，点开一个盖住三行，滚动一下就跑，保存后整页刷新又丢了位置。
 *   规范 §4.1 写的是：≥3 个字段或分几步填 → 独立页面（与 WordPress 的 user-edit.php 同款）。
 *
 * 数据从哪来：accountd 只提供"列表"，没有"按 id 取一个"。一页最多几十个账号，
 * 取全量再挑一个，比为拿一个字段新开一个接口划算（返回的数据完全一样）。
 */
function userPage(ctx, id) {
  const list = ctx.userList || { ok: false, err: '没取到数据' };
  if (!list.ok) {
    return {
      title: '用户', active: 'users', wide: true, currentPath: '/admin/users',
      body: `<div class="ahead"><h1 class="ah1">用户</h1>
  <a class="abtn abtn-ghost" href="/admin/users">← 回到用户列表</a></div>
${notice('err', list.err || '取不到用户数据')}`,
    };
  }

  const u = (list.users || []).find(x => Number(x.id) === Number(id));
  if (!u) {
    return {
      title: '用户', active: 'users', wide: true, currentPath: '/admin/users',
      body: `<div class="ahead"><h1 class="ah1">用户</h1>
  <a class="abtn abtn-ghost" href="/admin/users">← 回到用户列表</a></div>
${notice('err', '这个账号不存在，可能刚被删了。')}`,
    };
  }

  const pending = !!u.pending;
  const disabled = u.status === 'disabled';
  const statusTag = pending ? '<span class="atag draft">待审核</span>'
    : disabled ? '<span class="atag trash">已停用</span>'
      : '<span class="atag publish">正常</span>';

  const hidden = `<input type="hidden" name="id" value="${u.id}">`;

  const body = `
<div class="ahead">
  <h1 class="ah1">${esc(u.username || '')}</h1>
  ${statusTag}
  <a class="abtn abtn-ghost" style="margin-left:auto" href="/admin/users">← 回到用户列表</a>
</div>

<div class="acols">
  <section class="acard">
    <div class="acard-h"><h2>账号</h2></div>
    <div class="acard-b">
      <dl class="adl">
        <dt>用户名</dt><dd>${esc(u.username || '—')}</dd>
        <dt>昵称</dt><dd>${esc(u.nickname || '—')}</dd>
        <dt>邮箱</dt><dd>${esc(u.email || '—')}</dd>
        <dt>角色</dt><dd>${esc((ROLES.find(r => r.key === u.role) || {}).name || u.role || '—')}</dd>
        <dt>状态</dt><dd>${statusTag}</dd>
        <dt>注册</dt><dd>${esc(fmtTs(createdOf(u)))}</dd>
        ${u.site_name ? `<dt>申请站点</dt><dd>${esc(u.site_name)}</dd>` : ''}
        ${u.site_url ? `<dt>站点地址</dt><dd><a class="alink" href="${esc(u.site_url)}" target="_blank" rel="noopener">${esc(u.site_url)}</a></dd>` : ''}
        ${u.apply_reason ? `<dt>申请理由</dt><dd>${esc(u.apply_reason)}</dd>` : ''}
      </dl>
      <p class="amuted ahint">账号真源在统一账号中心，这里改的就是真源，不另存一份。</p>
    </div>
  </section>

  <section class="acard">
    <div class="acard-h"><h2>操作</h2></div>
    <div class="acard-b">
      ${pending ? `
      <div class="afield tight">
        <label>审核</label>
        <div class="ainline">
          <form method="post" action="/admin/users/do">${hidden}
            <button type="submit" name="op" value="approve" class="abtn abtn-sm">通过</button></form>
          <form method="post" action="/admin/users/do" data-confirm="驳回 ${esc(u.username || '')} 的注册申请？">
            ${hidden}<button type="submit" name="op" value="reject" class="abtn abtn-ghost abtn-sm">驳回</button></form>
        </div>
      </div>` : ''}

      <div class="afield tight">
        <label>角色</label>
        <form method="post" action="/admin/users/do" class="ainline">
          ${hidden}
          <select name="role">
            ${ROLES.map(r => `<option value="${r.key}"${u.role === r.key ? ' selected' : ''}>${esc(r.name)}</option>`).join('')}
          </select>
          <button type="submit" name="op" value="role" class="abtn abtn-sm">保存角色</button>
        </form>
      </div>

      <div class="afield tight">
        <label>重置密码<span class="amuted"> — 留空自动生成一个</span></label>
        <form method="post" action="/admin/users/do" class="ainline">
          ${hidden}
          <input type="text" name="pw" autocomplete="new-password" placeholder="留空=自动生成">
          <button type="submit" name="op" value="resetpw" class="abtn abtn-sm">重置</button>
        </form>
      </div>

      <div class="afield tight">
        <label>账号状态</label>
        <div class="ainline">
          ${disabled
            ? `<form method="post" action="/admin/users/do">${hidden}
                 <button type="submit" name="op" value="enable" class="abtn abtn-sm">启用</button></form>`
            : `<form method="post" action="/admin/users/do" data-confirm="停用 ${esc(u.username || '')}？停用后他登不进来，数据都还在。">
                 ${hidden}<button type="submit" name="op" value="disable" class="abtn abtn-ghost abtn-sm">停用</button></form>`}
        </div>
      </div>

      <hr style="border:0;border-top:1px solid var(--line);margin:16px 0">
      <p class="amuted" style="margin:0 0 8px;line-height:1.6">
        删除是<b>不可逆</b>的：账号、会话、登记的设备一起没。只想让他登不进来，用上面的「停用」。
      </p>
      <form method="post" action="/admin/users/do" class="astack adanger"
        data-confirm="永久删除 ${esc(u.username || '')}？账号、登录会话、登记的设备都会删掉，无法恢复。">
        ${hidden}
        <label class="albl"><input type="checkbox" name="confirm" value="delete" required> 我确认删除这个账号</label>
        <button type="submit" name="op" value="delete" class="abtn abtn-danger">删除用户</button>
      </form>
    </div>
  </section>
</div>`;

  return { title: u.username || '用户', active: 'users', body, wide: true, currentPath: '/admin/users' };
}

function page(ctx) {
  const url = ctx.url;
  const q = url.searchParams;
  const kw = q.get('kw') || '';
  const status = q.get('status') || '';
  const list = ctx.userList || { ok: false, err: '没取到数据' };

  const tabs = [
    ['', '全部'], ['pending', '待审核'], ['active', '正常'], ['disabled', '已停用'],
  ].map(([k, label]) => {
    const href = '/admin/users' + (k ? `?status=${k}` : '');
    return `<a class="atab${status === k ? ' on' : ''}" href="${esc(href)}">${esc(label)}</a>`;
  }).join('');

  const filter = `<form class="afilter" method="get" action="/admin/users">
    <input type="search" name="kw" value="${esc(kw)}" placeholder="搜账号、邮箱、昵称、网址">
    ${status ? `<input type="hidden" name="status" value="${esc(status)}">` : ''}
    <button type="submit" class="abtn abtn-ghost">搜索</button>
    ${kw || status ? '<a class="abtn abtn-ghost" href="/admin/users">清空</a>' : ''}
  </form>`;

  if (!list.ok) {
    const offline = !!list.offline;
    const expired = /登录已过期/.test(String(list.err || ''));

    const head = offline ? '账号服务连不上'
      : expired ? '登录已过期'
        : '取不到用户列表';

    const why = offline
      ? `用户数据在统一账号中心（accountd），它现在没有响应。
         这一页只是<b>读不到</b>，不影响前台登录 —— 已经登录的人一切照常。
         <br>先确认账号服务在运行；如果是刚重启，等几秒刷新本页即可。`
      : expired
        ? `读取用户列表需要管理员身份，而这次请求没有被账号中心认出来（会话可能已过期）。
           重新登录一次再来打开这一页 —— 不需要重启任何服务。`
        : `账号中心回了一个错误：<code>${esc(String(list.err || '原因不明'))}</code>。
           这一页只是读不到列表，前台不受影响。如果反复出现，把这句话原样记下来。`;

    const acts = offline
      ? `<a class="abtn" href="/admin/users">刷新</a>
         <a class="abtn abtn-ghost" href="/my" target="_blank" rel="noopener">去账号中心</a>`
      : expired
        ? `<a class="abtn" href="/login?back=${encodeURIComponent('/admin/users')}">重新登录</a>
           <a class="abtn abtn-ghost" href="/admin/users">刷新</a>`
        : `<a class="abtn" href="/admin/users">刷新</a>
           <a class="abtn abtn-ghost" href="/my" target="_blank" rel="noopener">去账号中心</a>`;

    return {
      title: '用户', active: 'users', currentPath: '/admin/users', wide: true,
      body: `<div class="ahead"><h1 class="ah1">用户</h1></div>
${notice('err', list.err || '取不到用户列表')}
<section class="acard">
  <div class="acard-h"><h2>${esc(head)}</h2></div>
  <div class="acard-b">
    <p class="amuted" style="margin:0 0 16px;line-height:1.75">${why}</p>
    ${acts}
  </div>
</section>`,
    };
  }

  const rows = (list.users || []).map(u => {
    const pending = !u.approved;
    const disabled = u.status === 'disabled';
    const statusTag = pending ? '<span class="atag draft">待审核</span>'
      : disabled ? '<span class="atag draft">已停用</span>'
        : '<span class="atag publish">正常</span>';
    const role = ROLE_LABEL[u.role] || esc(u.role || 'user');

    const quick = pending
      ? actForm('approve', { id: u.id }, '通过', 'abtn abtn-sm')
      : (disabled ? actForm('enable', { id: u.id }, '启用', 'abtn abtn-ghost abtn-sm')
        : actForm('disable', { id: u.id }, '停用', 'abtn abtn-ghost abtn-sm'));

    /* 「更多」浮层 → 一个「编辑」链接（去 /admin/users/:id 独立页）。
     *
     * 老吕 2026-11-25：「后台所有的操作方式统一。」
     * 这里原来是 `<details>` + position:absolute 的浮层，一页 21 个；
     * 罗列的是改角色 / 重置密码 / 删除用户 —— 每样都要填字段。
     * 按后台规范 §4.1：≥3 个字段或分几步填的动作走独立页面。
     * 列表里只留「一个动作一个按钮」（通过 / 驳回 / 停用 / 启用），
     * 要填东西的统一进详情页。 */
    const more = `<a class="abtn abtn-ghost abtn-sm" href="/admin/users/${u.id}">编辑</a>`;

    return `<tr>
  <td><b>${esc(u.username || '')}</b>${u.nickname && u.nickname !== u.username ? `<span class="amuted"> · ${esc(u.nickname)}</span>` : ''}</td>
  <td class="amuted">${esc(u.email || '—')}</td>
  <td>${statusTag}</td>
  <td>${role}</td>
  <td class="amuted">${esc(fmtTs(createdOf(u)))}</td>
  <td class="aright aact">${quick}${more}</td>
</tr>`;
  }).join('');

  const empty = `<tr><td colspan="6" class="aempty">
    没有符合条件的用户${kw ? `（搜的是「${esc(kw)}」）` : ''}。
    ${kw ? '<a href="/admin/users">看看全部</a>' : '可以在这里直接给同事开一个账号，或者等别人注册。'}
  </td></tr>`;

  const scopeNote = `<p class="amuted asmall" style="margin:0 0 12px;line-height:1.75">
    <b>这一页是全部注册账号</b>，七个频道共用同一套（论坛、博客集、统计、账号中心都认这里的账号）。
    论坛里发言过的名字也都在这 —— 每个名字都对应一个真账号，不是另建的一套名单。
    论坛页脚把发过言的那些叫「参与者」，那个数只会 ≤ 这里的总数（有人注册了还没说话）。
  </p>`;

  /* 设备管控开着的时候，这一页的操作（改角色 / 停用 / 删除）都要过 L3 —— 现场按一次指纹。
   *
   * 但表单是普通的 POST，遇到 403 会整页跳回来只显示一句"需要按一下指纹"，
   * 而页面上根本没有按的地方 —— 那等于把这一页弄坏了。
   * 所以在页面顶部给一个「现在确认」：验证一次，后面 5 分钟内所有敏感操作直接过。
   *
   * 判据来自 accountd 的 /api/device/state 里的 enforce（真源在那边，不在前端猜）。 */
  const devRaw = (ctx.deviceState && ctx.deviceState.ok) ? ctx.deviceState.state : null;
  const devEnforce = !!(devRaw && devRaw.enforce);
  const devList = ((devRaw && devRaw.devices) || []).filter(d => !d.revoked);
  const gate = !devEnforce ? '' : (devList.length
    ? `<div class="acard" style="border-color:#cfdcf7;background:#f6f9ff">
  <div class="acard-b" style="display:flex;gap:12px;align-items:center;flex-wrap:wrap;padding:14px 18px">
    <span style="flex:1;min-width:240px;line-height:1.7">改角色、停用、删除用户这些操作，要先确认是你本人。
      <span class="amuted">确认一次，5 分钟内不用再确认。</span></span>
    <button type="button" class="abtn" id="dev-confirm">现在确认</button>
    <span id="dev-said" class="amuted"></span>
  </div>
</div>`
    : `<div class="acard" style="border-color:#f0d9a8;background:#fffbf0">
  <div class="acard-b" style="padding:14px 18px;line-height:1.7">这台设备还没登记，改角色 / 停用 / 删除都做不了。
    <a href="/admin/security">去「安全」页登记这台设备</a>。</div>
</div>`);

  const body = `<div class="ahead">
  <h1 class="ah1">用户</h1>
  <span class="amuted">${(list.users || []).length} 个${list.pending ? ` · <a href="/admin/users?status=pending">${list.pending} 个待审核</a>` : ''}</span>
</div>

${gate}

<section class="acard">
  <div class="acard-h">
    <h2>全部用户</h2>
    <span class="amuted">账号真源在统一账号中心，这里直接管，不另存一份</span>
  </div>
  <div class="acard-b">
    <div class="atabs">${tabs}</div>
    ${filter}
    ${scopeNote}
    <div class="atable-wrap">
      <table class="atable">
        <thead><tr>
          <th>账号</th><th>邮箱</th><th>状态</th><th>角色</th><th>注册时间</th><th class="aright">操作</th>
        </tr></thead>
        <tbody>${rows || empty}</tbody>
      </table>
    </div>
  </div>
</section>

<section class="acard">
  <div class="acard-h"><h2>直接开一个账号</h2></div>
  <div class="acard-b">
    <p class="amuted" style="margin:0 0 14px;line-height:1.75">
      给同事或客户开通，不用等他自己注册。密码留空就自动生成一个，只在添加后显示一次。
    </p>
    <form method="post" action="/admin/users/do" class="agrid2">
      <label class="albl">账号<input type="text" name="username" required placeholder="2~50 位，不能含空格"></label>
      <label class="albl">邮箱<input type="email" name="email" placeholder="可留空"></label>
      <label class="albl">昵称<input type="text" name="nickname" placeholder="可留空，默认用账号名"></label>
      <label class="albl">角色
        <select name="role">
          ${ROLES.map(r => `<option value="${r.key}"${r.key === 'author' ? ' selected' : ''}>${esc(r.name)}</option>`).join('')}
        </select>
      </label>
      <label class="albl">初始密码<input type="text" name="pw" autocomplete="new-password" placeholder="留空=自动生成"></label>
      <div class="albl"><span>&nbsp;</span><button type="submit" name="op" value="create" class="abtn">添加用户</button></div>
    </form>
  </div>
</section>`;

  return { title: '用户', active: 'users', body: body + gateScript(), wide: true, currentPath: '/admin/users' };
}

function rolesPage(ctx) {
  const can = {
    admin: ['全部内容与评论', '管用户、改角色', '装/卸模块', '改设置、看审计', '备份与恢复'],
    editor: ['全部内容与评论', '审帖、处理举报', '—', '—', '—'],
    author: ['只写自己的文章、传图', '—', '—', '—', '—'],
    viewer: ['只能看后台数据', '—', '—', '—', '—'],
  };

  const rows = ROLES.map(r => `<tr>
  <td><b>${esc(r.name)}</b><br><span class="amuted">${esc(r.key)}</span></td>
  <td>${esc(r.desc)}</td>
</tr>`).join('');

  const matrix = `<table class="atable">
    <thead><tr><th>能力</th>${ROLES.map(r => `<th class="aright">${esc(r.name)}</th>`).join('')}</tr></thead>
    <tbody>
      ${['内容与评论', '用户与角色', '模块与设置', '审计', '备份恢复'].map((cap, i) => `<tr>
        <td>${esc(cap)}</td>
        ${ROLES.map(r => {
    const v = can[r.key][i] || '—';
    return `<td class="aright ${v === '—' ? 'amuted' : ''}">${v === '—' ? '—' : '✓'}</td>`;
  }).join('')}
      </tr>`).join('')}
    </tbody>
  </table>`;

  const body = `<div class="ahead"><h1 class="ah1">角色与权限</h1></div>

${notice('info', '权限判定在服务端 —— 前端隐藏菜单只是不碍眼，不是安全。越权访问会拿到 403 页，页面里会写清"需要什么角色、你现在是什么角色"。')}

<section class="acard">
  <div class="acard-h"><h2>四级角色</h2><span class="amuted">够用且说得清 —— 再多一级等于让人猜</span></div>
  <div class="acard-b">
    <div class="atable-wrap"><table class="atable">
      <thead><tr><th>角色</th><th>能做什么</th></tr></thead>
      <tbody>${rows}</tbody>
    </table></div>
  </div>
</section>

<section class="acard">
  <div class="acard-h"><h2>能力矩阵</h2></div>
  <div class="acard-b">
    <div class="atable-wrap">${matrix}</div>
    <p class="amuted" style="margin:14px 0 0;line-height:1.75">
      ★ <b>最后一个超级管理员不能被降级或删除</b> —— 这条保护在账号服务里，
      后台只负责把它的话原样转给你，不另写一套判断（两套判断迟早会不一致）。
    </p>
  </div>
</section>

<section class="acard">
  <div class="acard-h"><h2>改谁的角色</h2></div>
  <div class="acard-b">
    <p class="amuted" style="margin:0 0 14px">在 <a href="/admin/users">用户列表</a> 每一行的「更多」里改。</p>
    <a class="abtn abtn-ghost" href="/admin/users">去用户列表</a>
  </div>
</section>`;

  return { title: '角色与权限', active: 'users', body, wide: true, currentPath: '/admin/users/roles' };
}

module.exports = {
  page, userPage, rolesPage, fetchUsers, act, acc, ACC, ROLES, ROLE_LABEL,
  fmtTs, createdOf,
};

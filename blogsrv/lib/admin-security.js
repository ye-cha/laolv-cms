'use strict';

const TIME = require('./time');

const esc = s => String(s == null ? '' : s)
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;').replace(/'/g, '&#39;');

const LEVEL_TEXT = {
  2: '常规（能改密码、改自己资料）',
  3: '全部（含删用户、改别人的权限）',
};

function deviceRow(d) {
  const dead = !!d.revoked_at || !!d.revoked;
  const used = d.last_used_at || d.lastUsedAt;
  return `<tr class="${dead ? 'is-off' : ''}">
  <td><b>${esc(d.label || '未命名设备')}</b>${dead ? ' <span class="amuted">（已停用）</span>' : ''}</td>
  <td class="amuted asmall">${esc(LEVEL_TEXT[d.level] || ('第 ' + d.level + ' 级'))}</td>
  <td class="amuted asmall">${used ? esc(TIME.bj(used)) : '还没用过'}</td>
  <td>${dead ? '' : `<button class="abtn abtn-danger" data-revoke="${esc(d.id)}">停用</button>`}</td>
</tr>`;
}

function page(ctx) {
  const ds = ctx.deviceState || null;
  const state = ds && ds.ok ? ds.state : null;

  const offline = `<div class="acard"><div class="acard-h"><h2>拿不到设备状态</h2></div>
  <div class="acard-b"><p class="amuted asmall" style="margin:0;line-height:1.8">
    账号服务的接口没连上，所以这段先空着。下面的登记按钮暂时不能用 —— 请稍后刷新。
    如果你的密码还能正常使用，问题不在这里，是这个页面取数失败。
  </p></div></div>`;

  const devices = state ? (state.devices || []).filter(d => !d.revoked) : [];
  const hasDevice = state ? !!state.hasDevice : false;
  const verified = state && state.verified;

  const head = `<div class="ahead">
  <h1>安全</h1>
  <p class="amuted asmall" style="margin:4px 0 0;line-height:1.8;max-width:56em">
    改密码、删用户这类操作会让别人进不来或者东西回不来，所以系统要求
    <b>先确认是你本人</b>。办法是把你的设备登记一次：登记之后按一下指纹（或面容、
    Windows Hello、手机确认）就够了，不用记额外的东西，也不用每次都做。
  </p>
</div>`;

  const stateCard = !state ? offline : `<div class="acard">
  <div class="acard-h">
    <h2>这台设备</h2>
    <span class="amuted asmall">${hasDevice ? '已登记' : '还没登记'}</span>
  </div>
  <div class="acard-b">
    <p class="amuted asmall" style="margin:0 0 12px;line-height:1.8">
      ${hasDevice
      ? '这台设备已经登记过了。改密码这类操作会直接通过；删用户这类不可逆的操作，会让你按一下指纹确认。'
      : '还没登记。登记一次之后，改密码、删用户这些操作就能正常做了 —— 否则系统会拦住它们。'}
    </p>
    <div style="display:flex;gap:10px;flex-wrap:wrap;align-items:center">
      <button class="abtn abtn-primary" id="btn-register">${hasDevice ? '再加一台设备' : '登记这台设备'}</button>
      <span class="amuted asmall" id="reg-hint">${hasDevice ? '换电脑、换手机时用这个' : '会用你系统里已有的指纹 / 面容 / Windows Hello'}</span>
    </div>
    ${verified ? `<p class="amuted asmall" style="margin:12px 0 0">
      刚刚验证过，${Math.max(0, Math.round(verified.remain / 60))} 分钟内再做同类操作不会重复问。
    </p>` : ''}
  </div>
</div>`;

  const listCard = `<div class="acard">
  <div class="acard-h"><h2>已登记的设备</h2><span class="amuted asmall">${devices.length} 台</span></div>
  <div class="acard-b">
    ${devices.length ? `<table class="atable"><thead><tr>
      <th>设备</th><th>能做</th><th>最后使用</th><th></th>
    </tr></thead><tbody>${devices.map(deviceRow).join('')}</tbody></table>`
      : '<p class="amuted asmall" style="margin:0">还没有设备。上面那个按钮登记一台。</p>'}
    <p class="amuted asmall" style="margin:14px 0 0;line-height:1.8">
      停用一台设备之后，它就再也做不了上面的操作。
      <b>如果所有设备都丢了</b>（换电脑、手机重置），在服务器上跑
      <code>docker compose exec accountd node tools/device-cli.js revoke-all --user 你的账号名</code>，
      再用密码登录重新登记 —— 这一步只能从服务器做，所以别把 SSH 关掉。
    </p>
  </div>
</div>`;

  const levelCard = `<div class="acard">
  <div class="acard-h"><h2>哪些操作要验证</h2></div>
  <div class="acard-b">
    <table class="atable"><tbody>
      <tr><td style="width:9em"><b>看、写内容</b></td>
          <td class="amuted asmall">发文章、审评论、改主题 —— <b>不用验证</b>，登录就行</td></tr>
      <tr><td><b>改自己的密码 / 资料</b></td>
          <td class="amuted asmall">要设备登记过。<b>不弹窗、不按指纹</b>（只确认"是你登记的机器"）</td></tr>
      <tr><td><b>删用户 / 改别人权限 / 重置别人密码</b></td>
          <td class="amuted asmall">要设备登记过 <b>+ 当场按一下指纹</b>。5 分钟内做同类操作不重复问</td></tr>
    </tbody></table>
    <p class="amuted asmall" style="margin:14px 0 0;line-height:1.8">
      为什么分两档：改自己的密码弄坏了还能找回；删掉别人的账号找不回来。
      对不可逆的事多问一句，对可逆的事不打扰 —— 这就是全部分级依据。
    </p>
  </div>
</div>`;

  const body = `${head}${stateCard}${listCard}${levelCard}
<script>
(function () {
  var AREA = document.querySelector('.acard') ? document.querySelector('.acard').parentNode : document.body;

  function b64u(buf) {
    var s = btoa(String.fromCharCode.apply(null, new Uint8Array(buf)));
    return s.replace(/\\+/g, '-').replace(/\\//g, '_').replace(/=+$/, '');
  }
  function unb64u(s) {
    s = String(s).replace(/-/g, '+').replace(/_/g, '/');
    while (s.length % 4) s += '=';
    var bin = atob(s), out = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out.buffer;
  }
  function say(msg, bad) {
    var el = document.getElementById('reg-hint');
    if (!el) { alert(msg); return; }
    el.textContent = msg;
    el.style.color = bad ? '#b4232f' : '';
  }
  function post(url, data) {
    return fetch(url, {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(data || {}),
    }).then(function (r) { return r.json().catch(function () { return { ok: false, err: '返回格式不对' }; }); });
  }

  
  var reg = document.getElementById('btn-register');
  if (reg) reg.addEventListener('click', function () {
    if (!window.PublicKeyCredential) {
      say('这个浏览器不支持设备验证。换 Chrome / Edge / Safari 的新版本再试。', true);
      return;
    }
    var pw = prompt('请输入当前密码，确认是你本人\\n（只用来确认身份，不会存下来）');
    if (!pw) return;
    post('/account-api/device/register/options', { password: pw }).then(function (r) {
      if (!r.ok) { say(r.err || '没能开始登记', true); return; }
      var pk = r.publicKey;
      pk.challenge = unb64u(pk.challenge);
      pk.user.id = unb64u(pk.user.id);
      if (pk.excludeCredentials) pk.excludeCredentials = pk.excludeCredentials.map(function (c) {
        return { type: c.type, id: unb64u(c.id) };
      });
      return navigator.credentials.create({ publicKey: pk }).then(function (cred) {
        var res = cred.response;
        return post('/account-api/device/register', {
          challengeId: r.challengeId,
          label: (navigator.platform || '') + ' · ' + new Date().toLocaleDateString('zh-CN'),
          clientDataJSON: b64u(res.clientDataJSON),
          attestationObject: b64u(res.attestationObject),
        });
      }).then(function (r2) {
        if (r2.ok) { location.reload(); }
        else { say(r2.err || '登记没成功', true); }
      });
    }).catch(function (e) {
      if (e && e.name === 'NotAllowedError') say('取消了，或者这台设备没有可用的指纹 / 面容', true);
      else if (e && e.name === 'InvalidStateError') say('这台设备已经登记过了', true);
      else say('登记没成功：' + (e && e.message ? e.message : e), true);
    });
  });

  
  Array.prototype.forEach.call(document.querySelectorAll('[data-revoke]'), function (btn) {
    btn.addEventListener('click', function () {
      var id = btn.getAttribute('data-revoke');
      if (!confirm('停用这台设备？停用之后它就做不了改密码、删用户这些操作了。')) return;
      post('/account-api/device/verify/options', { action: 'revoke_device' }).then(function (o) {
        if (!o.ok) {
          alert(o.err || '需要先验证一下');
          return null;
        }
        var pk = o.publicKey;
        pk.challenge = unb64u(pk.challenge);
        pk.allowCredentials = (pk.allowCredentials || []).map(function (c) {
          return { type: c.type, id: unb64u(c.id) };
        });
        return navigator.credentials.get({ publicKey: pk }).then(function (cred) {
          var res = cred.response;
          return post('/account-api/device/verify', {
            challengeId: o.challengeId, action: 'revoke_device', credId: cred.id || b64u(cred.rawId),
            clientDataJSON: b64u(res.clientDataJSON),
            authenticatorData: b64u(res.authenticatorData),
            signature: b64u(res.signature),
          });
        }).then(function (v) {
          if (!v.ok) { alert(v.err || '验证没通过'); return null; }
          return post('/account-api/devices/' + encodeURIComponent(id) + '/revoke', {});
        }).then(function (r) {
          if (r && r.ok) location.reload();
          else if (r) alert(r.err || '停用失败');
        });
      }).catch(function (e) {
        alert('停用失败：' + (e && e.message ? e.message : e));
      });
    });
  });
})();
</script>`;

  return { title: '安全', active: 'security', body, currentPath: '/admin/security' };
}

module.exports = { page };

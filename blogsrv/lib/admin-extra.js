'use strict';

const path = require('path');
const { esc, icon, notice } = require('./admin');


function auditPage(ctx) {
  const audit = require('./audit');
  const q = ctx.url.searchParams;
  const kw = q.get('q') || '';
  const action = q.get('action') || '';
  const page = Math.max(Number(q.get('page')) || 1, 1);
  const per = 100;

  const r = audit.query({ q: kw, action, limit: per, offset: (page - 1) * per });
  const acts = audit.actions();
  const total = Number(r.total || 0);
  const pages = Math.max(Math.ceil(total / per), 1);

  const qs = (over) => {
    const p = new URLSearchParams();
    if (kw) p.set('q', kw);
    if (action) p.set('action', action);
    for (const [k, v] of Object.entries(over || {})) { if (v) p.set(k, v); else p.delete(k); }
    return '/admin/audit' + (p.toString() ? '?' + p : '');
  };

  const rows = (r.rows || []).map(a => `<tr>
    <td class="amuted asmall anowrap">${esc(a.at)}</td>
    <td><b>${esc(a.actor)}</b></td>
    <td><code class="asmall">${esc(a.action)}</code></td>
    <td>${esc(a.target || '—')}</td>
    <td class="amuted asmall">${esc(a.detail || '')}</td>
  </tr>`).join('');

  const body = `<div class="ahead">
  <h1 class="ah1">操作审计</h1>
  <span class="amuted">共 ${total} 条 · 只记写操作</span>
</div>

${r.ok ? '' : notice('err', r.err || '审计表读不到')}

<section class="acard">
  <div class="acard-h"><h2>记录</h2>
    <span class="amuted">谁在什么时候改了什么 —— 删站点、停用用户这类不可逆操作必须有据可查</span>
  </div>
  <div class="acard-b">
    <form class="afilter" method="get" action="/admin/audit">
      <input type="search" name="q" value="${esc(kw)}" placeholder="搜操作对象、说明、操作者">
      <select name="action">
        <option value="">所有动作</option>
        ${acts.map(a => `<option value="${esc(a.action)}"${action === a.action ? ' selected' : ''}>${esc(a.action)}（${a.n}）</option>`).join('')}
      </select>
      <button type="submit" class="abtn abtn-ghost abtn-sm">筛选</button>
      ${kw || action ? '<a class="abtn abtn-ghost abtn-sm" href="/admin/audit">清空</a>' : ''}
    </form>

    ${rows ? `<div class="atable-wrap"><table class="atable">
      <thead><tr><th>时间</th><th>操作者</th><th>动作</th><th>对象</th><th>说明</th></tr></thead>
      <tbody>${rows}</tbody></table></div>
      ${pages > 1 ? `<div class="apager">
        ${page > 1 ? `<a href="${esc(qs({ page: page - 1 }))}">‹ 上一页</a>` : ''}
        <span class="cur">${page} / ${pages}</span>
        ${page < pages ? `<a href="${esc(qs({ page: page + 1 }))}">下一页 ›</a>` : ''}
      </div>` : ''}`
      : `<div class="aempty"><p>还没有审计记录。</p>
         <p class="amuted asmall">第一次改内容、动用户、删板块之后，这里就会有记录。</p></div>`}
  </div>
</section>

<section class="acard">
  <div class="acard-h"><h2>这里记什么、不记什么</h2></div>
  <div class="acard-b">
    <dl class="adl">
      <dt>记</dt><dd>改内容、删内容、动用户与角色、装/卸模块、改设置、备份与恢复、论坛的板块与帖子动作</dd>
      <dt>不记</dt><dd>看报表、翻列表、搜索 —— 记了就变成访问日志，真正要查的时候得在几万条噪音里捞</dd>
      <dt>不存</dt><dd>密码、Cookie、密钥一律不落库。审计表是给人看的，不能变成第二个凭据库</dd>
    </dl>
  </div>
</section>`;

  return { title: '操作审计', active: 'audit', body, wide: true, currentPath: '/admin/audit' };
}


const DATA_DIR = path.dirname(String(process.env.CONTENT_DB || path.join(__dirname, '..', 'data', 'content.db')));
const DB_FILE = process.env.CONTENT_DB || path.join(__dirname, '..', 'data', 'content.db');

function humanSize(n) {
  const b = Number(n) || 0;
  if (b < 1024) return b + ' B';
  if (b < 1024 * 1024) return (b / 1024).toFixed(0) + ' KB';
  return (b / 1024 / 1024).toFixed(1) + ' MB';
}


function backupPage(ctx) {
  const q = ctx.url.searchParams;
  const made = q.get('made');
  const BA = require('./backup-all');
  const CC = require('./channel-client');
  const INST = require('./installed');
  const list = BA.list();


  const planKeys = [];
  for (const k of INST.installed()) if (k !== 'core' && !planKeys.includes(k)) planKeys.push(k);
  if (!planKeys.includes('account')) planKeys.push('account');

  const plan = planKeys.map(k => {
    const m = CC.META[k] || { name: k, file: '', note: '' };
    const alias = CC.SAME_AS_DIR[k];
    return {
      key: k, name: m.name, file: m.file,
      alias: alias || '',
      note: alias ? '与「' + (CC.META[alias] || {}).name + '」同一个库，只备一份' : (m.note || ''),
      skip: !m.file,
      critical: k === 'account',
    };
  });

  const planRows = plan.map(p => `<tr>
    <td><b>${esc(p.name)}</b>${p.critical ? '<span class="atag draft" style="margin-left:6px">最要紧</span>' : ''}</td>
    <td><code class="asmall">${p.skip ? '—' : esc(p.file)}</code></td>
    <td class="amuted asmall">${esc(p.note)}</td>
    <td class="aright">${p.alias
      ? '<span class="atag draft">合并进博客集</span>'
      : p.skip ? '<span class="atag draft">不用备</span>' : '<span class="atag publish">会备</span>'}</td>
  </tr>`).join('');

  const blocks = list.slice(0, 10).map(b => {
    const m = b.manifest || {};
    const chs = Array.isArray(m.channels) ? m.channels : [];
    const rows = chs.map(c => {
      const isOk = c.ok === true;
      const skipped = c.skipped === true;
      return `<tr>
      <td>${esc(c.name || c.key || '')}</td>
      <td>${isOk
        ? `<a class="alink" href="/admin/backup/download?s=${encodeURIComponent(b.stamp)}&amp;f=${encodeURIComponent(c.file)}">${esc(c.file)}</a>
           <div class="amuted asmall">${humanSize(c.size)}${c.sha256 ? ' · sha256 ' + esc(c.sha256) : ''}</div>`
        : skipped
          ? `<span class="amuted asmall">${esc(c.note || '不用备份')}</span>`
          : `<span class="adanger asmall">${esc(c.err || '没备成')}</span>`}</td>
    </tr>`;
    }).join('');
    const ups = m.uploads || {};
    const okN = chs.filter(x => x.ok).length;
    const badN = chs.filter(x => x.ok === false).length;
    return `<details class="abk${badN ? ' is-bad' : ''}">
      <summary>
        <b>${esc(b.stamp.slice(0, 4) + '-' + b.stamp.slice(4, 6) + '-' + b.stamp.slice(6, 8)
          + ' ' + b.stamp.slice(9, 11) + ':' + b.stamp.slice(11, 13))}</b>
        <span class="amuted asmall">${humanSize(b.bytes)} · ${okN} 个库${badN ? ` · <b class="adanger">${badN} 个没备成</b>` : ''}</span>
        <span class="abk-acts">
          <a class="abtn abtn-ghost abtn-sm" href="/admin/backup/zip?s=${encodeURIComponent(b.stamp)}">打包下载 zip</a>
        </span>
      </summary>
      <div class="atable-wrap"><table class="atable">
        <thead><tr><th>频道</th><th>文件</th></tr></thead>
        <tbody>${rows}</tbody></table></div>
      ${ups.files ? `<p class="amuted asmall" style="margin:10px 0 0">
        图片（不在包里）：<code>${esc(ups.dir || '')}</code> 共 ${ups.files} 个文件、${humanSize(ups.bytes || 0)}。
        恢复时整个目录拷回去 —— 少这一份，站就是"全是破图"。</p>` : ''}
      <p class="amuted asmall" style="margin:8px 0 0">
        <a href="/admin/backup/download?s=${encodeURIComponent(b.stamp)}&amp;f=manifest.json">下载清单（manifest.json）</a>
      </p>
    </details>`;
  }).join('');

  const body = `<div class="ahead"><h1 class="ah1">备份</h1>
  <span class="amuted">所有频道 · 一次取齐</span></div>

${made ? notice('ok', `备份完成：${made}（在 data/backups/ 下）`) : ''}

<section class="acard">
  <div class="acard-h">
    <h2>备份全部频道</h2>
    <span class="atag publish">${plan.filter(x => !x.skip && !x.alias).length} 个库</span>
  </div>
  <div class="acard-b">
    <p class="amuted" style="margin:0 0 10px;line-height:1.75">
      点一下就挨个频道要一份快照，全部拉回来放在<b>同一个目录、同一分钟内</b>。
      备份的价值就在这一点：各站各存各的，出事后你手上是五个不同时刻的库，
      文章的作者关系、评论的用户、统计的站点 id 全对不上。
    </p>
    <p class="amuted" style="margin:0 0 14px;line-height:1.75">
      每个库都用 SQLite 自己的 <code>VACUUM INTO</code> 出快照 —— 服务不用停，
      拿到的也一定一致（<b>不能 <code>cp</code></b>：库在写入时拷到的是撕裂快照，
      恢复时表现成"随机几张表打不开"，这种错查起来极贵）。
    </p>
    <form method="post" action="/admin/backup/do">
      <input type="hidden" name="op" value="make">
      <button type="submit" class="abtn">立即备份全部频道</button>
      <span class="amuted asmall" style="margin-left:10px">统计库比较大，这一下可能要十几秒</span>
    </form>
    <p class="amuted asmall" style="margin:14px 0 0;line-height:1.75">
      ★ 只保留最近 <b>7</b> 份，更早的自动删掉（统计库一份上百 MB，不删迟早把盘写满）。
      ★ 图片（<code>uploads/</code>）不在库里、也不进下载包，恢复要单独拷目录。
    </p>
  </div>
</section>

<section class="acard">
  <div class="acard-h"><h2>这次会备哪些</h2><span class="amuted">按已装模块算</span></div>
  <div class="acard-b">
    <div class="atable-wrap"><table class="atable">
      <thead><tr><th>频道</th><th>库文件</th><th>装的是</th><th class="aright">状态</th></tr></thead>
      <tbody>${planRows || '<tr><td colspan="4" class="amuted">只装了博客，那就只备博客。</td></tr>'}</tbody>
    </table></div>
    <p class="amuted asmall" style="margin:14px 0 0;line-height:1.75">
      ★ <b>账号库最要紧</b>：七个频道认的是同一份账号，它一丢所有人都得重新注册，
      原来文章的作者关系也会断。所以它每次必备，而且单独列出来。
    </p>
  </div>
</section>

<section class="acard">
  <div class="acard-h"><h2>已有备份</h2><span class="amuted">${list.length} 份</span></div>
  <div class="acard-b">
    ${blocks || `<div class="aempty"><p>还没有备份。</p>
      <p class="amuted asmall">第一次点上面的按钮就有了。建议每周一次。</p></div>`}
  </div>
</section>

<section class="acard">
  <div class="acard-h"><h2>怎么恢复</h2></div>
  <div class="acard-b">
    <p class="amuted" style="margin:0 0 14px;line-height:1.75">
      恢复是<b>停服务、替换库文件、起服务</b>三步。故意不做成网页按钮 ——
      一键覆盖线上库的风险太大，而且恢复完要让所有连接重新打开，本来就得重启。
    </p>
    <dl class="adl">
      <dt>1</dt><dd>停掉要恢复的那个频道（<code>docker stop blogsrv</code> / <code>bbssrv</code> / <code>dirsrv</code> …）</dd>
      <dt>2</dt><dd>把包里对应的 <code>.db</code> 覆盖回去，旧库先改名留一份</dd>
      <dt>3</dt><dd>目录里不要留 <code>-wal</code> / <code>-shm</code>，否则 SQLite 会以为还有未提交的事务</dd>
      <dt>4</dt><dd>起服务，打开那个频道的首页确认内容都在</dd>
      <dt>5</dt><dd>图片：把 <code>uploads/</code> 整个目录拷回上传目录</dd>
    </dl>
    <p class="amuted asmall" style="margin:14px 0 0;line-height:1.75">
      ★ 只恢复一部分是<b>可以</b>的：比如只回滚论坛，就把 <code>bbs-*.db</code> 换回去，
      别的频道不动。这也是为什么一个频道一个文件，而不是打成一个混合库。
    </p>
  </div>
</section>`;

  return { title: '备份', active: 'backup', body, wide: true, currentPath: '/admin/backup' };
}


function modulesPage(ctx) {
  const I = require('./installed');
  const r = I.resolve();
  const status = ctx.moduleStatus || {};
  const q = ctx.url.searchParams;
  const msg = q.get('msg') || '';
  const err = q.get('err') || '';

  const installed = new Set(r.installed);
  const CH = { bbs: 'forum', stat: 'stat', corp: 'corp', blog: 'blog' };
  const jobId = String(q.get('job') || '').replace(/[^a-f0-9]/g, '');
  const modKey = String(q.get('mod') || '').replace(/[^a-z]/g, '');

  const card = (m, on) => {
    const st = status[m.key];
    const down = on && st === 'down';
    const tag = !on ? '<span class="atag draft">未安装</span>'
      : down ? '<span class="atag draft">连不上</span>'
        : '<span class="atag publish">已安装</span>';
    const about = m.about || {};
    return `<section class="acard">
  <div class="acard-h"><h2>${esc(m.name)}</h2>${tag}</div>
  <div class="acard-b">
    <dl class="adl">
      <dt>能做什么</dt><dd>${esc(about.what || '—')}</dd>
      <dt>需要什么</dt><dd>${esc(about.needs || '—')}</dd>
      <dt>数据在哪</dt><dd>${esc(about.data || '—')}</dd>
      ${m.requires && m.requires.length ? `<dt>依赖</dt><dd>${m.requires.map(x => esc((I.MODULES[x] || {}).name || x)).join('、')}</dd>` : ''}
    </dl>
    ${down ? `<p class="amuted asmall" style="margin:12px 0 0;line-height:1.75">
      ⚠ 这个模块装了，但服务现在连不上。菜单里它还在（不会消失），点进去有排查步骤。
      如果是刚重启，等几秒刷新即可。
    </p>` : ''}
    <div style="margin-top:14px">
      ${m.always
        ? '<span class="amuted asmall">核心模块，不能卸载</span>'
        : on
          ? `<form method="post" action="/admin/modules/do" class="ainline">
               <input type="hidden" name="op" value="remove">
               <input type="hidden" name="key" value="${esc(m.key)}">
               <label class="albl"><input type="checkbox" name="confirm" value="yes"> 我知道这会从菜单里移除</label>
               <button type="submit" class="abtn abtn-ghost abtn-sm">卸载</button>
             </form>
             <p class="amuted asmall" style="margin:8px 0 0">卸载<b>不删数据</b>：库文件原地不动，重新装上原来的数据全在。</p>`
          : `<form method="post" action="/admin/modules/do" class="ainline" data-plain="${esc(m.key)}">
               <input type="hidden" name="op" value="install">
               <input type="hidden" name="key" value="${esc(m.key)}">
               <button type="submit" class="abtn abtn-sm">只启用菜单</button>
             </form>
             <form method="post" action="/admin/modules/deploy" class="ainline" data-deploy="${esc(CH[m.key] || '')}" hidden>
               <input type="hidden" name="key" value="${esc(m.key)}">
               <button type="submit" class="abtn abtn-sm abtn-primary">一键安装</button>
             </form>
             <p class="amuted asmall adep-note" style="margin:8px 0 0">
               一键安装会下载这个频道的包、校验、解到 <code>channels/</code>、起容器，再启用菜单。
               安装器没开时只能用左边这个（服务要你自己部署）。
             </p>`}
    </div>
  </div>
</section>`;
  };

  const onList = I.ORDER.filter(k => installed.has(k)).map(k => card(I.MODULES[k], true)).join('');
  const offList = I.notInstalled(r.installed).map(m => card(m, false)).join('');

  const body = `<div class="ahead">
  <h1 class="ah1">模块管理</h1>
  <span class="amuted">装了才有对应管理 · 当前 ${r.installed.length} 个</span>
</div>

${msg ? notice('ok', msg) : ''}
${err ? notice('err', err) : ''}

${r.configBroken ? notice('err', '配置文件读不了，已按"全部安装"处理：' + r.configBroken) : ''}

<section class="acard" id="insCard">
  <div class="acard-h"><h2>在线安装频道</h2><span class="amuted" id="insTag">正在检查安装器…</span></div>
  <div class="acard-b">
    <p class="amuted asmall" style="margin:0 0 12px;line-height:1.75">
      装一个频道只做四件事：下载官方包 → 校验 sha256 → 解到 <code>channels/</code> → 起容器。
      不动你现有的数据；卸载容器时库文件原地保留，重新装上数据还在。
    </p>
    <div id="insList"></div>
    <p class="amuted asmall" id="insHint" style="margin:12px 0 0;line-height:1.75"></p>
  </div>
</section>

${jobId ? `<section class="acard" id="jobCard" data-job="${esc(jobId)}" data-mod="${esc(modKey)}">
  <div class="acard-h"><h2>正在安装</h2><span class="amuted" id="jobTag">进行中…</span></div>
  <div class="acard-b">
    <pre class="acode" id="jobLog" style="max-height:320px;overflow:auto;white-space:pre-wrap"></pre>
    <form method="post" action="/admin/modules/do" id="jobEnable" hidden>
      <input type="hidden" name="op" value="install">
      <input type="hidden" name="key" value="${esc(modKey)}">
    </form>
  </div>
</section>
<script>
(function(){
  var card = document.getElementById('jobCard');
  if (!card) return;
  var id = card.getAttribute('data-job'), mod = card.getAttribute('data-mod');
  var log = document.getElementById('jobLog'), tag = document.getElementById('jobTag');
  var n = 0;
  function tick(){
    fetch('/admin/modules/job?id=' + encodeURIComponent(id), {credentials:'same-origin'})
      .then(function(r){ return r.json(); })
      .then(function(j){
        if (!j || j.ok === false) { tag.textContent = '读取失败：' + ((j && j.err) || ''); return; }
        log.textContent = (j.log || []).join('\\n');
        log.scrollTop = log.scrollHeight;
        if (j.done) {
          tag.textContent = j.ok ? '装好了，正在启用菜单…' : '失败';
          if (j.ok) { document.getElementById('jobEnable').submit(); return; }
          if (j.err) log.textContent += '\\n\\n错误：' + j.err;
          return;
        }
        if (++n < 150) setTimeout(tick, 2000);
      })
      .catch(function(){ if (++n < 150) setTimeout(tick, 3000); });
  }
  tick();
})();
</script>` : ''}

<script>
(function(){
  var box = document.getElementById('insList'), tag = document.getElementById('insTag'), hint = document.getElementById('insHint');
  if (!box) return;
  var CH = {blog:'blog', bbs:'forum', stat:'stat', corp:'corp'};
  function el(t, c, x){ var e = document.createElement(t); if (c) e.className = c; if (x != null) e.textContent = x; return e; }
  fetch('/admin/modules/state', {credentials:'same-origin'})
    .then(function(r){ return r.json(); })
    .then(function(s){
      if (!s || !s.online) {
        tag.textContent = '安装器未开启';
        hint.innerHTML = '要一键安装，先在服务器上执行一次 <code>./laolvctl web-install on</code>（会起一个只在内网、挂 docker socket 的安装器容器），刷新本页即可。';
        var p = el('p','amuted asmall','安装器没开时，上面每个「只启用菜单」照样能用 —— 只是服务要你自己部署。');
        box.appendChild(p);
        document.querySelectorAll('form[data-deploy]').forEach(function(f){ f.hidden = true; });
        return;
      }
      tag.textContent = '安装器在线 ' + (s.version || '') + (s.busy ? ' · 正在装另一个' : '');
      var cat = (s.catalog && s.catalog.channels) || {};
      var inst = {};
      (s.installed || []).forEach(function(x){ inst[x.key] = x; });
      var any = false;
      Object.keys(cat).forEach(function(k){
        var ch = cat[k];
        var mine = inst[k];
        var row = el('div','ains-row');
        var left = el('div','ains-l');
        left.appendChild(el('b', null, ch.name));
        left.appendChild(el('span','amuted asmall','  ' + (mine ? '已装 v' + (mine.version||'') : ch.asset)));
        row.appendChild(left);
        var right = el('div','ains-r');
        if (mine) {
          right.appendChild(el('span','atag publish','已安装'));
        } else {
          var b = el('button','abtn abtn-sm abtn-primary','安装');
          b.type = 'button';
          b.onclick = function(){
            b.disabled = true; b.textContent = '安装中…';
            fetch('/admin/modules/deploy', {method:'POST', credentials:'same-origin',
              headers:{'content-type':'application/x-www-form-urlencoded'},
              body:'key=' + encodeURIComponent(CH[k] || k)})
              .then(function(r){ return r.json(); })
              .then(function(j){
                if (j && j.ok) { location.href = '/admin/modules?job=' + encodeURIComponent(j.id) + '&mod=' + encodeURIComponent(j.mod); }
                else { b.disabled = false; b.textContent = '安装'; alert('没启动：' + ((j && j.err) || '未知原因')); }
              })
              .catch(function(e){ b.disabled = false; b.textContent = '安装'; alert('请求失败：' + e); });
          };
          right.appendChild(b);
        }
        row.appendChild(right);
        box.appendChild(row);
        any = true;
      });
      if (!any) hint.textContent = '频道目录是空的（channels/catalog.json 没读到）。';
      else hint.innerHTML = '装完的服务只绑 <code>127.0.0.1</code>；要让外网访问，按 README 把域名加到 Caddy，或直接用反向代理指到对应端口。';
    })
    .catch(function(){ tag.textContent = '安装器不可达'; });
})();
</script>

<section class="acard">
  <div class="acard-h"><h2>安装状态从哪来</h2></div>
  <div class="acard-b">
    <dl class="adl">
      <dt>来源</dt><dd>${
    r.source === 'config' ? '站点配置文件'
      : r.source === 'env' ? '环境变量 MODULES'
        : '后台里选的（存在设置表）'
  }</dd>
      ${r.configFile ? `<dt>配置文件</dt><dd><code>${esc(r.configFile)}</code></dd>` : ''}
      <dt>当前</dt><dd>${r.installed.map(k => esc((I.MODULES[k] || {}).name || k)).join('、')}</dd>
      ${r.added.length ? `<dt>自动补的依赖</dt><dd>${r.added.map(k => esc((I.MODULES[k] || {}).name || k)).join('、')}（你装了依赖它的模块）</dd>` : ''}
    </dl>
    <p class="amuted asmall" style="margin:14px 0 0;line-height:1.75">
      两种装法要分清：<b>启用菜单</b>只改后台与路由，服务要你自己部署；
      <b>一键安装</b>是把频道包下载下来、起好容器再启用菜单（需要安装器在线）。
      两者分开，才不会因为一次探测失败就把"装了"判成"没装"。
    </p>
  </div>
</section>

<section class="acard" id="releaseCard">
  <div class="acard-h"><h2>版本与发布</h2><span class="amuted">发布中心</span></div>
  <div class="acard-b">
    <p class="amuted asmall" style="margin:0 0 12px;line-height:1.75">
      升级走<b>独立的发布服务</b>，本进程不执行任何 shell ——
      后台点按钮只是往那个服务发一条带令牌的请求，参数还受白名单限制。
      <b>这里只推单站</b>：全量推会一次改掉 11 个部署点，出问题连"从哪开始坏的"都难判断，
      要全量请在服务器上跑命令行。
    </p>

    <div class="arel-bar">
      <select id="relModule" class="aselect" aria-label="选择模块">
        <option value="">— 模块 —</option>
      </select>
      <select id="relTarget" class="aselect" aria-label="选择部署点">
        <option value="">— 部署点 —</option>
      </select>
      <button class="abtn" id="relPanel">刷新面板</button>
      <button class="abtn" id="relStatus">查看各站版本</button>
      <button class="abtn" id="relCheck">只做语法校验</button>
    </div>

    <div id="relInfo" class="arel-info" hidden></div>

    <div class="arel-bar" style="margin-top:14px">
      <button class="abtn abtn-primary" id="relPush" disabled>推送到所选站</button>
      <button class="abtn" id="relHistory">发布流水</button>
    </div>

    <pre class="acode" id="relOut" style="display:none"></pre>
    <p class="amuted asmall" id="relHint" style="margin:10px 0 0;line-height:1.75">
      推送是<b>不可撤销的写操作</b>（会覆盖该站代码并重启服务）。
      每次推送前会自动备份，推错了可用"回到上一版"退回。
    </p>
  </div>
</section>

<details class="acard" id="relHistCard">
  <summary class="acard-h" style="cursor:pointer"><h2>发布流水</h2><span class="amuted">谁在何时推了什么</span></summary>
  <div class="acard-b"><div id="relHist"><p class="amuted asmall" style="margin:0">点上面的「发布流水」看最近 30 条。</p></div></div>
</details>

<section class="acard">
  <div class="acard-h"><h2>已安装</h2></div>
  <div class="acard-b"><p class="amuted asmall" style="margin:0">
    这些模块的管理页都在左侧菜单里。灰色状态点是"服务连不上"，不是"没装"。
  </p></div>
</section>
${onList}

${hiddenCard(ctx)}

<section class="acard">
  <div class="acard-h"><h2>还能装</h2><span class="amuted">${I.notInstalled(r.installed).length} 个</span></div>
  <div class="acard-b"><p class="amuted asmall" style="margin:0;line-height:1.75">
    这三段（能做什么 / 需要什么 / 数据在哪）就是安装说明 ——
    别人拿到这套程序，照着它就能把自己的站配起来，不用来问我们。
  </p></div>
</section>
${offList || '<div class="aempty"><p>所有模块都装上了。</p></div>'}`;

  return { title: '模块管理', active: 'modules', body, wide: true, currentPath: '/admin/modules' };
}


function hiddenCard(ctx) {
  const D = require('./db');
  const I = require('./installed');
  let force = [];
  try {
    const raw = String(D.opt('admin.menu_force', '') || '').trim();
    if (raw) force = raw.split(',').map(x => x.trim()).filter(Boolean);
  } catch (e) { force = []; }

  
  const r = I.resolve();
  let inUse = [];
  try {
    const D2 = require('./db');
    const n = D2.open().prepare("SELECT COUNT(*) c FROM contents WHERE type='page' AND deleted_at IS NULL").get();
    if (Number(n && n.c) > 0) inUse.push('pages');
  } catch (e) { inUse = []; }
  const items = I.menuFor({ installed: r.installed, role: 'admin', status: {}, force: [], inUse });
  const hidden = items.hidden || [];
  if (!hidden.length) return '';

  const nameOf = k => (I.MODULES[k] || {}).name || k;
  const rows = hidden.map(h => {
    const forced = force.includes(h.key);
    return `<tr>
  <td><b>${esc(h.label)}</b> <code class="amuted">${esc(h.href)}</code></td>
  <td class="amuted">装了「${esc(h.by.map(nameOf).join('、'))}」后自动隐藏</td>
  <td class="aright">${forced
    ? `<form method="post" action="/admin/modules/do" class="ainline">
         <input type="hidden" name="op" value="unforce">
         <input type="hidden" name="key" value="${esc(h.key)}">
         <button class="abtn abtn-ghost abtn-sm" type="submit">恢复隐藏</button>
       </form>`
    : `<form method="post" action="/admin/modules/do" class="ainline">
         <input type="hidden" name="op" value="force">
         <input type="hidden" name="key" value="${esc(h.key)}">
         <button class="abtn abtn-sm" type="submit">强制显示</button>
       </form>`}</td>
</tr>`;
  }).join('');

  return `<section class="acard">
  <div class="acard-h"><h2>被隐藏的菜单</h2><span class="amuted">${hidden.length} 项</span></div>
  <div class="acard-b">
    <p class="amuted asmall" style="margin:0 0 12px;line-height:1.75">
      下面这些不是坏了，是<b>装了别的模块之后自动藏起来的重复入口</b>。
      需要的话可以强制显示，藏起来的东西一件都没删。
    </p>
    <div class="atable-wrap"><table class="atable"><tbody>${rows}</tbody></table></div>
  </div>
</section>`;
}

module.exports = { auditPage, backupPage, modulesPage, DATA_DIR, DB_FILE };

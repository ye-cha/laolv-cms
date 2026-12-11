'use strict';

/**
 * 后台 · 邮件订阅（2026-12-12，P1-7）
 * ===========================================================================
 * 一页看四件事：SMTP 通不通、名单有多少人、队列堵没堵、最近发出去的信长什么样。
 *
 * ★ 为什么"最近发信记录"必须放在这一页上（而不是只给个数）：
 *   邮件这种东西，**失败是常态**（对方限流、灰名单、退信），而且失败现场是
 *   "客户说我没收到"。这时唯一有用的是"这一封什么时候发的、报的什么错"。
 *   只给一个"已发 128 封"的计数器，等于让人对着一个数字猜。
 *
 * ★ 「订阅地址」那一块必须是**完整的、可直接复制的地址**（老吕的产品观：
 *   用户是小白，拿到的东西必须能直接用）。所以给绝对地址 + 一键选中，
 *   不给 `/subscribe` 这种还得自己补域名的相对路径。
 */

const S = require('./subscribe');
const D = require('./db');
const { esc } = require('./md');
const A = require('./admin');

const TABS = [
  ['', '全部'],
  ['confirmed', '已确认'],
  ['pending', '待确认'],
  ['unsub', '已退订'],
];

/** 当前博客的对外基址（多租户下一个程序服务几十个站，不能写死域名） */
function originOf() {
  try { const o = require('./blog-host').currentOrigin(); if (o) return o; } catch (e) { /* 主站 */ }
  return String(process.env.PUBLIC_ORIGIN || '').replace(/\/+$/, '');
}

function fmtT(v) {
  const s = String(v || '').trim();
  if (!s) return '—';
  /* 库里是 UTC（见 user-db.js 的口径），这里换成看得懂的"月-日 时:分"。
     不引 lib/time 是因为它面向"文章发布时间"的完整格式，这里只要短。 */
  return s.slice(5, 16).replace('T', ' ');
}

function page(ctx) {
  const bid = (() => { try { return Number(require('./blog-host').blogId()) || 1; } catch (e) { return 1; } })();
  const q = ctx.url.searchParams;
  const tab = String(q.get('st') || '');
  const pageN = Math.max(1, Number(q.get('page') || 1) || 1);
  const st = S.stats(bid);
  const mailOn = S.enabled();
  const ms = S.status();
  const lst = S.list(bid, { status: tab, page: pageN, per: 30 });
  const recent = S.recentMail(bid);
  const subUrl = originOf() + '/subscribe';

  /* ── SMTP 状态 ─────────────────────────────────────────────────────── */
  const smtpCard = mailOn
    ? `<div class="acard"><div class="acard-h"><h2>发信通道</h2><span class="atag">正常</span></div>
  <div class="acard-b">
    <p class="amuted" style="margin:0 0 10px;line-height:1.75">
      <b>${esc(ms.host)}:${esc(String(ms.port))}</b>（${esc(ms.mode === 'tls' ? 'SSL/TLS 直连'
        : ms.mode === 'starttls' ? 'STARTTLS' : '明文，不推荐')}），
      发件人 <b>${esc(ms.fromName)} &lt;${esc(ms.from)}&gt;</b>
    </p>
    <p class="amuted" style="margin:0;line-height:1.75">
      今天已发 <b>${st.today}</b> 封，上限 <b>${st.cap}</b> 封／天。
      上限存在的理由：新域名一天发几千封，QQ／163 会立刻把整个域名判成垃圾邮件源，
      <b>之后连一封正事邮件都到不了</b>。慢一点反而都能到。
    </p>
  </div></div>`
    : `<div class="acard"><div class="acard-h"><h2>发信通道</h2><span class="atag draft">没配</span></div>
  <div class="acard-b">
    <p class="amuted" style="margin:0 0 12px;line-height:1.8">
      还没配置 SMTP，所以<b>现在不会发出任何邮件</b>，前台的订阅框也不会出现
      （一个点了必然失败的按钮，比没有这个按钮更伤）。
      会员名单、双确认、退订、队列这些都已经在跑 —— 配好下面三个变量重启就通。
    </p>
    <pre class="acode">SMTP_HOST=smtp.example.com
SMTP_PORT=465
SMTP_USER=you@example.com
SMTP_PASS=授权码（不是登录密码）
SMTP_FROM=you@example.com
SMTP_FROM_NAME=你的站名</pre>
    <p class="amuted" style="margin:12px 0 0;line-height:1.75">
      465 走 SSL 直连，587 走 STARTTLS，都自动判断，不用额外配。
      QQ／163 邮箱要在网页版里开启 SMTP 并拿"授权码"当密码。
    </p>
  </div></div>`;

  /* ── 订阅地址（给人复制的完整地址）─────────────────────────────────── */
  const addrCard = `<div class="acard"><div class="acard-h"><h2>订阅地址</h2></div>
  <div class="acard-b">
    <p class="amuted" style="margin:0 0 10px;line-height:1.75">
      把这一页的地址放在你想放的地方（文章页底部已经自动有一个订阅框，配好 SMTP 就会出现）：
    </p>
    <p style="margin:0 0 12px"><a class="abtn" href="${esc(subUrl)}" target="_blank" rel="noopener">${esc(subUrl)}</a></p>
    <p class="amuted" style="margin:0;line-height:1.75;font-size:12.5px">
      读者提交后要先在邮箱里点一下确认链接才会真的订阅成功（双确认）。
      这不是多一步 —— 没有它，任何人都能拿别人的邮箱来订阅，
      我们就会变成"帮人发垃圾邮件"的工具，发信域名几天之内被拉黑。
    </p>
  </div></div>`;

  /* ── 名单 ──────────────────────────────────────────────────────────── */
  const rows = lst.rows.map(r => `<tr>
  <td>${esc(r.email)}${r.name ? `<br><span class="amuted" style="font-size:12px">${esc(r.name)}</span>` : ''}</td>
  <td>${tagOf(r.status)}</td>
  <td class="amuted">${esc(fmtT(r.created_at))}</td>
  <td class="amuted">${esc(fmtT(r.confirmed_at))}</td>
  <td style="white-space:nowrap">
    ${r.status === 'pending' ? `<form method="post" action="/admin/subscribers/do" style="display:inline">
      <input type="hidden" name="op" value="resend"><input type="hidden" name="id" value="${r.id}">
      <button class="abtn abtn-ghost abtn-sm" type="submit">重发确认</button>
    </form>` : ''}
    <form method="post" action="/admin/subscribers/do" style="display:inline"
          onsubmit="return confirm('把 ${esc(r.email)} 从名单里彻底删掉？删掉后他点邮件里的退订链接会提示链接失效。')">
      <input type="hidden" name="op" value="del"><input type="hidden" name="id" value="${r.id}">
      <button class="abtn abtn-ghost abtn-sm" type="submit">删除</button>
    </form>
  </td>
</tr>`).join('');

  const listCard = `<div class="acard">
  <div class="acard-h"><h2>订阅名单</h2><span class="amuted">共 ${lst.total} 条</span></div>
  <div class="acard-b">
    <div class="atabs">${TABS.map(([k, label]) => {
      const n = k === '' ? st.total : k === 'confirmed' ? st.confirmed : k === 'pending' ? st.pending : st.unsub;
      const href = '/admin/subscribers' + (k ? '?st=' + k : '');
      return `<a class="atab${(tab || '') === k ? ' on' : ''}" href="${esc(href)}">${esc(label)} <span class="amuted">${n}</span></a>`;
    }).join('')}</div>
    ${lst.rows.length ? `<table class="atable">
      <thead><tr><th>邮箱</th><th>状态</th><th>订阅时间</th><th>确认时间</th><th></th></tr></thead>
      <tbody>${rows}</tbody></table>`
      : `<p class="amuted" style="margin:6px 0;line-height:1.75">
          ${st.total ? '这个状态下还没有人。' : mailOn
            ? '还没有人订阅。把上面的订阅地址放到文章里、朋友圈里，就会有人来。'
            : '还没有人订阅。先把上面的 SMTP 配好，前台才会出现订阅框。'}
        </p>`}
    ${A.pager('/admin/subscribers' + (tab ? '?st=' + tab + '&' : '?'), lst.page, lst.pages)}
    <p style="margin:14px 0 0">
      <a class="abtn abtn-ghost" href="/admin/subscribers.csv">导出 CSV</a>
      <span class="amuted" style="font-size:12.5px;margin-left:8px">带 BOM，Excel 直接打开不乱码；邮件地址按外部不可信数据处理过（防公式注入）。</span>
    </p>
  </div></div>`;

  /* ── 最近发信 ──────────────────────────────────────────────────────── */
  const STATE = { wait: '待发', sent: '已发出', dead: '放弃' };
  const mailRows = recent.map(m => `<tr>
  <td class="amuted">${esc(fmtT(m.created_at))}</td>
  <td>${esc(m.to_email)}</td>
  <td>${esc(String(m.subject || '').slice(0, 40))}</td>
  <td>${m.state === 'dead' ? '<span class="atag draft">放弃</span>'
    : m.state === 'sent' ? '<span class="atag">已发出</span>' : '<span class="atag draft">待发</span>'}</td>
  <td class="amuted">${m.tries || 0}</td>
  <td class="amuted" style="font-size:12px;max-width:260px;word-break:break-all">${esc(m.last_err || '')}</td>
</tr>`).join('');

  const queueCard = `<div class="acard">
  <div class="acard-h"><h2>最近发信</h2>
    <span class="amuted">待发 ${st.queueWait} · 已发 ${st.queueSent} · 放弃 ${st.queueDead}</span></div>
  <div class="acard-b">
    <p class="amuted" style="margin:0 0 12px;line-height:1.75">
      后台每 30 秒发一批（一次最多 20 封）。失败会自动重试，间隔 1 分钟 → 5 分钟 → 15 分钟 → 1 小时，
      4 次还不行就标「放弃」—— <b>一直重试会把对方的限流越撞越紧</b>。
    </p>
    ${recent.length ? `<table class="atable">
      <thead><tr><th>入队</th><th>收件人</th><th>标题</th><th>状态</th><th>次数</th><th>最近一次的错误</th></tr></thead>
      <tbody>${mailRows}</tbody></table>`
      : '<p class="amuted" style="margin:6px 0">还没有发过信。</p>'}
    ${st.queueWait ? `<form method="post" action="/admin/subscribers/do" style="margin:14px 0 0">
      <input type="hidden" name="op" value="flush">
      <button class="abtn" type="submit">现在就把待发的发掉</button>
      <span class="amuted" style="font-size:12.5px;margin-left:8px">不必等 30 秒的轮询；会占用几秒到几十秒。</span>
    </form>` : ''}
  </div></div>`;

  return {
    title: '邮件订阅', active: 'subscribers',
    body: `<div class="ahead">
  <h1 class="ah1">邮件订阅</h1>
  <p class="amuted" style="margin:6px 0 0;line-height:1.75">
    有人留邮箱，发新文章时通知他们。全部是双确认 + 一键退订，不做群发广告。
  </p>
</div>
<div class="astats">
  ${statCell('已确认', st.confirmed, '真正会收到通知的人')}
  ${statCell('待确认', st.pending, '点了提交但还没去邮箱确认')}
  ${statCell('已退订', st.unsub, '退订即时生效，不再发信')}
  ${statCell('队列待发', st.queueWait, '30 秒内会被发出去')}
</div>
${smtpCard}
${addrCard}
${listCard}
${queueCard}`,
  };
}

/**
 * 统计格。
 * ★ 结构必须与 .astat 现有的规则一致（`<b>` 数字 + `<span>` 说明）——
 *   自己造 `.astat-n` / `.astat-l` 这类类名不会报错，只会让这一格变成
 *   一堆没有样式的裸文字，而"看起来只是没美化"是最容易被放过去的一类 bug。
 */
function statCell(label, n, note) {
  return `<div class="astat"><b>${Number(n) || 0}</b><span>${esc(label)}${
    note ? ' · ' + esc(note) : ''}</span></div>`;
}

function tagOf(status) {
  if (status === 'confirmed') return '<span class="atag">已确认</span>';
  if (status === 'pending') return '<span class="atag draft">待确认</span>';
  return '<span class="atag draft">已退订</span>';
}

/**
 * POST /admin/subscribers/do
 * 返回 { redirect }
 */
async function handlePost(ctx, f) {
  const bid = (() => { try { return Number(require('./blog-host').blogId()) || 1; } catch (e) { return 1; } })();
  const op = String(f.op || '');
  const id = Number(f.id || 0);
  const d = S.ensure();

  if (op === 'flush') {
    const r = await S.flush({ origin: originOf(), limit: 20 });
    /* ★ 把"发出了几封"说出来。只跳回去说"已处理"，管理员会不知道自己刚点的那一下
       到底有没有用 —— 而这是这一页唯一一个"会花几十秒"的按钮。 */
    const msg = r.capped
      ? `今天已经到 ${r.cap} 封上限，剩下的明天继续（这是防垃圾邮件判定，不是故障）`
      : `发出 ${r.sent} 封，失败 ${r.failed}，放弃 ${r.dead}，还剩 ${r.left} 封待发`;
    return { redirect: '/admin/subscribers?msg=' + encodeURIComponent(msg) };
  }

  if (op === 'del' && id) {
    /* 只删自己这个博客名下的：地址栏改个 id 就能删别人的订户，
       在这套多租户程序里是最容易漏的一处。 */
    d.prepare('DELETE FROM mail_queue WHERE sub_id=? AND blog_id=?').run(id, bid);
    d.prepare('DELETE FROM subscribers WHERE id=? AND blog_id=?').run(id, bid);
    return { redirect: '/admin/subscribers?msg=' + encodeURIComponent('已删除。') };
  }

  if (op === 'resend' && id) {
    const s = d.prepare('SELECT * FROM subscribers WHERE id=? AND blog_id=?').get(id, bid);
    if (!s) return { redirect: '/admin/subscribers?err=' + encodeURIComponent('找不到这个订阅者。') };
    /* ★ 不在这里自己拼确认信 —— 统一走 subscribe() 的"重发"路径。
       两处各拼一版的结果是：迟早有一版漏掉"不确认就永远不发通知"那句话，
       而漏掉它之后，收到信的人会以为已经订阅成功了。 */
    const r = await S.subscribe(bid, s.email, { name: s.name, base: originOf() });
    return { redirect: '/admin/subscribers?msg=' + encodeURIComponent(
      r.ok ? '确认信已重新发出。' : '发不出去：' + (r.state === 'off' ? '没有配置 SMTP' : '邮箱格式不对')) };
  }

  return { redirect: '/admin/subscribers?err=' + encodeURIComponent('不认识的操作。') };
}

module.exports = { page, handlePost };

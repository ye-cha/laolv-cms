'use strict';

const TIME = require('./time');   


const FORUM = (process.env.BBS_WEB || 'https://bbs.laolv.org').replace(/\/$/, '');
const { esc } = require('./md');

const REASON = { ad: '广告/拉群', spam: '垃圾刷屏', abuse: '人身攻击', other: '其它' };

let CUR_TAB = 'overview';


function boardCard(o) {
  const s = o.sum || {};
  const b = s.board;
  if (!b) return '';
  const card = (n, label, href, warn) =>
    `<a class="astat${warn ? ' bb-warn' : ''}" href="${esc(href)}"><b>${Number(n) || 0}</b><span>${esc(label)}</span></a>`;
  const day = String(b.series && b.series.length ? b.series[b.series.length - 1].label : '');
  return `<div class="acard">
    <div class="acard-h"><h2>今天</h2><span class="amuted">${esc(day.replace('-', ' 月 '))} 日 · 北京时间</span></div>
    <div class="acard-b">
      <div class="astats">
        ${card(b.todayTopics, '今日新主题', '/admin/bbs?tab=topics', false)}
        ${card(b.todayPosts, '今日新回复', '/admin/bbs?tab=topics', false)}
        ${card(b.todayActive, '今日活跃人数', '/admin/bbs?tab=topics', false)}
        ${card(b.zeroReply, '零回复待捞', '/admin/bbs?tab=orphans', b.zeroReply > 0)}
      </div>
      <div style="margin:16px 0 4px">${b.spark || ''}</div>
      <p class="amuted asmall" style="margin:0;line-height:1.75">
        近 7 天每天有多少人说话（发帖 + 回帖，按人去重），共 <b>${Number(b.weekActive) || 0}</b> 人次。
        「零回复待捞」= 发出来超过 24 小时、除了楼主没人回的主题 ——
        <a href="/admin/bbs?tab=orphans">列出来去捞一把</a>，没人理的帖是作者不再来的头号原因。
      </p>
    </div>
  </div>`;
}


function orphansTab(o) {
  const rows = o.rows || [];
  const days = (ts) => {
    const n = Math.floor((Date.now() / 1000 - Number(ts || 0)) / 86400);
    return n <= 0 ? '不到一天' : n + ' 天';
  };
  if (!rows.length) {
    return `<div class="acard">
      <div class="acard-h"><h2>零回复主题</h2></div>
      <div class="acard-b">
        <p class="amuted asmall" style="margin:0;line-height:1.75">
          没有超过 24 小时还没人回的主题 —— 这挺好，不用做什么。
        </p>
      </div>
    </div>`;
  }
  return `<div class="acard">
    <div class="acard-h"><h2>零回复主题（${rows.length}）</h2><span class="amuted">等得最久的在最前面</span></div>
    <div class="acard-b">
      <table class="atable">
        <thead><tr><th>主题</th><th style="width:110px">版块</th><th style="width:120px">作者</th>
          <th style="width:150px">发布</th><th style="width:90px">等了</th><th style="width:80px">阅读</th></tr></thead>
        <tbody>${rows.map(r => `<tr>
          <td><a href="${esc(FORUM)}/topic/${Number(r.id)}" target="_blank" rel="noopener">${esc(r.title)}</a></td>
          <td class="amuted">${esc(r.cat_name || '')}</td>
          <td class="amuted">${esc(r.user_name || '')}</td>
          <td class="amuted asmall">${esc(fmtTs(r.created_at))}</td>
          <td class="amuted">${esc(days(r.created_at))}</td>
          <td class="amuted">${Number(r.views) || 0}</td>
        </tr>`).join('')}</tbody>
      </table>
      <p class="amuted asmall" style="margin:14px 0 0;line-height:1.75">
        这些帖发出来超过 24 小时、除了楼主没人回。新人发完帖没人理，第二次就不来了 ——
        去回一句，比发十条新帖有用。点标题直接打开前台那一条。
      </p>
    </div>
  </div>`;
}


const MODLOG_LABEL = {
  pin: '置顶', unpin: '取消置顶', digest: '加精华', undigest: '取消精华',
  lock: '锁定', unlock: '解除锁定', solved: '标记已解决', unsolved: '取消已解决',
  move: '移动版块', delete: '删除主题', restore: '恢复主题',
  delpost: '删除楼层', restorepost: '恢复楼层',
  approve: '通过审核', reject: '驳回', ban: '禁言', unban: '解除禁言',
  accept: '采纳楼层', unaccept: '取消采纳',
  report_delete: '举报处置·删帖', report_lock: '举报处置·锁帖', report_ignore: '举报处置·忽略',
};


function fmtTs(ts) {
  return TIME.fromSec(ts);
}

function actBtn(op, fields, label, cls) {
  const all = Object.assign({ tab: CUR_TAB }, fields || {});
  const hidden = Object.entries(all)
    .map(([k, v]) => `<input type="hidden" name="${esc(k)}" value="${esc(String(v))}">`).join('');
  return `<form method="post" action="/admin/bbs/do">${hidden}
    <button type="submit" name="op" value="${esc(op)}"${cls ? ` class="${cls}"` : ''}>${esc(label)}</button>
  </form>`;
}


const TABS = [
  ['overview', '概览'],
  ['cats', '板块'],
  ['topics', '帖子'],
  ['users', '用户'],
  ['reports', '举报'],
  ['review', '待审'],
  ['bans', '禁言'],
  ['modlog', '留痕'],
  ['orphans', '零回复'],
  ['settings', '设置'],
];

function tabsHtml(tab) {
  return `<div class="atabs">${TABS.map(([k, label]) =>
    `<a class="atab${tab === k ? ' on' : ''}" href="/admin/bbs?tab=${k}">${esc(label)}</a>`).join('')}</div>`;
}


function overview(o) {
  const s = o.sum || {};
  const card = (n, label, href, warn) =>
    `<a class="astat${warn ? ' bb-warn' : ''}" href="${esc(href)}"><b>${n}</b><span>${esc(label)}</span></a>`;

  return `<div class="astats">
    ${card(s.openReports || 0, '待处理举报', '/admin/bbs?tab=reports', s.openReports > 0)}
    ${card(s.pendingTopics || 0, '待审主题', '/admin/bbs?tab=review', s.pendingTopics > 0)}
    ${card(s.banned || 0, '禁言中', '/admin/bbs?tab=bans', false)}
    ${card(s.topics24h || 0, '24 小时新帖', '/admin/bbs?tab=topics', false)}
    ${card(s.posts || 0, '总帖数', '/admin/bbs?tab=topics', false)}
    ${card(s.speakers || 0, '发言人', '/admin/bbs?tab=topics', false)}
  </div>

  ${boardCard(o)}


  ${(s.speakers || 0) > (s.accountSpeakers || 0) ? `<div class="acard">
    <div class="acard-h"><h2>帖子没关联账号</h2><span class="amuted">要修</span></div>
    <div class="acard-b">
      <p class="amuted asmall" style="margin:0;line-height:1.75">
        <b>${(s.speakers || 0) - (s.accountSpeakers || 0)}</b> 个署名在帖子里出现过、但没挂到任何账号上。
        一般情况下这两个数应当相等（每个发言的人都在账号中心有账号）。
        差额来自历史导入的帖子署名 —— 那时还没有账号系统，浏览与发帖都不受影响；
        要回填属于数据修复，不在后台里做。
      </p>
    </div>
  </div>` : ''}

  <div class="acard">
    <div class="acard-h"><h2>新人审核</h2></div>
    <div class="acard-b">
      <p class="amuted asmall" style="margin-top:0">
        每个新账号的前 <b>${s.reviewFirst || 0}</b> 个主题先审后发：帖子发出来只有他自己和管理员看得到，通过之后才对所有人可见。
        回复不审 —— 让新人回一句话都要等审核，等于把人赶走。填 <b>0</b> 关闭审核（垃圾变多时再打开）。
      </p>
      <form method="post" action="/admin/bbs/do" class="bb-inline-form">
        <input type="hidden" name="op" value="review_first">
        <input type="hidden" name="tab" value="overview">
        <label class="afield"><span>前几个主题要审核</span>
          <input type="number" name="n" min="0" max="50" value="${s.reviewFirst || 0}" style="width:90px">
        </label>
        <button class="abtn" type="submit">保存</button>
      </form>
    </div>
  </div>

  <div class="acard">
    <div class="acard-h"><h2>版主工具在哪儿</h2></div>
    <div class="acard-b">
      <p class="amuted asmall" style="margin-top:0">
        置顶、精华、锁定、移动、删楼<b>都在帖子里</b>：用管理员账号打开任意主题，标题下面那一排就是。
        看到违规当场处理，不用回后台翻列表。
      </p>
      <p class="amuted asmall">
        这里的队列负责「攒着的活」：举报要有人判、新人的帖要有人放行、闹事的要禁言。
      </p>
    </div>
  </div>

  ${(o.logs && o.logs.length) ? `<div class="acard">
    <div class="acard-h"><h2>最近的管理操作</h2>
      <a class="amuted asmall" href="/admin/bbs?tab=modlog">全部 →</a></div>
    <div class="acard-b">
      <div class="atable-wrap"><table class="atable">
        <thead><tr><th>时间</th><th>谁</th><th>做了什么</th><th>备注</th></tr></thead>
        <tbody>${o.logs.slice(0, 8).map(r => `<tr>
          <td class="anowrap amuted asmall">${esc(fmtTs(r.created_at))}</td>
          <td><b>${esc(r.actor || '—')}</b></td>
          <td class="anowrap">${esc(MODLOG_LABEL[r.action] || r.action)}</td>
          <td class="amuted asmall">${esc(r.note || '—')}</td>
        </tr>`).join('')}</tbody></table></div>
      <p class="amuted asmall" style="margin:12px 0 0">
        只增不删。完整记录在「留痕」那一栏。
      </p>
    </div>
  </div>` : ''}`;
}

function reportsTab(o) {
  const rows = o.rows || [];
  if (!rows.length) {
    return `<div class="aempty"><p>没有待处理的举报。</p>
      <p class="amuted asmall">论坛里每层楼右下角都有「举报」，读者点了才会出现在这里。</p></div>`;
  }
  const tr = r => {
    const isTopic = r.target_kind === 'topic';
    const what = isTopic ? '主题' : `第 ${r.post_floor} 楼`;
    const text = isTopic ? '' : String(r.post_body || '').slice(0, 200);
    const href = FORUM + '/topic/' + r.topic_id + (isTopic ? '' : '#p' + r.post_floor);
    
    const st = String(r.status || 'pending');
    const stTag = st === 'wip'
      ? `<span class="atag draft">处理中·${esc(r.by_name || '版主')}</span>`
      : `<span class="atag private">待接单</span>`;
    return `<tr>
  <td class="bb-cell">
    <div class="bb-head">
      <span class="atag">${esc(what)}</span>
      ${stTag}
      <span class="atag draft">${esc(REASON[r.reason] || r.reason)}</span>
      <span class="amuted asmall">被举报人 <b>${esc(r.target_user || '—')}</b></span>
    </div>
    <a class="bb-title" href="${esc(href)}" target="_blank" rel="noopener">${esc(r.topic_title || '（主题已删除）')}</a>
    ${text ? `<div class="bb-quote">${esc(text)}</div>` : ''}
    ${r.note ? `<div class="amuted asmall">举报说明：${esc(r.note)}</div>` : ''}
    <div class="arow-act">
      ${st === 'wip' ? '' : actBtn('report_handle', { id: r.id, act: 'pick' }, '我来处理')}
      ${actBtn('report_handle', { id: r.id, act: 'delete' }, '删除并处理', 'adanger')}
      ${actBtn('report_handle', { id: r.id, act: 'lock' }, '锁定主题')}
      ${actBtn('report_handle', { id: r.id, act: 'resolve' }, '已处理，不删内容')}
      ${actBtn('report_handle', { id: r.id, act: 'ignore' }, '没问题，忽略')}
      ${actBtn('ban', { user: r.target_user || '' }, '禁言此人')}
    </div>
  </td>
  <td class="anowrap amuted asmall">${esc(r.reporter)}<br>${esc(fmtTs(r.created_at))}</td>
</tr>`;
  };
  return `<div class="atable-wrap"><table class="atable">
    <thead><tr><th>举报内容</th><th>举报人 / 时间</th></tr></thead>
    <tbody>${rows.map(tr).join('')}</tbody></table></div>
    <p class="amuted asmall">处理一条会把这个位置上的其它举报一起结掉 —— 同一处删一次就够，不用点第二遍。</p>`;
}

function reviewTab(o) {
  const rows = o.rows || [];
  if (!rows.length) {
    return `<div class="aempty"><p>没有待审的主题。</p>
      <p class="amuted asmall">新账号的前几个主题会停在这里，老账号发帖直接上。</p></div>`;
  }
  const tr = x => `<tr>
  <td class="bb-cell">
    <div class="bb-head">
      <span class="atag">${esc(x.cat_name)}</span>
      <span class="amuted asmall">${esc(x.user_name)} · ${esc(fmtTs(x.created_at))}</span>
    </div>
    <a class="bb-title" href="${FORUM}/topic/${x.id}" target="_blank" rel="noopener">${esc(x.title)}</a>
    <div class="bb-quote">${esc(String(x.body || '').slice(0, 400))}</div>
    <div class="arow-act">
      ${actBtn('topic_act', { id: x.id, act: 'approve' }, '通过，放出来')}
      ${actBtn('topic_act', { id: x.id, act: 'reject' }, '驳回（删掉）', 'adanger')}
      ${actBtn('ban', { user: x.user_name }, '禁言此人')}
    </div>
  </td>
</tr>`;
  return `<div class="atable-wrap"><table class="atable">
    <thead><tr><th>待审主题</th></tr></thead><tbody>${rows.map(tr).join('')}</tbody></table></div>`;
}

function catsTab(o) {
  const rows = o.cats || [];

  
  const table = rows.length ? `<div class="atable-wrap"><table class="atable">
    <thead><tr><th>板块</th><th>地址</th><th class="aright">主题</th><th class="aright">回复</th><th>状态</th><th class="aright">操作</th></tr></thead>
    <tbody>${rows.map(c => {
      const fid = 'catf' + c.id;
      return `<tr>
      <td class="ameta-cell">
        <input class="ameta-name" type="text" name="name" form="${fid}" value="${esc(c.name)}"
          aria-label="板块名称" required>
        <input class="ameta-descr" type="text" name="descr" form="${fid}" value="${esc(c.descr || '')}"
          placeholder="一句话简介，显示在板块页顶上" aria-label="板块简介">
        <form id="${fid}" method="post" action="/admin/bbs/do">
          <input type="hidden" name="op" value="cat_update">
          <input type="hidden" name="tab" value="cats">
          <input type="hidden" name="id" value="${c.id}">
          <input type="hidden" name="icon" value="${esc(c.icon || '')}">
          <input type="hidden" name="sort" value="${Number(c.sort || 0)}">
          ${/* closed 必须带上当前值：不带的话服务端按 0 处理，
               保存一次就把「已关闭」的板块偷偷打开了 —— 静默改掉用户的状态，
               而且看起来像"我明明没动它"。开关由状态列那个按钮负责。 */ ''}
          ${c.closed ? '<input type="hidden" name="closed" value="1">' : ''}
        </form>
      </td>
      <td class="amuted asmall"><code>/c/${esc(c.slug)}</code></td>
      <td class="aright">${Number(c.topic_count || 0)}</td>
      <td class="aright">${Number(c.post_count || 0)}</td>
      <td class="anowrap">
        ${c.closed ? '<span class="atag draft">已关闭</span>' : '<span class="atag publish">开放</span>'}
        ${actBtn('cat_update', { id: c.id, name: c.name, descr: c.descr || '', icon: c.icon || '', sort: Number(c.sort || 0), closed: c.closed ? '' : 1, tab: 'cats' },
          c.closed ? '开放' : '关闭', 'abtn abtn-ghost abtn-sm')}
      </td>
      <td class="aright aact">
        ${actBtn('cat_move', { id: c.id, dir: -1, tab: 'cats' }, '↑', 'abtn abtn-ghost abtn-sm')}
        ${actBtn('cat_move', { id: c.id, dir: 1, tab: 'cats' }, '↓', 'abtn abtn-ghost abtn-sm')}
        <button type="submit" form="${fid}" class="abtn abtn-sm">保存</button>
        <form method="post" action="/admin/bbs/do" class="ainline" data-confirm="删除板块「${esc(c.name)}」？只有空板块能删。帖子不会跟着删，但板块没了帖子就无处可去。">
          <input type="hidden" name="op" value="cat_delete">
          <input type="hidden" name="tab" value="cats">
          <input type="hidden" name="id" value="${c.id}">
          <input type="hidden" name="confirm" value="delete">
          <button type="submit" class="abtn abtn-danger abtn-sm">删除</button>
        </form>
      </td>
    </tr>`;
    }).join('')}</tbody></table></div>`
    : `<p class="amuted asmall">还没有板块。先在下面建一个 —— 没有板块，前台无处发帖。</p>`;

  return `<div class="acard">
    <div class="acard-h"><h2>板块</h2><span class="amuted">${rows.length} 个</span></div>
    <div class="acard-b">
      ${table}
      <p class="amuted ahint">名称与简介直接改，改完点这一行的「保存」。
        <b>地址不要随便改</b> —— 那是 URL 的一部分，改了老链接就 404。
        图标在建板块时定，之后不在这里改（和博客分类的别名同一个道理）。
        上下箭头调顺序（前台按这个显示）。</p>
    </div>
  </div>

  <div class="acard">
    <div class="acard-h"><h2>新建板块</h2></div>
    <div class="acard-b">
      <form method="post" action="/admin/bbs/do" class="bb-ban-form">
        <input type="hidden" name="op" value="cat_create">
        <input type="hidden" name="tab" value="cats">
        <label class="afield"><span>名称</span><input type="text" name="name" required placeholder="如「程序讨论」"></label>
        <label class="afield"><span>地址</span>
          <input type="text" name="slug" placeholder="如 program（建议填一个英文短词）">
          <span class="amuted asmall">这是前台链接 /c/<b>地址</b> 的那一段，建好之后不能改。
          留空会自动生成，但<b>中文名会生成 cat-xxxxxx 这种看不出意思的地址</b>
          —— 所以建议自己填一个短的英文词。</span>
        </label>
        <label class="afield"><span>简介</span><input type="text" name="descr" placeholder="一句话说明这个板块聊什么"></label>
        <button class="abtn" type="submit">建板块</button>
      </form>
    </div>
  </div>`;
}


function topicsTab(o) {
  const rows = o.rows || [];
  const cats = o.cats || [];
  const q = o.q || '';
  const state = o.state || (o.url && o.url.searchParams.get('state')) || '';
  const catId = (o.url && o.url.searchParams.get('catId')) || '';
  const total = Number(o.total || 0);
  const page = Number(o.page || 1);
  const pages = Math.max(Math.ceil(total / 40), 1);

  const qs = (over) => {
    const p = new URLSearchParams({ tab: 'topics' });
    if (q) p.set('q', q);
    if (state) p.set('state', state);
    if (catId) p.set('catId', catId);
    for (const [k, v] of Object.entries(over || {})) { if (v) p.set(k, v); else p.delete(k); }
    return '/admin/bbs?' + p;
  };

  const states = [
    ['', '全部'], ['pending', '待审'], ['pinned', '置顶'],
    ['digest', '精华'], ['locked', '锁定'], ['deleted', '已删'],
  ].map(([k, label]) =>
    `<a class="atab${state === k ? ' on' : ''}" href="${esc(qs({ state: k, page: '' }))}">${esc(label)}</a>`).join('');

  const filter = `<form class="afilter" method="get" action="/admin/bbs">
    <input type="hidden" name="tab" value="topics">
    ${state ? `<input type="hidden" name="state" value="${esc(state)}">` : ''}
    <input type="search" name="q" value="${esc(q)}" placeholder="搜标题、发帖人">
    <select name="catId">
      <option value="">所有板块</option>
      ${cats.map(c => `<option value="${c.id}"${String(c.id) === String(catId) ? ' selected' : ''}>${esc(c.name)}</option>`).join('')}
    </select>
    <button type="submit" class="abtn abtn-ghost abtn-sm">筛选</button>
    ${q || state || catId ? `<a class="abtn abtn-ghost abtn-sm" href="/admin/bbs?tab=topics">清空</a>` : ''}
  </form>`;

  const tr = t => `<tr>
    <td>
      <a class="bb-title" href="${FORUM}/topic/${t.id}" target="_blank" rel="noopener">${esc(t.title)}</a>
      <div class="amuted asmall">
        ${esc(t.cat_name || '')} · ${esc(t.user_name || '—')} · ${esc(fmtTs(t.created_at))}
        ${t.approved ? '' : ' · <span class="atag draft">待审</span>'}
        ${t.deleted_at ? ' · <span class="atag draft">已删</span>' : ''}
        ${t.pinned ? ' · <span class="atag private">置顶</span>' : ''}
        ${t.digest ? ' · <span class="atag publish">精华</span>' : ''}
        ${t.locked ? ' · <span class="atag">锁定</span>' : ''}
      </div>
    </td>
    <td class="aright anowrap amuted asmall">${Number(t.replies || 0)} 回复<br>${Number(t.views || 0)} 浏览</td>
    <td class="aright aact anowrap">
      ${!t.approved ? actBtn('topic_act', { id: t.id, act: 'approve', tab: 'topics' }, '通过审核', 'abtn abtn-sm') : ''}
      ${t.approved && !t.deleted_at
        ? (t.digest
          ? actBtn('topic_act', { id: t.id, act: 'undigest', tab: 'topics' }, '取消精华', 'abtn abtn-ghost abtn-sm')
          : actBtn('topic_act', { id: t.id, act: 'digest', tab: 'topics' }, '精华', 'abtn abtn-ghost abtn-sm'))
        : ''}
      ${t.pinned
        ? actBtn('topic_act', { id: t.id, act: 'unpin', tab: 'topics' }, '取消置顶', 'abtn abtn-ghost abtn-sm')
        : actBtn('topic_act', { id: t.id, act: 'pin', tab: 'topics' }, '置顶', 'abtn abtn-ghost abtn-sm')}
      ${t.locked
        ? actBtn('topic_act', { id: t.id, act: 'unlock', tab: 'topics' }, '解锁', 'abtn abtn-ghost abtn-sm')
        : actBtn('topic_act', { id: t.id, act: 'lock', tab: 'topics' }, '锁定', 'abtn abtn-ghost abtn-sm')}
      ${t.deleted_at
        ? actBtn('topic_act', { id: t.id, act: 'restore', tab: 'topics' }, '恢复', 'abtn abtn-ghost abtn-sm')
        : actBtn('topic_act', { id: t.id, act: 'delete', tab: 'topics' }, '删除', 'abtn abtn-danger abtn-sm')}
    </td>
  </tr>`;

  
  const dps = o.deletedPosts || [];
  const pTr = p => `<tr>
    <td class="bb-cell">
      <div class="bb-head">
        <span class="atag">第 ${Number(p.floor || 0)} 楼</span>
        <span class="amuted asmall">${esc(p.user_name || '—')} · ${esc(fmtTs(p.deleted_at))} 删除</span>
      </div>
      <a class="bb-title" href="${FORUM}/topic/${p.topic_id}#p${Number(p.floor || 0)}" target="_blank" rel="noopener">${esc(p.topic_title || '')}</a>
      <div class="bb-quote">${esc(String(p.body || '').slice(0, 200))}</div>
      <div class="arow-act">
        ${actBtn('post_act', { id: p.id, act: 'restore', tab: 'topics', state: 'deleted' }, '恢复这一楼', 'abtn abtn-sm')}
      </div>
    </td>
    <td class="anowrap amuted asmall">${esc(p.cat_name || '')}</td>
  </tr>`;

  const deletedPostsHtml = state === 'deleted'
    ? `<div class="acard" style="margin-top:16px">
        <div class="acard-h"><h2>已删回复<span class="amuted asmall">（${dps.length} 条）</span></h2></div>
        <div class="acard-b">
          ${dps.length
            ? `<div class="atable-wrap"><table class="atable">
                 <thead><tr><th>回复</th><th>板块</th></tr></thead>
                 <tbody>${dps.map(pTr).join('')}</tbody></table></div>`
            : `<p class="amuted asmall">没有已删的回复。</p>`}
        </div>
      </div>`
    : '';

  const body = rows.length
    ? `<div class="atable-wrap"><table class="atable">
        <thead><tr><th>主题</th><th class="aright">数据</th><th class="aright">操作</th></tr></thead>
        <tbody>${rows.map(tr).join('')}</tbody></table></div>
       ${pages > 1 ? `<div class="apager">
         ${page > 1 ? `<a href="${esc(qs({ page: page - 1 }))}">‹ 上一页</a>` : ''}
         <span class="cur">${page} / ${pages}</span>
         ${page < pages ? `<a href="${esc(qs({ page: page + 1 }))}">下一页 ›</a>` : ''}
         <span class="amuted asmall">共 ${total} 个主题</span>
       </div>` : `<p class="amuted asmall">共 ${total} 个主题。</p>`}`
    : `<div class="aempty"><p>没有符合条件的主题。</p>
       <p class="amuted asmall">${q || state || catId ? '换个条件试试，或者清空筛选。' : '帖子发出来就会出现在这里。'}</p></div>`;

  return `<div class="acard">
    <div class="acard-h"><h2>帖子</h2></div>
    <div class="acard-b">
      <div class="atabs">${states}</div>
      ${filter}
      ${body}
      <p class="amuted asmall" style="margin:12px 0 0">
        删帖是<b>软删</b>（还能恢复）。要连回复一起处理，点标题进帖子，那里的版主工具更全。
      </p>
    </div>
  </div>${deletedPostsHtml}`;
}

function usersTab(o) {
  const rows = o.rows || [];
  const q = o.q || '';
  const total = Number(o.total || 0);
  const page = Number(o.page || 1);
  const pages = Math.max(Math.ceil(total / 50), 1);

  const tr = u => `<tr>
    <td><b>${esc(u.name)}</b>${u.banned ? ' <span class="atag draft">禁言中</span>' : ''}
      ${u.ban && u.banned ? `<div class="amuted asmall">${esc(u.ban.reason || '')}</div>` : ''}</td>
    <td class="aright">${Number(u.topics || 0)}</td>
    <td class="aright">${Number(u.posts || 0)}</td>
    <td class="amuted asmall anowrap">${esc(fmtTs(u.last_at))}</td>
    <td class="aright aact anowrap">
      <a class="abtn abtn-ghost abtn-sm" href="${FORUM}/user/${encodeURIComponent(u.name)}" target="_blank" rel="noopener">主页</a>
      ${u.banned
        ? actBtn('unban', { user: u.name, tab: 'users' }, '解封', 'abtn abtn-ghost abtn-sm')
        : actBtn('ban', { user: u.name, hours: 24, tab: 'users' }, '禁言', 'abtn abtn-ghost abtn-sm')}
      <details class="amore">
        <summary>更多</summary>
        <div class="amore-b">
          <form method="post" action="/admin/bbs/do" class="astack">
            <input type="hidden" name="op" value="ban">
            <input type="hidden" name="tab" value="users">
            <input type="hidden" name="user" value="${esc(u.name)}">
            <label class="albl">时长
              <select name="hours">
                <option value="1">1 小时</option><option value="24">1 天</option>
                <option value="72">3 天</option><option value="168">7 天</option>
                <option value="720">30 天</option><option value="0">永久</option>
              </select></label>
            <label class="albl">原因<input type="text" name="reason" placeholder="会显示给他"></label>
            <button type="submit" class="abtn abtn-sm">禁言</button>
          </form>
          <form method="post" action="/admin/bbs/do" class="astack adanger">
            <input type="hidden" name="op" value="user_purge">
            <input type="hidden" name="tab" value="users">
            <input type="hidden" name="user" value="${esc(u.name)}">
            <label class="albl"><input type="checkbox" name="confirm" value="purge"> 我确认清空他的全部帖子</label>
            <button type="submit" class="abtn abtn-danger abtn-sm">清空内容</button>
          </form>
        </div>
      </details>
    </td>
  </tr>`;

  return `<div class="acard">
    <div class="acard-h"><h2>发过言的用户</h2><span class="amuted">共 ${total} 人</span></div>
    <div class="acard-b">
      <form class="afilter" method="get" action="/admin/bbs">
        <input type="hidden" name="tab" value="users">
        <input type="search" name="q" value="${esc(q)}" placeholder="搜用户名">
        <button type="submit" class="abtn abtn-ghost abtn-sm">搜索</button>
        ${q ? `<a class="abtn abtn-ghost abtn-sm" href="/admin/bbs?tab=users">清空</a>` : ''}
      </form>
      ${rows.length
        ? `<div class="atable-wrap"><table class="atable">
            <thead><tr><th>用户</th><th class="aright">主题</th><th class="aright">回复</th><th>最后活动</th><th class="aright">操作</th></tr></thead>
            <tbody>${rows.map(tr).join('')}</tbody></table></div>
           ${pages > 1 ? `<div class="apager">
             ${page > 1 ? `<a href="/admin/bbs?tab=users&q=${encodeURIComponent(q)}&page=${page - 1}">‹ 上一页</a>` : ''}
             <span class="cur">${page} / ${pages}</span>
             ${page < pages ? `<a href="/admin/bbs?tab=users&q=${encodeURIComponent(q)}&page=${page + 1}">下一页 ›</a>` : ''}
           </div>` : ''}`
        : `<div class="aempty"><p>${q ? '没有匹配的用户。' : '还没有人发过言。'}</p>
           <p class="amuted asmall">这一页列的是**在论坛发过言的人**。只看不说话的访客不在这里 ——
           他们由统计系统记录。</p></div>`}
      <p class="amuted asmall" style="margin:12px 0 0">
        账号本身（密码、邮箱、注册审核）在 <a href="/admin/users">用户</a> 里管，那边是统一账号中心。
        这里只管"他在论坛里做过什么"。
      </p>
    </div>
  </div>`;
}

function settingsTab(o) {
  const s = o.sum || {};
  const cur = (k, dflt) => (s[k] === undefined || s[k] === null ? dflt : s[k]);
  
  const lim = s.limits || { topicPerHour: 3, postPerMin: 5, newbieWaitMin: 10 };

  const field = (label, hint, inner) =>
    `<label class="afield"><span>${esc(label)}${hint ? `<span class="amuted">— ${esc(hint)}</span>` : ''}</span>${inner}</label>`;

  return `<div class="acard">
    <div class="acard-h"><h2>发帖与审核</h2></div>
    <div class="acard-b">
      <form method="post" action="/admin/bbs/do">
        <input type="hidden" name="op" value="bbs_settings">
        <input type="hidden" name="tab" value="settings">
        ${field('新人前几个主题要审核', '0 = 关闭审核。回复不审 —— 让新人回一句话都要等，等于把人赶走',
    `<input type="number" name="reviewFirst" min="0" max="50" value="${Number(cur('review_first', 0))}">`)}
        <button class="abtn" type="submit">保存</button>
      </form>
      <p class="amuted asmall" style="margin:14px 0 0;line-height:1.75">
        ★ 这里<b>只列真的会生效的项</b>。想加一个开关却还没接进逻辑，就先别放上来 ——
        用户改了、页面提示保存成功、行为没变，这种问题最难查。
        下一批要接的是：每页帖数、是否允许未登录发帖、敏感词、附件大小上限。
      </p>
    </div>
  </div>

  <div class="acard">
    <div class="acard-h"><h2>新人引导</h2></div>
    <div class="acard-b">
      <p class="amuted asmall" style="margin-top:0;line-height:1.75">
        新注册的人第一次进首页会看到一张引导卡（读规则 / 去自我介绍回一句 / 挑版块）。
        <b>注册超过 7 天的人看不到</b> —— 那时候他早就自己摸清了，再给他看"第一次来从这里开始"只会显得敷衍。
        关掉过的人也不会再看到（记在服务端，换设备也算数）。
      </p>
      <form method="post" action="/admin/bbs/do">
        <input type="hidden" name="op" value="bbs_settings_guide">
        <input type="hidden" name="tab" value="settings">
        ${field('「自我介绍」主题的编号', '0 = 这一项不出现。填了就指向那个主题的回复框',
    `<input type="number" name="introTopic" min="0" value="${Number(s.introTopic) || 0}" style="width:110px">`)}
        <button class="abtn" type="submit">保存</button>
      </form>
      <p class="amuted asmall" style="margin:14px 0 0;line-height:1.75">
        现在指向：${Number(s.introTopic)
          ? `<a href="${esc(FORUM)}/topic/${Number(s.introTopic)}" target="_blank" rel="noopener">主题 #${Number(s.introTopic)}</a>`
          : '<b>没有设置</b>（引导卡里只有"读规则"和"挑版块"两项）'}。
        编号在帖子地址里：<code>${esc(FORUM)}/topic/<b>23</b></code> 里的那个 23。
      </p>
    </div>
  </div>

  <div class="acard">
    <div class="acard-h"><h2>发帖配额与新人冷却</h2></div>
    <div class="acard-b">
      <form method="post" action="/admin/bbs/do">
        <input type="hidden" name="op" value="bbs_settings_limit">
        <input type="hidden" name="tab" value="settings">
        ${field('每小时最多发几个主题', '0 = 不限。默认 3',
    `<input type="number" name="topicPerHour" min="0" max="50" value="${Number(lim.topicPerHour) || 0}" style="width:110px">`)}
        ${field('每分钟最多回几条', '0 = 不限。默认 5',
    `<input type="number" name="postPerMin" min="0" max="60" value="${Number(lim.postPerMin) || 0}" style="width:110px">`)}
        ${field('新注册多久后能发主题（分钟）', '0 = 不限制。默认 10。只挡发主题，<b>不挡回帖</b> —— 新人第一件事应该是回一句话，不是开新帖',
    `<input type="number" name="newbieWaitMin" min="0" max="1440" value="${Number(lim.newbieWaitMin) || 0}" style="width:110px">`)}
        <button class="abtn" type="submit">保存</button>
      </form>
      <p class="amuted asmall" style="margin:14px 0 0;line-height:1.75">
        配额<b>按账号算，不按 IP</b>。按 IP 的话换代理就能绕过，而同一个办公室（出口 IP 相同）的两个人会互相误伤 ——
        两头都不对。被拦下的人会看到「每小时最多发 3 个，还要等 21 分钟」这样的提示，不是干巴巴一句「发得太快了」。
      </p>
      <p class="amuted asmall" style="margin:0;line-height:1.75">
        管理员账号不受这三项限制 —— 不然一旦把数字填小，自己也被关在外面。
      </p>
    </div>
  </div>

  <div class="acard">
    <div class="acard-h"><h2>这个论坛的数据在哪</h2></div>
    <div class="acard-b">
      <p class="amuted asmall" style="margin-top:0;line-height:1.75">
        论坛有自己的数据库（bbs.db），跟博客的库完全分开：板块、主题、回复、私信、举报、禁言都在那边。
        <b>账号不在这边</b> —— 账号真源是统一账号中心，论坛只记"谁发了什么"。
      </p>
      <p class="amuted asmall" style="line-height:1.75">
        备份：整站备份在 <a href="/admin/backup">备份与恢复</a>；论坛库要单独在它自己的目录里做
        （两个库不在一个卷上，一起打包需要先停服务）。
      </p>
    </div>
  </div>

  <div class="acard">
    <div class="acard-h"><h2>版主工具在哪儿</h2></div>
    <div class="acard-b">
      <p class="amuted asmall" style="margin-top:0">
        置顶、精华、锁定、移动、删楼<b>都在帖子里</b>：用管理员账号打开任意主题，标题下面那一排就是。
        看到违规当场处理，不用回后台翻列表。
      </p>
      <p class="amuted asmall">
        后台的队列负责「攒着的活」：举报要有人判、新人的帖要有人放行、闹事的要禁言。
      </p>
    </div>
  </div>

  ${pointsCard(o)}
  ${mailCard(o)}
`;
}


function pointsCard(o) {
  const p = o.pts;
  if (!p || !p.ok) {
    return `<div class="acard">
      <div class="acard-h"><h2>积分与徽章</h2><span class="atag">未启用</span></div>
      <div class="acard-b">
        <p class="amuted asmall" style="margin:0;line-height:1.75">
          论坛那边的管理接口没连上（${esc((p && p.err) || '没有返回')}），所以这里读不到积分规则。
          论坛前台照常工作 —— 积分是论坛自己算出来的，不依赖这一页。
        </p>
      </div>
    </div>`;
  }

  const R = p.rules || {};
  const acts = p.actions || [];
  const ladder = p.ladder || [];
  const dist = p.dist || [];
  const top = p.top || [];
  const num = (name, label, hint, val, min, max) =>
    `<label class="afield"><span>${esc(label)}${hint ? `<span class="amuted">— ${esc(hint)}</span>` : ''}</span>
      <input type="number" name="${name}" min="${min}" max="${max}" value="${Number(val) || 0}" style="width:110px"></label>`;

  const actFields = acts.map(a => num(a.key, a.name, a.note, R[a.key], 0, a.max)).join('');
  const lvFields = ladder.filter(x => x.level > 0).map(x =>
    num('lv' + x.level, `${x.name}（L${x.level}）`, x.note || '', x.min, 1, 1000000)).join('');

  const distRow = dist.map(d => `<li><span>${esc(d.name)}</span><b>${Number(d.users) || 0}</b></li>`).join('');
  const topRow = top.slice(0, 8).map((t, i) => `<tr>
      <td>${i + 1}</td>
      <td><a href="${esc(FORUM)}/user/${encodeURIComponent(t.name)}" target="_blank" rel="noopener">${esc(t.name)}</a></td>
      <td><b>${Number(t.points) || 0}</b></td>
      <td class="amuted asmall">主题 ${Number(t.topics) || 0} · 回复 ${Number(t.replies) || 0} · 被赞 ${Number(t.liked) || 0} · 采纳 ${Number(t.accepted) || 0}</td>
    </tr>`).join('');

  return `<div class="acard">
    <div class="acard-h"><h2>积分与徽章</h2><span class="atag">P2-3</span></div>
    <div class="acard-b">
      <p class="amuted asmall" style="margin-top:0;line-height:1.75">
        积分<b>不是记账攒出来的</b>，是按"此刻还存在、且已公开的内容"算出来的。
        所以：删掉一条内容，那部分分就跟着消失（恢复内容分也会回来）；
        待审的帖子不计分，通过那一刻自动算进去；<b>赞了取消再赞，分数不变</b> —— 刷不动。
      </p>
      <form method="post" action="/admin/bbs/do">
        <input type="hidden" name="op" value="bbs_settings_points">
        <input type="hidden" name="tab" value="settings">
        ${actFields}
        ${num('replyCapPerTopic', '同一主题里最多计几条回复', '默认 3。掐掉"在一个热帖里刷 200 条回复"这条路', R.replyCapPerTopic, 1, 100)}
        <button class="abtn" type="submit">保存分值</button>
      </form>
      <p class="amuted asmall" style="margin:10px 0 0;line-height:1.75">
        <b>空着的输入框不会被提交</b>，那一项就保持原值。填 0 = 这一行为不计分（不是"关闭积分"）。
      </p>
    </div>
  </div>

  <div class="acard">
    <div class="acard-h"><h2>等级门槛</h2></div>
    <div class="acard-b">
      <form method="post" action="/admin/bbs/do">
        <input type="hidden" name="op" value="bbs_settings_points">
        <input type="hidden" name="tab" value="settings">
        ${lvFields}
        <button class="abtn" type="submit">保存门槛</button>
      </form>
      <p class="amuted asmall" style="margin:10px 0 0;line-height:1.75">
        门槛是"到这个分数才升档"。L0「${esc((ladder[0] && ladder[0].name) || '新叶')}」固定 0 分，
        不能改 —— 那是所有人的起点。改门槛会让已经升上去的人<b>降档</b>，
        降档不会删任何内容，只是徽章变了。
      </p>
      <ul class="pt-dist">${distRow}</ul>
      <p class="amuted asmall" style="margin:6px 0 0">
        上面是各档实际有多少人。<b>一堆人卡在 L0</b> 说明门槛定高了，不是人不够努力。
      </p>
    </div>
  </div>

  ${top.length ? `<div class="acard">
    <div class="acard-h"><h2>分数榜（前 ${top.length} 名）</h2></div>
    <div class="acard-b">
      <div class="atable-wrap"><table class="atable">
        <thead><tr><th>#</th><th>谁</th><th>分</th><th>构成</th></tr></thead>
        <tbody>${topRow}</tbody></table></div>
      <p class="amuted asmall" style="margin:10px 0 0">
        这一栏是只读的。<b>没有"改分"按钮</b>：分数由内容算出来，要动人只能动内容。
      </p>
    </div>
  </div>` : ''}
`;
}


function mailCard(o) {
  
  const m = (o.sum && o.sum.mail) || o.mail || {};
  if (!m.on) {
    return `<div class="acard">
      <div class="acard-h"><h2>邮件通知</h2><span class="atag">未启用</span></div>
      <div class="acard-b">
        <p class="amuted asmall" style="margin:0 0 10px;line-height:1.75">
          这个站还没配发信服务器，所以<b>论坛不会发任何邮件</b>。
          站内通知照常工作：有人回复时，顶栏信封上会出现一个小圆点。
        </p>
        <p class="amuted asmall" style="margin:0;line-height:1.75">
          要开通，在论坛容器的环境变量里加上这四项然后重启：
          <code>SMTP_HOST</code>、<code>SMTP_PORT</code>、<code>SMTP_FROM</code>，
          需要认证再加 <code>SMTP_USER</code> / <code>SMTP_PASS</code>。<br>
          465 端口自动走 TLS、587 自动走 STARTTLS，其它端口按明文。
        </p>
        ${m.reason ? `<p class="amuted asmall" style="margin:8px 0 0">现状：${esc(m.reason)}</p>` : ''}
      </div>
    </div>`;
  }

  const q = m.queue || {};
  const sw = (name, label, hint, on) => `<label class="bb-switch">
    <input type="checkbox" name="${name}" value="1"${on ? ' checked' : ''}>
    <span><b>${esc(label)}</b><span class="amuted asmall">${esc(hint)}</span></span>
  </label>`;

  return `<div class="acard">
    <div class="acard-h"><h2>邮件通知</h2><span class="atag draft">已启用</span></div>
    <div class="acard-b">
      <p class="amuted asmall" style="margin:0 0 14px;line-height:1.75">
        发信地址 <b>${esc(m.from || '—')}</b> · ${esc(m.host || '')}:${esc(String(m.port || ''))}（${esc(m.mode || '')}）。
        这里关掉就是<b>全站都不发</b>；开着时还受每个用户自己的偏好约束。
      </p>
      <form method="post" action="/admin/bbs/do">
        <input type="hidden" name="op" value="bbs_settings_mail">
        <input type="hidden" name="tab" value="settings">
        ${sw('notify_mail', '总开关', '关掉之后另外两项也一起停', m.site.notify_mail)}
        ${sw('notify_reply', '有人回复我的主题', '最常用的一项', m.site.notify_reply)}
        ${sw('notify_mention', '有人在帖子里 @ 我', '@ 的频率比回复高，可以单独关', m.site.notify_mention)}
        <button class="abtn" type="submit" style="margin-top:12px">保存</button>
      </form>
      <div class="astats" style="margin-top:18px">
        <div class="astat"><b>${q.pending || 0}</b><span>待发</span></div>
        <div class="astat"><b>${q.sent24h || 0}</b><span>24 小时已发</span></div>
        <div class="astat${(q.failed || 0) > 0 ? ' bb-warn' : ''}"><b>${q.failed || 0}</b><span>重试 3 次仍失败</span></div>
        <div class="astat"><b>${q.gaveUp || 0}</b><span>没邮箱而跳过</span></div>
      </div>
      <p class="amuted asmall" style="margin:12px 0 0;line-height:1.75">
        队列每 30 秒处理一批，失败重试 3 次。「没邮箱而跳过」是正常的：
        有些用户注册时没填邮箱，或者账号已停用 —— 那不是故障。
      </p>
    </div>
  </div>`;
}

function bansTab(o) {
  const rows = o.rows || [];
  const list = rows.length ? `<div class="atable-wrap"><table class="atable">
    <thead><tr><th>账号</th><th>状态</th><th>原因</th><th>操作</th></tr></thead>
    <tbody>${rows.map(b => `<tr>
      <td><b>${esc(b.user_name)}</b></td>
      <td class="anowrap">${b.active
        ? (b.until ? `<span class="atag draft">到 ${esc(fmtTs(b.until))}</span>` : '<span class="atag private">永久</span>')
        : '<span class="atag">已过期</span>'}</td>
      <td class="amuted asmall">${esc(b.reason || '—')}<br>由 ${esc(b.by_name || '—')} 于 ${esc(fmtTs(b.created_at))}</td>
      <td class="anowrap">${b.active ? actBtn('unban', { user: b.user_name }, '解除禁言') : '<span class="amuted asmall">—</span>'}</td>
    </tr>`).join('')}</tbody></table></div>`
    : `<p class="amuted asmall">还没有禁言记录。</p>`;

  return `<div class="acard">
    <div class="acard-h"><h2>禁言</h2></div>
    <div class="acard-b">
      <form method="post" action="/admin/bbs/do" class="bb-ban-form">
        <input type="hidden" name="op" value="ban">
        <input type="hidden" name="tab" value="bans">
        <label class="afield"><span>账号名</span>
          <input type="text" name="user" required placeholder="就是发帖显示的那个名字"></label>
        <label class="afield"><span>时长</span>
          <select name="hours">
            <option value="1">1 小时</option>
            <option value="24" selected>1 天</option>
            <option value="72">3 天</option>
            <option value="168">7 天</option>
            <option value="720">30 天</option>
            <option value="0">永久</option>
          </select></label>
        <label class="afield bb-grow"><span>原因（写给自己看的）</span>
          <input type="text" name="reason" maxlength="300" placeholder="例如：发广告群二维码"></label>
        <button class="abtn" type="submit">禁言</button>
      </form>
      <p class="amuted asmall">禁言只挡发帖和回复，看帖、收藏、举报都不受影响。解禁立刻生效。</p>
    </div>
  </div>
  <div class="acard"><div class="acard-h"><h2>记录</h2></div>
    <div class="acard-b">${list}</div></div>`;
}


function modlogTab(o) {
  const rows = o.rows || [];
  const total = Number(o.total || 0);
  const page = Number(o.page || 1);
  const pages = Math.max(Math.ceil(total / 50), 1);
  const qs = (over) => {
    const p = new URLSearchParams({ tab: 'modlog' });
    Object.assign(p, over || {});
    return '/admin/bbs?' + p.toString();
  };

  const LABEL = MODLOG_LABEL;
  
  const DANGER = new Set(['delete', 'reject', 'ban', 'delpost']);

  const kindName = (k) => (k === 'post' ? '楼层' : k === 'user' ? '账号' : '主题');

  const body = rows.length
    ? `<div class="atable-wrap"><table class="atable">
        <thead><tr><th>时间</th><th>谁</th><th>做了什么</th><th>对象</th><th>备注</th></tr></thead>
        <tbody>${rows.map(r => `<tr>
          <td class="anowrap amuted asmall">${esc(fmtTs(r.created_at))}</td>
          <td><b>${esc(r.actor || '—')}</b></td>
          <td class="anowrap"><span class="atag${DANGER.has(r.action) ? ' private' : ''}">${esc(LABEL[r.action] || r.action)}</span></td>
          <td class="anowrap amuted asmall">${esc(kindName(r.target_kind))}${
            r.topic_id && r.target_kind !== 'topic'
              ? ` · <a href="${FORUM}/topic/${r.topic_id}" target="_blank" rel="noopener">主题 ${r.topic_id} ↗</a>`
              : r.target_id ? ` #${r.target_id}` : ''}</td>
          <td class="amuted asmall">${esc(r.note || '—')}</td>
        </tr>`).join('')}</tbody></table></div>
       ${pages > 1 ? `<div class="apager">
         ${page > 1 ? `<a href="${esc(qs({ page: page - 1 }))}">‹ 上一页</a>` : ''}
         <span class="cur">${page} / ${pages}</span>
         ${page < pages ? `<a href="${esc(qs({ page: page + 1 }))}">下一页 ›</a>` : ''}
         <span class="amuted asmall">共 ${total} 条</span>
       </div>` : `<p class="amuted asmall">共 ${total} 条。</p>`}`
    : `<div class="aempty"><p>还没有管理操作记录。</p>
       <p class="amuted asmall">置顶、删帖、禁言、放行审核……做过的动作都会记在这里，只增不删。</p></div>`;

  return `<div class="acard">
    <div class="acard-h"><h2>操作留痕</h2><span class="amuted asmall">只读 · 不提供删除</span></div>
    <div class="acard-b">${body}
      <p class="amuted asmall" style="margin:14px 0 0;line-height:1.75">
        这里记的是<b>版主做过什么</b>，不是普通用户做过什么。日志只增不删 ——
        界面上故意没有"清空"和"删除某条"，因为能改的日志查不了责任。
      </p>
    </div>
  </div>`;
}

function page(ctx, data) {
  const q = ctx.url.searchParams;
  const allowed = TABS.map(t => t[0]);
  const tab = allowed.includes(q.get('tab')) ? q.get('tab') : 'overview';
  CUR_TAB = tab;
  const d = data || {};

  const head = `<div class="ahead">
    <h1 class="ah1">论坛</h1>
    <div class="ahead-act">
      <a class="abtn ghost" href="${FORUM}/" target="_blank" rel="noopener">打开论坛 ↗</a>
    </div>
  </div>`;

  if (!d.ok) {
    return {
      title: '论坛',
      active: 'bbs',
      body: head + tabsHtml(tab) + `<div class="aempty">
        <p>${esc(d.err || '论坛服务暂时连不上')}</p>
        <p class="amuted asmall">${d.off
          ? '需要在两个服务上都配置同一个 BBS_ADMIN_KEY，并让博客侧 BBS_ORIGIN 指向论坛服务。'
          : '论坛进程可能正在重启，稍后刷新这一页就会恢复。博客其它页面不受影响。'}</p>
      </div>`,
    };
  }

  let body;
  const withCtx = { ...d, url: ctx.url, page: d.page, state: q.get('state') || '' };
  switch (tab) {
    case 'cats': body = catsTab(withCtx); break;
    case 'topics': body = topicsTab(withCtx); break;
    case 'users': body = usersTab(withCtx); break;
    case 'reports': body = reportsTab(withCtx); break;
    case 'review': body = reviewTab(withCtx); break;
    case 'bans': body = bansTab(withCtx); break;
    case 'modlog': body = modlogTab(withCtx); break;
    case 'orphans': body = orphansTab(withCtx); break;
    case 'settings': body = settingsTab(withCtx); break;
    default: body = overview(withCtx);
  }

  return {
    title: '论坛',
    active: 'bbs',
    body: head + tabsHtml(tab) + body,
  };
}

module.exports = { page, fmtTs, REASON };

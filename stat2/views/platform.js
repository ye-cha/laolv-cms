'use strict';

const H = require('./html');
const i18n = require('../lib/i18n');
const { t } = i18n;
const esc = H.esc;
const fmt = H.fmt;
const layout = require('./layout');
const T = require('../lib/time');

const TZ = 480;
const DAY = 86400;

const TABS = [
  ['users', '用户与网站'],
  ['sites', '网站'],
  ['audit', '操作日志'],
  ['settings', '平台设置'],
];

function timeStr(sec) {
  if (!sec) return '-';
  return require('../lib/time').fmtDT(sec, 480);   // 平台用户列表按东八区展示（服务器时区不可靠）
}

function big(n) {
  n = Number(n) || 0;
  const en = i18n.currentLocale() === 'en';
  if (n >= 1e8) return (n / 1e8).toFixed(en ? 1 : 2) + (en ? 'B' : ' 亿');
  if (n >= 1e4) return (n / 1e4).toFixed(1) + (en ? 'M' : ' 万');
  return fmt(n);
}

function card(title, body, note) {
  return `<section class="ms-card">${title ? `<h2 class="ms-h2">${title}</h2>` : ''}${body}${note ? `<p class="ms-note">${note}</p>` : ''}</section>`;
}

function kpiBox(list) {
  return `<div class="ms-kpis">${list.map(([k, v, sub, accent]) => `<div class="ms-kpi${accent ? ' accent' : ''}">
    <div class="k">${esc(k)}</div><div class="v">${esc(v)}</div>
    <div class="s">${esc(sub || '')}</div></div>`).join('')}</div>`;
}

function flowTotal(db, fromTs) {
  try {
    const r = db.prepare(`SELECT COALESCE(SUM(pv),0) pv, COUNT(DISTINCT vid) uv,
        COUNT(DISTINCT CASE WHEN ip_hash<>'' THEN ip_hash END) ip
      FROM sessions WHERE start_ts>=?`).get(fromTs);
    return { pv: r.pv || 0, uv: r.uv || 0, ip: r.ip || 0 };
  } catch (e) { return { pv: 0, uv: 0, ip: 0 }; }
}

function flowBySite(db, fromTs) {
  const m = new Map();
  try {
    for (const r of db.prepare(`SELECT site_id, COALESCE(SUM(pv),0) pv, COUNT(DISTINCT vid) uv,
        COUNT(DISTINCT CASE WHEN ip_hash<>'' THEN ip_hash END) ip
      FROM sessions WHERE start_ts>=? GROUP BY site_id`).all(fromTs)) m.set(r.site_id, r);
  } catch (e) { /* 会话表还没建好时给空 */ }
  return m;
}

function flowByUser(db, fromTs) {
  const m = new Map();
  try {
    for (const r of db.prepare(`SELECT m.user_id uid, COALESCE(SUM(s.pv),0) pv,
        COUNT(DISTINCT s.vid) uv, COUNT(DISTINCT CASE WHEN s.ip_hash<>'' THEN s.ip_hash END) ip
      FROM sessions s JOIN members m ON m.site_id=s.site_id
      WHERE s.start_ts>=? GROUP BY m.user_id`).all(fromTs)) m.set(r.uid, r);
  } catch (e) { /* 同上 */ }
  return m;
}

function todayStart() {
  const now = Math.floor(Date.now() / 1000);
  return T.dayStartUtc(T.localDay(now, TZ), TZ);
}

function usersPage(db, q) {
  const kw = String(q.kw || '').trim().slice(0, 60);
  const showDisabled = q.disabled === '1';

  const uWhere = [];
  const uArgs = [];
  if (kw) { uWhere.push('(u.email LIKE ? OR u.nickname LIKE ?)'); uArgs.push('%' + kw + '%', '%' + kw + '%'); }
  if (!showDisabled) uWhere.push("u.status='active'");
  const users = db.prepare(`SELECT u.id, u.email, u.nickname, u.role, u.status, u.tier, u.approved,
      u.created_at, u.last_login_at, u.audit_note, u.apply_site_name, u.apply_site_url,
      (SELECT COUNT(*) FROM members m WHERE m.user_id=u.id) siteCount
    FROM users u
    ${uWhere.length ? 'WHERE ' + uWhere.join(' AND ') : ''}
    ORDER BY (u.role='admin') DESC,
      (SELECT COUNT(*) FROM members m WHERE m.user_id=u.id) DESC,
      u.created_at ASC, u.id ASC`).all(...uArgs);

  const siteRows = db.prepare(`SELECT m.user_id, m.role mrole, s.id, s.name, s.domain, s.enabled,
      s.tz_offset, s.record_rate,
      COALESCE((SELECT SUM(a.pv) FROM agg_day a WHERE a.site_id=s.id AND a.dim='path'),0) pv
    FROM members m JOIN sites s ON s.id=m.site_id
    ORDER BY pv DESC`).all();
  const sitesOf = new Map();
  for (const r of siteRows) {
    if (!sitesOf.has(r.user_id)) sitesOf.set(r.user_id, []);
    sitesOf.get(r.user_id).push(r);
  }

  const todayPv = flowByUser(db, todayStart());
  const todayUv = flowBySite(db, todayStart());
  const pendingList = db.prepare(`SELECT id,email,nickname,created_at,apply_site_name,apply_site_url
    FROM users WHERE approved=0 AND role<>'admin' ORDER BY id ASC LIMIT 30`).all();

  const rowsHtml = users.map(u => {
    const all = sitesOf.get(u.id) || [];
    const totalPv = all.reduce((a, r) => a + r.pv, 0);
    const td = flowByUser0(todayPv, u.id);
    const nick = u.nickname || String(u.email).split('@')[0];

    const MAX_SHOW = 3;
    const list = all.slice(0, MAX_SHOW);
    const rest = all.length - list.length;
    const span = Math.max(1, list.length + (rest > 0 ? 1 : 0));

    const tags = [
      u.role === 'admin' ? `<span class="ms-tag new">${esc(t('超管'))}</span>` : '',
      u.tier === 'vip' ? `<span class="ms-tag new">VIP</span>` : '',
      u.status !== 'active' ? `<span class="ms-tag old">${esc(t('停用'))}</span>` : '',
      u.approved ? '' : `<span class="ms-tag old">${esc(t('待开通'))}</span>`,
    ].filter(Boolean).join(' ');

    const head = `<td rowspan="${span}" class="pf-user-cell">
      <b>${esc(nick)}</b> ${tags}
      <div class="mono muted">${esc(u.email)}</div>
      <div class="pf-user-sum">
        <span>${all.length
          ? `<a href="/platform?tab=sites&kw=${encodeURIComponent(u.email)}">${esc(t('{n} 个网站', { n: all.length }))}</a>`
          : esc(t('{n} 个网站', { n: 0 }))}</span>
        <span>${esc(t('累计 {n}', { n: big(totalPv) }))}</span>
        <span>${esc(t('今日 {n}', { n: big(td.pv) }))}</span>
        <span>UV ${esc(big(td.uv || 0))}</span>
      </div>
      <div class="pf-acts pf-user-acts">
        <button class="ms-seg${u.approved ? '' : ' primary'}" onclick="PF.setApproved(${u.id},${u.approved ? 0 : 1},'${esc(u.email)}')">${u.approved ? esc(t('撤回开通')) : esc(t('开通统计'))}</button>
        <button class="ms-seg" onclick="PF.setTier(${u.id},'${u.tier === 'vip' ? 'free' : 'vip'}','${esc(u.email)}')">${u.tier === 'vip' ? esc(t('取消 VIP')) : esc(t('设 VIP'))}</button>
        <button class="ms-seg" onclick="PF.toggleUser(${u.id},'${u.status === 'active' ? 'disabled' : 'active'}')">${u.status === 'active' ? esc(t('停用')) : esc(t('启用'))}</button>
        <button class="ms-seg" onclick="PF.resetPw(${u.id},'${esc(u.email)}')">${esc(t('重置密码'))}</button>
        <button class="ms-seg" onclick="PF.setRole(${u.id},'${u.role === 'admin' ? 'user' : 'admin'}')">${u.role === 'admin' ? esc(t('撤超管')) : esc(t('设超管'))}</button>
        <button class="ms-seg danger" onclick="PF.delUser(${u.id},'${esc(u.email)}')">${esc(t('删除'))}</button>
      </div>
      ${u.audit_note ? `<div class="ms-note" style="margin:4px 0 0;font-size:11.5px">${esc(u.audit_note)}</div>` : ''}
    </td>`;

    if (!all.length) {
      return `<tr class="pf-uroot">${head}
        <td class="muted" colspan="4">${esc(t('还没有网站'))}</td></tr>`;
    }

    return list.map((r, i) => `<tr class="${i === 0 ? 'pf-uroot' : 'pf-usub'}">
      ${i === 0 ? head : ''}
      <td class="pf-sitecell" data-site="${esc(r.id)}" data-name="${esc(r.name)}"
          data-domain="${esc(r.domain)}" data-tz="${r.tz_offset | 0}"
          data-rec="${r.record_rate | 0}" data-enabled="${r.enabled ? 1 : 0}">
        <b>${esc(r.name)}</b>
        ${r.enabled ? '' : `<span class="ms-tag old">${esc(t('停采'))}</span>`}
        <div class="mono muted">${esc(r.domain)}</div>
      </td>
      <td class="num">${fmt((todayUv.get(r.id) || {}).uv || 0)}</td>
      <td class="num">${fmt(r.pv)}</td>
      <td class="pf-acts">
        <a class="ms-seg" href="/admin?site=${esc(r.id)}">${esc(t('看数据'))}</a>
        <button class="ms-seg" onclick="PF.siteDrawer('${esc(r.id)}')">${esc(t('管理'))}</button>
      </td>
    </tr>`).join('') + (rest > 0 ? `<tr class="pf-usub"><td colspan="4" class="muted" style="font-size:12.5px">
      <a href="/platform?tab=sites&kw=${encodeURIComponent(u.email)}">${esc(t('还有 {n} 个网站，去网站页看', { n: rest }))}</a>
    </td></tr>` : '');
  }).join('');

  const table = users.length ? `<div class="pf-scroll"><table class="ms-t pf-ut">
    <thead><tr>
      <th style="width:250px">${esc(t('用户'))}</th>
      <th>${esc(t('网站'))}</th>
      <th class="num" style="width:90px">${esc(t('今日 UV'))}</th>
      <th class="num" style="width:110px">${esc(t('浏览量'))}</th>
      <th style="width:150px">${esc(t('操作'))}</th>
    </tr></thead>
    <tbody>${rowsHtml}</tbody></table></div>`
    : `<div class="ms-empty"><b>${esc(kw ? t('没有匹配的用户') : t('还没有用户'))}</b>${esc(t('等有人在 laolv.org 注册并登录统计后，就会出现在这里。'))}</div>`;

  const pendingBox = pendingList.length ? `<div class="ms-alert" style="margin-bottom:14px">
    <b>${esc(t('有 {n} 个账号等着开通统计权限', { n: pendingList.length }))}</b>
    <div style="margin-top:6px;font-size:13px">${esc(t('他们在 laolv.org 注册了账号，但没有统计权限（不能建站采集）。点下面的人名直接开通。'))}</div>
    <div class="pf-pending">${pendingList.map(r =>
      `<button class="ms-seg primary" onclick="PF.setApproved(${r.id},1,'${esc(r.email)}')">
        ${esc(r.nickname || String(r.email).split('@')[0])}
        <small>${esc(r.apply_site_url || r.email)}</small></button>`).join('')}</div>
  </div>` : '';

  const totalPv = siteRows.reduce((a, r) => a + r.pv, 0);
  const bar = `<form class="pf-bar" method="get" action="/platform">
    <input name="kw" value="${esc(kw)}" placeholder="${esc(t('搜账号、昵称或域名'))}" aria-label="${esc(t('搜账号、昵称或域名'))}">
    <button class="ms-seg" type="submit">${esc(t('搜索'))}</button>
    ${kw ? `<a href="/platform" class="pf-clear">${esc(t('清除'))}</a>` : ''}
    <label class="pf-check">
      <input type="checkbox" name="disabled" value="1"${showDisabled ? ' checked' : ''}
        onchange="this.form.submit()"> ${esc(t('含已停用'))}</label>
    <span class="pf-total">
      ${esc(t('{u} 个用户 · {s} 个网站 · 累计 {pv} 次浏览', { u: users.length, s: siteRows.length, pv: big(totalPv) }))}</span>
  </form>`;

  const newForm = `<details class="pf-newbox">
    <summary>${esc(t('+ 新增用户（直接开通，不用走审核）'))}</summary>
    <form id="pfNewUser" onsubmit="return PF.newUser(this)" class="pf-newform">
      <label>${esc(t('账号'))}<input type="text" name="email" required placeholder="${esc(t('邮箱或用户名'))}" autocomplete="off"></label>
      <label>${esc(t('昵称'))}<input type="text" name="nickname" maxlength="20" placeholder="${esc(t('可不填'))}"></label>
      <label>${esc(t('密码'))}<input type="text" name="pw" placeholder="${esc(t('留空自动生成'))}" autocomplete="new-password"></label>
      <label>${esc(t('网站名称'))}<input type="text" name="siteName" maxlength="60" placeholder="${esc(t('例如：浏览工坊'))}"></label>
      <label>${esc(t('网站域名'))}<input type="text" name="siteUrl" maxlength="160" placeholder="${esc(t('例如：liulanqi.com'))}"></label>
      <label class="pf-checkcell"><input type="checkbox" name="vip"> ${esc(t('设为 VIP（可开屏幕录制）'))}</label>
      <div class="pf-newacts">
        <button class="ms-seg primary" type="submit">${esc(t('创建用户'))}</button>
        <span class="pf-hint">${esc(t('网站名和域名都填了才会顺带建站；域名已被占用则只建账号。'))}</span>
      </div>
    </form>
  </details>`;

  return `<h1 class="ms-h1">${esc(t('用户与网站'))}</h1>
    <p class="ms-note" style="margin:0 0 14px">
      ${esc(t('一个用户一行，下面挂着他名下的网站与浏览量。想按网站看（先有域名再找是谁的）用「网站」页。'))}</p>
    ${pendingBox}
    ${newForm}
    ${bar}
    ${card('', table)}
    ${siteDrawerHtml()}`;
}

function flowByUser0(map, uid) {
  return map.get(uid) || { pv: 0, uv: 0, ip: 0 };
}

const SORTS = [
  ['uv', '今日 UV'],
  ['ip', '今日 IP'],
  ['pv', '累计浏览'],
  ['name', '站点'],
];

function sites(db, q) {
  const kw = String(q.kw || '').trim().slice(0, 60);
  const sort = SORTS.some(([k]) => k === String(q.sort)) ? String(q.sort) : 'uv';
  const where = kw ? `WHERE s.name LIKE ? OR s.domain LIKE ? OR EXISTS(
      SELECT 1 FROM members m JOIN users u ON u.id=m.user_id
      WHERE m.site_id=s.id AND u.email LIKE ?)` : '';
  const args = kw ? ['%' + kw + '%', '%' + kw + '%', '%' + kw + '%'] : [];

  const rows = db.prepare(`SELECT s.id, s.name, s.domain, s.enabled, s.features, s.record_rate,
      s.tz_offset, s.created_at, COALESCE(SUM(a.pv),0) pv,
      (SELECT u.email FROM members m JOIN users u ON u.id=m.user_id
        WHERE m.site_id=s.id AND m.role='owner' LIMIT 1) owner,
      (SELECT COUNT(*) FROM members m WHERE m.site_id=s.id) members
    FROM sites s LEFT JOIN agg_day a ON a.site_id=s.id AND a.dim='path'
    ${where} GROUP BY s.id LIMIT 2000`).all(...args);

  const flow = flowBySite(db, todayStart());
  const fv = (r, k) => Number((flow.get(r.id) || {})[k] || 0);
  const cmp = {
    uv: (a, b) => fv(b, 'uv') - fv(a, 'uv') || Number(b.pv) - Number(a.pv),
    ip: (a, b) => fv(b, 'ip') - fv(a, 'ip') || fv(b, 'uv') - fv(a, 'uv'),
    pv: (a, b) => Number(b.pv) - Number(a.pv),
    name: (a, b) => String(a.name).localeCompare(String(b.name), 'zh-Hans-CN'),
  }[sort];
  rows.sort(cmp);

  const sortLink = (k, label) => {
    const on = sort === k;
    const href = `/platform?tab=sites${kw ? '&kw=' + encodeURIComponent(kw) : ''}&sort=${k}`;
    return `<a class="ms-note" href="${href}" style="margin:0;${on ? 'color:var(--ink);font-weight:700' : ''}">${esc(t(label))}${on ? ' ↓' : ''}</a>`;
  };

  const body = rows.length ? `<div class="pf-scroll"><table class="ms-t">
    <thead><tr>
      <th>${esc(t('站点'))}</th><th>${esc(t('所有者'))}</th>
      <th class="num">${esc(t('今日 UV'))}</th><th class="num">${esc(t('今日 IP'))}</th>
      <th class="num">${esc(t('累计浏览'))}</th>
      <th>${esc(t('采集'))}</th><th>${esc(t('功能'))}</th><th style="width:210px">${esc(t('操作'))}</th>
    </tr></thead>
    <tbody>${rows.map(r => {
      const feats = String(r.features || '').split(',').filter(Boolean);
      const featTxt = feats.map(f => ({ ev: t('事件'), heat: t('热区'), depth: t('深度'), rec: t('录屏') })[f] || f).join('·') || t('无');
      const f = flow.get(r.id) || {};
      return `<tr data-site="${esc(r.id)}" data-name="${esc(r.name)}" data-domain="${esc(r.domain)}"
        data-tz="${r.tz_offset | 0}" data-rec="${r.record_rate | 0}" data-enabled="${r.enabled ? 1 : 0}">
        <td><b>${esc(r.name)}</b><div class="mono muted">${esc(r.domain)}</div></td>
        <td class="mono muted" style="font-size:12px">${esc(r.owner || t('（无 owner）'))}</td>
        <td class="num"><b>${fmt(f.uv || 0)}</b></td>
        <td class="num">${fmt(f.ip || 0)}</td>
        <td class="num">${fmt(r.pv)}</td>
        <td>${r.enabled ? '<span class="ms-tag new">' + esc(t('采集')) + '</span>' : '<span class="ms-tag old">' + esc(t('停采')) + '</span>'}</td>
        <td class="muted" style="font-size:12px">${esc(featTxt)}${r.record_rate > 0 ? ` · ${esc(t('录屏'))}${r.record_rate}%` : ''}</td>
        <td class="pf-acts">
          <a class="ms-seg" href="/admin?site=${esc(r.id)}">${esc(t('看数据'))}</a>
          <button class="ms-seg" onclick="PF.siteDrawer('${esc(r.id)}')">${esc(t('管理'))}</button>
          <button class="ms-seg" onclick="PF.toggleSite('${esc(r.id)}',${r.enabled ? 0 : 1})">${r.enabled ? esc(t('停采')) : esc(t('开采集'))}</button>
          <button class="ms-seg danger" onclick="PF.delSite('${esc(r.id)}','${esc(r.name)}')">${esc(t('删除'))}</button>
        </td>
      </tr>`;
    }).join('')}</tbody></table></div>`
    : `<div class="ms-empty">${kw ? esc(t('没有匹配的站点')) : esc(t('还没有站点'))}</div>`;

  const search = `<form class="pf-bar" method="get" action="/platform">
    <input type="hidden" name="tab" value="sites">
    <input type="hidden" name="sort" value="${esc(sort)}">
    <input name="kw" value="${esc(kw)}" placeholder="${esc(t('搜站点名、域名或所有者账号'))}"
      aria-label="${esc(t('搜站点名、域名或所有者账号'))}">
    <button class="ms-seg" type="submit">${esc(t('搜索'))}</button>
    ${kw ? `<a href="/platform?tab=sites&sort=${esc(sort)}" class="pf-clear">${esc(t('清除'))}</a>` : ''}
    <button class="ms-btn primary" type="button" onclick="PF.newSite()">＋ ${esc(t('添加网站'))}</button>
    <span class="pf-total">${esc(t('共 {n} 个站点', { n: rows.length }))}</span>
  </form>
  <div class="pf-sorts">
    <span class="pf-sorts-lb">${esc(t('排序'))}</span>
    ${SORTS.map(([k, label]) => sortLink(k, label)).join('')}
  </div>`;

  return `<h1 class="ms-h1">${esc(t('网站'))}</h1>
    <p class="ms-note" style="margin:0 0 14px">
      ${esc(t('停采是立即生效的：/collect 直接丢弃，对方网站不用改代码。删除会连同该站的明细、会话、聚合、录屏一起删掉，不可恢复。'))}
      ${esc(t('点「管理」可以改站名、域名、时区、录屏采样，以及给这个站加/移除成员。'))}</p>
    ${search}
    ${card('', body)}
    ${siteDrawerHtml()}`;
}

function auditPage(db, q) {
  const OPS = require('../lib/platform-ops');
  const kw = String(q.kw || '').trim().slice(0, 60);
  const action = String(q.action || '').trim().slice(0, 60);
  const limit = Math.min(200, parseInt(q.limit, 10) || 50);
  const offset = Math.max(0, parseInt(q.offset, 10) || 0);

  const d = OPS.listAudit({ kw, action, limit, offset });

  const ACT = {
    'user.create': '新建账号', 'user.approve': '通过审核', 'user.reject': '驳回审核',
    'user.role': '改超管', 'user.tier': '改等级', 'user.status': '启用/停用',
    'user.nickname': '改昵称', 'user.resetpw': '重置密码', 'user.delete': '删除账号',
    'site.update': '改站点设置', 'site.delete': '删除站点',
    'site.member.add': '加站点成员', 'site.member.remove': '移除站点成员',
    'settings.save': '改平台设置',
  };
  const actLabel = a => ACT[a] || a;

  const filter = `<form class="ms-filter" method="get" action="/platform"
      style="display:flex;gap:8px;align-items:center;margin-bottom:14px;flex-wrap:wrap">
    <input type="hidden" name="tab" value="audit">
    <input name="kw" value="${esc(kw)}" placeholder="${esc(t('搜操作人、对象或说明'))}"
      style="height:32px;padding:0 10px;border:1px solid var(--line);border-radius:var(--r);font:inherit;min-width:220px">
    <select name="action" class="ms-in" style="height:32px">
      <option value="">${esc(t('全部动作'))}</option>
      ${d.actions.map(a => `<option value="${esc(a.action)}"${action === a.action ? ' selected' : ''}>${esc(actLabel(a.action))}（${a.n}）</option>`).join('')}
    </select>
    <button class="ms-seg" type="submit" style="padding:6px 14px">${esc(t('筛选'))}</button>
    ${kw || action ? `<a href="/platform?tab=audit" class="ms-note" style="margin:0">${esc(t('清除'))}</a>` : ''}
    <span class="ms-note" style="margin:0 0 0 auto">${esc(t('共 {n} 条', { n: d.total }))}</span>
  </form>`;

  const rows = d.rows.length ? `<table class="ms-t">
    <thead><tr>
      <th style="width:150px">${esc(t('时间'))}</th>
      <th style="width:150px">${esc(t('操作人'))}</th>
      <th style="width:110px">${esc(t('动作'))}</th>
      <th>${esc(t('说明'))}</th>
      <th style="width:130px">${esc(t('对象'))}</th>
      <th style="width:120px">${esc(t('来源 IP'))}</th>
    </tr></thead>
    <tbody>${d.rows.map(r => `<tr>
      <td class="muted" style="font-size:12px">${esc(timeStr(r.ts))}</td>
      <td class="mono" style="font-size:12px">${esc(r.actor_email || '#' + r.actor_id)}</td>
      <td><span class="ms-tag">${esc(actLabel(r.action))}</span></td>
      <td style="font-size:13px">${esc(r.detail || '—')}</td>
      <td class="mono muted" style="font-size:11.5px">${esc(r.target || '—')}</td>
      <td class="mono muted" style="font-size:11.5px">${esc(r.ip || '—')}</td>
    </tr>`).join('')}</tbody></table>`
    : `<div class="ms-empty"><b>${esc(t('还没有操作记录'))}</b>${esc(t('审核、改等级、停用、删站这些动作都会记在这里。'))}</div>`;

  const pages = Math.max(1, Math.ceil(d.total / limit));
  const curPage = Math.floor(offset / limit) + 1;
  const pager = pages > 1 ? `<div class="ms-pager">
    <span class="ms-pager-info">${esc(t('第 {p} / {n} 页', { p: curPage, n: pages }))}</span>
    ${curPage > 1 ? `<a class="ms-seg" href="${esc(pageHref(q, 'audit', offset - limit))}">${esc(t('上一页'))}</a>` : ''}
    ${curPage < pages ? `<a class="ms-seg" href="${esc(pageHref(q, 'audit', offset + limit))}">${esc(t('下一页'))}</a>` : ''}
  </div>` : '';

  return `<h1 class="ms-h1">${esc(t('操作日志'))}</h1>
    <p class="ms-note" style="margin:0 0 14px">${esc(t('记录超管对账号与站点做的每一次改动。只读、不可删除 —— 能被改的日志等于没有日志。日志里不保存密码与被改的具体值。'))}</p>
    ${filter}
    ${card('', rows)}
    ${pager}`;
}

function pageHref(q, tab, offset) {
  const u = new URLSearchParams({ tab });
  if (q.kw) u.set('kw', q.kw);
  if (q.action) u.set('action', q.action);
  if (offset > 0) u.set('offset', String(offset));
  return '/platform?' + u.toString();
}

function settingsPage() {
  const OPS = require('../lib/platform-ops');
  const st = OPS.getSettings();
  const q = OPS.quotaLeft();

  const quotaHint = q.remain === null
    ? t('当前不限站点数')
    : t('当前已用 {u} / {q} 个站点，还可开通 {r} 个', { u: q.used, q: q.quota, r: q.remain });

  return `<h1 class="ms-h1">${esc(t('平台设置'))}</h1>
    <p class="ms-note" style="margin:0 0 14px">${esc(t('这里的开关对所有用户立即生效，不需要重启服务。'))}</p>

    <form id="pfSettings" onsubmit="return PF.saveSettings(this)">
      ${card(esc(t('站点配额')), `
        <label style="display:block;font-size:12.5px;color:var(--ink2);margin-bottom:6px">${esc(t('最多允许开通多少个站点（0 = 不限）'))}</label>
        <input name="siteQuota" class="ms-in" style="height:34px;width:160px" value="${esc(st.siteQuota)}" inputmode="numeric">
        <p class="ms-note">${esc(quotaHint)}。${esc(t('首页那句「首期限 N 个站点」读的就是这个数字，改完自动同步。'))}</p>`)}

      ${card(esc(t('数据保留')), `
        <label style="display:block;font-size:12.5px;color:var(--ink2);margin-bottom:6px">${esc(t('新建站点默认保留多少天明细'))}</label>
        <input name="defaultRetention" class="ms-in" style="height:34px;width:120px" value="${esc(st.defaultRetention)}" inputmode="numeric">
        <p class="ms-note">${esc(t('只影响之后新建的站点，现有站点不变 —— 改小会删掉老数据，不能一键对所有站生效。'))}</p>`)}

      ${card(esc(t('平台公告')), `
        <label style="display:block;font-size:12.5px;color:var(--ink2);margin-bottom:6px">${esc(t('显示在所有后台页面顶部（留空 = 不显示）'))}</label>
        <textarea name="notice" class="ms-in" rows="3" maxlength="500"
          style="height:auto;min-height:72px;padding:9px 10px;width:100%;font-size:13.5px;line-height:1.7">${esc(st.notice)}</textarea>
        <p class="ms-note">${esc(t('给自己人看的通知，例如「今晚 23:00 维护」。所有登录用户都能看到。'))}</p>`)}

      <div style="display:flex;gap:12px;align-items:center;flex-wrap:wrap">
        <button class="ms-btn primary" type="submit" style="height:34px;padding:0 20px">${esc(t('保存设置'))}</button>
        <span class="ms-note" style="margin:0">${esc(t('保存后立即生效，无需重启。改动会记进「操作日志」。'))}</span>
      </div>
    </form>`;
}

function siteDrawerHtml() {
  return `<div class="ms-drawer" id="siteDrawer" onclick="if(event.target===this)PF.closeSiteDrawer()">
  <div>
    <button class="ms-close" onclick="PF.closeSiteDrawer()">×</button>
    <div id="siteDrawerBody"></div>
  </div>
</div>`;
}

function content(sub, db, q) {
  const map = {
    users: () => usersPage(db, q),
    sites: () => sites(db, q),
    audit: () => auditPage(db, q),
    settings: () => settingsPage(db, q),
  };
  try {
    return (map[sub] || map.users)();
  } catch (e) {
    console.error('platform render fail', sub, e.message);
    return `<h1 class="ms-h1">${esc(t('页面加载失败'))}</h1><div class="ms-empty">${esc(e.message)}</div>`;
  }
}

function tabs(sub, embed) {
  const tail = embed ? '&embed=1' : '';
  return `<div class="pf-tabs">${TABS.map(([k, label]) =>
    `<a href="/platform${k === 'users' ? '' : '?tab=' + k}${tail}" class="${sub === k ? 'on' : ''}">${esc(t(label))}</a>`
  ).join('')}</div>`;
}

function buildData(db, sub) {
  return { sub };
}

function render(sub, data, ctx) {
  const embed = !!ctx.embed;
  const content = embed
    ? String(ctx.content || '').replace(
      /<form([^>]*\baction="\/platform"[^>]*)>/g,
      '<form$1><input type="hidden" name="embed" value="1">')
    : String(ctx.content || '');
  const body = tabs(sub, embed) + content
    + `<script>
// esc 供抽屉里拼 HTML 时转义用户填的内容（站名、账号可能有 < > "）
function esc(s) {
  return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;')
    .replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}
var PF = {
  call: function (url, method, body) {
    return fetch(url, {
      method: method || 'POST', credentials: 'same-origin',
      headers: { 'content-type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined
    }).then(function (r) { return r.json().then(function (j) { return { code: r.status, body: j }; }); });
  },
  done: function (res, okMsg) {
    if (res.code === 200) { alert(okMsg || T('已生效')); location.reload(); }
    else alert(T('失败') + '：' + ((res.body && res.body.err) || T('未知原因')));
  },
  toggleUser: function (id, status) {
    if (status === 'disabled' && !confirm(T('停用后该用户会立刻掉线且无法登录，确定？'))) return;
    PF.call('/api/admin/users/' + id, 'PATCH', { status: status })
      .then(function (r) { PF.done(r, status === 'active' ? T('已启用') : T('已停用')); });
  },
  setRole: function (id, role) {
    // ★ 用一条带占位的整句，别拼「确定要」+ 动词 + 「？」：
    //   中文拼出来没问题，英文会变成 "Are you sure you want to revoke super admin？"
    //   —— 前半截英文、后半截（全角问号）中文，两端都不对。
    var verb = role === 'admin'
      ? T('把这个用户设为超级管理员（能管所有用户和站点）')
      : T('撤销这个用户的超级管理员权限');
    if (!confirm(T('确定要{v}？', { v: verb }))) return;
    PF.call('/api/admin/users/' + id, 'PATCH', { role: role })
      .then(function (r) { PF.done(r, T('已更新')); });
  },

  /** 审核通过 / 驳回 */
  setApproved: function (id, ok, email) {
    if (ok) {
      if (!confirm(T('通过 {x} 的审核？', { x: email }) + '\\n\\n' + T('通过后对方就能创建站点、开始统计；申请里填的域名如果没被占用，站点会自动建好。'))) return;
      PF.call('/api/admin/users/' + id, 'PATCH', { approved: 1, note: '审核通过' })
        .then(function (r) {
          if (r.code !== 200) return alert(T('失败') + '：' + ((r.body && r.body.err) || T('未知原因')));
          var s = r.body && r.body.createdSite;
          alert(s ? T('已通过审核，站点已建好') + '：' + s.domain : T('已通过审核'));
          location.reload();
        });
    } else {
      var why = prompt(T('驳回 {x} 的审核？', { x: email }) + '\\n\\n' + T('可以填一个原因，对方在后台能看到'), '');
      if (why === null) return;   // 点取消就什么都不做
      PF.call('/api/admin/users/' + id, 'PATCH', {
        approved: 0,
        note: why.trim() || T('审核未通过，如有疑问请联系统计管理员'),
      }).then(function (r) { PF.done(r, T('已驳回')); });
    }
  },

  /** 设为 / 取消 VIP（唯一能开屏幕录制的等级） */
  setTier: function (id, tier, email) {
    if (tier === 'vip') {
      if (!confirm(T('把 {x} 设为 VIP？', { x: email }) + '\\n\\n' + T('VIP 可以开启屏幕录制，他名下所有站点都会变成 VIP 站点。'))) return;
    } else {
      if (!confirm(T('取消 {x} 的 VIP？', { x: email }) + '\\n\\n' + T('他名下所有站点会立刻关闭屏幕录制（已录的保留到过期为止），其他统计不受影响。'))) return;
    }
    PF.call('/api/admin/users/' + id, 'PATCH', { tier: tier })
      .then(function (r) { PF.done(r, T('已更新等级')); });
  },
  resetPw: function (id, email) {
    if (!confirm(T('给 {x} 重置密码？', { x: email }) + '\\n\\n' + T('会给一个随机临时密码，旧密码立即失效、该用户所有设备下线。'))) return;
    PF.call('/api/admin/users/' + id + '/reset-password', 'POST', {})
      .then(function (r) {
        if (r.code !== 200) return alert(T('失败') + '：' + ((r.body && r.body.err) || T('未知原因')));
        alert(T('临时密码') + '：' + r.body.password + '\\n\\n' + T('请转告用户，让他登录后立刻到「安全设置」改掉。'));
      });
  },

  /** 新增用户（直接开通） */
  newUser: function (form) {
    var f = form;
    var body = {
      email: f.email.value.trim(),
      nickname: f.nickname.value.trim(),
      pw: f.pw.value.trim(),
      siteName: f.siteName.value.trim(),
      siteUrl: f.siteUrl.value.trim(),
      tier: f.vip.checked ? 'vip' : 'free'
    };
    if (!body.email) { alert(T('请填账号')); return false; }
    if (body.siteUrl && !body.siteName) { alert(T('填了域名就顺手把网站名称也填上')); return false; }
    PF.call('/api/admin/users', 'POST', body).then(function (r) {
      if (r.code !== 200) return alert(T('失败') + '：' + ((r.body && r.body.err) || T('未知原因')));
      var msg = T('账号已创建') + '\\n\\n' + T('账号') + '：' + body.email +
        '\\n' + T('密码') + '：' + r.body.password;
      if (r.body.site) msg += '\\n' + T('站点已建好') + '：' + r.body.site.domain;
      msg += '\\n\\n' + T('把账号密码转告对方，让他登录后改掉密码。');
      alert(msg);
      location.reload();
    });
    return false;
  },

  delUser: function (id, email) {
    if (!confirm(T('删除用户 {x}？', { x: email }) + '\\n\\n' + T('会同时移除他名下站点的成员关系，站点数据本身保留。此操作不可恢复。'))) return;
    PF.call('/api/admin/users/' + id, 'DELETE').then(function (r) { PF.done(r, T('已删除')); });
  },
  toggleSite: function (id, enabled) {
    if (!enabled && !confirm(T('停采后该站点立刻不再记录数据（/collect 直接丢弃），确定？'))) return;
    PF.call('/api/admin/sites/' + id, 'PATCH', { enabled: !!enabled })
      .then(function (r) { PF.done(r, enabled ? T('已恢复采集') : T('已停止采集')); });
  },
  /** 保存平台设置（注册开关/配额/保留/公告） */
  saveSettings: function (form) {
    var body = {
      siteQuota: form.siteQuota.value.trim(),
      defaultRetention: form.defaultRetention.value.trim(),
      notice: form.notice.value.trim()
    };
    PF.call('/api/admin/settings', 'PATCH', body).then(function (r) {
      if (r.code !== 200) return alert(T('失败') + '：' + ((r.body && r.body.err) || T('未知原因')));
      alert(T('已保存，立即生效'));
      location.reload();
    });
    return false;
  },

  /** 打开站点管理抽屉：先拉成员，再渲染 */
  siteDrawer: function (id) {
    // 站点的名字/时区/录屏率挂在站点单元格（td.pf-sitecell[data-*]）上。
    // ★ 不能挂在 <tr> 上：用户主行同时是"这个用户的第一个站点"那一行，
    //   挂 tr 会让你把它当成"站点行"，选择器一查一个准，全都错位。
    var cell = document.querySelector('[data-site="' + id + '"]');
    var d = cell ? cell.dataset : { name: '', domain: id, tz: 480, rec: 0 };
    var box = document.getElementById('siteDrawerBody');
    box.innerHTML = '<div class="ms-empty">' + T('加载中…') + '</div>';
    document.getElementById('siteDrawer').classList.add('on');

    PF.call('/api/admin/sites/' + id + '/members', 'GET').then(function (r) {
      var ms = (r.body && r.body.members) || [];
      var memHtml = ms.map(function (m) {
        return '<tr><td><b>' + esc(m.nickname || m.email.split('@')[0]) + '</b>'
          + '<div class="mono muted">' + esc(m.email) + '</div></td>'
          + '<td>' + (m.role === 'owner' ? '<span class="ms-tag new">' + T('所有者') + '</span>'
            : '<span class="ms-tag">' + T('只读') + '</span>') + '</td>'
          + '<td class="pf-acts">' + (m.role === 'owner' ? '<span class="muted">—</span>'
            // 属性里的引号用 &#39;（HTML 实体）：这段 JS 位于 Node 模板字符串内部，
            // 写反斜杠转义会被模板字符串吃掉一层，浏览器收到两个相邻单引号 → 语法错。
            // （注释里也不能出现反引号，那会直接截断模板字符串 —— 这里踩过一次。）
            : '<button class="ms-seg danger" onclick="PF.removeMember(&#39;' + id + '&#39;,' + m.user_id + ')">' + T('移除') + '</button>')
          + '</td></tr>';
      }).join('');

      box.innerHTML =
        '<h3>' + esc(d.name || id) + ' <small class="mono muted" style="font-size:12px">' + esc(d.domain || '') + '</small></h3>'
        + '<form id="pfSiteEdit" onsubmit="return PF.saveSite(&#39;' + id + '&#39;)">'
        + '<div class="ms-drawer-h">' + T('站点设置') + '</div>'
        + '<label style="display:block;font-size:12.5px;color:var(--ink2);margin-bottom:4px">' + T('站名') + '</label>'
        + '<input name="name" class="ms-in" style="height:34px;width:100%;margin-bottom:12px" value="' + esc(d.name || '') + '">'
        // 域名可改（2026-11-24）：客户换域名（.com → .cn）时，以前只能删站重建，
        // 重建等于把历史数据全丢了。站点主键是 id，域名只是唯一键，改它不动任何数据。
        + '<label style="display:block;font-size:12.5px;color:var(--ink2);margin-bottom:4px">' + T('域名（改这里不会影响已有数据）') + '</label>'
        + '<input name="domain" class="ms-in" style="height:34px;width:100%;margin-bottom:12px" value="' + esc(d.domain || '') + '">'
        + '<label style="display:block;font-size:12.5px;color:var(--ink2);margin-bottom:4px">' + T('时区（分钟，东八区 = 480）') + '</label>'
        + '<input name="tz" class="ms-in" style="height:34px;width:160px;margin-bottom:12px" value="' + esc(d.tz || '480') + '" inputmode="numeric">'
        + '<label style="display:block;font-size:12.5px;color:var(--ink2);margin-bottom:4px">' + T('录屏采样率 %（0 = 关闭）') + '</label>'
        + '<input name="rec" class="ms-in" style="height:34px;width:160px;margin-bottom:4px" value="' + esc(d.rec || '0') + '" inputmode="numeric">'
        + '<p class="ms-note">' + T('采样率直接影响磁盘：10 万 PV/天时 10% 与 5% 相差约 73MB/天。') + '</p>'
        + '<button class="ms-btn primary" type="submit" style="height:34px;padding:0 18px;margin-top:10px">' + T('保存站点设置') + '</button>'
        + '</form>'
        + '<div class="ms-drawer-h">' + T('成员') + ' <small>' + T('所有者不能移除') + '</small></div>'
        + '<table class="ms-t"><tbody>' + (memHtml || '<tr><td class="muted">' + T('没有成员') + '</td></tr>') + '</tbody></table>'
        + '<div class="ms-drawer-h">' + T('加成员') + '</div>'
        + '<form onsubmit="return PF.addMember(&#39;' + id + '&#39;,this)" style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">'
        + '<input name="email" class="ms-in" style="height:34px;min-width:220px" placeholder="' + T('填对方账号，例如 a@b.com') + '">'
        + '<button class="ms-btn" type="submit" style="height:34px;padding:0 16px">' + T('加入') + '</button>'
        + '<span class="ms-note" style="margin:0">' + T('加入后对方只能看数据，不能改配置。') + '</span></form>';
    });
  },
  closeSiteDrawer: function () { document.getElementById('siteDrawer').classList.remove('on'); },

  saveSite: function (id) {
    var f = document.getElementById('pfSiteEdit');
    PF.call('/api/admin/sites/' + id, 'PATCH', {
      name: f.name.value.trim(), domain: f.domain.value.trim(),
      tz_offset: parseInt(f.tz.value, 10), record_rate: parseInt(f.rec.value, 10)
    }).then(function (r) {
      if (r.code !== 200) return alert(T('失败') + '：' + ((r.body && r.body.err) || T('未知原因')));
      alert(T('站点设置已保存'));
      location.reload();
    });
    return false;
  },

  /**
   * 新建网站（2026-11-24 老吕：「统计要可以添加…统计站点」）
   *
   * ★ 复用同一个抽屉：新建和修改长得像，用两套浮层会让人以为进了两个地方。
   * ★ 所有者账号留空就归自己 —— 超管替人开站时填对方账号，
   *   对方登录后就能在自己的用户中心看到这个站。
   */
  newSite: function () {
    var box = document.getElementById('siteDrawerBody');
    box.innerHTML =
      '<h3>' + T('添加网站') + '</h3>'
      + '<form onsubmit="return PF.createSite(this)">'
      + '<label style="display:block;font-size:12.5px;color:var(--ink2);margin-bottom:4px">' + T('域名') + '</label>'
      + '<input name="domain" class="ms-in" style="height:34px;width:100%;margin-bottom:12px" placeholder="example.com" autocomplete="off">'
      + '<label style="display:block;font-size:12.5px;color:var(--ink2);margin-bottom:4px">' + T('站名') + '</label>'
      + '<input name="name" class="ms-in" style="height:34px;width:100%;margin-bottom:12px" placeholder="' + T('不填就用域名') + '" autocomplete="off">'
      + '<label style="display:block;font-size:12.5px;color:var(--ink2);margin-bottom:4px">' + T('所有者账号（可留空，默认是你）') + '</label>'
      + '<input name="owner" class="ms-in" style="height:34px;width:100%;margin-bottom:4px" placeholder="a@b.com" autocomplete="off">'
      + '<p class="ms-note">' + T('网站地址填域名即可，不用带 https:// 和路径。') + '</p>'
      + '<button class="ms-btn primary" type="submit" style="height:34px;padding:0 18px;margin-top:10px">' + T('创建站点') + '</button>'
      + '</form>';
    document.getElementById('siteDrawer').classList.add('on');
  },

  createSite: function (form) {
    var domain = form.domain.value.trim();
    if (!domain) { alert(T('请填域名')); return false; }
    PF.call('/api/admin/sites', 'POST', {
      domain: domain,
      name: form.name.value.trim(),
      owner: form.owner.value.trim()
    }).then(function (r) {
      if (r.code !== 200) return alert(T('失败') + '：' + ((r.body && r.body.err) || T('未知原因')));
      PF.closeSiteDrawer();
      alert(T('站点已创建'));
      location.reload();
    });
    return false;
  },

  addMember: function (id, form) {
    var mail = form.email.value.trim();
    if (!mail) { alert(T('请填账号')); return false; }
    PF.call('/api/admin/sites/' + id + '/members', 'POST', { email: mail }).then(function (r) {
      if (r.code !== 200) return alert(T('失败') + '：' + ((r.body && r.body.err) || T('未知原因')));
      PF.siteDrawer(id);   // 原地刷新，不关抽屉
    });
    return false;
  },

  removeMember: function (id, uid) {
    if (!confirm(T('把这个成员移出该站点？他之后看不到这个站的数据。'))) return;
    PF.call('/api/admin/sites/' + id + '/members/' + uid, 'DELETE').then(function (r) {
      if (r.code !== 200) return alert(T('失败') + '：' + ((r.body && r.body.err) || T('未知原因')));
      PF.siteDrawer(id);
    });
  },

  delSite: function (id, name) {
    var typed = prompt(T('删除站点「{x}」会连同明细、会话、聚合、录屏一起删掉，不可恢复。', { x: name }) + '\\n\\n' + T('确认请输入站点 ID') + '：' + id);
    if (typed !== id) return alert(T('输入不一致，已取消'));
    PF.call('/api/admin/sites/' + id, 'DELETE', { confirm: id })
      .then(function (r) { PF.done(r, T('站点已删除')); });
  }
};
</script>`;
  return layout.layout({
    user: ctx.user, sites: [], site: null,
    active: 'platform', range: 'today',
    isShare: false, hasData: true, build: ctx.build,
    content: body,
    isAdmin: true,
    locale: i18n.currentLocale(),
    search: ctx.search || '',   // 语言切换要保留 tab
    standalone: true,
    embed: !!ctx.embed,
    inlineStyle: ctx.inlineStyle,
  });
}

module.exports = { render, content, buildData, TABS };

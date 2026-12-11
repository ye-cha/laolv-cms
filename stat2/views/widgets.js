'use strict';

const H = require('./html');
const { t } = require('../lib/i18n');
const { esc, fmt, pct } = H;

const QUICK = [
  ['today', '今日'], ['yesterday', '昨日'], ['d2', '前日'],
  ['7', '最近7日'], ['30', '最近30日'], ['90', '最近90日'],
];

const PAGE_SIZES = [15, 20, 30, 40];

function filters(q = {}, opt = {}) {
  const cur = q.r || 'today';
  const quick = QUICK.map(([v, label]) =>
    `<button type="button" class="ms-qbtn${cur === v ? ' on' : ''}" data-q="${v}" onclick="MS.setRange('${v}')">${H.esc(t(label))}</button>`
  ).join('');

  const d1 = q.d1 || '';
  const d2 = q.d2 || '';

  const metricCond = opt.metric !== false ? `
    <span class="ms-fl">
      <select id="fMetric" class="ms-in">
        <option value="">${H.esc(t('指标不限'))}</option>
        <option value="pv">${H.esc(t('浏览量(PV)'))}</option>
        <option value="uv">${H.esc(t('访客数(UV)'))}</option>
        <option value="dur">${H.esc(t('访问时长'))}</option>
      </select>
      <select id="fOp" class="ms-in" style="width:56px">
        <option value="&gt;">&gt;</option><option value="&lt;">&lt;</option><option value="=">=</option>
      </select>
      <input id="fVal" class="ms-in" style="width:80px" placeholder="${t('数值')}" value="${esc(q.fval || '')}">
    </span>` : '';

  const province = opt.province ? `
    <span class="ms-fl">
      <select id="fProv" class="ms-in">
        <option value="">${H.esc(t('全部省份'))}</option>
        ${['云南', '广东', '北京', '浙江', '上海', '四川', '江苏', '山东', '河南', '湖北', '福建', '湖南', '河北', '陕西', '辽宁', '安徽', '重庆', '天津', '江西', '广西'].map(p =>
          `<option value="${p}"${q.prov === p ? ' selected' : ''}>${H.esc(t(p))}</option>`).join('')}
      </select>
    </span>` : '';

  return `<div class="ms-filters">
    <div class="ms-filters-row">
      <span class="ms-quick">${quick}</span>
      <span class="ms-fl">
        <input type="date" id="fD1" class="ms-in" value="${esc(d1)}">
        <span class="ms-tilde">~</span>
        <input type="date" id="fD2" class="ms-in" value="${esc(d2)}">
      </span>
    </div>
    <div class="ms-filters-row">
      <span class="ms-fl"><input id="fIp" class="ms-in" placeholder="${t('请输入IP')}" value="${esc(q.ip || '')}" style="width:130px"></span>
      <span class="ms-fl"><input id="fVid" class="ms-in" placeholder="${t('请输入访客唯一标识码')}" value="${esc(q.vid || '')}" style="width:190px"></span>
      ${metricCond}
      ${province}
      <span class="ms-fl" style="margin-left:auto">
        <button type="button" class="ms-btn primary" onclick="MS.applyFilter()">${H.esc(t('查询'))}</button>
        <button type="button" class="ms-btn" onclick="MS.resetFilter()">${H.esc(t('重置'))}</button>
      </span>
    </div>
    ${opt.extra || ''}
  </div>`;
}

function dimKpis(rows, opt = {}) {
  const list = Array.isArray(rows) ? rows : [];
  const sum = k => list.reduce((a, r) => a + (Number(r[k]) || 0), 0);
  const totalPv = sum('pv');
  const totalSes = sum('sessions');
  const topRow = list.slice().sort((a, b) => (b.pv || 0) - (a.pv || 0))[0];
  const weightedBounce = totalSes
    ? (list.reduce((a, r) => a + (r.bounceRate || 0) * (r.sessions || 0), 0) / totalSes)
    : 0;
  const weightedDur = totalSes
    ? Math.round(list.reduce((a, r) => a + (r.avgDur || 0) * (r.sessions || 0), 0) / totalSes)
    : 0;

  const cards = [
    [opt.label ? t('{label}项数', { label: opt.label }) : t('项数'), H.fmt(list.length), t('本页列出的条目')],
    [t('浏览量合计'), H.fmt(totalPv), t('这些条目加起来'), 1],
    [t('会话合计'), H.fmt(totalSes), ''],
    [t('跳出率'), H.pct(weightedBounce), t('按会话加权')],
    [t('平均时长'), H.dur(weightedDur), t('按会话加权')],
  ];
  if (topRow) cards.push([t('最多的一项'), H.fmt(topRow.pv), String(topRow.key || '').slice(0, 22)]);
  for (const e of (opt.extra || [])) cards.push(e);

  return '<div class="ms-kpis">' + cards.map(a =>
    `<div class="ms-kpi${a[3] ? ' accent' : ''}"><div class="k">${H.esc(a[0])}</div>` +
    `<div class="v">${a[1]}</div>` +
    (a[2] ? `<div class="s" title="${H.esc(a[2])}">${H.esc(a[2])}</div>` : '') + '</div>').join('') + '</div>';
}

function metricTable(cols, rows, opt = {}) {
  if (!rows || !rows.length) return H.empty(opt.emptyTitle || '没有数据', opt.emptyHint || '');

  const head = ['<tr>'];
  for (const c of cols) {
    if (c.metric && opt.compare) {
      head.push(`<th class="ms-th-cur"${c.w ? ` style="width:${c.w}"` : ''}>${esc(c.t)}</th>`);
      head.push('<th class="ms-th-delta">变化值</th>');
      head.push('<th class="ms-th-delta">变化率</th>');
    } else {
      head.push(`<th${c.num ? ' class="num"' : ''}${c.w ? ` style="width:${c.w}"` : ''}>${esc(c.t)}</th>`);
    }
  }
  head.push('</tr>');

  let foot = '';
  if (opt.sum && rows.length) {
    const sumCol = (key) => rows.reduce((a, r) => a + (Number(r[key]) || 0), 0);
    const tds = cols.map((c, ci) => {
      if (ci === 0) return '<td class="ms-sum-l">合计 / 平均</td>';
      const key = c.metricKey || c.k;
      if (!key) return '<td class="num ms-sum na">-</td>';
      let v;
      if (c.sumMode === 'none') {
        v = NaN;
      } else if (key === 'bounceRate') {
        const s = sumCol('sessions');
        v = s ? rows.reduce((a, r) => a + r.bounceRate * (r.sessions || 0), 0) / s : 0;
        v = (v * 100).toFixed(1) + '%';
      } else if (key === 'avgDur') {
        const s = sumCol('sessions');
        v = s ? Math.round(rows.reduce((a, r) => a + r.avgDur * (r.sessions || 0), 0) / s) : 0;
        v = H.dur(v);
      } else if (key === 'avgPv') {
        const s = sumCol('sessions');
        v = s ? +(rows.reduce((a, r) => a + r.pv, 0) / s).toFixed(2) : 0;
      } else if (typeof rows[0][key] === 'number') {
        v = sumCol(key);
      } else {
        v = NaN;
      }
      const txt = Number.isNaN(v) ? '<span class="ms-td-na">-</span>' : (typeof v === 'string' ? v : H.fmt(v));
      const out = [`<td class="num ms-sum">${txt}</td>`];
      if (c.metric && opt.compare) { out.push('<td class="num ms-sum na">-</td>', '<td class="num ms-sum na">-</td>'); }
      return out.join('');
    }).join('');
    foot = `<tfoot><tr>${tds}</tr></tfoot>`;
  }

  const body = rows.map(r => {
    const tds = [];
    for (const c of cols) {
      let val;
      if (c.render) val = c.render(r);
      else if (c.k) val = (c.num || c.metric) ? fmt(r[c.k]) : esc(r[c.k]);
      else val = '';
      if (c.metric && opt.compare) {
        const d = opt.deltaOf ? opt.deltaOf(r, c.metricKey || c.k) : null;
        tds.push(`<td class="num ms-td-cur">${val}</td>`);
        tds.push(d ? deltaCell(d) : '<td class="num ms-td-na">-</td><td class="num ms-td-na">-</td>');
      } else {
        const cls = [c.num ? 'num' : '', c.cls || ''].filter(Boolean).join(' ');
        tds.push(`<td${cls ? ` class="${cls}"` : ''}>${val}</td>`);
      }
    }
    return `<tr>${tds.join('')}</tr>`;
  }).join('');

  return `<table class="ms-t${opt.compare ? ' ms-t-cmp' : ''}"><thead>${head.join('')}</thead><tbody>${body}</tbody>${foot}</table>`;
}

function deltaCell(d) {
  const diff = d.diff;
  const rate = d.rate;
  const cls = diff > 0 ? 'up' : diff < 0 ? 'down' : 'flat';
  const sign = diff > 0 ? '+' : '';
  const diffTxt = diff === 0 ? '0' : sign + fmt(diff);
  let rateTxt;
  if (rate === null) {
    rateTxt = diff > 0 ? '新增' : (diff < 0 ? '归零' : '-');
  } else {
    rateTxt = (rate > 0 ? '+' : '') + (rate * 100).toFixed(1) + '%';
  }
  return `<td class="num ms-td-delta ${cls}">${diffTxt}</td><td class="num ms-td-delta ${cls}">${rateTxt}</td>`;
}

function pager(q, total, opt = {}) {
  const size = parseInt(q.limit, 10) || 15;
  const offset = parseInt(q.offset, 10) || 0;
  const page = Math.floor(offset / size) + 1;
  const totalPage = Math.max(1, Math.ceil(total / size));
  const sizes = PAGE_SIZES.map(n =>
    `<option value="${n}"${size === n ? ' selected' : ''}>${n}条/页</option>`).join('');
  return `<div class="ms-pager">
    <span class="ms-pager-info">共 ${fmt(total)} 条 · 第 ${page}/${totalPage} 页</span>
    <select class="ms-in" onchange="MS.setPageSize(this.value)">${sizes}</select>
    <button class="ms-btn" onclick="MS.pageTo(${page - 1})"${page <= 1 ? ' disabled' : ''}>${H.esc(t('上一页'))}</button>
    <button class="ms-btn" onclick="MS.pageTo(${page + 1})"${page >= totalPage ? ' disabled' : ''}>${H.esc(t('下一页'))}</button>
  </div>`;
}

function metricTabs(id, cur, list) {
  const items = (list || [
    ['ip', 'IP数'], ['pv', '浏览量(PV)'], ['uv', '访客数(UV)'],
    ['nu', '新访客数'], ['sessions', '会话数'],
  ]);
  return `<span class="ms-seg ms-mtabs" id="${id}">${items.map(([v, t]) =>
    `<button type="button" data-m="${v}"${cur === v ? ' class="on"' : ''} onclick="MS.setMetric('${id}','${v}')">${t}</button>`
  ).join('')}</span>`;
}

module.exports = { QUICK, PAGE_SIZES, filters, metricTable, pager, metricTabs, deltaCell, dimKpis };

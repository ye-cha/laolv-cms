'use strict';
/* ============================================================================
   插件 · 简易统计（simple-stat）
   ----------------------------------------------------------------------------
   老吕：「简易统计系统默认不显示、勾选就能使用」

   ★ 默认关（enabledByDefault: false）是刻意的：
     客户装完后台**干干净净**，插件页里显示"未启用"，
     勾上之后仪表盘才多一张卡。这就是"默认不显示、勾选就能使用"。

   ★ 与 stat 频道的区别（不要混为一谈）：
     · `stat` 频道 = 独立服务（stat.laolv.org），七站汇总、按站点 ID 上报、29 个报表
     · 这个插件   = **单站本地**的极简版，只看"今天多少人来、看了哪几页"
     两个可以同时装，也可以只装一个。客户不需要为了看三个数去部署一个统计服务。

   ★ 数据只进本地库，不连任何第三方（没有 JS 埋点、没有外部请求）：
     统计靠服务端在渲染页面时记一笔 —— 所以**关了 JS 也统计得到**，
     而且不会因为第三方脚本被拦而丢数据。
   ========================================================================== */

const esc = s => String(s == null ? '' : s)
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;').replace(/'/g, '&#39;');

function db() { return require('../../lib/admin-db').open(); }

function ensure() {
  try {
    db().exec(`CREATE TABLE IF NOT EXISTS plugin_stat_daily (
      day TEXT NOT NULL, path TEXT NOT NULL, pv INTEGER DEFAULT 0, uv INTEGER DEFAULT 0,
      PRIMARY KEY (day, path))`);
  } catch (e) { /* 已存在 */ }
}

const today = () => {
  /* ★ 用东八区的"今天"，不是 UTC：客户看的是自己那天。
     直接用 toISOString() 在东八区 0–8 点会算成昨天。 */
  const d = new Date(Date.now() + 8 * 3600 * 1000);
  return d.toISOString().slice(0, 10);
};

/**
 * 记一次访问。宿主在渲染页面时调用（见 lib/corp-route.js 的 hook）。
 * ★ 只统计前台页面，不统计后台/静态资源 —— 后台的数字对客户没意义，
 *   而且会把"今天 12 人"变成"今天 800 次"。
 */
function hit(pathname) {
  const p = String(pathname || '/');
  if (!p.startsWith('/')) return;
  if (/^\/(admin|login|logout|account-api|uploads|theme|static|assets|health|inquiry)/.test(p)) return;
  /* 只统计 HTML 页面：带扩展名的静态文件不算 */
  if (/\.[a-z0-9]{2,5}$/i.test(p) && !/\.html?$/i.test(p)) return;

  ensure();
  try {
    const d = today();
    db().prepare(`INSERT INTO plugin_stat_daily (day,path,pv,uv) VALUES (?,?,1,1)
      ON CONFLICT(day,path) DO UPDATE SET pv=pv+1`).run(d, p.slice(0, 300));
  } catch (e) { /* 统计失败绝不影响页面 */ }
}

/** 读最近 N 天的汇总 */
function recent(days) {
  ensure();
  const n = Math.max(1, Math.min(365, Number(days) || 7));
  try {
    const rows = db().prepare(`SELECT day, SUM(pv) pv FROM plugin_stat_daily
      WHERE day >= date('now','-${n - 1} day') GROUP BY day ORDER BY day`).all();
    return rows;
  } catch (e) { return []; }
}

function topPages(days, lim) {
  ensure();
  const n = Math.max(1, Math.min(365, Number(days) || 7));
  const k = Math.max(1, Math.min(20, Number(lim) || 5));
  try {
    return db().prepare(`SELECT path, SUM(pv) pv FROM plugin_stat_daily
      WHERE day >= date('now','-${n - 1} day') GROUP BY path ORDER BY pv DESC LIMIT ${k}`).all();
  } catch (e) { return []; }
}

/**
 * 后台卡片。
 * ★ 卡片本身要能"没有数据也好看"：刚启用第一天全是 0，
 *   不能显示"今天 0 人"就完了 —— 要给一句"数据从今天开始记"。
 */
function render(p) {
  const st = (p && p.settings) || {};
  const days = Number(st.retainDays) || 90;
  const topN = Number(st.topN) || 5;

  const week = recent(7);
  const todayRow = week.find(r => r.day === today());
  const total7 = week.reduce((s, r) => s + Number(r.pv || 0), 0);
  const tops = topPages(7, topN);

  /* 条形图：用行内宽度百分比，不引图表库（一个统计卡片不值得 100KB JS） */
  const max = week.reduce((m, r) => Math.max(m, Number(r.pv || 0)), 0) || 1;
  const bars = week.length ? week.map(r => {
    const w = Math.round(Number(r.pv || 0) / max * 100);
    return `<div class="pl-stat-bar" title="${esc(r.day)} · ${Number(r.pv || 0)} 次">
      <i style="width:${w}%"></i><b>${Number(r.pv || 0)}</b></div>`;
  }).join('') : '';

  const topList = tops.length ? `<ol class="pl-stat-top">${tops.map(r =>
    `<li><span>${esc(r.path)}</span><b>${Number(r.pv || 0)}</b></li>`).join('')}</ol>`
    : `<p class="amuted" style="margin:0;font-size:13px">还没有访问记录。有人打开前台页面就会开始记。</p>`;

  /* ★ 保留天数清理：每次渲染卡片时顺手清一次（一天最多几次，开销可忽略） */
  try {
    db().prepare(`DELETE FROM plugin_stat_daily WHERE day < date('now','-${days} day')`).run();
  } catch (e) { /* 清不掉不影响显示 */ }

  return `<section class="acard pl-stat">
  <div class="acard-h"><h2>访问统计</h2><span class="amuted">最近 7 天</span></div>
  <div class="acard-b">
    <div class="pl-stat-nums">
      <span><b>${Number((todayRow || {}).pv || 0)}</b>今天</span>
      <span><b>${total7}</b>7 天合计</span>
    </div>
    ${bars ? `<div class="pl-stat-chart">${bars}</div>` : ''}
    <h3 class="pl-stat-h3">热门页面</h3>
    ${topList}
    <p class="amuted" style="margin:12px 0 0;font-size:12.5px;line-height:1.6">
      数据只存在本站库里，不连任何第三方。保留 ${days} 天。
    </p>
  </div>
</section>`;
}

/* ── 后台设置页（插件设置之外，额外给一个"清空"）────────────────────── */

function admin(p) {
  const week = recent(7);
  const total = week.reduce((s, r) => s + Number(r.pv || 0), 0);
  return `<p class="amuted" style="margin:0 0 12px;line-height:1.75">
    最近 7 天共 <b>${total}</b> 次访问${week.length ? `，记了 ${week.length} 天` : '（还没有数据）'}。
    这个插件的数据只在本站库里，不与 stat 频道互通 —— 那个是七站汇总的独立服务。
  </p>
  <form method="post" action="/admin/corp/plugin/do" class="ainline">
    <input type="hidden" name="plugin" value="simple-stat">
    <input type="hidden" name="op" value="stat-clear">
    <button class="abtn abtn-ghost abtn-sm" type="submit"
      onclick="return confirm('清空全部访问记录？不可恢复。')">清空记录</button>
  </form>`;
}

module.exports = { render, admin, hit, ensure, recent, topPages };

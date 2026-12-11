'use strict';
/* ============================================================================
   admin-ai.js —— 后台「AI 待审」页（2026-12-04）
   ----------------------------------------------------------------------------
   老吕 12-04 定：AI 内容不审、先发，后台只给待审列表。
   所以这一页的定位不是"审核台"，是**事后工单**：

     · 只列**已经发出去的** AI 内容（没发的不在这里，草稿有别的地方管）
     · 按风险排序：P0 高风险的放最前，P3 扫一眼就走
     · 每条只有三个动作：保留 / 下架 / 改错重发
     · 下架是软删（status=hidden），原文留着；彻底删是另一个动作 —— 删除要能后悔
     · 首页显示未处理条数，超过 20 条标红 —— 不是逼人天天看，是别让它悄悄堆成 500 条

   ★ 多租户下这一页是**平台级**的：它故意不带 blog_id 过滤，
     因为一个人管 10 个博客，分成 10 页就等于没人看。
   ========================================================================== */

const D = require('./db');

function esc(s) {
  return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;')
    .replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

const RISK_LABEL = { high: '高', mid: '中', low: '低' };
const RISK_CLASS = { high: 'risk-high', mid: 'risk-mid', low: 'risk-low' };
const STATE_LABEL = { pending: '待处理', hold: '待决策', kept: '已保留', hidden: '已下架', refixed: '已重发' };
/* ★ 2026-12-04：contents.status 的库里值就是 'publish'，
   第一版直接把它打出来 → 页面上写着「正文 publish」。库值不是给人看的。 */
const CST_LABEL = { publish: '已发布', hidden: '已隐藏', draft: '草稿', trash: '回收站' };

function rowsOf(d, state) {
  const where = state && STATE_LABEL[state] ? 'WHERE r.state=?' : '';
  return d.prepare(`SELECT r.*, c.title, c.slug, c.status cst, b.subdomain
    FROM ai_review r
    LEFT JOIN contents c ON c.id=r.content_id
    LEFT JOIN blogs b ON b.id=r.blog_id
    ${where}
    ORDER BY CASE r.risk WHEN 'high' THEN 0 WHEN 'mid' THEN 1 ELSE 2 END, r.id DESC
    LIMIT 200`).all(...(where ? [state] : []));
}

function page(ctx) {
  const AI = require('./ai-content');
  const BH = require('./blog-host');
  const R = require('./route');
  /* ★ 详情页地址不在这里手拼（2026-12-04 修）：
     原来写死 `https://<sub>.chake.org/<slug>.html` —— 域名写死意味着
     换个站就得改代码，而且 .html 后缀也是路由层的知识。
     一律走 baseDomain() + R.postUrl()，与聚合页/前台同一条真源。 */
  const baseDomain = BH.baseDomain();
  const postUrlOf = (sub, slug) => 'https://' + sub + '.' + baseDomain + R.postUrl('zh', slug);
  const q = ctx.url.searchParams;
  const state = q.get('state') || '';
  const d = AI.db();
  AI.ensure(d);

  const rows = rowsOf(d, state);
  const pend = d.prepare("SELECT COUNT(*) c FROM ai_review WHERE state='pending'").get().c;
  const hold = d.prepare("SELECT COUNT(*) c FROM ai_review WHERE state='hold'").get().c;
  const total = d.prepare('SELECT COUNT(*) c FROM ai_review').get().c;

  const tab = (k, label, n) => `<a class="atab${state === k ? ' on' : ''}" href="/admin/ai${k ? '?state=' + k : ''}">${esc(label)}`
    + (n != null ? ` <b>${n}</b>` : '') + '</a>';

  const tr = rows.map(r => {
    const hits = (() => { try { return JSON.parse(r.hits || '[]'); } catch (e) { return []; } })();
    const reasons = (() => { try { return JSON.parse(r.reasons || '[]'); } catch (e) { return []; } })();
    const bad = reasons.filter(x => !x.ok).map(x => `闸门${x.gate}：${x.why}`).join('；');
    const canAct = r.state === 'pending' || r.state === 'hold' || r.state === 'kept' || r.state === 'refixed' || r.state === 'hidden';
    const btn = (act, label, cls) => `<button class="btn-mini${cls ? ' ' + cls : ''}" type="submit"
      name="act" value="${act}" data-id="${r.id}">${label}</button>`;
    return `<tr>
  <td class="amuted asmall anowrap">#${r.id}</td>
  <td><span class="risk ${RISK_CLASS[r.risk] || ''}">${RISK_LABEL[r.risk] || r.risk}</span></td>
  <td>
    <b>${r.slug ? `<a href="${esc(postUrlOf(r.subdomain, r.slug))}" target="_blank" rel="noopener">${esc(r.title || '(已删除)')}</a>` : esc(r.title || '(已删除)')}</b>
    <div class="amuted asmall">${esc(r.subdomain || '')} · ${esc(STATE_LABEL[r.state] || r.state)}${r.cst ? ' · 正文 ' + esc(CST_LABEL[r.cst] || r.cst) : ''}</div>
    ${bad ? `<div class="asmall awarn">${esc(bad)}</div>` : ''}
  </td>
  <td class="asmall">${hits.length ? esc(hits.slice(0, 5).join('、')) : '<span class="amuted">—</span>'}</td>
  <td class="amuted asmall anowrap">${esc(String(r.gen_at || '').slice(5, 16))}<br>${esc(r.model || '')}</td>
  <td class="anowrap">${canAct ? `<form method="post" action="/admin/ai/do" class="ainline">
    <input type="hidden" name="id" value="${r.id}">
    ${btn('kept', '保留')}${btn('hidden', '下架', 'danger')}${btn('refixed', '改错重发')}
  </form>` : '<span class="amuted asmall">已归档</span>'}</td>
</tr>`;
  }).join('');

  const empty = `<tr><td colspan="6" class="amuted" style="padding:20px;text-align:center">
    队列是空的。AI 内容发布后会自动进这里 —— 现在是真没有，不是没加载出来。</td></tr>`;

  return {
    title: 'AI 待审',
    body: `<div class="ahead">
  <h1 class="ah1">AI 待审</h1>
  <span class="amuted">只列已发布的 AI 内容 · 未处理 ${pend} 条${hold ? ` · 待决策 ${hold} 条` : ''}</span>
</div>

${pend > 20 ? `<div class="anotice err">未处理 ${pend} 条，超过 20 条了。不用全看，但别让它堆下去。</div>` : ''}
${hold ? `<div class="anotice">有 ${hold} 条高风险内容**没有自动发布**（闸门 7：风险=high 要人放行）。
  它们现在不在前台，人工确认后可以「改错重发」放出去。</div>` : ''}

<div class="atabs">
  ${tab('', '全部', total)}${tab('pending', '待处理', pend)}${tab('hold', '待决策', hold)}
  ${tab('hidden', '已下架', null)}${tab('kept', '已保留', null)}
</div>

<section class="acard">
  <div class="acard-h"><h2>队列</h2>
    <span class="amuted">按风险排序：高风险在前 · 下架是软删，原文保留</span>
  </div>
  <div class="acard-b">
    <table class="atable">
      <thead><tr><th>ID</th><th>风险</th><th>内容</th><th>命中的事实/词</th><th>生成</th><th>动作</th></tr></thead>
      <tbody>${tr || empty}</tbody>
    </table>
  </div>
</section>`,
  };
}

/* POST：/admin/ai/do —— 保留 / 下架 / 改错重发 */
function handlePost(fp, me) {
  const AI = require('./ai-content');
  const id = Number(fp.id) || 0;
  const act = String(fp.act || '');
  const r = AI.reviewAct(id, act, (me && (me.username || me.nickname)) || 'admin');
  if (!r.ok) return { redirect: '/admin/ai?err=' + encodeURIComponent(r.err) };
  const label = { kept: '已保留', hidden: '已下架（软删，可恢复）', refixed: '已重新放出' }[r.action] || '已处理';
  return { redirect: '/admin/ai?msg=' + encodeURIComponent(label) };
}

module.exports = { page, handlePost, kind: 'ai' };

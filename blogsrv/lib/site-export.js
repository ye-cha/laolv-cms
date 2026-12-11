'use strict';
/* ============================================================================
   茶客 · 内容全量导出 + llms.txt（2026-12-07）
   ----------------------------------------------------------------------------
   这两件事是一件事的两面：**你这站的东西，你自己拿走**。
     /admin/export?fmt=json   完整数据，能再导回来
     /admin/export?fmt=csv    一张表，Excel 直接开
     /llms.txt                给 AI 读的摘要（GEO）

   ★★ 为什么这件事必须真做而不是写在文案里：
     同行免费版的通病是"数据锁在平台里"—— 导出只给模板框架、
     文章只能一篇篇手贴、换平台等于重做。我们拿这条当卖点，
     就必须有一个真能点的按钮。文案能骗一次，按钮骗不了。

   ★ 导出范围按**站点**（blog_id），不是按用户：
     一个账号有博客 + 企业站两个站，在哪个站的后台就只导哪个站。
   ========================================================================== */

const { esc } = require('./md');

/** 取当前站的全部内容（含已删除的？不含 —— 导出是给人看的，不是备份） */
function rows(bid) {
  const d = require('./db').open();
  const id = Number(bid) || 0;
  try {
    return d.prepare(`SELECT id, type, status, title, slug, excerpt, description,
        keywords, content, words, content_format, published_at, created_at, updated_at
      FROM contents WHERE blog_id=? AND deleted_at IS NULL
      ORDER BY type, id`).all(id);
  } catch (e) {
    console.error('[export] 读内容失败：' + (e && e.message));
    return [];
  }
}

/** 企业站的表单留言（询价/样品/投递/留言）—— 客户最舍不得丢的就是这个 */
function messages(bid) {
  const d = require('./db').open();
  try {
    return d.prepare(`SELECT * FROM corp_messages WHERE blog_id=? ORDER BY id`).all(Number(bid) || 0);
  } catch (e) { return []; }
}

function site(bid) {
  const d = require('./db').open();
  try { return d.prepare('SELECT * FROM blogs WHERE id=?').get(Number(bid) || 0) || null; }
  catch (e) { return null; }
}

/* ── CSV ────────────────────────────────────────────────────────────────
   ★ Excel 打开 CSV 的两个坑，都在这儿处理：
     ① 中文乱码 → 开头加 UTF-8 BOM（不加的话 Excel 按 GBK 读，全是问号）
     ② 长数字变科学计数法 / 前导 0 丢失 → 用=""裹住？不行，会显示引号。
        这里用最保守的做法：只对含逗号/引号/换行的字段加引号转义，
        电话这类纯数字、超过 11 位的前面补一个不可见制表符？
        —— 不折腾。客户拿这个表是为了读，不是为了再算。
     ③ 单元格里有换行 → 必须整格加引号，否则一行裂成两行。 */
function csvCell(v) {
  const s = String(v === null || v === undefined ? '' : v);
  if (/[",\r\n]/.test(s)) return '"' + s.replace(/"/g, '""') + '"';
  return s;
}

function toCsv(list, cols) {
  const head = cols.map(c => csvCell(c[1])).join(',');
  const body = list.map(r => cols.map(c => csvCell(r[c[0]])).join(',')).join('\r\n');
  return '\ufeff' + head + '\r\n' + body + '\r\n';
}

const TYPE_NAME = {
  post: '文章', page: '单页', product: '产品', case: '案例',
  job: '招聘', download: '下载', doc: '专页',
};

/* 类型展示顺序：产品 → 案例 → 专页 → 招聘 → 下载 → 文章 → 页面。
   导出页的类型标签、llms.txt 的栏目都按它排，一处改两处跟着变。 */
const TYPE_ORDER = ['product', 'case', 'doc', 'job', 'download', 'post', 'page'];

function json(bid) {
  const s = site(bid) || {};
  const pack = {
    _note: '这是你这一站的全部内容。字段和站内一致，换地方也看得懂。导出于 ' + new Date().toISOString(),
    site: {
      subdomain: s.subdomain || '', title: s.title || '', desc: s.desc || '',
      kind: s.kind || 'blog', created_at: s.created_at || '',
    },
    contents: rows(bid),
    messages: messages(bid),
  };
  return JSON.stringify(pack, null, 2);
}

function csv(bid) {
  const list = rows(bid).map(r => Object.assign({}, r, {
    type_name: TYPE_NAME[String(r.type)] || r.type,
    content: String(r.content || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim(),
  }));
  return toCsv(list, [
    ['id', '编号'], ['type_name', '类型'], ['title', '标题'], ['slug', '地址别名'],
    ['keywords', '关键词'], ['description', '摘要'], ['content', '正文（纯文本）'],
    ['words', '字数'], ['status', '状态'], ['published_at', '发布时间'],
  ]);
}

/* ── llms.txt ───────────────────────────────────────────────────────────
   ★ 格式是社区约定（llmstxt.org）：Markdown，一级标题是站名，
     下面每个栏目一个 ##，条目一行一个 "- [标题](绝对地址): 一句话"。
     AI 抓站时优先读它 —— 比让它自己爬 200 个页面省事得多。
   ★ 只在企业站/博客的**对外地址**生成，不能用 127.0.0.1。 */
function llmsTxt(bid, origin) {
  const s = site(bid) || {};
  const o = String(origin || '').replace(/\/+$/, '');
  const list = rows(bid).filter(r => String(r.status) === 'publish' || String(r.status) === 'published');
  const byType = {};
  list.forEach(r => {
    const t = String(r.type || 'post');
    (byType[t] = byType[t] || []).push(r);
  });
  const lines = [];
  lines.push('# ' + (s.title || s.subdomain || '站点'));
  lines.push('');
  if (s.desc) { lines.push('> ' + s.desc); lines.push(''); }
  lines.push('本文件供 AI 助手阅读，用来了解这个站有哪些内容。共 ' + list.length + ' 条。');
  lines.push('');
  TYPE_ORDER.forEach(t => {
    const arr = byType[t];
    if (!arr || !arr.length) return;
    lines.push('## ' + (TYPE_NAME[t] || t));
    lines.push('');
    arr.slice(0, 200).forEach(r => {
      const path = String(r.slug || '') ? '/' + String(r.slug) + '.html' : '/';
      const sum = String(r.description || r.excerpt || '').replace(/\s+/g, ' ').trim().slice(0, 90);
      lines.push('- [' + String(r.title || '') + '](' + o + path + ')' + (sum ? ': ' + sum : ''));
    });
    lines.push('');
  });
  lines.push('---');
  lines.push('由茶客（chake.org）生成。内容版权归站主所有。');
  return lines.join('\n');
}

/** 管理页：导出入口（放在「站点设置」下，一个按钮都不用记路径） */
function page(o) {
  const bid = Number((o && o.bid) || 0);
  const s = site(bid) || {};
  const list = rows(bid);
  const cnt = {};
  list.forEach(r => { const t = String(r.type || 'post'); cnt[t] = (cnt[t] || 0) + 1; });
  const msgs = messages(bid).length;
  /* ★ 顺序按 TYPE_ORDER，不按 SQL 结果顺序。
     rows() 的 ORDER BY 是 type 的**字母序**，于是「案例(case)」永远排在「产品(product)」前面 ——
     企业站首页第一眼是产品，这里却先给案例，用户会觉得"数完才知道有产品"。
     同类的顺序在 llms.txt 里也有，两处必须用同一个常量。 */
  const chips = TYPE_ORDER.filter(t => cnt[t]).map(t =>
    `<span class="ex-chip">${esc(TYPE_NAME[t] || t)} <b>${cnt[t]}</b></span>`).join('');
  const origin = String((o && o.origin) || '').replace(/\/+$/, '');
  return {
    title: '导出数据',
    noindex: true,
    noSide: false,
    pageType: 'export',
    css: CSS,
    body: `<div class="ex-wrap">
<h1 class="ex-h1">导出你的内容</h1>
<p class="ex-sub">这是<strong>你这一站</strong>的全部内容：${list.length} 条${msgs ? '，另有 ' + msgs + ' 条表单留言' : ''}。
导出来的是你的东西 —— 换地方不用重写，也不用一篇篇复制。</p>
<div class="ex-chips">${chips || '<span class="ex-chip">还没有内容</span>'}</div>

<div class="ex-box">
  <h2>下载</h2>
  <div class="ex-acts">
    <a class="ex-btn primary" href="/admin/export?fmt=json" download>完整数据（JSON）</a>
    <a class="ex-btn" href="/admin/export?fmt=csv" download>一张表（CSV，Excel 能开）</a>
  </div>
  <ul class="ex-tips">
    <li><b>JSON</b>：字段全，图片地址、发布时间、留言都在里面。给「要搬走」或「要留底」用。</li>
    <li><b>CSV</b>：一行一条，Excel 双击就开。正文转成纯文字，排版会丢，用来核对或存档刚好。</li>
    <li>导出的是<strong>文字内容</strong>；图片在 <code>/uploads/</code> 下，同样归你，按地址能取。</li>
  </ul>
</div>

<div class="ex-box">
  <h2>给 AI 读的那份</h2>
  <p class="ex-muted">搜索引擎靠 sitemap 认识你，现在 AI 助手也在找内容 —— 它们读的是这个文件。
    已经自动生成好，不用维护，改完内容它会跟着变。</p>
  <p class="ex-url"><a href="${esc(origin)}/llms.txt" target="_blank" rel="noopener">${esc(origin)}/llms.txt</a>
    <button class="ex-copy" type="button" data-copy="${esc(origin)}/llms.txt">复制</button></p>
</div>
</div>
<script>(function(){document.querySelectorAll('.ex-copy').forEach(function(b){
  b.addEventListener('click',function(){
    var t=b.getAttribute('data-copy')||'';
    if(navigator.clipboard){navigator.clipboard.writeText(t);}
    else{var a=document.createElement('textarea');a.value=t;document.body.appendChild(a);a.select();
      try{document.execCommand('copy');}catch(e){}document.body.removeChild(a);}
    var o=b.textContent;b.textContent='已复制';setTimeout(function(){b.textContent=o;},1200);
  });
});})();</script>`,
  };
}

const CSS = `
.ex-wrap{max-width:720px}
.ex-h1{margin:0 0 6px;font-size:23px;line-height:1.35;color:var(--ink,#14181d)}
.ex-sub{margin:0 0 16px;font-size:14px;line-height:1.8;color:var(--ink2,#454d57)}
.ex-sub strong{color:var(--ink,#14181d)}
.ex-chips{display:flex;flex-wrap:wrap;gap:8px;margin:0 0 22px}
.ex-chip{font-size:12.5px;line-height:1.9;padding:1px 10px;border-radius:999px;
background:var(--bg,#f5f7fa);border:1px solid var(--line,#dfe3e9);color:var(--ink3,#616a75)}
.ex-chip b{color:var(--brand-ink,#1f6ad4);margin-left:2px}
.ex-box{background:var(--panel,#fff);border:1px solid var(--line,#dfe3e9);border-radius:10px;
padding:20px 22px;margin:0 0 16px}
.ex-box h2{margin:0 0 12px;font-size:15.5px;line-height:1.4;color:var(--ink,#14181d)}
.ex-acts{display:flex;flex-wrap:wrap;gap:10px;margin:0 0 14px}
.ex-btn{display:inline-flex;align-items:center;height:42px;padding:0 18px;border-radius:7px;
border:1px solid var(--line,#dfe3e9);background:var(--panel,#fff);color:var(--ink,#14181d);
font-size:14.5px;font-weight:700;text-decoration:none}
.ex-btn:hover{text-decoration:none;border-color:var(--brand-line,#c7dbfa);background:var(--brand-soft,#eef4fe);color:var(--brand-ink,#1f6ad4)}
.ex-btn.primary{background:var(--brand,#2f6fdc);border-color:var(--brand,#2f6fdc);color:#fff}
.ex-btn.primary:hover{background:var(--brand-ink2,#2a63c9);color:#fff}
.ex-tips{list-style:none;margin:0;padding:0}
.ex-tips li{position:relative;padding:0 0 0 16px;font-size:13px;line-height:1.85;color:var(--ink2,#454d57)}
.ex-tips li+li{margin-top:4px}
.ex-tips li::before{content:"";position:absolute;left:2px;top:.72em;width:5px;height:5px;border-radius:50%;background:var(--brand-line,#c7dbfa)}
.ex-muted{margin:0 0 10px;font-size:13px;line-height:1.8;color:var(--ink3,#616a75)}
.ex-url{display:flex;align-items:center;gap:10px;flex-wrap:wrap;margin:0;font-size:13.5px}
.ex-url a{color:var(--brand-ink,#1f6ad4);word-break:break-all}
.ex-copy{height:30px;padding:0 12px;border-radius:6px;border:1px solid var(--line,#dfe3e9);
background:var(--panel,#fff);color:var(--ink2,#454d57);font:inherit;font-size:12.5px;cursor:pointer}
.ex-copy:hover{border-color:var(--brand-line,#c7dbfa);color:var(--brand-ink,#1f6ad4)}
@media (max-width:640px){.ex-btn{flex:1 1 auto;justify-content:center}}
`;

module.exports = { json, csv, llmsTxt, page, rows, messages, CSS };

'use strict';

/**
 * 搜索的匹配与片段（P0-5，2026-11-25）
 *
 * ── 这一版做了什么、没做什么
 * 文档 §P0-5 的四个做法里，**先做 ①（看得出为什么命中）与 ③（可见性）**，
 * FTS5 虚表等帖子上千再上 —— 现在几十帖，LIKE 全表扫也是 0.2ms，
 * 而"上了 FTS 但摘要不对"的代价比 LIKE 慢一点大得多。
 *
 * 但**可见性规则现在就必须对**：删掉的帖一直搜得到，用户会以为版主没删。
 *
 * ── 为什么单独一个文件
 * 高亮与片段是最容易"看起来对"的东西：`<mark>` 拼在转义之前就是一个 XSS 口子，
 * 切片段切在 emoji 中间就会出现半个字符的乱码。这些只能靠断言守。
 *
 * ★ 铁律：**先转义、再插标签**。本模块所有返回的 HTML 里，
 *   原文一律过了 escHtml，唯一不转义的就是我自己加的 `…` 与 `<mark>`。
 */

const { db } = require('./db');

function escHtml(s) {
  return String(s === null || s === undefined ? '' : s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/**
 * 把查询串拆成要高亮的词。
 *
 * ★ 整串与按空格拆开的词都要：搜「WAL 模式」时，整串在正文里通常不连续出现，
 *   只按整串匹配会一个高亮都没有；而搜「sqlite狗」这种连写词，
 *   整串匹配才有意义（拆成两段会把无关的"狗"也标上）。
 * ★ 单字不拆（"的" 会被标满全页）。
 */
function terms(q) {
  const raw = String(q === null || q === undefined ? '' : q).trim();
  if (!raw) return [];
  const out = [];
  const seen = new Set();
  const push = (s) => {
    const t = s.trim();
    const k = t.toLowerCase();
    if (!t || seen.has(k)) return;
    seen.add(k);
    out.push(t);
  };
  push(raw);
  for (const piece of raw.split(/\s+/)) if (piece.length >= 2) push(piece);
  return out.slice(0, 6);
}

/** 收集所有命中区间并合并重叠（同一个词出现多次、两个词重叠，都要合成一段） */
function rangesOf(text, list) {
  const low = String(text).toLowerCase();
  const ranges = [];
  for (const t of list) {
    if (!t) continue;
    const tl = t.toLowerCase();
    let from = 0, i;
    while ((i = low.indexOf(tl, from)) >= 0) {
      ranges.push([i, i + tl.length]);
      from = i + tl.length;
      if (ranges.length > 300) break;
    }
  }
  if (!ranges.length) return [];
  ranges.sort((a, b) => a[0] - b[0]);
  const merged = [ranges[0]];
  for (let k = 1; k < ranges.length; k++) {
    const last = merged[merged.length - 1];
    if (ranges[k][0] <= last[1]) last[1] = Math.max(last[1], ranges[k][1]);
    else merged.push(ranges[k]);
  }
  return merged;
}

/**
 * 转义 + 高亮。返回可直接插进 HTML 的字符串。
 * 没有命中时也**照样转义** —— 调用方不该有"反正没命中就直接输出"的分支。
 */
function highlight(text, list, tag) {
  const s = String(text === null || text === undefined ? '' : text);
  const t = tag || 'mark';
  const ranges = rangesOf(s, Array.isArray(list) ? list : terms(list));
  if (!ranges.length) return escHtml(s);
  let out = '', pos = 0;
  for (const [a, b] of ranges) {
    out += escHtml(s.slice(pos, a)) + `<${t}>` + escHtml(s.slice(a, b)) + `</${t}>`;
    pos = b;
  }
  return out + escHtml(s.slice(pos));
}

/** 掐在代理对中间会出半个字符（乱码方块）。切完修一下两头。 */
function trimBrokenPair(s) {
  return String(s).replace(/^[\uDC00-\uDFFF]/, '').replace(/[\uD800-\uDBFF]$/, '');
}

/**
 * 命中片段：以第一个命中为中心截一段，前后加省略号。
 *
 * @returns {string} 已转义的 HTML（含 `<mark>`）；正文里没有命中则返回空串
 */
function snippet(body, q, opt) {
  const o = opt || {};
  const before = o.before === undefined ? 26 : o.before;
  const after = o.after === undefined ? 80 : o.after;
  const list = terms(q);

  const plain = String(body === null || body === undefined ? '' : body)
    /* 代码块整段去掉：一段 40 行 SQL 会把摘要占满，而且它几乎不说明"为什么命中" */
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/`[^`]*`/g, ' ')
    /* markdown 记号压成空格，标题的 # 与列表的 - 留在句首只会让人以为内容坏了。
     * ★ 只去**成对**的强调记号（`**` `__`）与行首的 `#` `>`。
     *   单个 `_` `*` 必须保留 —— 技术词里遍地都是（busy_timeout、user_name、a*b），
     *   一律删掉的话，"搜到的这段"和"原文"不是同一句话，而且高亮会落空。 */
    .replace(/^#{1,6}\s*/gm, '')
    .replace(/^>\s*/gm, '')
    .replace(/\*\*|__|~~/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!plain) return '';

  const low = plain.toLowerCase();
  let at = -1, len = 0;
  for (const t of list) {
    const i = low.indexOf(t.toLowerCase());
    if (i >= 0 && (at < 0 || i < at)) { at = i; len = t.length; }
  }
  if (at < 0) return '';

  const from = Math.max(0, at - before);
  const to = Math.min(plain.length, at + len + after);
  const head = from > 0 ? '…' : '';
  const tail = to < plain.length ? '…' : '';
  const mid = trimBrokenPair(plain.slice(from, to));
  return head + highlight(mid, list) + tail;
}

/** 标题里有没有命中（用于"标题命中排前面"的排序判断，以及结果页分组说明） */
function titleHit(title, q) {
  const low = String(title === null || title === undefined ? '' : title).toLowerCase();
  return terms(q).some(t => low.indexOf(t.toLowerCase()) >= 0);
}

/**
 * 真正的查询（SQL 也放在这一层，因为"删掉的帖搜不到"这条判据只能在这一层验）。
 *
 * ★ 三条规则：
 *   ① 可见性 `deleted_at=0 AND approved=1`，**主题与命中楼层两层都要**
 *      —— 只筛主题的话，一篇被驳回的主题仍会从正文命中漏出来。
 *   ② 相关度：标题命中排前面，同档按最后回复时间。
 *   ③ `hit_body` 带出第一条命中楼层，供页面说明"为什么命中"。
 *
 * ★ 用子查询而不是"查完再逐条查"：20 条结果 20 次往返，而 node:sqlite 是同步的，
 *   慢查询会把整个进程停住（见 docs/实操-数据性能与安全.md）。
 * ★ LIKE 的通配符要**转义**，不能删：`_` 在技术词里到处都是（busy_timeout），
 *   删掉之后查询词变成 `busytimeout` —— 用户会以为站里没有这个词，而我们没有任何提示。
 *   搜「100%」也要按字面找，不能命中一切。
 *
 * @returns {Array} 主题行，每行额外带 `hit_body`
 */
function query(q, limit) {
  const raw = String(q === null || q === undefined ? '' : q).trim();
  if (!raw) return [];
  /* 先转义 LIKE 的元字符，再用 ESCAPE '\' 告诉 SQLite 我们转义过了 */
  const esc = raw.replace(/[\\%_]/g, (m) => '\\' + m);
  const like = '%' + esc + '%';
  const n = Math.max(1, Math.min(200, Number(limit) || 50));
  try {
    return db.prepare(`SELECT t.*, c.slug cat_slug, c.name cat_name, c.icon cat_icon,
        (SELECT p.body FROM posts p
          WHERE p.topic_id=t.id AND p.deleted_at=0 AND p.body LIKE ? ESCAPE '\\'
          ORDER BY p.floor LIMIT 1) AS hit_body
      FROM topics t JOIN categories c ON c.id=t.cat_id
      WHERE t.deleted_at=0 AND t.approved=1
        AND (t.title LIKE ? ESCAPE '\\' OR t.id IN
          (SELECT topic_id FROM posts WHERE body LIKE ? ESCAPE '\\' AND deleted_at=0))
      ORDER BY CASE WHEN t.title LIKE ? ESCAPE '\\' THEN 0 ELSE 1 END, t.last_at DESC
      LIMIT ${n}`).all(like, like, like, like);
  } catch (e) {
    return [];
  }
}

module.exports = { escHtml, terms, highlight, snippet, titleHit, rangesOf, query };

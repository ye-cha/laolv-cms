/* ⚠ 本文件由 shared/gen-tags.js 生成，改请改 shared/tag-slug.js（hash 1a988650ba2e） */
'use strict';

const MAX = 40;

const FIX = [
  [/\bc\+\+/gi, 'cpp'],
  [/\bc#/gi, 'csharp'],
  [/\bf#/gi, 'fsharp'],
  [/\bvb\.net\b/gi, 'vbnet'],
  [/(?<![a-z])\.net\b/gi, 'dotnet'],
];

/**
 * 标签 / 分类的**身份** slug —— 允许任意语言的字母。
 *
 * ★★★ 不要把它改成"只留 ASCII"（2026-12-05 试过，已回滚）：
 *   这个函数是 blogsrv / bbssrv / dirsrv 三家共用的标签身份函数
 *   （`shared/gen-tags.js` 分发到 `lib/tag-slug.js`），承担两件事：
 *     1. 「同一个标签」的判定 —— dirsrv 的 `tags.slug` 是 `NOT NULL UNIQUE`
 *     2. 论坛发帖带标签时给标签建身份（`bbssrv/server.js` 的 `TAG.slug(f.tag)`）
 *   改成 `[a-z0-9]` 之后「随笔」的 slug 变成空串 → `parse()` 会 `continue` 掉它
 *   → 中文标签**根本建不出来**（不是链接难看，是功能没了）。
 *   而且会打断已经存在的跨频道同 tag 关联（老库里 slug 就是中文）。
 *
 * ★ 所以「URL 里不许有中文」这条规矩落在**博客前台的 URL 层**，
 *   不在这个身份函数里：`blogsrv/lib/db.js` 的 `metaSlug()` 做 ASCII 化，
 *   拿不出 ASCII 就回落到 `t<id>` / `c<id>`。身份照旧，地址干净。
 *
 * ★ FIX 表：`c++` → `cpp` 这类映射把"符号"变成"词"，
 *   否则 `C++` 会被削成只剩一个 `c`。
 */
function slug(name) {
  let v = String(name == null ? '' : name).normalize('NFKC');
  for (const [re, to] of FIX) v = v.replace(re, to);
  v = v
    .trim()
    .toLowerCase()
    .replace(/['"’‘“”`´·]/g, '')
    .replace(/[\s_]+/g, '-')
    .replace(/[^\p{L}\p{N}-]+/gu, '')
    .replace(/-+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, MAX)
    .replace(/-+$/, '');          // 截断后可能留一个尾巴 `-`
  return v;
}

function norm(name) {
  return String(name == null ? '' : name)
    .normalize('NFKC')
    .replace(/[\s\u3000]+/g, ' ')
    .trim()
    .slice(0, 60);
}

function parse(input) {
  const raw = Array.isArray(input) ? input : String(input == null ? '' : input).split(/[,，;；\n]/);
  const out = [];
  const seen = new Set();
  for (const item of raw) {
    const name = norm(item);
    const s = slug(name);
    if (!s || seen.has(s)) continue;
    seen.add(s);
    out.push({ slug: s, name: name || s });
  }
  return out;
}

module.exports = { slug, norm, parse, MAX };

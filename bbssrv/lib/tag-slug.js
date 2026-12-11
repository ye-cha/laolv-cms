/* ⚠ 本文件由 shared/gen-tags.js 生成，改请改 shared/tag-slug.js（hash 02d1a0b4f44d） */
'use strict';

const MAX = 40;

const FIX = [
  [/\bc\+\+/gi, 'cpp'],
  [/\bc#/gi, 'csharp'],
  [/\bf#/gi, 'fsharp'],
  [/\bvb\.net\b/gi, 'vbnet'],
  [/(?<![a-z])\.net\b/gi, 'dotnet'],
];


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
    .replace(/-+$/, '');          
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

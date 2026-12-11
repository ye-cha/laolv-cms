'use strict';

const fs = require('fs');
const path = require('path');

const ROOT = process.env.STRIP_ROOT || path.join(__dirname, '..', '..');
const DIRS = process.env.STRIP_DIRS
  ? process.env.STRIP_DIRS.split(',')
  : ['accountd', 'blogsrv', 'bbssrv', 'stat2', 'codesrv', 'dirsrv', 'shared', 'opensource'];
const SKIP = new Set(['node_modules', '.git', 'dist', 'data', 'uploads', 'tmp', '_tmp', '_backup-v1', '.workbuddy', 'docs-en']);
const KEEP_NAMES = new Set(['package-lock.json', 'README.md', 'PAGE-SPEC.md', 'CHANGELOG.md', 'LICENSE']);

function isJs(f) { return /\.(js|mjs|cjs)$/.test(f); }
function isCss(f) { return /\.css$/.test(f); }
function isSh(f) { return /\.sh$/.test(f); }
function isPy(f) { return /\.py$/.test(f); }
function isYml(f) { return /\.(yml|yaml)$/.test(f); }
function isDocker(f) { return /(^|[\\/])Dockerfile(\.|$)/.test(f); }
function isCaddy(f) { return /(^|[\\/])Caddyfile(\.|$)/.test(f); }

const REGEX_PREV = new Set(['(', ',', '=', ':', '[', '!', '&', '|', '?', '{', '}', ';', '+', '-', '*', '%', '<', '>', '~', '^']);
const REGEX_WORDS = new Set(['return', 'typeof', 'case', 'in', 'of', 'new', 'delete', 'void', 'throw', 'else', 'do', 'yield', 'await']);

function skipString(src, i) {
  const q = src[i];
  i++;
  while (i < src.length) {
    if (src[i] === '\\') { i += 2; continue; }
    if (src[i] === q) return i + 1;
    if (src[i] === '\n' && q !== '`') return i;
    i++;
  }
  return i;
}

function skipExpr(src, i) {
  let depth = 1;
  while (i < src.length) {
    const c = src[i];
    if (c === "'" || c === '"') { i = skipString(src, i); continue; }
    if (c === '`') { i = skipTemplate(src, i); continue; }
    if (c === '/' && src[i + 1] === '/') { while (i < src.length && src[i] !== '\n') i++; continue; }
    if (c === '/' && src[i + 1] === '*') { const e = src.indexOf('*/', i + 2); i = e === -1 ? src.length : e + 2; continue; }
    if (c === '{') depth++;
    else if (c === '}') { depth--; if (depth === 0) return i + 1; }
    i++;
  }
  return i;
}

function skipTemplate(src, i) {
  i++;
  while (i < src.length) {
    if (src[i] === '\\') { i += 2; continue; }
    if (src[i] === '`') return i + 1;
    if (src[i] === '$' && src[i + 1] === '{') { i = skipExpr(src, i + 2); continue; }
    i++;
  }
  return i;
}

function stripEmbedded(src) {
  let out = '';
  let i = 0;
  while (i < src.length) {
    const s = src.indexOf('<script', i);
    const t = src.indexOf('<style', i);
    let pick = -1;
    let kind = '';
    if (s >= 0 && (t < 0 || s < t)) { pick = s; kind = 'script'; }
    else if (t >= 0) { pick = t; kind = 'style'; }
    if (pick < 0) { out += src.slice(i); break; }
    const openEnd = src.indexOf('>', pick);
    if (openEnd < 0) { out += src.slice(i); break; }
    const close = src.indexOf('</' + kind, openEnd);
    if (close < 0) { out += src.slice(i); break; }
    const before = src.slice(i, openEnd + 1);
    const body = src.slice(openEnd + 1, close);
    out += before + (kind === 'script' ? stripJs(body) : stripCss(body));
    i = close;
  }
  return out;
}

function stripLineComments(src) {
  const lines = src.split('\n');
  const out = [];
  let inBlock = false;
  for (const L of lines) {
    const t = L.trim();
    if (inBlock) {
      if (t.includes('*/')) inBlock = false;
      continue;
    }
    if (t.startsWith('/*') && !t.startsWith('/*!') && !/^\/\*[^*]*\*\/$/.test(t)) {
      if (!t.includes('*/')) { inBlock = true; continue; }
      continue;
    }
    if (/^\/\*.*\*\/$/.test(t)) continue;
    if (t.startsWith('//')) continue;
    out.push(L);
  }
  return out.join('\n');
}

function stripJs(src) {
  let out = '';
  let i = 0;
  const n = src.length;
  let prevSig = '';
  let word = '';
  if (src.startsWith('#!')) {
    const e = src.indexOf('\n');
    out += src.slice(0, e === -1 ? n : e + 1);
    i = e === -1 ? n : e + 1;
  }
  while (i < n) {
    const c = src[i];
    const d = src[i + 1];

    if (c === '/' && d === '/') {
      while (i < n && src[i] !== '\n') i++;
      continue;
    }
    if (c === '/' && d === '*') {
      const e = src.indexOf('*/', i + 2);
      i = e === -1 ? n : e + 2;
      continue;
    }

    if (c === "'" || c === '"') {
      const e = skipString(src, i);
      out += src.slice(i, e);
      prevSig = c;
      i = e;
      continue;
    }

    if (c === '`') {
      const e = skipTemplate(src, i);
      out += src.slice(i, e);
      prevSig = '`';
      i = e;
      continue;
    }

    if (c === '/' && (prevSig === '' || REGEX_PREV.has(prevSig) || REGEX_WORDS.has(word))) {
      let j = i + 1;
      let cls = false;
      let ok = false;
      while (j < n) {
        const k = src[j];
        if (k === '\\') { j += 2; continue; }
        if (k === '\n') break;
        if (k === '[') cls = true;
        else if (k === ']') cls = false;
        else if (k === '/' && !cls) { ok = true; j++; break; }
        j++;
      }
      if (ok) {
        while (j < n && /[a-z]/i.test(src[j])) j++;
        out += src.slice(i, j);
        prevSig = '/';
        word = '';
        i = j;
        continue;
      }
    }

    if (/[A-Za-z_$]/.test(c)) {
      let j = i;
      while (j < n && /[A-Za-z0-9_$]/.test(src[j])) j++;
      const w = src.slice(i, j);
      out += w;
      word = w;
      prevSig = w;
      i = j;
      continue;
    }

    if (!/\s/.test(c)) { prevSig = c; word = ''; }
    out += c;
    i++;
  }
  return stripLineComments(stripEmbedded(out));
}

function stripLineHash(src, opt) {
  const o = opt || {};
  const lines = src.split('\n');
  const out = [];
  for (let i = 0; i < lines.length; i++) {
    const L = lines[i];
    const t = L.trimStart();
    if (i === 0 && t.startsWith('#!')) { out.push(L); continue; }
    if (o.pyCoding && i <= 1 && /coding[:=]/.test(t) && t.startsWith('#')) { out.push(L); continue; }
    if (t.startsWith('#')) continue;
    out.push(L);
  }
  let s = out.join('\n');
  s = s.replace(/\n{3,}/g, '\n\n');
  return s;
}

function stripCss(src) {
  return src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\n{3,}/g, '\n\n');
}

function stripHtmlComments(src) {
  return src.replace(/<!--(?!\[if)[\s\S]*?-->/g, '');
}

function walk(dir, acc) {
  let names = [];
  try { names = fs.readdirSync(dir, { withFileTypes: true }); } catch (e) { return; }
  for (const e of names) {
    if (SKIP.has(e.name)) continue;
    const full = path.join(dir, e.name);
    if (e.isDirectory()) walk(full, acc);
    else if (e.isFile() && !KEEP_NAMES.has(e.name)) acc.push(full);
  }
}

function main() {
  const apply = process.argv.includes('--apply');
  const files = [];
  for (const d of DIRS) {
    const p = path.join(ROOT, d);
    if (fs.existsSync(p)) walk(p, files);
  }

  let changed = 0;
  let removed = 0;
  const fails = [];
  for (const f of files) {
    let src;
    try { src = fs.readFileSync(f, 'utf8'); } catch (e) { continue; }

    if (/AUTO-GENERATED from /.test(src)) continue;

    let out = null;
    if (isJs(f)) out = stripJs(src);
    else if (isCss(f)) out = stripCss(src);
    else if (isSh(f)) out = stripLineHash(src, {});
    else if (isPy(f)) out = stripLineHash(src, { pyCoding: true });
    else if (isYml(f)) out = stripLineHash(src, {});
    else if (isDocker(f) || isCaddy(f)) out = stripLineHash(src, {});
    else continue;

    if (out === src) continue;
    const before = src.length;
    const after = out.length;
    if (apply) {
      fs.writeFileSync(f, out);
      if (isJs(f)) {
        const r = require('child_process').spawnSync(process.execPath, ['--check', f], { encoding: 'utf8' });
        if (r.status !== 0) fails.push({ f, err: (r.stderr || '').slice(0, 300) });
      }
    }
    changed++;
    removed += before - after;
  }

  console.log((apply ? '已去注释 ' : '将要去注释 ') + changed + ' 个文件，减少 ' + (removed / 1024).toFixed(1) + ' KB');
  if (fails.length) {
    console.log('语法检查失败 ' + fails.length + ' 个：');
    for (const x of fails.slice(0, 10)) console.log('  ' + path.relative(ROOT, x.f) + ' :: ' + x.err.split('\n')[0]);
    process.exit(1);
  }
}

main();

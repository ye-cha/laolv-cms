#!/usr/bin/env node
'use strict';


const http = require('http');
const https = require('https');
const vm = require('vm');

const AV = process.argv.slice(2);
function arg(n, d) {
  const i = AV.indexOf('--' + n);
  if (i < 0) return d;
  const v = AV[i + 1];
  return v && !v.startsWith('--') ? v : d;
}

const BASE = String(arg('base', 'http://127.0.0.1:3300')).replace(/\/+$/, '');
const PAGES = String(arg('pages', '/,/tw/,/archives/,/help,/page/about.html')).split(',').map(s => s.trim()).filter(Boolean);
const HOSTHDR = arg('host', '');

function get(url) {
  return new Promise((resolve, reject) => {
    const u = new URL(url);
    const mod = u.protocol === 'https:' ? https : http;
    const opt = { method: 'GET', headers: {} };
    if (HOSTHDR) opt.headers.Host = HOSTHDR;
    const req = mod.request(u, opt, (res) => {
      let data = '';
      res.setEncoding('utf8');
      res.on('data', c => { data += c; });
      res.on('end', () => resolve({ status: res.statusCode, body: data, headers: res.headers }));
    });
    req.on('error', reject);
    req.setTimeout(20000, () => { req.destroy(new Error('timeout')); });
    req.end();
  });
}

function pickScripts(html) {
  const out = [];
  for (const m of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)) {
    const ty = /type\s*=\s*["']?([^"'\s>]+)/i.exec(m[1]);
    if (ty && /^(application\/(ld\+json|json)|importmap|text\/(template|plain|html))/i.test(ty[1])) continue;
    if (!m[2].trim()) continue;
    out.push(m[2]);
  }
  return out;
}


function countJsComments(code) {
  let n = 0, quote = null;
  for (let i = 0; i < code.length; i++) {
    const c = code[i], d = code[i + 1];
    if (quote) {
      if (c === '\\') { i++; continue; }
      if (c === quote) quote = null;
      continue;
    }
    if (c === '"' || c === "'" || c === '`') { quote = c; continue; }
    if (c === '/' && d === '/') { n++; const nl = code.indexOf('\n', i); i = nl === -1 ? code.length : nl; continue; }
    if (c === '/' && d === '*') { n++; const e = code.indexOf('*/', i + 2); i = e === -1 ? code.length : e + 1; continue; }
  }
  return n;
}

let pass = 0, fail = 0;
const fails = [];
function ok(id, cond, msg) {
  if (cond) { pass++; console.log(`  PASS  ${id}  ${msg}`); }
  else { fail++; fails.push(id); console.log(`  FAIL  ${id}  ${msg}`); }
}

(async () => {
  console.log(`\n=== 页面干净度闸门  ${BASE} ===\n`);
  if (!PAGES.length) { console.error('✗ --pages 为空'); process.exit(2); }

  let fetched = 0;
  for (const p of PAGES) {
    let r;
    try { r = await get(BASE + p); } catch (e) {
      console.log(`  FAIL  ${p}  取不到：${e.message}`);
      fail++; fails.push(p + ':fetch'); continue;
    }
    if (r.status !== 200) { console.log(`  SKIP  ${p}  状态 ${r.status}（只判 200 页面）`); continue; }
    fetched++;
    const h = r.body;
    const htmlC = (h.match(/<!--/g) || []).length;

    
    let cssC = 0;
    for (const m of h.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/gi)) cssC += (m[1].match(/\/\*/g) || []).length;

    
    let jsC = 0, compileBad = 0;
    for (const s of pickScripts(h)) {
      jsC += countJsComments(s);
      try { new vm.Script(s, { filename: p }); } catch (e) { compileBad++; }
    }

    console.log(`  ${p}  html=${htmlC} css=${cssC} js=${jsC} 脚本编译失败=${compileBad}`);
    ok('C1 ' + p, htmlC === 0, `${p} HTML 注释 ${htmlC}`);
    ok('C2 ' + p, cssC === 0, `${p} 内联 CSS 注释 ${cssC}`);
    ok('C3 ' + p, jsC === 0, `${p} 内联 JS 注释 ${jsC}`);
    ok('C4 ' + p, compileBad === 0, `${p} 内联脚本编译失败 ${compileBad}`);
  }

  
  if (fetched === 0) { console.log('\n★ 没有任何页面被检查（全部取不到）→ 不算通过'); fail++; fails.push('no-page-fetched'); }

  const tot = pass + fail;
  console.log(`\n================ 页面干净度：${pass}/${tot} 通过 ================`);
  if (fail) { console.log('失败项：' + fails.join(', ')); process.exit(1); }
  process.exit(0);
})();

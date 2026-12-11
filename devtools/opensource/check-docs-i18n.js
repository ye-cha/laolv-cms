#!/usr/bin/env node

'use strict';

const fs = require('node:fs');
const path = require('node:path');

// 这个脚本在 devtools/opensource/ 下，而文档站在 opensource/ 下 ——
// 按「哪一层有 opensource 目录」两路解析，别再把 devtools/ 当仓库根。
const ROOT = (() => {
  const up1 = path.resolve(__dirname, '..', '..');
  for (const c of [path.join(up1, 'opensource'), up1]) {
    if (fs.existsSync(path.join(c, 'docs-en')) || fs.existsSync(path.join(c, 'README.en.md'))) return c;
  }
  return path.resolve(__dirname, '..', '..', 'opensource');
})();
const DOCS = path.join(ROOT, 'docs-en');

const pass = [], fail = [];
const ok = (id, m) => pass.push(id + ' ' + m);
const no = (id, m) => fail.push(id + ' ' + m);

const read = (p) => { try { return fs.readFileSync(p, 'utf8'); } catch (e) { return null; } };


const CJK = /[\u3000-\u303f\u4e00-\u9fff\uff00-\uffef]/;

const PAGES = ['index.html', 'quickstart.html', 'architecture.html', 'themes.html', 'operations.html', 'faq.html'];


const need = ['README.en.md', 'README.md'].map(f => path.join(ROOT, f))
  .concat(PAGES.map(p => path.join(DOCS, p)))
  .concat([path.join(DOCS, 'docs.css')]);
const missing = need.filter(f => !fs.existsSync(f));
if (!missing.length) ok('D1', need.length + ' 个文件都在（2 份 README + 6 页 + 1 份 CSS）');
else no('D1', '缺文件：' + missing.map(f => path.relative(ROOT, f)).join('，'));

if (missing.length) return finish();   

const zh = read(path.join(ROOT, 'README.md'));
const en = read(path.join(ROOT, 'README.en.md'));


{
  const h2 = (s) => (String(s || '').match(/^## /gm) || []).length;
  const a = h2(zh), b = h2(en);
  const h3 = (s) => (String(s || '').match(/^### /gm) || []).length;
  const a3 = h3(zh), b3 = h3(en);
  (a === b && a3 === b3)
    ? ok('D2', `章节数一致：二级 ${a} / 三级 ${a3}`)
    : no('D2', `章节数不一致：中文 二级 ${a} 三级 ${a3}，英文 二级 ${b} 三级 ${b3} —— 漏译或漏更`);
}


{
  const hits = [];
  String(en || '').split('\n').forEach((line, i) => {
    if (CJK.test(line)) hits.push((i + 1) + ': ' + line.trim().slice(0, 60));
  });
  hits.length === 0
    ? ok('D3', 'README.en.md 里没有中文字符（含中文标点）')
    : no('D3', hits.length + ' 行含中文：' + hits.slice(0, 5).join(' | '));
}


{
  const ports = (s) => {
    const set = new Set();
    const re = /\b(3[0-9]{3}|8[0-9]{3})\b/g;
    let m;
    while ((m = re.exec(String(s || '')))) set.add(m[1]);
    return set;
  };
  const prof = (s) => {
    const set = new Set();
    const re = /--profile\s+([a-z]+)/g;
    let m;
    while ((m = re.exec(String(s || '')))) set.add(m[1]);
    return set;
  };
  const rand = (s) => (String(s || '').match(/openssl rand -hex 24/g) || []).length;

  const eqSet = (x, y) => x.size === y.size && [...x].every(v => y.has(v));
  const p1 = ports(zh), p2 = ports(en);
  const f1 = prof(zh), f2 = prof(en);
  const r1 = rand(zh), r2 = rand(en);

  const problems = [];
  if (!eqSet(p1, p2)) problems.push('端口集合不同：中文 [' + [...p1].sort() + '] 英文 [' + [...p2].sort() + ']');
  if (!eqSet(f1, f2)) problems.push('profile 不同：中文 [' + [...f1].sort() + '] 英文 [' + [...f2].sort() + ']');
  if (r1 !== r2) problems.push('openssl rand 次数不同：' + r1 + ' vs ' + r2);

  problems.length === 0
    ? ok('D4', `事实一致：端口 ${p1.size} 个、profile ${f1.size} 个、openssl rand ${r1} 次`)
    : no('D4', problems.join('；'));
}


{
  const bad = [];
  for (const p of PAGES) {
    const s = read(path.join(DOCS, p)) || '';
    const why = [];
    if (!/<html lang="en"/.test(s)) why.push('lang 不是 en');
    const t = (/<title>([\s\S]*?)<\/title>/i.exec(s) || [])[1] || '';
    if (!t.trim()) why.push('没有 title');
    if (!/name="viewport"/.test(s)) why.push('没有 viewport');
    if (!/rel="stylesheet" href="docs\.css"/.test(s)) why.push('没引 docs.css');
    if (CJK.test(s)) {
      const line = s.split('\n').find(l => CJK.test(l)) || '';
      why.push('含中文：' + line.trim().slice(0, 50));
    }
    if (why.length) bad.push(p + '（' + why.join('，') + '）');
  }
  bad.length === 0
    ? ok('D5', PAGES.length + ' 页都是 lang=en、有 title、有 viewport、引了本页 CSS、无中文')
    : no('D5', bad.join('；'));
}


{
  const dead = [];
  let total = 0;
  for (const p of PAGES) {
    const s = read(path.join(DOCS, p)) || '';
    const re = /(?:href|src)="([^"]+)"/g;
    let m;
    while ((m = re.exec(s))) {
      const u = m[1];
      if (/^(https?:|mailto:|#|\/\/)/.test(u)) continue;
      total++;
      const clean = u.split('#')[0].split('?')[0];
      if (!clean) continue;
      const abs = path.resolve(DOCS, clean);
      if (!fs.existsSync(abs)) dead.push(p + ' → ' + u);
    }
  }
  dead.length === 0
    ? ok('D6', total + ' 个站内链接全部命中本地文件')
    : no('D6', dead.length + ' 个死链：' + dead.slice(0, 6).join('，'));
}


{
  const navOf = (s) => {
    const seg = (/<nav>([\s\S]*?)<\/nav>/.exec(s) || [])[1] || '';
    const out = [];
    const re = /<a ([^>]*)>([\s\S]*?)<\/a>/g;
    let m;
    while ((m = re.exec(seg))) {
      const href = (/href="([^"]+)"/.exec(m[1]) || [])[1] || '';
      out.push(href);
    }
    return out.join(',');
  };
  const onCount = (s) => (String(s || '').match(/<a class="on" /g) || []).length;

  const navs = PAGES.map(p => ({ p, nav: navOf(read(path.join(DOCS, p)) || ''), on: onCount(read(path.join(DOCS, p)) || '') }));
  const first = navs[0].nav;
  const differ = navs.filter(x => x.nav !== first);
  const wrongOn = navs.filter(x => x.on !== 1);

  if (differ.length) {
    no('D7', '导航不一致：' + differ.map(x => x.p).join('，') + ' 与 ' + navs[0].p + ' 的导航不同');
  } else if (wrongOn.length) {
    no('D7', '当前页标记不是恰好一个：' + wrongOn.map(x => x.p + '=' + x.on).join('，'));
  } else {
    ok('D7', PAGES.length + ' 页导航链接集合完全一致，每页恰好一个当前项');
  }
}


{
  const a = /README\.en\.md/.test(String(zh || ''));
  const b = /README\.md/.test(String(en || ''));
  const c = /docs-en\//.test(String(zh || ''));
  (a && b && c)
    ? ok('D8', '中文 README 指向英文版与英文站，英文 README 指回中文版')
    : no('D8', '互链不全：中文→英文=' + a + '，英文→中文=' + b + '，中文→文档站=' + c);
}


{
  const ext = [];
  const files = PAGES.concat(['docs.css']);
  for (const f of files) {
    const s = read(path.join(DOCS, f)) || '';
    
    const body = s.replace(/<link rel="canonical"[^>]*>/gi, '');
    const re = /(?:href|src)="(https?:\/\/[^"]+)"|@import\s+url\(\s*['"]?https?:/g;
    let m;
    while ((m = re.exec(body))) ext.push(f + ' → ' + (m[1] || '@import'));
  }
  ext.length === 0
    ? ok('D9', '文档站不取任何外部资源（离线也能读）')
    : no('D9', ext.length + ' 处外部引用：' + ext.slice(0, 5).join('，'));
}


{
  // 英文文档站里不许放 README 副本：同一份文件摆在两个目录，
  // 相对链接不可能同时对（副本里的 docs-en/index.html 会解析成 docs-en/docs-en/…），
  // 只能是「要么链接坏、要么与根目录漂移」。链接用根目录那份就够。
  const ghosts = ['README.en.md', 'README.zh.md'].filter(n => fs.existsSync(path.join(DOCS, n)));
  ghosts.length === 0
    ? ok('D10', '文档站里没有 README 副本（不会漂移、不会产生相对链接死链）')
    : no('D10', '文档站里有 README 副本：' + ghosts.join('、') + '（删掉，用根目录那份）');
}


const LIVE = (() => {
  const i = process.argv.indexOf('--live');
  if (i < 0) return '';
  const v = process.argv[i + 1];
  return v && !v.startsWith('--') ? v.replace(/\/+$/, '') : '';
})();

function fetchHead(url) {
  const mod = /^https:/i.test(url) ? require('node:https') : require('node:http');
  return new Promise((resolve) => {
    const r = mod.request(url, { method: 'GET', timeout: 20000, headers: { 'user-agent': 'laolv-docs-gate' } }, (res) => {
      let n = 0;
      res.on('data', (d) => { n += d.length; if (n > 400000) res.destroy(); });
      res.on('end', () => resolve({ status: res.statusCode, type: String(res.headers['content-type'] || ''), bytes: n }));
      res.on('error', () => resolve({ status: res.statusCode, type: String(res.headers['content-type'] || ''), bytes: n }));
    });
    r.on('timeout', () => { r.destroy(); resolve({ status: 0, type: '', bytes: 0 }); });
    r.on('error', (e) => resolve({ status: 0, type: 'err:' + e.message, bytes: 0 }));
    r.end();
  });
}

async function runLive() {
  const jobs = PAGES.map(p => ({ p, u: LIVE + '/' + p, want: 'text/html' }))
    .concat([{ p: 'docs.css', u: LIVE + '/docs.css', want: 'text/css' }])
    .concat([{ p: 'README.en.md', u: LIVE + '/README.en.md', want: 'text/plain' }]);

  const got = [];
  for (const j of jobs) got.push(Object.assign({ res: await fetchHead(j.u) }, j));

  
  const not200 = got.filter(x => x.res.status !== 200);
  not200.length === 0
    ? ok('L1', LIVE + ' 上 ' + got.length + ' 个地址全部 200')
    : no('L1', '非 200：' + not200.map(x => x.p + '=' + x.res.status).join('，'));

  
  const badHtml = got.filter(x => x.want === 'text/html' && x.res.status === 200 && !/text\/html/.test(x.res.type));
  badHtml.length === 0
    ? ok('L2', PAGES.length + ' 页都以 text/html 发出（不会被浏览器当源码打印）')
    : no('L2', badHtml.length + ' 页的 content-type 不是 text/html：' + badHtml.map(x => x.p + '=' + x.res.type).join('，'));

  
  const css = got.find(x => x.p === 'docs.css');
  /text\/css/.test(css.res.type) && css.res.bytes > 1000
    ? ok('L3', 'docs.css 是 text/css，' + css.res.bytes + ' 字节')
    : no('L3', 'docs.css 类型不对：' + css.res.type + '，' + css.res.bytes + ' 字节');

  
  const md = got.find(x => x.p === 'README.en.md');
  /text\/plain/.test(md.res.type)
    ? ok('L4', 'README.en.md 以 text/plain 显示（不是让浏览器下载）')
    : no('L4', 'README.en.md 的 content-type 是 ' + md.res.type + '（浏览器会下载而不是阅读）');

  finish();
}


if (LIVE) runLive().catch(e => { no('L0', '线上检查异常：' + e.message); finish(); });
else finish();

function finish() {
  console.log('\n── P2-5 多语言 README + 英文文档站 · 闸门 ──');
  for (const p of pass) console.log('PASS  ' + p);
  for (const f of fail) console.log('FAIL  ' + f);
  const total = pass.length + fail.length;
  console.log(`\n合计 ${total} 项：通过 ${pass.length}，失败 ${fail.length}`);
  console.log('判决：' + (fail.length === 0 && total > 0 ? 'PASS' : 'FAIL'));
  process.exit(fail.length === 0 && total > 0 ? 0 : 1);
}

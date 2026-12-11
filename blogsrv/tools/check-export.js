#!/usr/bin/env node
/**
 * P0-3 / G3 闸门：导出的 Markdown 能不能被 Hugo 直接跑起来
 * ===========================================================================
 * 这套闸门存在的理由，是踩过一次"退出码绿、产物半绿"：
 *   只写 hugo.toml 不写 layouts/ 时，`hugo` 退出码 0、static 图片 1328 张全在、
 *   sitemap.xml 也生成了，但 public/ 里**一个 .html 都没有**。
 *   拿退出码当判据就会得出"导出了，没问题"的结论 —— 那是自欺。
 *
 * 所以判据全部落在**产物文件**上，不看退出码：
 *   E1 页面数：public 里的 html 数 ≥ 导出清单里的内容条数（少一条就是丢内容）
 *   E2 正文：每篇抽样页面必须有非空 <h1> 与非空正文，不能是空壳
 *   E3 图片：正文里每个 `/uploads/...` 的 src 都必须在 public 下真有这个文件
 *   E4 自足：正文不许再出现指向线上站域名的资源 URL（图片必须自带）
 *   E5 URL 保真：至少 99% 的内容页能以 `/slug.html` 找到（迁移后旧链接不作废）
 *
 * 跑法：
 *   node tools/check-export.js --dir /opt/export-all --origin https://laolv.org
 *   node tools/check-export.js --dir ... --build      # 顺便跑一次 hugo 再查
 */
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const cp = require('node:child_process');

function arg(name, dflt) {
  const i = process.argv.indexOf('--' + name);
  if (i < 0) return dflt;
  const v = process.argv[i + 1];
  return (v && !v.startsWith('--')) ? v : true;
}
const has = (n) => process.argv.includes('--' + n);

const OUT = path.resolve(String(arg('dir', '')));
const ORIGIN = String(arg('origin', 'https://laolv.org')).replace(/\/+$/, '');
const BUILD = !!has('build');

/* ★★ 2026-12-11：不加 `--dir` 时这里原本会 OUT=cwd（= blogsrv/），
   于是闸门拿着**程序自己的** public/ 去核对导出的产物 —— 5 项全 SKIP，
   报告像"环境没准备好"，实际是**指错了对象**。
   现在先验"这真是导出产物"，不是就立刻说清怎么用，绝不静默跑空。 */
if (!arg('dir')) {
  console.error([
    '✗ 没给 --dir：这个闸门检查的是「导出产物」，不是程序目录。',
    '',
    '  先导出，再检查：',
    '    node tools/export-all.js --out ../tmp/export-all',
    '    node tools/check-export.js --dir ../tmp/export-all --build   # --build 需要本机有 hugo',
    '',
    '  ★ 不给 --dir 时它不会自己找目录 —— 曾经因此把 blogsrv/public 当成导出产物，',
    '    5 项判据全部 SKIP 却仍然打印"合计 5 项"，看上去像"环境问题"。',
  ].join('\n'));
  process.exit(2);
}
if (!fs.existsSync(OUT)) { console.error('✗ 目录不存在：' + OUT); process.exit(2); }
/* 产物自检：缺这两个之一就不是 export-all 的输出 */
{
  const must = ['hugo.toml', 'content'];
  const missing = must.filter(n => !fs.existsSync(path.join(OUT, n)));
  if (missing.length) {
    console.error('✗ ' + OUT + ' 不像导出产物（缺 ' + missing.join(' / ') + '）。'
      + '先用 node tools/export-all.js --out <目录> 导出。');
    process.exit(2);
  }
}

const pass = [], fail = [], skip = [];
const ok = (id, m) => pass.push(id + ' ' + m);
const no = (id, m) => fail.push(id + ' ' + m);
const sk = (id, m) => skip.push(id + ' ' + m);

function walk(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else out.push(p);
  }
  return out;
}

if (!fs.existsSync(OUT)) { console.error('✗ 目录不存在：' + OUT); process.exit(2); }

let codes = 0;
if (BUILD) {
  const r = cp.spawnSync('hugo', ['--quiet'], { cwd: OUT, encoding: 'utf8', timeout: 300000 });
  codes = r.status;
  if (r.status !== 0) {
    console.log('hugo 失败：' + String(r.stderr || '').slice(0, 600));
    no('E0', 'hugo 构建退出码 ' + r.status);
  } else ok('E0', 'hugo 构建完成');
}

const PUB = path.join(OUT, 'public');
if (!fs.existsSync(PUB)) { console.error('✗ 没有 public/（先 hugo 构建）'); process.exit(2); }

/* 导出清单：content.csv 的行数 = 应有多少篇 */
let listed = 0;
try {
  const csv = fs.readFileSync(path.join(OUT, 'content.csv'), 'utf8').split(/\r?\n/).filter(Boolean);
  listed = Math.max(0, csv.length - 1);
} catch (e) { /* 没清单就跳过 E1 的数量对比，但不能算通过 */ }

const pubFiles = walk(PUB);
const htmls = pubFiles.filter(f => f.endsWith('.html'));

/* ── E1 页面数 ─────────────────────────────────────────────────────────── */
if (!listed) sk('E1', 'content.csv 读不到，无法核对内容条数');
else if (htmls.length >= listed) ok('E1', 'public 里 ' + htmls.length + ' 个 html ≥ 清单 ' + listed + ' 条');
else no('E1', 'public 只有 ' + htmls.length + ' 个 html，清单有 ' + listed + ' 条 —— 丢内容了');

/* ── E2 正文 + E3 图片 + E4 自足：抽样 40 个内容页逐项核 ────────────────── */
const contentPages = htmls.filter(f => !/[\\/](tags|categories)[\\/]/.test(f) && !/[\\/]index\.html$/.test(f));
const sample = contentPages.slice(0, 40);
let emptyH1 = 0, emptyBody = 0, missingImg = 0, external = 0, totalImg = 0;
const missingList = [], externalList = [];

for (const f of sample) {
  const s = fs.readFileSync(f, 'utf8');
  const h1 = (/<h1[^>]*>([\s\S]*?)<\/h1>/i.exec(s) || [])[1] || '';
  if (!h1.replace(/<[^>]*>/g, '').trim()) emptyH1++;
  const body = (/<div class="body">([\s\S]*?)<\/div>/i.exec(s) || [])[1] || '';
  if (body.replace(/<[^>]*>/g, '').trim().length < 20) emptyBody++;

  let m;
  const re = /<img[^>]+src="([^"]+)"/gi;
  while ((m = re.exec(s))) {
    const src = m[1];
    totalImg++;
    if (src.startsWith('/uploads/')) {
      /* ★ 必须先 decodeURIComponent 再判存在（2026-12-11 踩的）：
         正文里图片名带全角符号，落盘文件名是 `•` 原字符，而 HTML 里是
         `%E2%80%A2`。浏览器请求时会自动解码，所以线上是好的；
         闸门若拿编码后的字符串直接 existsSync，就会报一批"图不存在"的假失败。
         —— 判据本身错了，比产品坏更浪费时间，所以两种写法都试。 */
      const rel = src.replace(/^\//, '');
      let dec = rel;
      try { dec = decodeURIComponent(rel); } catch (e) { /* 非法编码就按原样 */ }
      if (!fs.existsSync(path.join(PUB, rel)) && !fs.existsSync(path.join(PUB, dec))) {
        missingImg++;
        if (missingList.length < 6) missingList.push(path.basename(f) + ' → ' + src);
      }
    } else if (src.startsWith(ORIGIN)) {
      external++;
      if (externalList.length < 6) externalList.push(path.basename(f) + ' → ' + src.slice(0, 60));
    }
  }
}

if (!sample.length) sk('E2', '没有内容页可抽（html 全是列表页）');
else if (!emptyH1 && !emptyBody) ok('E2', sample.length + ' 篇抽样：标题与正文都非空');
else no('E2', '标题空 ' + emptyH1 + ' 篇、正文空 ' + emptyBody + ' 篇（抽样 ' + sample.length + '）');

if (!totalImg) sk('E3', '抽样页里没有图片，无法验证');
else if (!missingImg) ok('E3', '抽样页 ' + totalImg + ' 张图全部能在 public 下找到');
else no('E3', missingImg + ' 张图 src 指向的文件不存在：' + missingList.join('；'));

if (!totalImg) sk('E4', '同上，没有图片');
else if (!external) ok('E4', '没有图片在向线上站取图（自足）');
else no('E4', external + ' 张图仍指向 ' + ORIGIN + '：' + externalList.join('；'));

/* ── E5 URL 保真：内容清单里的 url 列必须真能命中文件 ──────────────────── */
try {
  const csv = fs.readFileSync(path.join(OUT, 'content.csv'), 'utf8').split(/\r?\n/).filter(Boolean);
  const head = csv[0].split(',');
  const ui = head.indexOf('url');
  const pi = head.indexOf('path');
  const idx = ui >= 0 ? ui : pi;
  let checked = 0, hit = 0;
  for (let i = 1; i < Math.min(csv.length, 200); i++) {
    const cols = csv[i].split(',');
    const u = (cols[idx] || '').replace(/^"|"$/g, '').trim();
    if (!u) continue;
    checked++;
    if (fs.existsSync(path.join(PUB, u.replace(/^\//, '')))) hit++;
  }
  if (!checked) sk('E5', 'content.csv 里没有 url/path 列');
  else if (hit / checked >= 0.99) ok('E5', '抽样 ' + checked + ' 条旧链接，' + hit + ' 条在 public 下按原路径命中');
  else no('E5', '旧链接只命中 ' + hit + '/' + checked + ' —— 迁移后收藏夹会大面积 404');
} catch (e) { sk('E5', 'content.csv 读不到：' + e.message); }

/* ── 汇总 ──────────────────────────────────────────────────────────────── */
console.log('\n── G3 导出闸门 ──');
for (const s of pass) console.log('  PASS  ' + s);
for (const s of skip) console.log('  SKIP  ' + s);
for (const s of fail) console.log('  FAIL  ' + s);
const total = pass.length + fail.length + skip.length;
console.log('\n合计 ' + total + ' 项：通过 ' + pass.length + '，失败 ' + fail.length + '，跳过 ' + skip.length);
if (!total || fail.length || skip.length) {
  console.log('判决：FAIL（有 FAIL / 有 SKIP / 0 项通过都不算通过）');
  process.exit(1);
}
console.log('判决：PASS');

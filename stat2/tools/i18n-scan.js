#!/usr/bin/env node
'use strict';
/**
 * i18n 扫描：从源码里提取所有需要翻译的中文文案，生成/更新语言文件
 *
 * 用法：
 *   node tools/i18n-scan.js              列出缺失的翻译（对照 locales/en.json）
 *   node tools/i18n-scan.js --extract    提取全部中文文案，输出 locales/_extracted.json
 *   node tools/i18n-scan.js --missing    只输出 en.json 里缺的条目（给翻译用）
 *   node tools/i18n-scan.js --stats      覆盖度统计
 *
 * 为什么要有这个工具：
 *   中文原文当 key 的好处是迁移成本低，坏处是「新增文案不会有任何提示」——
 *   写了 `t('新的按钮')` 但忘了加到 en.json，界面上就是中英混排，很难自己发现。
 *   这个工具把"漏翻"变成一条可以跑出来的命令，也是开源贡献者的入口。
 */

const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const LOCALE_DIR = path.join(ROOT, 'locales');
const TARGET = 'en';

// 扫描范围：只扫真正出现在界面上的目录
const DIRS = ['views', 'public', 'lib'];
// ★ 根目录的入口文件必须单独列进来。
//   踩过：DIRS 只写了三个目录，`server.js` 里的 t('...') 一条都扫不到，
//   于是 /search 页缺 5 条英文翻译、扫描器还报"100% 覆盖"——
//   假通过比没检查更危险，人会以为已经对齐了。
const EXTRA_FILES = ['server.js'];
// 排除：第三方库、测试、工具自身、语言文件
const SKIP = [/rrweb/i, /\.min\.js$/, /node_modules/, /locales\//, /i18n-scan/];

const CJK = /[\u4e00-\u9fa5]/;

function walk(dir, out) {
  for (const name of fs.readdirSync(dir)) {
    const p = path.join(dir, name);
    const rel = path.relative(ROOT, p).replace(/\\/g, '/');
    if (SKIP.some(re => re.test(rel))) continue;
    const st = fs.statSync(p);
    if (st.isDirectory()) walk(p, out);
    else if (/\.(js|html)$/.test(name)) out.push(p);
  }
  return out;
}

/**
 * 从源文件里抠出可能被展示的中文串
 *
 * 做法：先整体去掉注释，再在整个文件范围内匹配引号内容。
 *
 * 为什么不能逐行：这套代码大量用跨行模板字符串拼 HTML，
 * `\`<div>
 *    <span>浏览量</span>
 * \`` 这种逐行扫会把反引号内的内容截断，中文全漏。
 *
 * 不做 AST 解析：AST 里跨行模板字符串仍是 TemplateLiteral，
 * 但要把 quasis 拼回来才能拿到纯文本，而且 HTML 标签会混在里面。
 * 这里的目标是"提取候选文案给翻译用"，宁多收不漏，所以用正则。
 */
/**
 * 去掉注释，但**不能碰字符串里的内容**
 *
 * ★ 原来的写法是 `src.replace(/\/\*[\s\S]*?\*\//g, ...)`，它不认引号：
 *   只要字符串里出现一个裸的 `/*`（正则、URL、示例代码都会），
 *   就会当成块注释起点一路吃到下一个 `*\/`。实测把 server.js 后半段整片清空，
 *   扫出来的 key 从 588 掉回 580，而扫描器还报"100% 覆盖"——
 *   假通过最坑的地方就在这：它看起来是对的。
 *
 * 所以这里按字符走一遍状态机：引号内原样保留（含转义），
 * 只有真的在代码里出现的 // 与 /* *\/ 才抹掉（抹成空格，保留换行以便报位置）。
 * 正则字面量按"前一个非空字符像不像能接正则"来判，避免把 /['"]/ 当成字符串起点。
 */
function stripComments(src) {
  const n = src.length;
  let out = '';
  let i = 0;
  const REGEX_PREV = '(,=:[!&|?{};+-*%<>~^\n';
  while (i < n) {
    const c = src[i];
    const c2 = src[i + 1];

    // 字符串 / 模板字符串：一直走到配对的引号
    if (c === "'" || c === '"' || c === '`') {
      const q = c;
      out += c; i++;
      while (i < n) {
        if (src[i] === '\\') { out += src[i] + (src[i + 1] || ''); i += 2; continue; }
        if (src[i] === q) { out += q; i++; break; }
        out += src[i]; i++;
      }
      continue;
    }

    // 块注释
    if (c === '/' && c2 === '*') {
      const end = src.indexOf('*/', i + 2);
      const stop = end === -1 ? n : end + 2;
      out += src.slice(i, stop).replace(/[^\n]/g, ' ');
      i = stop;
      continue;
    }

    // 行注释
    if (c === '/' && c2 === '/') {
      const end = src.indexOf('\n', i);
      const stop = end === -1 ? n : end;
      out += ' '.repeat(stop - i);
      i = stop;
      continue;
    }

    // 正则字面量：跳过，免得里面的引号把状态机带偏
    if (c === '/') {
      let k = out.length - 1;
      while (k >= 0 && /\s/.test(out[k])) k--;
      const prev = k >= 0 ? out[k] : '\n';
      if (REGEX_PREV.includes(prev)) {
        out += c; i++;
        while (i < n) {
          if (src[i] === '\\') { out += src[i] + (src[i + 1] || ''); i += 2; continue; }
          if (src[i] === '\n') break;                       // 正则不跨行
          if (src[i] === '/') { out += '/'; i++; break; }
          if (src[i] === '[') {                             // 字符组里 / 不算结束
            while (i < n && src[i] !== ']') { out += src[i]; i++; }
          }
          out += src[i]; i++;
        }
        continue;
      }
    }

    out += c; i++;
  }

  // SQL 注释：模板字符串里大量 `-- 说明`，那不是界面文案
  return out.split('\n').map(line =>
    (/^\s*--/.test(line) ? line.replace(/[^\n]/g, ' ') : line)).join('\n');
}

/**
 * 判断一段文本是不是"给用户看的文案"
 *
 * 扫描器的目标是给翻译者一份准确清单，所以既要排除代码碎片，
 * 也不能把真文案误杀。这里的规则都是从实际误报里总结出来的：
 *   · SQL/代码符号（=> === function const return SELECT FROM）
 *   · 含 ${ 的花括号插值残留
 *   · 纯数字/单位组合（"1页" 这种要留，但 "px" "rgba" 不要）
 */
const CODE_HINTS = /(\$\{)|(=>)|(===)|(\bfunction\b)|(\bconst\b)|(\breturn\b)|(\bSELECT\b)|(\bFROM\b)|(\bWHERE\b)|(require\()|(\.replace\()|(style=)|(class=)/;
const PURE_UNIT = /^[\d.,:：\-–\s]*(px|em|rem|vh|vw|%|rgba?|hsl)?[\d.,:：\-–\s]*$/i;

function looksLikeCopy(txt) {
  if (!CJK.test(txt)) return false;
  if (txt.length > 300) return false;
  if (CODE_HINTS.test(txt)) return false;
  if (PURE_UNIT.test(txt)) return false;
  // 纯标点
  if (!/[\u4e00-\u9fa5]/.test(txt.replace(/[\s\p{P}]/gu, ''))) return false;
  return true;
}

function extractFromFile(file) {
  const src = stripComments(fs.readFileSync(file, 'utf8'));
  const found = new Set();

  const re = /'([^'\\]*(?:\\.[^'\\]*)*)'|"([^"\\]*(?:\\.[^"\\]*)*)"|`([^`\\]*(?:\\.[^`\\]*)*)`/g;
  let m;
  while ((m = re.exec(src))) {
    const s = m[1] !== undefined ? m[1] : (m[2] !== undefined ? m[2] : m[3]);
    if (!s || !CJK.test(s)) continue;

    for (const piece of s.split('\n')) {
      const txt = piece
        .replace(/\$\{[^}]*\}/g, ' ')
        .replace(/<[^>]*>/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
      if (looksLikeCopy(txt)) found.add(txt);
    }
  }
  return found;
}

/** 待扫描的文件清单（两个模式共用，避免两边口径跑偏） */
function scanFiles() {
  const files = [];
  for (const d of DIRS) {
    const p = path.join(ROOT, d);
    if (fs.existsSync(p)) walk(p, files);
  }
  for (const f of EXTRA_FILES) {
    const p = path.join(ROOT, f);
    if (fs.existsSync(p)) files.push(p);
  }
  return files;
}

function allKeys() {
  const files = scanFiles();
  const keys = new Map();  // key -> 出现过的文件
  for (const f of files) {
    for (const k of extractFromFile(f)) {
      const rel = path.relative(ROOT, f).replace(/\\/g, '/');
      if (!keys.has(k)) keys.set(k, new Set());
      keys.get(k).add(rel);
    }
  }
  return keys;
}

function loadTarget() {
  const f = path.join(LOCALE_DIR, TARGET + '.json');
  if (!fs.existsSync(f)) return {};
  try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch (e) {
    console.error('语言文件解析失败：', e.message);
    return {};
  }
}


const args = process.argv.slice(2);
const keys = allKeys();
const tr = loadTarget();

/**
 * --keys：只提取真正被 t('...') / T('...') 包住的 key
 *
 * 和默认模式的区别：默认模式是"猜哪些中文会被展示"（给翻译者做清单），
 * 这个模式是"代码里确实在调用翻译的 key"（给语言文件对齐用）。
 * 两者用途不同：前者宁多不漏，后者必须精确 —— 多一个 key 不影响运行，
 * 但少一个就意味着界面上那一处永远是中文。
 */
function usedKeys() {
  const files = scanFiles();
  const out = new Map();
  // 匹配 t('...') / T('...') / __('...')（单数 key）
  // ★ 前面允许 `i18n.` 这种限定写法：`i18n.t('x')` 和裸 `t('x')` 是同一次调用，
  //   原来的 `[^\w.$]` 把点号排除了，于是 server.js 里带前缀的那些一条都扫不到。
  const reOne = /(?:^|[^\w.$]|i18n\.)(?:t|T|__)\(\s*'([^'\\]*(?:\\.[^'\\]*)*)'/g;
  // tn('单数','复数',n) 的两个文案都是界面上会出现的，两个都要有译文。
  // ★ 只扫第一个参数的话，复数那条永远没人管 —— 英文界面在 n>1 时凭空冒出中文。
  const reTwo = /(?:^|[^\w.$]|i18n\.)tn\(\s*'([^'\\]*(?:\\.[^'\\]*)*)'\s*,\s*'([^'\\]*(?:\\.[^'\\]*)*)'/g;
  for (const f of files) {
    const src = stripComments(fs.readFileSync(f, 'utf8'));
    const rel = path.relative(ROOT, f).replace(/\\/g, '/');
    for (const re of [reOne, reTwo]) {
      re.lastIndex = 0;
      let m;
      while ((m = re.exec(src))) {
        for (const k of m.slice(1)) {
          if (!k || !CJK.test(k)) continue;
          if (!out.has(k)) out.set(k, new Set());
          out.get(k).add(rel);
        }
      }
    }
  }
  return out;
}

/**
 * --keys-json：把"代码里真正在调用的 key"整份吐成 JSON 数组
 *
 * 给测试用：只有拿到清单，才能反向验证扫描器本身有没有偷懒
 * （比如漏扫 server.js、或只收 tn() 的第一个参数）。
 */
if (args.includes('--keys-json')) {
  console.log(JSON.stringify([...usedKeys().keys()]));
  process.exit(0);
}

if (args.includes('--keys')) {
  const used = usedKeys();
  const missing = [];
  for (const [k, files] of used) {
    if (!Object.prototype.hasOwnProperty.call(tr, k)) missing.push({ key: k, files: [...files] });
  }
  const pct = used.size ? ((used.size - missing.length) / used.size * 100).toFixed(1) : '0';
  console.log(`代码里调用 t() 的 key：${used.size} 条`);
  console.log(`已有 ${TARGET} 翻译：${used.size - missing.length} 条（${pct}%）`);
  console.log(`缺：${missing.length} 条`);
  if (missing.length) {
    console.log('');
    for (const m of missing.sort((a, b) => a.key.localeCompare(b.key))) {
      console.log(`  ${JSON.stringify(m.key)}`);
    }
  }
  process.exit(0);
}


const missing = [];
for (const [k, files] of keys) {
  if (!Object.prototype.hasOwnProperty.call(tr, k)) missing.push({ key: k, files: [...files] });
}

if (args.includes('--extract')) {
  fs.mkdirSync(LOCALE_DIR, { recursive: true });
  const out = {};
  for (const k of [...keys.keys()].sort()) out[k] = tr[k] || '';
  const f = path.join(LOCALE_DIR, '_extracted.json');
  fs.writeFileSync(f, JSON.stringify(out, null, 2) + '\n', 'utf8');
  console.log(`已提取 ${keys.size} 条中文文案 → locales/_extracted.json`);
  console.log(`其中 ${keys.size - missing.length} 条已有英文翻译`);
  process.exit(0);
}

if (args.includes('--missing')) {
  const out = {};
  for (const m of missing.sort((a, b) => a.key.localeCompare(b.key))) out[m.key] = '';
  const f = path.join(LOCALE_DIR, '_missing.json');
  fs.writeFileSync(f, JSON.stringify(out, null, 2) + '\n', 'utf8');
  console.log(`缺 ${missing.length} 条 → locales/_missing.json`);
  process.exit(0);
}

if (args.includes('--stats')) {
  const pct = keys.size ? ((keys.size - missing.length) / keys.size * 100).toFixed(1) : '0';
  console.log(`源码中文文案：${keys.size} 条`);
  console.log(`${TARGET} 已翻译：${keys.size - missing.length} 条（${pct}%）`);
  console.log(`缺翻译：${missing.length} 条`);
  // 按文件统计缺口，方便分工
  const byFile = new Map();
  for (const m of missing) for (const f of m.files) byFile.set(f, (byFile.get(f) || 0) + 1);
  if (byFile.size) {
    console.log('\n按文件：');
    for (const [f, n] of [...byFile].sort((a, b) => b[1] - a[1])) {
      console.log(`  ${String(n).padStart(4)}  ${f}`);
    }
  }
  process.exit(0);
}

// 默认：列出缺失
if (!missing.length) {
  console.log(`✓ 全部 ${keys.size} 条已有 ${TARGET} 翻译`);
} else {
  console.log(`缺 ${missing.length} / ${keys.size} 条 ${TARGET} 翻译：\n`);
  for (const m of missing.slice(0, 200)) console.log(`  ${m.key}`);
  if (missing.length > 200) console.log(`  ... 还有 ${missing.length - 200} 条`);
  console.log('\n提示：node tools/i18n-scan.js --missing  导出成 JSON 后填翻译');
}

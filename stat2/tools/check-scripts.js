'use strict';
/**
 * 内联脚本语法检查 —— 把每个页面渲染出的 <script> 逐块编译一遍
 *
 * ★ 为什么需要（2026-11-23 踩了两次）
 *   后台大量内联 `onclick="MS.xxx()"` 和 <script> 块，都是**服务端拼出来的字符串**。
 *   这里写错一个引号，Node 侧完全不报错（它就是一段文本），浏览器才会抛
 *   "Unexpected string" —— 而那个时候已经在用户面前了。
 *
 *   实际踩到的两次：
 *   ① `\'` 写在内联 JS 字符串里，被 Node 模板字符串吃掉一层 → 浏览器收到 `('' + id + '')`
 *   ② 注释里写了反引号 → 直接截断模板字符串（这个 Node 侧会报，但报的位置离现场很远）
 *
 *   这个脚本用 vm.Script 逐块编译，语法错立刻点名到页面与块序号。
 *
 * 用法: node tools/check-scripts.js
 */
const vm = require('vm');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const DB = path.join(ROOT, 'data', '_chkscript.db');
for (const f of [DB, DB + '-wal', DB + '-shm']) { try { fs.rmSync(f, { force: true }); } catch (e) {} }
process.env.DB_FILE = DB;
process.env.REPORT_OFFLOAD = '0';

const dbm = require(path.join(ROOT, 'lib', 'db'));
const db = dbm.openDb(DB);
require(path.join(ROOT, 'lib', 'platform-ops')).init(db);

const L = require(path.join(ROOT, 'views', 'layout'));
const H = require(path.join(ROOT, 'views', 'home'));
const P = require(path.join(ROOT, 'views', 'platform'));
// ★ 2026-11-23：views/auth.js 与 views/account.js 已删除（登录/用户中心统一到 laolv.org）。
//   这两个页面不再由统计渲染，也就不需要在这里检查它们的内联脚本。

// 每种"页面形态"各渲染一次，覆盖所有内联脚本
const pages = [];
const ctxBase = {
  user: { email: 'check@example.com', display: 'Checker' },
  sites: [{ id: 'aaaaaaaa', name: '检查站', domain: 'check.example.com' }],
  site: { id: 'aaaaaaaa', name: '检查站', domain: 'check.example.com', base_url: 'http://check.example.com' },
  active: 'overview', range: 'today', isShare: false, hasData: true,
  build: 'chk', locale: 'zh-CN', search: '', content: '<div>stub</div>',
  isAdmin: true,
};

pages.push(['后台（含公告条）', L.layout(ctxBase)]);
pages.push(['后台（只读分享）', L.layout({ ...ctxBase, user: null, isShare: true, isAdmin: false })]);
pages.push(['首页', H.layoutHome(db, { inlineStyle: '', user: '' })]);
pages.push(['首页（已登录）', H.layoutHome(db, { inlineStyle: '', user: 'Checker' })]);
pages.push(['法务页', H.legalPage('terms', { inlineStyle: '' })]);
// 页签跟 views/platform.js 的 TABS 走（默认页是 users）
for (const sub of ['users', 'sites', 'audit', 'settings']) {
  pages.push([`平台-${sub}`, P.render(sub, P.buildData(db, sub), {
    ...ctxBase, content: P.content(sub, db, {}), active: 'platform',
  })]);
}

let bad = 0, blocks = 0;
for (const [name, html] of pages) {
  const scripts = [...String(html).matchAll(/<script>([\s\S]*?)<\/script>/g)].map(m => m[1]);
  for (const [i, src] of scripts.entries()) {
    blocks++;
    try {
      new vm.Script(src);
    } catch (e) {
      bad++;
      // 定位到出错那行的原文，别只给一句 message
      const line = Number((/check-scripts\.js:(\d+)/.exec(e.stack) || [])[1] || 0)
        || Number((/:(\d+)/.exec(e.stack) || [])[1] || 0);
      const near = src.split('\n').slice(Math.max(0, line - 2), line + 1).join(' ⏎ ');
      console.log(`  ✗ ${name} 第 ${i + 1} 块：${e.message}`);
      if (near) console.log(`      …${near.slice(0, 220)}`);
    }
  }
  console.log(`  ${bad ? '·' : '✓'} ${name.padEnd(14)} ${scripts.length} 个脚本块`);
}

// 内联事件属性也查一遍：onclick/onsubmit 里的代码必须是合法表达式
// （这类错误浏览器只在点下去时报，平时完全静默）
let attrBad = 0;
for (const [name, html] of pages) {
  for (const m of String(html).matchAll(/\son(?:click|submit|change|input)="([^"]*)"/g)) {
    const code = m[1].replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>').replace(/&amp;/g, '&');
    if (!code.trim()) continue;
    try {
      // return 语句在属性里合法，包成函数体再编译
      new vm.Script('(function(event){' + code + '})');
    } catch (e) {
      attrBad++; bad++;
      console.log(`  ✗ ${name} 属性写法错误：${e.message}\n      ${code.slice(0, 160)}`);
    }
  }
}

console.log(`\n共 ${blocks} 个脚本块、${attrBad} 处属性错误`);
console.log(bad ? `✗ ${bad} 个问题` : '✓ 所有内联脚本与事件属性语法正确');
try { fs.rmSync(DB, { force: true }); } catch (e) {}
process.exit(bad ? 1 : 0);

'use strict';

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
      
      const line = Number((/check-scripts\.js:(\d+)/.exec(e.stack) || [])[1] || 0)
        || Number((/:(\d+)/.exec(e.stack) || [])[1] || 0);
      const near = src.split('\n').slice(Math.max(0, line - 2), line + 1).join(' ⏎ ');
      console.log(`  ✗ ${name} 第 ${i + 1} 块：${e.message}`);
      if (near) console.log(`      …${near.slice(0, 220)}`);
    }
  }
  console.log(`  ${bad ? '·' : '✓'} ${name.padEnd(14)} ${scripts.length} 个脚本块`);
}



let attrBad = 0;
for (const [name, html] of pages) {
  for (const m of String(html).matchAll(/\son(?:click|submit|change|input)="([^"]*)"/g)) {
    const code = m[1].replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>').replace(/&amp;/g, '&');
    if (!code.trim()) continue;
    try {
      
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

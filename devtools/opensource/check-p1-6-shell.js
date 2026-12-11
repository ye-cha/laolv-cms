#!/usr/bin/env node

'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawnSync } = require('node:child_process');

const ROOT = path.resolve(__dirname, '..', '..');
const SHARED = path.join(ROOT, 'shared');
const TARGETS = ['blogsrv', 'bbssrv', 'stat2', 'codesrv', 'dirsrv'];
const GENERATED = ['shell.js', 'skins.js', 'theme.js'];

const pass = [], fail = [];
const ok = (id, m) => { pass.push(id + ' ' + m); };
const no = (id, m) => { fail.push(id + ' ' + m); };

const sha12 = s => crypto.createHash('sha256').update(s).digest('hex').slice(0, 12);


{
  const r = spawnSync(process.execPath, [path.join(SHARED, 'gen-shell.js'), '--check'],
    { encoding: 'utf8', cwd: ROOT });
  const out = String(r.stdout || '') + String(r.stderr || '');
  if (r.status === 0) ok('T1', 'gen-shell --check 通过：' + (out.trim().split('\n').pop() || '一致'));
  else no('T1', '外壳已漂移：' + out.trim().split('\n').filter(l => /✗|未同步/.test(l)).slice(0, 3).join(' / '));
}


{
  const bad = [];
  const checked = [];
  for (const f of GENERATED) {
    const srcPath = path.join(SHARED, f);
    if (!fs.existsSync(srcPath)) continue;
    const src = fs.readFileSync(srcPath, 'utf8');
    const want = sha12(src);
    for (const site of TARGETS) {
      const dest = path.join(ROOT, site, 'lib', f);
      if (!fs.existsSync(dest)) { bad.push(`${site}/lib/${f} 不存在`); continue; }
      const cur = fs.readFileSync(dest, 'utf8');
      const m = /^\/\* AUTO-GENERATED from shared\/[^ ]+ \(([0-9a-f]+)\)/.exec(cur);
      if (!m) { bad.push(`${site}/lib/${f} 缺 AUTO-GENERATED 头`); continue; }
      if (m[1] !== want) { bad.push(`${site}/lib/${f} 头部 hash ${m[1]} ≠ 源 ${want}`); continue; }
      const body = cur.slice(cur.indexOf('\n') + 1);
      if (body !== src) { bad.push(`${site}/lib/${f} 正文与源不一致`); continue; }
      checked.push(`${site}/${f}`);
    }
  }
  if (!bad.length && checked.length >= TARGETS.length * 3) {
    ok('T2', `${checked.length} 份产物的头部 hash 全部等于源文件 sha256 前 12 位`);
    ok('T3', `${checked.length} 份产物正文与 shared 逐字节相同（改 shared 不重生成必红）`);
  } else {
    if (bad.length) { no('T2', '同源校验失败：' + bad.slice(0, 3).join('；')); no('T3', '同上'); }
    else no('T2', `只查到 ${checked.length} 份产物（应 ≥ ${TARGETS.length * 3}）`);
  }
}


{
  
  const THEME_HEAD_OK = /^blogsrv[/\\]lib[/\\](corp-views|corp-theme|kangri-pages|kangri-forum|kangri-forum-bbs|kangri-local)\.js$/;

  const bad = [];
  const themeHeads = [];
  for (const site of TARGETS) {
    const dirs = ['lib', 'views', '.'].map(d => path.join(ROOT, site, d)).filter(d => fs.existsSync(d));
    for (const dir of dirs) {
      for (const f of fs.readdirSync(dir)) {
        if (!f.endsWith('.js')) continue;
        if (f === 'shell.js') continue;                    
        const p = path.join(dir, f);
        let s = '';
        try { s = fs.readFileSync(p, 'utf8'); } catch (e) { continue; }
        
        if (!/`[^`]*<header\s+class="[^"]*(site|ms|bb|hd)[^"]*"[^`]*<nav/i.test(s)) continue;
        const rel = path.relative(ROOT, p);
        if (THEME_HEAD_OK.test(rel)) { themeHeads.push({ rel, s }); continue; }
        bad.push(rel);
      }
    }
  }
  if (!bad.length) {
    ok('T4', '通用前台（博客/统计/论坛）只有 shared/shell.js 一套页头'
      + (themeHeads.length ? `；主题自带页头 ${themeHeads.length} 处（企业站/独立站，设计如此）` : ''));
  } else {
    no('T4', '通用前台上出现了第二套页头：' + bad.slice(0, 3).join('、'));
  }

  
  if (themeHeads.length) {
    const noTokens = themeHeads.filter(x => !/var\(--/.test(x.s)).map(x => x.rel);
    if (!noTokens.length) {
      ok('T4b', `主题自带页头都走 var(--…) 共用变量（${themeHeads.map(x => path.basename(x.rel)).join('、')}）`);
    } else {
      no('T4b', '这些主题页头写死颜色、没用共用变量：' + noTokens.join('、'));
    }
  }
}


{
  const bad = [];
  const using = [];
  for (const site of TARGETS) {
    for (const d of ['lib', 'views', '.']) {
      const dir = path.join(ROOT, site, d);
      if (!fs.existsSync(dir)) continue;
      for (const f of fs.readdirSync(dir)) {
        if (!f.endsWith('.js')) continue;
        const p = path.join(dir, f);
        let s = '';
        try { s = fs.readFileSync(p, 'utf8'); } catch (e) { continue; }
        if (/require\((['"])\.\.\/shared\/shell\1\)/.test(s) || /require\((['"])[^'"]*\/shared\/shell\1\)/.test(s)) {
          bad.push(path.relative(ROOT, p));
        }
        if (/require\((['"])\.\/shell\1\)/.test(s) || /require\((['"])\.\.\/lib\/shell\1\)/.test(s)) {
          using.push(path.relative(ROOT, p));
        }
      }
    }
  }
  if (!bad.length && using.length >= TARGETS.length) {
    ok('T5', `入口唯一：${using.length} 处都是各程序自己的 ./shell，没有一处直接 require shared`);
  } else {
    if (bad.length) no('T5', '有文件跨过本地 shell 直接引 shared：' + bad.slice(0, 3).join('、'));
    else no('T5', `只有 ${using.length} 处用到 shell（应 ≥ ${TARGETS.length}）`);
  }
}


{
  const target = path.join(ROOT, 'bbssrv', 'lib', 'shell.js');
  const orig = fs.readFileSync(target, 'utf8');
  let redOk = false, greenOk = false;
  try {
    fs.writeFileSync(target, orig + '\n// 闸门自验：这一行是故意加的，跑完会删掉\n');
    const r1 = spawnSync(process.execPath, [path.join(SHARED, 'gen-shell.js'), '--check'],
      { encoding: 'utf8', cwd: ROOT });
    redOk = r1.status !== 0;
  } finally {
    fs.writeFileSync(target, orig);
  }
  const r2 = spawnSync(process.execPath, [path.join(SHARED, 'gen-shell.js'), '--check'],
    { encoding: 'utf8', cwd: ROOT });
  greenOk = r2.status === 0;
  if (redOk && greenOk) {
    ok('T6', '闸门自验通过：手改产物立刻变红，改回来立刻变绿（不是一条永远绿的闸门）');
  } else {
    no('T6', `自验失败：手改后变红=${redOk}，改回后变绿=${greenOk}`);
  }
}


console.log('── P1-6 页头页脚唯一出口（shared/shell.js）──');
for (const m of pass) console.log('  PASS ' + m);
for (const m of fail) console.log('  FAIL ' + m);
const total = pass.length + fail.length;
console.log(`合计 ${total} 项：通过 ${pass.length}，失败 ${fail.length}`);
console.log('判决：' + (fail.length === 0 && total > 0 ? 'PASS' : 'FAIL'));
process.exit(fail.length === 0 && total > 0 ? 0 : 1);

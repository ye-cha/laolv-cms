#!/usr/bin/env node
/**
 * P1-5 / G-P1-5 闸门：导航统一到 nav_items + 后台可视化编辑
 * ===========================================================================
 * 文档 §7.2 P1-5：「导航数据统一到 `nav_items`，后台可视化编辑」，
 * 理由写得很直白：「客户能自己改导航，不用改代码」。
 *
 * ★★ 这一项的风险跟收藏不同：导航是**全站每个页面上都有的东西**。
 *    一处 href 写错，全站每一页都有个死链；一个 `javascript:` 漏进来，
 *    全站每一页都有个 XSS 入口。所以判据必须盯**校验**，不只是"存进去了"。
 *
 * 判据：
 *   T1 首次 seed 灌主题默认；二次 seed 不重复灌（升级不会把客户改过的导航盖掉）
 *   T2 整组保存后顺序就是前台顺序（从左到右 = 数组顺序）
 *   T3 非法 href 一律拒：`javascript:`、`//evil.com`、站内写法带域名、没写开头的 `product`
 *   T4 空名字的项被跳过（不许在前台出现一个点不动的空按钮）
 *   T5 隐藏（on=0）的项：库里还在（后台能改回来），但 navFor 不给前台
 *   T6 外链必须显式勾选才允许 http(s)://；没勾选时 http(s) 也算非法
 *   T7 删除 / 上移下移真的改变顺序
 *   T8 后台页 navTab 真渲染（服务端直出条目与表单，不靠 JS）
 *   T9 库里一条导航都没有时 navFor 返回 null（老站升级不许突然空导航）
 */
'use strict';

const path = require('node:path');
const fs = require('node:fs');

const ROOT = path.join(__dirname, '..');
const TMP = path.join(ROOT, 'data', '_p15.db');
for (const f of [TMP, TMP + '-wal', TMP + '-shm']) { try { fs.rmSync(f, { force: true }); } catch (e) {} }
process.env.CONTENT_DB = TMP;

const { DatabaseSync } = require('node:sqlite');
const schema = fs.readFileSync(path.join(ROOT, 'db', 'schema.sql'), 'utf8');
const raw = new DatabaseSync(TMP);
raw.exec(schema);
/* 后台页要读 corp 的 options，先给几条最小配置 */
const insOpt = raw.prepare('INSERT OR IGNORE INTO options (name,value,autoload,updated_at) VALUES (?,?,1,?)');
for (const [k, v] of [['site.name', '测试企业站'], ['corp.theme', 'tea']]) insOpt.run(k, v, '2026-12-11 10:00:00');
raw.close();

const NAV = require(path.join(ROOT, 'lib', 'nav'));

const pass = [], fail = [];
const ok = (id, m) => { pass.push(id + ' ' + m); };
const no = (id, m) => { fail.push(id + ' ' + m); };

/* ══ T9 空库时 navFor 返回 null（先测，因为 T1 会灌数据）═════════════════ */
{
  const r = NAV.navFor('corp:main');
  if (r === null) ok('T9', '库里没有导航时 navFor 返回 null（调用方走主题默认，老站不会突然空导航）');
  else no('T9', `空库时 navFor 应返回 null，实际返回 ${r && r.length} 项`);
}

/* ══ T1 seed 幂等 ════════════════════════════════════════════════════════ */
{
  const r1 = NAV.seedFromDefault({ product: '茶品' });
  const n1 = NAV.list('corp:main').length;
  const r2 = NAV.seedFromDefault({ product: '茶品' });
  const n2 = NAV.list('corp:main').length;
  if (r1.ok && n1 === 6 && r2.ok && n2 === 6) {
    ok('T1', `首次灌入 6 项；二次 seed 不重复（仍是 ${n2} 项，「${r2.note || ''}」）`);
  } else {
    no('T1', `seed 幂等不对：第一次 ${n1} 项，第二次 ${n2} 项（应都是 6）`);
  }
}

/* ══ T3/T6 href 校验（安全关键，先做）═══════════════════════════════════ */
{
  const bad = [
    ['javascript:alert(1)', false, 'javascript: 伪协议'],
    ['data:text/html,<script>', false, 'data: 伪协议'],
    ['//evil.com/x', false, '协议相对（//）会被当成外链'],
    ['/x/../etc', false, '未在白名单的站内路径'],
    ['product', false, '没写开头的简写（会变 404）'],
    ['https://evil.com', false, '站内模式写了完整 URL'],
    ['', false, '空链接'],
  ];
  const badMiss = bad.filter(([h, ext]) => NAV.checkHref(h, ext).ok);
  /* ★ 这一条必须用 data:/javascript: 试，因为它们是"看起来像链接"的注入入口 */
  const extOk = NAV.checkHref('https://example.com/x', true).ok;
  const extNoFlag = NAV.checkHref('https://example.com/x', false).ok;
  if (!badMiss.length && extOk && !extNoFlag) {
    ok('T3', `${bad.length} 种非法链接全部拒（含 javascript:/data:/协议相对/简写）`);
    ok('T6', '外链必须显式勾选：勾了放行，没勾的 http(s) 也拒');
  } else {
    if (badMiss.length) no('T3', '这些本应被拒却放行了：' + badMiss.map(x => x[2]).join('、'));
    if (!extOk) no('T6', '外链勾选后仍被拒 —— 客户永远加不了外链');
    if (extNoFlag) no('T6', '没勾选外链却放行了 http(s) —— 站内导航可以指向任何站');
  }
}

/* ══ T2 顺序 + T4 空名字 + T5 隐藏 ══════════════════════════════════════ */
{
  const r = NAV.saveAll('corp:main', [
    { k: 'a', label: '茶品', href: '/product/', on: 1 },
    { k: 'b', label: '', href: '/case/', on: 1 },          // 空名字 → 应被跳过
    { k: 'c', label: '关于', href: '/#about', on: 1 },
    { k: 'd', label: '隐藏项', href: '/job/', on: 0 },      // 隐藏 → 进库但不给前台
    { k: 'e', label: '外链', href: 'https://example.com', external: true, on: 1 },
  ]);
  const all = NAV.list('corp:main');
  const labels = all.map(x => x.label);
  const seqOk = labels.join(',') === '茶品,关于,隐藏项,外链';
  if (r.ok && seqOk) ok('T2', `保存顺序即前台顺序：${labels.join(' → ')}`);
  else no('T2', `顺序不对：${labels.join(',')}（应 茶品,关于,隐藏项,外链）`);

  if (!labels.includes('')) ok('T4', '空名字的项被跳过（前台不会出现点不动的空按钮）');
  else no('T4', '空名字的项进了库');

  const front = NAV.navFor('corp:main') || [];
  const frontLabels = front.map(x => x.label);
  const hiddenInDb = all.some(x => x.label === '隐藏项');
  const hiddenInFront = frontLabels.includes('隐藏项');
  const extFlag = (all.find(x => x.label === '外链') || {}).external;
  if (hiddenInDb && !hiddenInFront && Number(extFlag) === 1) {
    ok('T5', `隐藏项库里还在、前台不出现（前台 ${frontLabels.length} 项：${frontLabels.join('、')}）；外链标记 external=1`);
  } else {
    no('T5', `隐藏/外链不对：库里在=${hiddenInDb} 前台出现=${hiddenInFront} external=${extFlag}`);
  }
}

/* ══ T7 删除与上下移动 ══════════════════════════════════════════════════ */
{
  const all = NAV.list('corp:main');
  const target = all.find(x => x.label === '关于');
  const up = NAV.move('corp:main', target.id, 'up');
  const after = NAV.list('corp:main').map(x => x.label).join(',');
  const del = all.find(x => x.label === '隐藏项');
  NAV.remove('corp:main', del.id);
  const afterDel = NAV.list('corp:main').map(x => x.label).join(',');
  if (up.ok && after.startsWith('关于,') && !afterDel.includes('隐藏项')) {
    ok('T7', `上下移动生效（${after}），删除也生效（${afterDel}）`);
  } else {
    no('T7', `移动/删除不对：移动后 ${after}，删除后 ${afterDel}`);
  }
}

/* ══ T8 后台页真渲染 ════════════════════════════════════════════════════ */
{
  let html = '';
  try {
    const A = require(path.join(ROOT, 'lib', 'admin-corp'));
    /* admin-corp 的导出是 { page, PAGES }：页签在 PAGES 数组里，`key: 'nav'` 那条。 */
    const tab = (A.PAGES || []).find(t => t.key === 'nav');
    if (tab && typeof tab.render === 'function') {
      html = String(tab.render({ url: new URL('http://x/admin/corp/nav'), lang: 'zh',
        me: { id: 11, email: 'a@t.test', display: 'a' } }) || '');
    }
  } catch (e) { html = ''; }
  const hasRows = /茶品|关于/.test(html);
  const hasForm = /<form[^>]+action="\/admin\/corp\/do"/.test(html);
  const serverRendered = html.length > 500;
  if (hasRows && hasForm && serverRendered) {
    ok('T8', `后台导航页服务端直出 ${html.length}B，含条目与表单（不是空壳）`);
  } else {
    no('T8', `后台页不像真的：有条目=${hasRows} 有表单=${hasForm} 体量=${html.length}B`);
  }
}

/* ══ 汇总 ═══════════════════════════════════════════════════════════════ */
console.log('── P1-5 导航统一到 nav_items ──');
for (const m of pass) console.log('  PASS ' + m);
for (const m of fail) console.log('  FAIL ' + m);
const total = pass.length + fail.length;
console.log(`合计 ${total} 项：通过 ${pass.length}，失败 ${fail.length}`);
console.log('判决：' + (fail.length === 0 && total > 0 ? 'PASS' : 'FAIL'));
for (const f of [TMP, TMP + '-wal', TMP + '-shm']) { try { fs.rmSync(f, { force: true }); } catch (e) {} }
process.exit(fail.length === 0 && total > 0 ? 0 : 1);

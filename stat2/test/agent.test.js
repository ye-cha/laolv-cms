'use strict';
// agent 生成器契约：功能裁剪 / 语法合法 / 体积 / 绝对路径 / 无宿主副作用
const assert = require('assert');
const zlib = require('zlib');
const vm = require('vm');
const { buildAgent, parseFeatures } = require('../lib/agent');

const OUT = [];
const ok = m => OUT.push('  ✔ ' + m);
const EP = 'https://stat.laolv.org/collect';

function mk(features, extra = {}) {
  return buildAgent({ site: 'eb92d72f', endpoint: EP, features, recordRate: 0, enabled: 1, ver: '1', ...extra });
}

// ── 1. 基础版：只有 pv/leave ──
{
  const { code } = mk([]);
  assert.ok(!code.includes("addEventListener('click'"), '未开功能不应挂 click 监听');
  // 允许「读」W.__ms（用来识别站点传的登录用户ID），但不许「创建」
  assert.ok(!/W\.__ms\s*=/.test(code), '未开 ev 不应创建全局命名空间');
  assert.ok(!/window\.__ms\s*=/.test(code), '未开 ev 不应创建全局命名空间');
  assert.ok(!code.includes('rrweb'), '未开 rec 不应含录屏代码');
  assert.ok(!code.includes("addEventListener('scroll'"), '未开 depth 不应挂滚动监听');
  assert.ok(code.includes(EP), '上报地址必须是绝对 URL');
  assert.ok(!/sendBeacon\('\/collect'/.test(code), '不许出现相对路径上报');
  vm.compileFunction(code); // 语法必须合法
  ok(`基础版: ${code.length}B / gzip ${zlib.gzipSync(code, { level: 9 }).length}B, 无 click/滚动/录屏代码`);
}

// ── 2. 开功能才出现对应代码 ──
{
  const depth = mk(['depth']).code;
  assert.ok(depth.includes("addEventListener('scroll'"), 'depth 应挂滚动监听');
  assert.ok(depth.includes('sm:sm|0'), 'leave 应带阅读深度');

  const heat = mk(['heat']).code;
  assert.ok(heat.includes("addEventListener('click'"), 'heat 应挂 click');
  assert.ok(heat.includes("send('click'"), 'heat 应上报坐标');
  assert.ok(!/W\.__ms\s*=/.test(heat), 'heat 不创建全局命名空间');

  const ev = mk(['ev']).code;
  assert.ok(/W\.__ms\s*=/.test(ev), 'ev 应创建命名空间');
  assert.ok(ev.includes("send('ev'"), 'ev 应上报事件');

  const all = mk(['ev', 'heat', 'depth']).code;
  vm.compileFunction(all);
  ok(`功能裁剪: depth=${depth.length}B / heat=${heat.length}B / ev=${ev.length}B / 三者=${all.length}B（各自只含该功能代码）`);
}

// ── 3. 体积上限 ──
{
  const { code } = mk(['ev', 'heat', 'depth']);
  const gz = zlib.gzipSync(code, { level: 9 }).length;
  assert.ok(code.length <= 4096, `agent ${code.length}B 超 4KB 上限`);
  assert.ok(gz <= 2048, `agent gzip ${gz}B 超 2KB 上限`);
  ok(`体积: 全功能 ${code.length}B / gzip ${gz}B（上限 4096 / 2048）`);
}

// ── 4. enabled=0 只返回空壳 ──
{
  const { code } = mk(['ev', 'heat', 'depth', 'rec'], { enabled: 0 });
  assert.ok(code.includes('disabled'), '应返回空壳');
  assert.ok(!code.includes('sendBeacon'), '空壳不许含采集逻辑');
  assert.ok(code.length < 30, `空壳应极小, 实际 ${code.length}B`);
  ok(`enabled=0: 空壳 ${code.length}B, 不含任何采集逻辑`);
}

// ── 5. 安全：不写 cookie、不插可见 DOM、只写一个 localStorage 键 ──
{
  const { code } = mk(['ev', 'heat', 'depth']);
  assert.ok(!/document\.cookie/.test(code), '不许写 cookie');
  assert.ok(!/innerHTML|insertAdjacentHTML/.test(code), '不许插 DOM');
  assert.ok(!/XMLHttpRequest/.test(code), '不许劫持 XHR');
  // 只检查「写入」的键名：setItem 的第一个参数 / localStorage.xxx = / localStorage['xxx'] =
  const written = new Set();
  for (const m of code.matchAll(/localStorage\.setItem\(\s*['"]([^'"]+)['"]/g)) written.add(m[1]);
  for (const m of code.matchAll(/localStorage\.(\w+)\s*=/g)) written.add(m[1]);
  for (const m of code.matchAll(/localStorage\[\s*['"]([^'"]+)['"]\s*\]\s*=/g)) written.add(m[1]);
  assert.deepStrictEqual([...written], ['_msid'], `只许写 _msid 一个键, 实际写了 ${[...written]}`);
  // 读是允许的（要判断老访客是不是同一台设备）
  assert.ok(/localStorage\.getItem|localStorage\._msid/.test(code), '应读取已存的访客ID');
  ok('安全: 不写 cookie / 不插 DOM / 不劫持 XHR / 只写 localStorage._msid');
}

// ── 6. 全部行为包在 try/catch 内 ──
{
  const { code } = mk(['ev', 'heat', 'depth']);
  assert.ok(code.startsWith('(function(){try{'), '顶层必须包 try');
  assert.ok(code.trim().endsWith('}catch(e){}})();'), '顶层必须闭合 try/catch');
  // 每个可能抛错的语句块都要有 catch
  const opens = (code.match(/\btry\{/g) || []).length;
  const catches = (code.match(/\}catch\(/g) || []).length;
  assert.ok(opens === catches, `try(${opens}) 与 catch(${catches}) 数量必须相等`);
  ok(`异常隔离: 顶层 try/catch 包裹, 内部 ${opens} 个 try 全部配对（出错静默）`);
}

// ── 7. 配置解析 ──
{
  assert.deepStrictEqual(parseFeatures('ev,heat'), ['ev', 'heat']);
  assert.deepStrictEqual(parseFeatures(' ev , ,heat , ev '), ['ev', 'heat'], '应去空去重');
  assert.deepStrictEqual(parseFeatures('ev,evil,xss'), ['ev'], '未知功能必须丢弃');
  assert.deepStrictEqual(parseFeatures(''), []);
  ok('配置解析: 去空/去重/未知项丢弃');
}

// ── 8. site 注入安全（站点 ID 不能破坏 JS 结构） ──
{
  const evil = mk([], { site: 'x");alert(1);//' }).code;
  vm.compileFunction(evil); // JSON.stringify 转义后仍须语法合法
  assert.ok(!evil.includes('alert(1)') || evil.includes('\\"'), 'site 必须被安全转义');
  ok('注入安全: 恶意 site 值经 JSON.stringify 转义后语法合法');
}

console.log(OUT.join('\n'));
console.log(`\n全部通过: 8 组 agent 契约断言`);

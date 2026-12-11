'use strict';


const assert = require('assert');
const path = require('path');
const fs = require('fs');
const { execFileSync } = require('child_process');

const i18n = require('../lib/i18n');
const H = require('../views/html');

const OUT = [];
const ok = m => OUT.push('  ✔ ' + m);

const ROOT = path.join(__dirname, '..');
const SCAN = fs.existsSync(path.join(ROOT, 'tools', 'i18n-scan.js'))
  ? path.join(ROOT, 'tools', 'i18n-scan.js')
  : path.join(ROOT, '..', 'devtools', 'stat2', 'i18n-scan.js');


{
  
  let out = '';
  try {
    out = execFileSync(process.execPath, [SCAN, '--keys', '--root', ROOT],
      { encoding: 'utf8' });
  } catch (e) {
    out = String(e.stdout || '');
  }
  const m = /缺：(\d+) 条/.exec(out);
  assert.ok(m, '扫描工具没有输出缺口数量，说明它本身坏了');
  const missing = parseInt(m[1], 10);
  assert.strictEqual(missing, 0,
    `有 ${missing} 个 t() 的 key 没有英文翻译，英文界面会中英混排。跑 devtools/stat2/i18n-scan.js --keys --root . 看清单`);
  const used = /key：(\d+) 条/.exec(out);
  ok(`语言包对齐: ${used ? used[1] : '?'} 个翻译 key 全部有 en 条目，无中英混排缺口`);
}






{
  const list = JSON.parse(execFileSync(process.execPath,
    [SCAN, '--keys-json', '--root', ROOT], { encoding: 'utf8' }));
  assert.ok(Array.isArray(list) && list.length > 100, 'key 清单异常，扫描器可能坏了');

  
  
  assert.ok(list.includes('搜索站点'), '扫描器没扫根目录的 server.js（/search 页的文案会漏翻）');
  
  assert.ok(list.includes('找到 1 个站点') && list.includes('找到 {n} 个站点'),
    '扫描器没把 tn() 的两个文案都收进来（复数条会漏翻）');
  ok(`扫描器覆盖: ${list.length} 条 key，含服务端入口与 tn() 复数条`);
}


{
  const zh = JSON.parse(fs.readFileSync(path.join(ROOT, 'locales', 'zh-CN.json'), 'utf8'));
  const en = JSON.parse(fs.readFileSync(path.join(ROOT, 'locales', 'en.json'), 'utf8'));
  const badCJK = [];      
  const badPH = [];       

  for (const [k, v] of Object.entries(en)) {
    if (k.startsWith('_') || typeof v !== 'string') continue;
    
    if (/[\u4e00-\u9fa5]/.test(v) && !/老吕|吕/.test(v)) badCJK.push(`${k} → ${v}`);

    
    const ph = s => (String(s).match(/\{(\w+)\}/g) || []).sort().join(',');
    if (ph(k) !== ph(v)) badPH.push(`${k} (${ph(k) || '无'}) → ${v} (${ph(v) || '无'})`);
  }
  assert.strictEqual(badCJK.length, 0, `这些英文条目里还留着中文：\n${badCJK.slice(0, 5).join('\n')}`);
  assert.strictEqual(badPH.length, 0, `占位符不一致（用户会看到 {n} 原文）：\n${badPH.slice(0, 5).join('\n')}`);
  ok(`占位符与语言纯度: ${Object.keys(en).length} 条 en 条目，占位符全对齐、无中文残留`);
}


{
  const zhDur = H.dur(90);
  const zhCat = H.catLabel('ai');
  let enDur, enCat;
  i18n.runWith('en', () => {
    enDur = H.dur(90);
    enCat = H.catLabel('ai');
  });
  assert.notStrictEqual(zhDur, enDur, 'dur() 换语言后没变，说明 i18n 没生效');
  assert.notStrictEqual(zhCat, enCat, 'catLabel() 换语言后没变');
  assert.ok(/[分秒]/.test(zhDur), '中文时长应带中文单位');
  assert.ok(/[ms]/.test(enDur), '英文时长应带英文单位');
  ok(`换语言生效: 时长 ${zhDur} → ${enDur}；来源 ${zhCat} → ${enCat}`);
}


{
  let v;
  i18n.runWith('en', () => {
    v = H.esc(i18n.t('这条文案故意没有翻译'));
  });
  assert.strictEqual(v, '这条文案故意没有翻译', '缺翻译必须回落原文，不能变成 undefined 或空');
  
  let v2;
  i18n.runWith('en', () => {
    v2 = i18n.t('{n} 条没有翻译的占位', { n: 7 });
  });
  assert.ok(v2.includes('7'), '回落时占位符仍要被替换掉，否则界面显示 "{n}"');
  ok('回落策略: 缺翻译回落原文（不是 key 名/空白），占位符照样替换');
}


{
  const mk = (cookie, al) => ({ headers: Object.assign({}, cookie ? { cookie } : {}, al ? { 'accept-language': al } : {}) });
  const url = q => new URL('http://x/' + (q || ''));

  assert.strictEqual(i18n.detect(mk(null, null), url()), 'zh-CN', '都没有时默认中文');
  assert.strictEqual(i18n.detect(mk(null, 'en-US,en;q=0.9'), url()), 'en', '按浏览器偏好走');
  assert.strictEqual(i18n.detect(mk('mslang=en', 'zh-CN'), url()), 'en', 'Cookie 优先于浏览器偏好');
  assert.strictEqual(i18n.detect(mk('mslang=en', 'en-US'), url('?lang=zh-CN')), 'zh-CN', 'URL 参数优先级最高');
  assert.strictEqual(i18n.detect(mk(null, 'ja-JP'), url()), 'zh-CN', '不支持的语言回落默认');
  ok('语言探测: ?lang > Cookie > Accept-Language > 默认 zh-CN');
}


{
  const js = i18n.clientScript('en');
  assert.ok(js.includes('__MSI18N'), '英文页面要注入前端字典，否则浏览器里的提示无法翻译');
  assert.ok(js.includes('Sign in'), '字典里应含实际译文');
  
  
  
  const zh = i18n.clientScript('zh-CN');
  assert.ok(zh.includes('window.T='), '中文页面也必须注入 T()，否则前端调用会抛异常');
  assert.ok(zh.length < 400, '中文页面不下发字典，保持轻量');
  ok('前端字典: en 页面注入完整字典；中文页面只注入恒等 T()，不下发字典');
}

console.log(OUT.join('\n'));
console.log(`\n全部通过: ${OUT.length} 组国际化断言`);

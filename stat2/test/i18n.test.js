'use strict';
/**
 * 国际化断言
 *
 * 这类测试要守住的不是"某个词翻译得对不对"，而是三件机制性的事：
 *   ① 语言文件与代码对齐（写了 t('x') 就必须有 x 的翻译，否则界面中英混排）
 *   ② 占位符不能丢（{n} 丢了，用户会看到 "{n} 次" 这种原文残留）
 *   ③ 换语言真的换（同一份数据在 zh / en 下输出不同，且不会崩）
 *
 * 第 ② 条最容易被忽略：翻译时手滑把 {n} 删掉，界面上数字就不见了，
 * 而且不会报错 —— 只有真看那一行才发现。
 */

const assert = require('assert');
const path = require('path');
const fs = require('fs');
const { execFileSync } = require('child_process');

const i18n = require('../lib/i18n');
const H = require('../views/html');

const OUT = [];
const ok = m => OUT.push('  ✔ ' + m);

const ROOT = path.join(__dirname, '..');

// ── 1. 语言文件与代码对齐：t() 的 key 必须有翻译 ──
{
  // 直接用扫描工具的口径，避免两套判断逻辑跑偏
  let out = '';
  try {
    out = execFileSync(process.execPath, [path.join(ROOT, 'tools', 'i18n-scan.js'), '--keys'],
      { encoding: 'utf8' });
  } catch (e) {
    out = String(e.stdout || '');
  }
  const m = /缺：(\d+) 条/.exec(out);
  assert.ok(m, '扫描工具没有输出缺口数量，说明它本身坏了');
  const missing = parseInt(m[1], 10);
  assert.strictEqual(missing, 0,
    `有 ${missing} 个 t() 的 key 没有英文翻译，英文界面会中英混排。跑 node tools/i18n-scan.js --keys 看清单`);
  const used = /key：(\d+) 条/.exec(out);
  ok(`语言包对齐: ${used ? used[1] : '?'} 个翻译 key 全部有 en 条目，无中英混排缺口`);
}

// ── 1b. 扫描器自身不能偷懒（反向验证） ──
//
// 「0 缺口」有可能不是因为真的对齐了，而是扫描器根本没扫到那些文件。
// 这条断言就是为了把这种假通过钉住：故意挑几个**只可能来自特定位置**的 key，
// 它们必须出现在清单里，否则说明扫描范围又缩回去了。
{
  const list = JSON.parse(execFileSync(process.execPath,
    [path.join(ROOT, 'tools', 'i18n-scan.js'), '--keys-json'], { encoding: 'utf8' }));
  assert.ok(Array.isArray(list) && list.length > 100, 'key 清单异常，扫描器可能坏了');

  // ★ server.js（根目录入口）里的 key。以前 DIRS 只写了 views/lib/public，
  //   入口文件一条都扫不到，扫描器却报 100% —— 这条能把它抓出来。
  assert.ok(list.includes('搜索站点'), '扫描器没扫根目录的 server.js（/search 页的文案会漏翻）');
  // ★ tn() 的第二个参数（复数条）。以前只收第一个，英文在 n>1 时冒出中文。
  assert.ok(list.includes('找到 1 个站点') && list.includes('找到 {n} 个站点'),
    '扫描器没把 tn() 的两个文案都收进来（复数条会漏翻）');
  ok(`扫描器覆盖: ${list.length} 条 key，含服务端入口与 tn() 复数条`);
}

// ── 2. 占位符不能丢 ──
{
  const zh = JSON.parse(fs.readFileSync(path.join(ROOT, 'locales', 'zh-CN.json'), 'utf8'));
  const en = JSON.parse(fs.readFileSync(path.join(ROOT, 'locales', 'en.json'), 'utf8'));
  const badCJK = [];      // 英文条目里混了中文
  const badPH = [];       // 占位符对不上

  for (const [k, v] of Object.entries(en)) {
    if (k.startsWith('_') || typeof v !== 'string') continue;
    // 英文值不该含中文（品牌名和"中"这种切换器标签除外）
    if (/[\u4e00-\u9fa5]/.test(v) && !/老吕|吕/.test(v)) badCJK.push(`${k} → ${v}`);

    // 占位符必须一一对应：key 里有 {n}，译文里也得有
    const ph = s => (String(s).match(/\{(\w+)\}/g) || []).sort().join(',');
    if (ph(k) !== ph(v)) badPH.push(`${k} (${ph(k) || '无'}) → ${v} (${ph(v) || '无'})`);
  }
  assert.strictEqual(badCJK.length, 0, `这些英文条目里还留着中文：\n${badCJK.slice(0, 5).join('\n')}`);
  assert.strictEqual(badPH.length, 0, `占位符不一致（用户会看到 {n} 原文）：\n${badPH.slice(0, 5).join('\n')}`);
  ok(`占位符与语言纯度: ${Object.keys(en).length} 条 en 条目，占位符全对齐、无中文残留`);
}

// ── 3. 换语言真的换：同一份数据在 zh / en 输出不同 ──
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

// ── 4. 缺翻译时回落原文，不能显示 key 名或空白 ──
{
  let v;
  i18n.runWith('en', () => {
    v = H.esc(i18n.t('这条文案故意没有翻译'));
  });
  assert.strictEqual(v, '这条文案故意没有翻译', '缺翻译必须回落原文，不能变成 undefined 或空');
  // 带占位符的回落也要把数字填进去
  let v2;
  i18n.runWith('en', () => {
    v2 = i18n.t('{n} 条没有翻译的占位', { n: 7 });
  });
  assert.ok(v2.includes('7'), '回落时占位符仍要被替换掉，否则界面显示 "{n}"');
  ok('回落策略: 缺翻译回落原文（不是 key 名/空白），占位符照样替换');
}

// ── 5. 语言探测优先级 ──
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

// ── 6. 前端字典注入 ──
{
  const js = i18n.clientScript('en');
  assert.ok(js.includes('__MSI18N'), '英文页面要注入前端字典，否则浏览器里的提示无法翻译');
  assert.ok(js.includes('Sign in'), '字典里应含实际译文');
  // 默认语言：字典为空但 T() 必须存在。
  // 以前中文页面返回空串，导致页面里的 T() 变成 ReferenceError，
  // 表单校验一报错就整个提交逻辑断掉 —— 只在中文下复现，最难发现的一类。
  const zh = i18n.clientScript('zh-CN');
  assert.ok(zh.includes('window.T='), '中文页面也必须注入 T()，否则前端调用会抛异常');
  assert.ok(zh.length < 400, '中文页面不下发字典，保持轻量');
  ok('前端字典: en 页面注入完整字典；中文页面只注入恒等 T()，不下发字典');
}

console.log(OUT.join('\n'));
console.log(`\n全部通过: ${OUT.length} 组国际化断言`);

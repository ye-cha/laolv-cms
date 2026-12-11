'use strict';
/**
 * 来源判定的回归用例
 *
 * 这份测试的用例全部来自线上真实数据里查出来的漏判／误判，不是凭空写的：
 * 跑一遍线上 agg_day 的 src 维度就能看到 m.sogou.com、yandex.com.tr、quark.cn、
 * 20260306.72.chat 这些被算成"外部链接"的来源。每加一条规则，就在下面留一条用例，
 * 免得以后改字典时又悄悄改回去。
 */
const assert = require('assert');
const A = require('../lib/attr');
const S = require('../lib/sources.json');

const OUT = [];
const ok = m => OUT.push('  ✔ ' + m);
const cat = (ref, extra) => A.classify({ ref, ua: 'Mozilla/5.0 (Windows NT 10.0) Chrome/145.0', siteDomain: 'liulanqi.com', ...(extra || {}) });

// ── 1. 搜索引擎：子域与国别后缀 ──
{
  const cases = [
    ['https://m.sogou.com/web/searchList.jsp?keyword=%E6%99%AE%E6%B4%B1', 'search', 'sogou'],
    ['https://www.sogou.com/web?query=x', 'search', 'sogou'],
    ['https://yandex.com.tr/search/?text=x', 'search', 'yandex'],
    ['https://yandex.ru/search/?text=x', 'search', 'yandex'],
    ['https://www.google.com.hk/search?q=x', 'search', 'google'],
    ['https://cn.bing.com/search?q=x', 'search', 'bing'],
    ['https://m.baidu.com/s?wd=x', 'search', 'baidu'],
    ['https://so.toutiao.com/search?keyword=x', 'search', 'toutiao'],
    ['https://search.yahoo.com/search?p=x', 'search', 'yahoo'],
  ];
  for (const [ref, c, n] of cases) {
    const r = cat(ref);
    assert.strictEqual(r.category, c, `${ref} 应归 ${c}，实际 ${r.category}`);
    assert.strictEqual(r.name, n, `${ref} 来源名应为 ${n}，实际 ${r.name}`);
  }
  ok(`搜索引擎 ${cases.length} 条：子域（m.sogou.com）与国别域（yandex.com.tr）都能认出来`);
}

// ── 2. AI 来源：补全后的常见站 ──
{
  const cases = [
    ['https://chatgpt.com/c/abc', 'chatgpt'],
    ['https://chat.openai.com/', 'chatgpt'],
    ['https://www.perplexity.ai/search/x', 'perplexity'],
    ['https://gemini.google.com/app', 'gemini'],
    ['https://bard.google.com/', 'gemini'],
    ['https://claude.ai/chat/x', 'claude'],
    ['https://chat.deepseek.com/', 'deepseek'],
    ['https://www.kimi.com/chat', 'kimi'],
    ['https://www.doubao.com/chat/', 'doubao'],
    ['https://yuanbao.tencent.com/chat', 'yuanbao'],
    ['https://grok.com/', 'grok'],
    // ↓ 下面这些以前全落在"外部链接"
    ['https://chat.qwen.ai/', 'qwen'],
    ['https://tongyi.aliyun.com/qianwen/', 'qwen'],
    ['https://yiyan.baidu.com/', 'wenxin'],
    ['https://chatglm.cn/', 'zhipu'],
    ['https://xinghuo.xfyun.cn/', 'xinghuo'],
    ['https://metaso.cn/', 'metaso'],
    ['https://quark.cn/s?q=x', 'quark'],
    ['https://aisearch.sogou.com/', 'sogouai'],
    ['https://felo.ai/search', 'felo'],
    ['https://www.genspark.ai/', 'genspark'],
    ['https://you.com/search?q=x', 'you'],
    ['https://www.phind.com/', 'phind'],
    ['https://poe.com/chat', 'poe'],
    ['https://chat.mistral.ai/', 'mistral'],
  ];
  for (const [ref, n] of cases) {
    const r = cat(ref);
    assert.strictEqual(r.category, 'ai', `${ref} 应归 AI，实际 ${r.category}（${r.name}）`);
    assert.strictEqual(r.name, n, `${ref} 来源名应为 ${n}，实际 ${r.name}`);
  }
  ok(`AI 来源 ${cases.length} 条：国内外主流 AI 站全部落在 ai 类别，不再算成外部链接`);
}

// ── 3. 同域不同页：搜索 vs AI ──
{
  let r = cat('https://www.bing.com/search?q=普洱');
  assert.strictEqual(r.category, 'search', 'bing 普通搜索还是搜索');
  r = cat('https://www.bing.com/chat?q=普洱');
  assert.strictEqual(r.category, 'ai', 'bing.com/chat 是 Copilot，应归 AI');
  assert.strictEqual(r.name, 'copilot');

  r = cat('https://www.google.com/search?q=普洱');
  assert.strictEqual(r.category, 'search', 'google 普通搜索还是搜索');
  r = cat('https://www.google.com/search?q=普洱&udm=50');
  assert.strictEqual(r.category, 'ai', 'google 的 AI 模式（udm=50）应归 AI');
  ok('同域不同页：bing.com/chat → Copilot、google?udm=50 → AI 模式，普通搜索不受影响');
}

// ── 4. utm_source 裸名 ──
{
  const viaBing = cat('https://www.bing.com/', { utmSource: 'copilot' });
  assert.strictEqual(viaBing.category, 'ai', 'utm_source=copilot 应归 AI');
  assert.strictEqual(viaBing.name, 'copilot');
  const viaDot = cat('', { utmSource: 'chatgpt.com' });
  assert.strictEqual(viaDot.name, 'chatgpt', 'utm_source=chatgpt.com 应归 chatgpt');
  const viaQwen = cat('', { utmSource: 'qwen' });
  assert.strictEqual(viaQwen.name, 'qwen', 'utm_source=qwen 应归通义');
  // 普通 utm 不能被 AI 抢走
  const camp = cat('', { utmSource: 'newsletter', utmMedium: 'email' });
  assert.strictEqual(camp.category, 'campaign', '普通 utm_source 仍算活动');
  ok('utm_source：copilot / chatgpt.com / qwen 走裸名与域名两条路都能认，普通 utm 不受影响');
}

// ── 5. 垃圾来路不再混进外链 ──
{
  const spam = ['https://20260306.72.chat/', 'https://qq.wocaoo3.com/', 'https://www.semalt.com/', 'https://buttons-for-website.com/'];
  for (const ref of spam) {
    const r = cat(ref);
    assert.strictEqual(r.category, 'spam', `${ref} 应归垃圾来路，实际 ${r.category}`);
  }
  // 真外链不能被误伤
  for (const ref of ['https://im286.net/thread', 'https://alidocs.dingtalk.com/i/x', 'https://qq.com/', 'https://gushuwu.com/']) {
    const r = cat(ref);
    assert.notStrictEqual(r.category, 'spam', `${ref} 是真外链，不该被判垃圾`);
  }
  ok('垃圾来路：.72.chat / 伪造 qq.* / semalt 归 spam，真外链（im286、qq.com）不受影响');
}

// ── 6. 社交与站内 ──
{
  assert.strictEqual(cat('https://link.zhihu.com/?target=x').name, 'zhihu', 'link.zhihu.com 是知乎子域');
  assert.strictEqual(cat('https://link.zhihu.com/?target=x').category, 'social');
  assert.strictEqual(cat('https://www.bilibili.com/video/x').category, 'social');
  assert.strictEqual(cat('https://liulanqi.com/a').category, 'internal', '本站页面互跳是站内');
  assert.strictEqual(cat('https://m.liulanqi.com/a').category, 'internal', '子域互跳也是站内');
  assert.strictEqual(cat('').category, 'direct', '没有来路就是直接访问');
  ok('社交/站内：link.zhihu.com、bilibili 归社交；本站与子域互跳归站内；空来路归直接访问');
}

// ── 7. 真人 UA 不能被当成爬虫（线上真实踩过的两类） ──
{
  const real = [
    ['Mozilla/5.0 (Linux; Android 9; CUBOT X19) AppleWebKit/537.36 Chrome/120.0 Mobile Safari/537.36', '手机品牌 CUBOT（UA 里含 BOT）'],
    ['Mozilla/5.0 (Windows NT 10.0; WOW64) AppleWebKit/537.36 Chrome/95.0 Safari/537.36 SE 2.X MetaSr 1.0 Sogou', '搜狗浏览器（UA 里含 Sogou）'],
    ['Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/145.0 Safari/537.36', '普通 Chrome'],
  ];
  for (const [ua, label] of real) {
    const r = A.classify({ ref: 'https://www.baidu.com/s?wd=x', ua, siteDomain: 'liulanqi.com' });
    assert.ok(!String(r.category).startsWith('bot'), `${label} 被误判成爬虫：${r.category}/${r.name}`);
    assert.strictEqual(r.category, 'search', `${label} 应正常归搜索引擎`);
  }
  // 真爬虫一个都不能漏
  const bots = [
    ['Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko); compatible; GPTBot/1.2; +https://openai.com/gptbot', 'bot_ai', 'GPTBot'],
    ['Mozilla/5.0 (compatible; Perplexity-User/1.0; +https://perplexity.ai/perplexity-user)', 'bot_ai', 'Perplexity-User'],
    ['Mozilla/5.0 (compatible; Claude-User/1.0)', 'bot_ai', 'Claude-User'],
    ['Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)', 'bot_search', 'Googlebot'],
    ['Sogou web spider/4.0(+http://www.sogou.com/docs/help/webmasters.htm#07)', 'bot_search', 'Sogou spider'],
    ['Mozilla/5.0 (compatible; Bytespider; spider-feedback@bytedance.com)', 'bot_ai', 'Bytespider'],
    /* 2026-11-25 老吕「几万人访问不大可能」查出来的那一个：
       HeadlessChrome 是 Puppeteer / Playwright 的默认 UA，57 136 条全算成了真人。
       它不含 bot / spider / crawler 任何一个词，所以名单里必须显式写上。 */
    ['Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/156.0.8078.4 Safari/537.36', 'bot', 'HeadlessChrome'],
    ['Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/120.0 Safari/537.36 PhantomJS/2.1', 'bot', 'PhantomJS'],
    ['python-requests/2.31.0', 'bot', 'python-requests'],
  ];
  for (const [ua, c, n] of bots) {
    const r = A.classify({ ref: '', ua, siteDomain: 'liulanqi.com' });
    assert.strictEqual(r.category, c, `${n} 应归 ${c}，实际 ${r.category}`);
    assert.strictEqual(r.name, n, `${n} 名字不对：${r.name}`);
  }
  ok('爬虫口径：CUBOT 手机 / 搜狗浏览器不再被误杀；GPTBot / HeadlessChrome / python-requests 等真机器一个不漏');
}

// ── 8. 字典自身的一致性 ──
{
  const seen = new Set();
  for (const e of S.ai) {
    assert.ok(e.name && !seen.has(e.name), `AI 条目重名：${e.name}`);
    seen.add(e.name);
    assert.ok((e.hosts || []).length + (e.domains || []).length + (e.pathRules || []).length + (e.queryRules || []).length > 0,
      `${e.name} 没有任何匹配规则，等于白写`);
  }
  // AI 与搜索不能抢同一个精确主机
  const aiHosts = new Set(S.ai.flatMap(e => e.hosts || []));
  for (const s of S.search) {
    for (const h of s.hosts || []) {
      assert.ok(!aiHosts.has(h), `主机 ${h} 同时出现在 AI 与搜索表里，判定会随顺序摇摆`);
    }
  }
  ok(`字典一致性：${S.ai.length} 个 AI 来源 / ${S.search.length} 个搜索引擎 / ${S.spam.hostPatterns.length} 条垃圾来路规则，无重名无空规则`);
}

// ── 9. 伪造蜘蛛：冒名的判死，真蜘蛛与自报家门的工具一个都不许误伤 ──
{
  /* 2026-12-03 实测背景：51puer 近 7 天 296,509 PV 里 293,262 是 bot_search，
     其中 294,023 次 UA 就是纯字符串 `YisouSpider`，来自 4,273 个中国移动家宽 IP。
     真神马蜘蛛从 IDC 出口、UA 带完整 Mozilla 头 + 版本号 + 说明链接。
     ⇒ 「纯 UA」是硬判据；但 python-requests / curl 这类**自报家门**的不算冒名。 */
  const fakeCases = [
    // [UA, 被判为的引擎名, 是否伪造]
    ['YisouSpider', 'YisouSpider(神马)', true],
    ['YisouSpider   ', 'YisouSpider(神马)', true],
    ['Sogou web spider/4.0', 'Sogou spider', true],          // 21 字，无说明链接（实测来自腾讯云 VPS）
    ['GPTBot', 'GPTBot', true],
    // 真蜘蛛：一律带 Mozilla 或版本号+说明链接，不能判伪
    ['Mozilla/5.0 (compatible; YisouSpider/1.0; +http://www.shenma.com/spider.html)', 'YisouSpider(神马)', false],
    ['Mozilla/5.0 (compatible; Baiduspider/2.0; +http://www.baidu.com/search/spider.html)', 'Baiduspider', false],
    ['Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)', 'Googlebot', false],
    ['Sogou web spider/4.0(+http://www.sogou.com/docs/help/webmasters.htm#07)', 'Sogou spider', false],
    ['Mozilla/5.0 (iPhone; CPU iPhone OS 16_3 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/16.3 Mobile Safari/604.1', 'YisouSpider(神马)', false],
  ];
  for (const [ua, name, want] of fakeCases) {
    assert.strictEqual(A.isFakeBot(ua, name), want, `${ua} 应${want ? '' : '不'}判为伪造`);
  }
  // 自报家门的通用工具不能判伪（length 判据会误伤，所以 otherBots 不走伪造判定）
  for (const ua of ['python-requests/2.31.0', 'curl/7.81.0', 'Go-http-client/1.1', 'okhttp/4.9.0']) {
    const c = A.classify({ ref: '', ua, siteDomain: 'x.com' });
    assert.strictEqual(c.category, 'bot', `${ua} 应归 bot，实际 ${c.category}`);
  }
  ok('伪造蜘蛛：纯 UA / 短 UA 判伪，真蜘蛛与自报家门的工具零误伤');
}

console.log(OUT.join('\n'));
console.log(`\n全部通过: ${OUT.length} 组来源判定断言`);

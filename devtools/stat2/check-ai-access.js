'use strict';



const https = require('https');
const http = require('http');
const { URL } = require('url');

const args = process.argv.slice(2);
const val = (n, d) => { const i = args.indexOf('--' + n); return i >= 0 && args[i + 1] ? args[i + 1] : d; };
const DELAY = Math.max(100, parseInt(val('delay', '300'), 10) || 300);
const domains = args.filter(a => !a.startsWith('--') && a !== val('delay')) ;
if (!domains.length) domains.push('liulanqi.com', 'www.51puer.com');

const S = require('../../stat2/lib/sources.json');


const UA_TEMPLATES = {
  GPTBot: 'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; GPTBot/1.2; +https://openai.com/gptbot)',
  'OAI-SearchBot': 'Mozilla/5.0 (compatible; OAI-SearchBot/1.0; +https://openai.com/searchbot)',
  'ChatGPT-User': 'Mozilla/5.0 (compatible; ChatGPT-User/1.0; +https://openai.com/bot)',
  ClaudeBot: 'Mozilla/5.0 (compatible; ClaudeBot/1.0; +claudebot@anthropic.com)',
  'Claude-SearchBot': 'Mozilla/5.0 (compatible; Claude-SearchBot/1.0; +claudebot@anthropic.com)',
  'Claude-User': 'Mozilla/5.0 (compatible; Claude-User/1.0; +claudebot@anthropic.com)',
  PerplexityBot: 'Mozilla/5.0 (compatible; PerplexityBot/1.0; +https://perplexity.ai/perplexitybot)',
  'Perplexity-User': 'Mozilla/5.0 (compatible; Perplexity-User/1.0; +https://perplexity.ai/perplexity-user)',
  Bytespider: 'Mozilla/5.0 (Linux; Android 5.0) AppleWebKit/537.36 (KHTML, like Gecko) Mobile Safari/537.36 (compatible; Bytespider; spider-feedback@bytedance.com)',
  CCBot: 'CCBot/2.0 (https://commoncrawl.org/faq/)',
  'Google-Extended': 'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; Google-Extended; +http://www.google.com/bot.html)',
  GoogleOther: 'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; GoogleOther) Chrome/120.0 Safari/537.36',
  Amazonbot: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/119.0 Safari/537.36 (compatible; Amazonbot/0.1; +https://developer.amazon.com/support/amazonbot)',
  'Applebot-Extended': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15 (compatible; Applebot-Extended)',
  'Meta-ExternalAgent': 'meta-externalagent/1.1 (+https://developers.facebook.com/docs/sharing/webmasters/crawler)',
  Diffbot: 'Mozilla/5.0 (compatible; Diffbot/2.0; +https://www.diffbot.com)',
  'cohere-ai': 'cohere-ai/1.0',
  'MistralAI-Training': 'Mozilla/5.0 (compatible; MistralAI-Training/1.0)',
  KimiBot: 'Mozilla/5.0 (compatible; KimiBot/1.0; +https://kimi.moonshot.cn)',
  DeepSeek: 'Mozilla/5.0 (compatible; DeepSeek/1.0; +https://www.deepseek.com)',
  Qwen: 'Mozilla/5.0 (compatible; Qwen/1.0; +https://tongyi.aliyun.com)',
  Doubao: 'Mozilla/5.0 (compatible; Doubao/1.0; +https://www.doubao.com)',
  Baiduspider: 'Mozilla/5.0 (compatible; Baiduspider/2.0; +http://www.baidu.com/search/spider.html)',
  'Sogou web spider': 'Sogou web spider/4.0(+http://www.sogou.com/docs/help/webmasters.htm#07)',
  'YisouSpider(神马)': 'Mozilla/5.0 (Linux; Android 6.0.1; Nexus 5X Build/MMB29P) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/119.0 Mobile Safari/537.36 (compatible; YisouSpider/1.0; +http://www.shenma.com/spider.html)',
};

function req(url, ua) {
  return new Promise(resolve => {
    const u = new URL(url);
    const mod = u.protocol === 'https:' ? https : http;
    const r = mod.request({
      method: 'GET', hostname: u.hostname, port: u.port || (u.protocol === 'https:' ? 443 : 80),
      path: u.pathname + u.search, timeout: 20000,
      headers: { 'user-agent': ua, accept: 'text/html,text/plain;q=0.9,*/*;q=0.8', 'accept-encoding': 'identity' },
    }, res => {
      let d = '';
      res.setEncoding('utf8');
      
      res.on('data', c => { if (d.length < 65536) d += c; });
      res.on('end', () => resolve({ code: res.statusCode, body: d, headers: res.headers }));
    });
    r.on('timeout', () => { r.destroy(); resolve({ code: 0, body: '', headers: {}, err: 'timeout' }); });
    r.on('error', e => resolve({ code: 0, body: '', headers: {}, err: e.code || e.message }));
    r.end();
  });
}


function robotsRule(text, uaProduct) {
  const lines = String(text || '').split(/\r?\n/);
  let cur = [], groups = [];
  const flush = () => { if (cur.length) { groups.push(cur); cur = []; } };
  for (const raw of lines) {
    const l = raw.replace(/#.*$/, '').trim();
    if (!l) { flush(); continue; }
    const m = /^(user-agent|allow|disallow)\s*:\s*(.*)$/i.exec(l);
    if (!m) continue;
    const k = m[1].toLowerCase(), v = m[2].trim();
    if (k === 'user-agent') {
      
      if (cur.some(x => x.k !== 'user-agent')) { flush(); }
      cur.push({ k: 'ua', v });
    } else {
      cur.push({ k, v });
    }
  }
  flush();

  const prod = String(uaProduct || '').toLowerCase();
  for (const g of groups) {
    const uas = g.filter(x => x.k === 'ua').map(x => x.v.toLowerCase());
    if (uas.some(x => x !== '*' && prod.includes(x))) {
      const rules = g.filter(x => x.k === 'allow' || x.k === 'disallow');
      const dis = rules.find(r => r.k === 'disallow' && r.v === '/');
      const allow = rules.find(r => r.k === 'allow' && r.v === '/');
      return { group: uas.join(','), blocked: !!dis && !allow };
    }
  }
  for (const g of groups) {
    const uas = g.filter(x => x.k === 'ua').map(x => x.v.toLowerCase());
    if (uas.includes('*')) {
      const rules = g.filter(x => x.k === 'allow' || x.k === 'disallow');
      const dis = rules.find(r => r.k === 'disallow' && r.v === '/');
      const allow = rules.find(r => r.k === 'allow' && r.v === '/');
      return { group: '*', blocked: !!dis && !allow };
    }
  }
  return { group: '(无匹配)', blocked: false };
}

const sleep = ms => new Promise(r => setTimeout(r, ms));

(async () => {
  const names = Object.keys(UA_TEMPLATES);
  for (const dom of domains) {
    const base = 'https://' + dom;
    console.log(`\n════ ${dom} ════`);

    const rb = await req(base + '/robots.txt', 'Mozilla/5.0 (check-ai-access)');
    const robots = rb.code === 200 ? rb.body : '';
    
    console.log(`robots.txt: ${rb.code} ${Buffer.byteLength(robots, 'utf8')}B${robots ? '' : ' （拿不到，跳过协议层判断）'}`);

    const rows = [];
    for (const name of names) {
      const ua = UA_TEMPLATES[name];
      const r = await req(base + '/', ua);
      const rule = robots ? robotsRule(robots, name) : { group: '?', blocked: false };
      let verdict;
      if (r.code === 0) verdict = '连不上';
      else if (r.code === 403) verdict = /blocked/i.test(r.body) ? 'CF 边缘拦截' : '403（非 CF 拦截页）';
      else if (r.code === 429) verdict = '被限速';
      else if (r.code >= 500) verdict = '源站错误 ' + r.code;
      else if (r.code === 200 && rule.blocked) verdict = '能抓但 robots 声明拒绝';
      else if (r.code === 200) verdict = '正常';
      else verdict = String(r.code);
      rows.push({ name, code: r.code, robots: rule.blocked ? 'Disallow' : 'Allow', group: rule.group, verdict });
      await sleep(DELAY);
    }

    
    const by = {};
    for (const r of rows) by[r.verdict] = (by[r.verdict] || 0) + 1;
    const bad = rows.filter(r => r.code !== 200);
    console.log(`  结果：` + Object.entries(by).map(([k, v]) => `${k} ${v}`).join(' · '));
    if (bad.length) {
      console.log(`  ✗ 进不来的 ${bad.length} 个：`);
      for (const r of bad) console.log(`      ${r.name.padEnd(20)} ${r.code || '-'}  ${r.verdict}`);
    } else {
      console.log('  ✓ 全部能进来');
    }
    const declared = rows.filter(r => r.code === 200 && r.robots === 'Disallow');
    if (declared.length) {
      console.log(`  ⚠ 能抓但 robots 声明拒绝（搜索引擎会遵守）：${declared.map(r => r.name).join('、')}`);
    }
  }
  console.log('\n说明：robots 只是「君子协定」，CF 的 Block AI bots 是真拦（403 + "Your request was blocked."）。');
  console.log('      两个都放开，AI 才真能进来；放开后用这个工具复测即可。\n');
})();

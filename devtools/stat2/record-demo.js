'use strict';


const { chromium } = require('playwright-core');
const EDGE = process.env.EDGE || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const { spawn } = require('child_process');
const path = require('path');
const http = require('http');

const SITE_ID = process.argv[2] || process.env.SITE_ID || '';
if (!SITE_ID) { console.error('用法: node tools/record-demo.js <SITE_ID>'); process.exit(1); }
const argOf = (k, d) => {
  const m = process.argv.find(a => a.startsWith('--' + k + '='));
  return m ? m.split('=')[1] : d;
};
const DEMO_PORT = 3400;
const STAT_URL = argOf('stat', 'http://127.0.0.1:3300');

const MAX_PAGES = parseInt(argOf('pages', '0'), 10) || 0;
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/145.0.0.0 Safari/537.36';


const SCENES = [
  {
    path: '/', name: '首页',
    steps: [
      { wait: 2000 },
      { scroll: 480 }, { wait: 1300 },
      { hover: '.grid .card:nth-child(2)' }, { wait: 900 },
      { hover: '.grid .card:nth-child(5)' }, { wait: 800 },
      { scroll: 1000 }, { wait: 1400 },
      { scroll: 1500 }, { wait: 1200 },
      { scroll: 600 }, { wait: 900 },
      { scroll: 0 }, { wait: 1000 },
    ],
  },
  {
    path: '/download', name: '下载页',
    steps: [
      { wait: 1800 },
      { scroll: 380 }, { wait: 1100 },
      { hover: '.grid .card:nth-child(1)' }, { wait: 800 },
      { hover: '.grid .card:nth-child(2)' }, { wait: 800 },
      { scroll: 850 }, { wait: 1500 },
      { scroll: 1500 }, { wait: 1500 },
      { scroll: 2100 }, { wait: 1300 },
      { scroll: 900 }, { wait: 800 },
    ],
  },
  {
    path: '/pricing', name: '定价页',
    steps: [
      { wait: 1700 },
      { click: '.seg button:nth-child(2)' }, { wait: 1400 },
      { scroll: 420 }, { wait: 1000 },
      { hover: '.plan.hot' }, { wait: 1000 },
      { hover: '.plan:nth-child(1)' }, { wait: 800 },
      { scroll: 950 }, { wait: 1400 },
      { click: '.seg button:nth-child(1)' }, { wait: 1000 },
    ],
  },
  {
    path: '/blog/chrome-vs-gust', name: '文章页',
    steps: [
      { wait: 2400 },
      { scroll: 620 }, { wait: 2600 },
      { scroll: 1300 }, { wait: 2600 },
      { scroll: 2000 }, { wait: 2600 },
      { scroll: 2700 }, { wait: 2400 },
      { scroll: 3400 }, { wait: 2200 },
      { scroll: 4000 }, { wait: 1800 },
    ],
  },
  {
    path: '/feedback', name: '反馈表单',
    steps: [
      { wait: 1600 },
      { select: { sel: '#kind', val: '遇到了 bug' } }, { wait: 1000 },
      { type: { sel: '#title', text: '书签栏折叠后重启会自己展开' } }, { wait: 1100 },
      { type: { sel: '#detail', text: '我把书签栏收起来了，关掉浏览器再打开又展开了。系统 Win11，版本 2.4.1。' } }, { wait: 1600 },
      { click: 'input[name=os]' }, { wait: 800 },
      { type: { sel: '#mail', text: 'test@example.com' } }, { wait: 900 },
      { scroll: 320 }, { wait: 1000 },
      { hover: 'button[data-ms="反馈-提交"]' }, { wait: 900 },
    ],
  },
  {
    path: '/docs', name: '文档页',
    steps: [
      { wait: 2000 },
      { click: 'aside a:nth-of-type(2)' }, { wait: 1100 },
      { scroll: 560 }, { wait: 1800 },
      { scroll: 1250 }, { wait: 1800 },
      { scroll: 1900 }, { wait: 1600 },
      { click: 'aside a:nth-of-type(6)' }, { wait: 1000 },
      { scroll: 2500 }, { wait: 1500 },
    ],
  },
  {
    path: '/gustwriter', name: '简记页',
    steps: [
      { wait: 1800 },
      { click: '.side .it:nth-of-type(2)' }, { wait: 1300 },
      { hover: '.editor .main' }, { wait: 1000 },
      { scroll: 460 }, { wait: 1400 },
      { click: '.side .it:nth-of-type(3)' }, { wait: 1100 },
      { click: '.side .it:nth-of-type(1)' }, { wait: 1000 },
      { scroll: 0 }, { wait: 900 },
    ],
  },
  {
    path: '/404', name: '404页',
    steps: [
      { wait: 1600 },
      { scroll: 240 }, { wait: 1100 },
      { hover: '.grid .card:nth-child(2)' }, { wait: 900 },
      { hover: 'a[data-ms="404-看文档"]' }, { wait: 900 },
      { scroll: 0 }, { wait: 800 },
    ],
  },
];

const sleep = ms => new Promise(r => setTimeout(r, ms));

function waitServer(port, tries = 40) {
  return new Promise((resolve, reject) => {
    let n = 0;
    const tick = () => {
      const req = http.get({ host: '127.0.0.1', port, path: '/', timeout: 800 }, res => {
        res.resume(); resolve(true);
      });
      req.on('error', () => { if (++n > tries) reject(new Error('server not up: ' + port)); else setTimeout(tick, 250); });
      req.on('timeout', () => { req.destroy(); if (++n > tries) reject(new Error('timeout')); else setTimeout(tick, 250); });
    };
    tick();
  });
}



function apiCall(method, p, body, cookie) {
  return new Promise((resolve, reject) => {
    const data = body ? JSON.stringify(body) : null;
    const headers = {};
    if (data) { headers['content-type'] = 'application/json'; headers['content-length'] = Buffer.byteLength(data); }
    if (cookie) headers.cookie = cookie;
    const req = http.request({ host: '127.0.0.1', port: 3300, path: p, method, headers, timeout: 8000 }, res => {
      let buf = '';
      res.on('data', d => buf += d);
      res.on('end', () => {
        let json = null;
        try { json = JSON.parse(buf); } catch (e) {}
        resolve({ status: res.statusCode, json, setCookie: (res.headers['set-cookie'] || []).map(s => s.split(';')[0]).join('; ') });
      });
    });
    req.on('error', reject);
    req.on('timeout', () => { req.destroy(); reject(new Error('timeout ' + p)); });
    if (data) req.write(data);
    req.end();
  });
}

async function ensureRecOn(siteId) {
  const EMAIL = process.env.MS_EMAIL || 'laolv@local';
  const PW = process.env.MS_PW || 'password123';
  let cookie = '';
  try {
    const lg = await apiCall('POST', '/api/login', { email: EMAIL, pw: PW });
    if (lg.status !== 200) throw new Error('登录失败 ' + lg.status);
    cookie = lg.setCookie;
  } catch (e) {
    console.log(`  ⚠ 无法自动开启录屏（${e.message}）`);
    console.log('    请先到后台「屏幕录制」页点「开启屏幕录制」，再重跑本工具。');
    return null;
  }

  
  
  
  
  
  const cur = await apiCall('GET', '/api/sites', null, cookie);
  const site = (cur.json && cur.json.sites || []).find(s => s.id === siteId);
  if (!site) {
    console.log(`  ⚠ 找不到站点 ${siteId}，不改动任何配置`);
    return null;
  }
  const feats = (Array.isArray(site.features) ? site.features : String(site.features || '').split(','))
    .map(s => String(s).trim()).filter(Boolean);
  const alreadyOn = feats.includes('rec') && site.record_rate > 0;
  if (alreadyOn) return null;   

  const next = feats.slice();
  if (!next.includes('rec')) next.push('rec');
  const r = await apiCall('PATCH', `/api/sites/${siteId}`, { features: next.join(','), record_rate: 100 }, cookie);
  if (!r.json || !r.json.ok) {
    console.log('  ⚠ 开启录屏失败：' + ((r.json && r.json.err) || r.status));
    return null;
  }
  console.log('  · 已临时开启录屏（采样 100%），录完会恢复原设置');
  
  return { cookie, features: feats.join(','), recordRate: site.record_rate || 0 };
}

async function restoreRec(state, siteId) {
  if (!state) return;
  const r = await apiCall('PATCH', `/api/sites/${siteId}`,
    { features: state.features, record_rate: state.recordRate }, state.cookie);
  console.log(r.json && r.json.ok
    ? '  · 已恢复录屏为「关闭」'
    : '  ⚠ 恢复录屏设置失败，请到后台确认');
}

(async () => {
  
  const recState = await ensureRecOn(SITE_ID);

  
  const srv = spawn(process.execPath, [path.join(__dirname, '..', 'demo-server.js')], {
    env: { ...process.env, PORT: String(DEMO_PORT), STAT_URL, SITE_ID },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  srv.stdout.on('data', d => process.stdout.write('  [demo] ' + d.toString().split('\n').filter(Boolean).join('\n  [demo] ') + '\n'));
  srv.stderr.on('data', d => process.stderr.write('  [demo!] ' + d));
  await waitServer(DEMO_PORT).catch(e => { console.error(e.message); srv.kill(); process.exit(1); });

  const browser = await chromium.launch({ executablePath: EDGE, headless: true });
  let ok = 0;

  const scenes = MAX_PAGES > 0 ? SCENES.slice(0, MAX_PAGES) : SCENES;
  if (MAX_PAGES > 0) console.log(`  · --pages=${MAX_PAGES}：本次只录前 ${scenes.length} 页\n`);

  for (const scene of scenes) {
    
    const ctx = await browser.newContext({ userAgent: UA, viewport: { width: 1440, height: 900 } });
    const p = await ctx.newPage();
    const rec = { chunks: 0, events: 0, bytes: 0 };
    p.on('request', r => {
      if (!r.url().includes('/collect') || r.method() !== 'POST') return;
      try {
        const b = JSON.parse(r.postData());
        if (b.t === 'rec') { rec.chunks++; rec.events += (b.ev || []).length; }
      } catch (e) {}
    });

    try {
      await p.goto(`http://127.0.0.1:${DEMO_PORT}${scene.path}`, { waitUntil: 'networkidle', timeout: 30000 });
      
      await sleep(600);

      for (const s of scene.steps) {
        if (s.wait) await sleep(s.wait);
        if (s.scroll !== undefined) await p.evaluate(y => window.scrollTo({ top: y, behavior: 'smooth' }), s.scroll).catch(() => {});
        if (s.hover) await p.hover(s.hover, { timeout: 2000 }).catch(() => {});
        if (s.click) {
          await p.click(s.click, { timeout: 2000, noWaitAfter: true }).catch(() => {});
          if (s.back) { await sleep(500); await p.goBack({ waitUntil: 'domcontentloaded' }).catch(() => {}); }
        }
        if (s.type) await p.fill(s.type.sel, s.type.text, { timeout: 2000 }).catch(() => {});
        if (s.select) await p.selectOption(s.select.sel, s.select.val, { timeout: 2000 }).catch(() => {});
      }

      
      await p.evaluate(() => {
        Object.defineProperty(document, 'visibilityState', { get: () => 'hidden', configurable: true });
        document.dispatchEvent(new Event('visibilitychange'));
      }).catch(() => {});
      await sleep(3000);

      console.log(`✓ ${scene.name.padEnd(8)} ${scene.path.padEnd(22)} 录屏分块 ${rec.chunks}，事件 ${rec.events}`);
      if (rec.chunks > 0) ok++;
    } catch (e) {
      console.log(`✗ ${scene.name.padEnd(8)} ${scene.path} 失败: ${e.message.slice(0, 80)}`);
    } finally {
      await ctx.close();
    }
    await sleep(400);
  }

  await browser.close();
  srv.kill();
  console.log(`\n完成：${ok}/${scenes.length} 页录到了内容`);
  if (ok < scenes.length) {
    console.log('提示：录屏受"每访客最多 2 段 + 30 秒上限"限制，页面加载慢时可能录不全。');
  }
  
  await restoreRec(recState, SITE_ID);
})().catch(e => { console.error('FATAL', e.message); process.exit(1); });

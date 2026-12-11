'use strict';
/**
 * 给演示站造点击/滚动数据，让热力图有东西可看。
 *
 * 为什么不用直接往库里插坐标：那样是编的，看不出"真实点击落在哪里"。
 * 这里用真浏览器在真实页面上点真实元素（导航、按钮、卡片、链接），
 * 生成的热点天然就在该在的位置。
 *
 * 为了验证"跨分辨率对齐"，会用多种视口宽度去点同一批元素 ——
 * 如果归一化是对的，不同宽度的点会重合在同一处。
 *
 *   node tools/gen-heat.js <SITE_ID> [--per=6]
 *
 * 前置：统计服务 3300，演示站在 3400（脚本自己起）。
 */
const { chromium } = require('playwright');
const { spawn } = require('child_process');
const path = require('path');
const http = require('http');

const SITE_ID = process.argv[2] || process.env.SITE_ID || '';
if (!SITE_ID) { console.error('用法: node tools/gen-heat.js <SITE_ID>'); process.exit(1); }
const argOf = (k, d) => {
  const m = process.argv.find(a => a.startsWith('--' + k + '='));
  return m ? m.split('=')[1] : d;
};
const PER = parseInt(argOf('per', '6'), 10);      // 每个视口每页点几次
const DEMO_PORT = 3400;
const STAT_URL = argOf('stat', 'http://127.0.0.1:3300');
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/145.0.0.0 Safari/537.36';

// 每页要点的元素（选择器 = 真实可点区域）
const TARGETS = {
  '/': ['.nav nav a:nth-child(2)', '.btn.p.lg', '.grid .card:nth-child(1)',
    '.grid .card:nth-child(3)', '.grid .card:nth-child(5)', '.hero .btn.g'],
  '/download': ['.grid .card:nth-child(1) .btn', '.grid .card:nth-child(2) .btn',
    '.grid .card:nth-child(3) .btn', '.nav nav a:nth-child(3)', 'tbody tr:nth-child(2) td'],
  '/pricing': ['.seg button:nth-child(1)', '.seg button:nth-child(2)',
    '.plan.hot .btn', '.plan:nth-child(1) .btn', 'tbody tr:nth-child(1) td'],
  '/gustwriter': ['.side .it:nth-child(2)', '.side .it:nth-child(3)',
    '.btn.p.lg', '.grid .card:nth-child(1)', '.editor .main p'],
  '/feedback': ['.form input[type=text]', '.form select', '.form textarea',
    'button[data-ms="反馈-提交"]', '.form .radios label:nth-child(2)'],
  '/docs': ['aside a:nth-of-type(2)', 'aside a:nth-of-type(5)', 'aside a:nth-of-type(8)',
    'main h1', 'main table.tb tr:nth-child(2) td', 'main .article blockquote'],
  '/blog/chrome-vs-gust': ['h1', '.article h2:nth-of-type(1)', '.article blockquote',
    '.grid.g2 .card:nth-child(1)', '.article pre'],
  '/404': ['.btn.p', '.btn.g', '.grid .card:nth-child(1)', '.grid .card:nth-child(2)'],
};

const VIEWPORTS = [
  { w: 1920, h: 1080 },
  { w: 1440, h: 900 },
  { w: 1366, h: 768 },
];

const sleep = ms => new Promise(r => setTimeout(r, ms));

function waitServer(port, tries = 40) {
  return new Promise((resolve, reject) => {
    let n = 0;
    const tick = () => {
      const req = http.get({ host: '127.0.0.1', port, path: '/', timeout: 800 }, res => { res.resume(); resolve(true); });
      req.on('error', () => { if (++n > tries) reject(new Error('no server ' + port)); else setTimeout(tick, 250); });
      req.on('timeout', () => { req.destroy(); if (++n > tries) reject(new Error('timeout')); else setTimeout(tick, 250); });
    };
    tick();
  });
}

(async () => {
  const srv = spawn(process.execPath, [path.join(__dirname, '..', 'demo-server.js')], {
    env: { ...process.env, PORT: String(DEMO_PORT), STAT_URL, SITE_ID },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  srv.stdout.on('data', d => process.stdout.write('  [demo] ' + d.toString().split('\n').filter(Boolean).join('\n  [demo] ') + '\n'));
  srv.stderr.on('data', d => process.stderr.write('  [demo!] ' + d.toString()));
  await waitServer(DEMO_PORT).catch(e => { console.error(e.message); srv.kill(); process.exit(1); });

  const browser = await chromium.launch({ channel: 'msedge', headless: true });
  let clicks = 0, pages = 0;

  for (const vp of VIEWPORTS) {
    for (const [page, sels] of Object.entries(TARGETS)) {
      const ctx = await browser.newContext({ userAgent: UA, viewport: { width: vp.w, height: vp.h } });
      const p = await ctx.newPage();
      try {
        await p.goto(`http://127.0.0.1:${DEMO_PORT}${page}`, { waitUntil: 'networkidle', timeout: 25000 });
        await sleep(500);

        for (let i = 0; i < PER; i++) {
          const sel = sels[i % sels.length];
          const el = await p.$(sel);
          if (el) {
            await el.scrollIntoViewIfNeeded().catch(() => {});
            await sleep(120);
            // 点元素内部随机位置，模拟"点到按钮左边/右侧"的真实差异
            const box = await el.boundingBox().catch(() => null);
            if (box && box.width > 4 && box.height > 4) {
              const x = box.x + box.width * (0.25 + Math.random() * 0.5);
              const y = box.y + box.height * (0.25 + Math.random() * 0.5);
              await p.mouse.click(x, y).catch(() => {});
              clicks++;
            }
          }
          await sleep(180 + Math.random() * 220);
        }

        // 滚动几次，产生滚动深度数据
        for (const y of [400, 900, 1400, 1900]) {
          await p.evaluate(v => window.scrollTo({ top: v, behavior: 'smooth' }), y).catch(() => {});
          await sleep(300);
        }
        pages++;
      } catch (e) {
        console.log(`  ✗ ${page} @${vp.w}: ${e.message.slice(0, 60)}`);
      }
      // 触发 leave 上报滚动深度，再关
      await p.evaluate(() => {
        Object.defineProperty(document, 'visibilityState', { get: () => 'hidden', configurable: true });
        document.dispatchEvent(new Event('visibilitychange'));
      }).catch(() => {});
      await sleep(700);
      await ctx.close();
    }
    console.log(`✓ 视口 ${vp.w}×${vp.h} 完成`);
  }

  await browser.close();
  srv.kill();
  console.log(`\n完成：${pages} 次页面访问，${clicks} 次点击`);
})().catch(e => { console.error('FATAL', e.message); process.exit(1); });

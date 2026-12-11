'use strict';
/**
 * 热力图 / 录屏 真实渲染验收（不是只看 HTML，要跑 JS）
 *
 *   node tools/check-heat-rec.js <share-token> [site-id]
 *
 * 为什么要有这个脚本：
 *   热区底图、录屏回放这两块最容易「接口正常但界面空白」——
 *   数据在、API 返回 200，可底图 iframe 指向死地址、或时长取整成 0 被判空录制，
 *   光看接口是查不出来的。必须让真浏览器跑一遍，再检查渲染后的 DOM。
 */
const { chromium } = require('playwright-core');

const TOKEN = process.argv[2];
const BASE = process.env.BASE || 'http://127.0.0.1:3300';
const EDGE = process.env.EDGE || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const HEAT_PATH = process.env.HEAT_PATH || '/download';

if (!TOKEN) { console.error('用法: node tools/check-heat-rec.js <share-token>'); process.exit(2); }

let fails = 0;
const ok = m => console.log('  ✔ ' + m);
const bad = m => { fails++; console.log('  ✘ ' + m); };

(async () => {
  const browser = await chromium.launch({ executablePath: EDGE, headless: true });
  const page = await browser.newPage({ viewport: { width: 1500, height: 1000 } });
  const errors = [];
  page.on('pageerror', e => errors.push(String(e).slice(0, 160)));

  // ── 1. 热力图：底图必须是「真页面」，不能空白 ──
  console.log('=== 热力图 ' + HEAT_PATH + ' ===');
  await page.goto(`${BASE}/admin?share=${TOKEN}&p=heatmap&r=90&path=${encodeURIComponent(HEAT_PATH)}`,
    { waitUntil: 'domcontentloaded', timeout: 20000 });
  await page.waitForTimeout(4000);

  const heat = await page.evaluate(() => {
    const holder = document.getElementById('heatSnap');
    const frame = document.getElementById('heatFrame');
    const svg = document.getElementById('heatSvg');
    const rep = holder && holder.querySelector('iframe');
    const out = {
      mode: (window.MS && window.MS !== undefined) ? undefined : undefined,
      circles: svg ? svg.querySelectorAll('circle').length : -1,
      frameSrc: frame ? frame.getAttribute('src') : '',
      frameShown: frame ? getComputedStyle(frame).display !== 'none' : false,
      snapShown: holder ? getComputedStyle(holder).display !== 'none' : false,
      note: (document.getElementById('heatNote') || {}).textContent || '',
      text: '', boxes: 0, headings: [],
    };
    if (rep) {
      try {
        const d = rep.contentDocument;
        out.text = (d.body.innerText || '').replace(/\s+/g, ' ').trim().slice(0, 100);
        out.headings = [...d.querySelectorAll('h1,h2')].map(h => h.textContent.trim()).slice(0, 4);
        out.boxes = [...d.querySelectorAll('div,section')]
          .filter(e => { const r = e.getBoundingClientRect(); return r.width > 200 && r.height > 80; }).length;
      } catch (e) { out.err = e.message; }
    }
    return out;
  });

  if (heat.circles > 0) ok(`热区圆点 ${heat.circles} 个`); else bad('没有任何热区圆点');
  if (heat.text && heat.text.length > 20) ok(`底图渲染出真实页面内容："${heat.text.slice(0, 50)}…"`);
  else bad(`底图没有内容（text=${JSON.stringify(heat.text)}）`);
  if (heat.boxes >= 3) ok(`底图有 ${heat.boxes} 个可见区块，不是白板`);
  else bad(`底图可见区块只有 ${heat.boxes} 个，疑似空白`);
  // 有快照时绝不能去加载客户站点（死地址会把整页 load 挂住）
  if (heat.snapShown && heat.frameSrc === 'about:blank') ok('有快照时不加载备用 iframe（不请求客户站点）');
  else if (heat.snapShown) bad(`有快照却去加载了 iframe: ${heat.frameSrc}`);
  if (/快照/.test(heat.note)) ok('提示文案说明用的是页面快照'); else bad(`提示文案不对: ${heat.note}`);

  // ── 2. 录屏：列表要能回放，且点开真的有画面 ──
  console.log('\n=== 屏幕录制 ===');
  await page.goto(`${BASE}/admin?share=${TOKEN}&p=record&r=90`, { waitUntil: 'domcontentloaded', timeout: 20000 });
  await page.waitForTimeout(1500);
  const rec = await page.evaluate(() => {
    const rows = [...document.querySelectorAll('table tbody tr')];
    const kpi = {};
    document.querySelectorAll('.ms-kpi').forEach(k => {
      kpi[(k.querySelector('.k') || {}).textContent] = (k.querySelector('.v') || {}).textContent;
    });
    return {
      rows: rows.length,
      playable: document.querySelectorAll('a[onclick*="playRec"]').length,
      kpi,
      first: rows[0] ? [...rows[0].children].map(td => td.textContent.trim()) : [],
      emptyTags: [...document.querySelectorAll('.ms-tag')].filter(t => /空录制|无法回放/.test(t.textContent)).length,
    };
  });
  if (rec.rows > 0) ok(`录屏 ${rec.rows} 段，其中 ${rec.playable} 段给了「回放」入口`);
  else bad('录屏列表是空的');
  if (rec.playable === rec.rows) ok('每一段都能回放（不再把短录制判成空录制）');
  else bad(`${rec.rows - rec.playable} 段没有回放入口，状态=${JSON.stringify(rec.first)}`);
  console.log('    KPI:', JSON.stringify(rec.kpi));

  if (rec.playable > 0) {
    await page.locator('a[onclick*="playRec"]').first().click();
    await page.waitForTimeout(4000);
    const play = await page.evaluate(() => {
      const dr = document.getElementById('drawerBody');
      const ifr = dr && dr.querySelector('iframe');
      if (!ifr) return { ok: false };
      try {
        const d = ifr.contentDocument;
        return {
          ok: true,
          text: (d.body.innerText || '').replace(/\s+/g, ' ').trim().slice(0, 80),
          kids: d.body.children.length,
        };
      } catch (e) { return { ok: false, err: e.message }; }
    });
    if (play.ok && play.kids > 0) ok(`回放抽屉打开且有画面："${play.text.slice(0, 40)}…"`);
    else bad(`回放打开后没有画面: ${JSON.stringify(play)}`);
  }

  if (errors.length) { bad('页面有 JS 报错: ' + errors.join(' | ')); } else ok('无 JS 报错');

  await browser.close();
  console.log(fails === 0 ? '\n✓ 热力图与录屏验收通过' : `\n✗ ${fails} 项未通过`);
  process.exit(fails === 0 ? 0 : 1);
})().catch(e => { console.error('FAIL', e); process.exit(1); });
